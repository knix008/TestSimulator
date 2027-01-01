#!/usr/bin/env node
// `npm run guide:images`: the user's guide pictures (doc/images/*.png and
// *.en.png), taken from the web build in headless Edge / Chrome.
//
// Needs the dev server (`npm run dev`) and a ready engine (`npm run engine`,
// or ENGINE_URL). The "installing" picture comes from a stand-in engine this
// script runs itself, so no real installation is needed for it; neither does
// the 3D-printing dialog (it opens a bundled example).
// GUIDE_ONLY=print3d takes only the pictures that need no engine.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, hasBrowser } from '../test/e2e/cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'doc', 'images');
const APP = process.env.APP_URL || 'http://localhost:5197/';
const ENGINE = process.env.ENGINE_URL || 'http://127.0.0.1:57670';
const SAMPLE = process.env.SAMPLE_IMAGE
  || path.join(root, 'samples', 'images', 'fox.webp');
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

// An engine that is always half-way through installing PyTorch.
function fakeInstallingEngine() {
  const health = {
    ok: true, service: 'mymeshmaker', version: '1.0.2', state: 'installing', error: '',
    install: { step: 'torch', index: 0, total: 4, fraction: 0.42, done: 1.05e9, size: 2.5e9 },
    build: 'cuda', torch: '', device: { preference: 'auto', gpu: 'NVIDIA GeForce RTX 4070 Laptop GPU' },
    model: 'sf3d', loaded: null, capabilities: {}, hasToken: false, busy: null, queued: 0,
    models: [
      { id: 'sf3d', name: 'Stable Fast 3D', status: 'not-installed', license: 'Stability AI Community License', size: '4 GB', summary: { ko: '', en: '' }, options: [] },
      { id: 'triposr', name: 'TripoSR', status: 'not-installed', license: 'MIT', size: '1.7 GB', summary: { ko: '', en: '' }, options: [] },
    ],
    python: '3.11', platform: 'Windows AMD64', home: '', uptime: 30, logSeq: 3,
  };
  const lines = [
    { seq: 1, t: Date.now(), level: 'info', src: 'engine', msg: '[1/4] torch …' },
    { seq: 2, t: Date.now(), level: 'info', src: 'uv', msg: '$ uv pip install torch==2.8.0 torchvision==0.23.0 --index-url https://download.pytorch.org/whl/cu128 …' },
    { seq: 3, t: Date.now(), level: 'info', src: 'uv', msg: 'Downloading torch (2.4GiB)' },
  ];
  const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json');
    if (req.url.startsWith('/api/logs')) res.end(JSON.stringify({ lines: req.url.endsWith('after=0') ? lines : [], last: 3 }));
    else res.end(JSON.stringify(health));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function rectOf(b, selector, pad = 8) {
  return b.eval(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: Math.max(0, r.left - ${pad}), y: Math.max(0, r.top - ${pad}), width: r.width + ${pad * 2}, height: r.height + ${pad * 2}, scale: 1 }; })()`);
}

// The folders of the computer the pictures are taken on are nobody's business.
async function hidePaths(b) {
  if (await b.eval(`!!document.querySelector('.tour-ask')`)) throw new Error('The tutorial question covers the picture.');
  await b.eval(`(() => {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const n = walk.currentNode;
      const clean = n.data.replace(/[A-Z]:[\\\\/]Users[\\\\/][^\\s)]*[\\\\/]home\\b/gi, 'C:/Users/me/AppData/Local/MyMeshMaker/engine').replace(/([A-Z]:[\\\\/]Users[\\\\/])[^\\\\/\\s]+/gi, '$1me');
      if (clean !== n.data) n.data = clean;
    }
    return true;
  })()`);
}

async function clip(b, file, rect) {
  await hidePaths(b);
  const r = await b.send('Page.captureScreenshot', { format: 'png', clip: rect });
  fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
}

async function shot(b, file) {
  await hidePaths(b);
  await b.shot(file);
}

async function shots(lang) {
  const suffix = lang === 'en' ? '.en' : '';
  const file = (n) => path.join(OUT, `${n}${suffix}.png`);
  const b = await launch({ port: lang === 'en' ? 9582 : 9581, width: 1520, height: 940 });
  try {
    const state = (extra = {}) => JSON.stringify({ engineUrl: ENGINE, lang, showStartPage: true, tutorialAsk: false, theme: 'dark', ...extra });
    await b.open(APP, `localStorage.clear(); localStorage.setItem('mymeshmaker-lang', '${lang}'); localStorage.setItem('mymeshmaker-state', ${JSON.stringify(state())});`);
    await b.waitFor(`document.querySelectorAll('.start .model-link').length >= 2`, 30000);
    await b.waitFor(`/준비됨|Ready/.test(document.querySelector('.st-engine')?.textContent || '')`, 120000);
    await sleep(800);
    await shot(b, file('start'));

    // A finished example, opened from the start screen with its picture.
    await b.click('[data-sample="results/fox.glb"]');
    await b.waitFor(`!!document.querySelector('.input-figure img') && !!window.__mymeshmakerViewer?.model`, 30000);
    await sleep(1500);
    await shot(b, file('main'));

    // The ways to create: words, and a video.
    const mode = async (id) => { await b.eval(`document.querySelector('[data-mode="${id}"]').click(); true`); await sleep(500); };
    await mode('text');
    await clip(b, file('make-text'), await rectOf(b, '.info-panel.side-left', 0));
    await b.drop([path.join(root, 'samples', 'videos', 'teapot.mp4')]);
    await b.waitFor(`document.querySelector('.info-panel.side-left video')?.readyState >= 2`, 15000);
    await b.eval(`(() => { const v = document.querySelector('.info-panel.side-left video'); v.pause(); v.currentTime = 1; return true; })()`);
    await sleep(700);
    await clip(b, file('make-video'), await rectOf(b, '.info-panel.side-left', 0));
    await mode('image');

    // The tools; then a skeleton with motions, made by the engine.
    const tab = async (n) => { await b.eval(`[...document.querySelectorAll('.panel-tab')][${n}].click(); true`); await sleep(400); };
    const tool = async (id) => { await b.eval(`document.querySelector('[data-tool="${id}"]').click(); true`); await sleep(400); };
    await tab(1);
    await tool('remesh');
    await shot(b, file('tools'));
    await b.drop([path.join(root, 'samples', 'results', 'astronaut.glb')]);
    await sleep(2500);
    await tool('rig');
    await b.click('[data-tool-run]');
    await b.waitFor(`!!document.querySelector('.anim-bar')`, 120000);
    await b.eval(`(() => { const s = document.querySelector('.anim-bar select'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, s.options[Math.min(2, s.options.length - 1)].value); s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    await sleep(1300);
    await shot(b, file('rig'));

    // The model picker, open.
    await b.click('.model-picker > .tbtn');
    await sleep(500);
    const menu = await b.eval(`(() => { const a = document.querySelector('.model-picker').getBoundingClientRect(); const d = document.querySelector('.dropdown').getBoundingClientRect();
      return { x: Math.max(0, a.left - 10), y: Math.max(0, a.top - 8), width: Math.max(d.right, a.right) - a.left + 20, height: d.bottom - a.top + 16, scale: 1 }; })()`);
    await clip(b, file('model-menu'), menu);
    await b.eval(`document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); true`);
    await sleep(300);

    // Lights: select the key light.
    await b.eval(`[...document.querySelectorAll('.panel-tab')][3].click(); true`);
    await sleep(300);
    await b.eval(`document.querySelector('.light-list .light-row').click(); true`);
    await sleep(800);
    await shot(b, file('lights'));

    // Scene with the bounding box.
    await b.eval(`[...document.querySelectorAll('.panel-tab')][2].click(); true`);
    await b.eval(`document.querySelector('.light-list') ; [...document.querySelectorAll('.toolbar .tbtn')].find((x) => /경계 상자|Bounding box/.test(x.getAttribute('aria-label') || '')).click(); true`);
    await b.eval(`window.__mymeshmakerViewer.selectLight(null); true`);
    await sleep(800);
    await shot(b, file('scene'));
    await b.eval(`[...document.querySelectorAll('.toolbar .tbtn')].find((x) => /경계 상자|Bounding box/.test(x.getAttribute('aria-label') || '')).click(); true`);

    // The log panel, taller.
    await b.eval(`(() => { const s = JSON.parse(localStorage.getItem('mymeshmaker-state')); return true; })()`);
    const log = await rectOf(b, '.log-panel', 0);
    await clip(b, file('log'), { ...log, y: Math.max(0, log.y - 2), height: log.height + 2 });

    // Settings → Engine.
    await b.eval(`document.querySelectorAll('.toolbar-right .tbtn')[[...document.querySelectorAll('.toolbar-right .tbtn')].length - 2].click(); true`);
    await b.waitFor(`!!document.querySelector('.settings-modal')`);
    await b.eval(`[...document.querySelectorAll('.settings-modal .tab')][1].click(); true`);
    await sleep(500);
    await clip(b, file('settings-engine'), await rectOf(b, '.settings-modal', 0));
    await b.eval(`[...document.querySelectorAll('.settings-modal .tab')][2].click(); true`);
    await b.waitFor(`document.querySelectorAll('.comp').length > 3 && ![...document.querySelectorAll('.comp-size')].some((x) => x.textContent === '…')`, 20000);
    await sleep(300);
    await clip(b, file('settings-components'), await rectOf(b, '.settings-modal', 0));
    await b.eval(`document.querySelector('.settings-modal .modal-x').click(); true`);
    await sleep(300);

    // Program information: the table of formats.
    await b.eval(`[...document.querySelectorAll('.toolbar .tbtn[aria-label]')].find((x) => /^(정보|프로그램 정보|About)/.test(x.getAttribute('aria-label'))).click(); true`);
    await b.waitFor(`document.querySelectorAll('.about-modal [data-format]').length > 20`);
    await sleep(500);
    await clip(b, file('about'), await rectOf(b, '.about-modal', 0));
    await b.eval(`document.querySelector('.about-modal .modal-x').click(); true`);
    await sleep(300);

    // The print dialog with its preview.
    await b.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true })); true`);
    await b.waitFor(`!!document.querySelector('.print-modal img.print-preview-canvas')`, 20000);
    await sleep(400);
    await clip(b, file('print'), await rectOf(b, '.print-modal', 0));
    await b.eval(`[...document.querySelectorAll('.print-modal .modal-foot .btn')].find((x) => /취소|Cancel/.test(x.textContent)).click(); true`);
    await sleep(300);

    // The tutorial on its light step.
    await b.eval(`document.querySelector('.menu-help .tbtn').click(); true`);
    await sleep(300);
    await b.eval(`document.querySelector('[data-help-tutorial]').click(); true`);
    await b.waitFor(`!!window.__mymeshmakerTutorial?.active`, 5000);
    await b.eval(`window.__mymeshmakerTutorial.go(0); true`);
    const target = await b.eval(`(async () => { const { STEPS } = await import('/src/lib/tutorialSteps.js'); return STEPS.findIndex((s) => s.id === 'light-drag'); })()`);
    await b.eval(`window.__mymeshmakerTutorial.go(${target}); true`);
    await b.waitFor(`window.__mymeshmakerTutorial.index === ${target} && !window.__mymeshmakerTutorial.busy`, 20000);
    await sleep(900);
    await shot(b, file('tutorial'));
    await b.eval(`window.__mymeshmakerTutorial.stop(false); true`);
  } finally {
    b.close();
  }

  // The installation banner, from the stand-in engine.
  const fake = await fakeInstallingEngine();
  const url = `http://127.0.0.1:${fake.address().port}`;
  const c = await launch({ port: lang === 'en' ? 9584 : 9583, width: 1520, height: 940 });
  try {
    await c.open(APP, `localStorage.clear(); localStorage.setItem('mymeshmaker-lang', '${lang}'); localStorage.setItem('mymeshmaker-state', ${JSON.stringify(JSON.stringify({ engineUrl: url, lang, showStartPage: false, tutorialAsk: false }))});`);
    await c.drop([SAMPLE]);
    await c.waitFor(`!!document.querySelector('.engine-banner .engine-card')`, 20000);
    await sleep(800);
    const r = await rectOf(c, '.engine-banner', 14);
    await clip(c, file('engine-install'), r);
  } finally {
    c.close();
    fake.close();
  }
}

