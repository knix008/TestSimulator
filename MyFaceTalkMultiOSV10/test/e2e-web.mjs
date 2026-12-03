// Web version, end to end: two `myfacetalk-web` cores on this computer and two pages in headless Edge
// (or Chrome) with a fake camera and microphone. A real video call runs between them: ring, the caller's
// information on the callee's screen, answer, media flowing both ways, mute, hang up, messages.
// Needs: `npx vite build` (dist/) and `cargo build -p phone-web` (target/debug/myfacetalk-web).

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { freePort } from "../scripts/ports.mjs";
import { closeBrowser, Page, newTab, sleep, waitForTargets } from "./cdp.mjs";
import { assert, equal, runTests, standalone } from "./harness.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const reportDir = path.join(root, "test", "report");

export function findBrowser() {
  const candidates =
    process.platform === "win32"
      ? ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Google/Chrome/Application/chrome.exe"]
      : process.platform === "darwin"
        ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]
        : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge"];
  return process.env.MYFACETALK_BROWSER || candidates.find((p) => fs.existsSync(p)) || null;
}

async function startCore(name, tmp) {
  const exe = path.join(root, "target", "debug", process.platform === "win32" ? "myfacetalk-web.exe" : "myfacetalk-web");
  assert(fs.existsSync(exe), "target/debug/myfacetalk-web is missing (cargo build -p phone-web)");
  const http = await freePort(47600 + (name === "B" ? 50 : 0));
  const peer = await freePort(47700 + (name === "B" ? 50 : 0));
  const dataDir = path.join(tmp, `core-${name}`);
  const child = spawn(exe, ["--http-port", String(http), "--peer-port", String(peer), "--data-dir", dataDir, "--static", path.join(root, "dist")], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  const end = Date.now() + 10000;
  while (!out.includes("open") && Date.now() < end) {
    if (child.exitCode !== null) throw new Error(`core ${name} exited: ${out.trim().split("\n").pop()}`);
    await sleep(100);
  }
  assert(out.includes("phone     port"), `core ${name} did not start: ${out}`);
  return { name, child, http, peer, url: `http://localhost:${http}/`, log: () => out };
}

/** Features each web test verifies (test/features.mjs). */
const WEB_FEATURES = {
  "two cores start and two pages connect to them": ["web.mode"],
  "my profile is saved and shown": ["profile.edit"],
  "contact dialog fetches the other side's profile and saves it": ["contact.add"],
  "messages go both ways and show as bubbles": ["message.send"],
  "incoming video call shows the caller's registered information": ["incoming.info"],
  "answering with video connects media both ways (direct RTP, no ICE servers)": ["call.video", "media.lanBitrate"],
  "mute and camera state reach the other side": ["call.muteCamera"],
  "hanging up ends the call on both sides and files it": ["call.hangup"],
  "an unknown caller is shown by IP address only, and can be declined": ["incoming.unknown", "call.decline"],
  "settings, theme and language switch without errors": ["settings.themeLanguage", "ringtone.styles"],
  "side-panel tabs fit the panel's minimum width in every language": ["sidebar.tabs"],
  "contacts: favourite, edit, search, context menu, delete after confirming, undo and redo": ["contact.favorite", "contact.edit", "contact.search", "contact.contextMenu", "contact.delete", "contact.undoRedo"],
  "a picture file becomes my profile photo, which the other side receives": ["photo.upload", "profile.edit"],
  "people: the reachable mark and the details panel": ["presence", "details.panel", "contextMenus"],
  "New call dialog calls an address; chat beside the video, screen sharing, calling back": ["dial.address", "call.chat", "call.screenShare", "call.callBack", "call.decline"],
  "messages: an undelivered message is marked; a conversation can be cleared": ["message.undelivered", "message.clear", "dial.message"],
  "recent calls: listed, one entry deleted, all cleared": ["history.recent"],
  "Do not disturb from the toolbar shows a slashed bell and answers calls busy": ["settings.dnd", "call.busy"],
  "settings: ring time, internal-only switch, call port change and a busy port": ["settings.ringSeconds", "settings.lanOnlySwitch", "settings.peerPort", "settings.reset"],
  "settings: camera, microphone and speaker lists and a device test": ["settings.devices"],
  "calls are recorded when automatic recording is on; the other side is told; recording stops and starts by hand": ["record.call", "settings.autoRecord"],
  "a recorded call opens again from Recent calls: it plays, seeks, and can be deleted": ["record.playback", "settings.autoRecord"],
  "settings: camera resolution and microphone sensitivity, in the test and in a call": ["settings.cameraResolution", "settings.micGain"],
  "the side panel can be dragged wider and keeps that width while the app runs": ["sidebar.resize"],
  "web version: the server serves the page, the tab hint and the notification button show": ["web.mode"],
};

/** Right-clicks an element; returns the context menu's item labels. */
function rightClick(page, selector) {
  return page.eval(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)});
    const b = r.getBoundingClientRect();
    r.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: b.left + 60, clientY: b.top + 20 }));
    return [...document.querySelectorAll('.menu .menu-item')].map((i) => i.textContent.trim());
  })()`);
}

/** Picks a context menu item by its label. */
async function pick(page, label) {
  const ok = await page.eval(`(() => { const i = [...document.querySelectorAll('.menu .menu-item')].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); if (!i) return false; i.click(); return true; })()`);
  if (!ok) throw new Error(`menu item "${label}" missing`);
}

/** Puts a file into a file input, as choosing it in the file dialog would. */
async function setFile(page, selector, file) {
  const doc = await page.send("DOM.getDocument", { depth: 0 });
  const node = await page.send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector });
  const res = await page.send("DOM.setFileInputFiles", { nodeId: node.result.nodeId, files: [file] });
  if (res.error) throw new Error(res.error.message);
}

export async function webTests() {
  fs.mkdirSync(reportDir, { recursive: true });
  const browser = findBrowser();
  if (!browser) return { skipped: "no Edge/Chrome found (MYFACETALK_BROWSER)" };
  assert(fs.existsSync(path.join(root, "dist", "index.html")), "dist/ is missing (npx vite build)");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "myfacetalk-e2e-"));
  const cores = [];
  let edge;
  const pages = {};
  let debugPort;
  const cleanup = async () => {
    for (const p of Object.values(pages)) p.close();
    if (debugPort) await closeBrowser(debugPort);
    edge?.kill();
    for (const c of cores) c.child.kill();
    // The browser and the cores may hold files a little longer (recordings): retry, never crash the run.
    setTimeout(() => {
      try {
        fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
      } catch (e) {
        console.log(`  (could not remove ${tmp}: ${e.code})`);
      }
    }, 500);
  };
  const A = () => pages.A;
  const B = () => pages.B;
  const S = (p, expr) => p.eval(`(() => { const { S, client, media } = window.__myfacetalk; return ${expr}; })()`);
  const op = (p, name, args) => p.eval(`window.__myfacetalk.client.op(${JSON.stringify(name)}, ${JSON.stringify(args)})`);
  const shot = (p, file) => p.screenshot(path.join(reportDir, file));

  const tests = [
    [
      "two cores start and two pages connect to them",
      async () => {
        cores.push(await startCore("A", tmp), await startCore("B", tmp));
        debugPort = await freePort(9330);
        edge = spawn(
          browser,
          [
            "--headless=new",
            `--remote-debugging-port=${debugPort}`,
            `--user-data-dir=${path.join(tmp, "browser")}`,
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
            "--autoplay-policy=no-user-gesture-required",
            "--disable-features=WebRtcHideLocalIpsWithMdns",
            "--disable-background-timer-throttling",
            "--disable-renderer-backgrounding",
            "--disable-backgrounding-occluded-windows",
            "--auto-select-desktop-capture-source=Entire screen",
            "--auto-accept-this-tab-capture",
            "--no-first-run",
            "--window-size=1280,800",
            "about:blank",
          ],
          { stdio: "ignore" },
        );
        await waitForTargets(debugPort, () => true);
        pages.A = await newTab(debugPort, cores[0].url);
        pages.B = await newTab(debugPort, cores[1].url);
        for (const [k, p] of Object.entries(pages)) {
          await p.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
          await p.waitFor("window.__myfacetalk?.S.ready && window.__myfacetalk.S.online", { message: `page ${k} ready` });
        }
        equal(await S(A(), "S.mode"), "web", "mode");
        equal(await S(A(), "S.listen.port"), cores[0].peer, "A peer port");
        // Automatic recording is off by default; these tests turn it on (and test it off later).
        for (const p of [A(), B()]) {
          equal(await S(p, "S.settings.autoRecord"), false, "auto recording off by default");
          await op(p, "settings.save", { settings: { autoRecord: true } });
        }
        const status = await A().eval("document.querySelector('.statusbar').textContent");
        assert(status.includes(String(cores[0].peer)), "status bar shows the phone port");
        await shot(A(), "web-welcome.png");
      },
    ],
    [
      "my profile is saved and shown",
      async () => {
        await op(A(), "profile.save", { profile: { name: "Alice Kim", department: "R&D", position: "Engineer", phone: "010-1111-2222", email: "alice@example.com", memo: "3rd floor" } });
        await A().waitFor("document.querySelector('.me-text b')?.textContent === 'Alice Kim'", { message: "profile name in the sidebar" });
      },
    ],
    [
      "contact dialog fetches the other side's profile and saves it",
      async () => {
        await B().click(".toolbar [data-act=newContact]");
        await B().waitFor("document.querySelector('.modal input[name=host]')");
        await B().eval(`(() => {
          const host = document.querySelector('.modal input[name=host]');
          host.value = '127.0.0.1';
          const port = document.querySelector('.modal .step-box input');
          port.value = '${cores[0].peer}';
          port.dispatchEvent(new Event('change'));
        })()`);
        await B().click(".modal .fetch");
        await B().waitFor("document.querySelector('.modal input[name=name]').value === 'Alice Kim'", { message: "name filled from DESCRIBE" });
        equal(await B().eval("document.querySelector('.modal input[name=department]').value"), "R&D", "department");
        await shot(B(), "web-contact-dialog.png");
        await B().click(".modal .btn.primary");
        await B().waitFor("window.__myfacetalk.S.contacts.length === 1");
        const c = await S(B(), "S.contacts[0]");
        equal([c.name, c.host, c.port, c.phone], ["Alice Kim", "127.0.0.1", cores[0].peer, "010-1111-2222"], "contact");
      },
    ],
    [
      "messages go both ways and show as bubbles",
      async () => {
        await op(A(), "message.send", { host: "127.0.0.1", port: cores[1].peer, text: "안녕하세요, Bob!" });
        // B has this conversation open (the contact was just saved), so it is read at once: no badge.
        equal(await S(B(), "S.selected"), `127.0.0.1:${cores[0].peer}`, "open conversation");
        await B().waitFor("[...document.querySelectorAll('.main .bubble')].some((b) => b.textContent === '안녕하세요, Bob!')", { message: "bubble on B" });
        await B().eval(`(() => { const ta = document.querySelector('.main .composer textarea'); ta.value = 'Hi Alice'; })()`);
        await B().click(".main .composer .send");
        await A().waitFor("Object.values(window.__myfacetalk.S.threads).some((t) => t.last?.text === 'Hi Alice')", { message: "reply reaches A" });
        await shot(B(), "web-chat.png");
      },
    ],
    [
      "incoming video call shows the caller's registered information",
      async () => {
        await op(A(), "call.start", { host: "127.0.0.1", port: cores[1].peer, video: true });
        await B().waitFor("document.querySelector('.incoming-card')", { message: "incoming card on B" });
        equal(await B().eval("document.querySelector('.inc-name')?.textContent"), "Alice Kim", "caller name");
        const lines = await B().eval("[...document.querySelectorAll('.inc-line')].map((l) => l.textContent.trim())");
        assert(lines.includes("R&D · Engineer"), `department line in ${JSON.stringify(lines)}`);
        assert(lines.includes("010-1111-2222") && lines.includes("3rd floor") && lines.includes("127.0.0.1"), `phone/memo/address in ${JSON.stringify(lines)}`);
        assert(await B().eval("!!document.querySelector('.incoming-card .avatar b')"), "initials avatar");
        await A().waitFor("window.__myfacetalk.S.call?.ringing === true", { message: "caller hears ringing" });
        await shot(B(), "web-incoming.png");
      },
    ],
    [
      "answering with video connects media both ways (direct RTP, no ICE servers)",
      async () => {
        await B().click(".incoming-card [data-act=video]");
        for (const p of [A(), B()]) await p.waitFor("window.__myfacetalk.S.call?.state === 'active'", { message: "active call", timeout: 20000 });
        for (const [k, p] of [["A", A()], ["B", B()]]) {
          await p.waitFor("document.querySelector('.callview video.remote').videoWidth > 0", { message: `remote video frames on ${k}`, timeout: 20000 });
          equal(await S(p, "S.call && media.remote.getAudioTracks().length"), 1, `remote audio track on ${k}`);
          equal(await S(p, "media.pc.getConfiguration().iceServers.length"), 0, `ICE servers on ${k}`);
          const types = await S(p, "media.pc.localDescription.sdp.split('\\n').filter((l) => l.startsWith('a=candidate')).map((l) => l.split(' ')[7])");
          assert(types.length && types.every((x) => x === "host"), `only host candidates on ${k}: ${types}`);
          assert(await S(p, "media.pc.remoteDescription.sdp.includes('x-google-start-bitrate=2500')"), `LAN start bitrate in the SDP on ${k}`);
        }
        await A().waitFor("document.querySelector('.callview').classList.contains('has-video')", { message: "A shows remote video" });
        await sleep(600);
        await shot(A(), "web-call-A.png");
        await shot(B(), "web-call-B.png");
      },
    ],
    [
      "mute and camera state reach the other side",
      async () => {
        await A().click(".callview [data-act=mic]");
        await B().waitFor("window.__myfacetalk.media.peerMic === false", { message: "B sees A muted" });
        await A().click(".callview [data-act=mic]");
        await B().waitFor("window.__myfacetalk.media.peerMic === true", { message: "B sees A unmuted" });
        await B().click(".callview [data-act=cam]");
        await A().waitFor("window.__myfacetalk.media.peerCam === false", { message: "A sees B's camera off" });
      },
    ],
    [
      "calls are recorded when automatic recording is on; the other side is told; recording stops and starts by hand",
      async () => {
        equal(await S(A(), "S.settings.autoRecord"), true, "auto recording turned on");
        for (const p of [A(), B()]) await p.waitFor("window.__myfacetalk.recorder.active", { message: "recording started by itself" });
        await A().waitFor("!document.querySelector('.callview .rec-badge').classList.contains('hidden')", { message: "REC mark on A" });
        await A().waitFor("window.__myfacetalk.media.peerRec === true && !document.querySelector('.callview .peer-rec').classList.contains('hidden')", { message: "A is told B records" });
        await sleep(2500);
        await shot(A(), "web-call-recording.png");
        // B stops by hand: A hears of it; B's auto recording leaves this call alone.
        await B().click(".callview [data-act=record]");
        await B().waitFor("!window.__myfacetalk.recorder.active", { message: "B stopped" });
        await A().waitFor("window.__myfacetalk.media.peerRec === false", { message: "A told B stopped" });
        await B().waitFor("window.__myfacetalk.S.recordings.length === 1 && window.__myfacetalk.S.recordings[0].size > 0", { message: "B's recording saved" });
        await sleep(400);
        equal(await B().eval("window.__myfacetalk.recorder.active"), false, "auto recording does not start again");
        await B().click(".callview [data-act=record]");
        await B().waitFor("window.__myfacetalk.recorder.active", { message: "B records again" });
        await A().waitFor("window.__myfacetalk.media.peerRec === true", { message: "A told B records again" });
        await sleep(1500);
      },
    ],
    [
      "hanging up ends the call on both sides and files it",
      async () => {
        await B().click(".callview [data-act=hangup]");
        for (const p of [A(), B()]) await p.waitFor("window.__myfacetalk.S.history[0]?.result === 'answered'", { message: "answered call in history" });
        await A().waitFor("!window.__myfacetalk.S.call", { message: "call screen closes", timeout: 5000 });
        equal(await A().eval("document.querySelector('.callview').classList.contains('hidden')"), true, "call screen hidden");
        await A().waitFor("[...document.querySelectorAll('.main .call-chip')].length > 0", { message: "call record in the chat" });
      },
    ],
    [
      "a recorded call opens again from Recent calls: it plays, seeks, and can be deleted",
      async () => {
        for (const p of [A(), B()]) await p.waitFor("!window.__myfacetalk.recorder.active", { message: "recording ends with the call" });
        await A().waitFor("window.__myfacetalk.S.recordings.length === 1", { message: "A's recording listed" });
        const rec = await S(A(), "S.recordings[0]");
        equal(rec.call, await S(A(), "S.history[0].call"), "recording belongs to the call in the history");
        assert(rec.size > 20000 && rec.duration >= 3, `recording size ${rec.size}, ${rec.duration} s`);
        // B stopped and started again: two parts of one call.
        await B().waitFor("window.__myfacetalk.S.recordings.length === 2", { message: "B has two parts" });
        await A().click(".sidebar .tab[data-tab=recent]");
        await A().waitFor("document.querySelector('.sidebar .row .row-play')", { message: "play button on the recorded call" });
        await A().click(".sidebar .row .row-play");
        await A().waitFor("document.querySelector('.player video')?.readyState >= 2", { message: "recording loads", timeout: 15000 });
        await A().waitFor("Number.isFinite(document.querySelector('.player video').duration) && document.querySelector('.player video').duration > 2", { message: "length known", timeout: 15000 });
        const v = await A().eval("(() => { const v = document.querySelector('.player video'); return { w: v.videoWidth, h: v.videoHeight, d: v.duration }; })()");
        equal([v.w, v.h], [1280, 720], "recorded picture size");
        await A().eval("(() => { const v = document.querySelector('.player video'); v.currentTime = 1.5; })()");
        await A().waitFor("Math.abs(document.querySelector('.player video').currentTime - 1.5) < 0.6", { message: "seeks" });
        await A().eval("document.querySelector('.player video').play()");
        await A().waitFor("document.querySelector('.player video').currentTime > 1.8", { message: "plays", timeout: 8000 });
        await shot(A(), "web-recording-player.png");
        // B: two parts to choose from.
        await B().click(".sidebar .tab[data-tab=recent]");
        await B().waitFor("document.querySelector('.sidebar .row .row-play')");
        await B().click(".sidebar .row .row-play");
        await B().waitFor("document.querySelectorAll('.player-parts [data-part]').length === 2", { message: "two parts" });
        await B().click(".player-parts [data-part='1']");
        await B().waitFor("document.querySelector('.player-parts [data-part=\"1\"]').classList.contains('on')");
        await B().eval("document.querySelectorAll('.modal-back').forEach((b) => b.remove())");
        // Delete from the player (after confirming); the history entry stays.
        const entries = await S(A(), "S.history.length");
        await A().click(".player-dialog .modal-foot .btn.danger");
        await A().click(".modal-back:last-child .btn.danger");
        await A().waitFor("window.__myfacetalk.S.recordings.length === 0", { message: "recording deleted" });
        equal(await S(A(), "S.history.length"), entries, "history entry kept");
        await A().waitFor("!document.querySelector('.sidebar .row .row-play')", { message: "play button gone" });
        await A().eval("document.querySelectorAll('.modal-back').forEach((b) => b.remove())");
        // Auto recording off: the next call is not recorded.
        await op(A(), "settings.save", { settings: { autoRecord: false } });
        await op(B(), "settings.save", { settings: { autoRecord: false } });
        await op(A(), "call.start", { host: "127.0.0.1", port: cores[1].peer, video: false });
        await B().waitFor("document.querySelector('.incoming-card')");
        await B().click(".incoming-card [data-act=voice]");
        for (const p of [A(), B()]) await p.waitFor("window.__myfacetalk.S.call?.state === 'active'", { timeout: 20000 });
        await sleep(1200);
        equal(await A().eval("window.__myfacetalk.recorder.active"), false, "not recorded with auto recording off");
        await A().click(".callview [data-act=hangup]");
        for (const p of [A(), B()]) await p.waitFor("!window.__myfacetalk.S.call", { timeout: 5000 });
        for (const p of [A(), B()]) await op(p, "settings.save", { settings: { autoRecord: true } });
      },
    ],
    [
      "an unknown caller is shown by IP address only, and can be declined",
      async () => {
        await op(B(), "call.start", { host: "127.0.0.1", port: cores[0].peer, video: false });
        await A().waitFor("document.querySelector('.incoming-card')", { message: "incoming card on A" });
        equal(await A().eval("document.querySelector('.incoming-card').classList.contains('address-only')"), true, "address-only card");
        equal(await A().eval("document.querySelector('.inc-name')"), null, "no name");
        equal(await A().eval("document.querySelector('.inc-addr b').textContent"), "127.0.0.1", "address");
        await shot(A(), "web-incoming-unknown.png");
        await A().click(".incoming-card [data-act=decline]");
        await B().waitFor("window.__myfacetalk.S.history[0]?.result === 'rejected'", { message: "caller sees the decline" });
        await A().waitFor("!document.querySelector('.incoming-card')", { message: "card closes" });
        await sleep(300);
        equal(await A().eval("document.querySelector('.callview').classList.contains('hidden')"), true, "no call screen after declining");
      },
    ],
    [
      "settings, theme and language switch without errors",
      async () => {
        await A().click(".toolbar [data-act=settings]");
        await A().waitFor("document.querySelector('.settings-dialog')");
        for (const tab of ["network", "devices", "about", "general"]) {
          await A().click(`.settings-dialog .stab[data-tab=${tab}]`);
          await sleep(150);
        }
        // Ringtone: 8 styles to pick from, a preview, and a volume.
        const styles = await A().eval(`(() => {
          const row = [...document.querySelectorAll('.settings-page .set-row')].find((r) => r.querySelector('.set-pair'));
          row.querySelector('.select-btn').click();
          return [...row.querySelectorAll('.select-item')].map((i) => i.textContent.trim());
        })()`);
        equal(styles.length, 8, `ringtone styles ${JSON.stringify(styles)}`);
        await A().eval("[...document.querySelectorAll('.settings-page .set-pair .select-item')][4].click()");
        await A().waitFor("window.__myfacetalk.S.settings.ringStyle === 'melody'", { message: "ringtone style saved" });
        await A().eval("[...document.querySelectorAll('.settings-page .stepper')][0].querySelector('.minus').click()");
        await A().waitFor("window.__myfacetalk.S.settings.ringVolume === 70", { message: "ringtone volume saved" });
        await A().click(".settings-page .set-pair .btn");
        await shot(A(), "web-settings.png");
        await A().eval("document.querySelector('.settings-dialog .modal-head .close').click()");
        await op(A(), "settings.save", { settings: { theme: "dark", language: "en" } });
        await A().waitFor("document.documentElement.dataset.theme === 'dark' && document.documentElement.lang === 'en'");
        await A().waitFor("document.querySelector('.toolbar [data-act=newCall]')?.title === 'New call'");
        await shot(A(), "web-dark-en.png");
      },
    ],
    [
      "side-panel tabs fit the panel's minimum width in every language",
      async () => {
        for (const lang of ["ko", "en", "ja"]) {
          await op(A(), "settings.save", { settings: { language: lang } });
          await A().waitFor(`document.documentElement.lang === "${lang}"`);
          const m = await A().eval(`(() => ({
            width: Math.round(document.querySelector('.sidebar').getBoundingClientRect().width),
            labels: [...document.querySelectorAll('.sidebar .tabs .tab')].map((b) => [...b.childNodes].filter((n) => !n.classList?.contains("badge") && !n.classList?.contains("icon") && n.nodeName !== "svg").map((n) => n.textContent).join("").trim()).filter(Boolean),
            titles: [...document.querySelectorAll('.sidebar .tabs .tab')].map((b) => b.title),
            buttons: [...document.querySelectorAll('.sidebar .tabs > button')].map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; }),
            nav: (() => { const r = document.querySelector('.sidebar .tabs').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; })(),
            last: document.querySelector('.sidebar .tabs > button:last-child')?.dataset.act,
          }))()`);
          equal(m.width, 184, `panel stays at its minimum width in ${lang}`);
          equal(m.labels, [], `tabs show icons only in ${lang}`);
          assert(m.titles.every(Boolean) && m.titles.length === 3, `every tab names itself in a tooltip in ${lang}`);
          equal(m.last, "clearHistory", "the trash sits right of Recent calls");
          equal(m.buttons.length, 4, "three tabs and the trash");
          for (let i = 1; i < m.buttons.length; i++) assert(m.buttons[i][0] - m.buttons[i - 1][1] <= 1, `buttons close together (gap ${m.buttons[i][0] - m.buttons[i - 1][1]} px)`);
          assert(m.buttons[0][0] >= m.nav[0] && m.buttons[3][1] <= m.nav[1], "all four fit in the panel");
          await shot(A(), `web-tabs-${lang}.png`);
        }
        await op(A(), "settings.save", { settings: { language: "ko" } });
      },
    ],
    [
      "contacts: favourite, edit, search, context menu, delete after confirming, undo and redo",
      async () => {
        for (const p of [A(), B()]) {
          await op(p, "settings.save", { settings: { language: "en" } });
          await p.waitFor("document.documentElement.lang === 'en'");
        }
        await B().click(".sidebar .tab[data-tab=contacts]");
        await B().waitFor("document.querySelectorAll('.sidebar .row').length === 1");
        const items = await rightClick(B(), ".sidebar .row");
        for (const label of ["Voice call", "Video call", "Message", "Edit", "Add to favorites", "Clear conversation", "Delete"]) assert(items.includes(label), `menu has ${label}: ${items}`);
        equal(await B().eval("document.querySelectorAll('.menu .menu-item svg').length"), items.length, "every menu item has an icon");
        await pick(B(), "Add to favorites");
        await B().waitFor("window.__myfacetalk.S.contacts[0]?.favorite === true && !!document.querySelector('.sidebar .row .row-fav.on')", { message: "favourite star" });
        // Favourites come first under their own heading, the others under "Contacts".
        const other = await op(B(), "contact.save", { contact: { name: "Aaron Other", host: "192.168.77.9", port: 47554 } });
        await B().waitFor("document.querySelectorAll('.sidebar .row').length === 2");
        equal(
          await B().eval("[...document.querySelectorAll('.sidebar .list > *')].map((e) => e.classList.contains('list-group') ? '# ' + e.querySelector('span').textContent : e.querySelector('.row-text b')?.textContent.trim())"),
          ["# Favorites", "Alice Kim", "# Contacts", "Aaron Other"],
          "favourites listed first, then the rest",
        );
        // The star on a row: a click makes it a favourite (it moves up), another click undoes that; the row is not opened.
        const opened = await B().eval("window.__myfacetalk.S.selected");
        equal(await B().eval("document.querySelectorAll('.sidebar .row .row-fav:not(.on)').length"), 1, "a grey star on the other contact");
        await B().eval("[...document.querySelectorAll('.sidebar .row')].find((r) => r.textContent.includes('Aaron')).querySelector('.row-fav').click()");
        await B().waitFor(`window.__myfacetalk.S.contacts.find((c) => c.id === "${other.id}")?.favorite === true && document.querySelectorAll('.sidebar .row-fav.on').length === 2 && document.querySelectorAll('.sidebar .list-group').length === 1`, { message: "star click adds the favourite" });
        equal(await B().eval("window.__myfacetalk.S.selected"), opened, "the star does not open the row");
        await B().eval("[...document.querySelectorAll('.sidebar .row')].find((r) => r.textContent.includes('Aaron')).querySelector('.row-fav').click()");
        await B().waitFor(`window.__myfacetalk.S.contacts.find((c) => c.id === "${other.id}")?.favorite === false && document.querySelectorAll('.sidebar .list-group').length === 2`, { message: "star click removes the favourite" });
        await op(B(), "contact.delete", { id: other.id });
        await B().waitFor("document.querySelectorAll('.sidebar .row').length === 1 && document.querySelectorAll('.sidebar .list-group').length === 1", { message: "one favourite left, still under its heading" });
        await rightClick(B(), ".sidebar .row");
        await pick(B(), "Edit");
        await B().waitFor("document.querySelector('.modal input[name=name]')");
        await B().eval("(() => { const n = document.querySelector('.modal input[name=name]'); n.value = 'Alice K.'; n.dispatchEvent(new Event('input')); })()");
        await B().click(".modal .btn.primary");
        await B().waitFor("window.__myfacetalk.S.contacts[0]?.name === 'Alice K.'", { message: "edited name" });
        const search = async (text) => B().eval(`(() => { const i = document.querySelector('.sidebar .search input'); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input')); return document.querySelectorAll('.sidebar .row').length; })()`);
        equal(await search("nobody"), 0, "rows for 'nobody'");
        assert(await B().eval("!!document.querySelector('.sidebar .empty')"), "empty search shows 'Nothing found'");
        equal(await search("R&D"), 1, "rows for the department");
        equal(await search("127.0.0"), 1, "rows for the address");
        await search("");
        await rightClick(B(), ".sidebar .row");
        await pick(B(), "Delete");
        await B().waitFor("document.querySelector('.modal .btn.danger')", { message: "delete asks first" });
        await B().click(".modal .btn.danger");
        await B().waitFor("window.__myfacetalk.S.contacts.length === 0", { message: "contact deleted" });
        await B().click(".toolbar [data-act=undo]");
        await B().waitFor("window.__myfacetalk.S.contacts.length === 1 && window.__myfacetalk.S.contacts[0].name === 'Alice K.'", { message: "undo brings it back" });
        await B().click(".toolbar [data-act=redo]");
        await B().waitFor("window.__myfacetalk.S.contacts.length === 0", { message: "redo deletes again" });
        await B().eval("document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))");
        await B().waitFor("window.__myfacetalk.S.contacts.length === 1", { message: "Ctrl+Z undoes" });
      },
    ],
    [
      "a picture file becomes my profile photo, which the other side receives",
      async () => {
        await A().click(".toolbar [data-act=profile]");
        await A().waitFor("document.querySelector('.modal input[type=file]')");
        await setFile(A(), ".modal input[type=file]", path.join(root, "assets", "app.png"));
        await A().waitFor("!!document.querySelector('.modal .photo-preview img')", { message: "photo preview" });
        await A().click(".modal .btn.primary");
        await A().waitFor("window.__myfacetalk.S.profile.photo?.startsWith('data:image/jpeg') && !!document.querySelector('.me .avatar img')", { message: "photo saved and shown" });
        const card = await op(B(), "describe", { host: "127.0.0.1", port: cores[0].peer });
        assert(card.photo.startsWith("data:image/jpeg"), "the other side gets the photo");
      },
    ],
    [
      "people: the reachable mark and the details panel",
      async () => {
        await B().click(".sidebar .row");
        await B().waitFor("document.querySelector('.conv-title span')?.textContent.includes('Reachable')", { message: "reachable shown", timeout: 25000 });
        assert(await B().eval("!!document.querySelector('.sidebar .presence.on')"), "green dot in the list");
        await B().click(".conv-actions [data-act=info]");
        await B().waitFor("document.querySelector('.info-panel')?.textContent.includes('010-1111-2222')", { message: "details shown" });
        assert(await B().eval("document.querySelector('.info-panel').textContent.includes('3rd floor')"), "memo in the details");
        // In the main area in place of the conversation, not a panel beside it.
        assert(await B().eval("document.querySelector('.conv-body > .info-panel.info-main') && !document.querySelector('.conv-body .messages') && !document.querySelector('aside.info-panel')"), "details fill the main area");
        const lay = await B().eval("(() => {\n  const box = (s) => document.querySelector(s).getBoundingClientRect();\n  const pic = box(\".info-card > .avatar\"), body = box(\".info-body\");\n  const lefts = (s) => [...new Set([...document.querySelectorAll(s)].map((e) => Math.round(e.getBoundingClientRect().left)))];\n  return { right: body.left >= pic.right, top: Math.abs(body.top - pic.top) < pic.height, dt: lefts(\".info-main dt\"), dd: lefts(\".info-main dd\") };\n})()");
        assert(lay.right && lay.top, `photo on the left, details to its right: ${JSON.stringify(lay)}`);
        assert(lay.dt.length === 1 && lay.dd.length === 1, `labels and values each line up: ${JSON.stringify(lay)}`);
        await shot(B(), "web-details.png");
        const fill = await B().eval("(() => { const a = document.querySelector('.conv-body').getBoundingClientRect(), b = document.querySelector('.info-main').getBoundingClientRect(); return Math.round(a.width - b.width); })()");
        assert(fill <= 1, `details take the whole width (${fill} px left)`);
        await B().click(".conv-actions [data-act=info]");
        await B().waitFor("document.querySelector('.conv-body .messages') && !document.querySelector('.info-panel')", { message: "Details again goes back to the messages" });
        // Right-click menus on the empty parts of both panels fit the place and the selected person; every item has an icon.
        const menuOf = async (selector, want) => {
          const items = await rightClick(B(), selector);
          for (const label of want) assert(items.includes(label), `${selector} menu has "${label}": ${items}`);
          equal(await B().eval("[...document.querySelectorAll('.menu .menu-item')].filter((i) => !i.querySelector('svg')).length"), 0, `every item of the ${selector} menu has an icon`);
          return items;
        };
        await menuOf(".main .messages", ["Details", "Copy address", "Voice call", "Video call", "Edit", "Clear conversation", "Delete"]);
        await pick(B(), "Details");
        await B().waitFor("!!document.querySelector('.info-main')", { message: "menu opens the details" });
        await menuOf(".main .info-main", ["Show messages", "Copy address", "Voice call"]);
        await pick(B(), "Show messages");
        await B().waitFor("!!document.querySelector('.conv-body .messages')", { message: "menu goes back to the messages" });
        await menuOf(".sidebar .tabs", ["New call", "Add contact", "Voice call", "Message"]);
        await B().eval("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
        await B().click(".sidebar .tab[data-tab=recent]");
        await menuOf(".sidebar .list", ["New call", "Clear call history"]);
        await B().eval("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
        await menuOf(".sidebar .me", ["My profile", "Copy my address", "Turn on Do not disturb", "Settings"]);
        await B().eval("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
        await B().click(".sidebar .tab[data-tab=contacts]");
      },
    ],
    [
      "New call dialog calls an address; chat beside the video, screen sharing, calling back",
      async () => {
        await A().click(".toolbar [data-act=newCall]");
        await A().waitFor("document.querySelector('.modal input[name=host]')");
        await A().eval(`(() => {
          document.querySelector('.modal input[name=host]').value = '127.0.0.1';
          const port = document.querySelector('.modal .step-box input');
          port.value = '${cores[1].peer}';
          port.dispatchEvent(new Event('change'));
        })()`);
        await A().click(".modal .btn.call");
        await B().waitFor("document.querySelector('.incoming-card [data-act=voice]')", { message: "B rings" });
        await B().click(".incoming-card [data-act=voice]");
        for (const p of [A(), B()]) await p.waitFor("window.__myfacetalk.S.call?.state === 'active'", { timeout: 20000, message: "call active" });
        // In a call the right-click menu holds the call's own buttons, with their icons; Hang up comes last.
        const callItems = await rightClick(A(), ".callview .stage, .callview");
        for (const label of ["Mute", "Chat", "Hang up"]) assert(callItems.some((i) => i.startsWith(label)), `call menu has "${label}": ${callItems}`);
        equal(callItems.at(-1), "Hang up", "Hang up is last");
        equal(await A().eval("[...document.querySelectorAll('.menu .menu-item')].filter((i) => !i.querySelector('svg')).length"), 0, "every call menu item has an icon");
        await pick(A(), "Chat");
        await A().waitFor("!document.querySelector('.callview .call-chat').classList.contains('hidden') && document.querySelector('.callview .call-chat textarea')", { message: "the menu's Chat opens the chat" });
        await A().eval("document.querySelector('.callview .call-chat textarea').value = 'during the call'");
        await A().click(".callview .call-chat .send");
        await B().waitFor("Object.values(window.__myfacetalk.S.threads).some((t) => t.last?.text === 'during the call')", { message: "chat reaches B during the call" });
        await A().click(".callview [data-act=screen]");
        await A().waitFor("window.__myfacetalk.media.sharing === true", { message: "screen shared" });
        await B().waitFor("window.__myfacetalk.media.peerCam === true", { message: "B sees a picture" });
        await shot(A(), "web-screen-share.png");
        await A().click(".callview [data-act=screen]");
        await A().waitFor("window.__myfacetalk.media.sharing === false", { message: "sharing stopped" });
        await A().click(".callview [data-act=hangup]");
        await A().waitFor("!window.__myfacetalk.S.call", { timeout: 6000, message: "call over" });
        await A().waitFor("document.querySelector('.main .call-chip:last-of-type .chip-btn')", { message: "call record with call back" });
        await A().eval("[...document.querySelectorAll('.main .call-chip .chip-btn')].pop().click()");
        await B().waitFor("document.querySelector('.incoming-card [data-act=decline]')", { message: "call back rings B" });
        await B().click(".incoming-card [data-act=decline]");
        await A().waitFor("window.__myfacetalk.S.history[0]?.result === 'rejected'", { message: "call back declined" });
      },
    ],
    [
      "messages: an undelivered message is marked; a conversation can be cleared",
      async () => {
        const nobody = await freePort(47990);
        const key = `127.0.0.1:${nobody}`;
        // New call › Message opens a conversation with any address; type and send.
        await A().click(".toolbar [data-act=newCall]");
        await A().waitFor("document.querySelector('.modal input[name=host]')");
        await A().eval(`(() => {
          document.querySelector('.modal input[name=host]').value = '127.0.0.1';
          const port = document.querySelector('.modal .step-box input');
          port.value = '${nobody}';
          port.dispatchEvent(new Event('change'));
        })()`);
        await A().click(".modal .btn.message");
        await A().waitFor(`window.__myfacetalk.S.selected === ${JSON.stringify(key)} && !!document.querySelector('.main .composer textarea')`, { message: "conversation opened from New call" });
        await A().eval("document.querySelector('.main .composer textarea').value = 'is anyone there?'");
        await A().click(".main .composer .send");
        await A().click(".sidebar .tab[data-tab=chats]");
        await A().waitFor(`document.querySelector('.sidebar .row[data-key="${key}"]')`);
        await A().waitFor("document.querySelector('.main .msg.mine .failed')?.textContent.includes('Not delivered')", { message: "not delivered mark" });
        await rightClick(A(), `.sidebar .row[data-key="${key}"]`);
        await pick(A(), "Clear conversation");
        await A().click(".modal .btn.danger");
        await A().waitFor(`!window.__myfacetalk.S.threads[${JSON.stringify(key)}] && !document.querySelector('.sidebar .row[data-key="${key}"]')`, { message: "conversation cleared" });
      },
    ],
    [
      "recent calls: listed, one entry deleted, all cleared",
      async () => {
        await A().click(".sidebar .tab[data-tab=recent]");
        const before = await A().eval("window.__myfacetalk.S.history.length");
        assert(before >= 3, `history has ${before} calls`);
        await A().waitFor(`document.querySelectorAll('.sidebar .row').length === ${before}`, { message: "every call listed" });
        await rightClick(A(), ".sidebar .row");
        await pick(A(), "Delete entry");
        // A recorded call asks first (its recording goes too).
        await sleep(200);
        await A().eval("document.querySelector('.modal .btn.danger')?.click()");
        await A().waitFor(`window.__myfacetalk.S.history.length === ${before - 1}`, { message: "entry deleted" });
        // Each row's own delete button (which does not open the row); no count or clear-all bar above the list.
        equal(await A().eval("window.__myfacetalk.S.historyMax"), 100, "calls kept");
        assert(!(await A().eval("!!document.querySelector('.sidebar .list-head, .sidebar .list-count, .sidebar .list-action')")), "no count or clear button above the list");
        const selected = await A().eval("window.__myfacetalk.S.selected");
        const id = await A().eval("document.querySelector('.sidebar .row').dataset.history");
        await A().click(".sidebar .row .row-del");
        await sleep(200);
        await A().eval("document.querySelector('.modal .btn.danger')?.click()");
        await A().waitFor(`window.__myfacetalk.S.history.length === ${before - 2} && !window.__myfacetalk.S.history.some((e) => e.id === "${id}")`, { message: "deleted with the row's button" });
        equal(await A().eval("window.__myfacetalk.S.selected"), selected, "the delete button does not open the row");
        // The trash works only while Recent calls is the open tab.
        await A().click(".sidebar .tab[data-tab=contacts]");
        assert(await A().eval("document.querySelector('.sidebar .tabs [data-act=clearHistory]').disabled"), "trash is off on Contacts");
        await A().click(".sidebar .tab[data-tab=chats]");
        assert(await A().eval("document.querySelector('.sidebar .tabs [data-act=clearHistory]').disabled"), "trash is off on Conversations");
        await A().click(".sidebar .tab[data-tab=recent]");
        assert(!(await A().eval("document.querySelector('.sidebar .tabs [data-act=clearHistory]').disabled")), "trash is on on Recent calls");
        await A().click(".sidebar .tabs [data-act=clearHistory]");
        await A().click(".modal .btn.danger");
        await A().waitFor("window.__myfacetalk.S.history.length === 0 && !!document.querySelector('.sidebar .empty')", { message: "history cleared" });
        assert(await A().eval("document.querySelector('.sidebar .tabs [data-act=clearHistory]').disabled"), "trash is off with nothing to clear");
      },
    ],
    [
      "Do not disturb from the toolbar shows a slashed bell and answers calls busy",
      async () => {
        await B().click(".toolbar [data-act=dnd]");
        await B().waitFor("window.__myfacetalk.S.settings.dnd === true");
        assert(await B().eval("document.querySelector('.toolbar [data-act=dnd]').innerHTML.includes('#e5484d')"), "red slash on the bell");
        await op(A(), "call.start", { host: "127.0.0.1", port: cores[1].peer, video: false });
        await A().waitFor("window.__myfacetalk.S.history[0]?.result === 'busy'", { message: "caller hears busy" });
        await B().click(".toolbar [data-act=dnd]");
        await B().waitFor("window.__myfacetalk.S.settings.dnd === false");
      },
    ],
    [
      "settings: ring time, internal-only switch, call port change and a busy port",
      async () => {
        await A().click(".toolbar [data-act=settings]");
        await A().waitFor("document.querySelector('.settings-dialog')");
        const ring = await A().eval("window.__myfacetalk.S.settings.ringSeconds");
        await A().eval("document.querySelectorAll('.settings-page .stepper')[1].querySelector('.plus').click()");
        await A().waitFor(`window.__myfacetalk.S.settings.ringSeconds === ${ring + 5}`, { message: "ring time saved" });
        await A().click(".settings-dialog .stab[data-tab=network]");
        await A().waitFor("document.querySelector('.settings-page .switch-row input')");
        await A().click(".settings-page .switch-row input");
        await A().waitFor("window.__myfacetalk.S.settings.lanOnly === false", { message: "internal-only off" });
        await A().click(".settings-page .switch-row input");
        await A().waitFor("window.__myfacetalk.S.settings.lanOnly === true", { message: "internal-only on" });
        const setPort = (port) => A().eval(`(() => { const i = document.querySelector('.settings-page .stepper input'); i.value = '${port}'; i.dispatchEvent(new Event('change')); })()`);
        const fresh = await freePort(48100);
        await setPort(fresh);
        await A().waitFor(`window.__myfacetalk.S.listen.port === ${fresh} && window.__myfacetalk.S.listen.ok`, { message: "new port open" });
        const reach = await op(B(), "presence", { targets: [{ host: "127.0.0.1", port: fresh }] });
        equal(reach[`127.0.0.1:${fresh}`], true, "reachable on the new port");
        assert(await A().eval(`document.querySelector('.statusbar').textContent.includes('${fresh}')`), "status bar shows the new port");
        await A().click(".settings-dialog .stab[data-tab=network]");
        await setPort(cores[1].peer);
        await A().waitFor("window.__myfacetalk.S.listen.ok === false && !!document.querySelector('.statusbar .st.error')", { message: "busy port reported" });
        await A().click(".settings-dialog .stab[data-tab=network]");
        await setPort(cores[0].peer);
        await A().waitFor(`window.__myfacetalk.S.listen.port === ${cores[0].peer} && window.__myfacetalk.S.listen.ok`, { message: "port restored" });
        // Reset (bottom left): asks, then every setting is back to its default; the call port stays.
        const before = await A().eval("({ ...window.__myfacetalk.S.settings })");
        assert(before.ringSeconds !== 45, "ring time differs from the default before the reset");
        const resetBtn = await A().eval("(() => { const f = document.querySelector('.settings-dialog .modal-foot'), r = f.querySelector('.reset-btn'), c = f.querySelector('.close-btn'); return r && c && r.getBoundingClientRect().left < c.getBoundingClientRect().left && !!r.querySelector('svg'); })()");
        assert(resetBtn, "Reset with its icon, left of Close");
        await A().click(".settings-dialog .modal-foot .reset-btn");
        await A().waitFor("document.querySelectorAll('.modal').length === 2 && !!document.querySelector('.modal .btn.danger')", { message: "Reset asks first" });
        await A().eval("[...document.querySelectorAll('.modal')].at(-1).querySelector('.modal-foot .btn:not(.danger)').click()");
        await sleep(300);
        equal(await A().eval("window.__myfacetalk.S.settings.ringSeconds"), before.ringSeconds, "No keeps the settings");
        await A().click(".settings-dialog .modal-foot .reset-btn");
        await A().waitFor("!!document.querySelector('.modal .btn.danger')");
        await A().click(".modal .btn.danger");
        await A().waitFor("window.__myfacetalk.S.settings.ringSeconds === 45 && window.__myfacetalk.S.settings.language === '' && window.__myfacetalk.S.settings.autoRecord === false", { message: "defaults back" });
        equal(await A().eval("window.__myfacetalk.S.settings.peerPort"), cores[0].peer, "the call port stays");
        assert(await A().eval("window.__myfacetalk.S.listen.ok"), "still listening");
        await A().waitFor("!!document.querySelector('.settings-dialog .settings-page')", { message: "settings shown again after the reset" });
        await A().eval("document.querySelector('.settings-dialog .modal-head .close').click()");
        // The later steps go on in English with automatic recording as they had it.
        await op(A(), "settings.save", { settings: { language: before.language, autoRecord: before.autoRecord, ringSeconds: before.ringSeconds } });
        await A().waitFor(`document.documentElement.lang === "${before.language || "ko"}"`);
      },
    ],
    [
      "settings: camera, microphone and speaker lists and a device test",
      async () => {
        await A().click(".toolbar [data-act=settings]");
        await A().click(".settings-dialog .stab[data-tab=devices]");
        await A().waitFor("document.querySelectorAll('.settings-page .select').length === 4", { message: "three device lists and the resolution" });
        // The four drop-downs line up under each other at one width.
        const boxes = await A().eval("[...document.querySelectorAll('.settings-page .select-btn')].map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width)]; })");
        assert(boxes.every(([l, w]) => l === boxes[0][0] && w === boxes[0][1]) && boxes[0][1] > 150, `drop-downs aligned at one width: ${JSON.stringify(boxes)}`);
        // Cameras and microphones are listed by name (not only "Default"), and one can be chosen.
        const items = (key) => `[...document.querySelectorAll('.set-row[data-device=${key}] .select-item')]`;
        for (const key of ["camera", "microphone"]) {
          const count = await A().eval(`${items(key)}.length`);
          assert(count >= 2, `${key} list has the devices, not only Default: ${count}`);
          await A().eval(`${items(key)}[1].click()`);
          await A().waitFor(`!!window.__myfacetalk.S.settings.${key}`, { message: `${key} chosen` });
        }
        await A().click(".settings-page .device-test .btn");
        await A().waitFor("document.querySelector('.device-test video').videoWidth > 0", { message: "camera preview", timeout: 15000 });
        await shot(A(), "web-device-test.png");
        await A().click(".settings-page .device-test .btn");
        await A().waitFor("!document.querySelector('.device-test video').srcObject", { message: "test stopped" });
        await A().eval("document.querySelector('.settings-dialog .modal-head .close').click()");
        await op(A(), "settings.save", { settings: { camera: "", microphone: "" } });
      },
    ],
    [
      "settings: camera resolution and microphone sensitivity, in the test and in a call",
      async () => {
        await A().send("Page.bringToFront"); // the level meter animates only in the visible tab
        await A().click(".toolbar [data-act=settings]");
        await A().click(".settings-dialog .stab[data-tab=devices]");
        await A().waitFor("document.querySelectorAll('.settings-page .select').length === 4", { message: "resolution list" });
        const options = await A().eval(`(() => {
          const sel = document.querySelectorAll('.settings-page .select')[3];
          sel.querySelector('.select-btn').click();
          return [...sel.querySelectorAll('.select-item')].map((i) => i.textContent.trim());
        })()`);
        equal(options, ["360p (640×360)", "480p (640×480)", "720p (1280×720)", "1080p (1920×1080)"], "resolutions");
        await A().eval("document.querySelectorAll('.settings-page .select')[3].querySelectorAll('.select-item')[0].click()");
        await A().waitFor("window.__myfacetalk.S.settings.cameraResolution === '360p'", { message: "resolution saved" });
        await A().click(".settings-page .device-test .btn");
        await A().waitFor("(() => { const v = document.querySelector('.device-test video'); return v.videoWidth === 640 && v.videoHeight === 360; })()", { message: "test shows 640 × 360", timeout: 15000 });
        await A().waitFor("document.querySelector('.device-test .test-size').textContent === '640 × 360'", { message: "size shown" });
        // Sensitivity 0–100: 0 silences the meter, 100 (twice the microphone) moves it.
        const steppers = "[...document.querySelectorAll('.settings-page .stepper')]";
        // The slide bar sits between − and the value, and moves with it.
        assert(await A().eval("!!document.querySelector('.mic-gain .stepper .step.minus + .step-slider + .step-box')"), "slide bar between − and the value");
        await A().eval(`(() => { const r = ${steppers}.at(-1).querySelector('.step-slider'); r.value = '25'; r.dispatchEvent(new Event('input')); r.dispatchEvent(new Event('change')); })()`);
        await A().waitFor("window.__myfacetalk.S.settings.micLevel === 25", { message: "slide bar saves the sensitivity" });
        equal(await A().eval(`${steppers}.at(-1).querySelector('.step-box input').value`), "25", "value box follows the slide bar");
        await A().eval(`(() => { const i = ${steppers}.at(-1).querySelector('.step-box input'); i.value = '0'; i.dispatchEvent(new Event('change')); })()`);
        await A().waitFor("window.__myfacetalk.S.settings.micLevel === 0", { message: "sensitivity saved" });
        equal(await A().eval(`${steppers}.at(-1).querySelector('.step-slider').value`), "0", "slide bar follows the value box");
        await sleep(600);
        const silent = await A().eval("(async () => { let m = 0; for (let k = 0; k < 15; k++) { m = Math.max(m, parseFloat(document.querySelector('.meter i').style.width) || 0); await new Promise((r) => setTimeout(r, 60)); } return m; })()");
        await A().eval(`(() => { const i = ${steppers}.at(-1).querySelector('.step-box input'); i.value = '100'; i.dispatchEvent(new Event('change')); })()`);
        await A().waitFor("window.__myfacetalk.S.settings.micLevel === 100");
        equal(await A().eval(`${steppers}.at(-1).querySelector('.step-slider').max`), "100", "the scale ends at 100");
        // The fake microphone beeps about once a second: watch up to 10 s, stop at the first loud frame.
        const loud = await A().eval("(async () => { let m = 0; for (let k = 0; k < 165 && m <= 5; k++) { m = Math.max(m, parseFloat(document.querySelector('.meter i').style.width) || 0); await new Promise((r) => setTimeout(r, 60)); } return m; })()");
        assert(silent < 2 && loud > 5, `meter follows the sensitivity: ${silent}% at 0, ${loud}% at 100`);
        await shot(A(), "web-device-settings.png");
        await A().click(".settings-page .device-test .btn");
        await A().eval("document.querySelector('.settings-dialog .modal-head .close').click()");
        await op(A(), "settings.save", { settings: { micLevel: 50 } });
        // A call uses the chosen resolution.
        await op(A(), "call.start", { host: "127.0.0.1", port: cores[1].peer, video: true });
        await B().waitFor("document.querySelector('.incoming-card [data-act=video]')");
        await B().click(".incoming-card [data-act=video]");
        await B().waitFor("document.querySelector('.callview video.remote').videoWidth === 640", { message: "B receives 640 wide", timeout: 20000 });
        equal(await S(A(), "media.local.getVideoTracks()[0].getSettings().width"), 640, "A's camera at 640");
        await A().click(".callview [data-act=hangup]");
        await A().waitFor("!window.__myfacetalk.S.call", { timeout: 6000 });
        await op(A(), "settings.save", { settings: { cameraResolution: "720p" } });
      },
    ],
    [
      "the side panel can be dragged wider and keeps that width while the app runs",
      async () => {
        await A().send("Page.bringToFront");
        const r = await A().eval("(() => { const b = document.querySelector('.splitter').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + 200 }; })()");
        const start = await A().eval("Math.round(document.querySelector('.sidebar').getBoundingClientRect().width)");
        await A().send("Input.dispatchMouseEvent", { type: "mouseMoved", x: r.x, y: r.y, button: "none" });
        await A().send("Input.dispatchMouseEvent", { type: "mousePressed", x: r.x, y: r.y, button: "left", buttons: 1, clickCount: 1 });
        for (let i = 1; i <= 8; i += 1) await A().send("Input.dispatchMouseEvent", { type: "mouseMoved", x: r.x + i * 10, y: r.y, button: "left", buttons: 1 });
        await A().send("Input.dispatchMouseEvent", { type: "mouseReleased", x: r.x + 80, y: r.y, button: "left", buttons: 0, clickCount: 1 });
        await A().waitFor(`Math.abs(document.querySelector('.sidebar').getBoundingClientRect().width - ${start + 80}) <= 4`, { message: "wider panel" });
        await op(A(), "settings.save", { settings: { theme: "light" } });
        await sleep(300);
        assert(Math.abs((await A().eval("document.querySelector('.sidebar').getBoundingClientRect().width")) - (start + 80)) <= 4, "the width is kept while the app runs");
        // At most 1.5 times the minimum.
        const r2 = await A().eval("(() => { const b = document.querySelector('.splitter').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + 200 }; })()");
        await A().send("Input.dispatchMouseEvent", { type: "mousePressed", x: r2.x, y: r2.y, button: "left", buttons: 1, clickCount: 1 });
        for (let i = 1; i <= 10; i += 1) await A().send("Input.dispatchMouseEvent", { type: "mouseMoved", x: r2.x + i * 30, y: r2.y, button: "left", buttons: 1 });
        await A().send("Input.dispatchMouseEvent", { type: "mouseReleased", x: r2.x + 300, y: r2.y, button: "left", buttons: 0, clickCount: 1 });
        await A().waitFor("Math.round(document.querySelector('.sidebar').getBoundingClientRect().width) === 276", { message: "stops at 1.5 × 184 = 276" });
      },
    ],
    [
      "web version: the server serves the page, the tab hint and the notification button show",
      async () => {
        const page = await (await fetch(cores[0].url)).text();
        assert(page.includes("<title>MyFaceTalk</title>"), "page served");
        assert((await fetch(`${cores[0].url}../secret`)).status === 404, "nothing outside the page folder");
        assert(await A().eval("document.querySelector('.statusbar').textContent.includes('Keep this tab open')"), "keep-open hint");
        assert(await A().eval("Notification.permission !== 'default' || !!document.querySelector('.statusbar [data-act=notify]')"), "notification button");
        assert(await A().eval("!document.querySelector('.win-buttons')"), "no window buttons in a browser");
      },
    ],
    [
      "no script errors on either page",
      async () => {
        const errors = [...A().errors.map((e) => `A: ${e}`), ...B().errors.map((e) => `B: ${e}`)];
        assert(!errors.length, errors.join(" | "));
      },
    ],
  ];
  try {
    return { results: await runTests("web", tests.map(([n, f]) => [n, f, WEB_FEATURES[n] ?? []]), { stopOnFail: true }) };
  } finally {
    await cleanup();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = await webTests();
  if (out.skipped) {
    console.log(`skipped: ${out.skipped}`);
    process.exit(0);
  }
  standalone(out.results);
}
