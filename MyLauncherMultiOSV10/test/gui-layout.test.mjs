// How the main window is laid out, measured in a headless browser: the Updates view with many programs (four
// ways to show them, the size slider, no row cut off), menus that open on hover, the order of the panel
// toggles, the lower panel between the side panels, coloured icons, and the panels' contents in line.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { freePort } from '../scripts/free-port.mjs';
import { openBrowser, browserPath, sleep } from './helpers/browser.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = (!browserPath() && 'no Edge / Chrome on this computer') || (!fs.existsSync(path.join(root, 'dist', 'index.html')) && 'dist/ not built (npm run build)');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mla-test-layout-'));
const config = path.join(tmp, 'config');
const N = 30;
const shot = (name) => (process.env.MLA_SHOTS ? b.shot(path.join(process.env.MLA_SHOTS, `${name}.png`)) : null);

function seed() {
  fs.mkdirSync(config, { recursive: true });
  const apps = {};
  for (let i = 0; i < N; i++) {
    const name = ['Alpha Studio', 'Board', 'Calendar with a rather long product name', 'Dock'][i % 4] + ` ${i + 1}`;
    const dir = path.join(tmp, 'apps', name);
    fs.mkdirSync(dir, { recursive: true });
    const id = `mla-test-demo/App${i}`;
    apps[id] = {
      id, sourceId: 'mla-test-demo', path: `App${i}MultiOSV10`, discoveredAt: i % 4 === 1 ? Date.now() : 1, isNew: i % 4 === 1, removed: false, treeSha: 't2', commit: 'c1', changedAt: Date.now(), metaKey: 'x', icon: '', iconSha: '', build: null, lastError: '',
      settings: { autoUpdate: ['notify', 'auto', 'off'][i % 3], removeUserData: i === 0, dataPaths: [], buildCommand: '', artifact: '', silentUpdate: false, hidden: false, favorite: i % 3 === 0 },
      meta: { kind: 'tauri', name, productName: name, displayName: name, version: '1.2.0', identifier: `com.test.app${i}`, description: 'A test program', os: ['win', 'linux', 'mac'], scripts: [], buildable: true, note: '', windowsOnlyReason: '', frameworks: [], mainBinary: '' },
      project: { path: `App${i}`, kind: 'tauri', markers: {}, treeSha: 't2', specs: [] }, installed: { method: 'portable', location: dir, exe: '', version: '1.1.0', treeSha: 't1', at: Date.now() },
    };
  }
  fs.writeFileSync(path.join(config, 'registry.json'), JSON.stringify({ version: 1, defaultSourceAdded: true, apps, sources: [{ id: 'mla-test-demo', owner: 'mla-test', repo: 'demo', branch: 'main', root: '', description: '', private: false, addedAt: 1, headSha: 'c1', headEtag: '', lastScan: Date.now(), lastError: '' }] }));
  fs.writeFileSync(path.join(config, 'session.json'), JSON.stringify({ sessionVersion: 1, language: 'ko', theme: 'midnight', checkOnStart: false, checkInterval: 0, showStartOnLaunch: false, askGuide: false, autoInstallTools: false, workDir: path.join(tmp, 'work'), installRoot: path.join(tmp, 'apps'), view: 'updates', selected: 'mla-test-demo/App0' }));
}

let server, base, b;
before(async () => {
  if (SKIP) return;
  seed();
  const port = await freePort(5750);
  server = spawn(process.execPath, [path.join(root, 'server', 'server.js'), '--port', String(port), '--no-open', '--config', config], { env: { ...process.env, MLA_NO_DEFAULT_SOURCE: '1', MLA_NO_SHORTCUTS: '1', MLA_NO_OPEN: '1' }, stdio: 'ignore' });
  base = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 100; i++) { try { await fetch(base); break; } catch { await sleep(100); } }
  b = await openBrowser();
  await b.goto(base, 2500);
  await b.size(1400, 860);
});
after(async () => { if (b) await b.close(); if (server) server.kill(); });
const t = (name, fn) => test(name, { skip: SKIP }, fn);
const api = async (name, args = {}) => (await (await fetch(`${base}api/${name}`, { method: 'POST', body: JSON.stringify(args), headers: { 'content-type': 'application/json' } })).json()).data;

