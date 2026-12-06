// npm run record:tutorial — the tutorial video (MyCAD-Tutorial.mp4 in the
// project folder): the app plays every lesson of the in-app tutorial in
// Watch mode and the video is made from the app's own pictures.
//
// Nothing is taken from the screen: every window of the app (the main window,
// the dialogs, menus and the tutorial panel, each an OS window of its own)
// sends its own frames over DevTools (Page.startScreencast), and a headless
// browser page lays them out where the windows are, the dialogs over the main
// window. Another program's window in front of the app can never get into the
// video, and the desktop can be used while it records.
//   node scripts/record-tutorial.mjs [--lang ko|en] [--speed 1.25] [--lessons 1-33] [--out file.mp4] [--fps 25]
// Needs ffmpeg (on PATH or FFMPEG=…\ffmpeg.exe) and Edge or Chrome.
// MYCAD_DEV_PORT: when 1450 is taken, a debug build made for another port (TAURI_CONFIG devUrl).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listTargets, Page, waitTarget } from '../test/e2e/cdp.mjs';
import { App, freePort } from '../test/e2e/harness.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argument = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const language = argument('lang', 'ko');
const speed = Number(argument('speed', '1.25'));
const fps = Number(argument('fps', '25'));
const { LESSONS } = await import('../src/tutorial/lessons.js');
const [first, last] = argument('lessons', `1-${LESSONS.length}`).split('-').map(Number);
const out = path.resolve(argument('out', path.join(root, language === 'ko' ? 'MyCAD-Tutorial.mp4' : `MyCAD-Tutorial-${language}.mp4`)));
const ffmpeg = process.env.FFMPEG || 'ffmpeg';
if (spawnSync(ffmpeg, ['-version'], { stdio: 'ignore' }).status !== 0) {
  console.error('ffmpeg was not found. Install it (e.g. winget install ffmpeg) or set FFMPEG to ffmpeg.exe.');
  process.exit(1);
}
const BROWSERS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
];
const browser = BROWSERS.find((file) => fs.existsSync(file));
if (!browser) { console.error('Edge or Chrome is needed (it lays out the frames).'); process.exit(1); }

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const k = 'window.__mycad';
// Windows that another one covers keep painting (their frames are what is recorded).
process.env.MYCAD_EXTRA_BROWSER_ARGS = '--disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling';
const app = await new App({ devPort: Number(process.env.MYCAD_DEV_PORT) || undefined }).start();
const m = app.main;

/**
 * Where a window of the app is (physical pixels) and whether it is shown, asked of its own page
 * in plain JavaScript (no app commands: those run on the app's main thread).
 */
const placeOf = (page) => page.eval(`(() => {
  const r = devicePixelRatio;
  return { visible: document.visibilityState === 'visible' && innerWidth > 20 && innerHeight > 20, title: document.title,
    x: Math.round(screenX * r), y: Math.round(screenY * r), width: Math.round(innerWidth * r), height: Math.round(innerHeight * r) };
})()`, 4000).catch(() => null);

/** Stacking order: the main window, documents, dialogs, the tutorial panel, menus on top. */
const layerOf = (title) => (title.startsWith('popup-menu') ? 4 : title.startsWith('popup-tutorial') ? 3 : title.startsWith('popup-') ? 2 : title.startsWith('doc-') ? 1 : 0);

const sources = new Map(); // target id → { page, title, layer, since, frame, place, version }
let mainId = null;
let changed = true;
async function attach(target) {
  // One DevTools connection per window: the main window's is the one that plays the tutorial.
  const page = target.id === mainId ? m : await new Page(target).open().catch(() => null);
  if (!page) return;
  const source = { page, title: String(target.title), layer: layerOf(String(target.title)), since: Date.now(), frame: null, place: null, version: 0 };
  sources.set(target.id, source);
  page.on('Page.screencastFrame', (params) => {
    page.send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {});
    source.frame = params.data;
    source.version += 1;
    changed = true;
  });
  // A window can close while it is being attached (a menu that was only passing).
  try {
    source.place = await placeOf(page);
    const width = source.place?.width ?? 1440;
    const height = source.place?.height ?? 900;
    await page.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: width, maxHeight: height, everyNthFrame: 1 });
  } catch {
    sources.delete(target.id);
    if (page !== m) page.close();
  }
}
/**
 * Which popups are open, as the main window knows them: a closed popup window is often only
 * hidden (kept for next time) and its page still reports itself visible.
 */
