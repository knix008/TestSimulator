// E2E for the 'online' package, driven through the real UI (menus, dialogs, Task Pane, real mouse
// over CDP): Online Pictures / Stock Images / Stock Videos / Online 3D Models against a fake
// Openverse + Wikimedia Commons server started here (no Internet in tests), filters, multi-select,
// attribution as alt text + caption, the offline message and the image-library fallback; the
// Add-ins manager; Live Poll insert, the web voting page (vote.html?bc=1) answering over the
// BroadcastChannel, live results in the show, reveal by clicking the poll, CSV, clear; QR code,
// timer running in the show, progress bar on every slide, agenda + update, lorem ipsum; Task Pane
// audit of the add-in sections; add-in pictures for the PPTX file and the round trip. MSM_NET=1 adds
// one smoke test against the real services.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { launch, page, sleep, freePort } from './cdp.mjs';
import { AUDIT_JS } from './paneAudit.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

// ── a tiny PNG encoder (solid colour) for the fake image service ──
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }
function png(w, h, [r, g, b]) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const COLORS = { red: [220, 30, 30], blue: [30, 60, 220], green: [40, 170, 60], yellow: [245, 215, 40], gray: [128, 128, 128] };
const STL = (() => {
  const v = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [1, 2, 6], [1, 6, 5], [0, 4, 7], [0, 7, 3]];
  let s = 'solid cube\n';
  for (const t of f) { s += 'facet normal 0 0 0\nouter loop\n'; for (const i of t) s += `vertex ${v[i].join(' ')}\n`; s += 'endloop\nendfacet\n'; }
  return Buffer.from(`${s}endsolid cube\n`);
})();

