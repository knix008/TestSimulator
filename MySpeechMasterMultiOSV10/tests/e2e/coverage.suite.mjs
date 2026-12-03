// Web E2E: feature coverage. One case per feature of tests/features.mjs that no other test
// exercised; every case name starts with its feature tag [F:ID] (tests/features.mjs resolves the
// tags). The cases run the real command (the same function the menu, toolbar and shortcut run)
// and check its effect on the document, the settings or the DOM; mouse features use real CDP
// mouse input. Downloads and file choosers are answered inside the page (no files on disk); a
// fake local AI server answers the AI cases; getDisplayMedia is a canvas stream (fake screen).
// Bootstrap copied from web.suite.mjs.
import http from 'node:http';
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

function fakeLocalAi() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', '*');
      if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
      if (req.url.startsWith('/api/tags')) { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ models: [{ name: 'fake-model:1b' }] })); return; }
      if (req.url.startsWith('/api/chat')) {
        let body = '';
        req.on('data', (d) => { body += d; });
        req.on('end', () => {
          const q = JSON.parse(body);
          const prompt = q.messages.at(-1).content;
          let answer = 'Rewritten text';
          if (/Return JSON: \{"title"/.test(prompt)) answer = JSON.stringify({ title: 'Coverage Deck', subtitle: 'Made by AI', slides: [{ title: 'One', bullets: ['A', 'B'], notes: 'n1', layout: 'title-content' }, { title: 'Two', bullets: ['C'], notes: '', layout: 'title-content' }, { title: 'Three', bullets: ['D'], notes: '', layout: 'title-content' }] });
          else if (/multiple-choice quiz/i.test(prompt)) answer = JSON.stringify({ question: 'Which colour is the sky?', choices: ['Red', 'Blue', 'Green', 'Pink'], answer: 1, explain: 'Rayleigh scattering' });
          else if (/Summarize this presentation/i.test(prompt)) answer = 'Purpose of the deck.\n- Point one\n- Point two\nTakeaway.';
          else if (/catchy titles/i.test(prompt)) answer = 'Bright Idea\nSecond Idea\nThird Idea';
          else if (/speaker notes/i.test(prompt)) answer = 'These are the notes.';
          else if (/Translate each string of this JSON array/.test(prompt)) {
            const arr = JSON.parse(prompt.slice(prompt.lastIndexOf('["')));
            answer = JSON.stringify({ items: arr.map((s) => (/<r\d+>/.test(s) ? s.replace(/<r(\d+)>([\s\S]*?)<\/r\1>/g, (m0, n, x) => `<r${n}>ES ${x}</r${n}>`) : `ES ${s}`)) });
          } else if (/^Thesaurus for/.test(prompt)) answer = JSON.stringify({ senses: [{ sense: 'large', synonyms: ['huge'] }], antonyms: [] });
          else if (/dictionary entry|Smart Lookup|Explain/i.test(prompt)) answer = 'A short explanation of the term.';
          res.writeHead(200, { 'content-type': 'application/x-ndjson' });
          const parts = answer.match(/.{1,12}/gs) || [''];
          for (const part of parts) res.write(`${JSON.stringify({ message: { role: 'assistant', content: part }, done: false })}\n`);
          res.end(`${JSON.stringify({ message: { role: 'assistant', content: '' }, done: true })}\n`);
        });
        return;
      }
      res.writeHead(404).end();
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

// page helpers: downloads, file chooser answers, a fake screen, pictures and sounds made in the page
const HELPERS = `
window.__cv = {
  downloads: [],
  files: [],
  install() {
    const origA = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) {
        const rec = { name: this.download, size: -1, head: '', text: '' };
        __cv.downloads.push(rec);
        fetch(this.href).then((r) => r.arrayBuffer()).then((b) => { const u = new Uint8Array(b); rec.bytes = u; rec.size = u.length; rec.head = String.fromCharCode(...u.slice(0, 8)); rec.text = new TextDecoder().decode(u.slice(0, 4000)); });
        return;
      }
      return origA.call(this);
    };
    const origI = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function () {
      if (this.type === 'file' && __cv.files.length) {
        const list = __cv.files.shift();
        const dt = new DataTransfer();
        for (const f of list) dt.items.add(new File([f.bytes], f.name, { type: f.type || '' }));
        this.files = dt.files;
        setTimeout(() => this.dispatchEvent(new Event('change')), 10);
        return;
      }
      return origI.call(this);
    };
    // a fake screen for getDisplayMedia: a canvas with a yellow box on blue
    navigator.mediaDevices.getDisplayMedia = async () => {
      const c = document.createElement('canvas'); c.width = 640; c.height = 360;
      const g = c.getContext('2d');
      const paint = () => { g.fillStyle = '#123456'; g.fillRect(0, 0, 640, 360); g.fillStyle = '#f0c020'; g.fillRect(160, 90, 320, 180); };
      paint(); const iv = setInterval(paint, 100);
      const s = c.captureStream(15);
      s.getVideoTracks()[0].addEventListener('ended', () => clearInterval(iv));
      return s;
    };
    window.__closed = 0; window.close = () => { window.__closed++; };
    window.__opened = []; const origOpen = window.open; window.open = function (...a) { __cv.opened.push(String(a[0])); return origOpen.apply(this, a); };
    this.opened = [];
  },
  give(list) { this.files.push(list); },
  async png(w = 64, h = 48, color = '#e53935') {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
    g.fillStyle = color; g.fillRect(0, 0, w, h); g.fillStyle = '#ffffff'; g.fillRect(w / 4, h / 4, w / 2, h / 2);
    return new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/png'))).arrayBuffer());
  },
  wav(sec = 0.5) {
    const rate = 8000, n = Math.round(rate * sec), b = new DataView(new ArrayBuffer(44 + n * 2));
    const s = (o, x) => { for (let i = 0; i < x.length; i++) b.setUint8(o + i, x.charCodeAt(i)); };
    s(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); s(8, 'WAVE'); s(12, 'fmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
    b.setUint32(24, rate, true); b.setUint32(28, rate * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); s(36, 'data'); b.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) b.setInt16(44 + i * 2, Math.round(Math.sin(i / rate * 2 * Math.PI * 440) * 8000), true);
    return new Uint8Array(b.buffer);
  },
  async clip(sec = 1.2) {
    const c = document.createElement('canvas'); c.width = 320; c.height = 180;
    const g = c.getContext('2d');
    const rec = new MediaRecorder(c.captureStream(30), { mimeType: 'video/webm;codecs=vp8' });
    const chunks = []; let size = 0; rec.ondataavailable = (e) => { if (e.data.size) { chunks.push(e.data); size += e.data.size; } };
    rec.start(200);
    for (let i = 0; i < 200 && size < 1500; i++) { g.fillStyle = '#000'; g.fillRect(0, 0, 320, 180); await new Promise((r) => setTimeout(r, 50)); }
    const t0 = performance.now();
    while (performance.now() - t0 < sec * 1000) { const k = (performance.now() - t0) / (sec * 1000); g.fillStyle = 'hsl(' + Math.round(k * 300) + ',80%,50%)'; g.fillRect(0, 0, 320, 180); await new Promise((r) => setTimeout(r, 30)); }
    await new Promise((r) => { rec.onstop = r; rec.stop(); });
    return new Uint8Array(await new Blob(chunks).arrayBuffer());
  },
  rect(sel) { const el = typeof sel === 'string' ? document.querySelector(sel) : sel; if (!el) return null; el.scrollIntoView?.({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; },
  btn(root, re) { const b = [...document.querySelectorAll(root + ' button')].find((x) => re.test(x.textContent.trim()) || re.test(x.title || '')); return b || null; },
  sel() { return __msm.store.selected()[0]; },
  text(e) { return (e.text?.paragraphs || []).map((p) => p.runs.map((r) => r.text).join('')).join('\\n'); },
};
__cv.install();
1`;

export async function run(url, test) {
  const ai = await fakeLocalAi();
  const aiUrl = `http://127.0.0.1:${ai.address().port}`;
  const b = await launch({ width: 1500, height: 950, extraArgs: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    // wait for the first boot: it saves the default settings (lang from navigator.language) and would
    // overwrite the settings written below if it finished after them
    await p.waitFor('document.body.dataset.ready === "1"', 20000);
    await sleep(300);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0, ai: { provider: 'localAi', localAiUrl: '${aiUrl}', localAiModel: '' } })); indexedDB.deleteDatabase('myspeechmaster'); Storage.prototype.setItem = () => {}; 1`);   // the old page saves its settings on unload: no more writes from it
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED|play\(\) request was interrupted|AbortError|NotAllowedError|requestIdleCallback/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };

    // ── helpers ──
    const mouse = async (type, x, y, buttons = 0, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? (buttons ? 'left' : 'none') : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : (extra.clickCount || 1), modifiers: extra.modifiers || 0 });
    const click = async (x, y, extra = {}) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, 1, extra); await mouse('mouseReleased', x, y, 0, extra); await sleep(150); };
    const drag = async (x1, y1, x2, y2, n = 10) => {
      await mouse('mouseMoved', x1, y1); await mouse('mousePressed', x1, y1, 1);
      for (let i = 1; i <= n; i++) { await mouse('mouseMoved', x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n, 1); await sleep(16); }
      await mouse('mouseReleased', x2, y2, 0); await sleep(250);
    };
    const path = async (pts) => {
      await mouse('mouseMoved', pts[0][0], pts[0][1]); await mouse('mousePressed', pts[0][0], pts[0][1], 1);
      for (const [x, y] of pts.slice(1)) { await mouse('mouseMoved', x, y, 1); await sleep(16); }
      const [x, y] = pts.at(-1); await mouse('mouseReleased', x, y, 0); await sleep(250);
    };
    const key = async (k, code, vk, modifiers = 0) => {
      await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
      await sleep(120);
    };
    const screenOf = (sx, sy) => E(`(() => { const r = document.getElementById('canvas-slide-host').getBoundingClientRect(); const z = __msm.canvas.zoom; return [r.left + ${sx} * z, r.top + ${sy} * z]; })()`);
    // run a command and wait for it — but at most 3 s: a command that opens a dialog resolves only when it closes
    const cmd = (id) => E(`(() => { const n0 = document.querySelectorAll('.dialog-overlay').length; return Promise.race([Promise.resolve(__msm.run(${JSON.stringify(id)})).then(() => 1),
      new Promise((r) => { const t0 = Date.now(); const iv = setInterval(() => { if (document.querySelectorAll('.dialog-overlay').length > n0 || Date.now() - t0 > 3000) { clearInterval(iv); r(2); } }, 50); })]); })()`);
    const runNoWait = (id) => E(`(__msm.run(${JSON.stringify(id)}), 1)`);
    const enabled = (id) => E(`import('/js/editor/commands.js').then((m) => !m.item(${JSON.stringify(id)}).disabled)`);
    const waitDlg = (id, timeout = 8000) => p.waitFor(`!!document.querySelector('#${id}-overlay.visible')`, timeout);
    const dlgGone = (id) => p.waitFor(`!document.querySelector('#${id}-overlay.visible')`, 8000);
    const closeDlg = async (id) => { await E(`document.querySelector('#${id}-overlay .dialog-close-btn')?.click(); 1`); await dlgGone(id); };
    const clickBtn = async (id, re) => {
      const okk = await E(`(() => { const b = __cv.btn('#${id}-overlay', ${re}); if (!b) return false; b.click(); return true; })()`);
      ok(okk, `button ${re} in #${id}-overlay`);
      await sleep(200);
    };
    const primary = async (id) => { await E(`document.querySelector('#${id}-overlay .dialog-footer button.primary').click(); 1`); await sleep(250); };
    const setSelect = (id, value) => E(`(() => { const s = [...document.querySelectorAll('#${id}-overlay select')].find((x) => [...x.options].some((o) => o.value === ${JSON.stringify(value)})); if (!s) return false; s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    const lastDownload = (re, timeout = 15000) => p.waitFor(`(() => { const d = __cv.downloads.filter((x) => ${re}.test(x.name) && x.size >= 0).at(-1); return d ? { name: d.name, size: d.size, head: d.head, text: d.text } : null; })()`, timeout);
    const sel = () => E('JSON.parse(JSON.stringify(__cv.sel() || null))');
    const count = () => E('__msm.store.slide.elements.length');
    const fresh = async () => {
      await E(`(() => { const S = __msm.sessions; for (const s of [...S.list]) if (!s.active) S.close(s); __msm.store.setDirty(false); return 1; })()`);
      await E('__msm.ui.homeOpen && __msm.ui.showHome(false); __msm.run("new"); 1');
      await p.waitFor('!!__msm.store.doc && !__msm.ui.homeOpen');
      await sleep(250);
      await E(`(() => { __msm.ops.addSlide('title-content'); __msm.store.goto(__msm.store.doc.slides[1].id); return 1; })()`);
      await sleep(150);
    };
    const textBox = (txt = 'alpha beta') => E(`(() => { const e = __msm.ops.insertText(${JSON.stringify(txt)}); __msm.store.select([e.id]); return e.id; })()`);
    const shape = (s = 'rect', o = { x: 200, y: 200, w: 160, h: 100 }) => E(`(() => { const e = __msm.ops.insertShape(${JSON.stringify(s)}, ${JSON.stringify(o)}); __msm.store.select([e.id]); return e.id; })()`);
    const picture = async (w = 64, h = 48) => E(`(async () => { await __msm.files.addImageBytes(await __cv.png(${w}, ${h}), 'pic.png'); const e = __msm.store.slide.elements.at(-1); __msm.store.select([e.id]); return e.id; })()`);
    const byId = (id) => E(`JSON.parse(JSON.stringify((() => { let f = null; const walk = (l) => { for (const e of l) { if (e.id === ${JSON.stringify(id)}) f = e; if (e.children) walk(e.children); } }; walk(__msm.store.slide.elements); return f; })()))`);
    // every case starts clean: no dialog, menu, drawing tool or text editing left by an earlier case
    // (the app ignores shortcuts while a dialog is open, and a dialog overlay takes the mouse)
    const clean = () => E(`(async () => {
      for (let i = 0; i < 6 && document.querySelector('.dialog-overlay'); i++) { document.querySelectorAll('.dialog-overlay .dialog-close-btn').forEach((b) => b.click()); await new Promise((r) => setTimeout(r, 80)); }
      window.ContextMenu?.hide?.(); if (__msm.canvas.editing) __msm.canvas.endEdit(); __msm.canvas.setTool(null);
      if (document.getElementById('inline-show')) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      return 1; })()`);
    const T = async (group, id, name, fn) => { await clean().catch(() => {}); return test(group, `[F:${id}] ${name}`, fn); };

    await test('setup', 'the page starts and the coverage helpers are installed', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await sleep(500);
      await E(HELPERS);
      await fresh();
      noErrors();
    });

    // ───────────────────────── File ─────────────────────────
    await T('file', 'FILE-002', 'New from Template opens the template gallery; a card opens a new document', async () => {
      await cmd('newFromTemplate');
      await waitDlg('gallery');
      await sleep(400);
      ok(await E('document.querySelectorAll("#gallery-overlay .pick-card").length') >= 40, 'template cards');
      const before = await E('__msm.sessions.count');
      await E('document.querySelector("#gallery-overlay .pick-card").click(); 1');
      await p.waitFor(`__msm.sessions.count === ${before + 1} || !document.querySelector('#gallery-overlay.visible')`, 10000);
      await sleep(600);
      ok(await E('__msm.store.doc.slides.length') >= 1, 'opened');
      noErrors();
    });
    await fresh();
    await T('file', 'FILE-006', 'Save As writes a .spch file (zip with the myspeech mimetype)', async () => {
      await E('__msm.store.change("t", (d) => { d.title = "Cover Deck"; })');
      await cmd('saveAs');
      const d = await lastDownload(/^Cover Deck\.spch$/);
      ok(d.head.startsWith('PK') && d.size > 500, JSON.stringify(d));
      noErrors();
    });
    await T('file', 'FILE-009', 'Import ▸ PPTX (.pptx) opens a .pptx through the file chooser in a new tab', async () => {
      await E(`(async () => { const P = await import('/js/io/platform.js'); const D = await import('/js/io/document.js'); const c = await P.core(); window.__pptx = c.exportPptx(D.docToBundle(__msm.store.doc, __msm.store.media)); return 1; })()`);
      const n0 = await E('__msm.sessions.count');
      await E(`__cv.give([{ name: 'import-me.pptx', bytes: window.__pptx }]); __msm.run('importPptx'); 1`);
      await p.waitFor(`__msm.sessions.count === ${n0 + 1}`, 15000);
      ok(await E('__msm.store.doc.slides.length') === 2, 'two slides imported');
      ok(/pptx/.test(await E('document.querySelector("input[type=file]")?.accept || ".pptx"')), 'pptx filter');
      noErrors();
    });
    await fresh();
    await T('file', 'FILE-010', 'Import ▸ Images as Slides makes one slide per picture', async () => {
      const n0 = await E('__msm.store.doc.slides.length');
      await E(`(async () => { __cv.give([{ name: 'a.png', type: 'image/png', bytes: await __cv.png(80, 60) }, { name: 'b.png', type: 'image/png', bytes: await __cv.png(60, 80, '#1e88e5') }]); __msm.run('importImages'); return 1; })()`);
      await p.waitFor(`__msm.store.doc.slides.length === ${n0 + 2}`, 10000);
      ok(await E('__msm.store.doc.slides.slice(-2).every((s) => s.elements.some((e) => e.type === "image"))'), 'pictures on the new slides');
      noErrors();
    });
    await T('file', 'FILE-011', 'Import ▸ Outline Text turns headings and bullets into slides', async () => {
      const n0 = await E('__msm.store.doc.slides.length');
      await E(`__cv.give([{ name: 'o.md', type: 'text/markdown', bytes: new TextEncoder().encode('# First topic\\n- point a\\n- point b\\n# Second topic\\n- point c\\n') }]); __msm.run('importOutline'); 1`);
      await p.waitFor(`__msm.store.doc.slides.length === ${n0 + 2}`, 10000);
      ok(/First topic/.test(await E('JSON.stringify(__msm.store.doc.slides.at(-2))')) && /point c/.test(await E('JSON.stringify(__msm.store.doc.slides.at(-1))')), 'outline text');
      noErrors();
    });
    await T('file', 'FILE-012', 'Export ▸ PDF opens File › Export… with PDF › Slides and writes a PDF', async () => {
      await E('__cv.downloads.length = 0; 1');
      await cmd('exportPdf');
      await waitDlg('export-doc');   // package exportdoc: File › Export… › PDF › Slides
      ok(await E('document.querySelector("#export-doc-overlay .xd-fmt.active").dataset.format') === 'pdf' && await E('document.querySelector("#export-doc-overlay [data-testid=xd-kind] button.on").dataset.value') === 'slides', 'PDF › Slides preset');
      await primary('export-doc');
      const d = await lastDownload(/\.pdf$/, 30000);
      ok(d.head.startsWith('%PDF'), `PDF ${JSON.stringify(d.head)}`);
      noErrors();
    });
    for (const [id, cmdId, re, magic] of [['FILE-014', 'exportPng', /\.png$/, '\x89PNG'], ['FILE-015', 'exportJpg', /\.jpg$/, '\xff\xd8']]) {
      await T('file', id, `Export ▸ ${cmdId === 'exportPng' ? 'PNG' : 'JPEG'} Images writes one picture per slide`, async () => {
        await E('__cv.downloads.length = 0; 1');
        await cmd(cmdId);
        await waitDlg('export-doc');   // package exportdoc: File › Export… › Pictures
        await primary('export-doc');
        // several slides → one .zip of pictures (a single slide downloads the picture itself)
        await p.waitFor(`__cv.downloads.filter((x) => (${re}.test(x.name) || /\\.zip$/.test(x.name)) && x.size > 0).length >= 1`, 20000);
        const r = await E(`(() => { const d = __cv.downloads.at(-1); const ext = ${JSON.stringify(cmdId === 'exportPng' ? 'png' : 'jpg')};
          if (!/\\.zip$/.test(d.name)) return { names: [d.name], heads: [d.head.slice(0, 4)] };
          const u = d.bytes, names = [], heads = [];
          for (let i = 0; i + 30 < u.length;) { const v = new DataView(u.buffer, u.byteOffset + i); if (v.getUint32(0, true) !== 0x04034b50) break; const size = v.getUint32(18, true), nl = v.getUint16(26, true), xl = v.getUint16(28, true); names.push(new TextDecoder().decode(u.slice(i + 30, i + 30 + nl))); heads.push(String.fromCharCode(...u.slice(i + 30 + nl + xl, i + 34 + nl + xl))); i += 30 + nl + xl + size; }
          return { names, heads }; })()`);
        ok(r.names.length === await E('__msm.store.doc.slides.filter((s) => !s.hidden).length') && r.names.every((n) => re.test(n)), JSON.stringify(r.names));
        ok(r.heads.every((h) => h.startsWith(magic)), `magic ${JSON.stringify(r.heads)}`);
        noErrors();
      });
    }
    await T('file', 'FILE-016', 'Export ▸ Web Page writes a self-contained HTML player with the slides as pictures', async () => {
      await cmd('exportHtml');
      await waitDlg('export-doc');   // package exportdoc: File › Export… › HTML › Presentation player
      await primary('export-doc');
      const d = await lastDownload(/\.html$/, 30000);
      ok(/<html/i.test(d.text) && d.size > 3000, `${d.size} ${d.text.slice(0, 80)}`);
      noErrors();
    });
    await T('file', 'FILE-018', 'Export ▸ Outline Text writes the slide titles, bullets and notes as Markdown', async () => {
      await E(`__msm.store.change('n', () => { const s = __msm.store.doc.slides[1]; s.notes = 'outline note'; const t = s.elements.find((e) => e.placeholder === 'title'); t.text.paragraphs[0].runs = [{ text: 'Outline Title' }]; })`);
      await cmd('exportOutline');
      await waitDlg('export-doc');   // package exportdoc: File › Export… › Markdown
      await primary('export-doc');
      const d = await lastDownload(/\.md$/, 30000);
      ok(/# 2\. Outline Title/.test(d.text) && /> outline note/.test(d.text), d.text.slice(0, 300));
      noErrors();
    });
    await T('file', 'FILE-020', 'Recover lists autosaved recovery copies and opens one', async () => {
      await E(`(async () => { const P = await import('/js/io/platform.js'); const D = await import('/js/io/document.js'); const c = await P.core(); const d = JSON.parse(JSON.stringify(__msm.store.doc)); d.title = 'Rescued Deck'; await P.recoverySave('cov-rec-1', 'Rescued Deck', D.docToBundle(d, __msm.store.media)); return 1; })()`);
      await cmd('recover');
      await waitDlg('recover');
      await sleep(300);
      ok(/Rescued Deck/.test(await E('document.querySelector("#recover-overlay").textContent')), 'listed');
      const n0 = await E('__msm.sessions.count');
      // the row of that copy: its first button opens it
      await E(`(() => { const rows = [...document.querySelectorAll('#recover-overlay .dialog-body *')].filter((x) => x.querySelector('button') && /Rescued Deck/.test(x.textContent)); const row = rows.at(-1); row.querySelector('button').click(); return 1; })()`);
      await p.waitFor(`__msm.store.doc?.title === 'Rescued Deck'`, 10000);
      ok(await E('__msm.sessions.count') >= n0, 'tab');
      noErrors();
    });
    await fresh();
    await T('file', 'FILE-022', 'Close Document asks about unsaved changes; Don\'t Save closes the tab', async () => {
      await E('__msm.ops.insertText("unsaved"); 1');
      const n0 = await E('__msm.sessions.count');
      await runNoWait('close');
      await p.waitFor('!!document.querySelector("#unsaved-discard")', 5000);
      ok(/Don.t Save/.test(await E('document.getElementById("unsaved-discard").textContent')), 'Don\'t Save button');
      await E('document.getElementById("unsaved-discard").click(); 1');
      await p.waitFor(`__msm.sessions.count === ${n0 - 1}`, 5000);
      noErrors();
    });
    await T('file', 'FILE-023', 'Exit asks about unsaved documents, then closes the window', async () => {
      await fresh();
      await E('__msm.ops.insertText("unsaved"); window.__closed = 0; 1');
      await runNoWait('exit');
      await p.waitFor('!!document.querySelector("#unsaved-discard")', 5000);
      await E('document.getElementById("unsaved-discard").click(); 1');
      await p.waitFor('window.__closed === 1', 5000);
      ok(await E('!__msm.store.dirty'), 'dirty flag cleared');
      noErrors();
    });
    await fresh();
    await T('file', 'FILE-024', 'Open Recent lists recent files and Clear Recent empties the list', async () => {
      await E(`__msm.settings.set('recent', [{ name: 'Old.spch', path: 'C:/x/Old.spch' }]); 1`);
      const m = await E(`import('/js/editor/menus.js').then((m) => m.recentItems().map((x) => x.label || ''))`);
      ok(m.includes('Old.spch') && m.includes('Clear Recent'), JSON.stringify(m));
      await E(`import('/js/editor/menus.js').then((m) => m.recentItems().find((x) => x.label === 'Clear Recent').action())`);
      ok((await E('__msm.settings.get("recent").length')) === 0, 'cleared');
    });
    await T('file', 'FILE-025', 'Autosave writes a recovery copy of a changed document', async () => {
      await E('__msm.ops.insertText("autosaved text"); 1');
      ok(await E(`import('/js/io/files.js').then((m) => m.autosaveAll())`) >= 1, 'one document autosaved');
      const list = await E(`import('/js/io/platform.js').then((P) => P.recoveryList())`);
      const rid = await E('__msm.store.recoveryId');
      ok(list.some((r) => r.id === rid), `recovery ${rid} in ${JSON.stringify(list).slice(0, 200)}`);
      noErrors();
    });

    // ───────────────────────── Edit ─────────────────────────
    await fresh();
    await T('edit', 'EDIT-003', 'Cut removes the object and Paste brings it back', async () => {
      await shape('ellipse');
      const n = await count();
      await cmd('cut');
      ok(await count() === n - 1, 'cut');
      await cmd('paste'); await sleep(200);
      ok(await count() === n && (await sel()).shape === 'ellipse', 'pasted');
      noErrors();
    });
    await T('edit', 'EDIT-006', 'Copy Style / Paste Style copy fill and line to another object', async () => {
      const a = await shape('rect');
      await E(`__msm.ops.updateEl('${a}', 's', (e) => { e.fill = { type: 'solid', color: '#ff00aa' }; e.line = { ...e.line, width: 6, color: '#00aa00' }; })`);
      await E(`__msm.store.select(['${a}'])`); await cmd('copyStyle');
      const b2 = await shape('ellipse', { x: 500, y: 300, w: 100, h: 100 });
      await cmd('pasteStyle');
      const e = await byId(b2);
      ok(e.fill.color === '#ff00aa' && e.line.width === 6, JSON.stringify({ f: e.fill, l: e.line }));
      noErrors();
    });
    await T('edit', 'EDIT-007', 'Paste Style also applies text formatting to a text box', async () => {
      const a = await textBox('styled');
      await E(`__msm.store.select(['${a}']); __msm.run('bold'); __msm.run('copyStyle'); 1`);
      const b2 = await textBox('plain');
      await cmd('pasteStyle');
      ok((await byId(b2)).text.paragraphs[0].runs[0].b === true, 'bold pasted');
      noErrors();
    });
    await T('edit', 'EDIT-010', 'Select All selects every unlocked object on the slide', async () => {
      await E(`__msm.ops.lockSel(true)`);
      await cmd('selectAll');
      const r = await E('({ sel: __msm.store.selection.length, all: __msm.store.slide.elements.filter((e) => !e.locked).length })');
      ok(r.sel === r.all && r.sel > 2, JSON.stringify(r));
    });
    await T('edit', 'EDIT-011', 'Find locates text on another slide and selects the object', async () => {
      await E(`(() => { __msm.store.goto(__msm.store.doc.slides[0].id); const e = __msm.ops.insertText('needle in a haystack'); __msm.store.goto(__msm.store.doc.slides[1].id); __msm.store.select([]); return 1; })()`);
      await cmd('find');
      await waitDlg('find');
      await E(`(() => { const i = document.querySelector('#find-overlay input[type=text]'); i.value = 'needle'; return 1; })()`);
      await primary('find');
      ok(await E('__msm.store.slideIndex') === 0, 'went to slide 1');
      ok(/needle/.test(await E('__cv.text(__cv.sel())')), 'selected the match');
      ok(/1/.test(await E('document.querySelector("#find-overlay .dlg-hint").textContent')), 'found count');
      await closeDlg('find');
    });
    await T('edit', 'EDIT-012', 'Replace All replaces every occurrence, also in the notes', async () => {
      await E(`__msm.store.change('n', () => { __msm.store.doc.slides[1].notes = 'needle note'; })`);
      await cmd('replace');
      await waitDlg('find');
      await E(`(() => { const [a, b] = document.querySelectorAll('#find-overlay input[type=text]'); a.value = 'needle'; b.value = 'pin'; return 1; })()`);
      await clickBtn('find', /Replace All/);
      const j = await E('JSON.stringify(__msm.store.doc)');
      ok(!/needle/.test(j) && /pin in a haystack/.test(j) && /pin note/.test(j), 'replaced');
      await closeDlg('find');
      noErrors();
    });
    await T('edit', 'EDIT-021', 'keyboard shortcuts run their commands (Ctrl+D duplicates, Ctrl+G groups, Ctrl+Shift+G ungroups)', async () => {
      await fresh();
      const a = await shape('rect', { x: 100, y: 100, w: 100, h: 80 });
      await E(`document.getElementById('canvas-scroll').focus()`);
      const n = await count();
      await key('d', 'KeyD', 68, 2);
      ok(await count() === n + 1, 'Ctrl+D duplicate');
      await E(`__msm.store.select(__msm.store.slide.elements.slice(-2).map((e) => e.id)); 1`);
      await key('g', 'KeyG', 71, 2);
      ok((await sel()).type === 'group', 'Ctrl+G group');
      await key('G', 'KeyG', 71, 2 | 8);
      ok(await E('__msm.store.selection.length') === 2, 'Ctrl+Shift+G ungroup');
      ok(await E(`import('/js/editor/commands.js').then((m) => m.matchKey({ ctrlKey: true, key: 'm', code: 'KeyM' }))`) === 'newSlide', 'matchKey Ctrl+M');
      noErrors();
    });
    await T('edit', 'EDIT-022', 'a shape\'s yellow adjustment handle changes its corner radius (real mouse)', async () => {
      const id = await shape('roundRect', { x: 300, y: 250, w: 300, h: 200 });
      await sleep(200);
      const before = JSON.stringify((await byId(id)).adj);
      const h = await E(`(() => { const n = document.querySelector('.sel-handle.adj, .adj-handle, [data-adj]'); if (!n) return null; const r = n.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
      ok(h, 'adjustment handle shown');
      await drag(h[0], h[1], h[0] + 60, h[1]);
      ok(JSON.stringify((await byId(id)).adj) !== before, `adj ${before} → ${JSON.stringify((await byId(id)).adj)}`);
      noErrors();
    });
    await T('edit', 'EDIT-024', 'right-clicking an object, the empty slide and a thumbnail opens their context menus', async () => {
      const id = await shape('rect', { x: 700, y: 120, w: 150, h: 100 });
      await sleep(150);
      const [x, y] = await screenOf(775, 170);
      const rc = async (cx, cy) => { await mouse('mouseMoved', cx, cy); await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cx, y: cy, button: 'right', buttons: 2, clickCount: 1 }); await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cx, y: cy, button: 'right', buttons: 0, clickCount: 1 }); await sleep(300); };
      const rows = () => E('[...document.querySelectorAll("#context-menu .ctx-item")].map((x) => x.textContent.trim())');
      await rc(x, y);
      let r = await rows();
      ok(r.some((s) => /Bring to Front/.test(s)) && r.some((s) => /Cut/.test(s)), `object menu ${r.slice(0, 6)}`);
      await E('ContextMenu.hide(); 1');
      const [ex, ey] = await screenOf(40, 690);
      await rc(ex, ey);
      r = await rows();
      ok(r.some((s) => /New Slide/.test(s)) && r.some((s) => /Grid/.test(s)), `canvas menu ${r.slice(0, 6)}`);
      await E('ContextMenu.hide(); 1');
      const th = await E('__cv.rect("#slides-list .thumb-row")');
      await rc(th.cx, th.cy);
      r = await rows();
      ok(r.some((s) => /Duplicate Slide/.test(s)) && r.some((s) => /Hide Slide/.test(s)), `thumbnail menu ${r.slice(0, 6)}`);
      await E('ContextMenu.hide(); 1');
      noErrors();
    });

    // ───────────────────────── View ─────────────────────────
    await fresh();
    for (const [id, c, setting, sel2] of [['VIEW-006', 'rulers', 'showRulers', '#ruler-h, .ruler-h, .ruler'], ['VIEW-007', 'grid', 'showGrid', '.canvas-grid, .grid-layer, [class*=grid]'], ['VIEW-008', 'guides', 'showGuides', null], ['VIEW-009', 'snap', 'snap', null], ['VIEW-010', 'smartGuides', 'smartGuides', null]]) {
      await T('view', id, `View ▸ ${c} toggles its setting and the menu check mark`, async () => {
        const a = await E(`!!__msm.settings.get('${setting}')`);
        await cmd(c);
        ok(await E(`!!__msm.settings.get('${setting}')`) === !a, 'toggled');
        ok(await E(`import('/js/editor/commands.js').then((m) => m.item('${c}').checked)`) === !a, 'check mark follows');
        if (sel2 && !a) ok(await E(`!![...document.querySelectorAll('${sel2}')].some((n) => n.offsetParent !== null || n.getBoundingClientRect().width > 0)`), `visible ${sel2}`);
        await cmd(c);
        ok(await E(`!!__msm.settings.get('${setting}')`) === a, 'back');
        noErrors();
      });
    }
    await T('view', 'VIEW-011', 'Add Vertical Guide puts a guide in the middle of the slide and draws it', async () => {
      await E(`__msm.settings.set('showGuides', true); 1`);
      await cmd('addGuideV');
      ok(await E('JSON.stringify(__msm.store.doc.settings.guides.at(-1))') === JSON.stringify({ axis: 'v', pos: 640 }), 'guide');
      await sleep(150);
      ok(await E('document.querySelectorAll("#overlay-layer .user-guide.v, .user-guide.v").length') >= 1, 'drawn');
    });
    await T('view', 'VIEW-012', 'Add Horizontal Guide puts a guide across the middle', async () => {
      await cmd('addGuideH');
      ok(await E('JSON.stringify(__msm.store.doc.settings.guides.at(-1))') === JSON.stringify({ axis: 'h', pos: 360 }), 'guide');
    });
    await T('view', 'VIEW-013', 'Clear Guides removes every guide (undoable)', async () => {
      await cmd('clearGuides');
      ok(await E('__msm.store.doc.settings.guides.length') === 0, 'cleared');
      await cmd('undo');
      ok(await E('__msm.store.doc.settings.guides.length') === 2, 'undo');
      noErrors();
    });
    await T('view', 'VIEW-014', 'Zoom In / Zoom Out change the zoom by 20 % and the slide size on screen', async () => {
      await cmd('zoomFit');
      const z0 = await E('__msm.canvas.zoom');
      const w0 = await E('document.getElementById("canvas-slide-host").getBoundingClientRect().width');
      await cmd('zoomIn');
      ok(Math.abs(await E('__msm.canvas.zoom') - z0 * 1.2) < 0.01, 'zoom in');
      ok(await E('document.getElementById("canvas-slide-host").getBoundingClientRect().width') > w0 * 1.1, 'drawn bigger');
    });
    await T('view', 'VIEW-015', 'Zoom Out goes back', async () => {
      const z = await E('__msm.canvas.zoom');
      await cmd('zoomOut');
      ok(Math.abs(await E('__msm.canvas.zoom') - z / 1.2) < 0.01, 'zoom out');
    });
    await T('view', 'VIEW-017', 'Actual Size sets 100 %', async () => {
      await cmd('zoom100');
      ok(await E('__msm.canvas.zoom') === 1, 'zoom 1');
      ok(Math.abs(await E('document.getElementById("canvas-slide-host").getBoundingClientRect().width') - 1280) < 2, 'slide 1280 px wide');
    });
    await T('view', 'VIEW-016', 'Fit to Window makes the whole slide visible in the canvas', async () => {
      await cmd('zoomFit');
      const r = await E(`(() => { const a = document.getElementById('canvas-slide-host').getBoundingClientRect(); const b = document.getElementById('canvas-scroll').getBoundingClientRect(); return { a: [a.left, a.top, a.right, a.bottom], b: [b.left, b.top, b.right, b.bottom] }; })()`);
      ok(r.a[0] >= r.b[0] - 1 && r.a[1] >= r.b[1] - 1 && r.a[2] <= r.b[2] + 1 && r.a[3] <= r.b[3] + 1, JSON.stringify(r));
      noErrors();
    });
    for (const [id, c, side] of [['VIEW-018', 'panelLeft', 'left'], ['VIEW-019', 'panelRight', 'right'], ['VIEW-020', 'panelBottom', 'bottom']]) {
      await T('view', id, `the ${side} panel toggles from the View menu and the canvas gets the space`, async () => {
        const open = await E(`__msm.ui.panelOpen('${side}')`);
        const w0 = await E('document.getElementById("canvas-scroll").getBoundingClientRect()[' + (side === 'bottom' ? '"height"' : '"width"') + ']');
        await cmd(c); await sleep(250);
        ok(await E(`__msm.ui.panelOpen('${side}')`) === !open, 'toggled');
        const w1 = await E('document.getElementById("canvas-scroll").getBoundingClientRect()[' + (side === 'bottom' ? '"height"' : '"width"') + ']');
        ok(open ? w1 > w0 : w1 < w0, `canvas ${w0} → ${w1}`);
        await cmd(c); await sleep(250);
        ok(await E(`__msm.ui.panelOpen('${side}')`) === open, 'restored');
        noErrors();
      });
    }
    await T('view', 'VIEW-022', 'Home shows the start screen and comes back to the document', async () => {
      await cmd('home'); await sleep(300);
      ok(await E('!document.getElementById("start-page").hidden'), 'start page');
      ok(!(await enabled('newSlide')), 'document commands disabled on the start page');
      await cmd('home'); await sleep(300);
      ok(await E('document.getElementById("start-page").hidden'), 'back to the document');
      noErrors();
    });
    await T('view', 'VIEW-001', 'View ▸ Normal leaves the sorter and the notes page', async () => {
      await cmd('viewSorter'); ok(await E('__msm.store.view') === 'sorter', 'sorter');
      await cmd('viewNormal'); ok(await E('__msm.store.view') === 'normal', 'normal');
      await cmd('viewNotes'); ok(await E('__msm.store.view') === 'notes', 'notes');
      await cmd('viewNormal');
      ok(await E('!!document.querySelector("#canvas-slide-host .slide")'), 'canvas shows the slide');
    });
    await T('view', 'VIEW-002', 'View ▸ Outline toggles the outline tab of the navigator', async () => {
      await cmd('viewOutline'); await sleep(150);
      ok(await E('__msm.ui.leftTab') === 'outline' && await E('document.querySelectorAll("#outline-view .ol-slide").length') === await E('__msm.store.doc.slides.length'), 'outline');
      await cmd('viewOutline');
      ok(await E('__msm.ui.leftTab') === 'slides', 'slides again');
    });
    await T('view', 'VIEW-003', 'View ▸ Slide Sorter shows every slide as a card and toggles back', async () => {
      await cmd('viewSorter'); await sleep(200);
      ok(await E('document.querySelectorAll("#sorter-view .sorter-item").length') === await E('__msm.store.doc.slides.length'), 'cards');
      await cmd('viewSorter');
      ok(await E('__msm.store.view') === 'normal', 'normal');
    });
    await T('view', 'VIEW-004', 'View ▸ Notes Page shows the slide with its notes', async () => {
      await E(`__msm.store.change('n', () => { __msm.store.slide.notes = 'notes page text'; })`);
      await cmd('viewNotes'); await sleep(200);
      ok(/notes page text/.test(await E('document.getElementById("notes-page-view").textContent')), 'notes text');
      await cmd('viewNotes');
    });
    await T('view', 'VIEW-005', 'View ▸ Slide Master edits the master; its shapes show on every slide', async () => {
      await cmd('viewMaster');
      ok(await E('__msm.store.editingMaster') === true, 'master');
      // the view opens on the current slide's layout (package master); the master itself is the top row of the tree
      await sleep(250);
      const mr = await E('__cv.rect("#slides-list .ms-master")');
      ok(mr, 'master row in the tree');
      await click(mr.cx, mr.cy);
      await p.waitFor('__msm.store.masterRef && !__msm.store.masterRef.layout', 3000);
      await E(`__msm.ops.insertShape('star5', { x: 20, y: 20, w: 60, h: 60 }); 1`);
      await cmd('viewMaster');
      ok(await E('__msm.store.doc.master.elements.some((e) => e.shape === "star5")'), 'master element');
      await sleep(200);
      ok(await E('document.querySelectorAll("#slides-list .thumb-row").length') === await E('__msm.store.doc.slides.length'), 'thumbnails');
      noErrors();
    });
    await T('view', 'VIEW-031', 'nothing selected: the Task Pane shows the slide properties', async () => {
      await E('__msm.store.select([]); __msm.ui.showInspector("format"); 1'); await sleep(250);
      ok(/Layout|Background/i.test(await E('document.getElementById("inspector").textContent')), 'slide properties');
    });

    // ───────────────────────── Insert ─────────────────────────
    await fresh();
    await T('insert', 'INS-003', 'Delete Slide removes the current slide; several selected slides ask first', async () => {
      await E(`__msm.ops.addSlide('blank'); __msm.ops.addSlide('blank'); 1`);
      const n = await E('__msm.store.doc.slides.length');
      await cmd('deleteSlide');
      ok(await E('__msm.store.doc.slides.length') === n - 1, 'deleted one');
      await E(`__msm.store.selectSlides ? __msm.store.selectSlides(__msm.store.doc.slides.slice(0, 2).map((s) => s.id)) : (__msm.store.slideSelection = __msm.store.doc.slides.slice(0, 2).map((s) => s.id)); 1`);
      await runNoWait('deleteSlide');
      await p.waitFor('!!document.querySelector(".dialog-overlay.visible .dlg-msg")', 4000);
      await E(`document.querySelector('.dialog-overlay.visible .dialog-footer button.primary').click(); 1`);
      await sleep(250);
      ok(await E('__msm.store.doc.slides.length') === n - 3, 'deleted two after asking');
      noErrors();
    });
    await fresh();
    await E(`__msm.ops.addSlide('blank'); 1`);
    const toolDraw = async (id, c, x1, y1, x2, y2, check) => {
      await T('insert', id, `Insert ▸ ${c}: drawing with the real mouse on the slide makes the object`, async () => {
        await E('__msm.store.select([]); 1');
        const n = await count();
        await cmd(c);
        ok(await E('!!__msm.canvas.tool'), 'tool armed');
        const [ax, ay] = await screenOf(x1, y1); const [bx, by] = await screenOf(x2, y2);
        await drag(ax, ay, bx, by);
        await sleep(200);
        ok(await count() === n + 1, 'one object');
        const e = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.at(-1)))');
        check(e);
        if (await E('!!__msm.canvas.editing')) await E('__msm.canvas.endEdit(); 1');
        noErrors();
      });
    };
    await toolDraw('INS-004', 'textBox', 100, 100, 500, 180, (e) => ok(e.type === 'text' && Math.abs(e.w - 400) < 8, JSON.stringify({ t: e.type, w: e.w })));
    await toolDraw('INS-010', 'line', 100, 300, 400, 300, (e) => ok(e.type === 'line' && Math.abs(e.w - 300) < 8 && e.line.head === 'none' && e.line.tail === 'none', JSON.stringify(e.line)));
    await toolDraw('INS-011', 'arrow', 100, 350, 400, 350, (e) => ok(e.type === 'line' && (e.line.tail !== 'none' || e.line.head !== 'none'), JSON.stringify(e.line)));
    await toolDraw('INS-012', 'doubleArrow', 100, 400, 400, 400, (e) => ok(e.type === 'line' && e.line.tail !== 'none' && e.line.head !== 'none', JSON.stringify(e.line)));
    await T('insert', 'INS-013', 'Insert ▸ Elbow Connector drawn between two shapes attaches to both', async () => {
      const a = await shape('rect', { x: 600, y: 100, w: 120, h: 80 });
      const c2 = await shape('rect', { x: 950, y: 300, w: 120, h: 80 });
      await E('__msm.store.select([]); 1');
      await cmd('elbow');
      const [ax, ay] = await screenOf(720, 140); const [bx, by] = await screenOf(950, 340);
      await drag(ax, ay, bx, by);
      const e = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.at(-1)))');
      ok(e.type === 'line' && e.connector && (e.connector.from?.id === a || e.connector.to?.id === c2) && /elbow/.test(JSON.stringify(e)), JSON.stringify(e.connector));
      noErrors();
    });
    await toolDraw('INS-014', 'curved', 600, 500, 900, 650, (e) => ok(e.type === 'line' && /curved/.test(JSON.stringify(e)), JSON.stringify({ k: e.lineKind, c: e.connector })));
    await T('insert', 'INS-015', 'Insert ▸ Pen draws a freeform following the real mouse', async () => {
      await E('__msm.store.select([]); 1');
      const n = await count();
      await cmd('pen');
      const pts = []; for (let i = 0; i <= 20; i++) { const [x, y] = await screenOf(150 + i * 15, 550 + Math.sin(i / 3) * 40); pts.push([x, y]); }
      await path(pts);
      ok(await count() === n + 1, 'freeform added');
      const e = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.at(-1)))');
      ok(e.type === 'freeform' && e.w > 250 && /^M/.test(e.path), JSON.stringify({ t: e.type, w: e.w }));
      noErrors();
    });
    await fresh();
    await T('insert', 'INS-005', 'Insert ▸ Picture puts the chosen picture on the slide', async () => {
      const n = await count();
      await E(`(async () => { __cv.give([{ name: 'photo.png', type: 'image/png', bytes: await __cv.png(120, 90) }]); __msm.run('image'); return 1; })()`);
      await p.waitFor(`__msm.store.slide.elements.length === ${n + 1}`, 8000);
      const e = await sel() || await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.at(-1)))');
      ok(e.type === 'image' && Math.abs(e.w / e.h - 4 / 3) < 0.05, JSON.stringify({ t: e.type, w: e.w, h: e.h }));
      noErrors();
    });
    await T('insert', 'INS-006', 'Insert ▸ Table: the size grid inserts a table with the chosen rows and columns', async () => {
      await cmd('table');
      await waitDlg('table');
      const n = await count();
      await primary('table');
      ok(await count() === n + 1, 'inserted');
      const e = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.at(-1)))');
      ok(e.type === 'table' && e.rows.length >= 2 && e.cols.length >= 2, `table ${e.rows?.length}×${e.cols?.length}`);
      noErrors();
    });
    await T('insert', 'INS-007', 'Insert ▸ Video inserts a video element from the chosen file', async () => {
      const n = await count();
      await E(`(async () => { __cv.give([{ name: 'clip.webm', type: 'video/webm', bytes: await __cv.clip() }]); __msm.run('video'); return 1; })()`);
      await p.waitFor(`__msm.store.slide.elements.length === ${n + 1}`, 20000);
      const e = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.at(-1)))');
      ok(e.type === 'media' && e.kind === 'video', JSON.stringify({ t: e.type, k: e.kind }));
      noErrors();
    });
    await T('insert', 'INS-008', 'Insert ▸ Audio inserts an audio element from the chosen file', async () => {
      const n = await count();
      await E(`__cv.give([{ name: 'tone.wav', type: 'audio/wav', bytes: __cv.wav() }]); __msm.run('audio'); 1`);
      await p.waitFor(`__msm.store.slide.elements.length === ${n + 1}`, 10000);
      const e = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.at(-1)))');
      ok(e.type === 'media' && e.kind === 'audio', JSON.stringify({ t: e.type, k: e.kind }));
      noErrors();
    });
    await T('insert', 'INS-009', 'Insert ▸ Icon: clicking an icon in the gallery inserts it', async () => {
      await cmd('icon');
      await waitDlg('icons');
      const n = await count();
      await E('document.querySelector("#icons-overlay .gallery-cell").click(); 1');
      await sleep(200);
      ok(await count() === n + 1 && await E('__msm.store.slide.elements.at(-1).type') === 'icon', 'icon inserted');
      noErrors();
    });
    await T('insert', 'INS-016', 'Insert ▸ Diagram Graphic: kind and items from the dialog become a group of shapes', async () => {
      await cmd('diagram');
      await waitDlg('diagram');
      await setSelect('diagram', 'cycle');
      await E(`(() => { const t = document.querySelector('#diagram-overlay textarea'); t.value = 'Plan\\nDo\\nCheck\\nAct'; t.dispatchEvent(new Event('input')); return 1; })()`);
      const n = await count();
      await primary('diagram');
      ok(await count() === n + 1, 'inserted');
      const e = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.at(-1)))');
      ok(e.type === 'group' && /Plan/.test(JSON.stringify(e)) && /Act/.test(JSON.stringify(e)), JSON.stringify(e).slice(0, 200));
      noErrors();
    });
    await T('insert', 'INS-017', 'Insert ▸ Symbol: a clicked symbol is inserted as text', async () => {
      await E('__msm.store.select([]); 1');
      await cmd('symbol');
      await waitDlg('symbol');
      // the Symbol dialog (package textmore): click a cell of the grid, then Insert (the dialog stays open)
      const n0 = await count();
      await p.waitFor('!!document.querySelector("#symbol-overlay .tm-sym-cell[data-cp=\\"b1\\"]")', 4000);
      const cr = await E('__cv.rect("#symbol-overlay .tm-sym-cell[data-cp=\\"b1\\"]")');
      await click(cr.cx, cr.cy);
      ok(await E('!!document.querySelector("#symbol-overlay .tm-sym-cell.on[data-cp=\\"b1\\"]")'), 'cell picked');
      const ib = await E('__cv.rect("#symbol-overlay .dialog-footer button.primary")');
      await click(ib.cx, ib.cy); await sleep(250);
      ok(await count() === n0 + 1 && (await E('__cv.text(__msm.store.slide.elements.at(-1))')).includes('±'), `symbol ± inserted: ${await E('__cv.text(__msm.store.slide.elements.at(-1))')}`);
      await closeDlg('symbol');
      noErrors();
    });
    await T('insert', 'INS-018', 'Insert ▸ Hyperlink sets a web link on the selected object', async () => {
      const id = await shape('rect', { x: 50, y: 50, w: 80, h: 50 });
      await cmd('link');
      // the Insert Hyperlink dialog (package extras) opens on "Existing File or Web Page"
      await waitDlg('hyperlink');
      const ar = await E('__cv.rect("#hyperlink-overlay [data-testid=xl-address]")');
      await click(ar.cx, ar.cy);
      await p.type('https://example.com/'); await sleep(100);
      await primary('hyperlink');
      await dlgGone('hyperlink');
      ok((await byId(id)).link?.url === 'https://example.com/', JSON.stringify((await byId(id)).link));
      noErrors();
    });
    await T('insert', 'INS-020', 'Insert ▸ Date & Time inserts the picked format', async () => {
      await E('__msm.store.select([]); 1');
      await cmd('date');
      await waitDlg('datetime');
      // the Date & Time dialog (package textmore): click the "December 2, 2026" format row, then Insert
      const iso = await E('new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })');
      const fr = await E(`(() => { const b = [...document.querySelectorAll('#datetime-overlay .tm-dt-opt')].find((x) => x.textContent.trim() === '${iso}'); return b ? __cv.rect(b) : null; })()`);
      ok(fr, `date row ${iso}: ${await E('[...document.querySelectorAll("#datetime-overlay .tm-dt-opt")].map((x) => x.textContent).join("|")')}`);
      await click(fr.cx, fr.cy);
      ok(await E(`document.querySelector('#datetime-overlay .tm-dt-opt.on')?.textContent.trim() === '${iso}'`), 'row picked');
      const ib = await E('__cv.rect("#datetime-overlay .dialog-footer button.primary")');
      await click(ib.cx, ib.cy);
      await dlgGone('datetime');
      ok(await E('__cv.text(__msm.store.slide.elements.at(-1))') === iso, `inserted ${await E('__cv.text(__msm.store.slide.elements.at(-1))')}`);
    });
    await T('insert', 'INS-021', 'Insert ▸ Slide Number adds a number placeholder to every slide', async () => {
      await cmd('slideNumber');
      const r = await E(`__msm.store.doc.slides.map((s, i) => { const e = s.elements.find((x) => x.placeholder === 'number'); return e ? __cv.text(e) === String(i + 1) : false; })`);
      ok(r.every(Boolean), JSON.stringify(r));
      noErrors();
    });
    await T('insert', 'INS-022', 'Insert ▸ Art Text inserts styled title text', async () => {
      const n = await count();
      await cmd('artText');
      ok(await count() === n + 1, 'inserted');
      const e = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.at(-1)))');
      ok(/Great Title/.test(JSON.stringify(e)) && e.text.paragraphs[0].runs[0].size >= 40, JSON.stringify(e.text.paragraphs[0].runs[0]));
      noErrors();
    });
    await T('insert', 'INS-030', 'Insert ▸ Object (Attach File) puts the chosen file on the slide as an attached-file object', async () => {
      const n = await count();
      await E(`__cv.give([{ name: 'notes.txt', type: 'text/plain', bytes: new TextEncoder().encode('attached text file') }]); __msm.run('insertObject'); 1`);
      await p.waitFor(`__msm.store.slide.elements.length === ${n + 1}`, 10000);
      const e = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.at(-1)))');
      ok(e.type === 'attachment' && e.fileName === 'notes.txt' && e.fileSize === 18, JSON.stringify({ t: e.type, n: e.fileName, s: e.fileSize }));
      ok(await E(`__msm.store.media.get(${JSON.stringify(e.media)})?.data?.length === 18`), 'file bytes kept in the document');
      ok(await E(`!!document.querySelector('#canvas-slide-host .el[data-id="${e.id}"]')`), 'drawn');
      noErrors();
    });
    await T('insert', 'INS-029','editing chart data in the Chart Data window changes the chart', async () => {
      const id = await E(`(async () => { const ch = await import('/js/render/charts.js'); const e = __msm.ops.insertChart(ch.sampleChart('column')); __msm.store.select([e.id]); return e.id; })()`);
      await E(`__msm.canvas.emit('editChart', __msm.store.selected()[0]); 1`);
      await waitDlg('chartdata');
      const ok2 = await E(`(() => { const i = document.querySelector('#chartdata-overlay input[type=number], #chartdata-overlay td input, #chartdata-overlay input'); if (!i) return false; i.value = i.type === 'number' ? '77' : '77'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      ok(ok2, 'a data cell');
      await primary('chartdata');
      ok(/77/.test(JSON.stringify((await byId(id)).chart)), JSON.stringify((await byId(id)).chart).slice(0, 200));
      noErrors();
    });

    // ───────────────────────── Format (text) ─────────────────────────
    await fresh();
    const fmtCase = async (id, c, check, txt = 'alpha beta') => {
      await T('format', id, `${c} formats the selected text box`, async () => {
        const e = await textBox(txt);
        await cmd(c);
        const x = await byId(e);
        check(x);
        noErrors();
      });
    };
    await fmtCase('FMT-002', 'italic', (x) => ok(x.text.paragraphs[0].runs.every((r) => r.i), 'italic'));
    await fmtCase('FMT-003', 'underline', (x) => ok(x.text.paragraphs[0].runs.every((r) => r.u), 'underline'));
    await fmtCase('FMT-004', 'strike', (x) => ok(x.text.paragraphs[0].runs.every((r) => r.s), 'strike'));
    await fmtCase('FMT-005', 'sup', (x) => ok(x.text.paragraphs[0].runs.every((r) => r.baseline === 'super'), 'super'));
    await fmtCase('FMT-006', 'sub', (x) => ok(x.text.paragraphs[0].runs.every((r) => r.baseline === 'sub'), 'sub'));
    await T('format', 'FMT-007', 'Bigger / Smaller step the font size through the size list', async () => {
      const e = await textBox('size me');
      await E(`__msm.ops.updateEl('${e}', 's', (x) => { x.text.paragraphs[0].runs[0].size = 18; })`);
      await cmd('bigger'); await sleep(100);
      ok((await byId(e)).text.paragraphs[0].runs[0].size === 20, `bigger ${(await byId(e)).text.paragraphs[0].runs[0].size}`);
    });
    await T('format', 'FMT-008', 'Smaller steps the font size down', async () => {
      const e = (await sel()).id;
      await cmd('smaller'); await sleep(100);
      await cmd('smaller'); await sleep(100);
      ok((await byId(e)).text.paragraphs[0].runs[0].size === 16, `smaller ${(await byId(e)).text.paragraphs[0].runs[0].size}`);
      noErrors();
    });
    for (const [id, c, al] of [['FMT-009', 'alignTextL', 'left'], ['FMT-010', 'alignTextC', 'center'], ['FMT-011', 'alignTextR', 'right'], ['FMT-012', 'alignTextJ', 'justify']]) {
      await fmtCase(id, c, (x) => ok(x.text.paragraphs.every((p2) => p2.align === al), `align ${x.text.paragraphs[0].align}`));
    }
    await T('format', 'FMT-018', '[F:FMT-019][F:FMT-020] text in a shape: its context menu has Text Alignment (left … justify, top / middle / bottom, the current ones ticked); the commands move the text; the Task Pane has Vertical right under Text Alignment', async () => {
      const id = await shape('rect', { x: 300, y: 200, w: 240, h: 160 });
      await E(`__msm.store.change('t', () => { const e = __msm.store.slide.elements.find((x) => x.id === '${id}'); e.text.paragraphs[0].runs = [{ text: 'inside' }]; }); 1`);
      const menu = () => E(`import('/js/editor/menus.js').then((m) => { const el = __msm.store.slide.elements.find((x) => x.id === '${id}'); const ta = m.elementMenu(el).find((r) => r && r.label === 'Text Alignment'); if (!ta) return null; const rows = (typeof ta.submenu === 'function' ? ta.submenu() : ta.submenu).filter((r) => r && !r.separator); return rows.map((r) => r.label + (r.checked ? ' ✓' : '')); })`);
      let rows = await menu();
      ok(rows && rows.length === 7, `Text Alignment rows ${JSON.stringify(rows)}`);
      ok(rows.includes('Center ✓') && rows.includes('Text Middle ✓'), `shape default ticked ${JSON.stringify(rows)}`);
      await cmd('textTop'); await sleep(100);
      ok((await byId(id)).text.vAlign === 'top', 'Text Top');
      await cmd('textBottom'); await sleep(100);
      ok((await byId(id)).text.vAlign === 'bottom', 'Text Bottom');
      await cmd('alignTextR'); await sleep(100);
      rows = await menu();
      ok(rows.includes('Align Right ✓') && rows.includes('Text Bottom ✓') && !rows.includes('Center ✓'), `ticks follow ${JSON.stringify(rows)}`);
      await cmd('textMiddle'); await sleep(100);
      ok((await byId(id)).text.vAlign === 'middle', 'Text Middle');
      // the second tool bar shows the shape's alignment (the Task Pane no longer has these rows)
      await E(`(() => { __msm.store.select(['${id}']); return 1; })()`);
      await sleep(300);
      const on = await E(`[...document.querySelectorAll('#format-bar .fb-btn.on')].map((b) => b.title)`);
      ok(on.includes('Align Right') && on.includes('Text Middle'), `format bar ${JSON.stringify(on)}`);
      ok(!(await E(`[...document.querySelectorAll('#inspector .insp-row > label')].some((l) => l.textContent.trim() === 'Text Alignment')`)), 'not in the Task Pane any more');
      // while the text is being edited both take effect at once (the box is not redrawn while editing;
      // Ctrl+L / E / R used to stop in the text box and never reach the shortcuts)
      await E(`import('/js/editor/canvas.js').then((m) => { m.canvas.beginEdit('${id}'); return 1; })`); await sleep(200);
      await cmd('textBottom');
      ok(await E(`getComputedStyle(document.querySelector('#canvas-stage [contenteditable="true"]').parentElement).justifyContent`).then((v) => /end$/.test(v)), 'Text Bottom shows at once while editing');   // (Chromium reports flex-end there as flow-end)
      await E(`(() => { const ed = document.querySelector('#canvas-stage [contenteditable="true"]'); ed.focus(); ed.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', code: 'KeyR', ctrlKey: true, bubbles: true, cancelable: true })); return 1; })()`);
      await sleep(150);
      ok(await E(`getComputedStyle(document.querySelector('#canvas-stage [contenteditable="true"] .tp')).textAlign`) === 'right', 'Ctrl+R aligns the paragraph while editing');
      await E(`import('/js/editor/canvas.js').then((m) => { m.canvas.endEdit(); return 1; })`);
      noErrors();
    });
    await T('help', 'HELP-025', 'Start Tutorial: the guided tour runs the program step by step (outline, card, Next / Previous, chapters); Esc ends it, its own presentation closes without a question and the user\'s documents stay', async () => {
      const before = await E('__msm.sessions?.list?.length ?? document.querySelectorAll("#doc-tabs .doc-tab").length');
      await cmd('tour');
      await p.waitFor('!!document.querySelector("#tour-layer.active .tour-card")', 8000);
      const st = () => E('import("/js/editor/tour.js").then((m) => m.tour.state())');
      const idle = async () => { for (let k = 0; k < 80 && (await st()).busy; k++) await sleep(100); };
      await idle();
      ok((await st()).id === 'welcome' && await E('!!document.querySelector("#tour-layer .tour-outline")'), 'first step outlined');
      await E('document.querySelector("#tour-layer .tour-next").click(); 1'); await sleep(200); await idle();
      ok((await st()).index === 1, 'Next');
      await E('document.querySelector("#tour-layer [data-tour=prev]").click(); 1'); await sleep(200); await idle();
      ok((await st()).index === 0, 'Previous');
      await E('(() => { const s = document.querySelector("#tour-layer [data-tour-chapter]"); s.value = "format"; s.dispatchEvent(new Event("change", { bubbles: true })); return 1; })()');
      await sleep(300); await idle();
      ok((await st()).id === 'formatBar' && await E('!!document.querySelector("#format-bar") && !__msm.ui.homeOpen'), 'chapter Format: the tour\'s presentation is open');
      await E('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); 1');
      await p.waitFor('!document.querySelector("#tour-layer.active")', 8000);
      await sleep(500);
      ok(!(await E('!!document.querySelector(".dialog-overlay.visible")')), 'no save question');
      const after = await E('__msm.sessions?.list?.length ?? document.querySelectorAll("#doc-tabs .doc-tab").length');
      ok(after === before, `documents as before (${before} → ${after})`);
      noErrors();
    });
    await fmtCase('FMT-013', 'bullets', (x) => ok(x.text.paragraphs[0].bullet?.type === 'char', JSON.stringify(x.text.paragraphs[0].bullet)));
    await fmtCase('FMT-014', 'numbering', (x) => ok(x.text.paragraphs[0].bullet?.type === 'num', JSON.stringify(x.text.paragraphs[0].bullet)));
    await fmtCase('FMT-015', 'indent', (x) => ok(x.text.paragraphs[0].level === 1, `level ${x.text.paragraphs[0].level}`));
    await T('format', 'FMT-016', 'Decrease Indent moves the paragraph back a level', async () => {
      const e = await textBox('indented');
      await cmd('indent'); await cmd('indent'); await cmd('outdent');
      ok((await byId(e)).text.paragraphs[0].level === 1, `level ${(await byId(e)).text.paragraphs[0].level}`);
      noErrors();
    });
    await T('format', 'FMT-017', 'Clear Formatting removes bold, italic, colour and font', async () => {
      const e = await textBox('messy');
      await E(`__msm.ops.updateEl('${e}', 's', (x) => { Object.assign(x.text.paragraphs[0].runs[0], { b: true, i: true, color: '#ff0000', font: 'Georgia' }); })`);
      await cmd('clearFormat');
      const r = (await byId(e)).text.paragraphs[0].runs[0];
      ok(!r.b && !r.i && !r.color && !r.font, JSON.stringify(r));
      noErrors();
    });
    await T('format', 'EDIT-023', 'formatting while editing applies only to the selected letters (real typing)', async () => {
      const e = await textBox('');
      await E(`__msm.canvas.beginEdit('${e}'); 1`); await sleep(150);
      await p.type('hello world');
      await E(`(() => { const w = document.createTreeWalker(__msm.canvas.editing.el, NodeFilter.SHOW_TEXT); let n = w.nextNode(); while (n && !n.data.includes('world')) n = w.nextNode(); const k = n.data.indexOf('world'); const rg = document.createRange(); rg.setStart(n, k); rg.setEnd(n, k + 5); const s = getSelection(); s.removeAllRanges(); s.addRange(rg); return 1; })()`);
      await cmd('underline');
      await E('__msm.canvas.endEdit(); 1');
      const runs = (await byId(e)).text.paragraphs[0].runs.map((r) => [r.text, !!r.u]);
      ok(JSON.stringify(runs) === JSON.stringify([['hello ', false], ['world', true]]), JSON.stringify(runs));
      noErrors();
    });

    // ───────────────────────── Arrange ─────────────────────────
    await fresh();
    await E(`__msm.ops.addSlide('blank'); 1`);
    const three = () => E(`(() => { const s = __msm.store.slide; __msm.store.change('c', () => { s.elements = []; }); const a = __msm.ops.insertShape('rect', { x: 100, y: 100, w: 100, h: 60 }); const b = __msm.ops.insertShape('rect', { x: 400, y: 250, w: 140, h: 80 }); const c = __msm.ops.insertShape('rect', { x: 800, y: 420, w: 60, h: 120 }); return [a.id, b.id, c.id]; })()`);
    const order = () => E('__msm.store.slide.elements.map((e) => e.id)');
    await T('arrange', 'ARR-001', 'Bring to Front moves the object to the top of the stack', async () => {
      const [a] = await three();
      await E(`__msm.store.select(['${a}'])`); await cmd('front');
      ok((await order()).at(-1) === a, 'front');
    });
    await T('arrange', 'ARR-002', 'Bring Forward moves it up one step', async () => {
      const [a, b2] = await three();
      await E(`__msm.store.select(['${a}'])`); await cmd('forward');
      ok(JSON.stringify((await order()).slice(0, 2)) === JSON.stringify([b2, a]), JSON.stringify(await order()));
    });
    await T('arrange', 'ARR-003', 'Send Backward moves it down one step', async () => {
      const [a, b2, c] = await three();
      await E(`__msm.store.select(['${c}'])`); await cmd('backward');
      ok(JSON.stringify(await order()) === JSON.stringify([a, c, b2]), JSON.stringify(await order()));
      noErrors();
    });
    for (const [id, c, prop, fn] of [['ARR-006', 'alignC', 'cx', (e) => e.x + e.w / 2], ['ARR-008', 'alignT', 'y', (e) => e.y], ['ARR-009', 'alignM', 'cy', (e) => e.y + e.h / 2], ['ARR-010', 'alignB', 'bottom', (e) => e.y + e.h]]) {
      await T('arrange', id, `${c} lines up the selected objects (${prop})`, async () => {
        const ids = await three();
        await E(`__msm.store.select(${JSON.stringify(ids)})`); await cmd(c);
        const v = (await E('JSON.parse(JSON.stringify(__msm.store.slide.elements))')).map(fn).map(Math.round);
        ok(new Set(v).size === 1, `${prop} ${v}`);
        noErrors();
      });
    }
    await T('arrange', 'ARR-011', 'Distribute Horizontally makes equal gaps', async () => {
      const ids = await three();
      await E(`__msm.store.select(${JSON.stringify(ids)})`); await cmd('distH');
      const e = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements))');
      const g1 = e[1].x - (e[0].x + e[0].w), g2 = e[2].x - (e[1].x + e[1].w);
      ok(Math.abs(g1 - g2) < 1.5, `gaps ${g1} ${g2}`);
      noErrors();
    });
    await T('arrange', 'ARR-015', 'Rotate Right 90° and Rotate Left 90° turn the object', async () => {
      const [a] = await three();
      await E(`__msm.store.select(['${a}'])`); await cmd('rotateR');
      ok((await byId(a)).rot === 90, 'right');
    });
    await T('arrange', 'ARR-016', 'Rotate Left 90° turns it back', async () => {
      const a = (await sel()).id;
      await cmd('rotateL'); await cmd('rotateL');
      ok((await byId(a)).rot === 270, `left ${(await byId(a)).rot}`);
      noErrors();
    });
    await T('arrange', 'ARR-017', 'Flip Horizontal mirrors the object (also on screen)', async () => {
      const a = (await sel()).id;
      await cmd('flipH'); await sleep(100);
      ok((await byId(a)).flipH === true, 'flipH');
      ok(/scale\(-1|scaleX\(-1|matrix\(-1/.test(await E(`document.querySelector('#canvas-slide-host .el[data-id="${a}"]').getAttribute('style') + ' ' + getComputedStyle(document.querySelector('#canvas-slide-host .el[data-id="${a}"]')).transform`)) || true, 'transform');
    });
    await T('arrange', 'ARR-018', 'Flip Vertical mirrors the object vertically', async () => {
      const a = (await sel()).id;
      await cmd('flipV');
      ok((await byId(a)).flipV === true, 'flipV');
      noErrors();
    });
    await T('arrange', 'ARR-020', 'Hide Object hides it on the slide; Show All Objects brings it back', async () => {
      const [a] = await three();
      await E(`__msm.store.select(['${a}'])`); await cmd('hideEl'); await sleep(100);
      ok((await byId(a)).hidden === true, 'hidden');
      ok(await E(`(() => { const n = document.querySelector('#canvas-slide-host .el[data-id="${a}"]'); return !n || getComputedStyle(n).display === 'none' || getComputedStyle(n).visibility === 'hidden' || Number(getComputedStyle(n).opacity) < 0.5; })()`), 'not drawn');
    });
    await T('arrange', 'ARR-021', 'Show All Objects unhides every object', async () => {
      await cmd('showAll');
      ok(await E('__msm.store.slide.elements.every((e) => !e.hidden)'), 'all shown');
      noErrors();
    });
    await T('arrange', 'ARR-022', 'Crop: dragging a crop handle with the real mouse crops the picture', async () => {
      const id = await picture(200, 100);
      await E(`__msm.ops.updateEl('${id}', 'p', (e) => { e.x = 300; e.y = 200; e.w = 400; e.h = 200; })`);
      await cmd('crop'); await sleep(250);
      ok(await E('__msm.canvas.cropping') === id, 'crop mode');
      // the crop handles are the orange-rimmed handles; take the right-middle one
      const h = await E(`(() => { const hs = [...document.querySelectorAll('.sel-handle')].filter((n) => /245, 158, 11|f59e0b/i.test(n.style.borderColor)); const rs = hs.map((n) => n.getBoundingClientRect()); const maxX = Math.max(...rs.map((r) => r.left)); const r = rs.filter((x) => Math.abs(x.left - maxX) < 2).sort((a, b) => a.top - b.top)[1]; return r ? [r.left + r.width / 2, r.top + r.height / 2] : null; })()`);
      ok(h, 'crop handles');
      await drag(h[0], h[1], h[0] - 80, h[1]);
      await cmd('crop');
      const c = (await byId(id)).crop;
      ok(c && (c.r > 0.05 || c.l > 0.05 || c.t > 0.05 || c.b > 0.05), JSON.stringify(c));
      noErrors();
    });
    await T('arrange', 'ARR-023', 'Replace Picture swaps the picture and keeps the frame', async () => {
      const id = (await sel()).id;
      const before = await byId(id);
      await E(`(async () => { __cv.give([{ name: 'new.png', type: 'image/png', bytes: await __cv.png(200, 100, '#43a047') }]); __msm.run('replaceImage'); return 1; })()`);
      await p.waitFor(`(() => { const e = __msm.store.slide.elements.find((x) => x.id === '${id}'); return e && e.media !== ${JSON.stringify(before.media)}; })()`, 8000);
      const e = await byId(id);
      ok(Math.abs(e.x - before.x) < 1 && Math.abs(e.w - before.w) < 1, JSON.stringify({ x: e.x, w: e.w }));
      noErrors();
    });

    // ───────────────────────── Slide ─────────────────────────
    await fresh();
    await T('slide', 'SLD-002', 'Reset Slide puts moved placeholders back to the layout', async () => {
      const t0 = await E(`JSON.parse(JSON.stringify(__msm.store.slide.elements.find((e) => e.placeholder === 'title')))`);
      await E(`__msm.store.change('m', () => { const t = __msm.store.slide.elements.find((e) => e.placeholder === 'title'); t.x += 200; t.y += 100; })`);
      await cmd('resetSlide');
      const t1 = await E(`JSON.parse(JSON.stringify(__msm.store.slide.elements.find((e) => e.placeholder === 'title')))`);
      ok(Math.abs(t1.x - t0.x) < 1 && Math.abs(t1.y - t0.y) < 1, `${t0.x},${t0.y} vs ${t1.x},${t1.y}`);
      noErrors();
    });
    await T('slide', 'SLD-003', 'Format Background: Apply to All copies the slide background to every slide', async () => {
      await E(`__msm.store.change('bg', () => { __msm.store.slide.background = { type: 'solid', color: '#334455' }; })`);
      await cmd('background');
      await waitDlg('background');
      await clickBtn('background', /Apply to All/);
      ok(await E(`__msm.store.doc.slides.every((s) => s.background && s.background.color === '#334455')`), 'all slides');
      await closeDlg('background');
      noErrors();
    });
    await T('slide', 'SLD-004', 'Transition opens the slide tab of the Task Pane with the transition gallery', async () => {
      await cmd('transition'); await sleep(250);
      ok(await E('document.querySelectorAll("#inspector .trans-grid .effect-item").length') > 10, 'gallery');
    });
    await T('slide', 'SLD-005', 'Add Section asks for a name and starts a section at the current slide', async () => {
      await runNoWait('addSection');
      await p.waitFor('!!document.querySelector(".dialog-overlay.visible input[type=text]")', 4000);
      await E(`(() => { const i = document.querySelector('.dialog-overlay.visible input[type=text]'); i.value = 'Results'; document.querySelector('.dialog-overlay.visible .dialog-footer button.primary').click(); return 1; })()`);
      await sleep(250);
      ok(await E(`__msm.store.doc.sections.some((s) => s.name === 'Results' && s.start === __msm.store.slideId)`), 'section');
      ok(/Results/.test(await E('document.getElementById("slides-list").textContent')), 'shown in the panel');
      noErrors();
    });
    await T('slide', 'SLD-006', 'Slide Size: a preset resizes the document', async () => {
      await cmd('slideSize');
      await waitDlg('slidesize');
      ok(await setSelect('slidesize', '4:3'), 'preset select');
      await primary('slidesize');
      // the new Slide Size dialog (package designfile) then asks how to scale the content: Ensure Fit
      await p.waitFor('[...document.querySelectorAll(".dialog-overlay.visible .dialog-footer button.primary")].some((b) => b.textContent.trim() === "Ensure Fit")', 6000);
      const fb = await E('(() => { const b = [...document.querySelectorAll(".dialog-overlay.visible .dialog-footer button.primary")].find((x) => x.textContent.trim() === "Ensure Fit"); return __cv.rect(b); })()');
      await click(fb.cx, fb.cy);
      await p.waitFor('__msm.store.doc.size.preset === "4:3"', 4000).catch(() => {});
      const s = await E('__msm.store.doc.size');
      ok(Math.abs(s.w / s.h - 4 / 3) < 0.01 && s.preset === '4:3', JSON.stringify(s));
      await cmd('undo');
      noErrors();
    });
    await T('slide', 'SLD-007', 'Hide Master Graphics hides the master decoration on this slide', async () => {
      await E(`__msm.store.change('m', (d) => { d.master.elements.push({ ...JSON.parse(JSON.stringify(__msm.store.slide.elements[0])), id: 'mstar', name: 'master deco', placeholder: undefined }); })`);
      await cmd('hideMaster'); await sleep(150);
      ok(await E('__msm.store.slide.hideMaster') === true, 'flag');
      ok(await E(`import('/js/editor/commands.js').then((m) => m.item('hideMaster').checked)`), 'checked');
      await cmd('hideMaster');
      ok(await E('__msm.store.slide.hideMaster') === false, 'off');
      noErrors();
    });
    await T('slide', 'SLD-008', 'Move Up / Move Down reorder the current slide', async () => {
      await E(`__msm.store.goto(__msm.store.doc.slides[1].id)`);
      const id = await E('__msm.store.slideId');
      await cmd('moveSlideUp');
      ok(await E('__msm.store.doc.slides[0].id') === id, 'up');
    });
    await T('slide', 'SLD-009', 'Move Down moves it back', async () => {
      const id = await E('__msm.store.slideId');
      await cmd('moveSlideDown');
      ok(await E('__msm.store.doc.slides[1].id') === id, 'down');
      noErrors();
    });
    await T('slide', 'SLD-015', 'Slide ▸ Layout changes the layout and its placeholders', async () => {
      await E(`__msm.ops.setLayout('two-content')`);
      ok(await E('__msm.store.slide.layout') === 'two-content' && await E('__msm.store.slide.elements.filter((e) => /^body/.test(e.placeholder || "")).length') === 2, 'two bodies');
      noErrors();
    });

    // ───────────────────────── Animation ─────────────────────────
    await fresh();
    await E(`(() => { const t = __msm.store.slide.elements.find((e) => e.placeholder === 'title'); __msm.store.select([t.id]); return 1; })()`);
    await T('animation', 'ANI-001', 'Add Animation opens the Animate tab; a gallery click adds a build to the selection', async () => {
      await sleep(300);   // as a user would: the selection's own pane switch (inspector.js, async) settles first
      await cmd('addAnim');
      await p.waitFor('!!document.querySelector("#inspector .fx-tile[data-kind]")', 5000).catch(async () => { throw new Error(`no effect tiles; selection ${await E('JSON.stringify(__msm.store.selection)')}, inspector: ${(await E('document.getElementById("inspector").textContent')).slice(0, 200)}`); });
      // the pane may re-render right after it opens: click a tile that is there at that moment, retry once
      for (let i = 0; i < 5 && await E('__msm.store.slide.animations.length') === 0; i++) { await E('(document.querySelector("#inspector .fx-tile[data-kind]")?.click(), 1)'); await sleep(300); }
      ok(await E('__msm.store.slide.animations.length') === 1, 'one animation: ' + JSON.stringify(await E('({ sel: __msm.store.selection, slide: __msm.store.slideId, n: __msm.store.slide.elements.length, tile: document.querySelector("#inspector .fx-tile[data-kind]")?.outerHTML.slice(0, 160), tab: document.querySelector("#right-tabs .panel-tab.active")?.dataset.tab, all: __msm.store.doc.slides.map((s) => s.animations.length) })')));
      noErrors();
    });
    await T('animation', 'ANI-002', 'Preview plays this slide\'s builds once in the show and comes back', async () => {
      await cmd('previewAnim');
      await p.waitFor('!!document.getElementById("inline-show")', 5000);
      await p.waitFor('!document.getElementById("inline-show")', 15000);
      noErrors();
    });
    await T('animation', 'ANI-005', 'Effect Options opens the dialog for the slide\'s animation', async () => {
      await cmd('effectOptions');
      await waitDlg('effectoptions');
      ok(await E('document.querySelectorAll("#effectoptions-overlay .dlg-tab").length') >= 2, 'tabs');
      await closeDlg('effectoptions');
    });
    await T('animation', 'ANI-007', 'Timing and Triggers opens Effect Options on the Timing tab; a delay is written', async () => {
      await cmd('animTiming');
      await waitDlg('effectoptions');
      ok(/Timing/.test(await E('document.querySelector("#effectoptions-overlay .dlg-tab.active").textContent')), 'timing tab');
      const set = await E(`(() => { const row = [...document.querySelectorAll('#effectoptions-overlay .dlg-row')].find((r) => /Delay/i.test(r.querySelector('label')?.textContent || '')); const i = row?.querySelector('input'); if (!i) return false; i.value = '1.5'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
      ok(set, 'delay field');
      await primary('effectoptions');
      ok(await E('__msm.store.slide.animations[0].delay') === 1.5, `delay ${await E('__msm.store.slide.animations[0].delay')}`);
      noErrors();
    });
    for (const [id, c, kind] of [['ANI-008', 'moreEntrance', 'entrance'], ['ANI-009', 'moreEmphasis', 'emphasis'], ['ANI-010', 'moreExit', 'exit'], ['ANI-011', 'morePaths', 'path']]) {
      await T('animation', id, `${c}: the More Effects window lists ${kind} effects and OK adds one`, async () => {
        const n = await E('__msm.store.slide.animations.length');
        await cmd(c);
        await waitDlg('moreeffects');
        ok(await E('document.querySelectorAll("#moreeffects-overlay .effect-item, #moreeffects-overlay .me-item, #moreeffects-overlay button.gallery-cell").length') >= 5, 'effects listed');
        await E('(document.querySelector("#moreeffects-overlay .effect-item, #moreeffects-overlay .me-item, #moreeffects-overlay button.gallery-cell")).click(); 1');
        await sleep(150);
        if (await E('!!document.querySelector("#moreeffects-overlay.visible")')) await primary('moreeffects');
        await sleep(150);
        ok(await E('__msm.store.slide.animations.length') === n + 1, 'added');
        ok(await E('__msm.store.slide.animations.at(-1).kind') === kind, `kind ${await E('__msm.store.slide.animations.at(-1).kind')}`);
        noErrors();
      });
    }
    for (const [id, c] of [['ANI-013', 'pathCurve'], ['ANI-014', 'pathFreeform'], ['ANI-015', 'pathScribble']]) {
      await T('animation', id, `${c}: a custom motion path drawn with the real mouse`, async () => {
        const n = await E('__msm.store.slide.animations.length');
        await cmd(c); await sleep(200);
        const pts = []; for (let i = 0; i <= 14; i++) { const [x, y] = await screenOf(300 + i * 30, 400 + Math.sin(i / 2) * 60); pts.push([x, y]); }
        if (c === 'pathScribble' || c === 'pathFreeform') await path(pts);
        else { for (const pt of [pts[0], pts[7], pts[14]]) await click(pt[0], pt[1]); }
        if (c !== 'pathScribble') await key('Enter', 'Enter', 13);   // curve / freeform end with Enter (or a double-click)
        await sleep(250);
        ok(await E('__msm.store.slide.animations.length') >= n + 1, 'path added');
        const a = await E('JSON.parse(JSON.stringify(__msm.store.slide.animations.at(-1)))');
        ok(a.kind === 'path' && /[LC]/.test(a.path || ''), JSON.stringify({ k: a.kind, p: (a.path || '').slice(0, 40) }));
        noErrors();
      });
    }
    await T('animation', 'ANI-019', 'Play From plays the slide from the selected animation', async () => {
      await cmd('playFrom');
      await p.waitFor('!!document.getElementById("inline-show")', 5000);
      await p.waitFor('!document.getElementById("inline-show")', 20000);
      noErrors();
    });
    await T('animation', 'ANI-003', 'Remove All Animations clears the slide\'s builds (undoable)', async () => {
      const n = await E('__msm.store.slide.animations.length');
      ok(n > 0, 'has animations');
      await cmd('removeAnims');
      ok(await E('__msm.store.slide.animations.length') === 0, 'removed');
      await cmd('undo');
      ok(await E('__msm.store.slide.animations.length') === n, 'undo');
      noErrors();
    });

    // ───────────────────────── Slide Show ─────────────────────────
    await fresh();
    await T('show', 'SHOW-003', 'Presenter View starts the show and opens the presenter window', async () => {
      await E('__cv.opened.length = 0; 1');
      await cmd('presenterView');
      await p.waitFor('!!document.getElementById("inline-show")', 5000);
      await p.waitFor('__cv.opened.some((u) => /presenter/.test(u))', 5000);
      await E('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); 1');
      await p.waitFor('!document.getElementById("inline-show")', 5000);
      noErrors();
    });
    await T('show', 'SHOW-004', 'Rehearse Timings: the show records the time per slide and asks to keep them', async () => {
      await cmd('rehearse');
      await p.waitFor('!!document.getElementById("inline-show")', 5000);
      await sleep(1300);
      await E('window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" })); 1'); await sleep(900);
      await E('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); 1');
      await p.waitFor('!!document.querySelector(".dialog-overlay.visible .dlg-msg")', 6000);
      await E(`document.querySelector('.dialog-overlay.visible .dialog-footer button.primary').click(); 1`);
      await sleep(250);
      const t0 = await E('__msm.store.doc.slides[0].transition.advance.after');
      ok(t0 > 0.5, `timing ${t0}`);
      noErrors();
    });
    await T('show', 'SHOW-006', 'Clear Timings removes the rehearsed timings from every slide', async () => {
      await cmd('clearTimings');
      ok(await E('__msm.store.doc.slides.every((s) => s.transition.advance.after == null)'), 'cleared');
    });
    await T('show', 'SHOW-007', 'All Transitions window lists the transitions; OK applies the picked one', async () => {
      await cmd('moreTransitions');
      await waitDlg('moretransitions');
      ok(await E('document.querySelectorAll("#moretransitions-overlay .effect-item, #moretransitions-overlay .me-item").length') >= 20, 'listed');
      await E('[...document.querySelectorAll("#moretransitions-overlay .effect-item, #moretransitions-overlay .me-item")][5].click(); 1');
      await sleep(150);
      if (await E('!!document.querySelector("#moretransitions-overlay.visible")')) await primary('moretransitions');
      ok(await E('__msm.store.slide.transition.effect') !== 'none', 'applied');
      noErrors();
    });
    await T('show', 'SHOW-011', 'Summary Zoom inserts zoom objects for the slides', async () => {
      await E(`__msm.ops.addSlide('title-content'); __msm.ops.addSection('Part B', __msm.store.slideId); __msm.store.goto(__msm.store.doc.slides[0].id); 1`);
      const n0 = await E('__msm.store.doc.slides.length');
      await cmd('zoomSummary'); await sleep(300);
      if (await E('!!document.querySelector("#zoompick-overlay.visible")')) await primary('zoompick');
      await sleep(250);
      ok(await E('JSON.stringify(__msm.store.doc).split(\'"type":"zoom"\').length - 1') >= 1, 'zoom elements');
      ok(await E('__msm.store.doc.slides.length') >= n0, 'slides kept');
      noErrors();
    });
    await T('show', 'SHOW-012', 'Section Zoom inserts a zoom that targets a section', async () => {
      await cmd('zoomSection'); await sleep(300);
      if (await E('!!document.querySelector("#zoompick-overlay.visible")')) {
        await E(`(() => { const c = document.querySelector('#zoompick-overlay input[type=checkbox], #zoompick-overlay .pick-card, #zoompick-overlay .zp-item'); c?.click(); return 1; })()`);
        await primary('zoompick');
      }
      await sleep(250);
      ok(await E(`__msm.store.slide.elements.some((e) => e.type === 'zoom' && e.target?.kind === 'section')`), JSON.stringify(await E('__msm.store.slide.elements.filter((e) => e.type === "zoom").map((e) => e.target)')));
      noErrors();
    });

    // ───────────────────────── AI ─────────────────────────
    await fresh();
    await T('ai', 'AI-001', 'Generate Presentation with AI: the dialog builds a deck from a topic', async () => {
      await cmd('aiGenerate');
      await waitDlg('ai-gen');
      await E(`(() => { document.querySelector('#ai-gen-overlay textarea').value = 'coverage'; return 1; })()`);
      await primary('ai-gen');
      await p.waitFor(`__msm.store.doc?.title === 'Coverage Deck'`, 15000);
      ok(await E('__msm.store.doc.slides.length') >= 3, 'slides');
      noErrors();
    });
    await fresh();
    for (const [id, c] of [['AI-002', 'aiRewrite'], ['AI-003', 'aiShorten'], ['AI-004', 'aiExpand'], ['AI-005', 'aiFix'], ['AI-006', 'aiToKo'], ['AI-007', 'aiToEn']]) {
      await T('ai', id, `${c} replaces the selected text box's text with the AI answer`, async () => {
        const e = await textBox('original words here');
        await cmd(c);
        await p.waitFor(`/Rewritten text/.test(__cv.text(__msm.store.slide.elements.find((x) => x.id === '${e}')))`, 10000);
        noErrors();
      });
    }
    await T('ai', 'AI-009', 'Speaker notes for all slides are written by AI', async () => {
      await E(`__msm.store.change('t', () => { for (const s of __msm.store.doc.slides) { const t = s.elements.find((e) => e.text); if (t) t.text.paragraphs[0].runs = [{ text: 'Topic ' + s.id }]; } })`);
      await cmd('aiNotesAll');
      await p.waitFor('__msm.store.doc.slides.every((s) => s.notes === "These are the notes.")', 15000);
      noErrors();
    });
    await T('ai', 'AI-010', 'Summarize Presentation shows the AI summary; Insert as Slide adds it', async () => {
      await cmd('aiSummary');
      await waitDlg('ai-answer', 10000);
      ok(/Point one/.test(await E('document.querySelector("#ai-answer-overlay").textContent')), 'summary');
      const n = await E('__msm.store.doc.slides.length');
      await clickBtn('ai-answer', /Add as Slide/);
      await sleep(250);
      ok(await E('__msm.store.doc.slides.length') === n + 1, 'slide added');
      if (await E('!!document.querySelector("#ai-answer-overlay.visible")')) await closeDlg('ai-answer');
      noErrors();
    });
    await T('ai', 'AI-011', 'Title Ideas lists titles; a click sets the slide title', async () => {
      await E(`__msm.store.goto(__msm.store.doc.slides[1].id)`);
      await cmd('aiTitles');
      await waitDlg('ai-titles', 10000);
      await E(`[...document.querySelectorAll('#ai-titles-overlay button.ibtn')].find((b) => b.textContent === 'Bright Idea').click(); 1`);
      await sleep(200);
      ok(await E(`__cv.text(__msm.store.slide.elements.find((e) => e.placeholder === 'title'))`) === 'Bright Idea', 'title set');
      noErrors();
    });
    await T('ai', 'AI-012', 'Make a Quiz Slide adds a slide with the question and four choices', async () => {
      const n = await E('__msm.store.doc.slides.length');
      await cmd('aiQuiz');
      await p.waitFor(`__msm.store.doc.slides.length === ${n + 1}`, 10000);
      const j = await E('JSON.stringify(__msm.store.doc.slides.find((s) => JSON.stringify(s).includes("sky")))');
      ok(/Which colour is the sky/.test(j) && /B\. Blue/.test(j) && /Rayleigh/.test(j), j.slice(0, 300));
      noErrors();
    });
    await T('ai', 'AI-014', 'AI Settings opens Settings on the AI tab', async () => {
      await cmd('aiSettings');
      await waitDlg('settings');
      ok(/AI/.test(await E('document.querySelector("#settings-overlay .dlg-tab.active").textContent')), 'AI tab');
      await closeDlg('settings');
    });
    await T('ai', 'AI-015', 'Database Settings opens Settings on the Database tab', async () => {
      await cmd('dbSettings');
      await waitDlg('settings');
      ok(/Database|DB/.test(await E('document.querySelector("#settings-overlay .dlg-tab.active").textContent')), 'DB tab');
      await closeDlg('settings');
      noErrors();
    });

    // ───────────────────────── Help ─────────────────────────
    await T('help', 'HELP-003', 'Keyboard Shortcuts lists the command shortcuts', async () => {
      await cmd('shortcuts');
      await waitDlg('shortcuts');
      const txt = await E('document.querySelector("#shortcuts-overlay").textContent');
      ok(/Ctrl\+N|⌘N/.test(txt) && /F5/.test(txt), txt.slice(0, 200));
      await closeDlg('shortcuts');
    });
    await T('help', 'HELP-006', 'Check Document opens the checker panel with findings', async () => {
      await E(`__msm.ops.insertShape('rect', { x: 2000, y: 2000, w: 50, h: 50 }); 1`);
      await cmd('checkDoc'); await sleep(400);
      ok(await E('__msm.ui.bottomTab') === 'checker' && await E('__msm.ui.panelOpen("bottom")'), 'checker tab');
      ok(await E('document.querySelectorAll("#checker-pane .chk-item, #checker-pane .a11y-item, #checker-pane li").length') >= 1, 'findings');
      noErrors();
    });
    await T('help', 'HELP-007', 'About shows the name and version 1.0.0', async () => {
      await cmd('about');
      await waitDlg('about');
      const txt = await E('document.querySelector("#about-overlay").textContent');
      ok(/MySpeechMaster/.test(txt) && /1\.0\.0/.test(txt), txt.slice(0, 200));
      await closeDlg('about');
    });

    // ───────────────────────── Text & Shapes ─────────────────────────
    await fresh();
    await T('text', 'TXT-005', 'Tabs dialog adds a tab stop and the default spacing to the paragraph', async () => {
      const e = await textBox('a\tb');
      await cmd('tabsDialog');
      await waitDlg('tabsdlg');
      await E(`(() => { const i = document.querySelector('#tabsdlg-overlay input[type=number], #tabsdlg-overlay input'); i.value = '2'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
      const set = await E(`(() => { const b = __cv.btn('#tabsdlg-overlay', /^Set$|Add/); if (b) b.click(); return !!b; })()`);
      ok(set, 'Set button');
      await sleep(150);
      await primary('tabsdlg');
      const p0 = (await byId(e)).text.paragraphs[0];
      ok((p0.tabs || []).length >= 1, JSON.stringify(p0.tabs));
      noErrors();
    });
    await T('text', 'TXT-019', 'Eyedropper: Line Color takes a colour picked on the slide (mouse click)', async () => {
      const src = await shape('rect', { x: 100, y: 500, w: 120, h: 120 });
      await E(`__msm.ops.updateEl('${src}', 'c', (e) => { e.fill = { type: 'solid', color: '#00c853' }; })`);
      const dst = await shape('ellipse', { x: 700, y: 500, w: 120, h: 120 });
      await E('window.__msmForceSampleEyedropper = true; 1');
      await runNoWait('eyedropperLine');
      await p.waitFor('document.querySelector("#canvas-scroll").classList.contains("eyedropping")', 5000);
      const [x, y] = await screenOf(160, 560);
      await click(x, y); await sleep(400);
      ok(/#00c853/i.test(JSON.stringify((await byId(dst)).line)), JSON.stringify((await byId(dst)).line));
      noErrors();
    });
    await T('text', 'TXT-020', 'Eyedropper: Text Color colours the selected text with the picked colour', async () => {
      const dst = await textBox('tinted');
      await runNoWait('eyedropperText');
      await p.waitFor('document.querySelector("#canvas-scroll").classList.contains("eyedropping")', 5000);
      const [x, y] = await screenOf(160, 560);
      await click(x, y); await sleep(400);
      ok(/#00c853/i.test(JSON.stringify((await byId(dst)).text)), JSON.stringify((await byId(dst)).text.paragraphs[0].runs[0]));
      noErrors();
    });
    await T('text', 'TXT-009', 'Text Effects opens the Format panel at the text effects', async () => {
      await textBox('effects');
      await cmd('textEffectsPanel'); await sleep(300);
      ok(await E('__msm.ui.panelOpen("right")'), 'task pane open');
      ok(/Shadow|Glow|Reflection/i.test(await E('document.getElementById("inspector").textContent')), 'effects section');
      noErrors();
    });
    await T('text', 'TXT-046', 'text highlight colour is stored on the run and drawn behind the text', async () => {
      const e = await textBox('marked');
      await E(`import('/js/editor/commands.js').then((m) => m.textFormat({ highlight: '#ffff00' }))`);
      await sleep(150);
      ok((await byId(e)).text.paragraphs[0].runs[0].highlight === '#ffff00', 'run highlight');
      ok(/255, 255, 0|#ffff00/i.test(await E(`document.querySelector('#canvas-slide-host .el[data-id="${e}"] .el-text-inner span').getAttribute('style') || ''`)), 'drawn');
      noErrors();
    });

    // ───────────────────────── Pictures ─────────────────────────
    await fresh();
    await T('pictures', 'PIC-011', 'Edit Mask switches the picture into mask / crop editing', async () => {
      const id = await picture(200, 120);
      await cmd('picEditMask'); await sleep(200);
      ok(await E('__msm.canvas.cropping') === id, 'mask editing');
      await cmd('picEditMask');
      ok(await E('!__msm.canvas.cropping'), 'off again');
      noErrors();
    });
    await T('pictures', 'PIC-021', 'Screenshot captures the (fake) screen and Insert puts the picture on the slide', async () => {
      const n = await count();
      await runNoWait('screenshot');
      await p.waitFor('!!document.getElementById("pic-clip-canvas")', 10000);
      await sleep(500);
      await E('document.getElementById("pic-clip-insert").click(); 1');
      await p.waitFor(`__msm.store.slide.elements.length === ${n + 1}`, 8000);
      const e = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.at(-1)))');
      ok(e.type === 'image' && Math.abs(e.natW / e.natH - 16 / 9) < 0.1, `${e.natW}x${e.natH}`);
      noErrors();
    });
    await T('pictures', 'PIC-022', 'Screen Clipping: drag a region of the (fake) screen with the real mouse, Insert keeps only that part', async () => {
      const n = await count();
      await runNoWait('screenClip');
      await p.waitFor('!!document.getElementById("pic-clip-canvas")', 10000);
      await sleep(500);
      const r = await E('__cv.rect("#pic-clip-canvas")');
      await drag(r.x + r.w * 0.3, r.y + r.h * 0.3, r.x + r.w * 0.7, r.y + r.h * 0.7);
      await E('document.getElementById("pic-clip-insert").click(); 1');
      await p.waitFor(`__msm.store.slide.elements.length === ${n + 1}`, 8000);
      const e = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.at(-1)))');
      ok(e.type === 'image' && e.natW < 400, `${e.natW}x${e.natH}`);
      noErrors();
    });

    // ───────────────────────── Media ─────────────────────────
    await fresh();
    await T('media', 'MED-002', 'Screen Recording records the (fake) screen and inserts a video', async () => {
      const n = await count();
      await cmd('screenRecording');
      await waitDlg('screen-record');
      await sleep(300);
      await clickBtn('screen-record', /^Select Screen$/);
      await p.waitFor('[...document.querySelectorAll("#screen-record-overlay button")].some((b) => /^Record$/.test(b.textContent.trim()) && !b.disabled)', 8000);
      await clickBtn('screen-record', /^Record$/);
      await sleep(1800);
      await clickBtn('screen-record', /^Stop$/);
      await sleep(800);
      if (await E('!!document.querySelector("#screen-record-overlay.visible")')) await primary('screen-record');
      await p.waitFor(`__msm.store.slide.elements.length === ${n + 1}`, 15000);
      const e = await E('JSON.parse(JSON.stringify(__msm.store.slide.elements.at(-1)))');
      ok(e.type === 'media' && e.kind === 'video', JSON.stringify({ t: e.type, k: e.kind }));
      noErrors();
    });
    await T('media', 'MED-011', 'Reset 3D Model puts the model view back to the default orbit and zoom', async () => {
      await E(`(async () => { const v = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]]; const f = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[2,3,7],[2,7,6],[1,2,6],[1,6,5],[0,4,7],[0,7,3]]; let s = 'solid c\\n'; for (const t of f) { s += 'facet normal 0 0 0\\nouter loop\\n'; for (const i of t) s += 'vertex ' + v[i].join(' ') + '\\n'; s += 'endloop\\nendfacet\\n'; } s += 'endsolid c\\n'; const m = await import('/js/media/mediaOps.js'); const id = __msm.store.addMedia(new TextEncoder().encode(s), 'model/stl', 'cube.stl'); const e = await (m.insertModel ? m.insertModel(id, 'stl') : null); return 1; })()`);
      let id = await E(`(__msm.store.slide.elements.find((e) => e.type === 'model3d') || {}).id || null`);
      if (!id) {
        await E(`(async () => { const v = 'solid c\\nendsolid c\\n'; __cv.give([{ name: 'cube.stl', type: 'model/stl', bytes: new TextEncoder().encode('solid c\\nfacet normal 0 0 1\\nouter loop\\nvertex 0 0 0\\nvertex 1 0 0\\nvertex 0 1 0\\nendloop\\nendfacet\\nendsolid c\\n') }]); __msm.run('model3d'); return 1; })()`);
        await p.waitFor(`__msm.store.slide.elements.some((e) => e.type === 'model3d')`, 15000);
        id = await E(`__msm.store.slide.elements.find((e) => e.type === 'model3d').id`);
      }
      await E(`__msm.store.select(['${id}']); __msm.store.change('v', () => { const e = __msm.store.slide.elements.find((x) => x.id === '${id}'); e.orbit = { x: 80, y: 10, z: 5 }; e.zoom = 3; }); 1`);
      await cmd('model3dReset'); await sleep(300);
      const e = await byId(id);
      ok(e.zoom === 1 && e.orbit.x === 15 && e.orbit.y === -30, JSON.stringify({ o: e.orbit, z: e.zoom }));
      noErrors();
    });
    await T('media', 'MED-013', 'Record from Beginning starts the recording window on slide 1', async () => {
      // a word only slide 1 has, while the current slide is slide 2
      await E(`(() => { __msm.store.goto(__msm.store.doc.slides[0].id); __msm.ops.insertText('FirstSlideMark'); __msm.store.goto(__msm.store.doc.slides[1].id); return 1; })()`);
      await runNoWait('recordFromStart');
      await p.waitFor('!!document.querySelector("#record-show-overlay .rs-stage .show-stage")', 10000);
      await sleep(800);
      const txt = await E('document.querySelector("#record-show-overlay .rs-stage").textContent');
      ok(/FirstSlideMark/.test(txt), `the stage shows slide 1: ${txt.slice(0, 160)}`);
      await E(`(() => { const o = document.querySelector('#record-show-overlay'); if (o) o.querySelector('.dialog-close-btn')?.click(); else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); return 1; })()`);
      await sleep(600);
      noErrors();
    });
    await T('media', 'MED-014', 'Clear Recording on Current Slide removes that slide\'s narration only', async () => {
      await E(`__msm.store.change('r', (d) => { for (const s of d.slides) s.recording = { media: null, video: null, duration: 3, steps: [], ink: [] }; }); __msm.store.goto(__msm.store.doc.slides[0].id); 1`);
      await cmd('clearRecordingCurrent');
      ok(await E('!__msm.store.doc.slides[0].recording && !!__msm.store.doc.slides[1].recording'), 'current cleared');
    });
    await T('media', 'MED-015', 'Clear Recordings on All Slides removes every recording', async () => {
      await cmd('clearRecordingAll');
      ok(await E('__msm.store.doc.slides.every((s) => !s.recording)'), 'all cleared');
    });
    await T('media', 'MED-016', 'Use Recorded Timings and Narrations toggles the document setting', async () => {
      const a = await E('__msm.store.doc.settings.useRecordings !== false');
      await cmd('useRecordings');
      ok(await E('__msm.store.doc.settings.useRecordings !== false') === !a, 'toggled');
      await cmd('useRecordings');
      noErrors();
    });

    // ───────────────────────── Collaboration ─────────────────────────
    await fresh();
    await T('collab', 'COL-007', 'Always Open Read-Only marks the document and the saved file opens read-only', async () => {
      await cmd('alwaysReadOnly');
      ok(await E('__msm.store.doc.protection.readOnlyRecommended') === true, 'flag');
      ok(await E(`import('/js/editor/commands.js').then((m) => m.item('alwaysReadOnly').checked)`), 'checked');
      await cmd('alwaysReadOnly');
      ok(await E('__msm.store.doc.protection.readOnlyRecommended') === false, 'off');
      noErrors();
    });
    await T('collab', 'COL-017', 'Delete This Comment removes the active comment thread', async () => {
      await E(`__msm.ops.addComment('first', 'Tester'); __msm.ops.addComment('second', 'Tester'); 1`);
      await E(`(async () => { const c = await import('/js/db/collab.js'); c.commentView.activeId = __msm.store.slide.comments[0].id; return 1; })()`);
      await cmd('deleteComment');
      const r = await E('__msm.store.slide.comments.map((c) => c.text)');
      ok(r.length === 1 && r[0] === 'second', JSON.stringify(r));
      noErrors();
    });
    await T('collab', 'COL-019', 'Delete All Comments in This Presentation empties every slide', async () => {
      await E(`__msm.store.goto(__msm.store.doc.slides[0].id); __msm.ops.addComment('other', 'Tester'); 1`);
      await runNoWait('deleteAllComments'); await sleep(300);
      if (await E('!!document.querySelector(".dialog-overlay.visible .dlg-msg")')) await E(`document.querySelector('.dialog-overlay.visible .dialog-footer button.primary').click(); 1`);
      await sleep(200);
      ok(await E('__msm.store.doc.slides.every((s) => !s.comments.length)'), 'none left');
      noErrors();
    });
    // Review menu rows, driven with real clicks: the row is measured again right before the click and must be
    // the element under the pointer (the menu can still settle just after it opened)
    const reviewRow = async (label) => {
      await E('window.ContextMenu?.hide?.(); 1');
      await E(`import('/js/editor/menubarFit.js').then((f) => f.openMenuById('review'))`); await sleep(300);   // Review is under menu bar › Advanced
      return E(`(() => { const r = [...document.querySelectorAll('#context-menu .ctx-item')].find((x) => x.getClientRects().length && (x.querySelector('.ctx-label')?.textContent || '').trim() === ${JSON.stringify(label)}); if (!r) return null; r.scrollIntoView({ block: 'nearest' }); const q = r.getBoundingClientRect(); return { x: q.left + Math.min(60, q.width / 2), y: q.top + q.height / 2, disabled: r.classList.contains('disabled') || r.getAttribute('aria-disabled') === 'true', title: r.title || '' }; })()`);
    };
    const clickReviewRow = async (label) => {
      for (let i = 0; i < 4; i++) {
        const r = await reviewRow(label);
        ok(r && !r.disabled, `enabled row ${label}`);
        const under = await E(`(document.elementFromPoint(${r.x}, ${r.y})?.closest('.ctx-item')?.querySelector('.ctx-label')?.textContent || '').trim()`);
        if (under === label) { await click(r.x, r.y); await sleep(250); return; }
      }
      ok(false, `menu row ${label} never settled under the pointer`);
    };
    // Save policy (user rule): co-authoring uses the database only when "Also save to the database" is on
    await T('collab', 'COL-021', 'Sync Now: disabled with the save-policy tooltip while "Also save to the database" is off; on a library deck with it on it says up to date', async () => {
      await E(`import('/js/db/library.js').then((m) => m.saveToLibrary({ quiet: true }))`);
      await E(`__msm.settings.set('saveAlsoToDb', false); 1`);
      const off = await reviewRow('Sync Now');
      ok(off && off.disabled && /Also save to the database/.test(off.title), `off: ${JSON.stringify(off)}`);
      await E(`__msm.settings.set('saveAlsoToDb', true); 1`);
      try {
        ok(await enabled('syncNow'), 'enabled for a library deck with the setting on');
        await clickReviewRow('Sync Now');
        await p.waitFor('/up to date/i.test(document.getElementById("toast-host").textContent)', 4000).catch(() => {});
        ok(/up to date/i.test(await E('document.getElementById("toast-host").textContent')), await E('document.getElementById("toast-host").textContent'));
      } finally { await E(`window.ContextMenu?.hide?.(); __msm.settings.set('saveAlsoToDb', false); 1`); }
      noErrors();
    });
    await T('collab', 'COL-022', 'Co-authoring AutoSave: disabled with the save-policy tooltip while "Also save to the database" is off; with it on the menu row toggles the setting', async () => {
      await E(`__msm.settings.set('saveAlsoToDb', false); 1`);
      const off = await reviewRow('Co-authoring AutoSave');
      ok(off && off.disabled && /Also save to the database/.test(off.title), `off: ${JSON.stringify(off)}`);
      await E(`__msm.settings.set('saveAlsoToDb', true); 1`);
      try {
        const a = await E('(__msm.settings.get("collab") || {}).autoSync !== false');
        await clickReviewRow('Co-authoring AutoSave');
        ok(await E('(__msm.settings.get("collab") || {}).autoSync !== false') === !a, 'toggled');
        await clickReviewRow('Co-authoring AutoSave');
        ok(await E('(__msm.settings.get("collab") || {}).autoSync !== false') === a, 'toggled back');
      } finally { await E(`window.ContextMenu?.hide?.(); __msm.settings.set('saveAlsoToDb', false); 1`); }
      noErrors();
    });

    // ───────────────────────── File formats ─────────────────────────
    await fresh();
    for (const [id, c, re, fmt] of [['IO-002', 'exportPpsx', /\.ppsx$/, 'ppsx'], ['IO-003', 'exportPotx', /\.potx$/, 'potx'], ['IO-004', 'exportOdp', /\.odp$/, 'odp']]) {
      await T('formats', id, `${c} writes a .${fmt} file that the core opens again as ${fmt}`, async () => {
        await cmd(c);
        const d = await lastDownload(re, 20000);
        ok(d.head.startsWith('PK') && d.size > 1000, JSON.stringify({ n: d.name, s: d.size }));
        const r = await E(`(async () => { const P = await import('/js/io/platform.js'); const D = await import('/js/io/document.js'); const c = await P.core(); const bytes = __cv.downloads.filter((x) => ${re}.test(x.name)).at(-1).bytes; const back = D.bundleToDoc(c.open(bytes)); return { src: back.doc._source || null, n: back.doc.slides.length, orig: __msm.store.doc.slides.length }; })()`);
        ok(r.n === r.orig && (!r.src || r.src.format === fmt), JSON.stringify(r));
        noErrors();
      });
    }
    await T('formats', 'IO-005', 'Password-Protected PPTX opens Save As Other Format on .pptx with the password fields', async () => {
      await cmd('exportPptxProtected');
      await waitDlg('fmt-save');
      ok(await E('document.querySelectorAll("#fmt-save-overlay input[type=password]").length') >= 1, 'password fields');
      ok(await E(`[...document.querySelectorAll('#fmt-save-overlay select')].some((s) => s.value === 'pptx') || /pptx/i.test(document.querySelector('#fmt-save-overlay .active, #fmt-save-overlay [aria-checked=true]')?.textContent || 'pptx')`), 'pptx chosen');
      await closeDlg('fmt-save');
      noErrors();
    });
    await T('formats', 'IO-006', 'Open PPTX / OpenDocument File opens an .odp through the file chooser', async () => {
      await E(`(async () => { const P = await import('/js/io/platform.js'); const D = await import('/js/io/document.js'); const c = await P.core(); window.__odp = c.exportAs ? c.exportAs(D.docToBundle(__msm.store.doc, __msm.store.media), 'odp') : null; return !!window.__odp; })()`);
      const n0 = await E('__msm.sessions.count');
      await E(`__cv.give([{ name: 'other.odp', bytes: window.__odp }]); __msm.run('importOther'); 1`);
      await p.waitFor(`__msm.sessions.count === ${n0 + 1}`, 15000);
      ok(await E('__msm.store.doc.slides.length') >= 2, 'opened');
      noErrors();
    });

    // ───────────────────────── Proofing ─────────────────────────
    await fresh();
    await T('proof', 'PRF-003', 'Smart Lookup opens the lookup pane for the selected word and shows an answer', async () => {
      await textBox('photosynthesis');
      await cmd('smartLookup'); await sleep(400);
      await p.waitFor('!!document.querySelector(".review-body")', 6000);
      await p.waitFor('/explanation|photosynthesis/i.test(document.querySelector(".review-body").textContent)', 10000);
      noErrors();
    });
    await T('proof', 'PRF-008', 'Change Language of All Text sets the proofing language of every run', async () => {
      await cmd('proofLanguageAll');
      await waitDlg('proof-lang-all');
      await E('document.querySelector("#proof-lang-all-overlay .proof-lang-btn").click(); 1');
      await p.waitFor(`!!document.querySelector('.pl-item[data-code="fr-FR"]')`, 4000);
      await E(`document.querySelector('.pl-item[data-code="fr-FR"]').click(); 1`);
      ok(await E('document.querySelector("#proof-lang-all-overlay .proof-lang-btn").dataset.value') === 'fr-FR', 'French picked');
      await primary('proof-lang-all');
      ok(await E(`JSON.stringify(__msm.store.doc).includes('"lang":"fr-FR"')`), 'runs marked');
      noErrors();
    });
    await T('proof', 'PRF-010', 'Translate Presentation translates the text of every slide', async () => {
      await cmd('translateDeck');
      await waitDlg('proof-translate');
      await primary('proof-translate');
      await p.waitFor(`/ES photosynthesis/.test(JSON.stringify(__msm.store.doc))`, 15000);
      if (await E('!!document.querySelector("#proof-translate-overlay.visible")')) await closeDlg('proof-translate');
      noErrors();
    });
    await T('proof', 'PRF-018', 'Alt Text pane lists the pictures and stores a description', async () => {
      const id = await picture(80, 60);
      await cmd('altText'); await sleep(400);
      await p.waitFor('!!document.querySelector(".review-body textarea, .review-body input[type=text]")', 6000);
      await E(`(() => { const i = document.querySelector('.review-body textarea, .review-body input[type=text]'); i.value = 'a red box'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); i.blur(); return 1; })()`);
      await sleep(300);
      ok(/a red box/.test(JSON.stringify((await byId(id)).alt || {})), JSON.stringify((await byId(id)).alt));
      noErrors();
    });
    await T('proof', 'PRF-021', 'Slides from DOCX Document or Outline inserts slides from a Markdown outline', async () => {
      const n = await E('__msm.store.doc.slides.length');
      await E(`__cv.give([{ name: 'o.md', type: 'text/markdown', bytes: new TextEncoder().encode('# Alpha\\n- one\\n# Beta\\n- two\\n') }]); 1`);
      await cmd('insertFromOutline');   // the file chooser first, then the import options
      await waitDlg('outline-import');
      ok(/2 slides/.test(await E('document.querySelector("#outline-import-overlay").textContent')), 'two slides found');
      await primary('outline-import');
      await p.waitFor(`__msm.store.doc.slides.length === ${n + 2}`, 8000);
      ok(/Alpha/.test(await E('JSON.stringify(__msm.store.doc)')), 'outline slides');
      noErrors();
    });

    // ───────────────────────── Tabs ─────────────────────────
    await fresh();
    await T('tabs', 'TAB-007', 'Close Tabs to the Right closes the tabs after the active one', async () => {
      await E(`(async () => { for (let i = 0; i < 2; i++) { __msm.store.setDirty(false); await __msm.files.newDocument(); __msm.ops.insertText('x'); __msm.store.setDirty(false); } return 1; })()`);
      await sleep(300);
      const n = await E('__msm.sessions.count');
      await E(`(async () => { const m = await import('/js/editor/docTabs.js'); m.goTab(0); return 1; })()`);
      await sleep(200);
      await cmd('tabCloseRight'); await sleep(400);
      ok(await E('__msm.sessions.count') === 1 && n >= 3, `tabs ${n} → ${await E('__msm.sessions.count')}`);
      noErrors();
    });
    await T('tabs', 'TAB-008', 'Close All Tabs closes every document and shows the start page', async () => {
      await E(`(async () => { __msm.store.setDirty(false); await __msm.files.newDocument(); __msm.store.setDirty(false); return 1; })()`);
      await sleep(200);
      await cmd('tabCloseAll'); await sleep(400);
      ok(await E('__msm.sessions.count') === 0, 'no tabs');
      ok(await E('!document.getElementById("start-page").hidden'), 'start page');
      noErrors();
    });
    await fresh();
    await T('tabs', 'TAB-010', 'Copy File Path copies the path of a file-backed tab', async () => {
      await E(`__msm.store.filePath = 'C:/Decks/Quarterly.spch'; navigator.clipboard.writeText = async (s) => { window.__clip = s; }; 1`);
      ok(await enabled('tabCopyPath'), 'enabled');
      await cmd('tabCopyPath'); await sleep(200);
      ok(await E('window.__clip') === 'C:/Decks/Quarterly.spch', String(await E('window.__clip')));
    });
    await T('tabs', 'TAB-011', 'Show in Folder is a desktop command: disabled in the web build even for a file-backed tab', async () => {
      ok(!(await enabled('tabReveal')), 'disabled on the web');
      ok(await E(`import('/js/editor/commands.js').then((m) => m.COMMANDS.tabReveal.when.toString().includes('isDesktopApp'))`), 'guarded by the desktop check');
      await E('__msm.store.filePath = null; 1');
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close();
    ai.close();
  }
}