// "Save for 3D printing" with the lion statue: a textured result, so
// the dialog shows colours carried into the 3MF.
async function print3dShot(lang) {
  const suffix = lang === 'en' ? '.en' : '';
  const fake = await fakeInstallingEngine();
  const url = `http://127.0.0.1:${fake.address().port}`;
  const c = await launch({ port: lang === 'en' ? 9586 : 9585, width: 1520, height: 940 });
  try {
    await c.open(APP, `localStorage.clear(); localStorage.setItem('mymeshmaker-lang', '${lang}'); localStorage.setItem('mymeshmaker-state', ${JSON.stringify(JSON.stringify({ engineUrl: url, lang, showStartPage: false, tutorialAsk: false, theme: 'dark' }))});`);
    await c.drop([path.join(root, 'samples', 'results', 'lion-statue.glb')]);
    await c.waitFor(`!!window.__mymeshmakerViewer?.model`, 30000);
    await sleep(800);
    await c.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'P', ctrlKey: true, shiftKey: true })); true`);
    await c.waitFor(`!!document.querySelector('.print3d-modal [data-watertight]')`, 30000);
    await sleep(500);
    await clip(c, path.join(OUT, `print3d${suffix}.png`), await rectOf(c, '.print3d-modal', 0));
  } finally {
    c.close();
    fake.close();
  }
}

async function main() {
  if (!hasBrowser()) throw new Error('No Edge / Chrome found (set CHROME_PATH).');
  if (!fs.existsSync(SAMPLE)) throw new Error(`Sample image missing: ${SAMPLE} (set SAMPLE_IMAGE)`);
  fs.mkdirSync(OUT, { recursive: true });
  await Promise.all(['ko', 'en'].map(async (lang) => {
    console.log(`[guide] ${lang} …`);
    if (process.env.GUIDE_ONLY !== 'print3d') await shots(lang);
    await print3dShot(lang);
  }));
  console.log(`[guide] Pictures in ${OUT}`);
}

main().catch((err) => { console.error(`[guide] ${err.message}`); process.exit(1); });
