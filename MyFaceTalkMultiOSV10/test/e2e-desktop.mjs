// Desktop app, end to end (Windows: the real exe and WebView2 through the DevTools protocol).
// Its own data folder, WebView2 profile and phone port, so an installed copy is never touched.
// A `myfacetalk-web` core plays the caller: the incoming-call window must pop up with the caller's
// information, answering must bring up the main window, closing hides to the tray, quitting exits.
// Needs: `npx vite build`, the e2e exe (cargo build -p myfacetalk --features tauri/custom-protocol
// --target-dir target/e2e, or MYFACETALK_E2E_EXE) and target/debug/myfacetalk-web.

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { freePort } from "../scripts/ports.mjs";
import { Page, sleep, waitForTargets } from "./cdp.mjs";
import { assert, equal, runTests, standalone } from "./harness.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const reportDir = path.join(root, "test", "report");
const exeName = process.platform === "win32" ? "myfacetalk.exe" : "myfacetalk";
const clippedIn = (scope) => `(() => {
  const bad = [];
  for (const b of document.querySelectorAll(${JSON.stringify(scope)})) {
    const r = b.getBoundingClientRect();
    if (!r.width || getComputedStyle(b).visibility === 'hidden') continue;
    // Below the fold of a scrolling area is reachable by scrolling; sideways it must fit.
    let inScroll = false;
    for (let p = b.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) inScroll = true;
    let el = b.parentElement, cut = r.right > innerWidth + 0.5 || r.left < -0.5 || (!inScroll && r.bottom > innerHeight + 0.5);
    while (el && !cut) {
      const st = getComputedStyle(el);
      const p = el.getBoundingClientRect();
      const scrolls = /auto|scroll/.test(st.overflowY + st.overflowX);
      if (!scrolls && st.overflow !== 'visible' && (r.right > p.right + 0.5 || r.left < p.left - 0.5 || (!inScroll && r.bottom > p.bottom + 0.5))) cut = true;
      el = el.parentElement;
    }
    const label = b.querySelector('span');
    if (label && getComputedStyle(label).display !== 'none' && label.scrollWidth > label.clientWidth + 1) cut = true;
    if (cut) bad.push(b.title || b.textContent.trim() || b.className);
  }
  return bad;
})()`;

const innerWidthAtStart = (w) => w;

/** The incoming window shows its whole card: the answer buttons end inside the window. */
const FITS = "(() => { const b = document.querySelector('.inc-buttons')?.getBoundingClientRect(); return !!b && b.bottom <= innerHeight + 0.5 && document.documentElement.scrollHeight <= innerHeight + 1; })()";

export const desktopExe = process.env.MYFACETALK_E2E_EXE || path.join(root, "target", "e2e", "debug", exeName);

/** A core driven directly over its WebSocket, like a page would. */
class CoreDriver {
  constructor(url, origin) {
    this.url = url;
    this.origin = origin;
    this.next = 0;
    this.pending = new Map();
    this.events = [];
  }

  async open() {
    this.ws = new WebSocket(this.url, { headers: { Origin: this.origin } });
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = () => reject(new Error("core WebSocket refused"));
    });
    this.ws.onmessage = (m) => {
      const data = JSON.parse(m.data);
      if (data.re !== undefined) {
        const p = this.pending.get(data.re);
        this.pending.delete(data.re);
        data.ok ? p?.resolve(data.data) : p?.reject(new Error(data.error));
      } else this.events.push(data);
    };
    return this;
  }

  op(op, args = {}) {
    const rq = ++this.next;
    this.ws.send(JSON.stringify({ ...args, rq, op }));
    return new Promise((resolve, reject) => this.pending.set(rq, { resolve, reject }));
  }

  async event(test, timeout = 15000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const i = this.events.findIndex(test);
      if (i >= 0) return this.events.splice(0, i + 1).pop();
      await sleep(50);
    }
    throw new Error("event did not come");
  }

  close() {
    this.ws?.close();
  }
}

/** The Windows clipboard's text, read (and written) by another program, as a paste would see it. */
function clipboard() {
  return execFileSync("powershell.exe", ["-NoProfile", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard -Raw"], { encoding: "utf8" }).replace(/\r?\n$/, "");
}
function setClipboard(text) {
  execFileSync("powershell.exe", ["-NoProfile", "-Command", "Set-Clipboard -Value $input"], { input: text, encoding: "utf8" });
}

function peerAnswers(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    let text = "";
    socket.setTimeout(2000, () => {
      socket.destroy();
      resolve(false);
    });
    socket.on("connect", () => socket.write("OPTIONS * MIP/1.0\r\nCSeq: 1\r\n\r\n"));
    socket.on("data", (d) => {
      text += d;
      if (text.includes("\r\n\r\n")) {
        socket.destroy();
        resolve(text.startsWith("MIP/1.0 200"));
      }
    });
    socket.on("error", () => resolve(false));
  });
}

const DESKTOP_FEATURES = {
  "the window starts at its minimum width (the toolbar's own), no button is cut off anywhere": ["window.layout"],
  "settings is its own fixed-size window: labelled tabs with their own icons, no scroll bar on any page": ["settings.window", "settings.devices", "settings.micGain", "settings.reset"],
  "clicking my address or the other side's copies it to the system clipboard": ["address.copy"],
  "the tray menu follows the language setting": ["tray.language"],
  "an incoming call pops up its window with the caller's information": ["incoming.window", "incoming.info", "tray.states"],
  "answering hides the popup and the main window takes the call": ["call.voice", "incoming.window"],
  "two copies of the desktop app call each other: video and sound flow both ways": ["call.video", "window.layout", "record.call", "record.playback"],
  "tray menu items open what they say; Do not disturb from the tray": ["tray.menu", "tray.states", "settings.dnd"],
  "maximize and restore; the close button turns red under the mouse": ["window.minMax", "window.closeHover"],
  "the start-with-the-computer switch (not written to the system in a test run)": ["settings.autostart"],
  "position and height are remembered; every start begins at the minimum width": ["window.geometry", "window.quit"],
  "closing the window keeps the app running in the tray": ["window.tray", "tray.states"],
  "quit (the tray's 'Quit') ends the app": ["window.quit"],
};

