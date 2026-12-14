// Pictures for the user's guide and the tutorial (doc/images/<lang>/*.jpg).
//   node scripts/make-doc-images.mjs            Korean and English
//   node scripts/make-doc-images.mjs ko         one language
//   MSM_DOC_ONLY=<regex>                        only the pictures whose name matches
// Drives the web build (server.js) in a headless browser with tests/e2e/cdp.mjs.
// The page exposes window.__msm = { store, canvas, ui, run, settings, files, ops }.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { launch, page, sleep, freePort } from '../tests/e2e/cdp.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const langs = process.argv.slice(2).filter((a) => ['ko', 'en'].includes(a));
const LANGS = langs.length ? langs : ['ko', 'en'];
const ONLY = process.env.MSM_DOC_ONLY ? new RegExp(process.env.MSM_DOC_ONLY) : null;
const W = 1500, H = 950;

function killTree(proc) {
  if (!proc || proc.exitCode != null) return;
  try {
    if (process.platform === 'win32') spawnSync('C:/Windows/System32/taskkill.exe', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else proc.kill('SIGKILL');
  } catch { /* gone */ }
}

// ── page-side helpers (installed after every load) ──
const HELPERS = String.raw`
(() => {
  const M = window.__msm;
  const H = window.__doc = {};
  H.lang = document.documentElement.lang || 'ko';
  H.L = (ko, en) => (H.lang === 'en' ? en : ko);
  H.closeAll = () => {
    try { window.ContextMenu?.hide(); } catch {}
    document.querySelectorAll('.dialog-overlay .dialog-close-btn').forEach((b) => b.click());
    document.querySelectorAll('.toast, .toast-host > *').forEach((x) => x.remove());
  };
  // every opened document is a tab: keep only the last few so the tab strip looks like real use
  H.trimTabs = (keep = 3) => {
    const S = M.sessions;
    if (!S) return;
    for (const s of S.list) if (s.state) s.state.dirty = false;
    M.store.setDirty(false);
    while (S.list.length > keep) {
      const victim = S.list.find((s) => s !== S.active);
      if (!victim) break;
      S.close(victim);
    }
  };
  H.openSample = async (id, mod = 'samples') => {
    // samples are real files in /samples (opened as an untitled copy, as the gallery does); templates are built
    const sf = mod === 'samples' ? await import('/js/content/sampleFiles.js') : null;
    const list = sf ? await sf.sampleList() : (await import('/js/content/templates.js')).TEMPLATES;
    const it = list.find((x) => x.id === id);
    if (!it) throw new Error('no ' + id);
    H.trimTabs(3);
    M.store.setDirty(false);
    if (sf) { if (!(await sf.openSample(it, H.lang))) throw new Error('could not open ' + id); } else await M.files.openBuilt(it.build(H.lang));
    M.store.setDirty(false);
    return M.store.doc.slides.length;
  };
  H.newDoc = async (opts = {}) => { H.trimTabs(3); M.store.setDirty(false); await M.files.newDocument(opts); M.store.setDirty(false); };
  H.settings = async (tab) => { const { openSettings } = await import('/js/editor/settingsDialog.js'); await openSettings(tab); };
  // a short tune as a WAV file (for the audio playback pictures)
  H.wav = (sec = 6) => {
    const rate = 22050, n = rate * sec, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
    const notes = [262, 330, 392, 523, 392, 330];
    for (let i = 0; i < n; i++) { const t = i / rate, k = Math.floor(t * 2) % notes.length, env = Math.min(1, (t * 2 % 1) * 20) * (1 - (t * 2 % 1)) ; v.setInt16(44 + i * 2, Math.sin(2 * Math.PI * notes[k] * t) * 9000 * env, true); }
    return new Uint8Array(buf);
  };
  H.stl = () => {
    const v = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
    const f = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[2,3,7],[2,7,6],[1,2,6],[1,6,5],[0,4,7],[0,7,3]];
    let s = 'solid cube\n';
    for (const t of f) { s += 'facet normal 0 0 0\nouter loop\n'; for (const i of t) s += 'vertex ' + v[i].join(' ') + '\n'; s += 'endloop\nendfacet\n'; }
    return new TextEncoder().encode(s + 'endsolid cube\n');
  };
  H.tallBottom = (px = 330) => { const r = document.documentElement; if (H._bh == null) H._bh = r.style.getPropertyValue('--bottom-h'); r.style.setProperty('--bottom-h', px + 'px'); setTimeout(() => M.canvas.fit(), 60); };
  H.restoreBottom = () => { if (H._bh != null) { document.documentElement.style.setProperty('--bottom-h', H._bh); H._bh = null; } };
  // the image library item whose name is exactly q (else the first search result)
  H.pick = async (q) => { const cat = await import('/js/imglib/catalog.js'); const r = cat.search(q); const lq = q.toLowerCase(); return r.find((it) => it.ko === q || String(it.en).toLowerCase() === lq) || r[0] || null; };
  H.clSearch = (q) => { const inp = document.getElementById('cl-search'); if (inp && inp.value !== q) { inp.value = q; inp.dispatchEvent(new Event('input')); } };
  H.lastDialog = () => { const d = [...document.querySelectorAll('.dialog-overlay')]; return d[d.length - 1] || null; };
  H.scrollInsp = (re) => setTimeout(() => { const s = document.querySelector('#inspector'); const h = [...(s?.querySelectorAll('.insp-section, section, .section, h3, h4, .insp-head, .sec-title') || [])].find((x) => re.test(x.textContent)); h?.scrollIntoView({ block: 'start' }); }, 250);
  H.goto = (i) => { const s = M.store.doc.slides[i]; if (s) M.store.goto(s.id); };
  H.findSlide = (pred) => M.store.doc.slides.findIndex(pred);
  H.slideWith = (type) => H.findSlide((s) => s.elements.some((e) => e.type === type));
  H.select = (pred) => { const e = M.store.slide.elements.find(pred); if (e) M.store.select([e.id]); return e?.id || null; };
  H.ph = (kind) => M.store.slide.elements.find((e) => e.placeholder === kind);
  H.setLines = (id, lines) => M.ops.updateEl(id, 'text', (e) => {
    const p0 = e.text.paragraphs[0] || { runs: [{ text: '' }] };
    const r0 = p0.runs[0] || { text: '' };
    e.text.paragraphs = lines.map((l) => ({ ...JSON.parse(JSON.stringify(p0)), level: typeof l === 'object' ? l.level : (p0.level || 0), runs: [{ ...r0, text: typeof l === 'object' ? l.text : l }] }));
  });
  H.picture = async (name = 'photo.png') => {
    const c = document.createElement('canvas'); c.width = 960; c.height = 640;
    const g = c.getContext('2d');
    const sky = g.createLinearGradient(0, 0, 0, 640); sky.addColorStop(0, '#1e3a8a'); sky.addColorStop(0.55, '#f59e0b'); sky.addColorStop(1, '#fde68a');
    g.fillStyle = sky; g.fillRect(0, 0, 960, 640);
    g.fillStyle = '#fff7c2'; g.beginPath(); g.arc(640, 330, 70, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#334155'; g.beginPath(); g.moveTo(0, 640); g.lineTo(0, 420); g.lineTo(220, 250); g.lineTo(420, 430); g.lineTo(600, 300); g.lineTo(960, 470); g.lineTo(960, 640); g.fill();
    g.fillStyle = '#0f172a'; g.beginPath(); g.moveTo(0, 640); g.lineTo(0, 520); g.lineTo(300, 430); g.lineTo(560, 540); g.lineTo(760, 470); g.lineTo(960, 560); g.lineTo(960, 640); g.fill();
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return (await M.files.addImageBytes(bytes, name))?.id;
  };
  H.menu = (id) => { const b = document.getElementById('menubar-' + id); b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); };
  H.tbMenu = (id) => { const b = document.getElementById('tb-' + id); b.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); };
  H.subMenu = (label) => {
    const el = [...document.querySelectorAll('.ctx-item.has-sub')].find((x) => x.textContent.trim().startsWith(label));
    if (el) el.dispatchEvent(new MouseEvent('mouseenter', { cancelable: true }));
    return !!el;
  };
  H.fit = () => M.canvas.fit();
})();
`;

async function main() {
  const port = await freePort();
  const server = spawn(process.execPath, [path.join(root, 'server.js'), String(port)], { cwd: root, stdio: 'ignore', windowsHide: true });
  let browser = null;
  const t0 = Date.now();
  let count = 0;
  try {
    await sleep(600);
    for (const lang of LANGS) {
      // fake camera / microphone (record dialogs) and a software WebGL (3D models, WebGL transitions)
      browser = await launch({ width: W, height: H, extraArgs: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
      const p = await page(browser);
      await p.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false }).catch(() => {});
      const url = `http://127.0.0.1:${port}/`;
      await p.goto(url);
      // (about:blank is "complete" too: wait for the app's origin, or the settings land on the blank page)
      await p.waitFor('location.protocol === "http:" && document.readyState === "complete"');
      for (let attempt = 0; ; attempt++) {
        await p.eval(`localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: '${lang}', autosaveMin: 0, startAnim: false, author: '${lang === 'ko' ? '김발표' : 'Alex Kim'}', db: { owner: '${lang === 'ko' ? '김발표' : 'Alex Kim'}' } })); true`);
        await p.goto(url);
        await p.waitFor('location.protocol === "http:" && document.body?.dataset.ready === "1"', 30000);
        const got = await p.eval('document.documentElement.lang');
        if (got === lang) break;
        if (attempt >= 2) throw new Error(`the page stays in "${got}", not "${lang}"`);   // never shoot one language's pictures into the other's folder
      }
      await sleep(1500);
      await p.eval(HELPERS);
      await p.eval('window.__msm.settings.set("welcomeSeen", true); window.__doc.closeAll(); true').catch(() => {});
      const dir = path.join(root, 'doc', 'images', lang);
      fs.mkdirSync(dir, { recursive: true });
      const E = (expr) => p.eval(`(async () => { const M = window.__msm, D = window.__doc; ${expr} })()`);
      const shot = async (name, { wait = 450, target = p } = {}) => {
        await sleep(wait);
        if (target === p) await p.eval('document.querySelectorAll(".toast, .toast-host > *").forEach((x) => x.remove()); true').catch(() => {});
        const r = await target.send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
        fs.writeFileSync(path.join(dir, `${name}.jpg`), Buffer.from(r.data, 'base64'));
        count++;
        console.log(`  ${lang}  ${name}.jpg`);
      };
      const reset = () => E('D.closeAll(); D.restoreBottom(); D.clSearch(""); if ((await import("/js/imglib/dock.js")).prefs().cat !== "all") (await import("/js/imglib/dock.js")).setCategory("all"); M.ui.setView("normal"); M.ui.setLeftTab("slides"); M.ui.setBottomTab("notes"); M.ui.showInspector("format"); if (M.store.editingMaster) M.ui.toggleMaster(); M.store.select([]);');
      const L = (ko, en) => (lang === 'ko' ? ko : en);
      const steps = makeSteps({ E, shot, reset, L, p, browser, lang, url });
      for (const [name, fn] of steps) {
        if (ONLY && !ONLY.test(name)) continue;
        try { await fn(name); } catch (e) { console.error(`  ${lang}  ${name}: ${e.message}`); }
        try { await reset(); } catch { /* */ }
      }
      if (p.errors.length) console.log(`  page errors (${lang}):\n    ${[...new Set(p.errors)].slice(0, 20).join('\n    ')}`);
      p.close();
      await browser.close();
      browser = null;
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    killTree(server);
  }
  console.log(`[make-doc-images] ${count} pictures in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

/** The pictures, in order. Each step leaves dialogs open for its screenshot; reset() closes them. */
function makeSteps({ E, shot, L, p, browser }) {
  const showStart = async () => { await E('await M.ui.showHome(false); M.store.setDirty(false);'); };
  const sample = (id, mod = 'samples') => E(`return D.openSample('${id}', '${mod}')`);
  const presenter = async (name) => {
    // web: the presenter view is a pop-up window (needs a user gesture)
    await E('document.activeElement?.blur?.();');
    await p.send('Runtime.evaluate', { expression: '__msm.run("presenterView")', userGesture: true, awaitPromise: true });
    await sleep(1500);
    let pv = null;
    try { pv = await page(browser, /presenter\.html/); } catch { /* no pop-up */ }
    if (!pv) {
      // headless browsers block the pop-up: open presenter.html as a tab; it asks the show for the deck
      const base = (await p.eval('location.origin'));
      await fetch(`http://127.0.0.1:${browser.port}/json/new?${base}/presenter.html`, { method: 'PUT' }).catch(() => {});
      await sleep(1500);
      try { pv = await page(browser, /presenter\.html/); } catch { /* */ }
    }
    if (pv) {
      await pv.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 860, deviceScaleFactor: 1, mobile: false }).catch(() => {});
      await sleep(1200);
      await pv.eval('window.dispatchEvent(new Event("resize")); true').catch(() => {});
      await shot(name, { wait: 900, target: pv });
      const id = (await (await fetch(`http://127.0.0.1:${browser.port}/json/list`)).json()).find((x) => /presenter\.html/.test(x.url))?.id;
      pv.close();
      if (id) await fetch(`http://127.0.0.1:${browser.port}/json/close/${id}`).catch(() => {});
    } else await shot(name, { wait: 600 });
    await endShow();
  };
  const endShow = async () => {
    await p.key('Escape');
    await sleep(500);
    for (let i = 0; i < 3 && (await E('return !!document.getElementById("inline-show")')); i++) {
      await E('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));');
      await sleep(500);
    }
  };
  const inlineShow = async (name, cmd = 'playStart', keys = 0) => {
    await E('document.activeElement?.blur?.();');
    await E(`M.run('${cmd}')`);
    await sleep(1600);
    for (let i = 0; i < keys; i++) { await p.key('ArrowRight'); await sleep(900); }
    await shot(name, { wait: 600 });
    await endShow();
  };
  return [
    // ───────────── user's guide ─────────────
    ['start-page', async (n) => { await E('await M.ui.showHome(true);'); await shot(n, { wait: 900 }); await E('await M.ui.showHome(false);'); }],
    ['main-window', async (n) => {
      await sample('smp-product-launch');
      await E('const i = D.slideWith("chart"); D.goto(i >= 0 ? i : 1); D.select((e) => e.type === "chart") || D.select((e) => !!e.text); D.fit();');
      await shot(n, { wait: 800 });
    }],
    ['templates-gallery', async (n) => { await E('M.run("templates")'); await shot(n, { wait: 900 }); }],
    ['samples-gallery', async (n) => { await E('M.run("samples")'); await shot(n, { wait: 900 }); }],
    ['poster-portrait', async (n) => { await sample('smp-poster-film-festival'); await E('D.fit()'); await shot(n, { wait: 700 }); }],
    ['poster-landscape', async (n) => { await sample('smp-poster-summer-sale'); await E('D.fit()'); await shot(n, { wait: 700 }); }],
    ['card', async (n) => { await sample('smp-newyear-2027'); await E('D.fit()'); await shot(n, { wait: 700 }); }],
    ['letter', async (n) => { await sample('smp-letter-partnership'); await E('D.fit()'); await shot(n, { wait: 700 }); }],
    ['slide-size', async (n) => { await E('M.run("slideSize")'); await shot(n); }],
    ['design-themes', async (n) => {
      await sample('smp-company-pitch');
      await E('await M.ui.showInspector("document");');
      await shot(n, { wait: 700 });
    }],
    ['slide-tab-layouts', async (n) => { await sample('smp-team-onboarding'); await E('D.goto(1); await M.ui.showInspector("slide");'); await shot(n, { wait: 700 }); }],
    ['new-slide-menu', async (n) => { await E('D.tbMenu("newSlide") ; const a = document.querySelector("#toolbar .split-arrow"); a?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));'); await shot(n); }],
    ['outline-view', async (n) => {
      await E(`await D.newDoc({ theme: 'basic-black' });
        D.setLines(D.ph('title').id, [D.L('한글의 역사', 'The Story of Hangul')]); D.setLines(D.ph('subtitle').id, [D.L('세종대왕과 훈민정음', 'King Sejong and Hunminjeongeum')]);
        const add = (title, lines) => { M.ops.addSlide('title-content'); D.setLines(D.ph('title').id, [title]); D.setLines(D.ph('body').id, lines); };
        add(D.L('왜 만들었을까?', 'Why was it made?'), D.L('한자는 배우기 어려웠습니다|백성이 쉽게 쓰는 글자가 필요했습니다', 'Chinese characters were hard to learn|People needed letters that were easy to write').split('|'));
        add(D.L('만든 원리', 'How it works'), D.L('자음: 발음 기관의 모양|모음: 하늘·땅·사람|28자로 시작', 'Consonants: shapes of the speech organs|Vowels: heaven, earth, people|It began with 28 letters').split('|'));
        add(D.L('오늘의 한글', 'Hangul today'), D.L('1997년 유네스코 세계기록유산|10월 9일 한글날', 'UNESCO Memory of the World (1997)|Hangul Day: 9 October').split('|'));
        M.ui.setLeftTab('outline'); D.goto(2);
        // a wide Navigator with the image library folded, as one works in the outline
        const r = document.documentElement; D._lw = r.style.getPropertyValue('--left-w'); r.style.setProperty('--left-w', '520px');
        const f = document.querySelectorAll('#left-stack .stack-fold'); f[f.length - 1]?.click();
        setTimeout(() => M.canvas.fit(), 80);`);
      await shot(n, { wait: 900 });
      await E(`const f = document.querySelectorAll('#left-stack .stack-fold'); f[f.length - 1]?.click(); document.documentElement.style.setProperty('--left-w', D._lw || ''); setTimeout(() => M.canvas.fit(), 60);`);
    }],
    ['sorter-view', async (n) => {
      await sample('smp-hangul-history');
      await E('M.ui.setLeftTab("slides"); const s = M.store.doc.slides; if (s[3]) M.ops.toggleHidden([s[3].id]); M.ops.addSection(D.L("본문", "Main part"), s[2].id); M.ui.setView("sorter");');
      await shot(n, { wait: 900 });
    }],
    ['text-format', async (n) => {
      await sample('smp-photosynthesis');
      await E('D.goto(1); D.select((e) => e.placeholder === "body" || (e.text && e.text.paragraphs.length > 2)) || D.select((e) => !!e.text); await M.ui.showInspector("format");');
      await shot(n, { wait: 700 });
    }],
    ['shape-menu', async (n) => {
      await E('await D.newDoc({ theme: "ocean" }); M.ops.setLayout("blank");');
      await E('D.tbMenu("shapeMenu"); await new Promise((r) => setTimeout(r, 300)); D.subMenu(D.L("블록 화살표", "Block Arrows"));');
      await shot(n, { wait: 600 });
    }],
    ['shapes-lines', async (n) => {
      await E(`M.ops.setLayout('blank');
        const a = M.ops.insertShape('roundRect', { x: 120, y: 150, w: 260, h: 150 });
        const b = M.ops.insertShape('ellipse', { x: 520, y: 150, w: 220, h: 150 });
        const c = M.ops.insertShape('rightArrow', { x: 880, y: 165, w: 240, h: 120 });
        const s = M.ops.insertShape('star5', { x: 180, y: 410, w: 180, h: 180 });
        M.ops.updateEl(b.id, 'fill', (x) => { x.fill = { type: 'solid', color: 'theme:accent2' }; });
        M.ops.updateEl(s.id, 'fill', (x) => { x.fill = { type: 'gradient', kind: 'linear', angle: 135, stops: [{ pos: 0, color: 'theme:accent4' }, { pos: 1, color: 'theme:accent6' }] }; x.shadow = { color: '#00000066', blur: 12, dx: 4, dy: 6 }; });
        M.ops.insertLine('elbow', { x: 420, y: 460, w: 300, h: 120 });
        const f = M.ops.insertShape('cloud', { x: 820, y: 400, w: 300, h: 200 });
        M.store.select([s.id]); M.ui.showInspector('format');`);
      await shot(n, { wait: 700 });
    }],
    ['picture', async (n) => {
      await E(`await D.newDoc({ theme: 'basic-white' }); M.ops.setLayout('title-only'); D.setLines(D.ph('title').id, [D.L('사진 다듬기', 'Adjusting a picture')]);
        const id = await D.picture('mountain.png');
        M.ops.updateEl(id, 'pic', (x) => { x.mask = 'ellipse'; x.filters = { brightness: 110, contrast: 115, saturate: 130 }; x.shadow = { color: '#00000066', blur: 16, dx: 4, dy: 8 }; });
        M.store.select([id]); await M.ui.showInspector('format');
        setTimeout(() => { const s = document.querySelector('#inspector'); const h = [...s.querySelectorAll('.insp-section, section, .section')].find((x) => /그림 조정|Adjust/.test(x.textContent)); h?.scrollIntoView(); }, 200);`);
      await shot(n, { wait: 900 });
    }],
    ['picture-crop', async (n) => {
      await E(`D.select((x) => x.type === 'image'); const e = M.store.selected()[0]; M.ops.updateEl(e.id, 'pic', (x) => { x.mask = null; }); M.run('crop');`);
      await shot(n, { wait: 600 });
      await E('if (M.canvas.cropping) M.run("crop");');
    }],
    ['chart-data', async (n) => {
      await sample('smp-quarterly-results');
      await E('const i = D.slideWith("chart"); D.goto(i); const id = D.select((e) => e.type === "chart"); await M.ui.showInspector("format"); M.canvas.emit("editChart", M.store.selected()[0]);');
      await shot(n, { wait: 800 });
    }],
    ['chart-format', async (n) => {
      await E('D.closeAll(); const i = D.slideWith("chart"); D.goto(i); D.select((e) => e.type === "chart"); await M.ui.showInspector("format");');
      await sleep(700);
      await E(`const h = [...document.querySelectorAll('#inspector .insp-sec > h4')].find((x) => /^\\s*(차트 디자인|Chart Design)/i.test(x.textContent)); h?.scrollIntoView({ block: 'start' });`);
      await shot(n, { wait: 500 });
    }],
    ['diagram-graphic', async (n) => { await E('await D.newDoc({ theme: "fresh" }); M.ops.setLayout("title-only"); M.run("diagram");'); await shot(n, { wait: 600 }); }],
    ['diagram-graphic-result', async (n) => {
      await E(`D.setLines(D.ph('title').id, [D.L('프로젝트 진행 단계', 'Project phases')]); M.ops.insertDiagram('process', D.L('조사,기획,디자인,개발,출시', 'Research,Plan,Design,Build,Launch').split(',')); M.store.select([]);`);
      await shot(n, { wait: 600 });
    }],
    ['icons', async (n) => { await E('M.run("icon")'); await shot(n, { wait: 700 }); }],
    ['arrange-menu', async (n) => {
      await sample('smp-design-workshop');
      await E('D.goto(2); const els = M.store.slide.elements.filter((e) => !e.locked && !e.placeholder).slice(0, 3); M.store.select(els.map((e) => e.id)); D.menu("arrange"); await new Promise((r) => setTimeout(r, 300)); D.subMenu(D.L("맞춤", "Align"));');
      await shot(n, { wait: 600 });
    }],
    ['slide-master', async (n) => { await sample('smp-company-pitch'); await E('M.ui.toggleMaster();'); await shot(n, { wait: 800 }); await E('M.ui.toggleMaster();'); }],
    ['background', async (n) => {
      await E('D.goto(1); M.run("background"); await new Promise((r) => setTimeout(r, 200)); const s = M.store.slide; M.ops.setSlideProp((x) => { x.background = { type: "gradient", kind: "linear", angle: 135, stops: [{ pos: 0, color: "#0f172a" }, { pos: 1, color: "#1d4ed8" }] }; });');
      await E('document.getElementById("background-overlay")?.remove(); M.run("background");');
      await shot(n, { wait: 700 });
      await E('M.store.undo();');
    }],
    ['transitions', async (n) => {
      await sample('smp-solar-system');
      await E('D.goto(1); M.ops.setSlideProp((x) => { x.transition.effect = "transform"; x.transition.duration = 1.2; }); await M.ui.showInspector("slide"); setTimeout(() => document.querySelector("#inspector .effect-item.active, #inspector .effect-item.on")?.scrollIntoView({ block: "center" }), 150);');
      await shot(n, { wait: 800 });
    }],
    ['animations', async (n) => {
      await sample('smp-product-launch');
      await E('let i = D.findSlide((s) => s.animations.length > 1); if (i < 0) i = 1; D.goto(i); const a = M.store.slide.animations[0]; if (a) M.store.select([a.target]); await M.ui.showInspector("animate"); setTimeout(() => document.querySelector("#inspector .anim-list")?.scrollIntoView(), 150);');
      await shot(n, { wait: 800 });
    }],
    ['slide-show', async (n) => { await inlineShow(n, 'playStart', 1); }],
    ['presenter-view', async (n) => { await sample('smp-product-launch'); await E('D.goto(1);'); await presenter(n); }],
    ['setup-show', async (n) => { await E('M.run("setupShow")'); await shot(n, { wait: 700 }); }],
    ['notes-comments', async (n) => {
      await E(`D.goto(1); M.ops.addComment(D.L('여기에 고객 사례를 하나 넣으면 좋겠습니다.', 'Could we add one customer story here?'), D.L('이지은', 'Jamie Lee')); M.ui.setBottomTab('comments'); M.ui.togglePanel('bottom', true);`);
      await shot(n, { wait: 700 });
    }],
    ['checker', async (n) => { await E('M.ui.runChecker(true);'); await shot(n, { wait: 700 }); }],
    ['find-replace', async (n) => { await E('M.run("replace")'); await shot(n, { wait: 600 }); }],
    ['print', async (n) => { await E('M.run("print")'); await shot(n, { wait: 1300 }); }],
    ['print-handouts', async (n) => {
      await E(`M.run('print'); await new Promise((r) => setTimeout(r, 400));
        const sel = [...document.querySelectorAll('#print-overlay select')].find((s) => [...s.options].some((o) => o.value === 'h6'));
        if (sel) { sel.value = 'h6'; sel.dispatchEvent(new Event('change', { bubbles: true })); }`);
      await shot(n, { wait: 1300 });
    }],
    ['export-menu', async (n) => {
      await E('D.menu("file"); await new Promise((r) => setTimeout(r, 300)); D.subMenu(D.L("내보내기", "Export"));');
      await shot(n, { wait: 600 });
    }],
    ['export-options', async (n) => { await E('M.run("exportMovie")'); await shot(n, { wait: 600 }); }],
    ['file-menu', async (n) => { await E('D.menu("file");'); await shot(n, { wait: 600 }); }],
    ['library', async (n) => {
      await E(`const lib = await import('/js/db/library.js');
        await lib.saveToLibrary({ quiet: true });
        await D.openSample('smp-jeju-trip'); await lib.saveToLibrary({ quiet: true });
        await D.openSample('smp-ai-webinar'); await lib.saveToLibrary({ quiet: true });
        M.run('library');`);
      await shot(n, { wait: 1200 });
    }],
    ['share', async (n) => { await E('M.run("share")'); await shot(n, { wait: 600 }); }],
    ['ai-menu', async (n) => { await E('D.menu("ai");'); await shot(n, { wait: 600 }); }],
    ['ai-panel', async (n) => { await E('await M.ui.showInspector("ai");'); await shot(n, { wait: 1500 }); }],
    ['ai-generate', async (n) => {
      await E(`M.run('aiGenerate'); await new Promise((r) => setTimeout(r, 200)); const ta = document.querySelector('#ai-gen-overlay textarea'); if (ta) ta.value = D.L('청소년을 위한 디지털 건강 습관', 'Healthy digital habits for teenagers');`);
      await shot(n, { wait: 600 });
    }],
    ['settings-general', async (n) => { await E('M.run("settings")'); await shot(n, { wait: 700 }); }],
    ['settings-start', async (n) => { await E('await D.settings("start");'); await shot(n, { wait: 700 }); }],
    ['settings-theme', async (n) => { await E('await D.settings("theme");'); await shot(n, { wait: 700 }); }],
    ['custom-theme', async (n) => {
      await E('M.ui.setUiTheme("custom"); await D.settings("theme"); setTimeout(() => { const d = D.lastDialog(); const x = [...(d?.querySelectorAll("*") || [])].find((el) => el.children.length < 3 && /사용자 테마|Custom theme/i.test(el.textContent)); x?.scrollIntoView({ block: "start" }); }, 250);');
      await shot(n, { wait: 800 });
      await E('D.closeAll(); M.ui.setUiTheme("dark");');
    }],
    ['settings-editing', async (n) => { await E('await D.settings("editing");'); await shot(n, { wait: 700 }); }],
    ['settings-show', async (n) => { await E('await D.settings("show");'); await shot(n, { wait: 700 }); }],
    ['settings-remote', async (n) => { await E('await D.settings("remote"); setTimeout(() => D.lastDialog()?.querySelector(".rmt-test")?.scrollIntoView({ block: "start" }), 250);'); await shot(n, { wait: 800 }); }],   // package remote: Settings › Presenter Remote
    ['settings-proofing', async (n) => { await E('await D.settings("proofing");'); await shot(n, { wait: 700 }); }],
    ['settings-ai', async (n) => { await E('const { openSettings } = await import("/js/editor/settingsDialog.js"); await openSettings("ai");'); await shot(n, { wait: 700 }); }],
    ['settings-db', async (n) => { await E('const { openSettings } = await import("/js/editor/settingsDialog.js"); await openSettings("db");'); await shot(n, { wait: 700 }); }],
    ['shortcuts', async (n) => { await E('M.run("shortcuts")'); await shot(n, { wait: 600 }); }],
    ['recover', async (n) => { await E('M.run("recover")'); await shot(n, { wait: 700 }); }],
    ['app-theme', async (n) => {
      await E('M.ui.setUiTheme(window.Themes.ofKind("light")[0].id); document.getElementById("tb-theme-list").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));');
      await shot(n, { wait: 700 });
      await E('(await import("/js/editor/themePicker.js")).closeThemePicker(); M.ui.setUiTheme("dark");');
    }],
    ['help-window', async (n) => { await E('M.run("guide")'); await shot(n, { wait: 1300 }); }],

    // ── tabs, panels ──
    ['doc-tabs', async (n) => {
      await sample('smp-solar-system');
      await sample('smp-jeju-trip');
      await sample('smp-product-launch');
      await E('D.goto(1); D.fit(); M.run("tabNew");');
      await shot(n, { wait: 800 });
    }],
    ['selection-pane', async (n) => {
      await sample('smp-design-workshop');
      await E('D.goto(2); M.run("selectionPane"); const e = M.store.slide.elements.find((x) => !x.placeholder) || M.store.slide.elements[0]; if (e) M.store.select([e.id]); D.fit();');
      await shot(n, { wait: 800 });
    }],

    // ── text effects, equations ──
    ['text-effects', async (n) => {
      await E(`await D.newDoc({ theme: 'gradient-dusk' }); M.ops.setLayout('blank');
        await (await import('/js/editor/insertDialogs.js')).insertArtText();
        const el = M.store.selected()[0] || M.store.slide.elements[M.store.slide.elements.length - 1];
        M.ops.updateEl(el.id, 'warp', (x) => { x.y = 170; x.h = 300; x.text.autofit = 'none'; x.text.warp = { kind: 'textWave1', amount: 0.5 }; });
        M.store.select([el.id]); M.run('textEffectsPanel');`);
      await shot(n, { wait: 1000 });
    }],
    ['equation', async (n) => {
      await E(`await D.newDoc({ theme: 'classic' }); M.ops.setLayout('title-only'); D.setLines(D.ph('title').id, [D.L('근의 공식', 'The quadratic formula')]);
        const m = await import('/js/editor/equationEditor.js');
        m.insertEquation('x=\\\\frac{-b\\\\pm\\\\sqrt{b^2-4ac}}{2a}');
        M.store.select([]);
        m.openEquationEditor(null, 'x=\\\\frac{-b\\\\pm\\\\sqrt{b^2-4ac}}{2a}');`);
      await shot(n, { wait: 1000 });
    }],
    ['paragraph', async (n) => {
      await sample('smp-photosynthesis');
      await E('D.goto(1); D.select((e) => e.placeholder === "body" || (e.text && e.text.paragraphs.length > 2)) || D.select((e) => !!e.text); M.run("paragraphDialog");');
      await shot(n, { wait: 800 });
    }],

    // ── pictures, image library ──
    ['picture-format', async (n) => {
      await E(`await D.newDoc({ theme: 'basic-white' }); M.ops.setLayout('title-only'); D.setLines(D.ph('title').id, [D.L('그림 서식', 'Format Picture')]);
        const id = await D.picture('mountain.png'); M.store.select([id]); M.run('picFormat');`);
      await shot(n, { wait: 1600 });
    }],
    ['remove-background', async (n) => {
      await E('D.select((x) => x.type === "image"); M.run("picRemoveBg");');
      await shot(n, { wait: 1800 });
    }],
    ['photo-album', async (n) => { await E('M.run("photoAlbum");'); await shot(n, { wait: 900 }); }],
    ['image-library', async (n) => {
      await E(`await D.newDoc({ theme: 'fresh' }); M.ops.setLayout('title-only'); D.setLines(D.ph('title').id, [D.L('우리 반 생일 파티', 'Our class birthday party')]);
        const dock = await import('/js/imglib/dock.js'); const cat = await import('/js/imglib/catalog.js');
        await dock.focusImageLibrary();
        const c1 = await D.pick(D.L('케이크', 'birthday cake')); if (c1) dock.insertItem(c1, { x: 470, y: 440 });
        const c2 = await D.pick(D.L('풍선', 'balloons')); if (c2) dock.insertItem(c2, { x: 830, y: 420 });
        D.clSearch(''); dock.setCategory('holidays');   // a full category: rows of 8 small tiles
        document.activeElement?.blur?.(); M.store.select([]); await new Promise((r) => setTimeout(r, 800)); await M.ui.showInspector('format');`);
      await shot(n, { wait: 1200 });
    }],

    // ── media, 3D, recording ──
    ['media-playback', async (n) => {
      await E(`await D.newDoc({ theme: 'midnight-gold' }); M.ops.setLayout('title-only'); D.setLines(D.ph('title').id, [D.L('배경 음악', 'Background music')]);
        const m = await import('/js/media/mediaOps.js'); const el = await m.insertMediaBytes(D.wav(6), 'audio/wav', 'tune.wav', 'audio');
        const id = el?.id || M.store.selected()[0]?.id; if (id) M.store.select([id]); await M.ui.showInspector('format'); D.scrollInsp(/재생|Playback/);`);
      await shot(n, { wait: 1500 });
    }],
    ['model-3d', async (n) => {
      await E(`await D.newDoc({ theme: 'tech-dark' }); M.ops.setLayout('title-only'); D.setLines(D.ph('title').id, [D.L('3D 모델', '3D models')]);
        const m = await import('/js/media/mediaOps.js'); const el = await m.insertModelBytes(D.stl(), 'cube.stl');
        if (el) M.store.select([el.id]); await M.ui.showInspector('format'); D.scrollInsp(/3D/);`);
      await shot(n, { wait: 2500 });
    }],
    ['soundtrack', async (n) => { await E('M.run("soundtrack");'); await shot(n, { wait: 900 }); }],
    ['record-audio', async (n) => { await E('M.run("recordAudio");'); await shot(n, { wait: 1500 }); }],
    ['export-gif', async (n) => { await E('M.run("exportGif");'); await shot(n, { wait: 900 }); }],

    // ── animations, zoom, actions ──
    ['effect-options', async (n) => {
      await sample('smp-product-launch');
      await E('let i = D.findSlide((s) => s.animations.length > 1); if (i < 0) i = 1; D.goto(i); const a = M.store.slide.animations[0]; M.store.select([a.target]); await M.ui.showInspector("animate"); (await import("/js/editor/animPane.js")).effectOptionsDialog([a.id]);');
      await shot(n, { wait: 900 });
    }],
    ['zoom-summary', async (n) => { await E('M.run("zoomSummary");'); await shot(n, { wait: 900 }); }],
    ['action-settings', async (n) => {
      await E('D.goto(1); const e = M.store.slide.elements.find((x) => !x.placeholder && x.type === "shape") || M.store.slide.elements[0]; M.store.select([e.id]); M.run("actionSettings");');
      await shot(n, { wait: 900 });
    }],
    ['custom-shows', async (n) => { await E('M.run("customShows");'); await shot(n, { wait: 900 }); }],
    ['subtitles', async (n) => { await E('M.run("subtitleSettings");'); await shot(n, { wait: 900 }); }],
    ['present-online', async (n) => { await E('D.goto(0); M.run("presentLive");'); await shot(n, { wait: 1500 }); }],
    ['dynamic-background', async (n) => {
      await sample('smp-company-pitch');
      await E('D.goto(0); M.run("dynamicBackground"); M.store.select([]); await M.ui.showInspector("slide"); D.scrollInsp(/배경|Background/);');
      await shot(n, { wait: 1200 });
      await E('M.store.undo();');
    }],

    // ── co-authoring, versions, protection ──
    ['version-history', async (n) => {
      await sample('smp-quarterly-results');
      await E(`M.run('saveVersion'); await new Promise((r) => setTimeout(r, 400));
        D.goto(1); const e = M.store.slide.elements.find((x) => x.text); if (e) D.setLines(e.id, [D.L('2026년 4분기 실적', 'Q4 2026 results')]);
        M.run('saveVersion'); await new Promise((r) => setTimeout(r, 400)); M.run('versionHistory'); D.tallBottom();`);
      await shot(n, { wait: 1300 });
    }],
    ['info-window', async (n) => { await E('M.run("info");'); await shot(n, { wait: 1000 }); }],
    ['protect-password', async (n) => { await E('M.run("encrypt");'); await shot(n, { wait: 900 }); }],
    ['inspect-document', async (n) => { await E('M.run("inspectDoc");'); await shot(n, { wait: 1000 }); }],
    ['check-compat', async (n) => { await E('M.run("checkCompat");'); await shot(n, { wait: 1000 }); }],

    // ── file formats ──
    ['save-as-format', async (n) => { await E('M.run("saveAsFormat");'); await shot(n, { wait: 900 }); }],

    // ── proofing, language, accessibility, design suggestions ──
    ['spelling', async (n) => {
      await E(`await D.newDoc({ theme: 'basic-white' }); M.ops.setLayout('title-content');
        D.setLines(D.ph('title').id, ['Our recieve process']);
        D.setLines(D.ph('body').id, ['Every order is checkd twice', 'Shipping is definately free', 'Questions go to the help desk']);
        M.store.select([]); M.run('spelling');`);
      await shot(n, { wait: 1500 });
    }],
    ['word-count', async (n) => { await sample('smp-hangul-history'); await E('M.run("wordCount");'); await shot(n, { wait: 1000 }); }],
    ['translate', async (n) => { await E('M.run("translate");'); await shot(n, { wait: 900 }); }],
    ['accessibility', async (n) => { await sample('smp-design-workshop'); await E('M.run("accessibility"); D.tallBottom();'); await shot(n, { wait: 1300 }); }],
    ['design-ideas', async (n) => {
      await E(`await D.newDoc({ theme: 'corporate' }); M.ops.setLayout('title-content');
        D.setLines(D.ph('title').id, [D.L('새 고객 지원 체계', 'Our new customer support')]);
        D.setLines(D.ph('body').id, D.L('24시간 채팅 상담|첫 응답 5분 이내|전담 매니저 배정|만족도 조사 매월 공개', 'Chat support around the clock|First reply within 5 minutes|A dedicated manager for every account|Monthly satisfaction report').split('|'));
        M.store.select([]); M.run('designSuggest');`);
      await shot(n, { wait: 2200 });
    }],

    // ── welcome window, tables, charts, fill & line, Design tab, Draw tab ──
    ['welcome', async (n) => {
      // as at the first start: the start screen behind it, "Show this at startup" ticked
      await E('M.store.setDirty(false); await M.ui.showHome(true); M.settings.set("welcomeSeen", false); M.run("welcome");');
      await shot(n, { wait: 1200 });
      await E('M.settings.set("welcomeSeen", true); D.closeAll(); await M.ui.showHome(false);');
    }],
    ['table-styles', async (n) => {
      await E(`await D.newDoc({ theme: 'corporate' }); M.ops.setLayout('title-only'); D.setLines(D.ph('title').id, [D.L('분기별 판매 계획', 'Quarterly sales plan')]);
        const t = M.ops.insertTable(5, 4);
        const data = [[D.L('지역', 'Region'), 'Q1', 'Q2', 'Q3'], [D.L('서울', 'North'), '120', '135', '150'], [D.L('부산', 'South'), '80', '95', '110'], [D.L('대구', 'West'), '60', '72', '90'], [D.L('합계', 'Total'), '260', '302', '350']];
        M.ops.updateEl(t.id, 'table', (x) => { x.rows.forEach((r, ri) => r.cells.forEach((c, ci) => { const p = c.text.paragraphs[0]; p.runs = [{ ...(p.runs[0] || {}), text: data[ri][ci] }]; })); });
        M.store.select([t.id]); await M.ui.showInspector('format'); M.run('tblStyles');`);
      await shot(n, { wait: 1200 });
    }],
    ['table', async (n) => {
      await E(`D.select((e) => e.type === 'table'); await M.ui.showInspector('format');`);
      await sleep(700);
      await E(`const h = [...document.querySelectorAll('#inspector .insp-sec > h4')].find((x) => /^\\s*(표 디자인|Table Design)/i.test(x.textContent)); h?.scrollIntoView({ block: 'start' });`);
      await shot(n, { wait: 500 });
    }],
    ['chart-gallery', async (n) => { await sample('smp-quarterly-results'); await E('M.run("chartInsert");'); await shot(n, { wait: 1300 }); }],
    ['fill-line', async (n) => {
      await E(`await D.newDoc({ theme: 'ocean' }); M.ops.setLayout('blank');
        const a = M.ops.insertShape('roundRect', { x: 160, y: 170, w: 420, h: 300 });
        M.ops.updateEl(a.id, 'fill', (x) => { x.fill = { type: 'gradient', kind: 'linear', angle: 45, stops: [{ pos: 0, color: 'theme:accent1' }, { pos: 1, color: 'theme:accent3' }] }; x.line = { ...(x.line || {}), color: 'theme:accent2', width: 4 }; });
        M.store.select([a.id]); await M.ui.showInspector('format');
        await new Promise((r) => setTimeout(r, 400));
        document.querySelector('[data-testid=fl-fill-section]')?.scrollIntoView({ block: 'start' });`);
      await sleep(400);
      const r = await E('const b = document.querySelector("[data-testid=fl-fill-color]") || document.querySelector("[data-testid=fl-fill-section] .color-btn, [data-testid=fl-fill-section] button[data-color]"); if (!b) return null; b.scrollIntoView({ block: "center" }); const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 };');
      if (r) await p.click(r.x, r.y);
      await shot(n, { wait: 900 });
    }],
    ['design-colors', async (n) => {
      await sample('smp-company-pitch');
      await E('D.goto(1); D.menu("design"); await new Promise((r) => setTimeout(r, 300)); D.subMenu(D.L("색", "Colors"));');
      await shot(n, { wait: 900 });
    }],
    ['draw-bar', async (n) => {
      await E(`await D.newDoc({ theme: 'basic-white' }); M.ops.setLayout('title-only'); D.setLines(D.ph('title').id, [D.L('손으로 그린 계획', 'A hand-drawn plan')]); M.store.select([]); D.fit();
        const m = await import('/js/draw/drawMode.js'); if (!m.draw.open) m.setOpen(true);`);
      await sleep(400);
      const pen = async (i) => {
        const r = await E(`const b = document.querySelectorAll('#draw-bar [data-pen]')[${i}]; if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 };`);
        if (r) await p.click(r.x, r.y);
        await sleep(250);
      };
      const stroke = async (pts) => {
        const s = [];
        for (const [x, y] of pts) s.push(await E(`const r = document.getElementById('canvas-slide-host').getBoundingClientRect(); const z = M.canvas.zoom; return { x: r.left + ${x} * z, y: r.top + ${y} * z };`));
        const mv = (type, q, b) => p.send('Input.dispatchMouseEvent', { type, x: q.x, y: q.y, button: type === 'mouseMoved' && !b ? 'none' : 'left', buttons: b, clickCount: type === 'mouseMoved' ? 0 : 1 });
        await mv('mouseMoved', s[0], 0); await mv('mousePressed', s[0], 1);
        for (let i = 1; i < s.length; i++) { await mv('mouseMoved', s[i], 1); await sleep(5); }
        await mv('mouseReleased', s[s.length - 1], 0); await sleep(200);
      };
      const wave = (x0, y0, w, amp, n = 40) => Array.from({ length: n + 1 }, (_, i) => [x0 + (w * i) / n, y0 + Math.sin((i / n) * Math.PI * 3) * amp]);
      const circle = (cx, cy, r, n = 48) => Array.from({ length: n + 1 }, (_, i) => [cx + Math.cos((i / n) * Math.PI * 2.05) * r, cy + Math.sin((i / n) * Math.PI * 2.05) * r * 0.8]);
      await pen(0); await stroke(wave(160, 330, 520, 40));
      await pen(1); await stroke(circle(900, 380, 130));
      await pen(2); await stroke([[760, 560], [860, 600], [980, 590], [1100, 560]]);
      await pen(4); await stroke(wave(170, 470, 480, 6, 20));
      await E('M.store.select([]);');
      await shot(n, { wait: 700 });
      await E('const m = await import("/js/draw/drawMode.js"); m.setOpen(false);');
    }],

    // ───────────── tutorial ─────────────
    ['tut-01-start', async (n) => { await E('M.store.setDirty(false); await M.ui.showHome(true);'); await shot(n, { wait: 900 }); }],
    ['tut-02-new', async (n) => { await E('M.store.setDirty(false); await M.ui.showHome(false); M.store.setDirty(false); M.run("new");'); await sleep(500); await E('D.fit();'); await shot(n, { wait: 600 }); }],
    ['tut-03-title', async (n) => {
      await E(`D.setLines(D.ph('title').id, [D.L('우리 동네 숲 가꾸기', 'Growing Our Neighbourhood Forest')]);
        D.setLines(D.ph('subtitle').id, [D.L('주민 모임 발표 · 2026년 12월', 'Community meeting · December 2026')]);
        M.store.change('title', (d) => { d.title = D.L('우리 동네 숲 가꾸기', 'Growing Our Neighbourhood Forest'); });
        M.store.select([D.ph('title').id]);`);
      await shot(n, { wait: 600 });
    }],
    ['tut-04-new-slide', async (n) => { await E('M.ops.addSlide("title-content");'); await shot(n, { wait: 600 }); }],
    ['tut-05-bullets', async (n) => {
      await E(`D.setLines(D.ph('title').id, [D.L('왜 숲이 필요할까요?', 'Why do we need a forest?')]);
        D.setLines(D.ph('body').id, D.L('여름 기온을 2~3°C 낮춥니다|빗물을 머금어 홍수를 줄입니다|새와 곤충의 집이 됩니다|이웃이 함께 모이는 장소가 됩니다', 'It cools summer streets by 2–3 °C|It soaks up rain and reduces floods|It is a home for birds and insects|It gives neighbours a place to meet').split('|'));
        M.store.select([D.ph('body').id]); await M.ui.showInspector('format');`);
      await shot(n, { wait: 700 });
    }],
    ['tut-06-shape-picture', async (n) => {
      await E(`M.ops.updateEl(D.ph('body').id, 'w', (x) => { x.w = 640; });
        const id = await D.picture('forest.png');
        M.ops.updateEl(id, 'pic', (x) => { x.x = 760; x.y = 200; x.w = 420; x.h = 280; x.crop = { l: 0, t: 0, r: 0, b: 0 }; x.radius = 18; });
        const s = M.ops.insertShape('roundRect', { x: 800, y: 520, w: 340, h: 90 });
        M.ops.updateEl(s.id, 'txt', (x) => { x.name = 'Badge'; x.text = x.text || { paragraphs: [{ align: 'center', runs: [{ text: '' }] }], vAlign: 'middle' }; x.text.vAlign = 'middle'; x.text.paragraphs = [{ ...(x.text.paragraphs[0] || {}), align: 'center', runs: [{ text: D.L('나무 300그루 목표', 'Goal: 300 trees'), b: true, size: 24, color: '#ffffff' }] }]; });
        M.store.select([s.id]);`);
      await shot(n, { wait: 700 });
    }],
    ['tut-07-theme', async (n) => { await E('M.ops.setDeckTheme("forest"); M.store.select([]); await M.ui.showInspector("document");'); await shot(n, { wait: 800 }); }],
    ['tut-08-transform', async (n) => {
      await E(`M.ops.duplicateSlides();
        const b = M.store.slide.elements.find((e) => e.name === 'Badge');
        if (b) M.ops.updateEl(b.id, 'move', (x) => { x.x = 90; x.y = 560; x.w = 560; });
        M.ops.setSlideProp((x) => { x.transition.effect = 'transform'; x.transition.duration = 1; });
        M.store.select([]); await M.ui.showInspector('slide');
        setTimeout(() => [...document.querySelectorAll('#inspector .effect-item')].find((x) => /변형|Transform/.test(x.textContent))?.scrollIntoView({ block: 'center' }), 150);`);
      await shot(n, { wait: 800 });
    }],
    ['tut-09-animation', async (n) => {
      await E(`D.goto(1); const body = D.ph('body'); M.store.select([body.id]);
        M.ops.setSlideProp((s) => { s.animations = [{ id: 'a' + Date.now(), target: body.id, kind: 'entrance', effect: 'fly', start: 'click', duration: 0.6, delay: 0, direction: 'left', repeat: 1, byParagraph: true }]; });
        await M.ui.showInspector('animate'); setTimeout(() => document.querySelector('#inspector .anim-list')?.scrollIntoView(), 150);`);
      await shot(n, { wait: 800 });
    }],
    ['tut-10-notes', async (n) => {
      await E(`M.ops.setSlideProp((s) => { s.notes = D.L('여름 한낮 기온 이야기로 시작합니다.\\n숫자는 시청 자료(2025)입니다.\\n질문: 여러분 동네에서 가장 시원한 곳은 어디인가요?', 'Start with the hot-afternoon story.\\nThe numbers come from the city report (2025).\\nAsk: where is the coolest spot in your street?'); });
        M.ui.setBottomTab('notes'); M.ui.togglePanel('bottom', true); M.store.select([]);`);
      await shot(n, { wait: 700 });
    }],
    ['tut-11-show', async (n) => { await inlineShow(n, 'playStart', 0); }],
    ['tut-12-presenter', async (n) => { await E('D.goto(1);'); await presenter(n); }],
    ['tut-13-save', async (n) => { await E('D.menu("file");'); await shot(n, { wait: 600 }); }],
    ['tut-14-pdf', async (n) => { await E('window.ContextMenu?.hide?.(); M.run("exportPdf")'); await shot(n, { wait: 2500 }); }],   // File › Export › PDF… = the Export dialog (package exportdoc)
    ['tut-15-library', async (n) => { await E('const lib = await import("/js/db/library.js"); await lib.saveToLibrary({ quiet: true }); M.run("library");'); await shot(n, { wait: 1200 }); }],
    ['tut-16-ai', async (n) => {
      await E(`M.run('aiGenerate'); await new Promise((r) => setTimeout(r, 200)); const ta = document.querySelector('#ai-gen-overlay textarea'); if (ta) ta.value = D.L('도시 숲이 주는 다섯 가지 혜택', 'Five benefits of urban forests'); const inp = document.querySelector('#ai-gen-overlay input[type=text]'); if (inp) inp.value = D.L('동네 주민', 'local residents');`);
      await shot(n, { wait: 600 });
    }],
    // extra tutorial steps: image library, equation, Transform by word, Present Online (one deck, built step by step)
    ['tut-17-image-library', async (n) => {
      await E(`await D.newDoc({ theme: 'forest' }); M.ops.setLayout('title-only'); D.setLines(D.ph('title').id, [D.L('함께 심어요!', "Let's plant together!")]);
        M.store.change('title', (d) => { d.title = D.L('우리 동네 숲 가꾸기 — 더 해 보기', 'Growing Our Neighbourhood Forest — more'); });
        const dock = await import('/js/imglib/dock.js'); const cat = await import('/js/imglib/catalog.js');
        await dock.focusImageLibrary();
        const t1 = await D.pick(D.L('나무', 'tree')); if (t1) dock.insertItem(t1, { x: 470, y: 430 });
        const t2 = await D.pick(D.L('새', 'bird')); if (t2) dock.insertItem(t2, { x: 830, y: 400 });
        D.clSearch(''); dock.setCategory('nature');
        await new Promise((r) => setTimeout(r, 800)); await M.ui.showInspector('format');
        const sel = M.store.selected()[0]; document.activeElement?.blur?.();`);
      await shot(n, { wait: 1200 });
    }],
    ['tut-18-equation', async (n) => {
      await E(`M.ops.addSlide('title-only'); D.setLines(D.ph('title').id, [D.L('나무 한 그루가 흡수하는 탄소', 'Carbon taken up by one tree')]);
        const m = await import('/js/editor/equationEditor.js');
        // an accent colour: the editor's preview box is white, the Forest theme's text colour is too light for it
        const el = m.insertEquation('C=\\\\sum_{t=1}^{n} 0.5\\\\,B_t', { color: 'theme:accent1' });
        M.store.select([]); m.openEquationEditor(el || null, el ? null : 'C=\\\\sum_{t=1}^{n} 0.5\\\\,B_t');`);
      await shot(n, { wait: 1000 });
    }],
    ['tut-19-transform-words', async (n) => {
      await E(`D.closeAll(); M.ops.addSlide('title-only'); D.setLines(D.ph('title').id, [D.L('숲은 도시를 시원하게 합니다', 'Forests keep the city cool')]);
        M.ops.duplicateSlides(); D.setLines(D.ph('title').id, [D.L('숲은 우리 동네를 시원하게 합니다', 'Forests keep our street cool')]);
        M.ops.setSlideProp((x) => { x.transition.effect = 'transform'; x.transition.direction = 'words'; x.transition.duration = 1.2; });
        M.store.select([]); await M.ui.showInspector('slide');
        setTimeout(() => [...document.querySelectorAll('#inspector .effect-item')].find((x) => /변형|Transform/.test(x.textContent))?.scrollIntoView({ block: 'center' }), 200);`);
      await shot(n, { wait: 1000 });
    }],
    ['tut-20-live', async (n) => { await E('D.goto(0); M.run("presentLive");'); await shot(n, { wait: 1500 }); }],
  ];
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
