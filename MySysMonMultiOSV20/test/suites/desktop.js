import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { TEST_ENV, buildDebug, launch, memoryOf, root, waitFor } from "../e2e/harness.js";

const SETTINGS = {
  language: "ko",
  theme: "dark-ink",
  transparency: 30,
  windowPosition: { x: 160, y: 140 },
  windowSize: { width: 440, height: 220 },
  // The size checks below are about the single reading; the overview has a test of its own.
  sceneMode: "single",
};

/** The Rust unit tests of the whole workspace: the app shell, the sampler, the web server. */
export function registerRust(h) {
  h.category("Rust");
  let output = "";
  h.test("cargo test --workspace passes", () => {
    output = execFileSync("cargo", ["test", "--manifest-path", path.join(root, "src-tauri", "Cargo.toml"), "--workspace", "--", "--test-threads=1"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const results = [...output.matchAll(/test result: (\w+)\. (\d+) passed; (\d+) failed/g)];
    assert.ok(results.length >= 3, "the app, the sampler and the server each ran");
    assert.ok(
      results.every((match) => match[1] === "ok" && match[3] === "0"),
      results.map((match) => match[0]).join("\n"),
    );
  });
  h.test("every Rust module has its tests", () => {
    for (const module of ["placement", "hub", "store", "history", "battery", "sampler", "http"]) assert.match(output, new RegExp(`test ${module}::tests::`), module);
    const passed = [...output.matchAll(/test result: ok\. (\d+) passed/g)].reduce((sum, match) => sum + Number(match[1]), 0);
    assert.ok(passed >= 30, `${passed} Rust tests`);
  });
}

/** The real executable, driven through the DevTools protocol in its own settings folder. */
export function registerDesktop(h) {
  h.category("Desktop (Tauri)");
  let app = null;
  let main = null;
  let about = null;
  // A failed step must not leave the test copy running behind the tray.
  process.on("exit", () => {
    if (app && app.exited === null) app.child.kill();
  });
  const windows = async (prefix) => (await app.targets()).filter((t) => t.url.includes(prefix));
  const closePopup = async (popup, what) => {
    await popup.eval("window.__TAURI_INTERNALS__.invoke('finish_popup', { result: { action: 'close' } })").catch(() => {});
    await waitFor(async () => !(await app.targets()).some((t) => t.id === popup.target.id), { what: `${what} to close` });
  };

  h.test("the debug build starts and the monitor window boots on the Tauri platform", async () => {
    // This suite runs after the jsdom ones and talks to real windows over Node's WebSocket.
    if (globalThis.__nodeEvent) globalThis.Event = globalThis.__nodeEvent;
    buildDebug();
    app = await launch({ settings: SETTINGS });
    main = await app.page("src/index.html");
    await waitFor(() => main.eval("window.__mysysmon?.ready ? window.__mysysmon.ready.then(() => true) : false"), { what: "app" });
    // The hidden webview can lay out once at another size before the window settles.
    await waitFor(() => main.eval("innerWidth === 440 && innerHeight === 220"), { what: "the saved size" });
    const info = JSON.parse(await main.eval(`JSON.stringify({ kind: window.__mysysmon.platform.kind, host: document.body.dataset.host, w: innerWidth, h: innerHeight })`));
    assert.deepEqual(info, { kind: "desktop", host: "desktop", w: 440, h: 220 });
  });

  h.test("the window opens where settings.json put it", async () => {
    const bounds = await main.invoke("window_bounds");
    assert.deepEqual({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }, { x: 160, y: 140, width: 440, height: 220 });
    assert.equal(bounds.maximized, false);
  });

  h.test("readings come from the Rust sampler: this computer's CPU, memory, drives and network", async () => {
    const snap = await waitFor(async () => {
      const next = await main.invoke("sys_snapshot", { since: 0 });
      return next?.seq >= 2 && next;
    }, { what: "two sampler passes", timeout: 15000 });
    assert.ok(snap.info.hostName, "a host name");
    assert.ok(snap.info.logicalCores >= 1);
    assert.equal(snap.cpu.cores.length, snap.info.logicalCores);
    assert.ok(snap.cpu.usage >= 0 && snap.cpu.usage <= 100, String(snap.cpu.usage));
    assert.ok(snap.memory.total > 0 && snap.memory.used > 0);
    assert.ok(snap.disk.list.length >= 1, "at least one drive");
    assert.ok(snap.processes.count > 10);
    assert.ok(snap.history.seq.length >= 2, "history comes with the snapshot");
    const later = await main.invoke("sys_snapshot", { since: snap.seq });
    assert.ok(later.history.seq.every((seq) => seq > snap.seq), "only the points not yet seen");
    const list = await main.invoke("sys_processes", { options: { sort: "memory", limit: 5 } });
    assert.equal(list.list.length, 5);
    assert.ok(list.list[0].memory >= list.list[4].memory, "largest first");
    assert.ok(list.total > 10);
  });

  h.test("the window shows the reading and its interval reaches the sampler", async () => {
    await waitFor(() => main.eval("document.querySelector('.scene-price')?.textContent.endsWith('%')"), { what: "the CPU value" });
    assert.equal(await main.invoke("sys_interval", { ms: 1000 }), 1000);
    assert.equal(await main.invoke("sys_interval", { ms: 2000 }), 2000);
    assert.equal(await main.invoke("sys_interval", { ms: 10 }), 500, "never faster than half a second");
    await main.invoke("sys_interval", { ms: 2000 });
  });

  h.test("dragging moves the window and window.json is written once it settles", async () => {
    await main.eval(`(async () => {
      const p = window.__mysysmon.platform;
      await p.moveWindow({ phase: "start" });
      for (let i = 1; i <= 20; i++) p.moveWindow({ phase: "move", dx: i * 2, dy: i });
      await p.moveWindow({ phase: "end" });
    })()`);
    const bounds = await main.invoke("window_bounds");
    assert.deepEqual([bounds.x, bounds.y], [200, 160]);
    const file = path.join(app.configDir, "window.json");
    const saved = await waitFor(() => fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8")).x === 200 && JSON.parse(fs.readFileSync(file, "utf8")), { what: "window.json" });
    assert.equal(saved.y, 160);
  });

  h.test("resizing stops at the minimum window size", async () => {
    const result = await main.eval(`(async () => {
      const p = window.__mysysmon.platform;
      await p.resizeWindow({ phase: "start" });
      p.resizeWindow({ phase: "move", dx: -1000, dy: -1000 });
      return p.resizeWindow({ phase: "end" });
    })()`);
    assert.equal(result.width, 421);
    assert.equal(result.height, 150);
    assert.equal(await main.eval("innerWidth"), 421);
    // Every toolbar button is still on screen at the smallest size, once the toolbar has laid itself out for it.
    const clipped = () => main.eval(`[...document.querySelectorAll('.shell-top button')].filter((b) => !b.closest('[hidden]')).filter((b) => { const r = b.getBoundingClientRect(); return r.right > innerWidth || r.left < 0; }).map((b) => b.dataset.cmd)`);
    await waitFor(async () => (await clipped()).length === 0, { timeout: 3000, what: "the toolbar to fit" }).catch(() => {});
    assert.deepEqual(await clipped(), []);
  });

  h.test("settings open in their own window, and asking again brings the same one forward", async () => {
    void main.eval("window.__mysysmon.run('settings')");
    const popup = await app.page("popup-host.html");
    await waitFor(() => popup.eval("Boolean(document.querySelector('[data-popup=settings]'))"), { what: "settings page" });
    await main.eval("window.__mysysmon.run('settings')");
    await new Promise((resolve) => setTimeout(resolve, 400));
    assert.equal((await windows("popup-host.html")).length, 1);
    await closePopup(popup, "settings");
  });

  h.test("a menu opens as its own window and closes after a choice reaches the monitor window", async () => {
    await main.eval("window.__mysysmon.openMenu('window', { clientX: 40, clientY: 40, screenX: 240, screenY: 200 }, { atPointer: true })");
    const menu = await app.page("menu-host.html");
    await waitFor(() => menu.eval("document.querySelectorAll('.menu-item').length > 0"), { what: "menu items" });
    await main.eval("window.__menuHeard = []; window.__TAURI__.webviewWindow.getCurrentWebviewWindow().listen('menu-command', (e) => window.__menuHeard.push(e.payload))");
    await menu.eval("window.__TAURI_INTERNALS__.invoke('menu_command', { id: 'show-window' })").catch(() => {});
    await waitFor(async () => (await windows("menu-host.html")).length === 0, { what: "menu to close" });
    assert.deepEqual(await waitFor(() => main.eval("window.__menuHeard.length && window.__menuHeard")), ["show-window"]);
  });

  h.test("events reach only the window they were sent to", async () => {
    void main.eval("window.__mysysmon.run('about')");
    const popup = await app.page("popup-host.html");
    await popup.eval("window.__heard = []; window.__TAURI__.webviewWindow.getCurrentWebviewWindow().listen('menu-command', (e) => window.__heard.push(e.payload))");
    await main.eval("window.__heard = []; window.__TAURI__.webviewWindow.getCurrentWebviewWindow().listen('menu-command', (e) => window.__heard.push(e.payload))");
    await main.eval("window.__TAURI_INTERNALS__.invoke('menu_command', { id: 'show-window' })");
    await waitFor(() => main.eval("window.__heard.length > 0"), { what: "the owner to hear it" });
    assert.deepEqual(await popup.eval("window.__heard"), []);
    // The next two tests count and weigh the processes with this dialog open.
    about = popup;
  });

  h.test("every window shares one renderer process", async () => {
    const types = execFileSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `$all=Get-CimInstance Win32_Process; $ids=@(${app.child.pid}); do { $n=$ids.Count; $ids += @($all | ? { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | % { $_.ProcessId }) } while ($ids.Count -ne $n); $all | ? { $ids -contains $_.ProcessId } | % { if ($_.CommandLine -match '--type=(\\S+)') { $matches[1] } }`,
      ],
      { encoding: "utf8" },
    )
      .split(/\r?\n/)
      .filter(Boolean);
    assert.ok((await windows(".html")).length >= 2, "a dialog is open beside the monitor window");
    assert.equal(types.filter((t) => t === "renderer").length, 1, types.join(","));
  });

  h.test("memory stays small with a dialog open", async () => {
    const memory = memoryOf(app.child.pid);
    assert.ok(memory.privateMB < 180, JSON.stringify(memory));
    // Opening About again only brings this one forward, so the tests after this need it gone.
    if (about) await closePopup(about, "about");
  });

  h.test("a second launch leaves at once and the first copy keeps running", async () => {
    const second = spawn(app.child.spawnfile, [], { env: { ...process.env, ...TEST_ENV, MYSYSMON_CONFIG_DIR: app.configDir }, stdio: "ignore" });
    const code = await new Promise((resolve) => second.on("exit", resolve));
    assert.equal(code, 0);
    assert.equal(app.exited, null);
  });

  h.test("moving a metric to a new window from the metric menu opens it and frees the first window", async () => {
    await waitFor(() => main.eval("window.__mysysmon.currentTab().board.metrics.length > 1 && Boolean(document.querySelector('.content [data-metric]'))"), { what: "a reading" });
    const before = await main.eval("window.__mysysmon.currentTab().board.metrics");
    await main.eval("(() => { const q = document.querySelector('.content [data-metric]'); q.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 80, screenX: 240, screenY: 200, button: 2 })); })()");
    const menu = await app.page("menu-host.html");
    await waitFor(() => menu.eval("document.querySelector('[data-cmd=\"detach-metric\"]')?.dataset.enabled === 'true'"), { what: "an enabled move item" });
    const moved = await main.eval("window.__mysysmon.currentTab().selectedMetric || window.__mysysmon.currentTab().board.activeMetric");
    await menu.eval("document.querySelector('[data-cmd=\"detach-metric\"]').click()").catch(() => {});
    // A window built inside a synchronous command used to hang here: blank new window, frozen first one.
    const extra = await app.page("src/index.html");
    await waitFor(() => extra.eval("window.__mysysmon?.ready ? window.__mysysmon.ready.then(() => true) : false"), { what: "the new window" });
    await waitFor(async () => JSON.stringify(await extra.eval("window.__mysysmon.currentTab().board.metrics")) === JSON.stringify([moved]), { what: "the new window's board" });
    assert.equal(await extra.eval("window.__mysysmon.windowInfo.primary"), false);
    await waitFor(() => main.eval(`!window.__mysysmon.currentTab().board.metrics.includes(${JSON.stringify(moved)})`), { what: "the metric to leave the first window" });
    assert.equal(await main.eval("window.__mysysmon.currentTab().board.metrics.length"), before.length - 1);
    await extra.eval("window.__TAURI_INTERNALS__.invoke('remove_window')").catch(() => {});
    await waitFor(async () => (await windows("src/index.html")).length === 1, { what: "the new window to go" });
    await main.eval(`window.__mysysmon.undo()`);
  });

  h.test("the panels open in their own windows with this computer's rows, every piece at one size", async () => {
    for (const kind of ["metrics", "cores", "processes", "disks", "network", "system"]) {
      void main.eval(`window.__mysysmon.run('popout:${kind}')`);
      const popup = await app.page("popup-host.html");
      await waitFor(() => popup.eval("document.querySelectorAll('[data-gui=panel] :is(.board-rows, .core-grid, .sys-board) > *').length > 0"), { what: `${kind} rows` });
      const sizes = await popup.eval(
        `[...new Set([...document.querySelectorAll('[data-gui=panel] [data-font-role]')].filter((el) => !el.closest('.disk-name, .net-name') || el.tagName !== 'EM').filter((el) => el.textContent.trim()).map((el) => getComputedStyle(el).fontSize))]`,
      );
      assert.deepEqual(sizes, ["13px"], kind);
      await closePopup(popup, kind);
    }
  });

  h.test("the overview shows all six parts in the window, and a card's menu opens one in a window of its own", async () => {
    const size = await main.eval("({ width: innerWidth, height: innerHeight })");
    await main.eval("window.__mysysmon.run('overview')");
    await waitFor(() => main.eval("document.querySelectorAll('[data-gui=overview-card]').length === 6 && document.querySelectorAll('[data-section=processes] [data-gui=process]').length > 0"), { what: "six filled cards" });
    await waitFor(() => main.eval(`innerWidth > ${size.width}`), { what: "the window to grow" });
    // Every card stays inside the window: the grid scrolls in the content area, never sideways.
    const spill = await main.eval("[...document.querySelectorAll('[data-gui=overview-card]')].filter((c) => c.getBoundingClientRect().right > innerWidth + 1).map((c) => c.dataset.section)");
    assert.deepEqual(spill, []);
    // MYSYSMON_SHOTS=<folder> keeps a picture of the overview and of one part alone, to look at by eye.
    if (process.env.MYSYSMON_SHOTS) {
      await new Promise((resolve) => setTimeout(resolve, 2500));
      await main.screenshot(path.join(process.env.MYSYSMON_SHOTS, "overview.png"));
      await main.eval("window.__mysysmon.run('focus:cores')");
      await new Promise((resolve) => setTimeout(resolve, 800));
      await main.screenshot(path.join(process.env.MYSYSMON_SHOTS, "focus-cores.png"));
      await main.eval("window.__mysysmon.run('overview')");
      await waitFor(() => main.eval("document.querySelectorAll('[data-gui=overview-card]').length === 6"), { what: "six cards again" });
    }
    // A card's markers: pressing the three lines fixes every card where the grid had it, at any zoom,
    // and dragging moves it on a 10px grid; the corner dots resize it.
    for (const zoom of [100, 150]) {
      await main.eval(`(async () => { const a = window.__mysysmon; a.settings.zoom = ${zoom}; a.applyZoom(); await a.resetCardLayout(); })()`);
      const report = JSON.parse(await main.eval(`(async () => {
        const settle = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        await settle();
        const boxes = () => Object.fromEntries([...document.querySelectorAll('[data-gui=overview-card]')].map((c) => { const r = c.getBoundingClientRect(); return [c.dataset.section, [r.left, r.top, r.width, r.height]]; }));
        const fire = (el, type, x, y) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, pointerId: 1, isPrimary: true }));
        const before = boxes();
        const grip = document.querySelector('[data-section=disks] [data-gui=overview-move]');
        const g = grip.getBoundingClientRect();
        fire(grip, 'pointerdown', g.left + 5, g.top + 5);
        await settle();
        const fixed = boxes();
        const drift = Math.max(...Object.keys(before).flatMap((k) => before[k].map((v, i) => Math.abs(v - fixed[k][i]))));
        fire(document, 'pointermove', g.left + 5 + 60 * ${zoom / 100}, g.top + 5 + 30 * ${zoom / 100});
        fire(document, 'pointerup', g.left + 5 + 60 * ${zoom / 100}, g.top + 5 + 30 * ${zoom / 100});
        await settle();
        const moved = boxes().disks;
        const corner = document.querySelector('[data-section=cores] [data-gui=overview-resize]');
        const c = corner.getBoundingClientRect();
        fire(corner, 'pointerdown', c.left + 4, c.top + 4);
        fire(document, 'pointermove', c.left + 4 + 40 * ${zoom / 100}, c.top + 4 + 20 * ${zoom / 100});
        fire(document, 'pointerup', c.left + 4 + 40 * ${zoom / 100}, c.top + 4 + 20 * ${zoom / 100});
        await settle();
        const icon = document.querySelector('[data-section=disks] .ov-icon').getBoundingClientRect();
        const lines = document.querySelector('[data-section=disks] .ov-move').getBoundingClientRect();
        const dots = document.querySelector('[data-section=disks] .ov-resize').getBoundingClientRect();
        const card = document.querySelector('[data-section=disks]').getBoundingClientRect();
        return JSON.stringify({ drift, before: before.disks, moved, coresBefore: fixed.cores, cores: boxes().cores, layout: window.__mysysmon.settings.overviewLayout,
          linesLeftOfIcon: lines.right <= icon.left + 1, dotsInCorner: card.right - dots.right < 8 * ${zoom / 100} && card.bottom - dots.bottom < 8 * ${zoom / 100} });
      })()`));
      const z = zoom / 100;
      assert.ok(report.drift < 1.5, `zoom ${zoom}: cards stay where the grid had them (drift ${report.drift})`);
      assert.ok(report.linesLeftOfIcon && report.dotsInCorner, `zoom ${zoom}: marker places ${JSON.stringify(report)}`);
      // The 10px grid can round a drag by up to 5px either way.
      assert.ok(Math.abs(report.moved[0] - report.before[0] - 60 * z) <= 6 * z && Math.abs(report.moved[1] - report.before[1] - 30 * z) <= 6 * z, `zoom ${zoom}: moved ${JSON.stringify(report)}`);
      assert.ok(Math.abs(report.cores[2] - report.coresBefore[2] - 40 * z) <= 6 * z && Math.abs(report.cores[3] - report.coresBefore[3] - 20 * z) <= 6 * z, `zoom ${zoom}: resized ${JSON.stringify(report)}`);
      if (process.env.MYSYSMON_SHOTS && zoom === 100) await main.screenshot(path.join(process.env.MYSYSMON_SHOTS, "overview-moved.png"));
    }
    // Auto-arrange fills the window from where the cards stand, at any zoom, and a new window size arranges them again.
    const fits = () => main.eval(`(() => { const c = document.querySelector('.content'); const cards = [...document.querySelectorAll('[data-gui=overview-card]')].map((e) => e.getBoundingClientRect()); const box = c.getBoundingClientRect();
      const grip = document.querySelector('[data-gui=resize-grip]').getBoundingClientRect(); const bar = document.querySelector('[data-gui=status-bar]').getBoundingClientRect();
      return JSON.stringify({ gripClear: grip.top >= box.bottom - 0.5 && grip.top >= bar.top - 0.5 && grip.bottom <= bar.bottom + 0.5, sw: c.scrollWidth, cw: c.clientWidth, sh: c.scrollHeight, ch: c.clientHeight, right: Math.max(...cards.map((r) => r.right)), bottom: Math.max(...cards.map((r) => r.bottom)), boxRight: box.right, boxBottom: box.bottom, inner: [innerWidth, innerHeight] }); })()`).then(JSON.parse);
    for (const zoom of [100, 150]) {
      await main.eval(`(async () => { const a = window.__mysysmon; a.settings.zoom = ${zoom}; a.applyZoom(); await a.run('arrange-cards'); })()`);
      await new Promise((resolve) => setTimeout(resolve, 300));
      const f = await fits();
      assert.ok(f.sw <= f.cw + 1 && f.sh <= f.ch + 1, `zoom ${zoom}: nothing scrolls ${JSON.stringify(f)}`);
      assert.ok(f.gripClear, `zoom ${zoom}: the window's resize marker sits in the status bar, below every card ${JSON.stringify(f)}`);
      assert.ok(f.right <= f.boxRight && f.bottom <= f.boxBottom && f.boxRight - f.right < 40 * (zoom / 100) && f.boxBottom - f.bottom < 40 * (zoom / 100), `zoom ${zoom}: the cards fill the window ${JSON.stringify(f)}`);
    }
    // Back at 100%: the smaller window still holds six cards at their smallest.
    await main.eval("(async () => { const a = window.__mysysmon; a.settings.zoom = 100; a.applyZoom(); await a.run('arrange-cards'); })()");
    const bigger = await main.eval("({ width: innerWidth, height: innerHeight })");
    await main.eval(`window.__mysysmon.platform.resizeWindowTo({ width: ${bigger.width - 260}, height: ${bigger.height - 140} })`);
    await waitFor(() => main.eval(`innerWidth === ${bigger.width - 260}`), { what: "the smaller window" });
    await new Promise((resolve) => setTimeout(resolve, 600));
    {
      const f = await fits();
      assert.ok(f.sw <= f.cw + 1 && f.sh <= f.ch + 1 && f.right <= f.boxRight && f.boxRight - f.right < 60 && f.boxBottom - f.bottom < 60, `a smaller window arranges the cards again ${JSON.stringify(f)}`);
    }
    if (process.env.MYSYSMON_SHOTS) await main.screenshot(path.join(process.env.MYSYSMON_SHOTS, "overview-fit-zoom150.png"));
    await main.eval(`window.__mysysmon.platform.resizeWindowTo({ width: ${bigger.width}, height: ${bigger.height} })`);
    await waitFor(() => main.eval(`innerWidth === ${bigger.width}`), { what: "the window back" });
    await main.eval("(async () => { const a = window.__mysysmon; a.settings.zoom = 100; a.applyZoom(); await a.run('arrange-cards'); })()");
    // An edge resizes from its own side: the left edge leaves the right one where it was.
    // The window's change of size arranges the cards a moment later; let that land first.
    await new Promise((resolve) => setTimeout(resolve, 500));
    {
      const r = JSON.parse(await main.eval(`(async () => {
        const settle = () => new Promise((r) => setTimeout(r, 120));
        const fire = (el, type, x, y) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, pointerId: 1, isPrimary: true }));
        const card = () => document.querySelector('[data-section=system]').getBoundingClientRect();
        const before = card();
        const edge = document.querySelector('[data-section=system] [data-edge=w]');
        const e = edge.getBoundingClientRect();
        const hit = document.elementFromPoint(e.left + 2, e.top + e.height / 2) === edge;
        const cursor = getComputedStyle(edge).cursor;
        fire(edge, 'pointerdown', e.left + 2, e.top + 40);
        fire(document, 'pointermove', e.left + 42, e.top + 40);
        fire(document, 'pointerup', e.left + 42, e.top + 40);
        await settle();
        const after = card();
        return JSON.stringify({ hit, cursor, before: [before.left, before.right], after: [after.left, after.right] });
      })()`));
      assert.ok(r.hit && r.cursor === "ew-resize", `the left edge is under the pointer ${JSON.stringify(r)}`);
      assert.ok(Math.abs(r.after[1] - r.before[1]) < 1.5 && Math.abs(r.after[0] - r.before[0] - 40) <= 6, `left edge resize ${JSON.stringify(r)}`);
    }
    // Saving by name in the native dialog window, then loading it back after a move.
    {
      void main.eval("window.__mysysmon.run('card-layouts')");
      const dialog = await app.page("popup-host.html");
      await waitFor(() => dialog.eval("Boolean(document.querySelector('[data-popup=card-layouts] [data-field=name]'))"), { what: "the layout dialog" });
      await dialog.eval("(() => { const box = document.querySelector('[data-field=name]'); box.value = 'Desk test'; document.querySelector('[data-action=save]').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 })); })()").catch(() => {});
      await waitFor(() => main.eval("window.__mysysmon.settings.savedCardLayouts.some((item) => item.name === 'Desk test')"), { what: "the saved layout" });
      const saved = await main.eval("JSON.stringify(window.__mysysmon.settings.overviewLayout.disks)");
      await main.eval("(async () => { const a = window.__mysysmon; a.settings.overviewLayout.disks.x += 200; a.renderMonitor(); })()");
      void main.eval("window.__mysysmon.run('card-layouts')");
      const again = await app.page("popup-host.html");
      await waitFor(() => again.eval("document.querySelector('[data-popup=card-layouts] [data-field=saved]')?.value === 'Desk test'"), { what: "the saved list" });
      await again.eval("document.querySelector('[data-action=load]').dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0 }))").catch(() => {});
      await waitFor(() => main.eval(`JSON.stringify(window.__mysysmon.settings.overviewLayout.disks) === ${JSON.stringify(saved)}`), { what: "the layout loaded back" });
      const file = JSON.parse(fs.readFileSync(path.join(app.configDir, "settings.json"), "utf8"));
      assert.ok(file.savedCardLayouts?.some((item) => item.name === "Desk test"), "settings.json keeps it");
    }
    await main.eval("(async () => { const a = window.__mysysmon; a.settings.zoom = 100; a.applyZoom(); await a.resetCardLayout(); })()");
    await main.eval("(() => { const c = document.querySelector('[data-section=network] .ov-head'); c.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 80, screenX: 260, screenY: 220, button: 2 })); })()");
    const menu = await app.page("menu-host.html");
    await waitFor(() => menu.eval("document.querySelector('.menu-item')?.dataset.cmd === 'popout:network'"), { what: "the card's menu" });
    await menu.eval("document.querySelector('[data-cmd=\"popout:network\"]').click()").catch(() => {});
    const popup = await app.page("popup-host.html");
    await waitFor(() => popup.eval("document.querySelector('[data-gui=panel]')?.dataset.panelKind === 'network' && document.querySelectorAll('[data-gui=interface]').length > 0"), { what: "the network window" });
    await closePopup(popup, "network");
    await main.eval("window.__mysysmon.run('overview')");
    await waitFor(() => main.eval(`!document.querySelector('[data-gui=overview]') && innerWidth === ${size.width} && innerHeight === ${size.height}`), { what: "the earlier view and size" }).catch(async (error) => {
      throw new Error(`${error.message}: ${await main.eval("JSON.stringify({ mode: window.__mysysmon.settings.sceneMode, w: innerWidth, h: innerHeight, shell: window.__mysysmon.shellSize })")} wanted ${JSON.stringify(size)}`);
    });
  });

  h.test("a panel resizes by its corner grip and its list follows; settings and about do not resize", async () => {
    void main.eval("window.__mysysmon.run('processes')");
    const popup = await app.page("popup-host.html");
    await waitFor(() => popup.eval("document.querySelectorAll('[data-resize]').length === 3"), { what: "resize handles" });
    const measure = () => popup.eval("({ w: innerWidth, h: innerHeight, list: document.querySelector('.panel-fit').getBoundingClientRect().height })");
    // The window is shown before its page has finished laying out; wait until two readings agree.
    let before = await measure();
    await waitFor(async () => {
      const next = await measure();
      const same = JSON.stringify(next) === JSON.stringify(before);
      before = next;
      return same;
    }, { what: "the processes window to settle", every: 250 });
    const mouse = (type, x, y, buttons = 1) => popup.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 });
    await mouse("mouseMoved", before.w - 8, before.h - 8, 0);
    await mouse("mousePressed", before.w - 8, before.h - 8);
    for (let i = 1; i <= 5; i += 1) await mouse("mouseMoved", before.w - 8 - i * 20, before.h - 8 - i * 8);
    await mouse("mouseReleased", before.w - 108, before.h - 48, 0);
    // The page hears of the new size one frame after the window has it.
    await waitFor(() => popup.eval(`innerWidth === ${before.w - 100} && innerHeight === ${before.h - 40} && document.querySelector('[data-popup]').getBoundingClientRect().height === innerHeight`), { what: "the smaller window" });
    const after = await popup.eval("({ popup: document.querySelector('[data-popup]').getBoundingClientRect().height, list: document.querySelector('.panel-fit').getBoundingClientRect().height })");
    assert.equal(after.popup, before.h - 40);
    assert.equal(Math.round(after.list), Math.round(before.list) - 40);
    await closePopup(popup, "processes");
    for (const kind of ["settings", "about"]) {
      void main.eval(`window.__mysysmon.run('${kind}')`);
      const fixed = await app.page("popup-host.html");
      await waitFor(() => fixed.eval(`Boolean(document.querySelector('[data-popup=${kind}]'))`), { what: kind });
      assert.equal(await fixed.eval("document.querySelectorAll('[data-resize]').length"), 0, kind);
      await closePopup(fixed, kind);
    }
  });

  h.test("the reading's text fits inside the window, the time included", async () => {
    const size = await main.eval("({ width: innerWidth, height: innerHeight })");
    for (const target of [{ width: 1600, height: 900 }, { width: 440, height: 220 }]) {
      await main.invoke("window_size", { size: target });
      await waitFor(() => main.eval(`innerWidth === ${target.width}`), { what: `${target.width} wide` });
      await new Promise((resolve) => setTimeout(resolve, 600));
      const spill = await main.eval(`(() => {
        const box = document.querySelector('.monitor').getBoundingClientRect();
        return [...document.querySelectorAll('.scene-copy > *')].filter((piece) => piece.textContent.trim()).map((piece) => {
          const r = piece.getBoundingClientRect();
          return Math.max(r.left + piece.scrollWidth - box.right, piece.scrollWidth - piece.parentElement.clientWidth);
        });
      })()`);
      assert.ok(spill.length >= 3 && spill.every((px) => px <= 1), `${target.width}: ${JSON.stringify(spill)}`);
    }
    await main.invoke("window_size", { size });
    await waitFor(() => main.eval(`innerWidth === ${size.width} && innerHeight === ${size.height}`), { what: "the earlier size" });
  });

  h.test("quitting saves the window's place in settings.json and ends the process", async () => {
    const configDir = app.configDir;
    const keep = path.join(root, "test", ".last-settings.json");
    const settingsFile = path.join(configDir, "settings.json");
    await main.invoke("confirm_quit").catch(() => {});
    await waitFor(() => app.exited !== null, { what: "exit" });
    fs.copyFileSync(settingsFile, keep);
    const saved = JSON.parse(fs.readFileSync(keep, "utf8"));
    fs.rmSync(keep);
    await app.quit();
    assert.equal(app.exited, 0);
    assert.deepEqual(saved.windowPosition, { x: 200, y: 160 });
    assert.deepEqual(saved.windowSize, { width: 421, height: 150 });
    assert.equal(saved.theme, "dark-ink");
  });
}
