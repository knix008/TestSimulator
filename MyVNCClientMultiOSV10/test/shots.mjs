// `cargo xtask shots`: the documents' pictures (doc/images/ko, doc/images/en). Runs the desktop app
// (debug build, its own settings folder) against two test servers that show the moving test picture:
// one with a password, file transfer and chat, and one never seen before (for the trust question).
// Every picture is checked for buttons out of line on the way.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attach, attachWindow } from './cdp.mjs';
import { alignmentProblems } from './align.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), 'myvncclient-shots-'));
const files = join(dir, 'files');
for (const sub of ['Projects', 'Photos', 'Reports']) mkdirSync(join(files, sub), { recursive: true });
for (const [name, size] of [['meeting-notes.txt', 2400], ['budget-2026.xlsx', 48210], ['site-plan.pdf', 1834000], ['logo.png', 96400]]) writeFileSync(join(files, name), Buffer.alloc(size, 32));
const local = join(dir, 'local');
mkdirSync(join(local, 'Documents'), { recursive: true });
for (const [name, size] of [['photo-0412.jpg', 2_345_000], ['report-draft.docx', 88_000], ['todo.txt', 640]]) writeFileSync(join(local, name), Buffer.alloc(size, 32));

const port = 15950 + Math.floor(Math.random() * 30);
const port2 = port + 40;
const server = (p, extra) => spawn(process.env.MYVNC_TEST_SERVER, ['--port', String(p), '--name', 'OFFICE-PC', ...extra], { stdio: ['pipe', 'ignore', 'ignore'] });
const servers = [server(port, ['--password', 'secret12', '--file-root', files]), server(port2, ['--password', 'secret12'])];
const debugPort = 9400 + Math.floor(Math.random() * 200);
const config = join(dir, 'app');
const app = spawn(process.env.MYVNC_APP, [], {
  env: { ...process.env, MYVNCCLIENT_CONFIG_DIR: config, WEBVIEW2_USER_DATA_FOLDER: join(config, 'webview'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${debugPort} --remote-allow-origins=*` },
  stdio: 'ignore',
});

let page;
const misaligned = [];
const api = (command, args = {}) => page.eval((c, a) => globalThis.__myvnc.call(c, a), command, args);
const run = (command) => page.eval((c) => { globalThis.__myvnc.run(c); return true; }, command);
const ready = () => page.waitFor(() => document.documentElement.classList.contains('ready') && globalThis.__myvnc, { timeout: 30000 });

async function shot(lang, name) {
  for (const p of await page.eval(`(${alignmentProblems})('#left-panel, #right-panel, #bottom-panel, #toolbar, [data-popup]')`)) misaligned.push(`${lang} ${name}: ${p}`);
  mkdirSync(join(root, 'doc', 'images', lang), { recursive: true });
  writeFileSync(join(root, 'doc', 'images', lang, `${name}.png`), await page.screenshot());
  console.log(`  doc/images/${lang}/${name}.png`);
}
async function closePopups() {
  await page.eval(async () => {
    for (let i = 0; i < 5; i += 1) {
      const p = document.querySelector('[data-popup]');
      if (!p) return;
      (p.querySelector('[data-action="close"]') ?? p.querySelector('.popup-foot .button:not(.primary)'))?.click();
      await new Promise((r) => setTimeout(r, 300));
    }
  });
  await sleep(300);
}
async function popupShot(lang, name, command, prepare) {
  await run(command);
  await page.waitFor(() => document.querySelector('[data-popup]'), { timeout: 5000 });
  await sleep(500);
  if (prepare) await prepare();
  await sleep(400);
  await shot(lang, name);
  await closePopups();
}
/** A window of its own (about, the preferences): its page, drawn and shown, is the picture. */
async function windowShot(lang, name, command) {
  await run(command);
  const win = await attachWindow(debugPort, command);
  await sleep(900);
  mkdirSync(join(root, 'doc', 'images', lang), { recursive: true });
  writeFileSync(join(root, 'doc', 'images', lang, `${name}.png`), await win.screenshot());
  console.log(`  doc/images/${lang}/${name}.png`);
  await win.eval(() => { document.querySelector('[data-win="close"]')?.click(); return true; }).catch(() => {});
  win.close();
  await sleep(400);
}
const sessions = () => page.eval(() => globalThis.__myvnc.state.sessions.map((x) => ({ id: x.id, status: x.status })));
async function settle(id, password) {
  for (let i = 0; i < 60; i += 1) {
    const one = (await sessions()).find((x) => x.id === id);
    if (one && one.status !== 'connecting') return one;
    await page.eval((pw) => {
      const p = document.querySelector('[data-popup]');
      const secret = p?.querySelector('input[type="password"]');
      if (secret) { secret.value = pw; secret.dispatchEvent(new Event('input', { bubbles: true })); }
      p?.querySelector('.popup-foot .button.primary')?.click();
      return true;
    }, password);
    await sleep(250);
  }
  throw new Error('the session did not connect');
}
async function closeAll() {
  await page.eval(async () => { for (const s of [...globalThis.__myvnc.state.sessions]) await globalThis.__myvnc.closeSession(s.id, { ask: false }); return true; });
  await sleep(500);
}

try {
  page = await attach(debugPort, (t) => t.url.startsWith('http://tauri.localhost') || t.url.startsWith('tauri://'), 40000);
  await ready();
  for (const lang of ['ko', 'en']) {
    console.log(`[shots] ${lang}`);
    await page.eval((l) => { if (globalThis.__myvnc.state.settings.language !== l) globalThis.__myvnc.run('language'); return true; }, lang);
    await sleep(800);
    // A small address book: the test server and two made-up computers.
    for (const e of await api('book_list')) await api('book_remove', { id: e.id });
    const names = lang === 'ko' ? ['사무실 PC', '디자인 맥', '빌드 서버', '회의실'] : ['Office PC', 'Design Mac', 'Build server', 'Meeting room'];
    const office = await api('book_save', { entry: { id: '', name: names[0], group: lang === 'ko' ? '사무실' : 'Office', notes: lang === 'ko' ? '3층 창가 자리' : 'Third floor, by the window', favorite: true, options: { host: '127.0.0.1', port } }, password: 'secret12' });
    await api('book_save', { entry: { id: '', name: names[1], group: lang === 'ko' ? '사무실' : 'Office', notes: '', favorite: false, options: { host: '192.168.0.31', port: 5900 } }, password: null });
    await api('book_save', { entry: { id: '', name: names[2], group: lang === 'ko' ? '서버실' : 'Server room', notes: '', favorite: false, options: { host: 'build.example.lan', port: 5901 } }, password: null });
    await api('book_save', { entry: { id: '', name: names[3], group: lang === 'ko' ? '서버실' : 'Server room', notes: '', favorite: false, options: { host: '10.0.4.20', port: 5900 } }, password: null });

    // The first visit: the trust question (a server never seen before), then the screen.
    for (const k of await api('known_list')) await api('known_forget', { key: k.key });
    const first = await page.eval(async (p) => (await globalThis.__myvnc.connectEntry(p))?.id, office.id);
    await page.waitFor(() => document.querySelector('[data-popup] .fingerprint'), { timeout: 10000 });
    // The window changes from the start page to the sessions underneath: let it finish.
    await sleep(2500);
    await shot(lang, 'identity');
    await settle(first, 'secret12');
    await sleep(2500);
    // Back to the start: the address book now has a picture of the screen.
    await closeAll();
    await page.eval(() => { globalThis.__myvnc.showStartPage(true); return true; });
    await sleep(1500);
    await shot(lang, 'start');
    // The tutorial offer over the start page (not shown by itself in these runs: lib.rs welcome_script).
    await popupShot(lang, 'popup-welcome', 'welcome');
    await page.eval(() => { globalThis.__myvnc.showStartPage(false); return true; });
    await sleep(800);
    await shot(lang, 'empty');

    // The password question of a server that wants one (the second server; trusted first).
    const login = await page.eval(async (p) => (await globalThis.__myvnc.connect({ host: '127.0.0.1', port: p }))?.id, port2);
    for (let i = 0; i < 40; i += 1) {
      const kind = await page.eval(() => (document.querySelector('[data-popup] input[type="password"]') ? 'password' : document.querySelector('[data-popup] .fingerprint') ? 'trust' : ''));
      if (kind === 'password') break;
      if (kind === 'trust') await page.eval(() => { document.querySelector('[data-popup] .popup-foot .button.primary').click(); return true; });
      await sleep(250);
    }
    await sleep(500);
    await shot(lang, 'login');
    await settle(login, 'secret12');
    await closeAll();

    // A session: the screen with the panels.
    const main = await page.eval(async (p) => (await globalThis.__myvnc.connectEntry(p))?.id, office.id);
    await settle(main, 'secret12');
    await sleep(2500);
    await page.eval(() => document.querySelector('[data-bottom-tab="log"], [data-tab-bottom="log"]')?.click());
    await shot(lang, 'session');

    await popupShot(lang, 'connection', 'newConnection', () => page.eval((p) => {
      const a = document.querySelector('[data-popup] input[data-m="address"], [data-popup] input[name="address"], [data-popup] input[type="text"]');
      if (a) { a.value = `192.168.0.40:1`; a.dispatchEvent(new Event('input', { bubbles: true })); }
      return p;
    }, port));
    await popupShot(lang, 'connection-security', 'newConnection', () => page.eval(() => { [...document.querySelectorAll('[data-popup] [data-tab]')].find((b) => b.dataset.tab === 'security')?.click(); return true; }));
    await popupShot(lang, 'connection-encodings', 'newConnection', () => page.eval(() => { [...document.querySelectorAll('[data-popup] [data-tab]')].find((b) => b.dataset.tab === 'encodings')?.click(); return true; }));
    await popupShot(lang, 'send-keys', 'sendKeys');
    await popupShot(lang, 'files', 'files', async () => {
      await page.eval((d) => {
        const input = document.querySelector('[data-popup] [data-pane="local"] input, [data-popup] .file-pane input');
        if (input) { input.value = d; input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true })); }
        return true;
      }, local);
      await sleep(600);
    });
    await page.eval(() => globalThis.__myvnc.run('chat'));
    await page.waitFor(() => document.querySelector('[data-popup]'), { timeout: 5000 });
    await page.eval((text) => {
      const p = document.querySelector('[data-popup]');
      const box = p.querySelector('textarea, input[type="text"]');
      box.value = text;
      box.dispatchEvent(new Event('input', { bubbles: true }));
      (p.querySelector('[data-chat-send]') ?? [...p.querySelectorAll('button')].find((b) => /send|보내기/i.test(b.textContent)))?.click();
      return true;
    }, lang === 'ko' ? '안녕하세요, 지금 화면 확인하겠습니다.' : 'Hello, I am looking at your screen now.');
    await sleep(700);
    await shot(lang, 'chat');
    await closePopups();
    await popupShot(lang, 'clipboard', 'clipboard');
    await popupShot(lang, 'session-options', 'sessionOptions');
    await popupShot(lang, 'session-info', 'sessionInfo');
    await windowShot(lang, 'preferences', 'preferences');
    await popupShot(lang, 'listen', 'listen');
    await popupShot(lang, 'known-servers', 'knownServers');
    await windowShot(lang, 'about', 'about');

    // The session menu (F8) and the full-screen bar.
    await page.eval(() => document.querySelector('.session-tab .icon-button[data-tab-menu], .session-tab [data-session-action="menu"]')?.click());
    await sleep(600);
    if (await page.eval(() => Boolean(document.querySelector('.menu, .context-menu, [role="menu"]')))) await shot(lang, 'session-menu');
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(300);
    await page.eval(() => globalThis.__myvnc.setFullscreen(true));
    await sleep(900);
    await page.eval(() => { const b = document.querySelector('.fullscreen-bar'); b?.classList.add('show'); return true; });
    await sleep(400);
    await shot(lang, 'fullscreen');
    await page.eval(() => globalThis.__myvnc.setFullscreen(false));
    await sleep(700);

    // The address book as tiles.
    await closeAll();
    await page.eval(() => { document.querySelector('[data-book-view="tiles"], [data-book-action="tiles"]')?.click(); return true; });
    await sleep(700);
    await shot(lang, 'book-tiles');
    await page.eval(() => { document.querySelector('[data-book-view="list"], [data-book-action="list"]')?.click(); return true; });
    await sleep(300);
  }
  if (misaligned.length) console.log(`[shots] out of line:\n  ${misaligned.join('\n  ')}`);
  if (page.errors.length) console.log(`[shots] page errors:\n  ${page.errors.join('\n  ')}`);
} finally {
  try { app.kill(); } catch { /* gone */ }
  for (const s of servers) try { s.kill(); } catch { /* gone */ }
  await sleep(800);
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* still in use */ }
}
process.exit(misaligned.length || page?.errors.length ? 1 : 0);