let openPopups = null;
async function watchWindows() {
  const targets = (await listTargets(app.port).catch(() => [])).filter((t) => t.type === 'page');
  const kinds = targets.map((t) => String(t.title)).filter((title) => title.startsWith('popup-')).map((title) => title.slice(6));
  const before = JSON.stringify(openPopups);
  openPopups = await m.eval(`(() => { const k = ${k}; return Object.fromEntries(${JSON.stringify(kinds)}.map((kind) => [kind, kind === 'tutorial' ? Boolean(k.state.tutorial?.visible ?? k.popups.isOpen(kind)) : k.popups.isOpen(kind)])); })()`, 3000).catch(() => openPopups);
  if (JSON.stringify(openPopups) !== before) changed = true;
  for (const target of targets) if (!sources.has(target.id)) await attach(target);
  for (const [id, source] of sources) {
    if (!targets.some((t) => t.id === id) || source.page.closed) { sources.delete(id); changed = true; continue; }
    const place = await placeOf(source.page);
    if (place && JSON.stringify(place) !== JSON.stringify(source.place)) {
      source.place = place;
      // A window gets its name (popup-…) once its page has loaded: it decides the stacking order.
      if (place.title) { source.title = place.title; source.layer = layerOf(place.title); }
      changed = true;
    }
  }
}