/** Fake Openverse (/ov/v1/images/) and Wikimedia Commons (/w/api.php) with CORS, images, media. */
export async function fakeServices() {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const log = [];
  let clip = Buffer.alloc(0);
  const ov = (q) => {
    if (q === 'nothing') return { result_count: 0, page_count: 0, results: [] };
    const list = [['red', 'by', 1200, 800], ['blue', 'by-nc', 800, 1200], ['green', 'cc0', 900, 900], ['yellow', 'by-sa', 1600, 900], ['red', 'by-nd', 700, 700], ['blue', 'by', 1000, 600]];
    return { result_count: 12, page_count: 2, results: list.map(([c, lic, w, h], i) => ({ id: `ov-${q}-${i}`, title: `${q} ${c} ${i}`, creator: `Author ${i}`, url: `${base}/img/${c}-big-${i}.png`, thumbnail: `${base}/img/${c}-${i}.png`,
      foreign_landing_url: `${base}/landing/${i}`, license: lic, license_version: lic === 'cc0' ? '1.0' : '4.0', license_url: `https://creativecommons.org/licenses/${lic}/4.0/`, provider: 'testprovider', width: w, height: h, filetype: 'png' })) };
  };
  const wc = (sp) => {
    const prop = sp.get('prop'), q = sp.get('gsrsearch') || '';
    const meta = (artist, lic) => ({ Artist: { value: `<a href="//x">${artist}</a>` }, LicenseShortName: { value: lic }, LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' } });
    if (prop === 'videoinfo') return { query: { pages: [{ pageid: 501, ns: 6, title: 'File:Sea waves.webm', index: 1, videoinfo: [{ url: `${base}/media/clip.webm`, thumburl: `${base}/img/blue-v.png`, width: 320, height: 180, duration: 2.5, mime: 'video/webm', descriptionurl: `${base}/wiki/sea`, extmetadata: meta('Video Maker', 'CC BY-SA 4.0'), derivatives: [{ src: `${base}/media/clip.webm`, type: 'video/webm; codecs="vp8"', height: 180 }] }] }] } };
    if (/application\/sla/.test(q)) return { query: { pages: [{ pageid: 601, ns: 6, title: 'File:Unit cube.stl', index: 1, imageinfo: [{ url: `${base}/media/cube.stl`, thumburl: `${base}/img/gray-3d.png`, width: 640, height: 480, mime: 'application/sla', descriptionurl: `${base}/wiki/cube`, extmetadata: meta('Modeler', 'CC0') }] }] } };
    return { continue: { gsroffset: 20 }, query: { pages: [
      { pageid: 701, ns: 6, title: 'File:Red apple.png', index: 1, imageinfo: [{ url: `${base}/img/red-big-c1.png`, thumburl: `${base}/img/red-c1.png`, width: 1200, height: 800, mime: 'image/png', descriptionurl: `${base}/wiki/apple`, extmetadata: meta('Jane Doe', 'CC BY-SA 4.0') }] },
      { pageid: 702, ns: 6, title: 'File:Blue door.png', index: 2, imageinfo: [{ url: `${base}/img/blue-big-c2.png`, thumburl: `${base}/img/blue-c2.png`, width: 800, height: 1200, mime: 'image/png', descriptionurl: `${base}/wiki/door`, extmetadata: meta('John Roe', 'GFDL') }] },
      { pageid: 703, ns: 6, title: 'File:Green field.png', index: 3, imageinfo: [{ url: `${base}/img/green-big-c3.png`, thumburl: `${base}/img/green-c3.png`, width: 900, height: 900, mime: 'image/png', descriptionurl: `${base}/wiki/field`, extmetadata: meta('Anon', 'Public domain') }] },
    ] } };
  };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, base);
    log.push(u.pathname + u.search);
    const head = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': '*', 'Cache-Control': 'no-store' };
    if (req.method === 'OPTIONS') { res.writeHead(204, head).end(); return; }
    if (req.method === 'POST' && u.pathname === '/upload/clip.webm') { const parts = []; req.on('data', (d) => parts.push(d)); req.on('end', () => { clip = Buffer.concat(parts); res.writeHead(200, head).end('ok'); }); return; }
    const json = (o, code = 200) => { res.writeHead(code, { ...head, 'Content-Type': 'application/json' }).end(JSON.stringify(o)); };
    if (u.pathname === '/ov/v1/images/') { const q = u.searchParams.get('q'); if (q === 'fail') return json({ detail: 'boom' }, 500); return json(ov(q)); }
    if (u.pathname === '/w/api.php') return json(wc(u.searchParams));
    let m;
    if ((m = /^\/img\/(\w+)-(big-)?/.exec(u.pathname))) { const c = COLORS[m[1]] || COLORS.gray; res.writeHead(200, { ...head, 'Content-Type': 'image/png' }).end(png(m[2] ? 120 : 48, m[2] ? 80 : 32, c)); return; }
    if (u.pathname === '/media/clip.webm') { res.writeHead(200, { ...head, 'Content-Type': 'video/webm' }).end(clip); return; }
    if (u.pathname === '/media/cube.stl') { res.writeHead(200, { ...head, 'Content-Type': 'application/sla' }).end(STL); return; }
    res.writeHead(404, head).end('not found');
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { base, log, server, clipSize: () => clip.length };
}

const HELPERS = `
window.__ot = {
  rect(sel, root = document) { const el = typeof sel === 'string' ? root.querySelector(sel) : sel; if (!el) return null; el.scrollIntoView?.({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; },
  menuItem(label) { const it = [...document.querySelectorAll('#context-menu .ctx-item, .ctx-submenu .ctx-item')].filter((x) => x.offsetParent).find((x) => x.querySelector('.ctx-label')?.textContent.trim() === label); return it ? this.rect(it) : null; },
  menuLabels() { return [...document.querySelectorAll('#context-menu .ctx-item .ctx-label, .ctx-submenu .ctx-item .ctx-label')].filter((x) => x.offsetParent).map((x) => x.textContent.trim()); },
  dlg() { return [...document.querySelectorAll('.dialog-overlay.visible')].at(-1) || null; },
  dlgBtn(text) { const d = this.dlg(); const b = d && [...d.querySelectorAll('.dialog-footer button')].find((x) => x.textContent.trim() === text || x.id === text); return b ? this.rect(b) : null; },
  inDlg(sel) { const d = this.dlg(); const el = d && d.querySelector(sel); return el ? this.rect(el) : null; },
  paneBtn(text) { const b = [...document.querySelectorAll('#inspector button')].find((x) => x.textContent.trim() === text || x.title === text); return b ? this.rect(b) : null; },
  node(id) { return document.querySelector('#canvas-slide-host .el[data-id="' + id + '"]'); },
  els(type) { return __msm.store.slide.elements.filter((e) => e.type === type); },
  setSelect(sel, value, root) { const s = (root || this.dlg()).querySelector(sel); s.value = value; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value; },
};
1`;

export async function run(url, test) {
  const downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'msm-online-dl-'));
  const fake = await fakeServices();
  const b = await launch({ width: 1500, height: 950, extraArgs: ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  let p, vote = null;
  try {
    p = await page(b);
    await p.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    await p.goto(url);
    const services = { openverseApi: `${fake.base}/ov/v1`, commonsApi: `${fake.base}/w/api.php` };
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0, showStart: false, onlineServices: ${JSON.stringify(services)} })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED|ERR_INTERNET_DISCONNECTED|net::ERR|AbortError|play\(\) request|fullscreen|Permissions check failed|Failed to load resource: the server responded with a status of 500/i.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = (type, x, y, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : (extra.button || 'left'), buttons: type === 'mousePressed' ? (extra.button === 'right' ? 2 : 1) : 0, clickCount: type === 'mouseMoved' ? 0 : (extra.clickCount || 1), modifiers: extra.modifiers || 0 });
    const click = async (r, what = '', extra = {}) => { ok(r, `not found: ${what}`); await mouse('mouseMoved', r.cx, r.cy); await mouse('mousePressed', r.cx, r.cy, extra); await mouse('mouseReleased', r.cx, r.cy, extra); await sleep(extra.wait ?? 220); };
    const hover = async (r, what) => { ok(r, `not found: ${what}`); await mouse('mouseMoved', r.cx - 3, r.cy); await sleep(60); await mouse('mouseMoved', r.cx, r.cy); await sleep(350); };
    const pick = async (...labels) => { for (const [i, l] of labels.entries()) { let r = null; for (let k = 0; k < 25 && !r; k++) { r = await E(`__ot.menuItem(${JSON.stringify(l)})`); if (!r) await sleep(100); } ok(r, `menu item ${l} (have: ${(await E('__ot.menuLabels()')).join(' | ')})`); if (i < labels.length - 1) await hover(r, l); else await click(r, l); } await sleep(300); };
    const closeDialogs = async () => { if (await E('document.querySelectorAll(".dialog-overlay.visible").length')) { await E('document.querySelectorAll(".dialog-overlay.visible .dialog-close-btn").forEach((x) => x.click()); 1'); await sleep(300); } };
    const menubar = async (id, ...labels) => {
      await closeDialogs();
      // the menu sometimes closes again right after opening (headless focus): open it once more
      for (let k = 0; k < 3; k++) { if (!(await E(`!document.getElementById('menubar-${id}') && import('/js/editor/menubarFit.js').then((f) => f.openMenuById('${id}'))`))) await click(await E(`__ot.rect('#menubar-${id}')`), `menubar ${id}`); await sleep(250); if (await E(`!!__ot.menuItem(${JSON.stringify(labels[0])})`)) break; await E(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); 1`); await sleep(200); }
      await pick(...labels);
    };
    const dlgOpen = (id) => p.waitFor(`!!document.querySelector('#${id}-overlay.visible')`, 8000);
    const dlgClosed = (id) => p.waitFor(`!document.querySelector('#${id}-overlay.visible')`, 15000);
    const typeIn = async (sel, text) => { await click(await E(`__ot.inDlg(${JSON.stringify(sel)})`), sel); await E(`(() => { const i = __ot.dlg().querySelector(${JSON.stringify(sel)}); i.focus(); i.select?.(); return 1; })()`); await p.type(text); await sleep(120); };
    const search = async (text) => { await typeIn('[data-testid=onl-q]', text); await click(await E('__ot.inDlg("[data-testid=onl-go]")'), 'search'); await p.waitFor('!__onl.st.busy', 10000); await sleep(300); };
    const tiles = () => E('[...__ot.dlg().querySelectorAll(".onl-tile")].filter((x) => !x.hidden).map((x) => x.dataset.id)');
    const key = async (k) => { await E(`window.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, code: ${JSON.stringify(k)}, bubbles: true }))`); await sleep(150); };
    const select1 = async (id) => { await E(`__msm.store.select(['${id}']); __msm.ui.showInspector?.('format'); 1`); await sleep(300); };
    const ids = {};

    await test('setup', 'boot with the fake Openverse / Commons endpoints, a new document of three titled slides', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await sleep(300);
      await E(HELPERS);
      await E('__msm.run("new")');
      await sleep(500);
      await E(`(async () => {
        const o = __msm.ops, st = __msm.store;
        const setTitle = (s, txt) => { const te = s.elements.find((e) => e.placeholder === 'title') || s.elements.find((e) => e.text); if (te) te.text.paragraphs[0].runs[0].text = txt; };
        st.change('titles', (d) => setTitle(d.slides[0], 'Welcome'));
        o.addSlide(null); st.change('t2', (d) => setTitle(d.slides[1], 'Market'));
        o.addSlide(null); st.change('t3', (d) => setTitle(d.slides[2], 'Plan'));
        st.goto(st.doc.slides[0].id);
        return 1; })()`);
      ok(await E('__msm.store.doc.slides.length') === 3, 'three slides');
      ok(await E('__msm.settings.get("onlineServices").openverseApi') === services.openverseApi, 'fake endpoints');
      noErrors();
    });

    await test('pictures', '[F:ONL-001] Insert › Online Pictures…: suggestions, search through Openverse, lazy thumbnails, preview with author / licence / attribution, insert with alt text and caption', async () => {
      await menubar('insert', 'Pictures', 'Online Pictures…');
      await dlgOpen('onlinemedia');
      ok(await E('!!__ot.inDlg("[data-testid=onl-chips]")'), 'suggestions before a search');
      ok(await E('__ot.dlg().querySelectorAll(".onl-tabs button svg").length') === 6, 'six tabs with icons');
      await search('cat');
      const req = fake.log.filter((x) => x.startsWith('/ov/v1/images/')).at(-1);
      ok(req && /q=cat/.test(req) && /page_size=20/.test(req) && /mature=false/.test(req), `request ${req}`);
      const list = await tiles();
      ok(list.length === 6, `tiles ${list.length}`);
      await p.waitFor('[...__ot.dlg().querySelectorAll(".onl-tile img")].filter((i) => i.complete && i.naturalWidth > 0).length >= 6', 8000);
      await click(await E(`__ot.inDlg('.onl-tile[data-id="${list[0]}"]')`), 'tile');
      const prev = await E('__ot.dlg().querySelector("[data-testid=onl-preview]").textContent');
      ok(/cat red 0/.test(prev) && /Author 0/.test(prev) && /CC BY 4\.0/.test(prev), `preview ${prev}`);
      ok(/"cat red 0" by Author 0, licensed under CC BY 4\.0/.test(await E('__ot.dlg().querySelector("[data-testid=onl-attr]").textContent')), 'attribution');
      ok(await E('__ot.dlg().querySelector("[data-testid=onl-caption] input").checked'), 'caption on by default');
      await click(await E('__ot.dlgBtn("onl-insert")'), 'Insert');
      await dlgClosed('onlinemedia');
      const el = await E(`(() => { const e = __msm.store.selected()[0]; return e && { type: e.type, alt: e.alt, cap: e.objCaption, online: e.online, mime: __msm.store.doc.media[e.media]?.mime, natW: e.natW }; })()`);
      ok(el?.type === 'image' && el.mime === 'image/png' && el.natW === 120, JSON.stringify(el));
      ok(/cat red 0/.test(el.alt.text) && /CC BY 4\.0/.test(el.alt.text) && el.alt.decorative === false, 'alt text');
      ok(el.cap?.on && /Author 0/.test(el.cap.text), 'caption');
      ok(el.online.provider === 'openverse' && el.online.license === 'CC BY 4.0' && /landing\/0/.test(el.online.landing), 'source record');
      ok(fake.log.some((x) => x === '/img/red-big-0.png'), 'the full picture was downloaded');
      ids.pic = await E('__msm.store.selected()[0].id');
      noErrors();
    });

    await test('pictures', '[F:ONL-019] [F:ONL-002] Stock Images: licence / layout / colour / size filters, Creative Commons only on Commons, Ctrl+click picks several, Insert (2)', async () => {
      await menubar('insert', 'Pictures', 'Stock Images…');
      await dlgOpen('onlinemedia');
      ok(/Stock Images/.test(await E('__ot.dlg().querySelector(".dlg-title-text").textContent')), 'title');
      await search('dog');
      await E('__ot.setSelect("[data-testid=onl-f-license]", "commercial")');
      await p.waitFor('!__onl.st.busy', 8000); await sleep(300);
      ok(/license_type=commercial/.test(fake.log.filter((x) => x.startsWith('/ov/')).at(-1)), 'licence goes to Openverse');
      // the illustrations tab asks for that category
      await click(await E('__ot.inDlg(".onl-tabs button[data-tab=illustrations]")'), 'tab');
      await p.waitFor('!__onl.st.busy', 8000); await sleep(200);
      ok(/category=illustration/.test(fake.log.filter((x) => x.startsWith('/ov/')).at(-1)), 'category');
      await click(await E('__ot.inDlg(".onl-tabs button[data-tab=images]")'), 'tab');
      await E('__ot.setSelect("[data-testid=onl-f-license]", "any")');
      await p.waitFor('!__onl.st.busy', 8000);
      // Wikimedia Commons: GFDL is not Creative Commons
      await click(await E('__ot.inDlg(".onl-src button[data-src=commons]")'), 'Commons');
      await p.waitFor('!__onl.st.busy', 8000); await sleep(300);
      ok(/gsrsearch=dog/.test(fake.log.filter((x) => x.startsWith('/w/')).at(-1)), 'commons request');
      let list = await tiles();
      ok(list.length === 2 && list.every((x) => x.startsWith('wc:')), `CC only ${list}`);
      await click(await E('__ot.inDlg("[data-testid=onl-cc] input")'), 'CC only');
      await p.waitFor('!__onl.st.busy', 8000); await sleep(300);
      ok((await tiles()).length === 3, 'GFDL shown when CC only is off');
      await E('__ot.setSelect("[data-testid=onl-f-orientation]", "tall")');
      await p.waitFor('!__onl.st.busy', 8000); await sleep(300);
      ok(JSON.stringify(await tiles()) === '["wc:702"]', 'vertical only');
      await E('__ot.setSelect("[data-testid=onl-f-orientation]", "any")');
      await p.waitFor('!__onl.st.busy', 8000);
      // colour: thumbnails are analysed, other colours disappear
      await click(await E('__ot.inDlg(".onl-src button[data-src=openverse]")'), 'Openverse');
      await p.waitFor('!__onl.st.busy', 8000);
      await E('__ot.setSelect("[data-testid=onl-f-color]", "red")');
      await p.waitFor('!__onl.st.busy && [...__ot.dlg().querySelectorAll(".onl-tile")].length === 6 && __onl.st.summaries.size === 6 && [...__onl.st.summaries.values()].every(Boolean)', 10000);
      await sleep(200);
      list = await tiles();
      ok(list.length === 2 && list.every((id) => /^ov:ov-dog-(0|4)$/.test(id)), `red only ${list}`);
      await E('__ot.setSelect("[data-testid=onl-f-color]", "any")');
      await p.waitFor('!__onl.st.busy', 8000); await sleep(300);
      await E('__ot.setSelect("[data-testid=onl-f-size]", "large")');
      await p.waitFor('!__onl.st.busy', 8000); await sleep(300);
      ok(/size=large/.test(fake.log.filter((x) => x.startsWith('/ov/')).at(-1)), 'size to Openverse');
      await E('__ot.setSelect("[data-testid=onl-f-size]", "any")');
      await p.waitFor('!__onl.st.busy', 8000); await sleep(300);
      // several at once
      list = await tiles();
      await click(await E(`__ot.inDlg('.onl-tile[data-id="${list[1]}"]')`), 'tile 1');
      await click(await E(`__ot.inDlg('.onl-tile[data-id="${list[2]}"]')`), 'tile 2', { modifiers: 2 });
      ok(/Insert 2/.test(await E('__ot.dlg().querySelector("#onl-insert").textContent')), 'Insert 2');
      await click(await E('__ot.dlg().querySelector("[data-testid=onl-caption] input") && __ot.inDlg("[data-testid=onl-caption] input")'), 'caption off');
      const before = await E('__msm.store.slide.elements.length');
      await click(await E('__ot.dlgBtn("onl-insert")'), 'Insert');
      await dlgClosed('onlinemedia');
      const added = await E(`__msm.store.slide.elements.slice(${before}).map((e) => ({ x: e.x, cap: !!e.objCaption, src: e.online?.provider }))`);
      ok(added.length === 2 && added[1].x - added[0].x === 24 && !added[0].cap && added.every((a) => a.src === 'openverse'), JSON.stringify(added));
      noErrors();
    });

    await test('pictures', '[F:ONL-020] offline: a clear message, retry, and the built-in image library instead; a failing service says so', async () => {
      await menubar('insert', 'Pictures', 'Online Pictures…');
      await dlgOpen('onlinemedia');
      await search('fail');
      ok(await E('!!__ot.inDlg("[data-testid=onl-error]")'), 'service error shown');
      await p.send('Network.enable');
      await p.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await sleep(200);
      await search('cat');
      ok(await E('!!__ot.inDlg("[data-testid=onl-offline]")'), 'offline message');
      ok(/offline/i.test(await E('__ot.dlg().querySelector("[data-testid=onl-offline]").textContent')), 'says offline');
      await p.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      await sleep(200);
      const lib = await E('(() => { const b = [...__ot.dlg().querySelectorAll("[data-testid=onl-offline] button")].find((x) => /Image Library/.test(x.textContent)); return b ? __ot.rect(b) : null; })()');
      await click(lib, 'Use Image Library');
      await dlgClosed('onlinemedia');
      await p.waitFor('!!document.getElementById("imglib-dock") && document.getElementById("imglib-dock").offsetParent !== null', 6000);
      noErrors();
    });

    await test('media', '[F:ONL-003] Insert › Video › Stock Videos…: Commons video search, the webm is downloaded and inserted with its attribution', async () => {
      const clip = await E(`(async () => {
        const c = document.createElement('canvas'); c.width = 320; c.height = 180; const g = c.getContext('2d');
        const rec = new MediaRecorder(c.captureStream(25), { mimeType: 'video/webm;codecs=vp8' });
        const chunks = []; rec.ondataavailable = (e) => e.data.size && chunks.push(e.data); rec.start(200);
        let size = 0; rec.addEventListener('dataavailable', (e) => { size += e.data.size; });
        for (let i = 0; i < 200 && size < 1500; i++) { g.fillStyle = '#000'; g.fillRect(0, 0, 320, 180); await new Promise((r) => setTimeout(r, 50)); }
        const t0 = performance.now(); while (performance.now() - t0 < 1500) { g.fillStyle = 'hsl(' + Math.round(performance.now() % 360) + ',80%,50%)'; g.fillRect(0, 0, 320, 180); await new Promise((r) => setTimeout(r, 30)); }
        await new Promise((r) => { rec.onstop = r; rec.stop(); });
        const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
        await fetch('${fake.base}/upload/clip.webm', { method: 'POST', body: bytes });
        return bytes.length; })()`);
      ok(clip > 1000 && fake.clipSize() === clip, `clip ${clip}`);
      await menubar('insert', 'Media', 'Video', 'Stock Videos…');
      await dlgOpen('onlinemedia');
      ok(await E('__ot.dlg().querySelector(".onl-tabs button.on").dataset.tab') === 'videos', 'videos tab');
      ok(await E('__ot.dlg().querySelectorAll(".onl-src button").length') === 1, 'Commons only');
      await search('sea');
      ok(/prop=videoinfo/.test(fake.log.filter((x) => x.startsWith('/w/')).at(-1)), 'video search');
      const list = await tiles();
      ok(list.length === 1, 'one video');
      await click(await E(`__ot.inDlg('.onl-tile[data-id="${list[0]}"]')`), 'tile');
      await click(await E('__ot.dlgBtn("onl-insert")'), 'Insert');
      await dlgClosed('onlinemedia');
      const el = await E(`(() => { const e = __msm.store.selected()[0]; return e && { type: e.type, kind: e.kind, mime: __msm.store.doc.media[e.media]?.mime, size: __msm.store.media.get(e.media)?.data.length, alt: e.alt?.text, src: e.online?.provider }; })()`);
      ok(el?.type === 'media' && el.kind === 'video' && el.mime === 'video/webm' && el.size === clip && /Video Maker/.test(el.alt) && el.src === 'commons', JSON.stringify(el));
      noErrors();
    });

    await test('media', '[F:ONL-004] Insert › Online 3D Models…: Commons STL search, the model is inserted as a 3D model with its attribution', async () => {
      await menubar('insert', 'Media', 'Online 3D Models…');
      await dlgOpen('onlinemedia');
      await search('cube');
      ok(/application%2Fsla|application\/sla/.test(fake.log.filter((x) => x.startsWith('/w/')).at(-1)), 'STL search');
      const list = await tiles();
      await click(await E(`__ot.inDlg('.onl-tile[data-id="${list[0]}"]')`), 'tile');
      await click(await E('__ot.dlgBtn("onl-insert")'), 'Insert');
      await dlgClosed('onlinemedia');
      await p.waitFor('__msm.store.selected()[0]?.type === "model3d" && !!__msm.store.selected()[0].online', 10000);
      const el = await E('(() => { const e = __msm.store.selected()[0]; return { format: e.format, alt: e.alt?.text, lic: e.online?.license }; })()');
      ok(el.format === 'stl' && /Modeler/.test(el.alt) && el.lic === 'CC0', JSON.stringify(el));
      noErrors();
    });

    await test('addins', '[F:ONL-005] Insert › Add-ins › Manage Add-ins…: seven built-in add-ins, switching one off hides it from the menu, Open runs it', async () => {
      await E('__msm.store.goto(__msm.store.doc.slides[1].id); 1');
      await menubar('insert', 'Objects & Add-ins', 'Add-ins', 'Manage Add-ins…');
      await dlgOpen('addins');
      ok(await E('__ot.dlg().querySelectorAll(".onl-addin").length') === 7, 'seven');
      ok(await E('[...__ot.dlg().querySelectorAll(".onl-addin")].every((c) => c.querySelector("svg"))'), 'icons');
      await click(await E('__ot.inDlg("[data-testid=addin-on-timer] input")'), 'timer off');
      ok(await E('__msm.settings.get("addins").timer') === false, 'saved');
      await click(await E('__ot.dlgBtn("Close")'), 'close');
      await dlgClosed('addins');
      await menubar('insert', 'Objects & Add-ins', 'Add-ins', 'Manage Add-ins…');
      await dlgOpen('addins');
      const labels = await E('__ot.menuLabels()');
      ok(!labels.includes('Timer / Countdown…'), 'hidden while off');
      await click(await E('__ot.inDlg("[data-testid=addin-on-timer] input")'), 'timer on');
      ok(await E('__msm.settings.get("addins").timer') === true, 'back on');
      await click(await E('(() => { const c = __ot.dlg().querySelector(".onl-addin[data-addin=lorem] .ibtn"); return __ot.rect(c); })()'), 'Open lorem');
      await dlgOpen('loreminsert');
      await click(await E('__ot.dlgBtn("Cancel")'), 'cancel');
      await dlgClosed('loreminsert');
      noErrors();
    });

    await test('polls', '[F:ONL-006] Insert › Add-ins › Live Poll / Quiz…: a quiz with three choices and the correct answer, drawn with the voting QR code', async () => {
      await menubar('insert', 'Objects & Add-ins', 'Add-ins', 'Live Poll / Quiz…');
      await dlgOpen('pollinsert');
      await click(await E('__ot.inDlg(".onl-kind[data-kind=quiz]")'), 'Quiz');
      await typeIn('[data-testid=poll-q]', 'What is 2 + 2?');
      await E(`(() => { const t = __ot.dlg().querySelector('[data-testid=poll-choices]'); t.value = '3\\n4\\n5'; t.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
      await E('__ot.setSelect("[data-testid=poll-correct]", "1")');
      await click(await E('__ot.dlgBtn("poll-insert")'), 'Insert');
      await dlgClosed('pollinsert');
      const el = await E('(() => { const e = __msm.store.selected()[0]; return e && { id: e.id, type: e.type, addin: e.addin, poll: e.poll }; })()');
      ok(el?.type === 'addin' && el.addin === 'poll' && el.poll.kind === 'quiz' && el.poll.question === 'What is 2 + 2?' && JSON.stringify(el.poll.choices) === '["3","4","5"]' && JSON.stringify(el.poll.correct) === '[1]', JSON.stringify(el));
      ids.poll = el.id;
      const svg = await E(`__ot.node('${el.id}').querySelector('svg.addin-svg').outerHTML`);
      ok(/What is 2 \+ 2\?/.test(svg) && /Scan to vote/.test(svg) && /poll-qr/.test(svg), 'drawn');
      await select1(el.id);
      ok(await E(`!!document.querySelector('#inspector [data-testid=poll-pane-q]')`), 'pane');
      noErrors();
    });

    await test('polls', '[F:ONL-023] [F:ONL-007] web voting page: Collect, the voting window answers over the BroadcastChannel, the slide and the document get the answer; a new answer replaces the old one', async () => {
      await select1(ids.poll);
      await click(await E('__ot.paneBtn("Collect")'), 'Collect');
      await p.waitFor(`window.__polls?.activePollId() === '${ids.poll}'`, 5000);
      await click(await E('__ot.paneBtn("Voting Page")'), 'Voting Page');
      await sleep(800);
      vote = await page(b, /vote\.html/);
      await vote.waitFor('!!document.querySelector("[data-testid=v-question]")', 10000);
      ok(/What is 2 \+ 2\?/.test(await vote.eval('document.querySelector("[data-testid=v-question]").textContent')), 'question on the phone');
      ok(/Web demo|웹 데모/.test(await vote.eval('document.getElementById("v-foot").textContent')), 'web demo notice');
      const vr = (sel) => vote.eval(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; })()`);
      const vclick = async (sel) => { const r = await vr(sel); for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await vote.send('Input.dispatchMouseEvent', { type, x: r.cx, y: r.cy, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 }); await sleep(200); };
      await vclick('.choice[data-i="0"]');
      await vclick('#v-send');
      await p.waitFor(`__msm.store.slide.elements.find((e) => e.id === '${ids.poll}').poll.responses.length === 1`, 5000);
      await vote.waitFor('!!document.querySelector("[data-testid=v-done]")', 5000);
      await vclick('.choice[data-i="1"]');
      await vclick('#v-send');
      await p.waitFor(`JSON.stringify(__msm.store.slide.elements.find((e) => e.id === '${ids.poll}').poll.responses.map((r) => r.answer)) === '[[1]]'`, 5000);
      await sleep(300);
      ok(/1 answers/.test(await E(`__ot.node('${ids.poll}').textContent`)), 'canvas shows the answer count');
      ok(/1 answers/.test(await E('document.querySelector("[data-testid=poll-count]").textContent')), 'pane count');
      noErrors();
    });

    await test('polls', '[F:ONL-017] [F:ONL-008] in the show: answers arrive live on the slide, a click on the quiz reveals the answer (saved, sent to the phones)', async () => {
      await E('__msm.run("playCurrent")');
      await p.waitFor(`!!document.querySelector('#inline-show .slide-layer .el[data-id="${ids.poll}"] .addin-host')`, 8000);
      await sleep(500);
      await E(`(() => { const ch = new BroadcastChannel('myspeech-poll'); ch.postMessage({ type: 'answer', poll: '${ids.poll}', voter: 'phone-2', answer: [0] }); setTimeout(() => ch.close(), 500); return 1; })()`);
      await p.waitFor(`/2 answers/.test(document.querySelector('#inline-show .el[data-id="${ids.poll}"]').textContent)`, 5000);
      const r = await E(`__ot.rect(document.querySelector('#inline-show .el[data-id="${ids.poll}"] .addin-host'))`);
      await click({ cx: r.x + r.w * 0.3, cy: r.y + r.h * 0.6 }, 'poll in the show');
      await p.waitFor(`__msm.store.doc.slides.flatMap((s) => s.elements).find((e) => e.id === '${ids.poll}').poll.revealed === true`, 5000);
      await p.waitFor(`document.querySelector('#inline-show .el[data-id="${ids.poll}"] svg').outerHTML.includes('#16a34a')`, 5000);
      ok(await E('!!document.getElementById("inline-show")'), 'the click did not advance or end the show');
      await vote.waitFor('!!document.querySelector("[data-testid=v-result]")', 6000);
      ok(/Correct!|정답입니다/.test(await vote.eval('document.querySelector("[data-testid=v-result]").textContent')), 'the phone says correct');
      await key('Escape');
      await p.waitFor('!document.getElementById("inline-show")', 5000);
      noErrors();
    });

    await test('polls', '[F:ONL-010] [F:ONL-009] Export Poll Results (CSV) from the menu (a .csv download), Clear Answers from the context menu, Stop collecting', async () => {
      await select1(ids.poll);
      await menubar('insert', 'Objects & Add-ins', 'Add-ins', 'Export Poll Results (CSV)…');
      const f = path.join(downloads, 'Untitled - Poll Results.csv');
      let csv = '';
      for (let i = 0; i < 60 && !csv; i++) { const hit = fs.readdirSync(downloads).find((x) => x.endsWith('.csv') && !x.endsWith('.crdownload')); if (hit) { await sleep(200); csv = fs.readFileSync(path.join(downloads, hit), 'utf8'); } else await sleep(200); }
      ok(csv, `csv download (have ${fs.readdirSync(downloads)}) ${f}`);
      ok(csv.includes('Slide,Question,Type,Voter,Answer,Correct,Time') && /What is 2 \+ 2\?,quiz,phone-2,3,no/.test(csv) && /,4,yes,/.test(csv), csv.slice(0, 400));
      const r = await E(`__ot.rect(__ot.node('${ids.poll}'))`);
      await click({ cx: r.x + 20, cy: r.y + 20 }, 'poll', { button: 'right', wait: 400 });
      await pick('Clear Answers');
      ok(await E(`__msm.store.slide.elements.find((e) => e.id === '${ids.poll}').poll.responses.length`) === 0, 'cleared');
      await select1(ids.poll);
      await click(await E('__ot.paneBtn("Stop")'), 'Stop');
      await p.waitFor('window.__polls.activePollId() === null', 5000);
      await vote.waitFor('/Waiting for the next question|다음 질문을 기다리는/.test(document.body.textContent)', 6000);
      noErrors();
    });

    await test('polls', '[F:ONL-006] word cloud, rating and open text polls draw their answers; changing the type in the pane', async () => {
      const id = await E(`(async () => { const m = await import('/js/online/pollUi.js'); return m.insertPoll({ kind: 'wordcloud', question: 'One word?' }).id; })()`);
      await E(`window.__polls.startCollecting('${id}')`);
      for (const [v, w] of [['a', 'fast'], ['b', 'Fast'], ['c', 'clear'], ['d', 'fun']]) await E(`(() => { const ch = new BroadcastChannel('myspeech-poll'); ch.postMessage({ type: 'answer', poll: '${id}', voter: '${v}', answer: '${w}' }); setTimeout(() => ch.close(), 300); return 1; })()`);
      await p.waitFor(`__msm.store.slide.elements.find((e) => e.id === '${id}').poll.responses.length === 4`, 5000);
      await sleep(300);
      ok(/>fast</.test(await E(`__ot.node('${id}').innerHTML`)), 'cloud word');
      await select1(id);
      await E(`__ot.setSelect('select', 'rating', [...document.querySelectorAll('#inspector .insp-row')].find((r) => r.querySelector('label')?.textContent === 'Type'))`);
      await sleep(300);
      ok(await E(`__msm.store.slide.elements.find((e) => e.id === '${id}').poll.kind`) === 'rating', 'type changed in the pane');
      await E('window.__polls.stopCollecting()');
      noErrors();
    });

    await test('addins', '[F:ONL-011] Insert › Add-ins › QR Code…: preview, insert, then the Task Pane changes the module style and colour', async () => {
      await menubar('insert', 'Objects & Add-ins', 'Add-ins', 'QR Code…');
      await dlgOpen('qrinsert');
      await typeIn('[data-testid=qr-text]', 'https://example.org/talk');
      await typeIn('[data-testid=qr-caption]', 'Slides online');
      ok(await E('__ot.dlg().querySelector("[data-testid=qr-preview] path")') !== null, 'preview');
      await click(await E('__ot.dlgBtn("qr-insert")'), 'Insert');
      await dlgClosed('qrinsert');
      const el = await E('(() => { const e = __msm.store.selected()[0]; return { id: e.id, qr: e.qr }; })()');
      ok(el.qr.text === 'https://example.org/talk' && el.qr.caption === 'Slides online', JSON.stringify(el));
      ids.qr = el.id;
      ok(/Slides online/.test(await E(`__ot.node('${el.id}').textContent`)), 'caption drawn');
      await E(`__ot.setSelect('select:nth-of-type(1)', 'dots', [...document.querySelectorAll('#inspector .insp-row')].find((r) => /Module style/.test(r.textContent)))`);
      await sleep(250);
      ok(await E(`__msm.store.slide.elements.find((e) => e.id === '${el.id}').qr.style`) === 'dots', 'style');
      ok(await E(`__ot.node('${el.id}').querySelectorAll('circle').length`) > 50, 'dots drawn');
      noErrors();
    });

    await test('addins', '[F:ONL-012] [F:ONL-018] Timer: Insert dialog, it counts down in the show, a click pauses and resumes, at the end it moves to the next slide when told to', async () => {
      await E('__msm.store.goto(__msm.store.doc.slides[0].id); 1');
      await menubar('insert', 'Objects & Add-ins', 'Add-ins', 'Timer / Countdown…');
      await dlgOpen('timerinsert');
      await typeIn('[data-testid=timer-time]', '0:03');
      await click(await E('__ot.dlgBtn("timer-insert")'), 'Insert');
      await dlgClosed('timerinsert');
      const id = await E('__msm.store.selected()[0].id');
      ok(await E('__msm.store.selected()[0].timer.seconds') === 3, 'three seconds');
      ok(/00:03/.test(await E(`__ot.node('${id}').textContent`)), 'drawn');
      await E('__msm.run("playCurrent")');
      const host = `document.querySelector('#inline-show .el[data-id="${id}"] .addin-host')`;
      await p.waitFor(`${host}?.dataset.state === 'running'`, 6000);
      const r = await E(`__ot.rect(${host})`);
      await click(r, 'timer (pause)');
      ok(await E(`${host}.dataset.state`) === 'paused', 'paused');
      const left = await E(`${host}.dataset.left`);
      await sleep(700);
      ok(await E(`${host}.dataset.left`) === left, 'stays while paused');
      ok(await E('!!document.getElementById("inline-show")'), 'the click did not advance');
      await click(r, 'timer (resume)');
      await p.waitFor(`${host}?.dataset.state === 'ended'`, 6000);
      await key('Escape');
      await p.waitFor('!document.getElementById("inline-show")', 5000);
      // end action: next slide
      await select1(id);
      await E(`__ot.setSelect('select', 'next', [...document.querySelectorAll('#inspector .insp-row')].find((r) => /At the end/.test(r.textContent)))`);
      await sleep(200);
      ok(await E(`__msm.store.slide.elements.find((e) => e.id === '${id}').timer.endAction`) === 'next', 'end action');
      await E('__msm.run("playCurrent")');
      await p.waitFor(`(async () => (await import('/js/show/launch.js')).activeEngine()?.index === 1)()`, 9000);
      await key('Escape');
      await p.waitFor('!document.getElementById("inline-show")', 5000);
      noErrors();
    });

    await test('addins', '[F:ONL-013] Progress Bar on every slide (slide master): each slide shows its own position; Remove takes it away', async () => {
      await menubar('insert', 'Objects & Add-ins', 'Add-ins', 'Progress Bar…');
      await dlgOpen('progressinsert');
      await click(await E('__ot.dlgBtn("progress-insert")'), 'Insert');
      await dlgClosed('progressinsert');
      ok(await E('(__msm.store.doc.masters || []).some((m) => m.elements.some((e) => e.type === "addin" && e.addin === "progress"))'), 'on the master');
      const pos = [];
      for (const i of [0, 1, 2]) { await E(`__msm.store.goto(__msm.store.doc.slides[${i}].id); 1`); await sleep(250); pos.push(await E('document.querySelector("#canvas-slide-host svg[data-progress]")?.getAttribute("data-progress") || ""')); }
      ok(pos[0] === '' || pos[0] === '1/2' || /\/\d/.test(pos[0]), `first ${pos}`);
      ok(new Set(pos.slice(1)).size === 2 && pos.slice(1).every((x) => /^\d+\/\d+$/.test(x)), `positions ${pos}`);
      await menubar('insert', 'Objects & Add-ins', 'Add-ins', 'Progress Bar…');
      await dlgOpen('progressinsert');
      await click(await E('__ot.dlgBtn("progress-remove")'), 'Remove');
      await dlgClosed('progressinsert');
      ok(!(await E('(__msm.store.doc.masters || []).some((m) => m.elements.some((e) => e.type === "addin"))')), 'removed');
      noErrors();
    });

    await test('addins', '[F:ONL-014] [F:ONL-015] Agenda slide from the slide titles with links; Update Agenda after a title changes', async () => {
      await E('__msm.store.goto(__msm.store.doc.slides[0].id); 1');
      await menubar('insert', 'Objects & Add-ins', 'Add-ins', 'Agenda Slide…');
      await dlgOpen('agendainsert');
      await E('__ot.setSelect("select", "titles")');
      await click(await E('__ot.dlgBtn("agenda-insert")'), 'Insert');
      await dlgClosed('agendainsert');
      const ag = await E(`(() => { const s = __msm.store.slide; const body = s.elements.find((e) => e.text && e.text.paragraphs.length > 1); return { agenda: s.agenda, items: body?.text.paragraphs.map((p) => ({ t: p.runs[0].text, link: p.runs[0].link })) }; })()`);
      ok(ag.agenda?.source === 'titles', JSON.stringify(ag));
      ok(ag.items && ag.items.map((x) => x.t).join('|').includes('Welcome|Market|Plan'), JSON.stringify(ag.items));
      ok(ag.items.every((x) => x.link?.kind === 'slide'), 'linked');
      await E(`__msm.store.change('rename', (d) => { const s = d.slides.find((x) => !x.agenda && x.elements.some((e) => e.text && e.text.paragraphs[0].runs[0].text === 'Plan')); s.elements.find((e) => e.text.paragraphs[0].runs[0].text === 'Plan').text.paragraphs[0].runs[0].text = 'Roadmap'; }); 1`);
      await menubar('insert', 'Objects & Add-ins', 'Add-ins', 'Update Agenda');
      ok(/Roadmap/.test(await E('__msm.store.doc.slides.find((s) => s.agenda).elements.map((e) => e.text ? e.text.paragraphs.map((p) => p.runs.map((r) => r.text).join("")).join("|") : "").join("|")')), 'updated');
      noErrors();
    });

    await test('addins', '[F:ONL-016] Lorem Ipsum: the language buttons show flags; Latin paragraphs replace the selected text box', async () => {
      const id = await E(`(() => __msm.ops.insertText('replace me').id)()`);
      await select1(id);
      await menubar('insert', 'Objects & Add-ins', 'Add-ins', 'Placeholder Text (Lorem Ipsum)…');
      await dlgOpen('loreminsert');
      ok(await E('__ot.dlg().querySelectorAll("[data-testid=lorem-lang] .flag-icon").length') === 2, 'flags');
      await click(await E('__ot.inDlg("[data-testid=lorem-lang] button[data-lang=en]")'), 'Latin');
      await E('(() => { const i = __ot.dlg().querySelector(".num-field input"); i.value = "2"; i.dispatchEvent(new Event("change")); return 1; })()');
      await click(await E('__ot.dlgBtn("lorem-insert")'), 'Insert');
      await dlgClosed('loreminsert');
      const paras = await E(`__msm.store.slide.elements.find((e) => e.id === '${id}').text.paragraphs.map((p) => p.runs[0].text)`);
      ok(paras.length === 2 && paras[0].startsWith('Lorem ipsum'), JSON.stringify(paras));
      noErrors();
    });

    await test('pane', 'Task Pane audit of the poll, QR code, timer and progress sections: Korean and English, 300 and 260 px — no overflow, one label column, 26 px controls', async () => {
      const kinds = await E(`(() => { const s = __msm.store.doc.slides; const all = s.flatMap((x) => x.elements); const f = (k) => all.find((e) => e.type === 'addin' && e.addin === k)?.id; return { poll: '${ids.poll}', qr: f('qrcode'), timer: f('timer') }; })()`);
      kinds.progress = await E(`(async () => (await import('/js/online/addins.js')).insertProgress({ where: 'slide' }).id)()`);
      const problems = [];
      for (const lang of ['ko', 'en']) {
        await E(`__msm.ui.setLanguage('${lang}').then(() => 1)`);
        for (const w of [300, 260]) {
          await E(`__msm.settings.patch('panels', { right: true, rightW: ${w} }); __msm.ui.applyPanels(); 1`);
          for (const [k, id] of Object.entries(kinds)) {
            if (!id) { problems.push(`${k}: missing`); continue; }
            await E(`(() => { const s = __msm.store.doc.slides.find((x) => x.elements.some((e) => e.id === '${id}')); __msm.store.goto(s.id); __msm.store.select(['${id}']); __msm.ui.showInspector('format'); return 1; })()`);
            await sleep(220);
            const r = await E(AUDIT_JS);
            for (const x of r.problems) problems.push(`${lang} ${w}px ${k}: ${x}`);
          }
        }
      }
      await E(`__msm.ui.setLanguage('en').then(() => 1)`);
      await E(`__msm.settings.patch('panels', { right: true, rightW: 300 }); __msm.ui.applyPanels(); 1`);
      ok(!problems.length, `${problems.length} layout problems:\n${problems.slice(0, 25).join('\n')}`);
      noErrors();
    });

    await test('export', '[F:ONL-021] PPTX: every add-in gets a fallback picture, and the .pptx round trip brings the poll / QR / timer back with their fields', async () => {
      const r = await E(`(async () => {
        const F = await import('/js/io/formats.js');
        const copy = await F.forExport(__msm.store.doc);
        const adds = copy.slides.flatMap((s) => s.elements).filter((e) => e.type === 'addin');
        const posters = adds.map((e) => ({ k: e.addin, mime: copy.media[e.poster]?.mime, size: __msm.store.media.get(e.poster)?.data.length || 0 }));
        const D = await import('/js/io/document.js');
        const core = await (await import('/js/io/coreWasm.js')).loadCore();
        const pptx = core.exportPptx(D.docToBundle(copy, __msm.store.media));
        const back = D.bundleToDoc(core.importPptx(pptx)).doc;
        const ba = back.slides.flatMap((s) => s.elements).filter((e) => e.type === 'addin');
        return { posters, n: adds.length, back: ba.map((e) => ({ k: e.addin, q: e.poll?.question, qr: e.qr?.text, sec: e.timer?.seconds })) };
      })()`);
      ok(r.n >= 4 && r.posters.every((x) => x.mime === 'image/png' && x.size > 100), JSON.stringify(r.posters));
      ok(r.back.length === r.n, `back ${JSON.stringify(r.back)}`);
      ok(r.back.some((x) => x.k === 'poll' && x.q === 'What is 2 + 2?') && r.back.some((x) => x.k === 'qrcode' && x.qr === 'https://example.org/talk') && r.back.some((x) => x.k === 'timer' && x.sec === 3), JSON.stringify(r.back));
      noErrors();
    });

    await test('net', '[F:ONL-001] real services smoke test (only with MSM_NET=1): Openverse and Wikimedia Commons answer a search', async () => {
      if (process.env.MSM_NET !== '1') return;
      const r = await E(`(async () => {
        __msm.settings.set('onlineServices', {});
        const S = await import('/js/online/onlineSearch.js');
        const a = await S.searchOnline('cat', { source: 'openverse', media: 'image', ccOnly: true });
        const c = await S.searchOnline('apple', { source: 'commons', media: 'image', ccOnly: true });
        const v = await S.searchOnline('ocean', { media: 'video', ccOnly: true });
        return { a: a.items.length, c: c.items.length, v: v.items.length, sample: a.items[0]?.license };
      })()`);
      ok(r.a > 0 && r.c > 0 && r.v > 0, JSON.stringify(r));
      await E(`__msm.settings.set('onlineServices', ${JSON.stringify(services)}); 1`);
    });
  } finally {
    try { vote?.close(); } catch { /* */ }
    try { p?.close(); } catch { /* */ }
    await b.close();
    fake.server.close();
    try { fs.rmSync(downloads, { recursive: true, force: true }); } catch { /* */ }
  }
}
