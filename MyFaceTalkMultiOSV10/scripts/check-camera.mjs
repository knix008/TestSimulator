// npm run check:camera — a real-camera call between two copies of the desktop app (Windows).
//
//   A: this computer's real webcam and microphone      B: a fake camera (or none)
//
// A calls B with video, B answers. The check passes when B shows A's webcam: frames are decoded,
// the picture is not the fake camera's test pattern, and A's sound packets arrive. Pictures of both
// screens go to test/report/camera-*.png. Use it to try real devices (and later embedded devices that
// speak MIP/1.0 + RTP) end to end.
// Needs the E2E exe (`npm test` or the build line in scripts/guide-images.mjs).

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Page, sleep, waitForTargets } from "../test/cdp.mjs";
import { freePort } from "./ports.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const exe = process.env.MYFACETALK_E2E_EXE || path.join(root, "target", "e2e", "debug", "myfacetalk.exe");
const report = path.join(root, "test", "report");
fs.mkdirSync(report, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "myfacetalk-cam-"));
const apps = [];

async function launch(name, fakeDevices) {
  const debug = await freePort(9600 + apps.length * 40);
  const peer = await freePort(47600 + apps.length * 20);
  const flags = [`--remote-debugging-port=${debug}`, "--use-fake-ui-for-media-stream", ...(fakeDevices ? ["--use-fake-device-for-media-stream"] : [])];
  const proc = spawn(exe, [], {
    cwd: tmp,
    stdio: "ignore",
    env: { ...process.env, MYFACETALK_E2E: "1", MYFACETALK_DATA_DIR: path.join(tmp, name), MYFACETALK_PEER_PORT: String(peer), WEBVIEW2_USER_DATA_FOLDER: path.join(tmp, `wv-${name}`), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: flags.join(" ") },
  });
  const [m] = await waitForTargets(debug, (t) => t.url.includes("index.html") || /tauri\.localhost\/?$/.test(t.url), 40000);
  const main = await new Page(m).open();
  await main.waitFor("window.__myfacetalk?.S.ready && window.__myfacetalk.S.online", { timeout: 20000 });
  const [i] = await waitForTargets(debug, (t) => t.url.includes("incoming"), 10000);
  const incoming = await new Page(i).open();
  await incoming.waitFor("window.__myfacetalkIncoming?.client.open");
  const app = { name, proc, main, incoming, peer };
  apps.push(app);
  return app;
}

const stat = (page, kind, field) =>
  page.eval(`window.__myfacetalk.media.pc.getStats().then((s) => { let n = 0; s.forEach((r) => { if (r.type === "inbound-rtp" && r.kind === "${kind}") n = r.${field} ?? 0; }); return n; })`);

let ok = false;
try {
  const a = await launch("camera", false);
  const b = await launch("viewer", true);
  const cams = await a.main.eval("navigator.mediaDevices.enumerateDevices().then((d) => d.filter((x) => x.kind === 'videoinput').length)");
  const mics = await a.main.eval("navigator.mediaDevices.enumerateDevices().then((d) => d.filter((x) => x.kind === 'audioinput').length)");
  console.log(`A (real devices): ${cams} camera(s), ${mics} microphone(s)`);
  if (!cams) throw new Error("this computer has no camera");
  await a.main.eval(`window.__myfacetalk.client.op("profile.save", { profile: { name: "Webcam PC" } })`);
  await a.main.eval(`window.__myfacetalk.client.op("call.start", { host: "127.0.0.1", port: ${b.peer}, video: true })`);
  await b.incoming.waitFor("document.querySelector('.incoming-card [data-act=video]')", { timeout: 15000 });
  await b.incoming.eval("document.querySelector('.incoming-card [data-act=video]').click()");
  for (const x of [a, b]) await x.main.waitFor("window.__myfacetalk.S.call?.state === 'active'", { timeout: 20000, message: `call active on ${x.name}` });
  const local = await a.main.eval("(() => { const t = window.__myfacetalk.media.local?.getVideoTracks()[0]; return t ? t.label : null; })()");
  console.log(`A sends camera: ${local ?? "none"}`);
  await b.main.waitFor("document.querySelector('.callview video.remote').videoWidth > 0", { timeout: 25000, message: "B receives A's video" });
  await sleep(2500); // the webcam's exposure settles
  const frames1 = await stat(b.main, "video", "framesDecoded");
  const audio1 = await stat(b.main, "audio", "packetsReceived");
  await sleep(1500);
  const frames2 = await stat(b.main, "video", "framesDecoded");
  const audio2 = await stat(b.main, "audio", "packetsReceived");
  // The fake camera's test pattern is a flat green; a real camera picture is not.
  const picture = await b.main.eval(`(() => {
    const v = document.querySelector('.callview video.remote');
    const c = document.createElement('canvas'); c.width = 64; c.height = 36;
    const g = c.getContext('2d'); g.drawImage(v, 0, 0, 64, 36);
    const d = g.getImageData(0, 0, 64, 36).data; let r = 0, gr = 0, bl = 0, n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i + 1]; bl += d[i + 2]; }
    return { size: v.videoWidth + "x" + v.videoHeight, r: Math.round(r / n), g: Math.round(gr / n), b: Math.round(bl / n) };
  })()`);
  const fakeGreen = picture.g > 90 && picture.r < 60 && picture.b < 40;
  console.log(`B receives ${picture.size}, ${frames2 - frames1} frames in 1.5 s, average colour rgb(${picture.r},${picture.g},${picture.b})${fakeGreen ? " = fake pattern!" : " (real picture)"}`);
  console.log(`B receives A's sound: ${audio2 - audio1} RTP packets in 1.5 s`);
  await b.main.screenshot(path.join(report, "camera-viewer.png"));
  await a.main.screenshot(path.join(report, "camera-sender.png"));
  ok = frames2 > frames1 && audio2 > audio1 && !fakeGreen;
  await a.main.eval("document.querySelector('.callview [data-act=hangup]').click()");
  await sleep(500);
  console.log(ok ? "\x1b[32mPASS\x1b[0m: the other side sees the webcam" : "\x1b[31mFAIL\x1b[0m");
} catch (error) {
  console.log(`\x1b[31mFAIL\x1b[0m: ${error.message}`);
} finally {
  for (const x of apps) {
    x.main.close();
    x.incoming.close();
    x.proc.kill();
  }
  await sleep(800);
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(ok ? 0 : 1);
}
