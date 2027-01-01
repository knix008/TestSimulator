// Records the tutorial as a video: MyOmniDocs-Tutorial.mp4 in the project folder (never part of the program).
//   node test/tutorial-video.mjs [--preview] [--only word,sheet] [--out folder]
// The page of the app itself is recorded (CDP screencast of a headless browser of its own), not the
// screen: no other window can get into the picture. Each lesson is done with real mouse and keyboard
// events in a browser of its own, all at the same time, and the parts are joined by ffmpeg.
// --preview: no pauses, a picture of every step instead of the video.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const flag = (name) => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
const preview = process.argv.includes('--preview');
const work = flag('--out') ? resolve(flag('--out')) : mkdtempSync(join(tmpdir(), 'omnidocs-video-'));
mkdirSync(work, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pause = (ms) => sleep(preview ? Math.min(ms, 60) : ms);
const W = 1600; const H = 900; const SCALE = 1.2; // 1920 × 1080
const EDGE = [process.env.BROWSER_EXE, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find((x) => x && existsSync(x));

// ───────────────────────── the server and the browser
const xtask = join(root, 'xtask/target/release', process.platform === 'win32' ? 'xtask.exe' : 'xtask');
const server = spawn(xtask, ['serve'], { cwd: root });
const url = await new Promise((done, fail) => { let text = ''; server.stdout.on('data', (d) => { text += d; const m = /on (http:\/\/[\d.:]+\/)/.exec(text); if (m) done(m[1]); }); server.on('exit', () => fail(new Error(text || 'no server'))); setTimeout(() => fail(new Error('no server')), 60000); });
const freePort = () => new Promise((r) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });

/** A browser of its own with the app in it, and the hands of the reader: pointer, keys, menus. */
async function stage(name) {
  const dir = join(work, name); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const profile = mkdtempSync(join(tmpdir(), 'omnidocs-video-profile-'));
  const port = await freePort();
  const browser = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--force-device-scale-factor=${SCALE}`, `--window-size=${W + 80},${H + 260}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--disable-features=msEdgeSidebarV2,Translate', '--app=data:text/html,<p>'], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 80 && !target; i += 1) { await sleep(250); target = (await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => [])).find((x) => x.type === 'page'); }
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
  let id = 0; const waiting = new Map(); const frames = []; const sizes = new Set(); let recording = false;
  const send = (method, params = {}) => new Promise((done, fail) => { id += 1; waiting.set(id, [done, fail]); ws.send(JSON.stringify({ id, method, params })); });
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { const [done, fail] = waiting.get(m.id) ?? []; waiting.delete(m.id); if (m.error) fail?.(new Error(m.error.message)); else done?.(m.result); return; }
    if (m.method === 'Page.screencastFrame') {
      send('Page.screencastFrameAck', { sessionId: m.params.sessionId }).catch(() => {});
      if (!recording) return;
      const { deviceWidth: dw, deviceHeight: dh } = m.params.metadata; sizes.add(`${Math.round(dw)}×${Math.round(dh)}`);
      const file = `f${String(frames.length).padStart(6, '0')}.jpg`;
      writeFileSync(join(dir, file), Buffer.from(m.params.data, 'base64')); frames.push([file, m.params.metadata.timestamp]);
    }
  };
  const ev = async (code) => { const r = await send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(`${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}\n${code.slice(0, 200)}`); return r.result.value; };
  const until = async (code, ms = 6000, what = code) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) { const v = await ev(`return ${code};`).catch(() => null); if (v) return v; } throw new Error(`${name}: timed out: ${what}`); };
  await send('Page.enable'); await send('Runtime.enable');
  // An app window (--app): an ordinary one gets a bar of the browser's after a while, and shrinks.
  // The window itself is made to fit (no emulated size: the recording would fall back to the window's in the middle).
  const { windowId } = await send('Browser.getWindowForTarget');
  for (let i = 0; i < 5; i += 1) {
    const [iw, ih] = await ev('return [innerWidth, innerHeight];'); if (iw === W && ih === H) break;
    const { bounds } = await send('Browser.getWindowBounds', { windowId });
    await send('Browser.setWindowBounds', { windowId, bounds: { width: bounds.width + W - iw, height: bounds.height + H - ih } }); await sleep(400);
  }
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  // The pointer: headless browsers draw none.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `addEventListener('DOMContentLoaded', () => {
    const p = document.createElement('div'); p.id = 'video-pointer';
    p.innerHTML = '<svg width="26" height="30" viewBox="0 0 26 30"><path d="M3 2l18 15h-9l5 10-4 2-5-10-5 6z" fill="#111" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>';
    const st = document.createElement('style'); st.textContent = '#video-pointer{position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;filter:drop-shadow(0 2px 3px #0006);transform:translate(800px,450px)}#video-pointer.press::after{content:"";position:absolute;left:-17px;top:-18px;width:40px;height:40px;border-radius:50%;background:#f59e0b66;border:2px solid #f59e0b}#video-title{position:fixed;inset:0;z-index:2147483646;display:grid;place-content:center;justify-items:center;gap:18px;background:linear-gradient(135deg,#1e3a8a,#3b6ef5);color:#fff;font-family:"Malgun Gothic",sans-serif;text-align:center}#video-title h1{font-size:62px;margin:0}#video-title p{font-size:27px;margin:0;opacity:.92}';
    document.head.append(st); document.documentElement.append(p);
    addEventListener('mousemove', (e) => { p.style.transform = 'translate(' + e.clientX + 'px,' + e.clientY + 'px)'; const host = document.fullscreenElement ?? document.documentElement; if (p.parentNode !== host) host.append(p); }, true);
    addEventListener('mousedown', () => p.classList.add('press'), true); addEventListener('mouseup', () => setTimeout(() => p.classList.remove('press'), 160), true);
  });` });

  let at = [800, 450];
  const mouse = (type, [x, y], more = {}) => send('Input.dispatchMouseEvent', { type, x, y, ...more });
  const move = async (to, ms = 480) => {
    const from = at; const n = preview ? 2 : Math.max(4, Math.round(ms / 24));
    for (let i = 1; i <= n; i += 1) { const k = i / n; const e = k < 0.5 ? 2 * k * k : 1 - (2 - 2 * k) ** 2 / 2; await mouse('mouseMoved', [from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e]); if (!preview) await sleep(18); }
    at = to;
  };
  const click = async (to, count = 1) => { await move(to); for (let n = 1; n <= count; n += 1) { await mouse('mousePressed', to, { button: 'left', buttons: 1, clickCount: n }); await sleep(40); await mouse('mouseReleased', to, { button: 'left', clickCount: n }); } await pause(260); };
  const drag = async (from, to, ms = 900) => { await move(from); await mouse('mousePressed', from, { button: 'left', buttons: 1, clickCount: 1 }); await sleep(60); const n = preview ? 6 : 28; for (let i = 1; i <= n; i += 1) { await mouse('mouseMoved', [from[0] + ((to[0] - from[0]) * i) / n, from[1] + ((to[1] - from[1]) * i) / n], { button: 'left', buttons: 1 }); await sleep(preview ? 12 : ms / n); } await mouse('mouseReleased', to, { button: 'left', clickCount: 1 }); at = to; await pause(300); };
  const middle = (expr) => ev(`const el = ${expr}; if (!el) return null; el.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); const r = el.getBoundingClientRect(); return r.width && r.height ? [r.left + r.width / 2, r.top + r.height / 2] : null;`);
  const press = async (selector, count = 1) => { const expr = selector.startsWith('=') ? selector.slice(1) : `[...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.getBoundingClientRect().width > 1)`; await until(`Boolean(${expr})`, 5000, `the place ${selector}`); await sleep(120); await click(await middle(expr), count); };
  const hover = async (selector, ms = 900) => { const to = await middle(`[...document.querySelectorAll(${JSON.stringify(selector)})].find((x) => x.getBoundingClientRect().width > 1)`); if (to) { await move(to); await pause(ms); } };
  const type = async (text, each = 62) => { for (const ch of text) { await send('Input.insertText', { text: ch }); await sleep(preview ? 4 : each); } await pause(200); };
  const KEYS = { Enter: 13, Tab: 9, Escape: 27, End: 35, Home: 36, ArrowDown: 40, ArrowRight: 39, F5: 116, Delete: 46 };
  const key = async (k, { ctrl = false, alt = false, shift = false } = {}) => {
    const code = KEYS[k] ?? k.toUpperCase().charCodeAt(0); const modifiers = (alt ? 1 : 0) + (ctrl ? 2 : 0) + (shift ? 8 : 0);
    const base = { key: k, code: KEYS[k] ? k : /\d/.test(k) ? `Digit${k}` : `Key${k.toUpperCase()}`, windowsVirtualKeyCode: code, modifiers };
    await send('Input.dispatchKeyEvent', { type: k === 'Enter' || k === 'Tab' ? 'keyDown' : 'rawKeyDown', ...base, ...(k === 'Enter' ? { text: '\r' } : {}) }); await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }); await pause(160);
  };
  /** The command's place in the menus, as the card names it: pressed one after another. */
  const byCard = async (n = 0) => { const path = (await ev(`return [...document.querySelectorAll('.tour-card .tour-path')][${n}].textContent;`)).split(' → '); await byMenu(path); };
  const byMenu = async ([top, ...rest]) => {
    await press(`=[...document.querySelectorAll('#menubar [data-menu]')].find((x) => x.textContent.trim() === ${JSON.stringify(top)})`);
    for (let i = 0; i < rest.length; i += 1) {
      const item = `[...document.querySelectorAll('.popup-menu[data-depth="${i}"] .menu-item')].find((x) => x.querySelector('.menu-label').textContent.trim() === ${JSON.stringify(rest[i])})`;
      await until(`Boolean(${item})`, 5000, `the menu row ${rest[i]}`); await sleep(150);
      // Down from the menu bar, and straight across into a submenu: on a slant the pointer would open the neighbours.
      const to = await middle(item); await move(i ? [to[0], at[1]] : [at[0], to[1]], 300);
      await press(`=${item}`);
    }
  };
  const ok = async () => { await press('.dialog-overlay [data-dialog-button="ok"], .dialog-overlay [data-dialog-button="yes"]'); await until(`!document.querySelector('.dialog-overlay')`, 5000, 'the dialog closed'); };
  const title = async (h, p, ms = 2600) => { await ev(`document.querySelector('#video-title')?.remove(); const d = document.createElement('div'); d.id = 'video-title'; d.innerHTML = ${JSON.stringify(`<h1>${h}</h1><p>${p}</p>`)}; document.documentElement.append(d);`); await pause(ms); };
  const untitle = () => ev(`document.querySelector('#video-title')?.remove();`);
  const shot = async (file) => { const s = await send('Page.captureScreenshot', { format: 'jpeg', quality: 80 }); writeFileSync(join(work, file), Buffer.from(s.data, 'base64')); };

  const record = async () => { if (preview) return; recording = true; await send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 }); };
  /** The pictures, each shown until the next one came, as a 30 fps part. */
  const finish = async () => {
    if (!preview) {
      if ([...sizes].some((x) => { const [w, h] = x.split('×').map(Number); return Math.abs(w - W) > 3 || Math.abs(h - H) > 3; })) troubles.push(`${name}: pictures of different sizes: ${[...sizes].join(', ')}`);
      const end = Date.now() / 1000; await send('Page.stopScreencast'); recording = false;
      const list = frames.map(([file, t], i) => `file '${file}'\nduration ${Math.max(0.001, (frames[i + 1]?.[1] ?? Math.max(end, t + 0.5)) - t).toFixed(4)}`).join('\n');
      writeFileSync(join(dir, 'list.txt'), `${list}\nfile '${frames.at(-1)[0]}'\n`);
    }
    ws.close(); browser.kill();
    if (process.platform === 'win32') try { execFileSync('C:/Windows/System32/taskkill.exe', ['/PID', String(browser.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ }
    await sleep(500); try { rmSync(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 400 }); } catch { /* left to the system */ }
    if (preview) return null;
    const out = join(work, `${name}.mp4`);
    await new Promise((done, fail) => { const f = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', 'list.txt', '-vf', 'scale=1920:1080,setsar=1,fps=30,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-threads', '4', out], { cwd: dir, stdio: 'inherit' }); f.on('exit', (code) => (code ? fail(new Error(`ffmpeg ${code}`)) : done())); });
    return out;
  };
  const open = async ({ ask = false } = {}) => {
    await send('Page.navigate', { url }); await until('globalThis.__myomnidocsBooted === true', 40000, 'the app');
    await ev(`__myomnidocs.updateSettings({ language: 'ko', theme: 'light', askTutorial: ${ask}, transition: 'none' }, { quiet: true });`); await sleep(500);
  };
  return { name, send, ev, until, move, click, drag, press, hover, type, key, byCard, byMenu, ok, title, untitle, shot, record, finish, open, middle };
}

// ───────────────────────── what the reader does in each step
const wordAt = (text, from = 0, to = 1) => `const w = document.createTreeWalker(__myomnidocs.activeDoc().view.body, 4); let n; while ((n = w.nextNode()) && !n.data.includes(${JSON.stringify(text)})); const a = n.data.indexOf(${JSON.stringify(text)}); const r = document.createRange(); r.setStart(n, a); r.setEnd(n, a + ${text.length}); n.parentElement.scrollIntoView({ block: 'center' }); const b = r.getBoundingClientRect(); return [b.left + b.width * ${(from + to) / 2}, b.top + b.height / 2];`;
const endOf = (text) => `const w = document.createTreeWalker(__myomnidocs.activeDoc().view.body, 4); let n; while ((n = w.nextNode()) && !n.data.includes(${JSON.stringify(text)})); const a = n.data.indexOf(${JSON.stringify(text)}) + ${text.length}; const r = document.createRange(); r.setStart(n, a - 1); r.setEnd(n, a); const b = [...r.getClientRects()].at(-1); return [b.right + 3, b.top + b.height / 2];`;
/** Waits until nothing scrolls any more: places are measured after that. */
const still = async (s) => { let before = ''; for (let i = 0; i < 40; i += 1) { const now = await s.ev(`return [...document.querySelectorAll('.pdf-page, #doc-host *')].slice(0, 40).map((x) => Math.round(x.getBoundingClientRect().top)).join();`); if (now === before) return; before = now; await sleep(150); } };
/** Two presses in a holder of the slide, and its text open for typing. */
const openHolder = async (s, isTitle) => { await s.click(await holder(s, isTitle), 2); await s.until(`document.activeElement?.isContentEditable || /TEXTAREA|INPUT/.test(document.activeElement?.tagName)`, 4000, 'the text box open for typing'); await sleep(250); };
const cellAt = (r, c) => `const e = __myomnidocs.activeEditor('sheet'); const q = e.cellRect(${r}, ${c}); const s = e.scroller.getBoundingClientRect(); return [s.left + q.x + q.w / 2, s.top + q.y + q.h / 2, s.left + q.x + q.w, s.top + q.y + q.h];`;
const cell = async (s, r, c) => (await s.ev(cellAt(r, c))).slice(0, 2);
const range = async (s, a, b) => s.drag(await cell(s, ...a), await cell(s, ...b), 700);
const slidePoint = async (s, x, y) => s.ev(`const e = __myomnidocs.activeEditor('slide'); const q = e.frame.getBoundingClientRect(); return [q.left + ${x} * e.scale, q.top + ${y} * e.scale];`);
const holder = async (s, title) => { const [x, y] = await s.ev(`const e = __myomnidocs.activeEditor('slide'); const el = e.slide.elements.find((q) => q.placeholder && /title/i.test(q.placeholder) === ${title}); return [el.x + el.w / 2, el.y + el.h / 2];`); return slidePoint(s, x, y); };
const actButton = (s) => s.press('.tour-card [data-tour="act"]');
const openButton = (s) => s.press('.tour-card [data-tour="open"]');
const escape = async (s) => { for (let i = 0; i < 4 && await s.ev(`return Boolean(document.querySelector('.popup-menu, .dialog-overlay, .slideshow'));`); i += 1) { await s.key('Escape'); await sleep(200); } };
const pdfSpot = (page, fx, fy) => `const q = document.querySelector('.pdf-page[data-page="${page}"]').getBoundingClientRect(); return [q.left + q.width * ${fx}, q.top + q.height * ${fy}];`;

const DO = {
  word: {
    screen: async (s) => { for (const x of ['#menubar [data-menu="insert"]', '[data-command="save"]', '#fb-style', '#left-panel', '#right-panel', '#doc-host']) await s.hover(x, 700); },
    title: async (s) => { await s.press('#doc-host .doc-body'); await s.key('1', { ctrl: true, alt: true }); await s.type('봄 소풍 안내'); await s.key('Enter'); },
    body: async (s) => { await s.type('따뜻한 봄을 맞아 전 직원이 함께하는 소풍을 갑니다. 아래 준비물과 일정을 꼭 확인해 주세요.', 45); },
    bold: async (s) => { await s.click(await s.ev(wordAt('소풍을')), 2); await s.press('#formatbar [data-command="bold"]'); },
    center: async (s) => { await s.click(await s.ev(wordAt('안내'))); await s.press('#formatbar [data-command="alignCenter"]'); },
    list: async (s) => { await s.click(await s.ev(endOf('주세요.'))); await s.key('Enter'); await s.key('2', { ctrl: true, alt: true }); await s.type('준비물'); await s.key('Enter'); await s.press('#formatbar [data-command="bullets"]'); for (const x of ['편한 신발', '물과 간식', '돗자리']) { await s.type(x); await s.key('Enter'); } await s.key('Enter'); },
    table: async (s) => { await s.byCard(); await s.until(`document.querySelector('.dialog-overlay')`); await pause(900); const n = await s.ev(`return [...document.querySelectorAll('.dialog-overlay input')].filter((x) => /number|text/.test(x.type) && x.getBoundingClientRect().width).length;`); if (n >= 2) for (const [i, v] of [[0, '4'], [1, '2']]) { await s.press(`=[...document.querySelectorAll('.dialog-overlay input')].filter((x) => /number|text/.test(x.type) && x.getBoundingClientRect().width)[${i}]`); await s.key('a', { ctrl: true }); await s.type(v); } await s.ok(); },
    cells: async (s) => { await s.press('#doc-host table td, #doc-host table th'); for (const [i, x] of ['시각', '할 일', '09:00', '회사 앞 출발', '12:00', '점심 식사', '16:00', '돌아오기'].entries()) { if (i) await s.key('Tab'); await s.type(x, 50); } },
    shape: async (s) => { await openButton(s); await s.press('.popup-menu[data-depth="0"] .menu-item:nth-child(4)'); await pause(500); await s.press('.popup-menu[data-depth="1"] .menu-item:nth-of-type(1)'); await pause(900); await s.key('Escape'); },
    number: (s) => s.byCard(), toc: async (s) => { await s.click(await s.ev(wordAt('따뜻한', 0, 0.02))); await s.byCard(); },
    comment: async (s) => { await s.click(await s.ev(wordAt('준비물과')), 2); await s.press('#toolbar [data-command="comment"]'); await s.until(`document.querySelector('.dialog-overlay textarea, .dialog-overlay input')`); await s.press('.dialog-overlay textarea, .dialog-overlay input[type="text"]'); await s.type('우산도 넣을까요?'); await s.ok(); },
    find: async (s) => { await s.press('#toolbar [data-command="find"]'); await pause(700); await s.type('소풍'); await s.key('Enter'); await pause(1200); },
    save: (s) => s.hover('#toolbar [data-command="save"]', 1500), print: (s) => s.hover('#toolbar [data-command="print"]', 1500),
  },
  sheet: {
    screen: async (s) => { for (const x of ['#menubar [data-menu="formulas"]', '#toolbar [data-command="sh.autoSum"]', '#formatbar', '.sheet-tabs', '#right-panel']) await s.hover(x, 700); },
    head: async (s) => { await s.click(await cell(s, 0, 0)); for (const [i, x] of ['항목', '1월', '2월', '3월'].entries()) { if (i) await s.key('Tab'); await s.type(x); } await s.key('Enter'); },
    data: async (s) => { await s.click(await cell(s, 1, 0)); for (const [i, x] of ['월세', '500000', '500000', '500000'].entries()) { if (i) await s.key('Tab'); await s.type(x, 50); } await s.key('Enter'); await actButton(s); },
    bold: async (s) => { await range(s, [0, 0], [0, 3]); await s.press('#formatbar [data-command="sh.bold"]'); },
    sum: async (s) => { await s.click(await cell(s, 6, 0)); await s.type('합계'); await s.key('Tab'); await s.type('=SUM(B2:B6)', 90); await pause(600); await s.key('Enter'); },
    fill: async (s) => { await s.click(await cell(s, 6, 1)); const [, , x, y] = await s.ev(cellAt(6, 1)); await s.drag([x - 1, y - 1], await cell(s, 6, 3)); },
    func: async (s) => { await s.click(await cell(s, 0, 4)); await s.type('평균'); await s.key('Enter'); await s.click(await cell(s, 1, 4)); await s.type('=AVERAGE(B2:D2)', 80); await s.key('Enter'); await s.click(await cell(s, 1, 4)); const [, , x, y] = await s.ev(cellAt(1, 4)); await s.drag([x - 1, y - 1], await cell(s, 5, 4)); },
    format: async (s) => { await range(s, [1, 1], [6, 4]); await s.press('#formatbar [data-command="sh.comma"]'); },
    cond: async (s) => { await range(s, [1, 1], [5, 3]); await s.press('#formatbar [data-command="sh.conditional"]'); await pause(700); await s.press(`=[...document.querySelectorAll('.popup-menu .menu-item')].find((x) => /데이터 막대/.test(x.textContent))`); },
    chart: async (s) => { await range(s, [0, 0], [5, 3]); await s.byCard(); await s.until(`document.querySelector('.dialog-overlay')`); await pause(1100); await s.press('.dialog-overlay [data-ch="title"]'); await s.type('1분기 지출'); await s.ok(); await pause(700); const [x, y] = await s.ev(cellAt(1, 7)); await s.drag([x, y], [x + 110, y + 150]); },
    filter: async (s) => { await s.click(await cell(s, 2, 0)); await s.press('#toolbar [data-command="sh.filter"]'); },
    freeze: (s) => s.byCard(), sheets: async (s) => { await s.press('.sheet-tab-add'); },
    save: (s) => s.hover('#toolbar [data-command="save"]', 1500),
  },
  slide: {
    screen: async (s) => { for (const x of ['#left-panel', '#doc-host', '#right-panel', '#toolbar [data-command="sl.newSlide"]']) await s.hover(x, 800); },
    title: async (s) => { await openHolder(s, true); await s.type('건강한 하루 습관'); await s.click(await slidePoint(s, 12, 12)); },
    add: (s) => s.press('#toolbar [data-command="sl.newSlide"]'),
    content: async (s) => { await sleep(400); await openHolder(s, true); await s.type('오늘 배울 것'); await s.click(await slidePoint(s, 8, 8)); await sleep(200); await openHolder(s, false); for (const [i, x] of ['물을 자주 마십니다', '하루 30분을 걷습니다', '일정한 시간에 잡니다'].entries()) { if (i) await s.key('Enter'); await s.type(x, 50); } await s.click(await slidePoint(s, 8, 8)); },
    theme: async (s) => { await s.press('#toolbar [data-command="sl.theme"]'); await pause(800); await s.press('.popup-menu .menu-item:nth-of-type(4)'); await pause(900); },
    shape: async (s) => { await s.byCard(); await pause(500); await s.press('.popup-menu .menu-item'); await pause(600); if (await s.ev(`return Boolean(document.querySelector('.popup-menu[data-depth="1"]'));`)) await s.press('.popup-menu[data-depth="1"] .menu-item'); const e = `__myomnidocs.activeEditor('slide')`; if (await s.ev(`return Boolean(${e}.tool && ${e}.tool !== 'select');`)) await s.drag(await slidePoint(s, 660, 330), await slidePoint(s, 840, 450)); },
    chart: async (s) => { await s.press('#toolbar [data-command="sl.newSlide"]'); await s.byCard(); await s.until(`document.querySelector('.dialog-overlay')`); await pause(1200); await s.ok(); },
    diagram: async (s) => { await s.press('#toolbar [data-command="sl.newSlide"]'); await s.byCard(); await s.until(`document.querySelector('.dialog-overlay')`); await pause(1200); await s.ok(); },
    notes: async (s) => { await openButton(s); await s.press('.slide-notes'); await s.type('인사를 하고 오늘 발표의 순서를 알려 줍니다.', 45); },
    transition: async (s) => { await openButton(s); await s.until(`document.querySelectorAll('#right-panel .fx-tile').length > 5`); await s.press('[data-act="transition:push"], [data-act="transition:clock"]'); await pause(1800); await escape(s); },
    animation: async (s) => { await openButton(s); await s.until(`document.querySelectorAll('#right-panel .fx-tile').length > 3`); await s.press('#right-panel .fx-tile:nth-of-type(3)'); await pause(1500); await escape(s); },
    show: async (s) => { await s.press('#toolbar [data-command="sl.showStart"]'); await s.until(`document.querySelector('.slideshow')`); for (let i = 0; i < 3; i += 1) { await pause(1700); await s.key('ArrowRight'); } await pause(1200); await escape(s); },
    save: (s) => s.hover('#toolbar [data-command="save"]', 1500),
  },
  pdf: {
    screen: async (s) => { for (const x of ['#left-panel', '#formatbar', '#right-panel']) await s.hover(x, 800); },
    pages: (s) => s.press('#toolbar [data-command="pdf.nextPage"]'),
    highlight: async (s) => { await s.press('#toolbar [data-command="pdf.prevPage"]'); await pause(700); await s.press('#formatbar [data-command="pdf.tool.highlight"]'); await still(s); await s.until(`document.querySelector('.pdf-page[data-page="0"] .pdf-text span')`); const [a, b] = await s.ev(`const q = [...document.querySelectorAll('.pdf-page[data-page="0"] .pdf-text span')].filter((x) => x.getBoundingClientRect().width > 100)[1].getBoundingClientRect(); return [[q.left + 3, q.top + q.height / 2], [q.right - 4, q.top + q.height / 2]];`); await s.drag(a, b); },
    note: async (s) => { await s.press('#formatbar [data-command="pdf.tool.note"]'); await s.click(await s.ev(pdfSpot(0, 0.8, 0.12))); await s.until(`document.querySelector('.dialog-overlay textarea, .dialog-overlay input')`); await s.press('.dialog-overlay textarea, .dialog-overlay input[type="text"]'); await s.type('이 문장을 확인해 주세요.'); await s.ok(); },
    box: async (s) => { await s.press('#formatbar [data-command="pdf.tool.freeText"]'); await s.drag(await s.ev(pdfSpot(0, 0.14, 0.42)), await s.ev(pdfSpot(0, 0.55, 0.48))); await pause(500); if (await s.ev(`return Boolean(document.querySelector('.dialog-overlay'));`)) { await s.press('.dialog-overlay textarea, .dialog-overlay input[type="text"]'); await s.type('매일 실천하기'); await s.ok(); } else { await s.type('매일 실천하기'); await s.click(await s.ev(pdfSpot(0, 0.9, 0.52))); } },
    edit: async (s) => { await s.press('#formatbar [data-command="pdf.tool.editText"]'); await pause(1200); await s.press('#formatbar [data-command="pdf.tool.select"]'); },
    bookmark: async (s) => { await s.byCard(); await s.until(`document.querySelector('.dialog-overlay input')`); await s.press('.dialog-overlay input[type="text"]'); await s.key('a', { ctrl: true }); await s.type('첫 장'); await s.ok(); },
    insert: (s) => s.press('#formatbar [data-command="pdf.insertBlank"]'),
    rotate: async (s) => { await s.press('#toolbar [data-command="pdf.rotateRight"]'); await pause(1200); await s.key('z', { ctrl: true }); await pause(700); },
    numbers: async (s) => { await s.byCard(); await s.until(`document.querySelector('.dialog-overlay')`); await pause(1500); await s.ok(); await pause(1000); },
    form: async (s) => { await s.byCard(); await pause(500); await s.drag(await s.ev(pdfSpot(await s.ev(`return __myomnidocs.activeEditor('pdf').page;`), 0.15, 0.5)), await s.ev(pdfSpot(await s.ev(`return __myomnidocs.activeEditor('pdf').page;`), 0.5, 0.54))); await pause(900); await escape(s); },
    merge: (s) => s.hover('#toolbar [data-command="pdf.merge"]', 1400),
    split: async (s) => { await s.press('#toolbar [data-command="pdf.split"]'); await s.until(`document.querySelector('.dialog-overlay')`); await pause(2000); await escape(s); },
    protect: async (s) => { await s.byCard(); await s.until(`document.querySelector('.dialog-overlay')`); await pause(2000); await escape(s); },
    save: (s) => s.hover('#toolbar [data-command="save"]', 1500),
  },
};
const NAMES = { word: ['1. 문서 작성', '제목과 본문, 목록, 표, 쪽 번호, 목차가 있는 안내문'], sheet: ['2. 스프레드시트 작성', '자료, 수식, 표시 형식, 차트가 있는 가계부'], slide: ['3. 프레젠테이션 작성', '제목, 내용, 차트, 전환 효과가 있는 발표 자료'], pdf: ['4. PDF 다루기', '주석, 책갈피, 쪽 편집, 나누기와 암호'] };

// ───────────────────────── the parts
const troubles = [];
async function intro() {
  const s = await stage('intro');
  try {
    await s.open({ ask: true });
    await s.title('MyOmniDocs 튜토리얼', '문서 · 스프레드시트 · 프레젠테이션 · PDF', 0); await s.record(); await pause(3200); await s.untitle();
    if (!await s.ev(`return Boolean(document.querySelector('[data-dialog="tutorialAsk"]'));`)) { s.ev(`__myomnidocs.askTutorial(); return 1;`); await s.until(`document.querySelector('[data-dialog="tutorialAsk"]')`); }
    await pause(3200); if (preview) await s.shot('intro-1.jpg');
    await s.press('[data-dialog-button="run"]'); await s.until(`document.querySelectorAll('.tour-course').length === 4`);
    for (const id of Object.keys(NAMES)) await s.hover(`.tour-course[data-value="${id}"]`, 900);
    if (preview) await s.shot('intro-2.jpg');
  } catch (error) { troubles.push(`intro: ${error.message}`); await s.shot('intro-error.jpg').catch(() => {}); }
  return s.finish();
}
async function lesson(id) {
  const s = await stage(id);
  const state = () => s.ev(`return __myomnidocs.tour().state();`);
  try {
    await s.open(); await s.ev(`__myomnidocs.tour().chooser();`);
    await s.title(...NAMES[id], 0); await s.record(); await pause(2600); await s.untitle(); await pause(500);
    await s.press(`.tour-course[data-value="${id}"]`); await s.until(`__myomnidocs.tour().state()?.course === '${id}'`, 12000);
    if (id === 'pdf') {
      // The desktop program writes with the computer's fonts; a browser page is given one here. More room for the page, too.
      await s.ev(`__myomnidocs.updateSettings({ bottomOpen: false }, { quiet: true }); await __myomnidocs.activeEditor('pdf').ctx.core('pdf.fontAdd', { data: ${JSON.stringify(readFileSync('C:/Windows/Fonts/malgun.ttf').toString('base64'))} });`);
      await still(s);
    }
    await pause(600);
    const count = await s.until(`document.querySelectorAll('.tour-card [data-tour-step] option').length`, 8000, 'the card of the lesson');
    const known = Object.keys(DO[id]).length; if (count !== known) troubles.push(`${id}: ${count} steps in the lesson, ${known} here`);
    let done = 0;
    for (let i = 0; i < count; i += 1) {
      const now = await state(); const words = await s.ev(`return document.querySelector('.tour-card').innerText.length;`);
      await pause(Math.min(6500, 1500 + words * 16)); // (time to read the card)
      try { await DO[id][now.step](s); } catch (error) { troubles.push(`${id} ${now.step}: ${error.message.split('\n')[0]}`); await s.shot(`${id}-${now.step}-error.jpg`); await escape(s); }
      const checked = await s.ev(`return Boolean(document.querySelector('.tour-card .tour-state'));`);
      if (checked && !await s.until(`__myomnidocs.tour().state()?.done`, 4000).catch(() => false)) {
        troubles.push(`${id} ${now.step}: not done by hand`); await s.shot(`${id}-${now.step}-undone.jpg`);
        if (await s.ev(`return Boolean(document.querySelector('.tour-card [data-tour="act"]:not(:disabled)'));`)) await actButton(s);
      }
      const wrong = await s.ev(`return document.querySelector('#statusbar .status-notice.error')?.textContent ?? '';`); if (wrong) troubles.push(`${id} ${now.step}: ${wrong}`);
      await pause(1300); if (preview) { await sleep(450); await s.shot(`${id}-${String(i + 1).padStart(2, '0')}-${now.step}.jpg`); }
      await s.press('.tour-card [data-tour="next"], .tour-card [data-tour="finish"]');
      if (i + 1 < count) await s.until(`__myomnidocs.tour().state()?.index === ${i + 1}`);
      done += 1;
    }
    console.log(`${id}: ${done} of ${count} steps`);
    await pause(1600);
  } catch (error) { troubles.push(`${id}: ${error.message}`); await s.shot(`${id}-error.jpg`).catch(() => {}); }
  return s.finish();
}

let parts = [];
try {
  const only = flag('--only')?.split(',') ?? ['intro', ...Object.keys(NAMES)];
  parts = await Promise.all(only.map((id) => (id === 'intro' ? intro() : lesson(id))));
} finally { server.kill(); }
console.log(troubles.length ? `TROUBLES (${troubles.length})\n${troubles.join('\n')}` : 'every step done by hand');
if (!preview && parts.length === 5 && !troubles.length) {
  writeFileSync(join(work, 'parts.txt'), parts.map((p) => `file '${p.replaceAll('\\', '/')}'`).join('\n'));
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', join(work, 'parts.txt'), '-c', 'copy', '-movflags', '+faststart', join(root, 'MyOmniDocs-Tutorial.mp4')], { stdio: 'inherit' });
  console.log('MyOmniDocs-Tutorial.mp4');
}
console.log(work);
process.exit(troubles.length ? 1 : 0);