// The compositor: a headless browser page with one canvas the size of the main window.
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'mycad-rec-'));
const port = await freePort();
const edge = spawn(browser, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
const board = await new Page(await waitTarget(port, (t) => t.type === 'page', 20000)).open();
let recorder = null;
const started = Date.now();
try {
  await m.eval(`(${k}.actions.updateSettings({ theme: 'light', language: '${language}', toolbarRows: 1, collapsedSections: [] }), 1)`);
  await m.eval(`window.__TAURI_INTERNALS__.invoke('plugin:window|set_position', { label: 'main', value: { Physical: { x: 0, y: 0 } } }).then(() => 1)`).catch(() => {});
  await sleep(800);
  mainId = (await listTargets(app.port)).find((t) => t.type === 'page' && !String(t.title).startsWith('popup-') && !String(t.title).startsWith('doc-'))?.id;
  await watchWindows();
  const main = sources.get(mainId);
  if (!main?.place) throw new Error('the main window was not found');
  const even = (v) => Math.floor(v / 2) * 2;
  const width = even(main.place.width);
  const height = even(main.place.height);
  await board.eval(`(() => {
    document.body.style.margin = '0';
    const c = document.createElement('canvas'); c.width = ${width}; c.height = ${height}; document.body.append(c);
    const g = c.getContext('2d'); const cache = new Map();
    window.compose = async (layers) => {
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
      for (const layer of layers) {
        let entry = cache.get(layer.id);
        if (layer.data) { const blob = await (await fetch('data:image/jpeg;base64,' + layer.data)).blob(); entry = { bitmap: await createImageBitmap(blob), version: layer.version }; cache.set(layer.id, entry); }
        if (entry) g.drawImage(entry.bitmap, layer.x, layer.y, layer.width, layer.height);
      }
      for (const id of [...cache.keys()]) if (!layers.some((layer) => layer.id === id)) cache.delete(id);
      return c.toDataURL('image/jpeg', 0.92).slice(23);
    };
    return 1;
  })()`);
  console.log(`recording ${width}×${height} from the app's own windows (${fps} fps)`);
  recorder = spawn(ffmpeg, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-', '-vf', 'scale=1600:-2:flags=lanczos,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '23', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
  recorder.stdin.on('error', () => {});

  // Frames: a new picture when any window changed, the last one again otherwise, so the video keeps time.
  let running = true;
  let lastFrame = null;
  let written = 0;
  const sent = new Map();
  const t0 = Date.now();
  const frames = (async () => {
    while (running) {
      if (changed) {
        changed = false;
        const base = sources.get(mainId)?.place;
        const layers = [...sources.entries()]
          .filter(([, s]) => s.frame && s.place?.visible && base && (!s.title.startsWith('popup-') || openPopups?.[s.title.slice(6)]))
          .sort(([, a], [, b]) => a.layer - b.layer || a.since - b.since)
          .map(([id, s]) => ({ id, x: s.place.x - base.x, y: s.place.y - base.y, width: s.place.width, height: s.place.height, version: s.version, data: sent.get(id) === s.version ? null : s.frame }));
        for (const layer of layers) sent.set(layer.id, layer.version);
        const jpeg = await board.eval(`compose(${JSON.stringify(layers)})`, 10000).catch(() => null);
        if (jpeg) lastFrame = Buffer.from(jpeg, 'base64');
      }
      const due = Math.floor(((Date.now() - t0) / 1000) * fps);
      while (lastFrame && written < due) { recorder.stdin.write(lastFrame); written += 1; }
      await sleep(Math.max(5, 1000 / fps / 2));
    }
  })();
  const windows = (async () => { while (running) { await watchWindows(); await sleep(250); } })();
  // Where the tutorial is, now and then (a long recording shows that it moves on).
  const progress = setInterval(() => {
    m.eval(`(() => { const t = ${k}.state.tutorial; return t ? [t.li + 1, t.si + 1, t.playing ?? null] : null; })()`, 3000)
      .then((at) => console.log(`  ${Math.round((Date.now() - t0) / 1000)} s · lesson ${at?.[0] ?? '?'} step ${at?.[1] ?? '?'} · ${written} frames · windows ${[...sources.values()].filter((s) => s.place?.visible && (!s.title.startsWith('popup-') || openPopups?.[s.title.slice(6)])).map((s) => s.title).join(', ')}`))
      .catch(() => {});
  }, 5000);
  await sleep(1500);

  // Play the lessons asked for, step by step in Watch mode (each step as the Play button runs it).
  const result = await m.eval(`(async () => {
    const t = await ${k}.actions.openTutorial({ lesson: ${first - 1}, mode: 'watch' });
    t.instant = false;
    t.speed = ${speed};
    for (let li = ${first - 1}; li <= ${last - 1}; li++) {
      if (t.li !== li) await t.goLesson(li);
      for (let si = 0; si < t.lesson.steps.length; si++) {
        t.si = si; t.playing = true; t.render();
        const ok = await t.exec();
        if (!ok) return { lesson: li + 1, step: si + 1, error: t.lastError ?? 'stopped' };
        await t.wait(500);
      }
    }
    t.playing = false; t.render();
    return { lesson: t.li + 1, step: t.si + 1, error: null };
  })()`, 3600000);
  await sleep(2500);
  running = false;
  clearInterval(progress);
  await Promise.all([frames, windows]);
  console.log(`played to lesson ${result.lesson} step ${result.step}${result.error ? ` — stopped: ${result.error}` : ''}`);
  if (result.error) process.exitCode = 1;
} finally {
  if (recorder) {
    recorder.stdin.end();
    await new Promise((resolve) => recorder.on('exit', resolve));
  }
  for (const source of sources.values()) if (source.page !== m) source.page.close();
  board.close();
  // The headless browser and its helper processes all end (a plain kill leaves them running).
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
  else edge.kill('SIGKILL');
  await Promise.race([app.kill(), sleep(8000)]);
  app.vite?.kill();
  await sleep(500);
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* still in use */ }
}
if (fs.existsSync(out)) {
  const seconds = Math.round((Date.now() - started) / 1000);
  console.log(`${path.relative(root, out)} — about ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}, ${(fs.statSync(out).size / 1048576).toFixed(1)} MB`);
}