// Items of which a part is hidden by their own box or that overlap the next one.
const CUT = (sel) => `(() => {
  const bad = [];
  const items = [...document.querySelectorAll(${JSON.stringify(sel)})];
  for (const el of items) {
    const r = el.getBoundingClientRect();
    if (el.scrollHeight > el.clientHeight + 1) bad.push('content taller: ' + el.innerText.slice(0, 20) + ' ' + el.scrollHeight + '>' + el.clientHeight);
    for (const c of el.querySelectorAll('.app-icon, .card-name, .tile-name, .muted, button, td')) { const q = c.getBoundingClientRect(); if (q.height && (q.bottom > r.bottom + 1 || q.top < r.top - 1)) bad.push('outside: ' + (c.innerText || c.className).slice(0, 20)); }
  }
  return { n: items.length, bad };
})()`;

const ITEMS = { icons: '.tile-grid .app-tile', tiles: '.card-grid .app-card', list: '.row-list .app-row', details: '.app-table tbody tr' };
const slide = (v) => b.js(`(() => { const i = document.querySelector('.vo-size input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${v}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);

for (const view of ['catalog', 'new', 'installed', 'updates', 'favorites']) {
  t(`${view} view: every way shows each program whole, at the smallest and the largest size`, async () => {
    await b.js(`window.__mla.action('view:${view}')`);
    for (const [layout, sel] of Object.entries(ITEMS)) {
      await b.click(`[data-layout=${layout}]`);
      await b.until(`document.querySelectorAll('${sel}').length > 0`, 4000, `${view} ${layout}: programs`);
      if (view === 'updates') assert.equal(await b.count(sel), N);
      for (const edge of ['def', 'min', 'max']) {
        if (edge !== 'def') await slide(`i.${edge}`);
        await sleep(200);
        const r = await b.js(CUT(sel));
        assert.deepEqual(r.bad, [], `${layout} at ${edge}`);
        await shot(`${view}-${layout}-${edge}`);
        assert.deepEqual(await b.audit('.center'), [], `${layout} at ${edge}`);
      }
      if (layout === 'details') {
        const under = await b.js("(() => { const w = document.querySelector('.list-wrap'); w.scrollTop = 60; return [...document.querySelectorAll('.app-table th')].filter((h) => { const r = h.getBoundingClientRect(); return r.width && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) !== h; }).map((h) => h.className); })()");
        assert.deepEqual(under, [], 'the headings stay above the rows');
      }
      // The last one can be scrolled into view entirely.
      const end = await b.js(`(() => { const l = [...document.querySelectorAll('${sel}')].pop(); l.scrollIntoView({ block: 'end' }); const r = l.getBoundingClientRect(); const v = document.querySelector('.center .view').getBoundingClientRect(); return r.bottom <= v.bottom + 1 && r.top >= v.top - 1; })()`);
      assert.equal(end, true, `${layout}: the last program is reachable`);
    }
  });
}

t('the size and the way are kept for each view and way, and saved; the menu and the toolbar change them too', async () => {
  await b.js("window.__mla.action('view:updates')");
  await b.click('[data-layout=icons]');
  const side = () => b.js("Math.round(document.querySelector('.tile-grid .app-icon').getBoundingClientRect().width)");
  assert.equal(await side(), 256);
  await b.click('[data-size=down]');
  await sleep(600);
  assert.equal(await side(), 248);
  let s = await api('session.get');
  assert.equal(s.viewLayouts.updates, 'icons');
  assert.equal(s.viewLayouts.catalog, 'details');   // the other views keep theirs
  assert.equal(s.viewSizes.updates.icons, 248);
  assert.equal(s.viewSizes.updates.list, 72);
  assert.equal(s.viewSizes.installed.icons, 256);
  await b.js("window.__mla.action('layout:tiles')");
  await b.until("document.querySelector('.view[data-shown=tiles]')", 2000, 'the menu changes the way');
  await b.js("window.__mla.action('view:installed')");
  await b.until("document.querySelector('.view[data-shown=details]')", 2000, 'installed keeps its way');
  await b.js("document.querySelector('.icon-toolbar .icon-grid').closest('button').click()");
  await b.until("document.querySelector('.view[data-shown=icons]')", 2000, 'the toolbar shows the next way');
  for (const view of ['catalog', 'installed', 'favorites', 'new', 'updates']) {
    await b.js(`window.__mla.action('view:${view}')`);
    await b.click('[data-layout=list]');
    await slide(36);
  }
});

t('settings: 확인 keeps the changes, 취소 and Esc put them back, 기본값으로 fills in the defaults; as tall as its tab', async () => {
  const before = await api('session.get');
  const theme = () => b.js("getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()");
  const open = async (tab) => { await b.js(`window.__mla.action('settings:${tab}')`); await b.until(`document.querySelector('[data-tab=${tab}].active')`, 3000, 'the settings'); await sleep(200); };
  const gone = () => b.until("!document.querySelector('.dlg.settings')", 2000, 'the settings closed');
  const bg = await theme();
  for (const close of ['cancel', 'esc']) {
    await open('theme');
    await b.js("[...document.querySelectorAll('.theme-card:not(.active)')].pop().click()");
    await sleep(200);
    assert.notEqual(await theme(), bg, 'the theme is shown at once');
    if (close === 'cancel') await b.click('[data-act=settings-cancel]'); else await b.key('Escape');
    await gone();
    assert.equal(await theme(), bg, `${close}: the theme of before`);
  }
  await sleep(300);
  assert.deepEqual(await api('session.get'), before, 'nothing was saved');

  await open('updates');
  await b.click('.settings-page .stepper .step:last-child');
  await b.click('.settings-page label.check');
  await sleep(300);
  assert.equal((await api('session.get')).checkInterval, before.checkInterval, 'not before OK');
  await b.click('[data-act=settings-ok]');
  await gone();
  await sleep(400);
  let s = await api('session.get');
  assert.equal(s.checkInterval, before.checkInterval + 15);
  assert.equal(s.checkOnStart, before.checkOnStart === false);

  const heights = {};
  for (const tab of ['general', 'start', 'updates', 'sources', 'theme']) {
    await open(tab);
    const r = await b.js("(() => { const d = document.querySelector('.dlg.settings').getBoundingClientRect(); const p = document.querySelector('.settings-page'); const c = p.firstElementChild; return { h: d.height, top: d.top, blank: p.clientHeight - c.offsetHeight, scroll: p.scrollHeight - p.clientHeight, wide: c.scrollWidth - c.clientWidth }; })()");
    heights[tab] = r.h;
    assert.ok(r.blank <= 2, `${tab}: ${r.blank}px empty under the content`);
    assert.ok(r.scroll <= 1 && r.wide <= 1, `${tab}: no scroll bar`);
    await shot(`settings-${tab}`);
  }
  assert.ok(heights.updates < heights.start, 'the dialog follows its tab');
  await b.click('[data-act=settings-defaults]');
  await b.click('[data-act=settings-ok]');
  await gone();
  await sleep(400);
  s = await api('session.get');
  assert.equal(s.checkInterval, 60);
  assert.equal(s.checkOnStart, true);
  assert.equal(s.theme, 'midnight');
  assert.equal(s.language, before.language);
  await api('session.save', { checkOnStart: before.checkOnStart, checkInterval: before.checkInterval, theme: before.theme, showStartOnLaunch: before.showStartOnLaunch, askGuide: before.askGuide });
});

t('menus open when the pointer is over a title, change with it, and close when it leaves', async () => {
  const titles = [];
  for (const id of ['file', 'edit', 'app', 'view', 'help']) {
    await b.hover(`[data-menu=${id}]`);
    await b.until(`document.querySelector('[data-menu=${id}]').classList.contains('open') && document.querySelector('.ctx-menu')`, 2000, `menu ${id} on hover`);
    titles.push(await b.text('.ctx-menu'));
  }
  assert.equal(new Set(titles).size, 5);
  await b.hover('.ctx-menu .ctx-item');
  await sleep(500);
  assert.equal(await b.count('.ctx-menu'), 1, 'it stays while the pointer is on its items');
  await shot('menu-hover');
  await b.hover();
  await b.until("!document.querySelector('.ctx-menu')", 2000, 'the menu to close');
});

t('panel toggles: left, lower, right; the lower panel lies between the side panels', async () => {
  const order = await b.js("[...document.querySelectorAll('.panel-toggle')].sort((x, y) => x.getBoundingClientRect().left - y.getBoundingClientRect().left).map((x) => x.dataset.panel)");
  assert.deepEqual(order, ['left', 'bottom', 'right']);
  const r = await b.js("(() => { const q = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; }; return { jobs: q('.jobs-panel'), side: q('.sidebar'), props: q('.props') }; })()");
  assert.ok(r.jobs.l >= r.side.r && r.jobs.r <= r.props.l, JSON.stringify(r));
  assert.ok(Math.abs(r.jobs.b - r.side.b) <= 1 && Math.abs(r.jobs.b - r.props.b) <= 1, 'all three reach the same bottom');
});

t('every menu item shows its icon', async () => {
  for (const id of ['file', 'edit', 'app', 'view', 'help']) {
    await b.hover(`[data-menu=${id}]`);
    await b.until(`document.querySelector('[data-menu=${id}]').classList.contains('open') && document.querySelector('.ctx-menu')`, 2000, id);
    assert.deepEqual(await b.js("[...document.querySelectorAll('.ctx-menu .ctx-icon .icon')].filter((x) => { const r = x.getBoundingClientRect(); const c = getComputedStyle(x); return r.width < 10 || r.height < 10 || x.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight) < 10; }).map((x) => x.getAttribute('class'))"), [], id);
  }
  await b.hover();
  await b.until("!document.querySelector('.ctx-menu')", 2000, 'the menu to close');
});

t('every icon has a colour (no grey ones)', async () => {
  const grey = await b.js(`(() => {
    const out = new Set();
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    for (const el of document.querySelectorAll('.app .icon')) {
      if (!el.getBoundingClientRect().width) continue;
      c.clearRect(0, 0, 1, 1); c.fillStyle = getComputedStyle(el).color; c.fillRect(0, 0, 1, 1);
      const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
      if (Math.max(r, g, b) - Math.min(r, g, b) < 24) out.add(String(el.getAttribute('class')) + ' ' + r + ',' + g + ',' + b);
    }
    return [...out];
  })()`);
  assert.deepEqual(grey, []);
});

t('side and lower panels: contents share their edges and baselines', async () => {
  const bad = await b.js(`(() => {
    const out = [];
    const box = (e) => e.getBoundingClientRect();
    const same = (what, list, get) => { const v = list.map((e) => Math.round(get(box(e)) * 2) / 2); if (v.length && Math.max(...v) - Math.min(...v) > 1) out.push(what + ': ' + [...new Set(v)].join(' / ')); };
    const all = (s) => [...document.querySelectorAll(s)].filter((e) => box(e).width);
    same('sidebar icons', all('.sidebar .nav-item > .icon'), (r) => r.left + r.width / 2);
    same('sidebar counts', all('.sidebar .nav-count'), (r) => r.right);
    same('property labels', all('.props-row > :first-child'), (r) => r.left);
    same('property values', all('.props-row > :nth-child(2)'), (r) => r.left);
    same('panel heads', all('.sidebar .panel-head, .props .panel-head'), (r) => r.height);
    for (const row of all('.sidebar .nav-item')) { const mid = box(row).top + box(row).height / 2; for (const c of row.children) { const r = box(c); if (r.height && Math.abs(r.top + r.height / 2 - mid) > 1.5) out.push('off the middle: ' + row.innerText.trim() + ' ' + c.className); } }
    for (const el of all('.sidebar *, .props *, .jobs-panel *')) { const p = el.closest('.sidebar, .props, .jobs-panel'); if (box(el).right > box(p).right + 1) out.push('outside the panel: ' + el.className); }
    return out;
  })()`);
  assert.deepEqual(bad, []);
  await shot('main-1400');
  await b.size(900, 600);
  await shot('main-900');
  const narrow = await b.js(CUT('.app-row'));
  assert.deepEqual(narrow.bad, [], 'update rows in a narrow window');
  const squeezed = await b.js("[...document.querySelectorAll('.app-row')].map((r) => [Math.round(r.getBoundingClientRect().height), Math.round(r.querySelector('.row-main').getBoundingClientRect().width)]).filter(([h, w]) => h > 150 || w < 120)");
  assert.deepEqual(squeezed, [], 'names are not squeezed into a column of letters');
  assert.deepEqual(await b.audit('.app'), []);
  await b.size(1400, 860);
});

t('settings › build tools: every tool present can be reinstalled, all at once after a question', async () => {
  await b.js("window.__mla.action('settings:tools')");
  await b.until("document.querySelectorAll('.tools-table tbody tr[data-tool]').length >= 5", 60000, 'the tools');
  const rows = await b.js("[...document.querySelectorAll('tr[data-tool]')].map((r) => [r.dataset.tool, r.querySelector('.tool-status').className, r.querySelector('.tool-actions .btn').innerText.trim()])");
  for (const [id, cls, label] of rows) assert.match(label, /ok/.test(cls) ? /다시 설치/ : /^설치/, id);
  await b.click('[data-act=reinstall-all]');
  await b.until("document.querySelector('[data-act=reinstall-all-yes]')", 2000, 'the question');
  assert.deepEqual(await b.audit('.dlg.settings'), []);
  await shot('settings-tools-ask');
  await b.js("[...document.querySelectorAll('.tools-all .btn')].pop().click()");
  await sleep(150);
  await shot('settings-tools');
  assert.equal((await api('jobs.list')).length, 0, 'nothing started without a yes');
  await b.key('Escape');
});

t('side panels: their title bars are as tall as the bar above the programs; large fold buttons, also on the rail', async () => {
  const h = (sel) => b.js(`Math.round(document.querySelector('${sel}').getBoundingClientRect().height * 10) / 10`);
  const bar = await h('.view-head');
  assert.equal(await h('.sidebar > .sb-head'), bar);
  assert.equal(await h('.props > .sb-head'), bar);
  const bottoms = await b.js("['.sidebar > .sb-head', '.view-head', '.props > .sb-head'].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().bottom))");
  assert.equal(new Set(bottoms).size, 1, 'one line across the window');
  for (const side of ['left', 'right']) {
    assert.ok(await h(`[data-collapse=${side}]`) >= 30);
    assert.ok(await h(`[data-collapse=${side}] .icon`) >= 20);
    await b.click(`[data-collapse=${side}]`);
    await b.until(`document.querySelector('[data-rail=${side}]')`, 2000, 'the rail');
    assert.ok(await h(`[data-rail=${side}] .panel-rail-btn`) >= 30);
  }
  await shot('panels-folded');
  for (const side of ['left', 'right']) await b.click(`[data-rail=${side}]`);
  await b.until("document.querySelector('.sidebar') && document.querySelector('.props')", 2000, 'open again');
  await shot('panels');
});

t('start screen: four lines to move a card, every background in its colours, at random and by itself', async () => {
  await b.js("window.__mla.action('showStart')");
  await b.until("document.querySelector('.start-page .scene-change')", 4000, 'the start screen');
  assert.equal(await b.js("document.querySelector('.card-handle svg').children.length"), 4);
  const colors = await b.js("[...new Set([...document.querySelectorAll('.start-scene > svg')].map((e) => getComputedStyle(e).color))].length");
  assert.ok(colors >= 6, `${colors} colours`);
  const on = () => b.js("document.querySelector('.start-scene.on').dataset.scene");
  const first = await on();
  await b.click('[data-act=scene-random]');
  await sleep(200);
  const second = await on();
  assert.notEqual(second, first);
  assert.equal(await b.js("document.querySelector('[data-field=scene-order]').disabled"), true, 'off until it changes by itself');
  await b.click('[data-field=scene-auto]');
  await b.until("!document.querySelector('.scene-every input').disabled", 5000, 'the seconds can be typed');
  await b.js("(() => { const i = document.querySelector('.scene-every input'); i.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, '1'); i.dispatchEvent(new Event('input', { bubbles: true })); })()");
  await sleep(100);
  await b.js("document.querySelector('.scene-every input').blur()");
  await b.until("document.querySelector('.scene-every input').value === '5'", 5000, 'never faster than every 5 s');
  let saved = 0;
  for (let i = 0; i < 40 && saved !== 5; i++) { await sleep(150); saved = (await api('session.get')).startScreen.every; }
  assert.equal(saved, 5, 'saved');
  await b.until(`document.querySelector('.start-scene.on').dataset.scene !== '${second}'`, 20000, `changed by itself (hidden: ${await b.js('document.hidden')})`);
  await b.click('[data-field=scene-auto]');
  assert.deepEqual(await b.audit('.start-card:has(.scene-change)'), []);
  await b.js("document.querySelector('.start-card:has(.scene-change)').scrollIntoView({ block: 'end' })");
  await sleep(300);
  await shot('start-background');
  const last = await on();
  await b.click('[data-field=scene-random]');
  await sleep(300);
  await b.js("window.__mla.action('hideStart')");
  await sleep(200);
  await b.js("window.__mla.action('showStart')");
  await b.until("document.querySelector('.start-scene.on')", 4000, 'open again');
  assert.notEqual(await on(), last, 'another one each time it opens');
  await b.click('[data-field=scene-random]');
  await b.js("window.__mla.action('hideStart')");
});

t('start screen: the next start shows the last contents before the service answers', async () => {
  await b.js("window.__mla.action('showStart')");
  await sleep(2500);
  // As on the desktop: the shell hands over the settings, the service still starts (every call waits).
  const undo = await b.inject(`window.__MLA_SESSION__ = ${JSON.stringify({ ...(await api('session.get')), showStartOnLaunch: true })};`);
  await b.hold(`${base}api/*`);
  await b.goto(base, 100);
  await b.until(`document.querySelectorAll('.start-page .quick-tile').length === ${N}`, 3000, 'the programs of the last start');
  assert.equal(await b.count('.start-live'), 1, 'it says that it is looking');
  await shot('start-kept');
  await b.release();
  await undo();
  await b.goto(base, 1500);
});

t('the print window: printer, page and preview; the sheets shown are the ones printed, nothing is cut off', async () => {
  await b.goto(`${base}?popup=print&tab=ko.03`, 1500);
  const pages = () => b.js("(() => { const v = document.querySelector('.pr-view').shadowRoot; return v ? v.querySelectorAll('.sheet').length : 0; })()");
  const settled = async () => { let n = -1; for (let i = 0; i < 60; i++) { await sleep(400); const m = await pages(); if (m && m === n) return m; n = m; } throw new Error('the preview never settled'); };
  const cut = () => b.js("Number(document.querySelector('.pr-stage').dataset.cut)");
  const all = await settled();
  assert.ok(all > 10, `${all} pages`);
  assert.equal(await cut(), 0);
  await shot('print-a4');
  assert.deepEqual(await b.audit('.print-window'), []);
  const choose = (field, v) => b.js(`(() => { const s = document.querySelector('[data-field=${field}]'); Object.getOwnPropertyDescriptor(s.constructor.prototype, 'value').set.call(s, '${v}'); s.dispatchEvent(new Event(s.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); })()`);
  await choose('paper', 'A5');
  const small = await settled();
  assert.ok(small > all, `A5: ${small} > ${all}`);
  assert.equal(await cut(), 0, 'A5');
  await b.js("document.querySelector('.pr-wide').closest('button').click()");
  await settled();
  assert.equal(await cut(), 0, 'A5 landscape');
  const size = await b.js("(() => { const r = document.querySelector('.pr-view').shadowRoot.querySelector('.sheet').getBoundingClientRect(); return r.width / r.height; })()");
  assert.ok(Math.abs(size - 210 / 148) < 0.02, `landscape ${size}`);
  await shot('print-a5-landscape');
  await b.click('[data-act=print-defaults]');
  await b.until(`document.querySelector('.pr-view').shadowRoot.querySelectorAll('.sheet').length === ${all}`, 15000, 'the defaults again');
  await b.click('[data-act=chapters-this]');
  const one = await settled();
  assert.ok(one < all && one > 1, `one chapter: ${one}`);
  await choose('range', '2');
  await sleep(300);
  await b.js("window.print = () => { const p = document.getElementById('print-root'); window.__printed = { sheets: p.shadowRoot.querySelectorAll('.sheet').length, page: p.shadowRoot.querySelector('.sheet').dataset.page, css: [...document.head.querySelectorAll('style')].pop().textContent }; }");
  await b.click('[data-act=print]');
  await b.until('window.__printed', 5000, 'printed');
  assert.deepEqual(await b.js('window.__printed'), { sheets: 1, page: '2', css: '@page { size: 210mm 297mm; margin: 0; }' });
  await choose('range', '9-2');
  await sleep(200);
  assert.equal(await b.js("document.querySelector('[data-act=print]').disabled"), true, 'a range that makes no sense');
});

t('no script errors in the page', async () => { assert.deepEqual(b.errors, []); });
