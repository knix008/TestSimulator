// The browser viewer and the browser admin console in headless Edge/Chrome, against the test server
// `cargo xtask test` starts. Real clicks and keys go through the DevTools protocol.
import { writeFileSync, readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchBrowser, suite } from './cdp.mjs';
import { alignmentProblems } from './align.mjs';

const env = process.env;
const base = `http://127.0.0.1:${env.MYVNC_HTTP}`;
const s = suite();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (cond, message) => { if (!cond) throw new Error(message); };

const browser = await launchBrowser();
const viewer = await browser.page();
await viewer.size(1400, 900);
const adminPage = await browser.page();
await adminPage.size(1400, 900);

/** The viewer canvas's pixel at (x, y) of the remote screen. */
const pixel = (page, x, y) => page.eval((x, y) => {
  const c = document.getElementById('screen');
  const d = c.getContext('2d').getImageData(x, y, 1, 1).data;
  return [d[0], d[1], d[2]];
}, x, y);
const near = (a, b, tol) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

try {
  await s.test('web viewer: asks for the password, then shows the remote screen', async () => {
    await viewer.send('Page.bringToFront');
    await viewer.goto(`${base}/`);
    await viewer.waitFor(() => document.querySelector('#pw'), { message: 'no password prompt' });
    await viewer.clickOn('#pw');
    await viewer.type(env.MYVNC_PASSWORD);
    await viewer.clickOn('#pwOk');
    await viewer.waitFor(() => { const c = document.getElementById('screen'); return c.width === 1280 && c.height === 720 && !document.getElementById('overlay').classList.contains('show'); }, { timeout: 15000, message: 'not connected' });
  });

  await s.test('web viewer: the picture arrives (Tight with JPEG by default) with the right colours', async () => {
    // The first band's colour, away from the moving square and the gradient.
    const want = [0x2b, 0x3a, 0x55];
    await viewer.waitFor((w) => {
      const d = document.getElementById('screen').getContext('2d').getImageData(80, 300, 1, 1).data;
      return Math.abs(d[0] - w[0]) < 14 && Math.abs(d[1] - w[1]) < 14 && Math.abs(d[2] - w[2]) < 14;
    }, { timeout: 10000, message: `band colour wrong: ${await pixel(viewer, 80, 300)}` }, want);
    const band5 = await pixel(viewer, 160 * 4 + 80, 300);
    assert(near(band5, [0xe0, 0xc3, 0x5a], 14), `band 5 is ${band5}`);
  });

  await s.test('web viewer: the toolbar and status bar show the connection', async () => {
    const info = await viewer.eval(() => ({ tools: [...document.querySelectorAll('#tools [data-act]')].map((b) => b.dataset.act), status: document.getElementById('status').innerText, title: document.title }));
    for (const act of ['cad', 'keys', 'fit', 'full', 'view', 'clip', 'chat', 'files', 'disconnect']) assert(info.tools.includes(act), `no ${act} button`);
    assert(/1280 × 720/.test(info.status), info.status);
    assert(/RSA-AES-256/.test(info.status), `an http page should encrypt by itself: ${info.status}`);
    assert(info.title.includes('Test pattern') || info.title.includes('MyVNCServer'), info.title);
  });

  await s.test('web viewer: no toolbar button is cut off or runs into the title (both languages, 800–1400 px)', async () => {
    const page = await browser.page();
    try {
      for (const lang of ['ko', 'en']) {
        await page.goto(`${base}/?lang=${lang}&autoconnect=0`);
        await page.waitFor(() => document.querySelector('#go'), { message: 'no start screen' });
        for (const width of [800, 1000, 1280, 1400]) {
          await page.size(width, 800);
          await sleep(150);
          const bad = await page.eval(() => {
            const bar = document.getElementById('bar').getBoundingClientRect();
            const name = document.querySelector('.brand b').getBoundingClientRect();
            const out = [];
            for (const el of document.querySelectorAll('#tools > *')) {
              const r = el.getBoundingClientRect();
              if (r.width === 0) continue;
              if (r.left < name.right + 4 || r.right > bar.right + 0.5) out.push(`${el.dataset.act || el.className} ${Math.round(r.left)}–${Math.round(r.right)}`);
              const label = el.querySelector('.label');
              if (label && label.offsetWidth && label.scrollWidth > label.offsetWidth + 1) out.push(`${el.dataset.act} label cut`);
            }
            return out;
          });
          assert(!bad.length, `${lang} ${width}px: ${bad.join(', ')}`);
        }
      }
    } finally { page.close(); }
  });

  await s.test('web viewer: keys typed on the canvas reach the remote computer', async () => {
    await viewer.clickOn('#screen');
    await viewer.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'b', code: 'KeyB', text: 'b', windowsVirtualKeyCode: 66 });
    await viewer.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'b', code: 'KeyB', windowsVirtualKeyCode: 66 });
    const want = 0x40 + 0x62;
    await viewer.waitFor((w) => {
      const d = document.getElementById('screen').getContext('2d').getImageData(36, 36, 1, 1).data;
      return Math.abs(d[0] - w) < 10 && Math.abs(d[1] - w) < 10;
    }, { timeout: 6000, message: `no key block: ${await pixel(viewer, 36, 36)}` }, want);
  });

  await s.test('web viewer: the pointer moves on the remote picture', async () => {
    await viewer.send('Page.bringToFront');
    const box = await viewer.eval(() => { const r = document.getElementById('screen').getBoundingClientRect(); return { x: r.x, y: r.y, k: r.width / 1280 }; });
    // Remote (1200, 600) is in the gradient; the test picture draws the pointer as a dark cross there.
    await viewer.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x + 1200 * box.k, y: box.y + 600 * box.k });
    await viewer.waitFor(() => {
      const d = document.getElementById('screen').getContext('2d').getImageData(1200 - 8, 600, 1, 1).data;
      return d[0] < 40 && d[1] < 40 && d[2] < 40;
    }, { timeout: 6000, message: 'no pointer cross' });
  });

  await s.test('web viewer: the files panel uploads, makes a folder and deletes on the remote computer', async () => {
    await viewer.send('Page.bringToFront');
    const local = mkdtempSync(join(tmpdir(), 'myvnc-upload-'));
    try {
      const name = '업로드-test.txt';
      writeFileSync(join(local, name), 'hello from the browser 안녕');
      // Encrypted (the default on http) there is no file transfer; without it Tight brings it.
      assert(await viewer.eval(() => document.querySelector('[data-act="files"]').disabled), 'files offered on an encrypted connection');
      await viewer.goto(`${base}/?encrypt=0`);
      await viewer.waitFor(() => document.querySelector('#pw'), { message: 'no password prompt' });
      await viewer.clickOn('#pw');
      await viewer.type(env.MYVNC_PASSWORD);
      await viewer.clickOn('#pwOk');
      await viewer.waitFor(() => !document.querySelector('[data-act="files"]').disabled, { timeout: 15000, message: 'the files button stays off' });
      assert(/Tight/.test(await viewer.eval(() => document.getElementById('status').innerText)), 'not Tight');
      await viewer.clickOn('[data-act="files"]');
      await viewer.waitFor(() => !document.getElementById('files').hidden && document.querySelector('#filesList .files-empty, #filesList .file-row'), { message: 'no file list' });
      const { root } = await viewer.send('DOM.getDocument');
      const { nodeId } = await viewer.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#filesPick' });
      await viewer.send('DOM.setFileInputFiles', { nodeId, files: [join(local, name)] });
      await viewer.waitFor((n) => [...document.querySelectorAll('#filesList .file-row .name')].some((e) => e.textContent === n), { timeout: 10000, message: 'the uploaded file is not listed' }, name);
      const onServer = join(env.MYVNC_FILES, name);
      assert(existsSync(onServer) && readFileSync(onServer, 'utf8') === 'hello from the browser 안녕', 'the server does not have the file');
      await viewer.clickOn('[data-fact="mkdir"]');
      await viewer.waitFor(() => document.querySelector('#askText'), { message: 'no folder name box' });
      await viewer.clickOn('#askText');
      await viewer.type('새 폴더');
      await viewer.clickOn('#askOk');
      await viewer.waitFor(() => [...document.querySelectorAll('#filesList .file-row.folder .name')].some((e) => e.textContent === '새 폴더'), { message: 'the new folder is not listed' });
      await viewer.eval((n) => { const row = [...document.querySelectorAll('#filesList .file-row')].find((r) => r.querySelector('.name').textContent === n); row.querySelector('[data-fact="delete"]').click(); }, name);
      await viewer.clickOn('#askOk');
      await viewer.waitFor((n) => ![...document.querySelectorAll('#filesList .file-row .name')].some((e) => e.textContent === n), { message: 'the file is still listed' }, name);
      assert(!existsSync(onServer), 'the server still has the file');
      await viewer.clickOn('[data-act="files-close"]');
      assert(await viewer.eval(() => document.getElementById('files').hidden), 'the panel did not close');
    } finally { rmSync(local, { recursive: true, force: true }); }
  });

  await s.test('admin console: refuses a wrong password, then logs in', async () => {
    await adminPage.send('Page.bringToFront');
    await adminPage.goto(`${base}/admin/`);
    await adminPage.waitFor(() => document.querySelector('.login-card input[name=password]'), { message: 'no login screen' });
    await adminPage.clickOn('.login-card input[name=password]');
    await adminPage.type('not-it');
    await adminPage.clickOn('.login-card button[type=submit]');
    await adminPage.waitFor(() => { const e = document.querySelector('[data-error]'); return e && !e.hidden && e.textContent.trim(); }, { message: 'no error shown' });
    await adminPage.eval(() => { document.querySelector('.login-card input[name=password]').value = ''; });
    await adminPage.clickOn('.login-card input[name=password]');
    await adminPage.type(env.MYVNC_ADMIN_PASSWORD);
    await adminPage.clickOn('.login-card button[type=submit]');
    await adminPage.waitFor(() => document.documentElement.classList.contains('ready') && document.querySelector('#menubar .menubar-item'), { timeout: 15000, message: 'console did not open' });
  });

  await s.test('admin console: shows the browser viewer among the clients', async () => {
    await adminPage.clickOn('[data-command="page:clients"], [data-command="home"]');
    await adminPage.eval(() => document.querySelector('[data-command="page:clients"]')?.click());
    await adminPage.waitFor(() => /127\.0\.0\.1/.test(document.querySelector('#center')?.innerText ?? ''), { timeout: 8000, message: 'viewer not listed' });
  });

  await s.test('admin console: the start page: other background, background picture, motion speed, background transparency, random at start and auto change are on one row, the two sliders one size; the transparency reaches the background', async () => {
    await adminPage.eval(() => { if (!document.querySelector('.start-bg-row')) document.querySelector('[data-command="home"]')?.click(); return true; });
    await adminPage.waitFor(() => document.querySelector('.start-bg-row'), { timeout: 5000, message: 'no background row' });
    const r = await adminPage.eval(() => {
      const row = document.querySelector('.start-bg-row');
      const parts = ['[data-start="shuffle"]', '[data-start="background-image"]', '[data-start-speed]', '[data-start-bg-clear]', '[data-start-random]', '[data-start-interval]'].map((sel) => row.querySelector(sel));
      const missing = parts.map((el, i) => (el ? '' : String(i))).filter(Boolean);
      if (missing.length) return { missing };
      const box = (el) => el.getBoundingClientRect();
      const mid = (el) => Math.round(box(el).top + box(el).height / 2);
      const names = [...row.querySelectorAll('.start-bg-name')].map((el) => ({ text: el.textContent.trim(), width: Math.round(box(el).width) }));
      const sliders = [parts[2], parts[3]].map((el) => Math.round(box(el).width));
      const input = parts[3];
      input.value = '40';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      const opacity = Number(getComputedStyle(document.querySelector('.start-bg')).getPropertyValue('--start-bg-opacity')); // (the opacity itself fades over 0.45 s)
      input.value = '0';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return { missing, mids: parts.map(mid), names, sliders, opacity, card: Boolean(document.querySelector('[data-start-opacity]')) };
    });
    assert(!r.missing.length, `controls not in the row: ${r.missing.join(', ')}`);
    assert(r.mids.every((y) => Math.abs(y - r.mids[0]) <= 2), `not one row: centres ${r.mids.join(', ')}`);
    assert(r.names.length === 2 && r.names.every((n) => n.text && n.width > 30), `the sliders' labels: ${JSON.stringify(r.names)}`);
    assert(Math.abs(r.sliders[0] - r.sliders[1]) <= 1 && r.sliders[0] >= 50, `the sliders differ: ${r.sliders.join(' vs ')}`);
    assert(Math.abs(r.opacity - 0.6) < 0.01, `40 % transparency drew the background at ${r.opacity}`);
    assert(!r.card, 'the start page still has the card opacity slider');
  });

  const pages = ['dashboard', 'clients', 'connection', 'security', 'users', 'access', 'sharing', 'input', 'display', 'encodings', 'files', 'web', 'logging', 'startup'];
  await s.test(`admin console: all ${pages.length} pages open without errors`, async () => {
    const before = adminPage.errors.length;
    for (const p of pages) {
      await adminPage.eval((p) => document.querySelector(`[data-command="page:${p}"]`)?.click(), p);
      await adminPage.waitFor((p) => document.querySelector('.page-head h2') && document.querySelector(`[data-command="page:${p}"].active`), { timeout: 5000, message: `page ${p} did not open` }, p);
      await sleep(150);
    }
    assert(adminPage.errors.length === before, adminPage.errors.slice(before).join('\n'));
  });

  await s.test('admin console: the side panels\' title rows and the page title row are one height', async () => {
    const heights = await adminPage.eval(() => ['#left-panel .panel-header', '#right-panel .panel-header', '.page-head'].map((sel) => Math.round(document.querySelector(sel)?.getBoundingClientRect().height ?? -1)));
    assert(heights.every((x) => x > 0 && x === heights[0]), `heights ${heights.join(', ')}`);
  });

  await s.test('admin console: a changed setting is applied and kept by the server', async () => {
    await adminPage.eval(() => document.querySelector('[data-command="page:display"]').click());
    await adminPage.waitFor(() => document.querySelector('[data-stepper="maxFps"] .stepper-value'));
    await adminPage.eval(() => {
      const el = document.querySelector('[data-stepper="maxFps"] .stepper-value');
      el.value = '24';
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await adminPage.waitFor(() => !document.querySelector('[data-command="apply"]').disabled, { message: 'apply stayed disabled' });
    await adminPage.clickOn('[data-command="apply"]');
    await adminPage.waitFor(() => document.querySelector('[data-command="apply"]').disabled, { message: 'not applied' });
    const cfg = await adminPage.eval(async () => {
      const token = sessionStorage.getItem('myvncserver.adminToken');
      const r = await fetch('/api/getConfig', { method: 'POST', headers: { 'X-Admin-Token': token, 'Content-Type': 'application/json' }, body: '{}' });
      return (await r.json()).ok;
    });
    assert(cfg.maxFps === 24, `maxFps is ${cfg.maxFps}`);
  });

  await s.test('admin console: no button of the title row, toolbar, log bar or page foot is cut off (both languages, 1000 and 1400 px)', async () => {
    const problems = [];
    await adminPage.eval(() => document.querySelector('[data-command="page:display"]').click());
    for (const width of [1000, 1400]) {
      await adminPage.size(width, 760);
      for (let round = 0; round < 2; round += 1) {
        await sleep(400);
        const r = await adminPage.eval(() => {
          const out = [];
          for (const sel of ['#menubar', '#toolbar', '.bottom-tabbar', '.page-foot']) {
            const box = document.querySelector(sel)?.getBoundingClientRect();
            if (!box) continue;
            for (const el of document.querySelectorAll(`${sel} button, ${sel} select, ${sel} .search-box`)) {
              const b = el.getBoundingClientRect();
              if (b.width && (b.right > box.right + 0.5 || b.left < box.left - 0.5 || b.right > innerWidth)) out.push(`${sel} ${el.dataset.command ?? el.dataset.bottomAction ?? el.dataset.menu ?? el.className}`);
            }
          }
          return { out, lang: document.documentElement.lang };
        });
        for (const o of r.out) problems.push(`${width}px ${r.lang}: ${o}`);
        await adminPage.eval(() => document.querySelector('[data-command="language"]').click());
      }
    }
    await adminPage.size(1400, 900);
    assert(!problems.length, problems.join('\n'));
  });

  await s.test('admin console: About, Preferences and Shortcuts popups open from the Help and toolbar, and close', async () => {
    // Help menu: guide, tutorial, welcome, shortcuts, -, about.
    const viaHelp = async (index, what) => {
      await adminPage.clickOn('[data-menu="help"]');
      await adminPage.clickOn(`.menu-item[data-menu-index="${index}"]`);
      await adminPage.waitFor(() => !!document.querySelector('[data-popup]'), { timeout: 4000, message: `${what} did not open` });
    };
    const close = async (what) => {
      // The popup opens with an animation: click its close button once it stands still.
      await adminPage.waitFor(() => { const p = document.querySelector('[data-popup]'); return p && p.getAnimations({ subtree: true }).every((a) => a.playState !== 'running'); }, { timeout: 4000, message: `${what} kept moving` });
      await adminPage.clickOn('[data-popup] [data-action="close"]');
      await adminPage.waitFor(() => !document.querySelector('[data-popup]'), { timeout: 4000, message: `${what} did not close` });
    };
    await viaHelp(3, 'shortcuts');
    const rows = await adminPage.eval(() => document.querySelectorAll('[data-popup] tr, [data-popup] .shortcut-row, [data-popup] kbd').length);
    assert(rows > 5, `shortcuts lists ${rows} rows`);
    await close('shortcuts');
    await viaHelp(5, 'about');
    await close('about');
    await adminPage.clickOn('#toolbar [data-command="preferences"]');
    await adminPage.waitFor(() => !!document.querySelector('[data-popup="preferences"]'), { timeout: 4000, message: 'preferences did not open' });
    await close('preferences');
  });

  await s.test('admin console: the tutorial offer opens over the start page only, keeps its "show at start" choice, and closes when the start page is left', async () => {
    const wait = (fn, message, arg) => adminPage.waitFor(fn, { timeout: 4000, message }, arg);
    await adminPage.eval(() => { if (!globalThis.__myvnc.state.showStart) globalThis.__myvnc.run('home'); return true; });
    await wait(() => globalThis.__myvnc.state.showStart, 'no start page');
    await adminPage.eval(() => { globalThis.__myvnc.run('welcome'); return true; });
    await wait(() => document.querySelector('[data-popup="welcome"] [data-choice="tutorial"]'), 'the offer did not open');
    const r = await adminPage.eval(() => {
      const box = document.querySelector('[data-welcome-again]');
      const before = box.checked;
      box.click();
      const off = globalThis.__myvnc.state.settings.showWelcome;
      box.click();
      return { before, off, on: globalThis.__myvnc.state.settings.showWelcome, steps: document.querySelectorAll('[data-popup="welcome"] .welcome-steps li').length };
    });
    assert(r.before === true && r.off === false && r.on === true, `show at start: ${JSON.stringify(r)}`);
    assert(r.steps === 3, `${r.steps} steps`);
    await adminPage.eval(() => { globalThis.__myvnc.run('page:dashboard'); return true; });
    await wait(() => !document.querySelector('[data-popup="welcome"]'), 'the offer stayed after leaving the start page');
    await adminPage.eval(() => { globalThis.__myvnc.run('welcome'); return true; });
    await new Promise((r) => setTimeout(r, 400));
    assert(!(await adminPage.eval(() => Boolean(document.querySelector('[data-popup="welcome"]')))), 'the offer opened away from the start page');
    // The same choice in Preferences › Start page.
    await adminPage.eval(() => { globalThis.__myvnc.run('preferences'); return true; });
    await wait(() => document.querySelector('[data-popup="preferences"] [data-tab="start"]'), 'preferences did not open');
    await adminPage.eval(() => { document.querySelector('[data-popup="preferences"] [data-tab="start"]').click(); return true; });
    await wait(() => document.querySelector('[data-popup="preferences"] [data-pref="showWelcome"]'), 'no "show at start" switch on the start tab');
    const viaPrefs = await adminPage.eval(() => {
      const box = document.querySelector('[data-popup="preferences"] [data-pref="showWelcome"]');
      box.click();
      const off = globalThis.__myvnc.state.settings.showWelcome;
      box.click();
      document.querySelector('[data-popup="preferences"] [data-action="close"]').click();
      return { off, on: globalThis.__myvnc.state.settings.showWelcome };
    });
    assert(viaPrefs.off === false && viaPrefs.on === true, `preferences switch: ${JSON.stringify(viaPrefs)}`);
  });

  await s.test('admin console: buttons of the side panels and of every popup line up (both languages, 1000 and 1400 px)', async () => {
    await adminPage.send('Page.bringToFront');
    const problems = [];
    const still = () => adminPage.waitFor(() => { const p = document.querySelector('[data-popup]'); return !p || p.getAnimations({ subtree: true }).every((a) => a.playState !== 'running'); }, { timeout: 4000 }).catch(() => {});
    const check = async (label, selector) => { await still(); for (const p of await adminPage.eval(`(${alignmentProblems})(${JSON.stringify(selector)})`)) problems.push(`${label}: ${p}`); };
    const closePopups = async () => {
      for (let i = 0; i < 4; i += 1) {
        const open = await adminPage.eval(() => { const b = document.querySelector('[data-popup] [data-action="close"]'); b?.click(); return !!document.querySelector('[data-popup]'); });
        if (!open) return;
        await sleep(200);
      }
      await adminPage.eval(() => document.querySelectorAll('.popup-shield').forEach((s) => s.remove()));
    };
    const popups = ['password', 'reverse', 'chatAll', 'testAddress', 'preferences', 'about', 'shortcuts'];
    const startLang = await adminPage.eval(() => document.documentElement.lang);
    for (const lang of ['ko', 'en']) {
      if (await adminPage.eval(() => document.documentElement.lang) !== lang) {
        await adminPage.eval(() => document.querySelector('[data-command="language"]').click());
        await adminPage.waitFor((l) => document.documentElement.lang === l, {}, lang);
      }
      for (const width of [1000, 1400]) {
        await adminPage.size(width, 900);
        await sleep(300);
        for (const page of ['dashboard', 'clients', 'security', 'users', 'access', 'files']) {
          await adminPage.eval((p) => globalThis.__myvnc.run(`page:${p}`), page);
          await sleep(250);
          // A viewer is selected on the clients page, so the right panel shows its buttons too.
          if (page === 'clients') await adminPage.eval(() => document.querySelector('[data-client]')?.click());
          await sleep(150);
          await check(`${lang} ${width}px ${page}`, '#left-panel, #right-panel, #center .card, #center .page-foot, #bottom-panel');
        }
        for (const id of popups) {
          await adminPage.eval((c) => { globalThis.__myvnc.run(c); return true; }, id);
          await adminPage.waitFor(() => !!document.querySelector('[data-popup]'), { timeout: 4000, message: `${id} did not open` });
          await check(`${lang} ${width}px`, '[data-popup]');
          if (id === 'preferences') {
            for (const tab of await adminPage.eval(() => [...document.querySelectorAll('[data-popup] [role="tab"], [data-popup] [data-tab]')].map((t, i) => i))) {
              await adminPage.eval((i) => [...document.querySelectorAll('[data-popup] [role="tab"], [data-popup] [data-tab]')][i].click(), tab);
              await sleep(150);
              await check(`${lang} ${width}px preferences tab ${tab}`, '[data-popup]');
            }
          }
          await closePopups();
        }
      }
    }
    if (await adminPage.eval(() => document.documentElement.lang) !== startLang) await adminPage.eval(() => document.querySelector('[data-command="language"]').click());
    await adminPage.size(1400, 900);
    const unique = [...new Set(problems)];
    if (env.MYVNC_ALIGN_REPORT) writeFileSync(env.MYVNC_ALIGN_REPORT, unique.join('\n'));
    assert(!unique.length, `${unique.length} problems:\n${unique.slice(0, 60).join('\n')}`);
  });

  await s.test('help windows in the browser: the guide opens in its own tab with its outline, pictures and tools on the right; the print page lays it out on sheets', async () => {
    const doc = await browser.page();
    try {
      await doc.size(1200, 820);
      await doc.goto(`${base}/admin/?win=guide`);
      await doc.waitFor(() => document.querySelectorAll('.dw-toc .dw-node').length > 5 && document.querySelectorAll('.dw-article img').length > 0, { timeout: 15000, message: 'the guide did not open' });
      const info = await doc.eval(async () => {
        const imgs = [...document.querySelectorAll('.dw-article img')];
        await Promise.all(imgs.map((i) => (i.complete ? 0 : new Promise((r) => { i.onload = r; i.onerror = r; }))));
        const bar = document.querySelector('.dw-tools').getBoundingClientRect();
        const last = [...document.querySelectorAll('.dw-tools > *')].pop().getBoundingClientRect();
        return { broken: imgs.filter((i) => !i.naturalWidth).map((i) => i.getAttribute('src')), rightGap: Math.round(bar.right - last.right) };
      });
      assert(!info.broken.length, `pictures that do not load: ${info.broken.join(', ')}`);
      assert(info.rightGap < 40, `the font, language and print tools are not on the right (${info.rightGap}px from the edge)`);
      const docProblems = await doc.eval(`(${alignmentProblems})('.hw-frame')`);
      assert(!docProblems.length, docProblems.join('\n'));

      await doc.eval(() => localStorage.setItem('myvnc.win.print', JSON.stringify({ doc: 'guide', lang: 'en', at: Date.now() })));
      await doc.goto(`${base}/admin/?win=print`);
      await doc.waitFor(() => (globalThis.__myvncPrint?.sheets ?? 0) > 2 && document.querySelector('.pw-sheet'), { timeout: 20000, message: 'the print page laid out no sheets' });
      const portrait = await doc.eval(() => { const r = document.querySelector('.pw-sheet').getBoundingClientRect(); return { sheets: globalThis.__myvncPrint.sheets, ratio: r.width / r.height }; });
      assert(Math.abs(portrait.ratio - 210 / 297) < 0.02, `an A4 sheet is ${portrait.ratio.toFixed(3)} wide for its height`);
      await doc.eval(() => document.querySelector('[data-setup-seg="orientation"][data-value="landscape"]').click());
      await doc.waitFor(() => { const r = document.querySelector('.pw-sheet')?.getBoundingClientRect(); return r && r.width > r.height; }, { timeout: 10000, message: 'landscape did not turn the sheets' });
      const landscape = await doc.eval(() => globalThis.__myvncPrint.sheets);
      assert(landscape >= portrait.sheets, `landscape (${landscape}) needs fewer sheets than portrait (${portrait.sheets})`);
      await doc.eval(() => document.querySelector('[data-setup-seg="orientation"][data-value="portrait"]').click());
      const printProblems = await doc.eval(`(${alignmentProblems})('.hw-frame')`);
      assert(!printProblems.length, printProblems.join('\n'));
      assert(!doc.errors.length, doc.errors.join('\n'));
    } finally {
      doc.close();
    }
  });

  await s.test('admin console: switching the language redraws in Korean and back', async () => {
    const lang = await adminPage.eval(() => document.documentElement.lang || 'en');
    await adminPage.eval(() => document.querySelector('[data-command="language"]').click());
    await adminPage.waitFor((l) => (document.documentElement.lang || '') !== l, { message: 'language not switched' }, lang);
    const text = await adminPage.eval(() => document.getElementById('menubar').innerText);
    await adminPage.eval(() => document.querySelector('[data-command="language"]').click());
    await adminPage.waitFor((l) => document.documentElement.lang === l, { message: 'language not switched back' }, lang);
    assert(/[가-힣]/.test(text) || lang === 'ko', `menus after switching: ${text}`);
  });

  await s.test('admin console: disconnecting the viewer from the console ends its session', async () => {
    await adminPage.eval(async () => {
      const token = sessionStorage.getItem('myvncserver.adminToken');
      await fetch('/api/disconnectAll', { method: 'POST', headers: { 'X-Admin-Token': token, 'Content-Type': 'application/json' }, body: '{}' });
    });
    await viewer.waitFor(() => document.getElementById('overlay').classList.contains('show') && document.getElementById('go'), { timeout: 6000, message: 'viewer did not notice' });
  });

  await s.test('no script errors in the viewer or the console', async () => {
    const errors = [...viewer.errors, ...adminPage.errors].filter((e) => !/favicon/.test(e));
    assert(!errors.length, errors.join('\n'));
  });
} finally {
  viewer.close();
  adminPage.close();
  await browser.close();
}
process.exit(s.failed ? 1 : 0);
