import assert from "node:assert/strict";
import { sanitizeSettings } from "../../src/core/settings.js";
import { DEFAULT_METRICS } from "../../src/monitor/metrics.js";
import { PANELS, SECTIONS } from "../../src/ui/monitor-view.js";
import { createFakeSampler, createMemoryPlatform, remoteFetch, settle, withApp } from "../support.js";

/**
 * The window as a reader uses it: the reading on screen, the five panels, the
 * Settings pages, the menus, and what is kept. Every test drives the real
 * MonitorApp in a page, with a pretend Rust sampler behind it.
 */
export function registerGui(h) {
  h.category("Window");
  h.test("the title bar shows the icon and MySysMon V2.0", async () => {
    await withApp(async ({ app }) => {
      const bar = app.root.querySelector("[data-gui='titlebar']");
      assert.equal(bar.querySelector("[data-gui='window-title']").textContent, "MySysMon V2.0");
      assert.equal(document.title, "MySysMon V2.0");
      assert.match(bar.querySelector("img").getAttribute("src"), /icon\.png$/);
      assert.equal(app.frame.dataset.chromeless, "true");
      assert.equal(app.root.querySelector(".tabbar").hidden, true, "one board per window, no tab strip");
    });
  });
  h.test("the About window shows the version next to the program name", async () => {
    await withApp(async ({ app }) => {
      const pending = app.run("about");
      await settle();
      const popup = document.querySelector('[data-popup="about"]');
      const name = popup.querySelector(".about-name");
      assert.equal(name.querySelector("[data-gui='about-version']").textContent, "V2.0.0");
      assert.match(name.textContent, /^MySysMon V2\.0\.0$/);
      popup.querySelector('[data-action="close"]').click();
      await pending;
      await settle();
    });
  });
  h.test("the toolbar opens the five panels, each button titled and drawn", async () => {
    await withApp(async ({ app }) => {
      const buttons = [...app.root.querySelectorAll("[data-gui='range-button']")];
      assert.deepEqual(
        buttons.map((button) => button.dataset.cmd),
        PANELS,
      );
      for (const button of buttons) {
        assert.ok(button.title, button.dataset.cmd);
        assert.ok(button.querySelector("svg"), button.dataset.cmd);
      }
      const corner = [...app.root.querySelectorAll("[data-gui='corner-button'], [data-gui='window-control']")].map((button) => button.dataset.cmd);
      assert.deepEqual(corner, ["refresh", "settings", "minimize", "maximize", "close"]);
    });
  });
  h.test("the bottom-right marker resizes the window and keeps the size", async () => {
    await withApp(async ({ app, platform }) => {
      const grip = app.root.querySelector("[data-gui='resize-grip']");
      const before = { width: parseFloat(app.shell.style.width), height: parseFloat(app.shell.style.height) };
      pointer(grip, "pointerdown", 100, 100);
      pointer(document, "pointermove", 160, 140);
      pointer(document, "pointerup", 160, 140);
      await settle();
      assert.equal(parseFloat(app.shell.style.width), before.width + 60);
      assert.equal(parseFloat(app.shell.style.height), before.height + 40);
      assert.equal(platform.settings.windowSize.width, before.width + 60);
    });
  });
  h.test("every control in the window has a tooltip", async () => {
    await withApp(async ({ app }) => {
      await app.pollNow();
      assertTitled(app.root.querySelector("[data-gui='shell']"));
      app.settings.sceneMode = "all";
      app.renderMonitor();
      assertTitled(app.content);
    });
  });

  h.category("Reading");
  h.test("before the first reading the scene waits; after it, CPU shows its value, gauge and chart", async () => {
    await withApp(async ({ app }) => {
      const scene = app.content.querySelector("[data-gui='scene']");
      assert.equal(scene.dataset.metric, "cpu");
      assert.equal(scene.dataset.tone, "idle");
      assert.equal(app.content.querySelector(".scene-price").textContent, "—");
      await app.pollNow();
      const shown = app.content.querySelector("[data-gui='scene']");
      const snap = app.currentTab().data;
      assert.equal(shown.dataset.tone, "ok");
      assert.match(app.content.querySelector(".scene-price").textContent, new RegExp(`^${String(Math.round(snap.cpu.usage)).slice(0, 2)}`));
      assert.match(app.content.querySelector(".scene-move").textContent, /8/, "the core count is in the detail");
      assert.ok(shown.querySelector("svg"), "a gauge");
      assert.ok(app.content.querySelector("[data-gui='scene-chart'] svg"), "a chart");
      assert.match(app.content.querySelector(".scene-note").textContent, /\d{1,2}:\d{2}/, "the reading's time");
    });
  });
  h.test("each reading asks only for the history it has not seen", async () => {
    const sampler = createFakeSampler();
    const asked = [];
    const snapshot = sampler.snapshot;
    sampler.snapshot = (since) => {
      asked.push(since);
      return snapshot(since);
    };
    await withApp(
      async ({ app }) => {
        await app.pollNow();
        await app.pollNow();
        await app.pollNow();
        assert.deepEqual(asked, [0, 1, 2]);
        assert.deepEqual(app.currentTab().history.seq, [1, 2, 3]);
        assert.equal(app.currentTab().history.series.cpu.length, 3);
      },
      { sampler },
    );
  });
  h.test("clicking the reading, or its arrows, moves through the watched metrics and wraps round", async () => {
    await withApp(async ({ app }) => {
      await app.pollNow();
      const shown = () => app.content.querySelector("[data-gui='scene']").dataset.metric;
      assert.equal(shown(), DEFAULT_METRICS[0]);
      app.content.querySelector("[data-gui='scene'] .scene-name").click();
      assert.equal(shown(), DEFAULT_METRICS[1]);
      app.content.querySelector("[data-gui='metric-next']").click();
      assert.equal(shown(), DEFAULT_METRICS[2]);
      app.content.querySelector("[data-gui='metric-prev']").click();
      app.content.querySelector("[data-gui='metric-prev']").click();
      app.content.querySelector("[data-gui='metric-prev']").click();
      assert.equal(shown(), DEFAULT_METRICS[DEFAULT_METRICS.length - 1], "back past the first wraps to the last");
    });
  });
  h.test("the whole-list view shows one row per metric, and the window is as tall as its rows", async () => {
    await withApp(async ({ app }) => {
      await app.pollNow();
      const single = parseFloat(app.shell.style.height);
      app.settings.sceneMode = "all";
      app.applyAll();
      app.renderMonitor();
      const rows = [...app.content.querySelectorAll("[data-gui='metric']")];
      assert.deepEqual(
        rows.map((row) => row.dataset.metric),
        DEFAULT_METRICS,
      );
      assert.ok(app.content.querySelector("[data-gui='metric-head']"));
      assert.notEqual(parseFloat(app.shell.style.height), single, "the window took the rows' height");
      rows[1].click();
      assert.equal(app.currentTab().selectedMetric, DEFAULT_METRICS[1]);
      assert.ok(app.content.querySelector(`[data-metric="${DEFAULT_METRICS[1]}"]`).classList.contains("is-selected"));
      app.settings.sceneMode = "single";
      app.applyAll();
      app.renderMonitor();
      assert.equal(parseFloat(app.shell.style.height), single, "leaving the list gives the old size back");
    });
  });
  h.test("the overview shows all six parts on one screen, and pressing it again goes back", async () => {
    await withApp(async ({ app }) => {
      await app.pollNow();
      const before = { width: parseFloat(app.shell.style.width), height: parseFloat(app.shell.style.height) };
      const button = app.root.querySelector("[data-gui='overview-button']");
      assert.ok(button.title && button.querySelector("svg"));
      assert.equal(button.getAttribute("aria-pressed"), "false");
      await app.run("overview");
      await settle();
      assert.equal(app.settings.sceneMode, "overview");
      assert.equal(button.getAttribute("aria-pressed"), "true");
      const cards = [...app.content.querySelectorAll("[data-gui='overview-card']")];
      assert.deepEqual(cards.map((card) => card.dataset.section), SECTIONS);
      assert.equal(SECTIONS.length, 6);
      const card = (section) => app.content.querySelector(`[data-gui='overview-card'][data-section="${section}"]`);
      assert.equal(card("metrics").querySelectorAll("[data-gui='metric']").length, DEFAULT_METRICS.length);
      assert.equal(card("cores").querySelectorAll("[data-gui='core']").length, 8);
      assert.ok(card("processes").querySelectorAll("[data-gui='process']").length > 0, "the process list loads with the overview");
      assert.equal(card("disks").querySelectorAll("[data-gui='disk']").length, 2);
      assert.ok(card("network").querySelector("[data-gui='interface']"));
      assert.match(card("system").textContent, /TEST-PC/);
      for (const each of cards) {
        assert.ok(each.querySelector("[data-gui='overview-popout']").dataset.cmd.startsWith("popout:"), each.dataset.section);
        assertTitled(each);
      }
      assert.ok(parseFloat(app.shell.style.width) > before.width, "the window grew to hold the six cards");
      await app.pollNow({ force: true });
      assert.equal(app.content.querySelectorAll("[data-gui='overview-card']").length, 6, "a new reading redraws every card");
      await app.run("overview");
      await settle();
      assert.equal(app.settings.sceneMode, "single");
      assert.equal(button.getAttribute("aria-pressed"), "false");
      assert.equal(app.content.querySelector("[data-gui='overview']"), null);
      assert.ok(app.content.querySelector("[data-gui='scene']"));
      assert.equal(parseFloat(app.shell.style.width), before.width, "leaving gives the old size back");
      assert.equal(parseFloat(app.shell.style.height), before.height);
    });
  });
  h.test("a fresh start opens on the overview, every card with a gauge in its own colours", async () => {
    const platform = createMemoryPlatform();
    platform.settings = null;
    await withApp(async ({ app }) => {
      assert.equal(app.settings.sceneMode, "overview");
      await app.pollNow();
      const gauges = [...app.content.querySelectorAll("[data-gui='overview-card'] [data-gui='overview-gauge']")];
      assert.equal(gauges.length, 6);
      assert.deepEqual(gauges.map((gauge) => gauge.dataset.gaugeMetric), [DEFAULT_METRICS[0], "cpus", "processes", "drives", "interfaces", "memory"]);
      const strokes = gauges.map((gauge) => gauge.querySelector(".ov-gauge-fill").getAttribute("style"));
      assert.equal(new Set(strokes).size, 6, "each part has its own colours");
      for (const gauge of gauges) {
        const id = gauge.querySelector("linearGradient").id;
        assert.ok(gauge.querySelector(".ov-gauge-fill").getAttribute("style").includes(`url(#${id})`), id);
        assert.ok(gauge.querySelector(".ov-gauge-value, .ov-drive-pct").textContent.trim(), gauge.dataset.gaugeMetric);
      }
      // CPU at 95% is past its alert: its ring leaves its own colours for red.
      const cpu = [...app.content.querySelectorAll("[data-section='cores'] [data-gui='cpu-gauge']")];
      assert.deepEqual(cpu.map((ring) => ring.dataset.key), ["now", "peak", "average", "min"]);
      assert.equal(cpu[0].dataset.tone, "alert");
      assert.deepEqual(
        [...app.content.querySelectorAll("[data-section='cores'] [data-gui='cpu-stat']")].map((cell) => cell.dataset.stat),
        ["peak", "average", "min"],
        "the CPU list also names its peak, average and minimum",
      );
      // Every drive and every interface has a gauge of its own.
      const drives = [...app.content.querySelectorAll("[data-section='disks'] [data-gui='drive-gauge']")];
      assert.deepEqual(drives.map((ring) => ring.dataset.key), ["C:\\", "D:\\"]);
      assert.deepEqual(drives.map((ring) => ring.dataset.tone), ["warn", "ok"], "C: at 80% is amber, D: at 40% is fine");
      const nets = [...app.content.querySelectorAll("[data-section='network'] [data-gui='interface-gauge']")];
      assert.equal(nets.length, app.currentTab().data.network.interfaces.length);
      assert.equal(nets[0].dataset.key, "Wi-Fi");
      assert.match(nets[0].textContent, /↓.*↑/);
      assert.equal(app.content.querySelector("[data-section='system'] [data-gui='overview-gauge']").dataset.tone, "ok");
    }, { platform, sampler: createFakeSampler(() => ({ cpu: { usage: 95 } })) });
  });
  h.test("a card's menu shows that part alone in the window, and the overview row brings the rest back", async () => {
    await withApp(async ({ app }) => {
      await app.pollNow();
      await app.run("overview");
      await settle();
      app.content.querySelector("[data-gui='overview-card'][data-section='processes'] .ov-head").dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      document.querySelector('[data-menu="section"] .menu-item[data-cmd="focus:processes"]').click();
      await settle();
      assert.equal(app.settings.sceneMode, "focus");
      const cards = [...app.content.querySelectorAll("[data-gui='overview-card']")];
      assert.deepEqual(cards.map((card) => card.dataset.section), ["processes"]);
      assert.ok(cards[0].querySelector("[data-gui='overview-gauge']"), "alone, it keeps its gauge");
      assert.ok(cards[0].querySelectorAll("[data-gui='process']").length > 0);
      assertTitled(cards[0]);
      cards[0].dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      const menu = document.querySelector('[data-menu="section"]');
      assert.equal(menu.querySelector('[data-cmd^="focus:"]'), null, "already alone");
      assert.equal(menu.querySelector('[data-cmd="overview"]').title, app.t("cmd.overview"));
      assert.ok(menu.querySelector('[data-cmd="popout:processes"]'), "it can still get a window of its own");
      menu.querySelector('[data-cmd="overview"]').click();
      await settle();
      assert.equal(app.settings.sceneMode, "overview");
      assert.equal(app.content.querySelectorAll("[data-gui='overview-card']").length, 6);
      await app.run("overview");
      await settle();
      assert.equal(app.settings.sceneMode, "single", "the toolbar still goes back to the reading");
    });
  });
  h.test("a card moves by its three lines, resizes by its corner dots, keeps its place, and the menu resets it", async () => {
    await withApp(async ({ app, platform }) => {
      await app.pollNow();
      await app.run("overview");
      await settle();
      const card = (section) => app.content.querySelector(`[data-gui='overview-card'][data-section="${section}"]`);
      const move = card("disks").querySelector("[data-gui='overview-move']");
      assert.ok(move.title && move.querySelector("svg"));
      assert.equal(move.nextElementSibling.className, "ov-icon", "the move marker sits left of the icon");
      assert.ok(card("disks").querySelector("[data-gui='overview-resize'] .grip-svg"));
      assert.equal(app.settings.overviewLayout, null);
      const windowBefore = { width: parseFloat(app.shell.style.width), height: parseFloat(app.shell.style.height) };
      pointer(move, "pointerdown", 100, 100);
      const layout = app.settings.overviewLayout;
      assert.deepEqual(Object.keys(layout), SECTIONS, "the first move fixes every card's place");
      const from = { ...layout.disks };
      assert.equal(layout.disks.z, 6, "the card being moved comes to the front");
      assert.ok(app.content.querySelector("[data-gui='overview']").classList.contains("is-free"));
      pointer(document, "pointermove", 150, 140);
      await app.pollNow({ force: true });
      assert.ok(card("disks").classList.contains("is-dragging"), "a new reading waits until the card is dropped");
      pointer(document, "pointerup", 150, 140);
      await settle();
      assert.deepEqual(app.settings.overviewLayout.disks, { ...from, x: from.x + 50, y: from.y + 40 });
      assert.equal(card("disks").style.left, `${from.x + 50}px`);
      assert.equal(parseFloat(app.shell.style.width), windowBefore.width, "moving a card does not move or size the window");
      assert.equal(parseFloat(app.shell.style.height), windowBefore.height);
      const grip = card("cores").querySelector("[data-gui='overview-resize']");
      const coresFrom = { ...app.settings.overviewLayout.cores };
      pointer(grip, "pointerdown", 300, 300);
      pointer(document, "pointermove", 380, 260);
      pointer(document, "pointerup", 380, 260);
      await settle();
      const cores = app.settings.overviewLayout.cores;
      assert.deepEqual([cores.x, cores.y, cores.width, cores.height], [coresFrom.x, coresFrom.y, coresFrom.width + 80, coresFrom.height - 40]);
      assert.equal(card("cores").style.width, `${coresFrom.width + 80}px`);
      await app.pollNow({ force: true });
      assert.equal(card("cores").style.width, `${coresFrom.width + 80}px`, "a new reading keeps the size");
      assert.deepEqual(platform.settings.overviewLayout.cores, cores, "the layout is saved");
      card("cores").querySelector(".ov-head").dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      document.querySelector('[data-menu="section"] .menu-item[data-cmd="arrange-cards"]').click();
      await settle();
      const tidy = app.settings.overviewLayout;
      assert.deepEqual(tidy.cores.width, cores.width, "arranging keeps the sizes");
      for (const p of SECTIONS) for (const q of SECTIONS) {
        if (p >= q) continue;
        const A = tidy[p];
        const B = tidy[q];
        assert.ok(A.x + A.width <= B.x || B.x + B.width <= A.x || A.y + A.height <= B.y || B.y + B.height <= A.y, `${p} and ${q} overlap`);
      }
      assert.equal(card("disks").style.left, `${tidy.disks.x}px`);
      assert.deepEqual(platform.settings.overviewLayout, tidy, "the tidy layout is saved");
      card("cores").querySelector(".ov-head").dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      document.querySelector('[data-menu="section"] .menu-item[data-cmd="reset-card-layout"]').click();
      await settle();
      assert.equal(app.settings.overviewLayout, null);
      assert.equal(app.content.querySelector("[data-gui='overview']").classList.contains("is-free"), false, "back to the folding grid");
      assert.equal(card("cores").getAttribute("style"), null);
    });
  });
  h.test("an empty part of a card's title bar moves the card too; a plain click or its buttons do not", async () => {
    await withApp(async ({ app }) => {
      await app.pollNow();
      await app.run("overview");
      await settle();
      const card = (section) => app.content.querySelector(`[data-gui='overview-card'][data-section="${section}"]`);
      const head = card("network").querySelector(".ov-head");
      assert.equal(head.dataset.noDrag, "1", "the title bar no longer drags the window in the overview");
      pointer(head, "pointerdown", 200, 50);
      pointer(document, "pointermove", 202, 51);
      pointer(document, "pointerup", 202, 51);
      await settle();
      assert.equal(app.settings.overviewLayout, null, "a click without travel leaves the grid alone");
      const pop = card("network").querySelector("[data-gui='overview-popout']");
      pointer(pop, "pointerdown", 300, 50);
      pointer(document, "pointermove", 360, 90);
      pointer(document, "pointerup", 360, 90);
      await settle();
      assert.equal(app.settings.overviewLayout, null, "the card's buttons stay buttons");
      document.querySelectorAll('[data-popup="panel"] [data-action="close"]').forEach((button) => button.click());
      await settle();
      pointer(card("network").querySelector(".ov-title"), "pointerdown", 200, 50);
      pointer(document, "pointermove", 230, 50);
      const from = { ...app.settings.overviewLayout.network };
      pointer(document, "pointermove", 270, 110);
      pointer(document, "pointerup", 270, 110);
      await settle();
      const moved = app.settings.overviewLayout.network;
      assert.deepEqual([moved.x, moved.y, moved.width, moved.height], [from.x + 40, from.y + 60, from.width, from.height]);
      assert.equal(moved.z, 6, "it comes to the front");
      assert.equal(card("network").style.left, `${moved.x}px`);
      await app.run("focus:network");
      await settle();
      assert.equal(card("network").querySelector(".ov-head").dataset.cardMove, undefined, "a part shown alone does not move");
      await app.run("overview");
    });
  });
  h.test("the cards get a status bar, so the window's resize marker has its own place", async () => {
    await withApp(async ({ app }) => {
      await app.pollNow();
      const bar = app.root.querySelector("[data-gui='status-bar']");
      assert.equal(bar.hidden, true, "the single reading has no status bar");
      await app.run("overview");
      await settle();
      assert.equal(bar.hidden, false);
      assert.ok(app.frame.classList.contains("has-status-bar"));
      const text = () => bar.querySelector("[data-gui='status-text']").textContent;
      assert.match(text(), /TEST-PC/);
      assert.ok(text().includes(app.t("status.layoutGrid")), text());
      const move = app.content.querySelector("[data-section='disks'] [data-gui='overview-move']");
      pointer(move, "pointerdown", 100, 100);
      pointer(document, "pointermove", 140, 100);
      pointer(document, "pointerup", 140, 100);
      await settle();
      assert.ok(text().includes(app.t("status.layoutPlaced")), text());
      await app.run("focus:cores");
      await settle();
      assert.equal(bar.hidden, false, "one part alone keeps it");
      assert.ok(text().includes(app.t("status.alone", { n: app.t("panel.cores") })), text());
      await app.run("overview");
      await app.run("overview");
      await settle();
      assert.equal(bar.hidden, true);
      assert.equal(app.frame.classList.contains("has-status-bar"), false);
    });
  });
  h.test("a card resizes from its top and left edges too", async () => {
    await withApp(async ({ app }) => {
      await app.pollNow();
      await app.run("overview");
      await settle();
      const card = (section) => app.content.querySelector(`[data-gui='overview-card'][data-section="${section}"]`);
      const edge = (name) => card("system").querySelector(`[data-gui='overview-edge'][data-edge="${name}"]`);
      pointer(edge("w"), "pointerdown", 500, 400);
      const from = { ...app.settings.overviewLayout.system };
      pointer(document, "pointermove", 440, 400);
      assert.equal(app.content.style.getPropertyValue("--card-cursor"), "ew-resize", "the pointer keeps the edge's shape");
      pointer(document, "pointerup", 440, 400);
      await settle();
      let rect = app.settings.overviewLayout.system;
      assert.deepEqual([rect.x, rect.width, rect.y, rect.height], [from.x - 60, from.width + 60, from.y, from.height], "the right edge stays");
      pointer(edge("n"), "pointerdown", 500, 400);
      pointer(document, "pointermove", 500, 430);
      pointer(document, "pointerup", 500, 430);
      await settle();
      rect = app.settings.overviewLayout.system;
      assert.deepEqual([rect.y, rect.height], [from.y + 30, from.height - 30], "the bottom edge stays");
      assert.equal(card("system").style.top, `${from.y + 30}px`);
      assert.equal(app.content.style.getPropertyValue("--card-cursor"), "");
    });
  });
  h.test("a card layout is saved by name, loaded back, kept for the next launch, and deleted", async () => {
    await withApp(async ({ app, platform }) => {
      await app.pollNow();
      await app.run("overview");
      await settle();
      const card = (section) => app.content.querySelector(`[data-gui='overview-card'][data-section="${section}"]`);
      const dialog = async () => {
        const pending = app.run("card-layouts");
        await settle();
        return { pending, popup: document.querySelector('[data-popup="card-layouts"]') };
      };
      const press = (popup, action) => pointer(popup.querySelector(`[data-action="${action}"]`), "pointerup", 5, 5);
      // From the grid: saving takes the cards where they are.
      let { pending, popup } = await dialog();
      assert.equal(popup.querySelector('[data-field="name"]').value, app.t("msg.layoutDefaultName", { n: 1 }));
      assert.equal(popup.querySelector('[data-action="load"]'), null, "nothing to load yet");
      assertTitled(popup);
      popup.querySelector('[data-field="name"]').value = "Desk";
      press(popup, "save");
      await pending;
      await settle();
      const desk = JSON.parse(JSON.stringify(app.settings.overviewLayout));
      const status = () => app.root.querySelector("[data-gui='status-text']").textContent;
      assert.ok(status().includes(app.t("status.layoutNamed", { n: "Desk" })), status());
      assert.deepEqual(app.settings.savedCardLayouts.map((item) => item.name), ["Desk"]);
      assert.deepEqual(platform.settings.savedCardLayouts[0].layout, desk, "kept in settings.json");
      // Move a card, then bring the saved layout back.
      pointer(card("disks").querySelector("[data-gui='overview-move']"), "pointerdown", 100, 100);
      pointer(document, "pointermove", 400, 300);
      pointer(document, "pointerup", 400, 300);
      await settle();
      assert.notDeepEqual(app.settings.overviewLayout.disks, desk.disks);
      ({ pending, popup } = await dialog());
      assert.equal(popup.querySelector('[data-field="saved"]').value, "Desk");
      press(popup, "load");
      await pending;
      await settle();
      assert.deepEqual([app.settings.overviewLayout.disks.x, app.settings.overviewLayout.disks.y], [desk.disks.x, desk.disks.y]);
      assert.equal(card("disks").style.left, `${desk.disks.x}px`);
      assert.ok(status().includes(app.t("status.layoutNamed", { n: "Desk" })), status());
      // The next launch reads the same list.
      const next = sanitizeSettings(JSON.parse(JSON.stringify(platform.settings)));
      assert.deepEqual(next.savedCardLayouts.map((item) => item.name), ["Desk"]);
      ({ pending, popup } = await dialog());
      press(popup, "delete");
      await pending;
      await settle();
      assert.deepEqual(app.settings.savedCardLayouts, []);
      assert.deepEqual(platform.settings.savedCardLayouts, []);
    });
  });
  h.test("sorting the process card in the overview reorders it in place", async () => {
    await withApp(async ({ app }) => {
      await app.pollNow();
      await app.run("overview");
      await settle();
      app.content.querySelector("[data-gui='overview-card'][data-section='processes'] [data-sort='name']").click();
      await settle();
      const sorted = app.content.querySelector("[data-gui='overview-card'][data-section='processes'] .sort-btn.is-sorted");
      assert.equal(sorted.dataset.sort, "name");
    });
  });
  h.test("a card's button opens that part in a window of its own, the metrics list included", async () => {
    await withApp(async ({ app }) => {
      await app.pollNow();
      await app.run("overview");
      await settle();
      for (const section of SECTIONS) {
        const pop = app.content.querySelector(`[data-gui='overview-card'][data-section="${section}"] [data-gui='overview-popout']`);
        pointer(pop, "pointerup", 5, 5);
        await settle();
        const popup = document.querySelector(`[data-popup="panel"][data-panel-kind="${section}"]`);
        assert.ok(popup, section);
        assert.equal(popup.querySelector("[data-gui='empty']"), null, `${section} has its rows`);
        popup.querySelector('[data-action="close"]').click();
        await settle();
      }
      assert.equal(document.querySelector('[data-popup="panel"]'), null);
    });
  });
  h.test("right-clicking a card offers that part, then every other one, in a window of its own", async () => {
    await withApp(async ({ app }) => {
      await app.pollNow();
      await app.run("overview");
      await settle();
      const card = app.content.querySelector("[data-gui='overview-card'][data-section='disks']");
      card.querySelector("[data-gui='disk']").dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 60 }));
      const menu = document.querySelector('[data-menu="section"]');
      assert.ok(menu, "the part's own menu");
      const cmds = [...menu.querySelectorAll(".menu-item")].map((row) => row.dataset.cmd);
      assert.equal(cmds[0], "popout:disks");
      for (const section of SECTIONS) assert.ok(cmds.includes(`popout:${section}`), section);
      assert.ok(cmds.includes("overview"), "and a way out of the overview");
      const icons = [...menu.querySelectorAll(".menu-icon")].map((cell) => cell.innerHTML);
      assert.equal(new Set(icons).size, icons.length, "no two rows share a picture");
      menu.querySelector('.menu-item[data-cmd="popout:disks"]').click();
      await settle();
      const popup = document.querySelector('[data-popup="panel"][data-panel-kind="disks"]');
      assert.ok(popup);
      popup.querySelector('[data-action="close"]').click();
      await settle();
      app.content.querySelector("[data-gui='overview-card'][data-section='system'] .ov-head").dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      document.querySelector('[data-menu="section"] .menu-item[data-cmd="popout:metrics"]').click();
      await settle();
      const metrics = document.querySelector('[data-popup="panel"][data-panel-kind="metrics"]');
      assert.ok(metrics, "another part from the same menu");
      assert.equal(metrics.querySelectorAll("[data-gui='metric']").length, DEFAULT_METRICS.length);
      metrics.querySelector('[data-action="close"]').click();
      await settle();
      assert.deepEqual([...app.i18n.missing], []);
    });
  });
  h.test("the window and metric menus switch the overview on and off", async () => {
    await withApp(async ({ app }) => {
      await app.pollNow();
      app.root.querySelector("[data-gui='titlebar']").dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      const row = document.querySelector('[data-menu="window"] .menu-item[data-cmd="overview"]');
      assert.equal(row.title, app.t("cmd.overview"));
      row.click();
      await settle();
      assert.equal(app.settings.sceneMode, "overview");
      app.root.querySelector("[data-gui='titlebar']").dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      const off = document.querySelector('[data-menu="window"] .menu-item[data-cmd="overview"]');
      assert.equal(off.title, app.t("cmd.overviewOff"));
      off.click();
      await settle();
      assert.equal(app.settings.sceneMode, "single");
    });
  });
  h.test("a metric past its alert turns red and says so once, and once more when it is back", async () => {
    let usage = 30;
    const sampler = createFakeSampler(() => ({ cpu: { usage } }));
    await withApp(
      async ({ app }) => {
        const toast = app.root.querySelector("[data-gui='toast']");
        await app.pollNow();
        assert.equal(toast.hidden, true);
        usage = 97;
        await app.pollNow();
        assert.equal(app.content.querySelector("[data-gui='scene']").dataset.tone, "alert");
        assert.match(toast.textContent, /CPU: 97%.*경고 기준을 넘었습니다/);
        toast.textContent = "";
        await app.pollNow();
        assert.equal(toast.textContent, "", "still past it: nothing new to say");
        usage = 40;
        await app.pollNow();
        assert.match(toast.textContent, /CPU/);
        assert.equal(app.content.querySelector("[data-gui='scene']").dataset.tone, "ok");
      },
      { sampler },
    );
  });
  h.test("with alert messages off the tone still changes but nothing pops up", async () => {
    const sampler = createFakeSampler(() => ({ cpu: { usage: 99 } }));
    await withApp(
      async ({ app }) => {
        app.settings.alertNotify = false;
        await app.pollNow();
        assert.equal(app.content.querySelector("[data-gui='scene']").dataset.tone, "alert");
        assert.equal(app.root.querySelector("[data-gui='toast']").hidden, true);
      },
      { sampler },
    );
  });
  h.test("a reading without a value stays grey instead of pretending to be fine", async () => {
    const sampler = createFakeSampler(() => ({ battery: null }));
    await withApp(
      async ({ app }) => {
        await app.pollNow();
        app.selectMetric("battery");
        assert.equal(app.content.querySelector("[data-gui='scene']").dataset.tone, "idle");
        assert.equal(app.content.querySelector(".scene-price").textContent, "—");
      },
      { sampler },
    );
  });
  h.test("a page with only the browser to ask says how to get the full readings", async () => {
    const sampler = createFakeSampler(() => ({ browserOnly: true, cpu: { usage: null, cores: [] } }));
    await withApp(
      async ({ app }) => {
        await app.pollNow();
        const hint = app.content.querySelector("[data-gui='browser-hint']");
        assert.ok(hint);
        assert.match(hint.textContent, /mysysmon-web/);
        app.settings.sceneMode = "all";
        app.renderMonitor();
        assert.ok(app.content.querySelector("[data-gui='browser-hint']"), "the list says it too");
      },
      { sampler },
    );
  });
  h.test("units in Settings change how sizes and temperatures read", async () => {
    await withApp(async ({ app }) => {
      app.addMetric("temperature");
      await app.pollNow();
      app.selectMetric("temperature");
      assert.equal(app.content.querySelector(".scene-price").textContent, "61°C");
      app.settings.tempUnit = "f";
      app.renderMonitor();
      assert.equal(app.content.querySelector(".scene-price").textContent, "142°F");
    });
  });

  h.category("Other computers");
  h.test("a window pointed at another computer reads that computer's server", async () => {
    const remote = createFakeSampler(() => ({ info: { hostName: "SERVER-01", os: "Linux", logicalCores: 8 } }));
    const local = createFakeSampler();
    await withApp(
      async ({ app }) => {
        await app.pollNow();
        assert.equal(app.currentTab().data.info.hostName, "TEST-PC");
        app.applyHost("10.0.0.2:7878");
        assert.equal(app.currentTab().data, null, "nothing from this computer stays on screen");
        assert.equal(app.currentTab().history.seq.length, 0);
        await app.pollNow({ force: true });
        assert.equal(app.currentTab().data.info.hostName, "SERVER-01");
        assert.match(app.content.querySelector(".scene-note").textContent, /10\.0\.0\.2:7878/);
        assert.equal(app.settings.defaultBoard.host, "http://10.0.0.2:7878", "kept for the next launch");
        app.undo();
        assert.equal(app.currentTab().board.host, "");
      },
      { sampler: local, fetch: remoteFetch(remote) },
    );
  });
  h.test("a computer that does not answer, or wants a token, says so in the window", async () => {
    await withApp(
      async ({ app }) => {
        app.applyHost("10.0.0.9:7878");
        await app.pollNow({ force: true });
        assert.match(app.content.querySelector("[data-gui='empty']").textContent, /10\.0\.0\.9:7878에 연결하지 못했습니다/);
        assert.match(app.root.querySelector("[data-gui='toast']").textContent, /연결하지 못했습니다/);
      },
      { fetch: async () => Promise.reject(new Error("refused")) },
    );
    await withApp(
      async ({ app }) => {
        app.applyHost("10.0.0.2:7878");
        await app.pollNow({ force: true });
        assert.match(app.content.querySelector("[data-gui='empty']").textContent, /token=/);
        app.applyHost("10.0.0.2:7878/?token=abc");
        await app.pollNow({ force: true });
        assert.equal(app.currentTab().error, "");
        assert.equal(app.currentTab().data.info.hostName, "TEST-PC");
      },
      { fetch: remoteFetch(createFakeSampler(), { token: "abc" }) },
    );
  });

  h.category("Panels");
  h.test("each toolbar button opens its own panel, titled and closable", async () => {
    await withApp(async ({ app }) => {
      await app.pollNow();
      for (const panel of PANELS) {
        const opened = await openPanel(app, panel);
        assert.equal(opened.popup.dataset.panelKind, panel);
        assert.ok(opened.popup.querySelector(".popup-title").textContent.trim(), panel);
        assert.equal(opened.popup.querySelector("[data-gui='empty']"), null, `${panel} has its rows`);
        assertTitled(opened.popup);
        await opened.close();
        assert.equal(document.querySelector('[data-popup="panel"]'), null, `${panel} closed`);
      }
    });
  });
  h.test("the panels show cores, drives, interfaces and the system", async () => {
    await withApp(async ({ app }) => {
      await app.pollNow();
      let opened = await openPanel(app, "cores");
      assert.equal(opened.popup.querySelectorAll("[data-gui='core']").length, 8);
      assert.ok(opened.popup.querySelector("[data-gui='panel-chart'] svg"));
      await opened.close();
      opened = await openPanel(app, "disks");
      assert.deepEqual(
        [...opened.popup.querySelectorAll("[data-gui='disk']")].map((row) => row.dataset.mount),
        ["C:\\", "D:\\"],
      );
      // C: is 80% full: amber, ten points before its 90% alert. D: at 40% is fine.
      assert.equal(opened.popup.querySelector('[data-mount="C:\\\\"]').dataset.tone, "warn");
      assert.equal(opened.popup.querySelector('[data-mount="D:\\\\"]').dataset.tone, "ok");
      await opened.close();
      opened = await openPanel(app, "network");
      assert.equal(opened.popup.querySelector("[data-gui='interface']").dataset.interface, "Wi-Fi");
      await opened.close();
      opened = await openPanel(app, "system");
      const text = opened.popup.textContent;
      for (const part of ["TEST-PC", "Windows 11 Home", "Test CPU 8-Core", "x86_64"]) assert.ok(text.includes(part), part);
      await opened.close();
    });
  });
  h.test("the process list loads when opened and sorts by the column pressed", async () => {
    const sampler = createFakeSampler();
    await withApp(
      async ({ app }) => {
        await app.pollNow();
        const opened = await openPanel(app, "processes");
        await waitFor(() => opened.popup.querySelectorAll("[data-gui='process']").length === 15, "the process rows");
        assert.equal(opened.popup.querySelector("[data-gui='process']").dataset.pid, "1000", "busiest first");
        assert.match(opened.popup.querySelector("[data-gui='process-total']").textContent, /40/);
        // The titles and the rows share one set of columns, so each title stands over its values.
        for (const [head, row] of [["process-head", "process"], ["disk-head", "disk"], ["net-head", "interface"], ["metric-head", "metric"]]) {
          const titles = opened.popup.ownerDocument.querySelector(`[data-gui='${head}']`);
          const first = opened.popup.ownerDocument.querySelector(`[data-gui='${row}']`);
          if (titles && first) assert.equal(titles.children.length, first.children.length, `${head} columns`);
        }
        opened.popup.querySelector('[data-gui="process-sort"][data-sort="memory"]').click();
        await waitFor(() => opened.popup.querySelector("[data-gui='process']")?.dataset.pid === "1039", "sorted by memory");
        assert.equal(sampler.processCalls.at(-1).sort, "memory");
        assert.equal(sampler.processCalls.at(-1).limit, 15);
        assert.equal(opened.popup.querySelector('[data-sort="memory"]').getAttribute("aria-pressed"), "true");
        await opened.close();
      },
      { sampler },
    );
  });
  h.test("an open panel follows each new reading", async () => {
    let busy = 10;
    const sampler = createFakeSampler(() => ({ cpu: { cores: [{ usage: busy, freq: 3400 }] } }));
    await withApp(
      async ({ app }) => {
        await app.pollNow();
        const opened = await openPanel(app, "cores");
        assert.match(opened.popup.querySelector("[data-gui='core']").textContent, /10%/);
        busy = 88;
        await app.pollNow();
        assert.match(opened.popup.querySelector("[data-gui='core']").textContent, /88%/);
        await opened.close();
        busy = 50;
        await app.pollNow();
        assert.equal(app.openPanels.has("cores"), false, "a closed panel is no longer redrawn");
      },
      { sampler },
    );
  });

  h.category("Settings");
  h.test("Settings has General, Metrics, Alerts, Data, Appearance and Background pages", async () => {
    await withApp(async ({ app }) => {
      const pending = app.showSettings("general");
      await settle();
      const popup = document.querySelector('[data-popup="settings"]');
      assert.deepEqual(
        [...popup.querySelectorAll("[data-gui='popup-tab']")].map((tab) => tab.dataset.tab),
        ["general", "metrics", "alerts", "data", "appearance", "wallpaper"],
      );
      for (const field of ["language", "byteUnits", "tempUnit", "updateSeconds", "startAtLogin"]) {
        assert.ok(popup.querySelector(`.popup-panel[data-panel="general"] [data-field="${field}"]`), field);
      }
      for (const field of ["metric", "sceneMode", "rotateSeconds", "processLimit", "processSort"]) {
        assert.ok(popup.querySelector(`.popup-panel[data-panel="metrics"] [data-field="${field}"]`), field);
      }
      for (const field of ["alert-cpu", "alert-memory", "alert-swap", "alert-disk", "alert-temperature", "alert-battery", "alertNotify"]) {
        assert.ok(popup.querySelector(`.popup-panel[data-panel="alerts"] [data-field="${field}"]`), field);
      }
      assert.ok(popup.querySelector('.popup-panel[data-panel="data"] [data-field="host"]'));
      assertTitled(popup);
      popup.querySelector('[data-action="cancel"]').click();
      await pending;
    });
  });
  h.test("a metric added in Settings shows at once, Cancel drops it and OK keeps it", async () => {
    await withApp(async ({ app, platform }) => {
      let pending = app.showSettings("metrics");
      await settle();
      let popup = document.querySelector('[data-popup="settings"]');
      const picker = popup.querySelector('[data-field="metric"]');
      assert.equal([...picker.options].some((option) => option.value === "cpu"), false, "a watched metric is not offered again");
      picker.value = "temperature";
      popup.querySelector('[data-action="add-metric"]').click();
      await settle();
      assert.ok(app.currentTab().board.metrics.includes("temperature"));
      assert.equal(popup.querySelectorAll("[data-watch]").length, DEFAULT_METRICS.length + 1);
      assert.match(app.root.querySelector("[data-gui='toast']").textContent, /온도/);
      popup.querySelector('[data-action="cancel"]').click();
      await pending;
      assert.equal(app.currentTab().board.metrics.includes("temperature"), false, "Cancel takes it back");

      pending = app.showSettings("metrics");
      await settle();
      popup = document.querySelector('[data-popup="settings"]');
      popup.querySelector('[data-field="metric"]').value = "uptime";
      popup.querySelector('[data-action="add-metric"]').click();
      await settle();
      popup.querySelector('[data-action="ok"]').click();
      await pending;
      assert.deepEqual(app.currentTab().board.metrics, [...DEFAULT_METRICS, "uptime"]);
      assert.deepEqual(platform.settings.defaultBoard.metrics, [...DEFAULT_METRICS, "uptime"], "kept for the next launch");
      app.undo();
      assert.deepEqual(app.currentTab().board.metrics, DEFAULT_METRICS, "one Undo takes back the whole Settings visit");
    });
  });
  h.test("a metric is removed from the list, but never the last one", async () => {
    await withApp(async ({ app }) => {
      const pending = app.showSettings("metrics");
      await settle();
      const popup = document.querySelector('[data-popup="settings"]');
      popup.querySelector('[data-action="metric-remove"][data-symbol="memory"]').click();
      await settle();
      assert.equal(app.currentTab().board.metrics.includes("memory"), false);
      assert.equal(popup.querySelector('[data-watch="memory"]'), null);
      assert.ok([...popup.querySelector('[data-field="metric"]').options].some((option) => option.value === "memory"), "it can be added again");
      for (const id of DEFAULT_METRICS.slice(1)) app.removeMetric(id);
      assert.deepEqual(app.currentTab().board.metrics, ["cpu"]);
      assert.equal(app.removeMetric("cpu"), "last");
      assert.match(app.root.querySelector("[data-gui='toast']").textContent, /마지막 지표/);
      popup.querySelector('[data-action="ok"]').click();
      await pending;
    });
  });
  h.test("an alert line changed in Settings decides the tone of the next reading", async () => {
    const sampler = createFakeSampler(() => ({ cpu: { usage: 60 } }));
    await withApp(
      async ({ app }) => {
        await app.pollNow();
        assert.equal(app.content.querySelector("[data-gui='scene']").dataset.tone, "ok");
        const pending = app.showSettings("alerts");
        await settle();
        const popup = document.querySelector('[data-popup="settings"]');
        popup.querySelector('[data-field="alert-cpu"]').value = "50";
        popup.querySelector('[data-action="ok"]').click();
        await pending;
        assert.equal(app.settings.alerts.cpu, 50);
        await app.pollNow();
        assert.equal(app.content.querySelector("[data-gui='scene']").dataset.tone, "alert");
      },
      { sampler },
    );
  });
  h.test("the update interval reaches the sampler", async () => {
    const sampler = createFakeSampler();
    await withApp(
      async ({ app }) => {
        const pending = app.showSettings("general");
        await settle();
        const popup = document.querySelector('[data-popup="settings"]');
        popup.querySelector('[data-field="updateSeconds"]').value = "5";
        popup.querySelector('[data-action="ok"]').click();
        await pending;
        await settle();
        assert.equal(app.settings.updateSeconds, 5);
        assert.equal(sampler.intervals.at(-1), 5000);
      },
      { sampler },
    );
  });
  h.test("Test connection reports what answers at the address, and Enter does the same", async () => {
    await withApp(
      async ({ app }) => {
        const pending = app.showSettings("data");
        await settle();
        const popup = document.querySelector('[data-popup="settings"]');
        const host = popup.querySelector('[data-field="host"]');
        const status = () => popup.querySelector('[data-row="hostStatus"]').textContent;
        host.value = "10.0.0.2:7878";
        popup.querySelector('[data-action="test-host"]').click();
        await waitFor(() => /SERVER-01/.test(status()), "the answer");
        host.value = "10.0.0.3:7878";
        host.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        await waitFor(() => /10\.0\.0\.3:7878/.test(status()), "the failure");
        assert.match(status(), /연결하지 못했습니다/);
        host.value = "10.0.0.2:7878";
        popup.querySelector('[data-action="ok"]').click();
        await pending;
        assert.equal(app.currentTab().board.host, "http://10.0.0.2:7878");
      },
      {
        fetch: async (url, options) => {
          if (String(url).includes("10.0.0.3")) throw new Error("refused");
          return remoteFetch(createFakeSampler(() => ({ info: { hostName: "SERVER-01" } })))(url, options);
        },
      },
    );
  });
  h.test("Reset puts every page back to the defaults before OK", async () => {
    await withApp(async ({ app }) => {
      app.settings.alerts.cpu = 40;
      app.settings.tempUnit = "f";
      const pending = app.showSettings("alerts");
      await settle();
      const popup = document.querySelector('[data-popup="settings"]');
      assert.equal(popup.querySelector('[data-field="alert-cpu"]').value, "40");
      popup.querySelector('[data-action="reset"]').click();
      await settle();
      assert.equal(popup.querySelector('[data-field="alert-cpu"]').value, "90");
      assert.equal(popup.querySelector('[data-field="tempUnit"]').value, "c");
      popup.querySelector('[data-action="ok"]').click();
      await pending;
      assert.equal(app.settings.alerts.cpu, 90);
      assert.equal(app.settings.tempUnit, "c");
    });
  });
  h.test("English shows every text without a missing key", async () => {
    await withApp(async ({ app }) => {
      await app.setLanguage("en");
      await app.pollNow();
      app.settings.sceneMode = "all";
      app.renderMonitor();
      assert.match(app.content.textContent, /Memory/);
      for (const panel of PANELS) {
        const opened = await openPanel(app, panel);
        await opened.close();
      }
      const pending = app.showSettings("general");
      await settle();
      document.querySelector('[data-popup="settings"] [data-action="cancel"]').click();
      await pending;
      app.openMenu("context", { clientX: 10, clientY: 10 });
      app.closeMenu();
      app.openMenu("window", { clientX: 10, clientY: 10 });
      app.closeMenu();
      assert.deepEqual([...app.i18n.missing], []);
    });
  });

  h.category("Menus and keys");
  h.test("right-clicking a reading opens the metric menu, and it acts on that metric", async () => {
    await withApp(async ({ app, platform }) => {
      await app.pollNow();
      app.content.querySelector("[data-gui='scene']").dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 50, clientY: 50 }));
      const menu = document.querySelector('[data-menu="context"]');
      assert.ok(menu);
      const enabled = (cmd) => menu.querySelector(`.menu-item[data-cmd="${cmd}"]`)?.dataset.enabled;
      assert.equal(enabled("next-metric"), "true");
      assert.equal(enabled("remove-metric"), "true");
      assert.equal(enabled("detach-metric"), "false", "the test page cannot open another window");
      menu.querySelector('.menu-item[data-cmd="copy"]').click();
      await settle();
      assert.match(platform.clipboardText, /^CPU/);
      app.content.querySelector("[data-gui='scene']").dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      document.querySelector('[data-menu="context"] .menu-item[data-cmd="remove-metric"]').click();
      await settle();
      assert.equal(app.currentTab().board.metrics.includes("cpu"), false);
    });
  });
  h.test("right-clicking the title bar opens the window menu", async () => {
    await withApp(async ({ app }) => {
      app.root.querySelector("[data-gui='titlebar']").dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      const menu = document.querySelector('[data-menu="window"]');
      assert.ok(menu);
      for (const cmd of ["refresh", "print", "download", "settings", "about", "exit"]) {
        assert.ok(menu.querySelector(`.menu-item[data-cmd="${cmd}"]`), cmd);
      }
      press("Escape");
      assert.equal(document.querySelector('[data-menu="window"]'), null);
    });
  });
  h.test("F5 reads again and Ctrl+Z / Ctrl+Y undo and redo", async () => {
    const sampler = createFakeSampler();
    await withApp(
      async ({ app }) => {
        press("F5");
        await waitFor(() => app.currentTab().data?.seq === 1, "the F5 reading");
        app.removeMetric("memory");
        press("z", { ctrlKey: true });
        assert.ok(app.currentTab().board.metrics.includes("memory"));
        press("y", { ctrlKey: true });
        assert.equal(app.currentTab().board.metrics.includes("memory"), false);
      },
      { sampler },
    );
  });

  h.category("Saving and printing");
  h.test("Save current values writes the reading, its history and the processes as JSON", async () => {
    await withApp(async ({ app, platform }) => {
      await app.pollNow();
      await app.pollNow();
      platform.nextSavePath = "C:/out/now.json";
      await app.run("download");
      const saved = JSON.parse(platform.files.get("C:/out/now.json"));
      assert.equal(saved.format, "mysysmon-snapshot");
      assert.equal(saved.snapshot.info.hostName, "TEST-PC");
      assert.equal(saved.snapshot.history, undefined);
      assert.deepEqual(saved.history.seq, [1, 2]);
      assert.equal(saved.processes.list.length, 15);
      assert.deepEqual(saved.board.metrics, DEFAULT_METRICS);
      assert.equal(app.settings.lastDirectory, "C:/out");
    });
  });
  h.test("saving before the first reading explains there is nothing yet", async () => {
    await withApp(async ({ app, platform }) => {
      platform.nextSavePath = "C:/out/now.json";
      await app.run("download");
      await settle();
      const popup = document.querySelector('[data-popup="error"]');
      assert.ok(popup);
      assert.match(popup.textContent, /저장할 값이 아직 없습니다/);
      assert.equal(platform.files.size, 0);
      popup.querySelector('[data-action="close"]').click();
    });
  });
  h.test("Print previews the readings and sends them to the printer", async () => {
    await withApp(async ({ app, platform }) => {
      await app.pollNow();
      const pending = app.run("print");
      await waitFor(() => document.querySelector('[data-popup="print"]'), "the print window");
      const popup = document.querySelector('[data-popup="print"]');
      assertTitled(popup);
      popup.querySelector('[data-action="print"]').click();
      await pending;
      assert.equal(platform.prints.length, 1);
      assert.match(platform.prints[0].html, /TEST-PC/);
      assert.match(platform.prints[0].html, /CPU/);
    });
  });
  h.test("settings written by another window are taken over without losing this window's board", async () => {
    await withApp(async ({ app }) => {
      app.addMetric("uptime");
      const shared = sanitizeSettings({ ...app.settings, theme: "light-paper", language: "en" });
      app.takeSharedSettings(shared);
      assert.equal(app.settings.language, "en");
      assert.ok(app.currentTab().board.metrics.includes("uptime"));
    });
  });
}

async function waitFor(check, label = "condition") {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`timed out waiting for ${label}`);
}

async function openPanel(app, panel) {
  const pending = app.run(panel);
  await settle();
  const popup = document.querySelector(`[data-popup="panel"][data-panel-kind="${panel}"]`);
  assert.ok(popup, panel);
  return {
    popup,
    close: async () => {
      popup.querySelector('[data-action="close"]').click();
      await pending;
      await settle();
    },
  };
}

function press(key, extra = {}) {
  document.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...extra }));
}

function pointer(target, type, x, y) {
  target.dispatchEvent(new window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, screenX: x, screenY: y }));
}

function assertTitled(root) {
  assert.ok(root, "missing root");
  for (const control of root.querySelectorAll("button, input, select")) {
    if (control.type === "hidden") continue;
    assert.ok(control.title || control.getAttribute("aria-label") || control.closest("[title]"), control.outerHTML.slice(0, 160));
  }
}