export async function desktopTests() {
  if (process.platform !== "win32") return { skipped: "desktop E2E drives WebView2 (Windows only)" };
  assert(fs.existsSync(desktopExe), `${path.relative(root, desktopExe)} is missing`);
  fs.mkdirSync(reportDir, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "myfacetalk-desk-"));
  let app;
  let caller;
  let driver;
  let main;
  let incoming;
  let debugPort;
  let peerPort;
  let appB;
  let callerHttp;
  let mainB;
  let incomingB;
  let settings;
  const cleanup = async () => {
    settings?.close();
    main?.close();
    incoming?.close();
    mainB?.close();
    incomingB?.close();
    if (appB && appB.exitCode === null) appB.kill();
    driver?.close();
    caller?.kill();
    if (app && app.exitCode === null) app.kill();
    await sleep(800);
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (e) {
      console.log(`  (could not remove ${tmp}: ${e.code})`);
    }
  };
  const tray = (id) => main.eval(`window.__TAURI_INTERNALS__.invoke('tray_menu', { id: '${id}' })`);
  const trayState = () => main.eval("window.__TAURI_INTERNALS__.invoke('tray_state')");
  const visible = (page, label) => page.eval("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: '" + label + "' })");
  const closeDialogs = () => main.eval("document.querySelectorAll('.modal-back').forEach((b) => b.remove())");
  /** The settings window (its own window): `how` opens it; resolves with its page once drawn and shown. */
  const settingsOpen = () => waitForTargets(debugPort, () => true, 2000).then((list) => list.some((t) => t.url.includes("settings.html"))).catch(() => false);
  async function openSettings(how = () => main.eval("document.querySelector('.toolbar [data-act=settings]').click()")) {
    await how();
    const [target] = await waitForTargets(debugPort, (t) => t.url.includes("settings.html"), 10000);
    settings = await new Page(target).open();
    await settings.waitFor("document.querySelector('.settings-page')?.children.length > 0", { message: "settings page drawn" });
    await settings.waitFor("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'settings' })", { message: "settings window shown" });
    return settings;
  }
  async function closeSettings() {
    await settings.eval("document.querySelector('.modal-foot .close-btn').click()").catch(() => {});
    settings.close();
    settings = null;
    const end = Date.now() + 5000;
    while ((await settingsOpen()) && Date.now() < end) await sleep(100);
    assert(!(await settingsOpen()), "settings window closed");
  }
  /** Starts the app with this run's data, profile and port, and attaches to its two windows. */
  async function startApp() {
    debugPort = await freePort(9420);
    app = spawn(desktopExe, [], {
      cwd: tmp,
      stdio: "ignore",
      env: {
        ...process.env,
        MYFACETALK_E2E: "1",
        MYFACETALK_DATA_DIR: path.join(tmp, "data"),
        MYFACETALK_PEER_PORT: String(peerPort),
        WEBVIEW2_USER_DATA_FOLDER: path.join(tmp, "webview"),
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${debugPort} --use-fake-ui-for-media-stream --use-fake-device-for-media-stream`,
      },
    });
    const list = await waitForTargets(debugPort, (t) => t.url.includes("index.html") || /tauri\.localhost\/?$/.test(t.url), 40000);
    main = await new Page(list[0]).open();
    await main.waitFor("window.__myfacetalk?.S.ready && window.__myfacetalk.S.online", { timeout: 20000, message: "main page ready" });
  }
  const M = (expr) => main.eval(`(() => { const { S, client, media } = window.__myfacetalk; return ${expr}; })()`);

  const tests = [
    [
      "the app starts, shows its main window and connects to its core",
      async () => {
        peerPort = await freePort(47800);
        await startApp();
        equal(await M("S.mode"), "desktop", "mode");
        equal(await M("S.listen.port"), peerPort, "phone port");
        await main.waitFor("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'main' }).then((v) => v === true)", { message: "main window shown" });
        const [inc] = await waitForTargets(debugPort, (t) => t.url.includes("incoming"), 10000);
        incoming = await new Page(inc).open();
        await incoming.waitFor("window.__myfacetalkIncoming?.client.open", { message: "incoming window connected" });
        equal(await incoming.eval("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'incoming' }).then((v) => v === true)"), false, "incoming window hidden while idle");
        assert(await peerAnswers(peerPort), "phone port answers OPTIONS");
      },
    ],
    [
      "the window starts at its minimum width (the toolbar's own), no button is cut off anywhere",
      async () => {
        const m = await main.eval(`(() => {
          const bar = document.querySelector('.toolbar');
          const compact = bar.classList.contains('compact');
          bar.classList.remove('compact');
          const need = bar.scrollWidth;
          bar.classList.toggle('compact', compact);
          return { compact, need, win: document.querySelectorAll('.win-buttons .win').length,
            scroll: document.documentElement.scrollHeight > innerHeight, grip: !!document.querySelector('.statusbar .grip'), w: innerWidth, h: innerHeight };
        })()`);
        equal(m.win, 3, "minimize/maximize/close buttons");
        equal(m.compact, false, `toolbar fits at ${m.w}x${m.h} (needs ${m.need})`);
        equal(m.scroll, false, "vertical scrollbar");
        equal(m.grip, true, "resize grip");
        // The window starts at its minimum width: the toolbar's own width, with no free space left in it.
        const gap = await main.eval("(() => { const s = document.querySelector('.toolbar .tb-spacer').getBoundingClientRect(); return Math.round(s.width); })()");
        assert(gap <= 2, `free space between Do not disturb and the theme button: ${gap} px`);
        const shrink = await main.eval("window.__TAURI_INTERNALS__.invoke('plugin:window|set_size', { label: 'main', value: { Logical: { width: 300, height: 600 } } }).then(() => new Promise((r) => setTimeout(r, 400))).then(() => innerWidth)");
        assert(shrink >= innerWidthAtStart(m.w) - 1, `window narrower than its minimum: ${shrink} < ${m.w}`);
        await main.screenshot(path.join(reportDir, "desktop-main.png"));
        const rows = await main.eval("[...document.querySelectorAll('.welcome-buttons .btn')].map((b) => Math.round(b.getBoundingClientRect().top))");
        assert(rows.length === 2 && rows[0] === rows[1], `New call and Add contact on one row: ${rows}`);
        equal(await main.eval(clippedIn(".welcome-buttons .btn")), [], "welcome buttons cut off");
        // With a conversation open, no button is cut off or pushed out of the window.
        const c = await M(`client.op("contact.save", { contact: { host: "127.0.0.1", port: 1, name: "Layout Check", department: "Design", position: "Senior" } })`);
        await main.eval("document.querySelector('.sidebar .tab[data-tab=contacts]').click()");
        await main.waitFor("document.querySelector('.sidebar .row')");
        await main.eval("document.querySelector('.sidebar .row').click()");
        await main.waitFor("document.querySelector('.conv-head')");
        await main.screenshot(path.join(reportDir, "desktop-conversation.png"));
        equal(await main.eval(clippedIn(".toolbar button, .conv-head button, .composer button, .statusbar button, .sidebar .tab")), [], "clipped buttons in the main window");
        equal(await main.eval("Math.round(document.querySelector('.sidebar').getBoundingClientRect().width)"), 184, "side panel starts at its minimum width");
        await main.eval("document.querySelector('.conv-actions [data-act=info]').click()");
        equal(await main.eval(clippedIn(".conv-head button, .info-panel button")), [], "clipped buttons with the details open");
        assert(await main.eval("!!document.querySelector('.conv-body > .info-main') && !document.querySelector('.conv-body .composer')"), "details in the main area, in place of the conversation");
        await main.screenshot(path.join(reportDir, "desktop-details.png"));
        await main.eval("document.querySelector('.conv-actions [data-act=info]').click()");
        // Every dialog fits the narrowest window: no footer button is cut off.
        for (const act of ["newContact", "profile", "newCall"]) {
          await main.eval(`document.querySelector('.toolbar [data-act=${act}]').click()`);
          await main.waitFor("document.querySelector('.modal')");
          await sleep(150);
          await main.screenshot(path.join(reportDir, `desktop-narrow-${act}.png`));
          equal(await main.eval(clippedIn(".modal button")), [], `clipped buttons in ${act}`);
          await main.eval("document.querySelectorAll('.modal-back').forEach((b) => b.remove())");
        }
        await M(`client.op("contact.delete", { id: ${JSON.stringify(c.id)} })`);
      },
    ],
    [
      "settings is its own fixed-size window: labelled tabs with their own icons, no scroll bar on any page",
      async () => {
        await openSettings();
        equal(await main.eval("!!document.querySelector('.modal')"), false, "no dialog inside the main window");
        const inv = (c) => settings.eval(`window.__TAURI_INTERNALS__.invoke('plugin:window|${c}', { label: 'settings' })`);
        equal(await inv("is_resizable"), false, "settings window cannot be resized");
        equal(await inv("is_maximizable"), false, "settings window cannot be maximized");
        const tabs = await settings.eval(`[...document.querySelectorAll('.stab')].map((b) => ({ tab: b.dataset.tab, label: b.querySelector('span').textContent.trim(),
          width: b.querySelector('span').getBoundingClientRect().width, icon: b.querySelector('svg').innerHTML }))`);
        const gear = await settings.eval("document.querySelector('.modal-head svg').innerHTML");
        equal(tabs.map((x) => x.tab), ["general", "network", "devices", "about"], "tabs");
        for (const x of tabs) assert(x.label && x.width > 0, `tab ${x.tab} shows its label`);
        equal(new Set(tabs.map((x) => x.icon)).size, tabs.length, "every tab has its own icon");
        assert(tabs.every((x) => x.icon !== gear), "no tab uses the Settings gear");
        // Nothing scrolls, in every language, on every page (Devices with the test running is the tallest).
        for (const lang of ["ko", "en", "ja"]) {
          await M(`client.op("settings.save", { settings: { language: "${lang}" } })`);
          await settings.waitFor(`document.documentElement.lang === "${lang}" && document.querySelector('.settings-page')?.children.length > 0`, { message: `settings window in ${lang}` });
          for (const tab of ["general", "network", "devices", "about"]) {
            await settings.eval(`document.querySelector('.stab[data-tab=${tab}]').click()`);
            if (tab === "devices") {
              await settings.waitFor("document.querySelector('.device-test .btn')", { message: "devices page drawn", timeout: 15000 });
              await settings.eval("document.querySelector('.device-test .btn').click()");
              await settings.waitFor("document.querySelector('.device-test video').videoWidth > 0", { message: "camera test running", timeout: 15000 });
            } else await sleep(150);
            const m = await settings.eval(`(() => { const p = document.querySelector('.settings-page'), d = document.documentElement;
              return { page: p.scrollHeight - p.clientHeight, pageX: p.scrollWidth - p.clientWidth, doc: d.scrollHeight - innerHeight, docX: d.scrollWidth - innerWidth }; })()`);
            equal(m, { page: 0, pageX: 0, doc: 0, docX: 0 }, `overflow on ${tab} (${lang})`);
            if (tab === "about") {
              const lay = await settings.eval("(() => {\n  const box = (s) => document.querySelector(s).getBoundingClientRect();\n  const pic = box(\".about-head img\"), body = box(\".about-title\");\n  const lefts = (s) => [...new Set([...document.querySelectorAll(s)].map((e) => Math.round(e.getBoundingClientRect().left)))];\n  return { right: body.left >= pic.right, top: Math.abs(body.top - pic.top) < pic.height, dt: lefts(\".about dt\"), dd: lefts(\".about dd\") };\n})()");
              assert(lay.right && lay.top, `About: icon on the left, name and version to its right (${lang}): ${JSON.stringify(lay)}`);
              assert(lay.dt.length === 1 && lay.dd.length === 1, `About: details line up (${lang}): ${JSON.stringify(lay)}`);
            }
            equal(await settings.eval(clippedIn(".settings-page button, .modal-foot button, .stab")), [], `clipped buttons on ${tab} (${lang})`);
            await settings.screenshot(path.join(reportDir, `desktop-settings-${lang}-${tab}.png`));
            if (tab === "devices") {
              // Camera and microphone can be chosen (their names are listed, not only "Default").
              for (const key of ["camera", "microphone"]) {
                const n = await settings.eval(`document.querySelectorAll('.set-row[data-device=${key}] .select-item').length`);
                assert(n >= 2, `${key} list in the settings window: ${n} items`);
              }
              assert(await settings.eval("!!document.querySelector('.mic-gain .step.minus + .step-slider + .step-box')"), "microphone sensitivity slide bar");
            }
          }
        }
        await M(`client.op("settings.save", { settings: { language: "ko" } })`);
        // A change made in the settings window reaches the main window through the core.
        await settings.eval("document.querySelector('.stab[data-tab=general]').click()");
        await settings.eval("[...document.querySelectorAll('.settings-page .stepper')].at(-1).querySelector('.plus').click()");
        await main.waitFor("window.__myfacetalk.S.settings.ringSeconds === 50", { message: "ring time saved from the settings window" });
        await M(`client.op("settings.save", { settings: { ringSeconds: 45 } })`);
        // Opening it again brings the same window forward on the asked tab.
        await main.eval("window.__TAURI_INTERNALS__.invoke('open_settings', { tab: 'network' })");
        await settings.waitFor("document.querySelector('.stab.on')?.dataset.tab === 'network'", { message: "reopened on Network" });
        equal((await waitForTargets(debugPort, () => true, 2000)).filter((t) => t.url.includes("settings.html")).length, 1, "one settings window");
        // Reset in the settings window: asks, puts the defaults back (the call port stays), redraws on the same tab.
        const port = await M("S.settings.peerPort");
        await M(`client.op("settings.save", { settings: { ringSeconds: 90, micLevel: 80 } })`);
        await settings.eval("document.querySelector('.modal-foot .reset-btn').click()");
        await settings.waitFor("!!document.querySelector('.modal .btn.danger')", { message: "Reset asks first" });
        await settings.eval("document.querySelector('.modal .btn.danger').click()");
        await main.waitFor("window.__myfacetalk.S.settings.ringSeconds === 45 && window.__myfacetalk.S.settings.micLevel === 50", { message: "defaults back" });
        equal(await M("S.settings.peerPort"), port, "the call port stays");
        await settings.waitFor("document.querySelector('.stab.on')?.dataset.tab === 'network' && !document.querySelector('.modal .btn.danger')", { message: "settings window redrawn on its tab" });
        await closeSettings();
      },
    ],
    [
      "clicking my address or the other side's copies it to the system clipboard",
      async () => {
        const before = clipboard();
        try {
          // A real mouse click (CDP input), then the Windows clipboard is read by another program.
          const press = async (page, selector) => {
            const r = await page.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({ block: "center" }); const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
            for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: r.x, y: r.y, button: "left", clickCount: 1 });
          };
          const copied = async (page, selector, label) => {
            const text = await page.eval(`document.querySelector(${JSON.stringify(selector)}).dataset.copy`);
            assert(/^[\d.]+:\d+$/.test(text), `${label}: an address (${text})`);
            setClipboard("-");
            await press(page, selector);
            for (let i = 0; i < 30 && clipboard() !== text; i++) await sleep(100);
            equal(clipboard(), text, `${label} is on the clipboard`);
            await page.waitFor("[...document.querySelectorAll('.toast')].some((t) => t.classList.contains('ok'))", { message: `${label}: "copied" shown` });
          };
          await copied(main, ".statusbar .copyable", "my address (status bar)");
          // The other side's address: in the conversation header and in the details panel.
          await main.eval(`window.__myfacetalk.select("192.168.77.5:47554")`);
          await main.waitFor("document.querySelector('.conv-title .copyable')", { message: "conversation header shows the address" });
          await copied(main, ".conv-title .copyable", "the other side's address (header)");
          await openSettings();
          await settings.eval("document.querySelector('.stab[data-tab=network]').click()");
          await settings.waitFor("document.querySelector('.copyable')", { message: "network page lists my addresses" });
          await copied(settings, ".copyable", "my address (settings)");
          await closeSettings();
        } finally {
          if (before) setClipboard(before);
        }
      },
    ],
    [
      "the tray menu follows the language setting",
      async () => {
        const texts = () => main.eval("window.__TAURI_INTERNALS__.invoke('tray_texts')");
        for (const [lang, open, quit] of [["en", "Open MyFaceTalk", "Quit"], ["ja", "MyFaceTalk を開く", "終了"], ["ko", "MyFaceTalk 열기", "종료"]]) {
          await M(`client.op("settings.save", { settings: { language: "${lang}" } })`);
          await main.waitFor(`window.__TAURI_INTERNALS__.invoke('tray_texts').then((t) => t[0] === "${open}" && t.at(-1) === "${quit}")`, { message: `tray menu in ${lang}` });
        }
        equal((await texts()).length, 7, "tray menu items");
      },
    ],
    [
      "an incoming call pops up its window with the caller's information",
      async () => {
        const http = await freePort(47650);
        callerHttp = http;
        const callerPeer = await freePort(47900);
        const web = path.join(root, "target", "debug", "myfacetalk-web.exe");
        caller = spawn(web, ["--http-port", String(http), "--peer-port", String(callerPeer), "--data-dir", path.join(tmp, "caller"), "--static", path.join(root, "dist")], { stdio: "ignore" });
        let opened = false;
        for (let i = 0; i < 50 && !opened; i += 1) {
          try {
            driver = await new CoreDriver(`ws://127.0.0.1:${http}/ws`, `http://127.0.0.1:${http}`).open();
            opened = true;
          } catch {
            await sleep(150);
          }
        }
        assert(opened, "caller core did not start");
        // Every field filled: the tallest card, which the popup must still show whole.
        await driver.op("profile.save", { profile: { name: "Caller Lee", department: "Sales", position: "Manager", phone: "02-123-4567", email: "lee@example.com", memo: "Building B, 2nd floor" } });
        await driver.op("call.start", { host: "127.0.0.1", port: peerPort, video: true });
        await incoming.waitFor("document.querySelector('.incoming-card .inc-name')?.textContent === 'Caller Lee'", { message: "caller name in the incoming window" });
        await incoming.waitFor("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'incoming' }).then((v) => v === true)", { message: "incoming window shown" });
        const lines = await incoming.eval("[...document.querySelectorAll('.inc-line')].map((l) => l.textContent.trim())");
        assert(lines.includes("Sales · Manager") && lines.includes("02-123-4567") && lines.includes("Building B, 2nd floor") && lines.includes("127.0.0.1"), JSON.stringify(lines));
        await incoming.waitFor(FITS, { message: "the popup shows the whole card, answer buttons included" });
        await main.waitFor("window.__TAURI_INTERNALS__.invoke('tray_state').then((s) => s.look === 'Ringing' && s.tooltip.includes('Caller Lee'))", { message: "tray rings, tooltip names the caller" });
        await incoming.screenshot(path.join(reportDir, "desktop-incoming.png"));
      },
    ],
    [
      "answering hides the popup and the main window takes the call",
      async () => {
        await main.eval("window.__TAURI_INTERNALS__.invoke('close_main')");
        await main.waitFor("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'main' }).then((v) => v === false)", { message: "main hidden first" });
        await incoming.click(".incoming-card [data-act=voice]");
        await driver.event((e) => e.ev === "call" && e.call.state === "connecting");
        await main.waitFor("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'main' }).then((v) => v === true)", { message: "main window shown for the call" });
        await incoming.waitFor("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'incoming' }).then((v) => v === false)", { message: "incoming window hidden" });
        await main.waitFor("window.__myfacetalk.S.call?.state === 'connecting' && !document.querySelector('.callview').classList.contains('hidden')", { message: "call screen" });
        await main.screenshot(path.join(reportDir, "desktop-call.png"));
        const id = await M("S.call.id");
        await driver.op("call.hangup", { id });
        await main.waitFor("window.__myfacetalk.S.history[0]?.result === 'missed' || window.__myfacetalk.S.history[0]?.result === 'answered'", { message: "history entry" });
      },
    ],
    [
      "two copies of the desktop app call each other: video and sound flow both ways",
      async () => {
        await sleep(2000); // the previous call's teardown settles
        // Second copy: its own data, phone port, WebView2 profile and debugging port.
        const debugB = await freePort(9460);
        const peerB = await freePort(47850);
        appB = spawn(desktopExe, [], {
          cwd: tmp,
          stdio: "ignore",
          env: {
            ...process.env,
            MYFACETALK_E2E: "1",
            MYFACETALK_DATA_DIR: path.join(tmp, "dataB"),
            MYFACETALK_PEER_PORT: String(peerB),
            WEBVIEW2_USER_DATA_FOLDER: path.join(tmp, "webviewB"),
            WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${debugB} --use-fake-ui-for-media-stream --use-fake-device-for-media-stream`,
          },
        });
        const [mb] = await waitForTargets(debugB, (t) => t.url.includes("index.html") || /tauri\.localhost\/?$/.test(t.url), 40000);
        mainB = await new Page(mb).open();
        await mainB.waitFor("window.__myfacetalk?.S.ready && window.__myfacetalk.S.online", { timeout: 20000, message: "second app ready" });
        const [ib] = await waitForTargets(debugB, (t) => t.url.includes("incoming"), 10000);
        incomingB = await new Page(ib).open();
        await incomingB.waitFor("window.__myfacetalkIncoming?.client.open", { message: "second app's incoming window connected" });

        // A has a profile; A calls B with video from its own page.
        await main.eval(`window.__myfacetalk.client.op("profile.save", { profile: { name: "Desk A", department: "QA", position: "Lead" } })`);
        // Automatic recording is off by default: turned on in both copies for the recording checks below.
        for (const p of [main, mainB]) {
          equal(await p.eval("window.__myfacetalk.S.settings.autoRecord"), false, "auto recording off by default");
          await p.eval(`window.__myfacetalk.client.op("settings.save", { settings: { autoRecord: true } })`);
        }
        await main.eval(`window.__myfacetalk.client.op("call.start", { host: "127.0.0.1", port: ${peerB}, video: true })`);
        await incomingB.waitFor("document.querySelector('.incoming-card .inc-name')?.textContent === 'Desk A'", { message: "A's name in B's popup" });
        await incomingB.waitFor("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'incoming' }).then((v) => v === true)", { message: "B's popup shown" });
        await incomingB.screenshot(path.join(reportDir, "desktop2-incoming.png"));
        await incomingB.waitFor(FITS, { message: "B's popup shows the whole card" });
        await incomingB.click(".incoming-card [data-act=video]");

        const both = [["A", main], ["B", mainB]];
        for (const [k, p] of both) await p.waitFor("window.__myfacetalk.S.call?.state === 'active'", { timeout: 20000, message: `call active on ${k}` });
        await mainB.waitFor("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'main' }).then((v) => v === true)", { message: "B's main window shown for the call" });
        for (const [k, p] of both) {
          await p.waitFor("document.querySelector('.callview video.remote').videoWidth > 0", { timeout: 20000, message: `video frames arrive on ${k}` });
          // Sound: the remote audio track is live and its RTP packets keep arriving.
          const audio = async () => p.eval(`window.__myfacetalk.media.pc.getStats().then((s) => { let n = 0; s.forEach((r) => { if (r.type === "inbound-rtp" && r.kind === "audio") n = r.packetsReceived; }); return n; })`);
          const first = await audio();
          await sleep(1000);
          const second = await audio();
          assert(second > first && second > 10, `audio packets arrive on ${k} (${first} → ${second})`);
          const video = await p.eval(`window.__myfacetalk.media.pc.getStats().then((s) => { let n = 0; s.forEach((r) => { if (r.type === "inbound-rtp" && r.kind === "video") n = r.framesDecoded; }); return n; })`);
          assert(video > 5, `video frames decoded on ${k}: ${video}`);
          const pair = await p.eval(`window.__myfacetalk.media.pc.getStats().then((s) => { let out = null; s.forEach((r) => { if (r.type === "candidate-pair" && r.nominated && r.state === "succeeded") { const l = s.get(r.localCandidateId); const m = s.get(r.remoteCandidateId); out = [l.candidateType, m.candidateType]; } }); return out; })`);
          equal(pair, ["host", "host"], `direct host-to-host connection on ${k}`);
        }
        await sleep(500);
        await main.screenshot(path.join(reportDir, "desktop2-call-A.png"));
        // The narrowest window still shows every call button, with the chat open too.
        equal(await main.eval(clippedIn(".callview .ctl")), [], "clipped call buttons");
        await main.eval("document.querySelector('.callview [data-act=chat]').click()");
        await main.waitFor("!document.querySelector('.callview .call-chat').classList.contains('hidden')");
        await sleep(300);
        equal(await main.eval(clippedIn(".callview .ctl, .callview .call-chat button")), [], "clipped buttons with the call chat open");
        await main.screenshot(path.join(reportDir, "desktop2-call-chat-A.png"));
        await main.eval("document.querySelector('.callview [data-act=chat]').click()");
        await mainB.screenshot(path.join(reportDir, "desktop2-call-B.png"));

        // Recording (turned on above); stopping it by hand leaves the call connected (only the red button hangs up).
        for (const [k, p] of both) await p.waitFor("window.__myfacetalk.recorder.active", { message: `recording on ${k}` });
        await sleep(1500);
        const recIcon = () => main.eval("document.querySelector('.callview [data-act=record] svg').innerHTML");
        const recording = await recIcon();
        await main.click(".callview [data-act=record]");
        await main.waitFor("!window.__myfacetalk.recorder.active", { message: "recording stopped" });
        assert((await recIcon()) !== recording, "the record button shows a different picture while recording");
        await main.waitFor("window.__myfacetalk.S.recordings.length === 1", { message: "recording saved while the call goes on" });
        // The "saved" message shows at the top and never covers (or blocks) the call buttons.
        await main.waitFor("document.querySelector('.toast')", { message: "saved message shown" });
        const toastSpot = await main.eval(`(() => {
          const t = document.querySelector('.toasts').getBoundingClientRect(), c = document.querySelector('.callview .controls').getBoundingClientRect();
          const b = document.querySelector('.callview [data-act=record]').getBoundingClientRect();
          const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
          return { above: t.bottom <= c.top, top: Math.round(t.top), button: !!hit?.closest('[data-act=record]') };
        })()`);
        assert(toastSpot.above && toastSpot.top < 120, `message at the top, above the buttons: ${JSON.stringify(toastSpot)}`);
        assert(toastSpot.button, "the record button can still be clicked while the message shows");
        await sleep(1500);
        for (const [k, p] of both) {
          equal(await p.eval("window.__myfacetalk.S.call?.state"), "active", `call still connected on ${k} after stopping the recording`);
          equal(await p.eval("window.__myfacetalk.media.pc?.connectionState"), "connected", `media still flowing on ${k}`);
        }
        await mainB.waitFor("window.__myfacetalk.media.peerRec === false", { message: "B told A stopped recording" });
        await main.click(".callview [data-act=record]");
        await main.waitFor("window.__myfacetalk.recorder.active", { message: "recording again" });
        await sleep(1000);

        await main.click(".callview [data-act=hangup]");
        for (const [k, p] of both) await p.waitFor("window.__myfacetalk.S.history[0]?.result === 'answered'", { message: `answered call filed on ${k}` });
        await main.waitFor("window.__myfacetalk.S.recordings.length === 2", { message: "both parts saved when the call ends" });
        // The saved recording plays in the desktop app too (served by its own core, with the token).
        const url = await main.eval("window.__myfacetalk.client.recordingUrl(window.__myfacetalk.S.recordings[0].id)");
        assert(/^http:\/\/127\.0\.0\.1:\d+\/rec\/[0-9a-f]{32}\.webm\?t=/.test(url), `recording address: ${url}`);
        await main.eval("document.querySelector('.sidebar .tab[data-tab=recent]').click()");
        await main.waitFor("document.querySelector('.sidebar .row .row-play')", { message: "play button on the recorded call" });
        await main.eval("document.querySelector('.sidebar .row .row-play').click()");
        await main.waitFor("document.querySelectorAll('.player-parts [data-part]').length === 2", { message: "two parts in the player" });
        await main.waitFor("document.querySelector('.player video').readyState >= 2 && document.querySelector('.player video').videoWidth === 1280", { message: "recording plays in the app", timeout: 15000 });
        await main.waitFor("Number.isFinite(document.querySelector('.player video').duration)", { message: "length known (seekable)", timeout: 15000 });
        await main.screenshot(path.join(reportDir, "desktop-recording-player.png"));
        await closeDialogs();
        mainB.eval("window.__TAURI_INTERNALS__.invoke('quit_app')").catch(() => {});
        const end = Date.now() + 10000;
        while (appB.exitCode === null && Date.now() < end) await sleep(100);
        assert(appB.exitCode !== null, "second app quits");
      },
    ],
    [
      "tray menu items open what they say; Do not disturb from the tray",
      async () => {
        await tray("dnd");
        await main.waitFor("window.__myfacetalk.S.settings.dnd === true", { message: "tray turns Do not disturb on" });
        let s = await trayState();
        equal(s.look, "Dnd", "tray icon");
        assert(s.texts[4] === "방해 금지 끄기 (전화 받기)", `menu item now turns it off: ${s.texts[4]}`);
        assert(await main.eval("document.querySelector('.toolbar [data-act=dnd]').classList.contains('on')"), "toolbar shows it");
        await tray("dnd");
        await main.waitFor("window.__myfacetalk.S.settings.dnd === false");
        s = await trayState();
        equal(s.look, "Idle", "tray icon back");
        // Settings and About open the settings window (on their tab), not the main window.
        for (const [id, tab] of [["settings", "general"], ["about", "about"]]) {
          await main.eval("window.__TAURI_INTERNALS__.invoke('close_main')");
          await main.waitFor("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'main' }).then((v) => v === false)");
          await openSettings(() => tray(id));
          equal(await settings.eval("document.querySelector('.stab.on')?.dataset.tab"), tab, `tray "${id}" opens the settings window on its tab`);
          await closeSettings();
        }
        for (const [id, check] of [
          ["profile", "document.querySelector('.modal input[name=name]') && !document.querySelector('.modal input[name=host]')"],
          ["call", "document.querySelector('.modal input[name=host]')"],
        ]) {
          await main.eval("window.__TAURI_INTERNALS__.invoke('close_main')");
          await main.waitFor("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'main' }).then((v) => v === false)");
          await tray(id);
          await main.waitFor("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'main' }).then((v) => v === true)", { message: `${id} opens the window` });
          await main.waitFor(check, { message: `tray "${id}" opens its dialog` });
          await closeDialogs();
        }
        await main.eval("window.__TAURI_INTERNALS__.invoke('close_main')");
        await tray("open");
        await main.waitFor("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'main' }).then((v) => v === true)", { message: "open shows the window" });
      },
    ],
    [
      "maximize and restore; the close button turns red under the mouse",
      async () => {
        await main.click(".win-buttons [data-act=max]");
        await main.waitFor("window.__TAURI_INTERNALS__.invoke('plugin:window|is_maximized', { label: 'main' })", { message: "maximized" });
        await main.waitFor("document.querySelector('.toolbar').dataset.max === '1'", { message: "button shows restore" });
        await main.click(".win-buttons [data-act=max]");
        await main.waitFor("window.__TAURI_INTERNALS__.invoke('plugin:window|is_maximized', { label: 'main' }).then((m) => !m)", { message: "restored" });
        await main.send("DOM.enable");
        await main.send("CSS.enable");
        const doc = await main.send("DOM.getDocument", { depth: 0 });
        const node = await main.send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: ".win-buttons .win.close" });
        await main.send("CSS.forcePseudoState", { nodeId: node.result.nodeId, forcedPseudoClasses: ["hover"] });
        const bg = await main.eval("getComputedStyle(document.querySelector('.win-buttons .win.close')).backgroundColor");
        const stroke = await main.eval("getComputedStyle(document.querySelector('.win-buttons .win.close .icon path')).stroke");
        await main.send("CSS.forcePseudoState", { nodeId: node.result.nodeId, forcedPseudoClasses: [] });
        equal(bg, "rgb(232, 17, 35)", "close button under the mouse");
        equal(stroke, "rgb(255, 255, 255)", "white cross");
        // The same for every popup's Close: a dialog's ×, the Settings dialog's Close button, the incoming window's.
        const hovered = async (page, selector) => {
          await page.send("DOM.enable");
          await page.send("CSS.enable");
          const d = await page.send("DOM.getDocument", { depth: 0 });
          const n = await page.send("DOM.querySelector", { nodeId: d.result.root.nodeId, selector });
          if (!n.result?.nodeId) throw new Error(`${selector} missing`);
          await page.send("CSS.forcePseudoState", { nodeId: n.result.nodeId, forcedPseudoClasses: ["hover"] });
          const color = await page.eval(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).backgroundColor`);
          await page.send("CSS.forcePseudoState", { nodeId: n.result.nodeId, forcedPseudoClasses: [] });
          return color;
        };
        await main.click(".toolbar [data-act=profile]");
        await main.waitFor("document.querySelector('.modal')");
        equal(await hovered(main, ".modal-head .close"), "rgb(232, 17, 35)", "dialog × under the mouse");
        await closeDialogs();
        await openSettings();
        equal(await hovered(settings, ".modal-head .close"), "rgb(232, 17, 35)", "settings window's × under the mouse");
        equal(await hovered(settings, ".modal-foot .btn.close-btn"), "rgb(232, 17, 35)", "Settings' Close button under the mouse");
        await closeSettings();
        await incoming.eval(`(() => { const b = document.createElement('div'); b.className = 'inc-bar'; b.innerHTML = '<button class="win close" id="probe"></button>'; document.body.appendChild(b); })()`);
        equal(await hovered(incoming, "#probe"), "rgb(232, 17, 35)", "incoming window's close under the mouse");
        await incoming.eval("document.getElementById('probe').parentElement.remove()");
      },
    ],
    [
      "the start-with-the-computer switch (not written to the system in a test run)",
      async () => {
        await openSettings();
        const sw = "[...document.querySelectorAll('.settings-page .switch-row')].find((r) => r.querySelector('.icon path[stroke=\"#e5484d\"]') && r.textContent.includes('컴퓨터'))?.querySelector('input')";
        assert(await settings.eval(`!!${sw}`), "autostart switch shown");
        await settings.eval(`${sw}.click()`);
        await main.waitFor("window.__myfacetalk.S.settings.autostart === true", { message: "switched on" });
        await settings.eval(`${sw}.click()`);
        await main.waitFor("window.__myfacetalk.S.settings.autostart === false", { message: "switched off" });
        await closeSettings();
      },
    ],
    [
      "position and height are remembered; every start begins at the minimum width",
      async () => {
        const startWidth = await main.eval("innerWidth");
        await main.eval(`window.__TAURI_INTERNALS__.invoke('plugin:window|set_size', { label: 'main', value: { Logical: { width: ${startWidth + 200}, height: 600 } } })`);
        await main.eval("window.__TAURI_INTERNALS__.invoke('plugin:window|set_position', { label: 'main', value: { Logical: { x: 140, y: 110 } } })");
        await sleep(400);
        main.eval("window.__TAURI_INTERNALS__.invoke('quit_app')").catch(() => {});
        const end = Date.now() + 10000;
        while (app.exitCode === null && Date.now() < end) await sleep(100);
        assert(app.exitCode !== null, "quit");
        main.close();
        incoming.close();
        await startApp();
        await main.waitFor("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'main' }).then((v) => v === true)");
        await sleep(400);
        const g = await main.eval("Promise.all([window.__TAURI_INTERNALS__.invoke('plugin:window|outer_position', { label: 'main' }), window.__TAURI_INTERNALS__.invoke('plugin:window|inner_size', { label: 'main' })]).then(([p, s]) => ({ x: Math.round(p.x / devicePixelRatio), y: Math.round(p.y / devicePixelRatio), w: Math.round(s.width / devicePixelRatio), h: Math.round(s.height / devicePixelRatio) }))");
        assert(Math.abs(g.x - 140) <= 2 && Math.abs(g.y - 110) <= 2, `position remembered: ${JSON.stringify(g)}`);
        equal(g.h, 600, "height remembered");
        equal(g.w, startWidth, "starts at the minimum width again");
        const [inc] = await waitForTargets(debugPort, (t) => t.url.includes("incoming"), 10000);
        incoming = await new Page(inc).open();
        await incoming.waitFor("window.__myfacetalkIncoming?.client.open");
      },
    ],
    [
      "closing the window keeps the app running in the tray",
      async () => {
        await main.click(".win-buttons [data-act=close]");
        await main.waitFor("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'main' }).then((v) => v === false)", { message: "main hidden" });
        await sleep(500);
        equal(app.exitCode, null, "process still running");
        assert(await peerAnswers(peerPort), "still answers calls while hidden");
        // A message while the window is hidden: the tray shows a red dot until the window opens.
        const caller = new CoreDriver(`ws://127.0.0.1:${callerHttp}/ws`, `http://127.0.0.1:${callerHttp}`);
        await caller.open();
        await caller.op("message.send", { host: "127.0.0.1", port: peerPort, text: "are you there?" });
        caller.close();
        await main.waitFor("window.__TAURI_INTERNALS__.invoke('tray_state').then((s) => s.look === 'Unread')", { message: "tray shows unread" });
        await tray("open");
        await main.waitFor("window.__TAURI_INTERNALS__.invoke('tray_state').then((s) => s.look === 'Idle')", { message: "opening the window clears it" });
        await main.eval("window.__TAURI_INTERNALS__.invoke('close_main')");
        await main.waitFor("window.__TAURI_INTERNALS__.invoke('plugin:window|is_visible', { label: 'main' }).then((v) => v === false)");
      },
    ],
    [
      "quit (the tray's 'Quit') ends the app",
      async () => {
        main.eval("window.__TAURI_INTERNALS__.invoke('quit_app')").catch(() => {});
        const end = Date.now() + 10000;
        while (app.exitCode === null && Date.now() < end) await sleep(100);
        assert(app.exitCode !== null, "process did not exit");
        assert(!(await peerAnswers(peerPort)), "phone port closed");
      },
    ],
    [
      "no script errors in the app's windows",
      async () => {
        const errors = [...main.errors, ...incoming.errors, ...(mainB?.errors ?? []), ...(incomingB?.errors ?? [])].filter((e) => !/page closed/.test(e));
        assert(!errors.length, errors.join(" | "));
      },
    ],
  ];
  try {
    return { results: await runTests("desktop", tests.map(([n, f]) => [n, f, DESKTOP_FEATURES[n] ?? []]), { stopOnFail: true }) };
  } finally {
    await cleanup();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = await desktopTests();
  if (out.skipped) {
    console.log(`skipped: ${out.skipped}`);
    process.exit(0);
  }
  standalone(out.results);
}
