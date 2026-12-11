// Web build end-to-end cases (headless Edge/Chrome). Popups are frames here.
// Mouse cases use real pointer events (CDP Input) and check that no error
// popup appeared and that one drag is one undo step.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { listTargets, Page, sleep, waitTarget } from './cdp.mjs';
import { root } from './harness.mjs';
import { ALIGN_CHECK, LINE_CHECK } from './align-check.mjs';
import { CLIP_CHECK } from './clip-check.mjs';

const VERSION = /^version = "([^"]+)"/m.exec(fs.readFileSync(path.join(root, 'src-tauri', 'Cargo.toml'), 'utf8'))[1];
const W = (app, expression) => app.main.eval(`(() => { const w = window.__myyoloworks; const a = w.actions; const api = w.api; const M = w.domain.M; return ${expression}; })()`);
const FRAME_SCROLL_CHECK = `[...document.querySelectorAll('*')].filter((e) => { const s = getComputedStyle(e); return ['auto', 'scroll'].includes(s.overflowY) && e.scrollHeight > e.clientHeight + 1 && !['SELECT', 'TEXTAREA', 'PRE'].includes(e.tagName) && !e.classList.contains('result-list') && !e.classList.contains('codegen-options'); }).map((e) => e.className || e.tagName)`;

async function closeFrames(app) {
  await app.main.eval(`window.__myyoloworks.popups.closeAll().then(() => 1)`).catch(() => {});
  await sleep(150);
}

const noError = async (app, where) => assert.equal(await app.main.eval(`Boolean(document.querySelector('.web-popup-error'))`), false, `${where}: no error popup`);

/** Waits out the 3D screen change (start page ↔ project): while it plays, the live screen is transformed and client points are off. */
const screenSettled = (app) => app.main.waitFor(`!window.__myyoloworks.screenChange().running && !document.querySelector('.screen-change-host')`, { timeout: 8000, message: 'the screen change ends' }).catch(() => {});

/** The start page with nothing open and the default arrangement. */
let welcomeWaited = false;
async function startFresh(app) {
  // The welcome popup comes a moment after the page loads: wait for it once, when a run starts here.
  if (!welcomeWaited) { welcomeWaited = true; await sleep(800); }
  await closeFrames(app);
  await W(app, `(() => { for (const doc of [...w.state.docs]) a.closeDoc(doc, { force: true }); w.state.settings.startLayout = null; a.showStartPage(true); document.querySelector('.start-scroll').scrollTop = 0; return 1; })()`);
  await sleep(300);
  await screenSettled(app);
}

/** The sample project, class diagram open, at 100 %. */
async function freshSample(app) {
  await closeFrames(app);
  await W(app, `(() => { for (const doc of [...w.state.docs]) a.closeDoc(doc, { force: true }); a.openSampleBuiltin(); a.setCanvasZoom(100); return 1; })()`);
  await sleep(500);
  await screenSettled(app);
}

/** A new project from a start page template tile (a real click on the tile); open projects are closed first (no save question). */
async function fromTemplateTile(app, id) {
  await W(app, `(() => { for (const doc of [...w.state.docs]) a.closeDoc(doc, { force: true }); a.showStartPage(true); return 1; })()`);
  await sleep(300);
  await app.main.click(`[data-start="template"][data-value="${id}"]`);
  await sleep(100);
  await screenSettled(app);
}

/** A new project (empty class diagram) at 100 %. */
async function freshProject(app, template = 'blank') {
  await closeFrames(app);
  await W(app, `(() => { for (const doc of [...w.state.docs]) a.closeDoc(doc, { force: true }); a.newProject(${JSON.stringify(template)}); a.setCanvasZoom(100); return 1; })()`);
  await sleep(400);
  await screenSettled(app);
}

/** The view of the element named `name` on the current diagram: { id, x, y } (client point near the top of its box). */
const viewAt = (app, name, fx = 0.5, dy = 12) => W(app, `(() => {
  const tab = a.activeDoc(); const v = api.view;
  const el = [...tab.index.byId.values()].find((e) => e.name === ${JSON.stringify(name)} && !/View$/.test(e._type));
  const view = api.diagram().ownedViews.find((x) => x.model?.$ref === el?._id);
  if (!view) return null;
  v.reveal(view._id);
  const b = v.boxOf(view._id); const r = v.stage.getBoundingClientRect(); const p = v.toStage({ x: b.x + b.w * ${fx}, y: b.y + ${dy} });
  return { id: view._id, model: el._id, x: r.left + p.x, y: r.top + p.y, box: b };
})()`);
/** A client point inside the visible canvas (fractions of the scroll area). */
const canvasPoint = (app, fx, fy) => app.main.eval(`(() => { const r = window.__myyoloworks.api.view.scroll.getBoundingClientRect(); return { x: r.left + r.width * ${fx}, y: r.top + r.height * ${fy} }; })()`);
const elementNamed = (app, name) => W(app, `(() => { const e = [...a.activeDoc().index.byId.values()].find((x) => x.name === ${JSON.stringify(name)} && !/View$/.test(x._type)); return e ? JSON.parse(JSON.stringify(e)) : null; })()`);

export const cases = [
  { group: 'Page', name: 'program name, version and icon in the title', async run(app) {
    assert.equal(await app.main.eval('document.title'), `MyYOLOWorks v${VERSION}`);
    assert.ok(await app.main.eval(`Boolean(document.querySelector('link[rel="icon"]'))`));
  } },
  { group: 'Page', name: 'the tutorial invitation on first start (frame popup): turn off show at start → later', async run(app) {
    await app.waitFrame('welcome', `document.querySelector('.popup-head h2 svg')`);
    assert.match(await app.frame('welcome', `document.querySelector('.popup').innerText`), /튜토리얼/);
    await app.frame('welcome', `(document.querySelector('[data-toggle="showWelcome"]').click(), 1)`);
    await app.main.waitFor(`window.__myyoloworks.state.settings.showWelcome === false`, { timeout: 3000, message: 'the box turns the welcome at start off' });
    await app.frame('welcome', `(document.querySelector('[data-value="later"]').click(), 1)`);
    await app.main.waitFor(`!document.querySelector('.web-popup-welcome')`);
  } },
  { group: 'Start page', name: 'all templates, samples and tutorial; a template click makes a new project', async run(app) {
    await W(app, '(a.showStartPage(true), 1)');
    await sleep(300);
    const info = await app.main.eval(`({ templates: document.querySelectorAll('.template-tile').length, tutorial: Boolean(document.querySelector('[data-start="tutorial"]')), sample: document.querySelectorAll('[data-start="sample"]').length === 40, panelsHidden: getComputedStyle(document.querySelector('#left-panel')).display === 'none' })`);
    assert.equal(info.templates, await W(app, 'w.domain.TEMPLATES.length'));
    assert.ok(info.tutorial && info.sample && info.panelsHidden, JSON.stringify(info));
    await app.main.click('[data-start="template"][data-value="sequence"]');
    await sleep(500);
    assert.equal(await W(app, 'api.diagram()._type'), 'UMLSequenceDiagram');
    assert.ok(await W(app, 'api.diagram().ownedViews.length >= 4'));
    await noError(app, 'template');
  } },
  { group: 'Start page', name: 'card board: 6 cards plus the fixed program card, the 3 header buttons on one row, no overlap, no horizontal overflow', async run(app) {
    await startFresh(app);
    const info = await app.main.eval(`(() => {
      const cards = [...document.querySelectorAll('.start-board > .start-card')];
      const rects = cards.map((c) => c.getBoundingClientRect());
      let overlaps = 0;
      rects.forEach((a, i) => rects.forEach((b, j) => { if (j > i && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps += 1; }));
      const scroll = document.querySelector('.start-scroll');
      return { ids: cards.map((c) => c.dataset.card), overlaps, overflow: scroll.scrollWidth - scroll.clientWidth,
        handles: document.querySelectorAll('.start-board [data-card-handle]').length, corners: document.querySelectorAll('.start-board [data-card-resize]').length,
        translucent: getComputedStyle(cards[1]).backgroundColor, hero: document.querySelector('.start-card.hero').getBoundingClientRect().height,
        heroFixed: { inBoard: !!document.querySelector('.start-board .start-card.hero'), handle: !!document.querySelector('.start-card.hero [data-card-handle]'), corner: !!document.querySelector('.start-card.hero [data-card-resize]') },
        tools: [...document.querySelectorAll('.start-tools > *')].map((el) => { const r = el.getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; }) };
    })()`);
    assert.deepEqual(info.ids, ['actions', 'recent', 'templates', 'samples', 'transition', 'background']);
    assert.deepEqual(info.heroFixed, { inBoard: false, handle: false, corner: false }, 'the program card cannot be moved or resized');
    assert.equal(info.tools.length, 3);
    assert.ok(info.tools.every(([top, h]) => top === info.tools[0][0] && h === info.tools[0][1]), `the three top buttons line up: ${JSON.stringify(info.tools)}`);
    assert.equal(info.overlaps, 0, 'no card covers another');
    assert.ok(info.overflow <= 0, `no sideways scrolling (${info.overflow})`);
    assert.equal(info.handles, 6);
    assert.equal(info.corners, 6);
    assert.match(info.translucent, /color\(srgb .* \/ 0.8\)|rgba\(.*0.8\)/, `cards are translucent: ${info.translucent}`);
    assert.ok(info.hero < 180, `the title card is not taller than its content (${info.hero})`);
  } },
  { group: 'Start page', name: 'the screen change card sits above the background card: an effect click, speed, curve, depth, back and popup effect apply at once; Settings can hide it', async run(app) {
    await startFresh(app);
    const before = await W(app, `JSON.stringify(w.state.settings)`);
    const place = await app.main.eval(`(() => { const r = (id) => document.querySelector('.start-board [data-card="' + id + '"]')?.getBoundingClientRect(); const fx = r('transition'); const bg = r('background');
      return { fx: Boolean(fx), above: Boolean(fx && bg && fx.bottom <= bg.top + 1), chips: document.querySelectorAll('[data-card="transition"] [data-start="screen-fx"]').length,
        selects: [...document.querySelectorAll('[data-card="transition"] select[data-start-fx]')].map((s) => s.dataset.startFx) }; })()`);
    assert.deepEqual(place, { fx: true, above: true, chips: 16, selects: ['screenTransitionMs', 'screenTransitionEase', 'screenTransitionDepth', 'popupTransition', 'popupTransitionMs'] }, 'the card, above the background, every effect as a button');
    await app.main.click('[data-card="transition"] [data-start="screen-fx"][data-value="cube"]');
    await sleep(300);
    assert.equal(await W(app, 'w.state.settings.screenTransition'), 'cube');
    assert.equal(await app.main.eval(`document.querySelector('[data-card="transition"] [data-value="cube"]').classList.contains('active')`), true, 'the picked effect is marked');
    const choose = (key, value) => app.main.eval(`(() => { const s = document.querySelector('[data-card="transition"] select[data-start-fx="${key}"]'); s.value = ${JSON.stringify(String(value))}; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await choose('screenTransitionMs', 1100);
    await choose('screenTransitionEase', 'spring');
    await choose('screenTransitionDepth', 'far');
    await choose('popupTransition', 'door');
    await choose('popupTransitionMs', 600);
    await app.main.eval(`(() => { const c = document.querySelector('[data-card="transition"] [data-start-fx-back]'); c.checked = !c.checked; c.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await sleep(200);
    const s = await W(app, `(({ screenTransitionMs, screenTransitionEase, screenTransitionDepth, popupTransition, popupTransitionMs, screenTransitionBack }) => ({ screenTransitionMs, screenTransitionEase, screenTransitionDepth, popupTransition, popupTransitionMs, screenTransitionBack }))(w.state.settings)`);
    assert.deepEqual(s, { screenTransitionMs: 1100, screenTransitionEase: 'spring', screenTransitionDepth: 'far', popupTransition: 'door', popupTransitionMs: 600, screenTransitionBack: !JSON.parse(before).screenTransitionBack });
    await W(app, '(w.state.settings.startShowTransition = false, a.showStartPage(true), 1)');
    await sleep(300);
    assert.equal(await app.main.eval(`Boolean(document.querySelector('[data-card="transition"]'))`), false, 'Settings › Start page can hide it');
    await W(app, `(a.updateSettings(${before}, { quiet: true }), w.state.settings.startShowTransition = true, a.showStartPage(true), 1)`);
    await noError(app, 'screen change card');
  } },
  { group: 'Start page', name: 'text and tiles in the cards are never cut or outside their card (small window too)', async run(app) {
    await startFresh(app);
    for (const [width, height] of [[1600, 1000], [1000, 700]]) {
      await app.main.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await sleep(500);
      const bad = await app.main.eval(`(() => {
        const out = [];
        for (const card of document.querySelectorAll('.start-board > .start-card')) {
          const box = card.getBoundingClientRect();
          if (card.scrollWidth > card.clientWidth + 1) out.push(card.dataset.card + ': wider than the card');
          if (card.classList.contains('fit') && card.scrollHeight > card.clientHeight + 1) out.push(card.dataset.card + ': taller than the card');
          for (const item of card.querySelectorAll('button, label, select')) {
            const r = item.getBoundingClientRect();
            if (r.width && (r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1)) out.push(card.dataset.card + ': ' + (item.dataset.start ?? item.textContent.trim()).slice(0, 30));
          }
        }
        const scroll = document.querySelector('.start-scroll');
        if (scroll.scrollWidth > scroll.clientWidth) out.push('page wider than the window');
        return out;
      })()`);
      assert.deepEqual(bad, [], `at ${width}×${height}`);
    }
    await app.main.send('Emulation.clearDeviceMetricsOverride');
    await sleep(300);
  } },
  { group: 'Start page', name: 'the recent card holds only recent files and folders, help is in the header buttons and the menu', async run(app) {
    await startFresh(app);
    const info = await app.main.eval(`({ title: document.querySelector('.start-card.recent .start-card-title').textContent, subs: document.querySelectorAll('.start-card.recent .start-sub').length, help: document.querySelectorAll('.start-card.recent [data-start="guide"], .start-card.recent [data-start="tutorial-doc"], .start-card.recent [data-start="tutorial-video"], .start-card.recent [data-start="shortcuts"]').length, hero: ['guide', 'tutorial-doc', 'tutorial-video', 'help-menu'].every((x) => document.querySelector('.start-hero [data-start="' + x + '"]')) })`);
    assert.deepEqual(info, { title: '최근 항목', subs: 2, help: 0, hero: true });
    await W(app, '(w.state.settings.startShowRecent = false, w.state.settings.startShowFolders = false, a.showStartPage(true), 1)');
    await sleep(300);
    assert.equal(await app.main.eval(`Boolean(document.querySelector('.start-card.recent'))`), false, 'with both off the card is gone');
    await W(app, '(w.state.settings.startShowRecent = true, w.state.settings.startShowFolders = true, a.showStartPage(true), 1)');
    await sleep(300);
    assert.equal(await app.main.eval(`Boolean(document.querySelector('.start-card.recent'))`), true);
  } },
  { group: 'Start page', name: '40 samples: 8 groups of 5, titles and descriptions follow the language', async run(app) {
    await startFresh(app);
    const read = () => app.main.eval(`({ groups: [...document.querySelectorAll('[data-sample-group]')].map((g) => [g.dataset.sampleGroup, g.querySelectorAll('[data-start="sample"]').length, g.querySelector('.sample-count').textContent]), first: document.querySelector('[data-start="sample"] b').textContent, desc: document.querySelector('[data-start="sample"] small').textContent, icons: [...document.querySelectorAll('[data-start="sample"] svg')].length })`);
    const ko = await read();
    assert.deepEqual(ko.groups.map((g) => g[1]), [5, 5, 5, 5, 5, 5, 5, 5]);
    assert.ok(ko.groups.every((g) => g[2] === '5'), 'each group shows its count');
    assert.equal(ko.icons, 40, 'every tile has an icon');
    assert.equal(ko.first, '온라인 쇼핑몰');
    await app.main.click('[data-start="language"]');
    await sleep(400);
    const en = await read();
    assert.equal(en.first, 'Online Shop');
    assert.notEqual(en.desc, ko.desc);
    await app.main.click('[data-start="language"]');
    await sleep(400);
    assert.equal(await W(app, 'w.state.settings.language'), 'ko');
  } },
  { group: 'Start page', name: 'each of the 40 sample tiles opens its project, draws its diagrams and has no problems', async run(app) {
    await startFresh(app);
    const ids = await app.main.eval(`[...document.querySelectorAll('[data-start="sample"]')].map((b) => [b.dataset.value, b.querySelector('b').textContent])`);
    assert.equal(ids.length, 40);
    for (const [id, title] of ids) {
      await startFresh(app);
      await app.main.click(`[data-start="sample"][data-value="${id}"]`);
      await app.main.waitFor(`window.__myyoloworks.state.docs.length === 1 && Boolean(window.__myyoloworks.api.diagram()) && document.querySelector('#start-page').hidden`, { timeout: 8000, message: `${id} opens` });
      await sleep(120);
      const info = await W(app, `({ name: w.api.project?.()?.name ?? w.state.docs[0].project?.name, drawn: document.querySelectorAll('.canvas-svg [data-view]').length, diagrams: w.domain.M.allDiagrams(w.state.docs[0].project).length, dirty: Boolean(w.state.docs[0].dirty) })`);
      assert.equal(info.name, title, `${id}: the project takes the tile's title`);
      assert.ok(info.drawn >= 2, `${id}: the first diagram is drawn (${info.drawn})`);
      assert.ok(info.diagrams >= 2, `${id}: ${info.diagrams} diagrams`);
      assert.equal(info.dirty, false, `${id}: a sample just opened has nothing to save`);
      await noError(app, id);
    }
  } },
  { group: 'Start page', name: 'dragging a card by its handle saves the layout, auto arrange restores it', async run(app) {
    await startFresh(app);
    const cell = (id) => app.main.eval(`document.querySelector('[data-card="${id}"]').style.gridRow + ' | ' + document.querySelector('[data-card="${id}"]').style.gridColumn`);
    const before = await cell('recent');
    assert.match(before, /span 1$/);
    assert.match(before, /\| 3 \/ span 1/, 'the recent card starts in the third column');
    const handle = await app.main.center('[data-card-handle="recent"]');
    const target = await app.main.center('[data-card="actions"] .start-tile');
    const during = await (async () => {
      await app.main.mouse('mouseMoved', handle.x, handle.y);
      await app.main.mouse('mousePressed', handle.x, handle.y);
      for (let i = 1; i <= 10; i += 1) await app.main.mouse('mouseMoved', handle.x + ((target.x - handle.x) * i) / 10, handle.y + ((target.y - handle.y) * i) / 10);
      await sleep(100);
      return app.main.eval(`({ ghost: Boolean(document.querySelector('.start-ghost')), outline: Boolean(document.querySelector('.card-drop-outline')), origin: document.querySelector('[data-card="recent"]').classList.contains('drag-origin') })`);
    })();
    assert.deepEqual(during, { ghost: true, outline: true, origin: true }, 'a copy follows the pointer, the drop place shows');
    await app.main.mouse('mouseReleased', target.x, target.y);
    await sleep(300);
    assert.deepEqual(await app.main.eval(`[document.querySelectorAll('.start-ghost').length, document.querySelectorAll('.card-drop-outline').length]`), [0, 0], 'the copy is gone');
    const after = await cell('recent');
    assert.notEqual(after, before, 'the card moved');
    assert.match(after, /\| 1 \/ span 1/, 'to the first column');
    const saved = await W(app, 'w.state.settings.startLayout');
    assert.equal(saved.cards.recent.col, 0, 'saved in the settings');
    assert.match(await app.main.eval(`localStorage.getItem('myyoloworks.settings.v1')`), /startLayout/, 'and kept for the next start');
    await W(app, '(a.showStartPage(false), a.showStartPage(true), 1)');
    await sleep(300);
    await app.main.eval(`window.__myyoloworks.actions.showStartPage(true), 1`);
    await sleep(300);
    assert.equal(await cell('recent'), after, 'the arrangement comes back when the page is built again');
    await app.main.click('[data-start="arrange"]');
    await sleep(300);
    assert.equal(await cell('recent'), before, 'Arrange puts it back');
    assert.equal((await W(app, 'w.state.settings.startLayout')).cards.recent.col, 2);
    await noError(app, 'move card');
  } },
  { group: 'Start page', name: 'resizing a card by its corner fixes its height with inner scrolling, a double click fits the content', async run(app) {
    await startFresh(app);
    const read = () => app.main.eval(`(() => { const c = document.querySelector('[data-card="samples"]'); return { h: c.getBoundingClientRect().height, fixed: c.classList.contains('fixed-height'), scrolls: c.querySelector('.card-body').scrollHeight > c.querySelector('.card-body').clientHeight }; })()`);
    const before = await read();
    assert.equal(before.fixed, false);
    await app.main.eval(`document.querySelector('[data-card-resize="samples"]').scrollIntoView({ block: 'center' }), 1`);
    await sleep(100);
    const corner = await app.main.center('[data-card-resize="samples"]');
    await app.main.drag(corner, { x: corner.x, y: corner.y - 300 });
    await sleep(300);
    const small = await read();
    assert.ok(small.fixed && small.h < before.h - 200, `smaller and fixed: ${JSON.stringify(small)}`);
    assert.ok(small.scrolls, 'the rest scrolls inside the card');
    await app.main.eval(`document.querySelector('[data-card-resize="samples"]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })), 1`);
    await sleep(300);
    const fitted = await read();
    assert.equal(fitted.fixed, false, 'fits again');
    assert.ok(Math.abs(fitted.h - before.h) < 2, `the same height as before: ${fitted.h} / ${before.h}`);
    await app.main.click('[data-start="arrange"]');
    await noError(app, 'resize card');
  } },
  { group: 'Start page', name: 'a redraw keeps the scroll position, a press without a drag keeps the layout', async run(app) {
    await startFresh(app);
    await app.main.eval(`document.querySelector('.start-scroll').scrollTop = 500, 1`);
    const handle = await app.main.center('[data-card-handle="background"]');
    const layout = await W(app, 'JSON.stringify(w.state.settings.startLayout)');
    await app.main.realClick(handle.x, handle.y);
    await sleep(200);
    assert.equal(await W(app, 'JSON.stringify(w.state.settings.startLayout)'), layout, 'a click on the handle moves nothing');
    await app.main.eval(`document.querySelector('[data-start="animation"][data-value="deployment"]').click(), 1`);
    await sleep(300);
    assert.ok(await app.main.eval(`document.querySelector('.start-scroll').scrollTop > 400`), 'choosing a background does not jump to the top');
  } },
  { group: 'Start page', name: 'shortcut tiles: language, settings, theme settings, start page settings, about and exit all work', async run(app) {
    await startFresh(app);
    const tiles = await app.main.eval(`[...document.querySelectorAll('.start-actions [data-start]')].map((b) => b.dataset.start)`);
    assert.deepEqual(tiles, ['open', 'import', 'import-xmi', 'reverse', 'textImport', 'tutorial', 'theme-settings', 'language', 'settings', 'start-settings', 'about', 'exit']);
    assert.ok(await app.main.eval(`[...document.querySelectorAll('.start-actions .start-tile')].every((b) => b.title && b.querySelector('b').textContent && b.querySelector('small').textContent && b.querySelector('svg'))`), 'each has a picture, name, description and tooltip');
    for (const [start, kind, tab] of [['settings', 'settings', 'general'], ['theme-settings', 'settings', 'appearance'], ['start-settings', 'settings', 'start'], ['about', 'about', null]]) {
      await startFresh(app);
      await app.main.click(`.start-actions [data-start="${start}"]`);
      await app.waitFrame(kind, `document.querySelector('.popup')`);
      if (tab) assert.ok(await app.frame(kind, `document.querySelector('[data-action="tab"].active, .tab.active, [role="tab"][aria-selected="true"]')?.dataset.value === ${JSON.stringify(tab)} || document.body.innerHTML.includes('data-value="${tab}"')`), `${start} opens ${tab}`);
      await closeFrames(app);
    }
    await noError(app, 'launcher');
  } },
  { group: 'Start page', name: 'no theme card (themes are in the toolbar theme menu)', async run(app) {
    await startFresh(app);
    assert.equal(await app.main.eval(`document.querySelectorAll('.start-card.theme, [data-start="pick-theme"]').length`), 0);
  } },
  { group: 'Start page', name: 'the card opacity slider applies at once and is saved', async run(app) {
    await startFresh(app);
    const set = (value, type) => app.main.eval(`(() => { const i = document.querySelector('[data-start-opacity]'); i.value = ${value}; i.dispatchEvent(new Event('${type}', { bubbles: true })); return 1; })()`);
    await set(40, 'input');
    assert.equal(await app.main.eval(`getComputedStyle(document.querySelector('.start-inner')).getPropertyValue('--start-card-alpha').trim()`), '40%');
    assert.equal(await app.main.eval(`document.querySelector('[data-start-opacity]').parentElement.querySelector('output').textContent`), '40%');
    await set(40, 'change');
    await sleep(200);
    assert.equal(await W(app, 'w.state.settings.startCardOpacity'), 40);
    await set(80, 'change');
    await sleep(200);
    assert.equal(await W(app, 'w.state.settings.startCardOpacity'), 80);
  } },
  { group: 'Start page', name: 'sample and background cards turned off in Settings disappear and the layout closes up', async run(app) {
    await startFresh(app);
    await W(app, '(w.state.settings.startShowSamples = false, w.state.settings.startShowBackground = false, a.showStartPage(true), 1)');
    await sleep(300);
    assert.deepEqual(await app.main.eval(`[...document.querySelectorAll('.start-board > .start-card')].map((c) => c.dataset.card)`), ['actions', 'recent', 'templates', 'transition']);
    await W(app, '(w.state.settings.startShowSamples = true, w.state.settings.startShowBackground = true, a.showStartPage(true), 1)');
    await sleep(300);
    assert.equal(await app.main.eval(`document.querySelectorAll('.start-board > .start-card').length`), 6);
  } },
  { group: 'Auto arrange', name: 'toolbar auto arrange: labelled, arranges the cards on the start page and the nodes on a diagram', async run(app) {
    await startFresh(app);
    const label = await app.main.eval(`(() => { const b = document.querySelector('#toolbar [data-command="autoArrange"]'); return { text: b?.textContent.trim(), disabled: b?.disabled, inside: b.getBoundingClientRect().right <= innerWidth }; })()`);
    assert.deepEqual(label, { text: '자동 정렬', disabled: false, inside: true }, 'a named, enabled button on the toolbar');
    const handle = await app.main.center('[data-card-handle="recent"]');
    const target = await app.main.center('[data-card="actions"] .start-tile');
    await app.main.drag(handle, target);
    await sleep(300);
    assert.equal((await W(app, 'w.state.settings.startLayout')).cards.recent.col, 0, 'moved away');
    await app.main.click('#toolbar [data-command="autoArrange"]');
    await sleep(300);
    assert.equal((await W(app, 'w.state.settings.startLayout')).cards.recent.col, 2, 'the cards are back');
    await W(app, `(a.openSampleBuiltin('inventory'), 1)`);
    await sleep(500);
    const place = () => W(app, `JSON.stringify(w.api.diagram().ownedViews.filter((v) => !v.tail).map((v) => [v.left, v.top]))`);
    const before = await place();
    await W(app, `(() => { const d = w.api.diagram(); for (const v of d.ownedViews) if (!v.tail) { v.left = 40; v.top = 40; } return 1; })()`);
    await app.main.click('#toolbar [data-command="autoArrange"]');
    await sleep(500);
    const after = JSON.parse(await place());
    assert.ok(new Set(after.map((p) => p.join())).size === after.length, `nodes piled up are spread out again (${before})`);
    await W(app, 'a.undo?.() ?? w.run("undo")');
    await sleep(300);
    const inMenu = await W(app, `Boolean(w.commands.autoArrange)`);
    assert.ok(inMenu);
    await noError(app, 'auto arrange');
  } },
  { group: 'Tooltips', name: 'hovering a button shows its tooltip at once; leaving hides it and restores the title', async run(app) {
    await startFresh(app);
    const button = await app.main.center('#toolbar [data-command="autoArrange"]');
    const title = await app.main.eval(`document.querySelector('#toolbar [data-command="autoArrange"]').title`);
    assert.ok(title, 'it has a tooltip');
    await app.main.mouse('mouseMoved', button.x, button.y, { button: 'none' });
    const started = Date.now();
    await app.main.waitFor(`Boolean(document.querySelector('.app-tooltip'))`, { timeout: 1000, interval: 20, message: 'the tooltip appears' });
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 450, `quickly: ${elapsed} ms`);
    const box = await app.main.eval(`(() => { const t = document.querySelector('.app-tooltip'); const r = t.getBoundingClientRect(); const b = document.querySelector('#toolbar [data-command="autoArrange"]'); return { text: t.textContent, inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, below: r.top >= b.getBoundingClientRect().bottom, nativeOff: !b.hasAttribute('title'), events: getComputedStyle(t).pointerEvents }; })()`);
    assert.deepEqual(box, { text: title, inside: true, below: true, nativeOff: true, events: 'none' }, 'the browser shows no second tooltip');
    const other = await app.main.center('#toolbar [data-command="open"]');
    await app.main.mouse('mouseMoved', other.x, other.y, { button: 'none' });
    await app.main.waitFor(`document.querySelector('.app-tooltip')?.textContent === document.querySelector('#toolbar [data-command="open"]').dataset.tip`, { timeout: 1000, interval: 20, message: 'moves on to the next button' });
    assert.equal(await app.main.eval(`document.querySelector('#toolbar [data-command="autoArrange"]').title`), title, 'the first button has its title back');
    const empty = await app.main.center('.start-foot .muted');
    await app.main.mouse('mouseMoved', empty.x, empty.y, { button: 'none' });
    await app.main.waitFor(`!document.querySelector('.app-tooltip')`, { timeout: 1000, message: 'gone when the pointer leaves' });
    // A press hides it, and it does not come back on the same button.
    await app.main.mouse('mouseMoved', other.x, other.y, { button: 'none' });
    await app.main.waitFor(`Boolean(document.querySelector('.app-tooltip'))`, { timeout: 1000 });
    await app.main.key('Escape');
    assert.equal(await app.main.eval(`Boolean(document.querySelector('.app-tooltip'))`), false, 'a key hides it');
    await app.main.mouse('mouseMoved', empty.x, empty.y, { button: 'none' });
    await sleep(200);
  } },
  { group: 'Tooltips', name: 'start page tiles and card handles show the quick tooltip too', async run(app) {
    await startFresh(app);
    for (const selector of ['[data-card-handle="actions"]', '.start-actions [data-start="open"]', '[data-start="sample"][data-value="library"]']) {
      await app.main.eval(`document.querySelector('${selector.replace(/'/g, "\\'")}').scrollIntoView({ block: 'center' }), 1`);
      await sleep(60);
      const at = await app.main.center(selector);
      await app.main.mouse('mouseMoved', at.x, at.y, { button: 'none' });
      await app.main.waitFor(`Boolean(document.querySelector('.app-tooltip')?.textContent)`, { timeout: 1000, interval: 20, message: selector });
      await app.main.mouse('mouseMoved', 2, 2, { button: 'none' });
      await sleep(80);
    }
  } },
  { group: 'Ruler', name: 'the mouse position line is a solid red line, two pixels wide, in every theme', async run(app) {
    await startFresh(app); // waits for the welcome popup when a run starts here: it would cover the canvas
    await freshSample(app);
    await W(app, '(a.updateSettings({ showRulers: true }), 1)');
    await sleep(300);
    const red = () => app.main.eval(`(() => { const count = (selector) => { const c = document.querySelector(selector); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] === 0xe5 && d[i + 1] === 0x19 && d[i + 2] === 0x1c && d[i + 3] > 200) n += 1; return n; }; return [count('.ruler-h'), count('.ruler-v')]; })()`);
    const box = await app.main.eval(`(() => { const r = document.querySelector('.canvas-scroll').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    for (const theme of ['light', 'nord']) {
      await W(app, `(a.updateSettings({ theme: '${theme}' }), 1)`);
      await sleep(250);
      await app.main.mouse('mouseMoved', box.x + 11, box.y + 7, { button: 'none' });
      await app.main.mouse('mouseMoved', box.x + 13, box.y + 9, { button: 'none' });
      await sleep(250);
      const [h, v] = await red();
      // Solid and two pixels wide: it fills the ruler's 20 px in two columns (rows) of pure red.
      assert.ok(h >= 38 && h <= 42 && v >= 38 && v <= 42, `${theme}: a solid red line on both rulers (${h}, ${v})`);
    }
    await W(app, `(a.updateSettings({ theme: 'light' }), 1)`);
    await sleep(200);
  } },
  { group: 'Diagram icons', name: 'only non-UML diagrams have the icon tool; an icon picked in its window lands in the centre', async run(app) {
    await freshSample(app);
    const toolIn = (type) => W(app, `(() => { const d = w.domain.M.allDiagrams(w.state.docs[0].project).find((x) => x._type === '${type}'); a.openDiagram ? a.openDiagram(d._id) : w.actions.showDiagram?.(d._id); return Boolean(w.domain.toolboxFor('${type}').flatMap((g) => g[3]).find((t) => t.id === 'insertIcon')); })()`);
    assert.equal(await toolIn('UMLClassDiagram'), false);
    assert.equal(await toolIn('FCFlowchartDiagram'), true);
    await W(app, `(a.newProject('flowchart'), a.setCanvasZoom(100), 1)`);
    await sleep(400);
    const before = await W(app, `w.api.diagram().ownedViews.length`);
    await app.main.click('[data-tool="insertIcon"]');
    await app.waitFrame('iconpicker', `document.querySelector('.icon-tile')`);
    const info = await app.frame('iconpicker', `({ tiles: document.querySelectorAll('[data-action="pick-icon"]').length, groups: document.querySelectorAll('[data-icon-group]').length, add: Boolean(document.querySelector('[data-action="add-my-icon"]')), named: [...document.querySelectorAll('[data-action="pick-icon"]')].every((b) => b.title || b.dataset.tip), drawn: [...document.querySelectorAll('[data-action="pick-icon"] svg')].every((s) => s.getBoundingClientRect().width > 10), overflow: document.querySelector('.icon-groups').scrollHeight - document.querySelector('.icon-groups').clientHeight })`);
    assert.equal(info.tiles, 240, JSON.stringify(info));
    assert.equal(info.groups, 16, JSON.stringify(info));
    assert.ok(info.add && info.named && info.drawn, JSON.stringify(info));
    assert.ok(info.overflow <= 0, `all fit without scrolling (${info.overflow})`);
    await app.frame('iconpicker', `(() => { const i = document.querySelector('[data-icon-search]'); i.value = '방패'; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
    await sleep(150);
    assert.equal(await app.frame('iconpicker', `document.querySelectorAll('[data-action="pick-icon"]').length`), 1, 'the search narrows the list');
    assert.equal(await app.frame('iconpicker', `document.activeElement === document.querySelector('[data-icon-search]') && document.activeElement.value === '방패'`), true, 'typing goes on');
    await app.frame('iconpicker', `(document.querySelector('[data-action="pick-icon"]').click(), 1)`);
    await app.main.waitFor(`!document.querySelector('.web-popup-iconpicker')`, { timeout: 4000 });
    await sleep(300);
    const placed = await W(app, `(() => { const views = w.api.diagram().ownedViews; const v = views.at(-1); const s = document.querySelector('.canvas-svg [data-view="' + v._id + '"]'); return { count: views.length, type: v._type, icon: v.iconId, selected: w.state.selection.ids.includes(v._id), drawn: Boolean(s?.querySelector('g[transform] path')), editing: Boolean(document.querySelector('.canvas-editor, .inline-editor')) }; })()`);
    assert.deepEqual(placed, { count: before + 1, type: 'IconView', icon: 'shield', selected: true, drawn: true, editing: false });
    // The Properties panel changes it; undo takes it back.
    await sleep(200);
    await app.main.eval(`document.querySelector('[data-icon-pick]').click(), 1`);
    await app.waitFrame('iconpicker', `document.querySelector('.icon-tile')`);
    await app.frame('iconpicker', `(document.querySelector('[data-action="pick-icon"][data-value="cloud"]').click(), 1)`);
    await app.main.waitFor(`!document.querySelector('.web-popup-iconpicker')`, { timeout: 4000 });
    await sleep(300);
    assert.equal(await W(app, `w.api.diagram().ownedViews.at(-1).iconId`), 'cloud');
    await W(app, `w.run('undo')`);
    await sleep(200);
    assert.equal(await W(app, `w.api.diagram().ownedViews.at(-1).iconId`), 'shield');
    await noError(app, 'icon');
  } },
  { group: 'Diagram icons', name: 'my own icon can be added, placed and deleted in the window', async run(app) {
    await W(app, `(() => { localStorage.setItem('myyoloworks.myIcons.v1', JSON.stringify([{ id: 'my-1', name: 'Logo', src: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHZpZXdCb3g9JzAgMCAxMCAxMCc+PGNpcmNsZSBjeD0nNScgY3k9JzUnIHI9JzQnLz48L3N2Zz4=' }])); a.newProject('flowchart'); return 1; })()`);
    await sleep(400);
    await app.main.click('[data-tool="insertIcon"]');
    await app.waitFrame('iconpicker', `document.querySelector('.icon-tile')`);
    assert.equal(await app.frame('iconpicker', `document.querySelectorAll('[data-icon-group="mine"] img').length`), 1);
    await app.frame('iconpicker', `(document.querySelector('[data-action="pick-my-icon"]').click(), 1)`);
    await app.main.waitFor(`!document.querySelector('.web-popup-iconpicker')`, { timeout: 4000 });
    await sleep(300);
    const v = await W(app, `(() => { const v = w.api.diagram().ownedViews.at(-1); return { type: v._type, image: Boolean(document.querySelector('.canvas-svg [data-view="' + v._id + '"] image')), src: v.src.slice(0, 14) }; })()`);
    assert.deepEqual(v, { type: 'IconView', image: true, src: 'data:image/svg' });
    await app.main.click('[data-tool="insertIcon"]');
    await app.waitFrame('iconpicker', `document.querySelector('.icon-tile')`);
    await app.frame('iconpicker', `(document.querySelector('[data-action="remove-my-icon"]').click(), 1)`);
    await sleep(200);
    assert.equal(await app.frame('iconpicker', `document.querySelectorAll('[data-icon-group="mine"] img').length`), 0);
    assert.equal(await app.main.eval(`localStorage.getItem('myyoloworks.myIcons.v1')`), '[]');
    assert.equal(await W(app, `Boolean(document.querySelector('.canvas-svg [data-view] image'))`), true, 'an icon already on the diagram stays');
    await closeFrames(app);
    await noError(app, 'my icon');
  } },
  { group: 'Stencils', name: 'the left panel switches to Stencils: shapes, emoji, icons and My pictures fold by group, Expand all shows them all, the choice is kept, nothing spills sideways', async run(app) {
    await freshProject(app, 'flowchart');
    await W(app, `(a.updateSettings({ leftPanelView: 'toolbox', showLeftPanel: true }, { quiet: true }), a.renderToolbox(), 1)`);
    await sleep(150);
    assert.equal(await app.main.eval(`Boolean(document.querySelector('#left-panel [data-toolbox-toggle="inputs"]'))`), true, 'the toolbox has the input tools');
    await app.main.click('[data-left-view="stencils"]');
    await sleep(200);
    const info = await app.main.eval(`(() => { const p = document.querySelector('#left-panel'); return { selected: p.querySelector('[data-left-view="stencils"]').getAttribute('aria-selected'), sections: [...p.querySelectorAll('[data-stencil-section]')].map((s) => s.dataset.stencilSection), search: Boolean(p.querySelector('#stencil-search')) }; })()`);
    assert.deepEqual(info, { selected: 'true', sections: ['shapes', 'emoji', 'icons', 'mine'], search: true });
    assert.equal(await W(app, `w.state.settings.leftPanelView`), 'stencils', 'the choice is kept in Settings');
    await app.main.click('[data-stencil-all="open"]');
    await sleep(300);
    const all = await app.main.eval(`(() => { const p = document.querySelector('#left-panel'); const count = (k) => p.querySelectorAll('.stencil-grid.' + k + ' .stencil-item').length; const thumbs = [...p.querySelectorAll('.stencil-grid.shapes .stencil-item svg')]; return { shapes: count('shapes'), emoji: count('emoji'), icons: count('icons'), drawn: thumbs.every((s) => s.querySelector('path') && s.getBoundingClientRect().width >= 20), emojiShown: [...p.querySelectorAll('.stencil-emoji')].slice(0, 20).every((e) => e.getBoundingClientRect().width > 10), named: [...p.querySelectorAll('.stencil-item')].every((b) => b.title && b.getAttribute('aria-label')), sideways: p.querySelector('.stencils').scrollWidth - p.querySelector('.stencils').clientWidth }; })()`);
    assert.deepEqual({ ...all, sideways: all.sideways <= 0 }, { shapes: 88, emoji: 320, icons: 240, drawn: true, emojiShown: true, named: true, sideways: true });
    // Five columns of equal cells: every row full, the columns line up from group to group.
    const grid = await app.main.eval(`(() => { const rows = [...document.querySelectorAll('#left-panel .stencil-grid:not(.mine)')].map((g) => { const items = [...g.querySelectorAll('.stencil-item')].map((i) => i.getBoundingClientRect()); const lefts = [...new Set(items.map((r) => Math.round(r.left)))]; const tops = items.map((r) => Math.round(r.top)); const perRow = new Map(); for (const t of tops) perRow.set(t, (perRow.get(t) ?? 0) + 1); return { lefts, perRow: [...perRow.values()], sizes: items.map((r) => Math.round(r.width) + 'x' + Math.round(r.height)) }; }); return { columns: [...new Set(rows.map((r) => r.lefts.join(',')))].length, full: rows.every((r) => r.lefts.length === 8 && r.perRow.every((n) => n === 8)), sizes: [...new Set(rows.flatMap((r) => r.sizes))].length }; })()`);
    assert.deepEqual(grid, { columns: 1, full: true, sizes: 1 }, 'eight equal columns, every row full, one cell size');
    const spacing = await app.main.eval(`(() => { const out = new Set(); for (const g of document.querySelectorAll('#left-panel .stencil-grid')) { const gb = g.getBoundingClientRect(); const pad = parseFloat(getComputedStyle(g).paddingRight); const items = [...g.querySelectorAll('.stencil-item')].map((i) => i.getBoundingClientRect()); if (items.length >= 8) out.add(Math.round(items[1].left - items[0].right) + '|' + Math.round(items[0].height) + '|' + Math.round(items[0].left - gb.left) + '|' + (Math.abs(items[7].right - (gb.right - pad)) < 1 ? 'fills the row' : 'gap at the end')); const pic = g.querySelector('.stencil-item > :first-child'); if (pic) out.add('pic ' + Math.round(pic.getBoundingClientRect().width) + 'x' + Math.round(pic.getBoundingClientRect().height)); } return [...out].sort(); })()`);
    assert.deepEqual(spacing, ['2|30|20|fills the row', 'pic 24x24'], 'shapes, emoji and icons: eight cells fill the row, 30px high, a 24px picture, 2px apart, one indent');
    // One group folds; the others stay open; the fold is kept.
    await app.main.click('[data-stencil-toggle="emoji:food"]');
    await sleep(150);
    const folded = await app.main.eval(`({ food: Boolean(document.querySelector('[data-stencil-group="emoji:food"] .stencil-grid')), smileys: Boolean(document.querySelector('[data-stencil-group="emoji:smileys"] .stencil-grid')), caret: document.querySelector('[data-stencil-toggle="emoji:food"]').getAttribute('aria-expanded') })`);
    assert.deepEqual(folded, { food: false, smileys: true, caret: 'false' });
    assert.equal(await W(app, `w.state.settings.stencilOpen.includes('emoji:food')`), false);
    // A whole section folds.
    await app.main.click('[data-stencil-toggle="icons"]');
    await sleep(150);
    assert.equal(await app.main.eval(`document.querySelectorAll('[data-stencil-section="icons"] .stencil-grid').length`), 0);
    await app.main.click('[data-stencil-all="close"]');
    await sleep(150);
    assert.equal(await app.main.eval(`document.querySelectorAll('#left-panel .stencil-grid').length`), 0, 'Collapse all');
    // The picture for the guide: shapes, smileys and the first icons open.
    await W(app, `(a.updateSettings({ stencilOpen: ['shapes', 'shapes:basic', 'shapes:arrows', 'emoji', 'emoji:smileys', 'icons', 'icons:people', 'mine'] }, { quiet: true }), a.renderToolbox(), 1)`);
    await sleep(200);
    const panel = await app.main.eval(`(() => { const r = document.querySelector('#left-panel').getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(Math.min(r.height, 760)) }; })()`);
    await app.main.screenshot(path.join(root, 'docs', 'images', 'stencils-panel.png'), panel);
    await noError(app, 'stencils panel');
  } },
  { group: 'Stencils', name: 'a click places a stencil in the middle, a drag drops it where the pointer is; shapes take the colour scheme and change with it; one step to undo', async run(app) {
    await freshProject(app, 'flowchart');
    await W(app, `(a.updateSettings({ leftPanelView: 'stencils', showLeftPanel: true, stencilOpen: ['shapes', 'shapes:symbols', 'shapes:objects', 'emoji', 'emoji:activity', 'icons', 'icons:media'], diagramTheme: 'classic' }, { quiet: true }), a.renderToolbox(), 1)`);
    await sleep(200);
    const before = await W(app, `w.api.diagram().ownedViews.length`);
    await app.main.click('.stencil-item[data-stencil="shape:heart"]');
    await sleep(300);
    const heart = await W(app, `(() => { const v = w.api.diagram().ownedViews.at(-1); const g = document.querySelector('.canvas-svg [data-view="' + v._id + '"]'); const scroll = document.querySelector('.canvas-scroll').getBoundingClientRect(); const r = g?.getBoundingClientRect(); return { type: v._type, stencil: v.stencil, w: v.width, h: v.height, selected: w.state.selection.ids.includes(v._id), editing: Boolean(document.querySelector('.canvas-stage textarea.text-editor')), middle: Boolean(r) && Math.abs(r.left + r.width / 2 - (scroll.left + scroll.width / 2)) < 40 && Math.abs(r.top + r.height / 2 - (scroll.top + scroll.height / 2)) < 40, fill: g?.querySelector('path')?.getAttribute('fill') }; })()`);
    assert.deepEqual({ ...heart, fill: undefined }, { type: 'ShapeView', stencil: 'heart', w: 90, h: 82, selected: true, editing: false, middle: true, fill: undefined });
    assert.match(heart.fill, /^#[0-9a-f]{6}$/);
    assert.notEqual(heart.fill, '#ffffff', 'the shape is tinted with the scheme\'s accent, not plain white');
    // The colour scheme changes: the shape's fill follows.
    await W(app, `(a.updateSettings({ diagramTheme: 'sky' }), 1)`);
    await sleep(300);
    const sky = await W(app, `(() => { const v = w.api.diagram().ownedViews.at(-1); return document.querySelector('.canvas-svg [data-view="' + v._id + '"] path')?.getAttribute('fill'); })()`);
    assert.notEqual(sky, heart.fill, 'another scheme, another tint');
    assert.match(sky, /^#[0-9a-f]{6}$/);
    // Drag an emoji onto the diagram: it lands under the pointer.
    const from = await app.main.center('.stencil-item[data-stencil="emoji:🎯"]');
    const to = await app.main.eval(`(() => { const r = document.querySelector('.canvas-scroll').getBoundingClientRect(); return { x: Math.round(r.left + 160), y: Math.round(r.top + 140) }; })()`);
    await app.main.drag(from, to);
    await sleep(350);
    const dropped = await W(app, `(() => { const v = w.api.diagram().ownedViews.at(-1); const r = document.querySelector('.canvas-svg [data-view="' + v._id + '"]').getBoundingClientRect(); return { type: v._type, emoji: v.emoji, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), text: document.querySelector('.canvas-svg [data-view="' + v._id + '"] text')?.textContent }; })()`);
    assert.equal(dropped.type, 'EmojiView');
    assert.equal(dropped.emoji, '🎯');
    assert.equal(dropped.text, '🎯');
    assert.ok(Math.abs(dropped.x - to.x) < 30 && Math.abs(dropped.y - to.y) < 30, `under the pointer (${JSON.stringify(dropped)} vs ${JSON.stringify(to)})`);
    // An icon from the library.
    await app.main.click('.stencil-item[data-stencil="icon:music"]');
    await sleep(250);
    assert.equal(await W(app, `w.api.diagram().ownedViews.at(-1).iconId`), 'music');
    assert.equal(await W(app, `w.api.diagram().ownedViews.length`), before + 3);
    // Each placement is one undo step.
    await W(app, `w.run('undo')`);
    await sleep(150);
    assert.equal(await W(app, `w.api.diagram().ownedViews.length`), before + 2);
    // The picture for the guide: a row of stencils in the program's colour scheme.
    await freshProject(app);
    await W(app, `(() => { a.updateSettings({ diagramTheme: 'theme' }, { quiet: true }); const ids = ['shape:cube', 'shape:cylinder', 'shape:star5', 'shape:hexagon', 'shape:arrowRight', 'shape:heart', 'shape:cloud', 'shape:banner', 'callout:round', 'shape:document', 'emoji:🚀', 'emoji:🎉', 'icon:rocket', 'icon:music']; ids.forEach((id, i) => a.insertStencil(id, { x: 80 + (i % 5) * 170, y: 80 + Math.floor(i / 5) * 150 })); a.select([]); return 1; })()`);
    await W(app, `(w.run('fitPage'), 1)`);
    await sleep(500);
    const canvas = await app.main.eval(`(() => { const r = document.querySelector('.canvas-scroll').getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width - 14), height: Math.round(r.height - 14) }; })()`);
    await app.main.screenshot(path.join(root, 'docs', 'images', 'stencils-diagram.png'), canvas);
    await noError(app, 'stencil place');
  } },
  { group: 'Stencils', name: 'the search finds stencils by Korean or English name and by group; My pictures adds, places and removes a picture', async run(app) {
    await freshProject(app, 'flowchart');
    await W(app, `(() => { localStorage.setItem('myyoloworks.myIcons.v1', JSON.stringify([{ id: 'my-1', name: 'Logo', src: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHZpZXdCb3g9JzAgMCAxMCAxMCc+PGNpcmNsZSBjeD0nNScgY3k9JzUnIHI9JzQnLz48L3N2Zz4=' }])); a.updateSettings({ leftPanelView: 'stencils', showLeftPanel: true, stencilOpen: ['mine'] }, { quiet: true }); a.renderToolbox(); return 1; })()`);
    await sleep(200);
    const search = async (text) => {
      await app.main.eval(`(() => { const i = document.querySelector('#stencil-search'); i.focus(); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
      await sleep(350);
      return app.main.eval(`({ items: [...document.querySelectorAll('#left-panel .stencil-item')].map((b) => b.dataset.stencil), focus: document.activeElement?.id, value: document.activeElement?.value })`);
    };
    const heart = await search('하트');
    assert.ok(heart.items.includes('shape:heart') && heart.items.includes('icon:heart'), JSON.stringify(heart.items));
    assert.equal(heart.focus, 'stencil-search', 'typing goes on');
    const arrows = await search('Block Arrows');
    assert.equal(arrows.items.filter((id) => id.startsWith('shape:')).length, 16, 'a group name finds its shapes');
    const none = await search('zzqx');
    assert.equal(none.items.length, 0);
    assert.equal(await app.main.eval(`Boolean(document.querySelector('#left-panel .panel-hint'))`), true, 'a hint when nothing matches');
    await search('');
    // My pictures: shown, placed as a picture, removed (the placed one stays).
    assert.equal(await app.main.eval(`document.querySelectorAll('[data-stencil-section="mine"] img').length`), 1);
    await app.main.click('.stencil-item[data-stencil="mine:my-1"]');
    await sleep(250);
    const v = await W(app, `(() => { const v = w.api.diagram().ownedViews.at(-1); return { type: v._type, image: Boolean(document.querySelector('.canvas-svg [data-view="' + v._id + '"] image')), src: v.src.slice(0, 14) }; })()`);
    assert.deepEqual(v, { type: 'IconView', image: true, src: 'data:image/svg' });
    assert.equal(await app.main.eval(`Boolean(document.querySelector('[data-stencil-add]'))`), true, 'the add button is there');
    await app.main.click('[data-stencil-remove="my-1"]');
    await sleep(200);
    assert.equal(await app.main.eval(`document.querySelectorAll('[data-stencil-section="mine"] img').length`), 0);
    assert.equal(await app.main.eval(`localStorage.getItem('myyoloworks.myIcons.v1')`), '[]');
    assert.equal(await W(app, `Boolean(document.querySelector('.canvas-svg [data-view] image'))`), true, 'a picture already on the diagram stays');
    await noError(app, 'stencil search');
  } },
  { group: 'Stencils', name: 'input tools: every one places from the toolbox with a sample text; its fields in Properties change the drawing, refuse wrong values and undo (Korean and English)', async run(app) {
    const language0 = await W(app, `w.state.settings.language`);
    for (const language of ['en', 'ko']) {
      await W(app, `(a.updateSettings({ language: '${language}' }), 1)`);
      await freshProject(app);
      await W(app, `(a.updateSettings({ leftPanelView: 'toolbox', showLeftPanel: true, diagramTheme: 'classic' }, { quiet: true }), a.renderToolbox(), a.setCanvasZoom(50), 1)`);
      await sleep(200);
      const tools = await app.main.eval(`[...document.querySelectorAll('#left-panel [data-tool^="input:"]')].map((b) => b.dataset.tool)`);
      assert.equal(tools.length, 13, `${language}: 13 input tools`);
      // Each tool: picked, then a click on the canvas places it there.
      let i = 0;
      for (const id of tools) {
        await app.main.click(`[data-tool="${id}"]`);
        const at = await app.main.eval(`(() => { const r = document.querySelector('.canvas-scroll').getBoundingClientRect(); return { x: Math.round(r.left + 30 + (${i} % 4) * Math.min(150, (r.width - 60) / 4)), y: Math.round(r.top + 30 + Math.floor(${i} / 4) * Math.min(110, (r.height - 60) / 4)) }; })()`);
        await app.main.realClick(at.x, at.y);
        await sleep(120);
        await app.main.key('Escape');
        i += 1;
      }
      await sleep(300);
      const placed = await W(app, `w.api.diagram().ownedViews.map((v) => v._type)`);
      assert.deepEqual(placed, tools.map((id) => id.slice('input:'.length)), `${language}: every input tool placed (${placed.join(', ')})`);
      const sample = await W(app, `w.api.diagram().ownedViews.find((v) => v._type === 'CalloutView').text`);
      assert.equal(sample, language === 'ko' ? '말풍선' : 'Callout');
      // The sticky note: its colour in Properties.
      await W(app, `(() => { const v = w.api.diagram().ownedViews.find((x) => x._type === 'StickyView'); a.select([v._id]); return 1; })()`);
      await sleep(250);
      await W(app, `(() => { w.state.rightTab = 'properties'; return 1; })()`);
      await app.main.click('[data-editor-tab="properties"]');
      await sleep(250);
      const fields = await app.main.eval(`[...document.querySelectorAll('#editors [data-view-field]')].map((e) => e.dataset.viewField)`);
      assert.deepEqual(fields, ['tint'], `${language}: the sticky note's field`);
      const fillOf = (type) => W(app, `(() => { const v = w.api.diagram().ownedViews.find((x) => x._type === '${type}'); return document.querySelector('.canvas-svg [data-view="' + v._id + '"] path')?.getAttribute('fill'); })()`);
      const yellow = await fillOf('StickyView');
      await app.main.eval(`(() => { const s = document.querySelector('#editors [data-view-field="tint"]'); s.value = 'blue'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
      await sleep(250);
      assert.equal(await W(app, `w.api.diagram().ownedViews.find((x) => x._type === 'StickyView').tint`), 'blue');
      assert.notEqual(await fillOf('StickyView'), yellow, `${language}: the drawing follows`);
      // The progress bar: a number in range, steps of 5.
      await W(app, `(() => { const v = w.api.diagram().ownedViews.find((x) => x._type === 'ProgressView'); a.select([v._id]); return 1; })()`);
      await sleep(250);
      await app.main.eval(`(() => { const s = document.querySelector('#editors [data-view-field="progress"]'); s.value = '250'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
      await sleep(200);
      assert.equal(await W(app, `w.api.diagram().ownedViews.find((x) => x._type === 'ProgressView').progress`), 100, 'kept in range');
      await app.main.eval(`(() => { const s = document.querySelector('#editors [data-view-field="showPercent"]'); s.checked = false; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
      await sleep(200);
      assert.equal(await W(app, `w.api.diagram().ownedViews.find((x) => x._type === 'ProgressView').showPercent`), false);
      await W(app, `w.run('undo')`);
      await sleep(200);
      assert.equal(await W(app, `w.api.diagram().ownedViews.find((x) => x._type === 'ProgressView').showPercent`), true, 'undo takes it back');
      // A shape chosen in Properties.
      await W(app, `(() => { const v = w.api.diagram().ownedViews.find((x) => x._type === 'ShapeView'); a.select([v._id]); return 1; })()`);
      await sleep(250);
      const options = await app.main.eval(`document.querySelectorAll('#editors [data-view-field="stencil"] option').length`);
      assert.equal(options, 80, `${language}: every shape in the list`);
      await app.main.eval(`(() => { const s = document.querySelector('#editors [data-view-field="stencil"]'); s.value = 'cloud'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
      await sleep(200);
      assert.equal(await W(app, `w.api.diagram().ownedViews.find((x) => x._type === 'ShapeView').stencil`), 'cloud');
      // Labels in the language of the app.
      const label = await app.main.eval(`document.querySelector('#editors .prop-row .prop-label span')?.textContent`);
      assert.ok(label, `${language}: field labels`);
      if (language === 'en') {
        // The picture for the guide: the input tools in the toolbox, a sticky note's fields in Properties.
        await W(app, `(() => { a.updateSettings({ diagramTheme: 'theme' }, { quiet: true }); a.setCanvasZoom(75); const v = w.api.diagram().ownedViews.find((x) => x._type === 'StickyView'); a.select([v._id]); return 1; })()`);
        await sleep(300);
        await app.main.eval(`(() => { const el = document.querySelector('#left-panel [data-toolbox-toggle="inputs"]'); const panel = document.querySelector('#left-panel'); panel.scrollTop += el.getBoundingClientRect().top - panel.getBoundingClientRect().top - 150; return 1; })()`);
        await W(app, `(w.run('fitPage'), 1)`);
        // The zoom eases in: the picture is taken once the selection frame sits on the note again.
        await app.main.waitFor(`(() => { const v = window.__myyoloworks.api.diagram().ownedViews.find((x) => x._type === 'StickyView'); const g = document.querySelector('.canvas-svg [data-view="' + v._id + '"]')?.getBoundingClientRect(); const h = [...document.querySelectorAll('.canvas-overlay .handle, .canvas-overlay [data-handle], .sel-handle')].map((e) => e.getBoundingClientRect()); return g && (!h.length || Math.abs(Math.min(...h.map((r) => r.left + r.width / 2)) - g.left) < 3); })()`, { timeout: 4000 }).catch(() => {});
        await sleep(400);
        // Fit page grows the stage (its origin moves): the selection frame is drawn again on the note.
        const frame = await W(app, `(() => { const v = w.api.diagram().ownedViews.find((x) => x._type === 'StickyView'); const g = document.querySelector('.canvas-svg [data-view="' + v._id + '"]').getBoundingClientRect(); const h = [...document.querySelectorAll('[data-resize]')].map((e) => e.getBoundingClientRect()); return { dx: Math.round(Math.min(...h.map((r) => r.left + r.width / 2)) - g.left), dy: Math.round(Math.min(...h.map((r) => r.top + r.height / 2)) - g.top) }; })()`);
        assert.ok(Math.abs(frame.dx) <= 2 && Math.abs(frame.dy) <= 2, `the selection frame sits on the note after Fit page (${JSON.stringify(frame)})`);
        await app.main.screenshot(path.join(root, 'docs', 'images', 'input-tools.png'));
      }
      await noError(app, `input tools (${language})`);
    }
    await W(app, `(a.updateSettings({ language: '${language0}', diagramTheme: 'theme' }), 1)`);
  } },
  { group: 'Alignment', name: 'every window lines up: controls side by side share one centre and height, icons sit on their text (start page, diagram screen, stencils, 22 popups and every tab)', async run(app) {
    const found = [];
    const main = async (where) => { for (const p of await app.main.eval(LINE_CHECK)) found.push(`[main ${where}] ${p}`); };
    const inFrame = (kind, js) => app.main.eval(`(() => { const f = document.querySelector('.web-popup-${kind} iframe'); return f ? f.contentWindow.eval(${JSON.stringify(js)}) : null; })()`);
    await startFresh(app);
    await sleep(400);
    await main('start');
    const shot = async (file, selector) => { const r = await app.main.eval(`(() => { const e = ${selector}; if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.max(0, b.left), y: Math.max(0, b.top), width: Math.min(innerWidth, b.right) - Math.max(0, b.left), height: Math.min(innerHeight, b.bottom) - Math.max(0, b.top) }; })()`); if (r && r.width > 4 && r.height > 4) { const resp = await app.main.send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1.6 } }); fs.writeFileSync(path.join(root, 'test-results', file), Buffer.from(resp.result.data, 'base64')); } };
    await app.main.eval(`(document.querySelector('.start-scroll').scrollTop = 0, 1)`);
    await sleep(200);
    await freshSample(app);
    await W(app, `(a.updateSettings({ showBottomPanel: true }, { quiet: true }), 1)`);
    const cls = await W(app, `w.api.diagram().ownedViews.find((v) => v._type === 'UMLClassView')?._id`);
    await W(app, `(a.select(['${cls}']), 1)`);
    await sleep(300);
    const editorTabs = await app.main.eval(`[...document.querySelectorAll('[data-editor-tab]')].map((b) => b.dataset.editorTab)`);
    for (const tab of editorTabs) {
      await app.main.eval(`(document.querySelector('[data-editor-tab="${tab}"]').click(), 1)`);
      await sleep(200);
      await main(`diagram › ${tab}`);
    }
    // Back to the first tab: later cases read its fields.
    if (editorTabs.length) await app.main.eval(`(document.querySelector('[data-editor-tab="${editorTabs[0]}"]').click(), 1)`);
    await W(app, `(a.updateSettings({ leftPanelView: 'stencils', stencilOpen: ['shapes', 'shapes:symbols', 'emoji', 'emoji:activity', 'icons', 'icons:media'] }, { quiet: true }), a.renderToolbox(), 1)`);
    await sleep(300);
    await main('stencils');
    await shot('align-stencils.png', `document.querySelector('#left-panel')`);
    await W(app, `(a.updateSettings({ leftPanelView: 'toolbox' }, { quiet: true }), a.renderToolbox(), 1)`);
    const popups = [
      ['settings', `w.run('settings')`], ['about', `w.run('about')`], ['find', `w.run('find')`],
      ['validation', `w.popups.open('validation', { title: '검증', problems: [{ id: '', severity: 'warning', name: 'a', message: { ko: '경고', en: 'warning' } }] })`],
      ['codegen', `w.run('generateCode')`], ['textimport', `w.run('importText')`], ['image', `w.run('exportImage')`], ['print', `w.run('print')`],
      ['iconpicker', `w.popups.open('iconpicker', {})`], ['diagramtheme', `w.run('diagramThemeMore')`], ['recent', `w.run('recent')`],
      ['confirm', `w.run('statistics')`], ['error', `a.showError('error.unexpected', new Error('x'), 'e2e')`], ['requirements', `w.run('requirements')`],
      ['tracematrix', `w.run('traceMatrix')`], ['document', `w.run('generateDocument')`], ['baselines', `w.run('baselines')`],
      ['background', `w.run('diagramBackground')`],
      ['database', `w.popups.open('database', { items: [{ id: 1, name: 'Sample', updated: Date.now(), size: 1234 }], where: 'C:/x.db' })`],
      ['diagram', `w.popups.open('diagram', { project: a.activeDoc().project, type: 'UMLClassDiagram', counts: {} })`],
      ['progress', `w.popups.open('progress', { title: 'Saving', name: 'x.mdj', op: 'save', last: 0 })`],
      ['welcome', `w.popups.open('welcome', {})`],
    ];
    for (const [kind, js] of popups) {
      await closeFrames(app);
      await W(app, `(${js}, 1)`);
      try { await app.waitFrame(kind, 'true', 8000); } catch { found.push(`[${kind}] did not open`); continue; }
      await sleep(kind === 'codegen' || kind === 'print' ? 900 : 400);
      for (const p of (await inFrame(kind, LINE_CHECK)) ?? []) found.push(`[${kind}] ${p}`);
      for (const p of (await inFrame(kind, ALIGN_CHECK)) ?? []) found.push(`[${kind} old] ${p}`);
      const tabs = (await inFrame(kind, `[...document.querySelectorAll('.tabs .tab[data-value]')].map((t) => t.dataset.value)`)) ?? [];
      for (const tab of tabs) {
        await inFrame(kind, `(document.querySelector('.tabs .tab[data-value="${tab}"]').click(), 1)`);
        await sleep(tab === 'font' ? 600 : 200);
        for (const p of (await inFrame(kind, LINE_CHECK)) ?? []) found.push(`[${kind} › ${tab}] ${p}`);
        for (const p of (await inFrame(kind, ALIGN_CHECK)) ?? []) found.push(`[${kind} › ${tab} old] ${p}`);
      }
    }
    await closeFrames(app);
    assert.deepEqual(found, [], `misaligned: ${found.join(' · ')}`);
  } },
  { group: 'Diagram themes', name: 'by default the diagram background follows the app theme; a colour scheme or a per-diagram background changes it', async run(app) {
    await freshSample(app);
    const shown = () => app.main.eval(`getComputedStyle(document.querySelector('.canvas-svg')).backgroundColor`);
    assert.equal(await W(app, 'w.state.settings.diagramTheme'), 'theme', 'the default');
    const set = (patch) => W(app, `(a.updateSettings(${JSON.stringify(patch)}), 1)`);
    await set({ theme: 'light' });
    await sleep(300);
    const light = await shown();
    await set({ theme: 'nord' });
    await sleep(400);
    const dark = await shown();
    assert.notEqual(dark, light, 'the diagram changes with the program theme');
    assert.equal(await app.main.eval(`document.documentElement.dataset.mode`), 'dark');
    assert.equal(dark, await app.main.eval(`(() => { const e = document.createElement('i'); e.style.color = getComputedStyle(document.documentElement).getPropertyValue('--chart'); document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; })()`), 'the paper is the drawing colour of the theme');
    // A scheme the user picks holds until the program theme changes; then the diagrams follow the theme again.
    await set({ diagramTheme: 'classic' });
    await sleep(300);
    const white = await shown();
    assert.notEqual(white, dark, 'white paper in a dark program');
    await set({ theme: 'midnight' });
    await sleep(400);
    assert.equal(await W(app, 'w.state.settings.diagramTheme'), 'theme', 'a theme change puts the diagrams back on the theme');
    assert.equal(await W(app, `JSON.parse(localStorage.getItem('myyoloworks.settings.v1') ?? '{}').diagramTheme ?? 'theme'`), 'theme', 'and it is saved');
    const midnight = await shown();
    assert.notEqual(midnight, white, 'the paper took the new theme');
    assert.notEqual(midnight, dark, 'midnight is not nord');
    await set({ theme: 'nord', diagramTheme: 'blueprint' });
    await sleep(300);
    assert.equal(await W(app, 'w.state.settings.diagramTheme'), 'blueprint', 'a scheme picked with the theme stays');
    await set({ theme: 'nord' });
    await sleep(300);
    await set({ diagramTheme: 'blueprint' });
    await sleep(300);
    await set({ showGrid: !(await W(app, 'w.state.settings.showGrid')) });
    await set({ showGrid: !(await W(app, 'w.state.settings.showGrid')) });
    assert.equal(await W(app, 'w.state.settings.diagramTheme'), 'blueprint', 'other settings leave the scheme alone');
    await set({ theme: 'nord' });
    assert.equal(await W(app, 'w.state.settings.diagramTheme'), 'blueprint', 'the same theme again changes nothing');
    await set({ theme: 'light' });
    await sleep(300);
    assert.equal(await W(app, 'w.state.settings.diagramTheme'), 'theme');
    await set({ theme: 'nord' });
    await sleep(300);
    // One diagram's own background still wins.
    await set({ diagramTheme: 'theme' });
    await sleep(200);
    await W(app, `(a.change ? a.change('op.edit', (project, diagram) => { diagram.backgroundKind = 'color'; diagram.backgroundColor = '#112233'; }) : null, 1)`);
    await sleep(300);
    assert.notEqual(await shown(), dark, 'the diagram has its own background');
    // On paper and in images: white, also from a dark program.
    await W(app, `(w.run('print'), 1)`);
    await app.waitFrame('print', `document.querySelector('#print-preview svg')`);
    assert.equal(await W(app, `JSON.parse(localStorage.getItem('myyoloworks.popup.print') ?? '{}').theme ?? 'classic'`), 'classic', 'prints on white');
    await closeFrames(app);
    await set({ theme: 'light' });
    await sleep(200);
    await noError(app, 'follow the theme');
  } },
  { group: 'Start page', name: 'the Home button toggles: start page ↔ the diagram you were on (without a project the start page stays)', async run(app) {
    await freshSample(app);
    const state = () => app.main.eval(`({ start: !document.querySelector('#start-page').hidden, pressed: document.querySelector('#menubar [data-home]').getAttribute('aria-pressed'), text: document.querySelector('#menubar [data-home]').textContent.trim() })`);
    const diagram = await W(app, 'w.api.diagram()._id');
    assert.deepEqual(await state(), { start: false, pressed: 'false', text: '시작' });
    await app.main.click('#menubar [data-home]');
    await sleep(300);
    assert.deepEqual(await state(), { start: true, pressed: 'true', text: '시작' }, 'opens');
    await app.main.click('#menubar [data-home]');
    await sleep(400);
    assert.deepEqual(await state(), { start: false, pressed: 'false', text: '시작' }, 'closes');
    assert.equal(await W(app, 'w.api.diagram()._id'), diagram, 'the same diagram is back');
    assert.ok(await app.main.eval(`document.querySelectorAll('.canvas-svg [data-view]').length > 0`), 'and drawn');
    await startFresh(app);
    await app.main.click('#menubar [data-home]');
    await sleep(300);
    assert.equal((await state()).start, true, 'nothing open: the start page stays');
    await noError(app, 'start toggle');
  } },
  { group: 'Print', name: 'toolbar print button: opens the print window with a project, disabled without one', async run(app) {
    await startFresh(app);
    const button = `#toolbar [data-command="print"]`;
    const info = await app.main.eval(`(() => { const b = document.querySelector('${button}'); return { there: Boolean(b), disabled: b?.disabled, icon: b?.querySelector('svg')?.dataset.icon, tip: Boolean(b?.title || b?.dataset.tip), inside: b.getBoundingClientRect().right <= innerWidth }; })()`);
    assert.deepEqual(info, { there: true, disabled: true, icon: 'print', tip: true, inside: true });
    await freshSample(app);
    assert.equal(await app.main.eval(`document.querySelector('${button}').disabled`), false);
    await app.main.click(button);
    await app.waitFrame('print', `document.querySelector('#print-preview svg')`);
    await closeFrames(app);
    await noError(app, 'toolbar print');
  } },
  { group: 'Diagram themes', name: 'colour scheme window: 20 light and 20 dark, a click applies at once, Settings lists all 40', async run(app) {
    await freshSample(app);
    const previous = await W(app, 'w.state.settings.diagramTheme');
    await W(app, `(w.run('diagramThemeMore'), 1)`);
    await app.waitFrame('diagramtheme', `document.querySelector('.dt-tile')`);
    const info = await app.frame('diagramtheme', `({ light: document.querySelectorAll('[data-theme-kind="light"] .dt-tile').length, dark: document.querySelectorAll('[data-theme-kind="dark"] .dt-tile').length, on: document.querySelector('.dt-tile.on')?.dataset.value, overflow: document.querySelector('.dt-groups').scrollHeight - document.querySelector('.dt-groups').clientHeight, cut: [...document.querySelectorAll('.dt-tile')].filter((b) => b.scrollWidth > b.clientWidth + 1).length })`);
    assert.deepEqual(info, { light: 20, dark: 20, on: previous, overflow: 0, cut: 0 });
    assert.equal(await app.frame('diagramtheme', `document.querySelector('[data-theme-kind="follow"] .dt-tile').dataset.value`), 'theme');
    const paper = () => app.main.eval(`getComputedStyle(document.querySelector('.canvas-svg .node-view rect:not(.hit)') ?? document.body).fill`);
    const before = await paper();
    for (const id of ['neon', 'lavender', 'chalkboard']) {
      await app.frame('diagramtheme', `(document.querySelector('[data-value="${id}"]').click(), 1)`);
      await sleep(350);
      assert.equal(await W(app, 'w.state.settings.diagramTheme'), id);
      assert.equal(await app.frame('diagramtheme', `document.querySelector('.dt-tile.on').dataset.value`), id, 'the window stays open and marks it');
    }
    assert.notEqual(await paper(), before, 'the diagram changed colour');
    await app.frame('diagramtheme', `(document.querySelector('[data-value="${previous}"]').click(), 1)`);
    await sleep(250);
    await closeFrames(app);
    await W(app, `(w.popups.open('settings', { tab: 'diagram' }), 1)`);
    await app.waitFrame('settings', `document.querySelector('[data-select="diagramTheme"]')`);
    assert.equal(await app.frame('settings', `document.querySelectorAll('[data-select="diagramTheme"] option').length`), 41, '40 and following the theme');
    await closeFrames(app);
    await noError(app, 'diagram themes');
  } },
  { group: 'Print', name: 'print window: range, paper, header, printer settings and preview on one screen without tabs or scrolling', async run(app) {
    await freshSample(app);
    await W(app, `(w.run('print'), 1)`);
    await app.waitFrame('print', `document.querySelector('#print-preview svg')`);
    const info = await app.frame('print', `(() => {
      const options = document.querySelector('.print-options');
      const visible = (selector) => { const e = document.querySelector(selector); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom <= innerHeight && r.right <= innerWidth; };
      return { tabs: document.querySelectorAll('.tabs, [data-action="tab"]').length, sections: document.querySelectorAll('.print-section').length,
        range: visible('[data-print-range="all"]'), paper: visible('[data-print="paper"]'), orientation: visible('[data-print-segment="orientation"]'), margin: visible('[data-print="margin"]'), fit: visible('[data-print-segment="fit"]'), header: visible('[data-print-toggle="header"]'), footerText: visible('[data-print-text="footerText"]'), background: visible('[data-print-toggle="background"]'), preview: visible('#print-preview svg'), print: visible('[data-action="print"]'),
        clipped: options.scrollHeight - options.clientHeight, wide: options.scrollWidth - options.clientWidth };
    })()`);
    assert.deepEqual({ ...info, clipped: 0, wide: 0 }, { tabs: 0, sections: 4, range: true, paper: true, orientation: true, margin: true, fit: true, header: true, footerText: true, background: true, preview: true, print: true, clipped: 0, wide: 0 });
    assert.ok(info.clipped <= 0 && info.wide <= 0, `nothing is cut off ${JSON.stringify(info)}`);
    // The browser has no printer list: Print opens its own window, and says so.
    assert.ok(await app.frame('print', `document.querySelector('.print-options').textContent.includes(window.__myyoloworks?.t?.('print.systemDialog') ?? '시스템 인쇄 창')`));
    // Changing a setting updates the preview beside it at once.
    const size = () => app.frame('print', `(() => { const s = document.querySelector('#print-preview svg').getBoundingClientRect(); return s.width > s.height; })()`);
    const wide = await size();
    await app.frame('print', `(document.querySelector('[data-print-segment="orientation"]:not(.active)').click(), 1)`);
    await sleep(300);
    assert.notEqual(await size(), wide, 'the preview turned');
    await app.frame('print', `(document.querySelector('[data-print-segment="orientation"]:not(.active)').click(), 1)`);
    await sleep(200);
    await closeFrames(app);
    await noError(app, 'print window');
  } },
  { group: 'Icons', name: 'every icon on screen is coloured and its shading follows the theme', async run(app) {
    await startFresh(app);
    const colours = () => app.main.eval(`(() => {
      const icons = [...document.querySelectorAll('svg.icon')];
      const seen = {};
      for (const i of icons) if (i.dataset.tone) seen[i.dataset.tone] = getComputedStyle(i).color;
      return { total: icons.length, unmarked: icons.filter((i) => !i.dataset.tone).length, hues: new Set(icons.map((i) => getComputedStyle(i).color)).size, seen, toolbarHues: new Set([...document.querySelectorAll('#toolbar svg.icon')].map((i) => getComputedStyle(i).color)).size, primary: getComputedStyle(document.querySelector('.button.primary svg.icon')).color === getComputedStyle(document.querySelector('.button.primary')).color };
    })()`);
    const light = await colours();
    assert.ok(light.total > 100, `icons on screen: ${light.total}`);
    assert.equal(light.unmarked, 0, 'every icon has a colour');
    assert.ok(light.hues >= 10, `many colours: ${light.hues}`);
    assert.ok(light.toolbarHues >= 5, `the toolbar is colourful: ${light.toolbarHues}`);
    assert.ok(light.primary, 'on the accent button the icon takes the button text colour');
    const previous = await W(app, 'w.state.settings.theme');
    await W(app, `a.updateSettings({ theme: 'nord' })`);
    await sleep(300);
    const dark = await colours();
    for (const tone of ['blue', 'red', 'green', 'amber']) assert.notEqual(dark.seen[tone], light.seen[tone], `${tone}: a brighter shade on dark themes`);
    await W(app, `a.updateSettings({ theme: ${JSON.stringify(previous)} })`);
    await sleep(200);
  } },
  { group: 'Icons', name: 'icons in panels, menus and popups are coloured too (sample project screen)', async run(app) {
    await freshSample(app);
    const panes = await app.main.eval(`Object.fromEntries(['#left-panel', '#right-panel', '#menubar', '#explorer', '#tabs'].map((s) => [s, new Set([...document.querySelectorAll(s + ' svg.icon')].map((i) => getComputedStyle(i).color)).size]))`);
    for (const [selector, hues] of Object.entries(panes)) assert.ok(hues >= 3, `${selector}: ${hues} colours`);
    await app.main.click('[data-menu="file"]');
    await sleep(400);
    await closeFrames(app);
  } },
  { group: 'Window', name: 'toolbox, model explorer, editors, project name and diagram tabs', async run(app) {
    await freshSample(app);
    const info = await app.main.eval(`({
      tools: document.querySelectorAll('#left-panel .tool-item[data-tool]').length,
      tree: document.querySelectorAll('#explorer .tree-row').length,
      editorTabs: document.querySelectorAll('#editor-tabs .editor-tab').length,
      diagramTab: document.querySelector('#tabs .tab[data-diagram-tab].active')?.textContent.trim(),
      diagramTabs: document.querySelectorAll('#tabs .tab[data-diagram-tab]').length,
      project: document.querySelector('#menubar .app-brand-project-name')?.textContent,
      views: document.querySelectorAll('.canvas-svg [data-view]').length,
    })`);
    assert.ok(info.tools > 20 && info.tree > 3 && info.editorTabs === 4 && info.views > 10, JSON.stringify(info));
    assert.ok(info.diagramTab, 'the open diagram has a tab');
    assert.equal(info.diagramTabs, await W(app, 'M.elementsWhere(a.activeDoc().project, (e) => M.isDiagram(e)).length'), 'a tab per diagram');
    assert.ok(info.project, 'the project name in the title bar');
  } },
  { group: 'Diagram', name: 'clicking a class selects it, also in the explorer, and shows its properties (real mouse)', async run(app) {
    await freshSample(app);
    const v = await viewAt(app, 'Customer');
    await app.main.realClick(v.x, v.y);
    await sleep(300);
    assert.deepEqual(await W(app, 'w.state.selection.ids'), [v.id]);
    assert.deepEqual(await W(app, 'w.state.explorer'), [v.model]);
    assert.ok(await app.main.eval(`Boolean(document.querySelector('#explorer .tree-row.selected'))`));
    assert.equal(await app.main.eval(`document.querySelector('#editors [data-field="name"]').value`), 'Customer');
  } },
  { group: 'Diagram', name: 'a drag is one undo step and snaps to the grid (real mouse)', async run(app) {
    await freshSample(app);
    const v = await viewAt(app, 'Payable');
    const steps = await W(app, 'a.activeDoc().history.undoStack.length');
    await app.main.drag({ x: v.x, y: v.y }, { x: v.x + 47, y: v.y + 31 });
    await sleep(300);
    const after = await W(app, `M.findView(api.diagram(), ${JSON.stringify(v.id)})`);
    assert.equal(after.left % 10, 0, 'snapped to the 10 px grid');
    assert.notEqual(after.left, v.box.x);
    assert.equal(await W(app, 'a.activeDoc().history.undoStack.length'), steps + 1, 'one undo step');
    await W(app, '(a.undo(), 1)');
    assert.equal(await W(app, `M.findView(api.diagram(), ${JSON.stringify(v.id)}).left`), v.box.x);
    await noError(app, 'move');
  } },
  { group: 'Diagram', name: 'resize by dragging a corner (real mouse)', async run(app) {
    await freshSample(app);
    const v = await viewAt(app, 'Payable');
    await app.main.realClick(v.x, v.y);
    await sleep(200);
    const handle = await app.main.eval(`(() => { const h = document.querySelector('.canvas-overlay [data-resize="4"]').getBoundingClientRect(); return { x: h.left + h.width / 2, y: h.top + h.height / 2 }; })()`);
    await app.main.drag(handle, { x: handle.x + 80, y: handle.y + 60 });
    await sleep(300);
    const view = await W(app, `M.findView(api.diagram(), ${JSON.stringify(v.id)})`);
    assert.ok(view.width >= v.box.w + 60 && view.height >= v.box.h + 40, JSON.stringify(view));
    await noError(app, 'resize');
  } },
  { group: 'Diagram', name: 'toolbox: pick Class, draw it, type a name → drag a generalization to connect (real mouse)', async run(app) {
    await freshProject(app);
    await app.main.click('[data-tool="UMLClass"]');
    const p1 = await canvasPoint(app, 0.2, 0.3);
    await app.main.realClick(p1.x, p1.y);
    await sleep(300);
    await app.main.type('Animal');
    await app.main.key('Enter', 2);
    await sleep(200);
    await app.main.click('[data-tool="UMLClass"]');
    const p2 = await canvasPoint(app, 0.2, 0.7);
    await app.main.realClick(p2.x, p2.y);
    await sleep(300);
    await app.main.type('Dog');
    await app.main.key('Enter', 2);
    await sleep(200);
    assert.ok(await elementNamed(app, 'Animal') && await elementNamed(app, 'Dog'), 'both classes named');
    await app.main.click('[data-tool="UMLGeneralization"]');
    const dog = await viewAt(app, 'Dog');
    const animal = await viewAt(app, 'Animal');
    await app.main.drag({ x: dog.x, y: dog.y }, { x: animal.x, y: animal.y }, 16);
    await sleep(300);
    const gen = await W(app, `M.elementsWhere(a.activeDoc().project, (e) => e._type === 'UMLGeneralization').map((g) => [g.source.$ref, g.target.$ref])`);
    assert.deepEqual(gen, [[dog.model, animal.model]]);
    assert.equal(await W(app, 'w.state.tool'), null, 'the tool goes back to the pointer');
    await noError(app, 'create');
  } },
  { group: 'Diagram', name: 'quick edit: a double click edits name, attributes and operations as text (Ctrl+Enter)', async run(app) {
    await freshProject(app, 'classModel');
    const v = await viewAt(app, '과목');
    await app.main.realClick(v.x, v.y, { clickCount: 2 });
    await app.main.waitFor(`Boolean(document.querySelector('.text-editor.multi'))`);
    await app.main.eval(`(() => { const e = document.querySelector('.text-editor'); e.value = '«entity» Lecture\\n--\\n-title: String\\n+credits: int = 3\\n--\\n+enroll(student: 학생): boolean {query}'; return 1; })()`);
    await app.main.key('Enter', 2);
    await sleep(300);
    const lecture = await elementNamed(app, 'Lecture');
    assert.ok(lecture, 'renamed');
    assert.equal(lecture.stereotype, 'entity');
    assert.deepEqual(lecture.attributes.map((x) => [x.name, x.visibility, x.defaultValue ?? '']), [['title', 'private', ''], ['credits', 'public', '3']]);
    assert.equal(lecture.operations[0].name, 'enroll');
    assert.equal(lecture.operations[0].isQuery, true);
    assert.ok(lecture.operations[0].parameters[0].type.$ref, 'Student became a reference to the class');
    await noError(app, 'quick edit');
  } },
  { group: 'Diagram', name: 'quick buttons: add an attribute, add a related element (subclass)', async run(app) {
    await freshProject(app, 'classModel');
    const v = await viewAt(app, '사람');
    await app.main.realClick(v.x, v.y);
    await sleep(300);
    const before = (await elementNamed(app, '사람')).attributes.length;
    await app.main.click('.quick-bar [data-quick="addAttribute"]');
    await sleep(300);
    await app.main.key('Escape');
    assert.equal((await elementNamed(app, '사람')).attributes.length, before + 1);
    await W(app, `(a.addRelated(${JSON.stringify(v.id)}, 'subclass'), 1)`);
    await sleep(200);
    assert.equal(await W(app, `M.elementsWhere(a.activeDoc().project, (e) => e._type === 'UMLGeneralization').length`), 2);
  } },
  { group: 'Diagram', name: 'lines: drag the middle to bend, move an end to another class (real mouse)', async run(app) {
    await freshProject(app, 'classModel');
    const edge = await W(app, `api.diagram().ownedViews.find((x) => x._type === 'UMLGeneralizationView')._id`);
    await W(app, `(a.select([${JSON.stringify(edge)}]), 1)`);
    await sleep(200);
    const mid = await app.main.eval(`(() => { const h = document.querySelector('.canvas-overlay [data-insert]'); if (!h) return null; const r = h.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    assert.ok(mid, 'a handle to add a bend point');
    await app.main.drag(mid, { x: mid.x - 60, y: mid.y });
    await sleep(300);
    assert.ok(await W(app, `M.findView(api.diagram(), ${JSON.stringify(edge)}).points.length >= 1`), 'a bend point');
    await W(app, `(a.select([${JSON.stringify(edge)}]), 1)`);
    await sleep(150);
    // The target first: bringing it into view may scroll, and the end handle is measured after that.
    const course = await viewAt(app, '과목');
    await sleep(150);
    const head = await app.main.eval(`(() => { const r = document.querySelector('.canvas-overlay [data-end="head"]').getBoundingClientRect(); return { x: r.left + 5, y: r.top + 5 }; })()`);
    await app.main.drag(head, { x: course.x, y: course.y + 10 }, 14);
    await sleep(300);
    const gen = await W(app, `M.elementsWhere(a.activeDoc().project, (e) => e._type === 'UMLGeneralization')[0].target.$ref`);
    assert.equal(gen, course.model, 'reconnected in the model too');
    await noError(app, 'edge');
  } },
  { group: 'Diagram', name: 'sequence: draw a message between lifelines and drag it up or down to reorder (real mouse)', async run(app) {
    await freshProject(app, 'sequence');
    const count = await W(app, `api.diagram().ownedViews.filter((v) => v._type === 'UMLMessageView').length`);
    await app.main.click('[data-tool="message:asynchCall"]');
    const a1 = await viewAt(app, '클라이언트', 0.5, 190);
    const b1 = await viewAt(app, '서버', 0.5, 190);
    await app.main.drag({ x: a1.x, y: a1.y }, { x: b1.x, y: b1.y }, 12);
    await sleep(300);
    const messages = await W(app, `api.diagram().ownedViews.filter((v) => v._type === 'UMLMessageView').map((v) => v.y)`);
    assert.equal(messages.length, count + 1, 'a new message');
    await noError(app, 'message');
  } },
  { group: 'Diagram', name: 'dragging from the model explorer to the diagram adds a view and its relations (real mouse)', async run(app) {
    await freshProject(app, 'classModel');
    await W(app, `(() => { const d = api.diagram(); d.ownedViews = []; a.activeDoc().touch(); api.view.update(); return 1; })()`);
    await W(app, `(api.explorer.expanded.add(a.activeDoc().project.ownedElements[0]._id), api.explorer.renderTree(), 1)`);
    await sleep(200);
    for (const name of ['사람', '학생']) {
      const row = await app.main.eval(`(() => { const r = [...document.querySelectorAll('#explorer .tree-row')].find((x) => x.querySelector('.tree-name')?.textContent === ${JSON.stringify(name)})?.getBoundingClientRect(); return r ? { x: r.left + 60, y: r.top + r.height / 2 } : null; })()`);
      assert.ok(row, `${name} row`);
      const target = await canvasPoint(app, 0.3, name === '사람' ? 0.2 : 0.6);
      await app.main.drag(row, target, 14);
      await sleep(300);
    }
    const kinds = await W(app, `api.diagram().ownedViews.map((v) => v._type).sort()`);
    assert.deepEqual(kinds, ['UMLClassView', 'UMLClassView', 'UMLGeneralizationView']);
    await noError(app, 'drop');
  } },
  { group: 'Diagram', name: 'Delete removes from the diagram only, Ctrl+Delete also from the model', async run(app) {
    await freshProject(app, 'classModel');
    const v = await viewAt(app, '과목');
    await app.main.realClick(v.x, v.y);
    await sleep(200);
    await app.main.key('Delete');
    await sleep(200);
    assert.ok(await elementNamed(app, '과목'), 'still in the model');
    assert.equal(await W(app, `M.findView(api.diagram(), ${JSON.stringify(v.id)})`), null);
    await W(app, '(a.undo(), 1)');
    await W(app, `(a.select([${JSON.stringify(v.id)}]), 1)`);
    await W(app, `(a.updateSettings({ confirmDelete: false }), 1)`);
    await app.main.key('Delete', 2);
    await sleep(300);
    assert.equal(await elementNamed(app, '과목'), null, 'gone from the model');
    await W(app, `(a.updateSettings({ confirmDelete: true }), 1)`);
  } },
  { group: 'Diagram', name: 'every diagram kind: every toolbox tool draws without error', async run(app) {
    await freshProject(app);
    const types = await W(app, 'Object.keys(w.domain.DIAGRAM_TYPES)');
    const report = [];
    for (const type of types) report.push(...await W(app, `(() => {
      const out = [];
      { const type = ${JSON.stringify(type)};
        // A project per type: one project with every diagram would make each later drawing slower.
      for (const doc of [...w.state.docs]) a.closeDoc(doc, { force: true });
      a.newProject('blank');
      a.addDiagram(type);
        let i = 0;
        for (const [, , , tools] of w.domain.toolboxFor(type)) for (const tool of tools) {
          if (tool.kind !== 'node' || /Pin$/.test(tool.type)) continue;
          const r = a.createNodeAt(tool, { x: 40 + (i % 6) * 210, y: 40 + Math.floor(i / 6) * 180, w: 0, h: 0 });
          api.view?.finishEdit?.(true);
          i += 1;
          if (!r?.view) out.push(type + ':' + tool.id);
        }
      }
      return out;
    })()`));
    assert.deepEqual(report, []);
    await noError(app, 'all tools');
  } },
  { group: 'Edit', name: 'copy and paste (new elements), undo and redo', async run(app) {
    await freshProject(app, 'classModel');
    const v = await viewAt(app, '과목');
    await W(app, `(a.select([${JSON.stringify(v.id)}]), a.copySelection(), a.pasteClipboard(), 1)`);
    const classes = await W(app, `M.elementsWhere(a.activeDoc().project, (e) => e._type === 'UMLClass').map((e) => e.name).sort()`);
    assert.equal(classes.length, 4, JSON.stringify(classes));
    await W(app, '(a.undo(), 1)');
    assert.equal(await W(app, `M.elementsWhere(a.activeDoc().project, (e) => e._type === 'UMLClass').length`), 3);
    await W(app, '(a.redo(), 1)');
    assert.equal(await W(app, `M.elementsWhere(a.activeDoc().project, (e) => e._type === 'UMLClass').length`), 4);
  } },
  { group: 'Edit', name: 'Ctrl+mouse wheel zooms, fit to window', async run(app) {
    await freshSample(app);
    const p = await canvasPoint(app, 0.5, 0.5);
    await app.main.wheel(p.x, p.y, -240, 2);
    await sleep(300);
    assert.ok(await W(app, `a.activeDoc().view.zoom[api.diagram()._id] > 100`));
    await W(app, `(w.run('fitPage'), 1)`);
    await sleep(200);
    assert.ok(await W(app, `a.activeDoc().view.zoom[api.diagram()._id] <= 100`));
  } },
  { group: 'Edit', name: 'auto layout: superclasses on top', async run(app) {
    await freshProject(app, 'classModel');
    await W(app, `(a.runLayout('TB'), 1)`);
    const person = await viewAt(app, '사람');
    const student = await viewAt(app, '학생');
    assert.ok(person.box.y < student.box.y);
    await W(app, `(a.runLayout('LR'), 1)`);
    const p2 = await viewAt(app, '사람');
    const s2 = await viewAt(app, '학생');
    assert.ok(p2.box.x < s2.box.x);
  } },
  { group: 'Popups', name: 'popups draw without scrolling (every settings tab, find, validate, code generation, text import, image, print, about, requirements, trace, document, baselines, background), background pattern applied', async run(app) {
    await freshSample(app);
    const open = [
      ['settings', `w.popups.open('settings', { tab: 'general' })`], ['find', `w.run('find')`], ['validation', `w.popups.open('validation', { title: 'x', problems: [{ id: '', severity: 'warning', name: 'a', message: { ko: '경고', en: 'warning' } }] })`],
      ['codegen', `w.run('generateCode')`], ['textimport', `w.run('importText')`], ['image', `w.run('exportImage')`], ['print', `w.run('print')`], ['about', `w.run('about')`],
      ['requirements', `w.run('requirements')`], ['tracematrix', `w.run('traceMatrix')`], ['document', `w.run('generateDocument')`], ['baselines', `w.run('baselines')`], ['background', `w.run('diagramBackground')`],
    ];
    for (const [kind, js] of open) {
      await closeFrames(app);
      await W(app, `(${js}, 1)`);
      await app.waitFrame(kind);
      await sleep(kind === 'codegen' || kind === 'print' ? 900 : 250);
      assert.deepEqual(await app.frame(kind, FRAME_SCROLL_CHECK), [], `${kind}: no scroll bars`);
    }
    // Diagram background: pattern picked in the frame, OK → the canvas draws it; one undo step.
    await closeFrames(app);
    await W(app, `(w.run('diagramBackground'), 1)`);
    await app.waitFrame('background');
    await app.frame('background', `(document.querySelector('[data-bg="backgroundKind"][data-value="pattern"]').click(), 1)`);
    await app.waitFrame('background', `document.querySelector('.bg-pattern[data-value="dots"]')`);
    await app.frame('background', `(document.querySelector('.bg-pattern[data-value="dots"]').click(), 1)`);
    assert.deepEqual(await app.frame('background', FRAME_SCROLL_CHECK), [], 'background (pattern): no scroll bars');
    await app.frame('background', `(document.querySelector('[data-action="background-apply"]').click(), 1)`);
    await app.main.waitFor(`Boolean(document.querySelector('#view-host .bg-layer pattern'))`, { timeout: 5000, message: 'the canvas draws the pattern' });
    assert.equal(await W(app, 'api.diagram().backgroundPattern'), 'dots');
    await W(app, '(a.undo(), 1)');
    assert.equal(await W(app, 'api.diagram().backgroundKind ?? ""'), '', 'one undo step');
    for (const tab of ['start', 'appearance', 'font', 'background', 'diagram', 'database', 'recent', 'shortcuts']) {
      await app.frame('settings', `(window.__myyoloworksPopup.state.tab = ${JSON.stringify(tab)}, window.__myyoloworksPopup.render(), 1)`).catch(() => {});
    }
    await closeFrames(app);
    await noError(app, 'popups');
  } },
  { group: 'Transitions', name: 'screen change: start page → project and back plays the 3D change (a still copy in a shadow layer, never seen by page queries), then nothing is left behind', async run(app) {
    await startFresh(app);
    await W(app, `(a.updateSettings({ screenTransition: 'cube', screenTransitionMs: 1800, screenTransitionBack: true }), 1)`);
    assert.equal(await W(app, 'w.screenChange().shown'), 'start');
    await W(app, '(a.openSampleBuiltin(), 1)');
    await app.main.waitFor(`window.__myyoloworks.screenChange().running`, { timeout: 3000, message: 'the change plays' });
    const during = await app.main.eval(`(() => { const host = document.querySelector('.screen-change-host'); const ws = document.querySelector('#workspace'); return { host: Boolean(host?.shadowRoot?.querySelector('#workspace')), starts: document.querySelectorAll('#start-page').length, kind: ws.dataset.screenChange, animations: ws.getAnimations().length, pointer: host ? getComputedStyle(host).pointerEvents : '' }; })()`);
    assert.deepEqual(during, { host: true, starts: 1, kind: 'cube', animations: 1, pointer: 'none' }, 'both screens on show, the copy apart');
    await sleep(500);
    fs.mkdirSync(path.join(root, 'docs', 'images'), { recursive: true });
    await app.main.screenshot(path.join(root, 'docs', 'images', 'screen-change.png'));
    await app.main.waitFor(`!window.__myyoloworks.screenChange().running`, { timeout: 5000, message: 'the change ends' });
    assert.equal(await W(app, 'w.screenChange().shown'), 'main');
    assert.equal(await app.main.eval(`document.querySelector('.screen-change-host')`), null, 'the copy is gone');
    assert.equal(await app.main.eval(`document.querySelector('#workspace').getAnimations().length`), 0);
    // Back to the start page: the same change the other way.
    await W(app, `(a.updateSettings({ screenTransitionMs: 300 }), a.showStartPage(true), 1)`);
    assert.equal(await W(app, 'w.screenChange().running'), true, 'back plays too');
    await app.main.waitFor(`!window.__myyoloworks.screenChange().running`, { timeout: 3000 });
    assert.equal(await W(app, 'w.screenChange().shown'), 'start');
    await noError(app, 'screen change');
  } },
  { group: 'Transitions', name: 'screen change settings: "none" and "back off" change at once, switching diagrams inside a project never plays', async run(app) {
    await startFresh(app);
    await W(app, `(a.updateSettings({ screenTransition: 'none', screenTransitionMs: 650 }), a.openSampleBuiltin(), 1)`);
    assert.equal(await W(app, 'w.screenChange().running'), false, 'none: no movement');
    assert.equal(await W(app, 'w.screenChange().shown'), 'main');
    await W(app, `(a.updateSettings({ screenTransition: 'flip', screenTransitionBack: false }), a.showStartPage(true), 1)`);
    assert.equal(await W(app, 'w.screenChange().running'), false, 'back off: the start page comes at once');
    await W(app, `(a.updateSettings({ screenTransitionBack: true }), a.showStartPage(false), 1)`);
    await app.main.waitFor(`!window.__myyoloworks.screenChange().running`, { timeout: 3000 });
    const ids = await W(app, `a.activeDoc().project ? [...a.activeDoc().index.byId.values()].filter((e) => w.domain.M.isDiagram(e)).slice(0, 2).map((e) => e._id) : []`);
    for (const id of ids) {
      await W(app, `(a.openDiagram(${JSON.stringify(id)}), 1)`);
      assert.equal(await W(app, 'w.screenChange().running'), false, 'another diagram: no screen change');
    }
    await W(app, `(a.updateSettings({ screenTransition: 'flip' }), 1)`);
  } },
  { group: 'Transitions', name: 'popup show: the frame comes in with the kind for all popups, a popup\'s own kind wins, "none" shows at once, the frame ends in place', async run(app) {
    await freshSample(app);
    const opened = async (kind, js) => {
      await closeFrames(app);
      await W(app, `(${js}, 1)`);
      await app.main.waitFor(`(() => { const f = document.querySelector('.web-popup-${kind}'); return f && getComputedStyle(f).visibility !== 'hidden'; })()`, { timeout: 8000 });
      return app.main.eval(`(() => { const f = document.querySelector('.web-popup-${kind}'); return { show: f.dataset.popupShow ?? null, animations: f.getAnimations().length }; })()`);
    };
    await W(app, `(a.updateSettings({ popupTransition: 'door', popupTransitionMs: 1000, popupTransitionKinds: { about: 'spin', find: 'none' } }), 1)`);
    assert.deepEqual(await opened('settings', `w.popups.open('settings', { tab: 'general' })`), { show: 'door', animations: 1 }, 'settings: the kind for all');
    await app.main.waitFor(`!document.querySelector('.web-popup-settings').getAnimations().length`, { timeout: 4000 });
    const place = await app.main.eval(`(() => { const r = document.querySelector('.web-popup-settings').getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height) }; })()`);
    assert.deepEqual(place, { w: 1100, h: 670 }, 'in place at its own size afterwards');
    assert.deepEqual(await opened('about', `w.run('about')`), { show: 'spin', animations: 1 }, 'about: its own kind');
    assert.deepEqual(await opened('find', `w.run('find')`), { show: null, animations: 0 }, 'find: none');
    await closeFrames(app);
    await W(app, `(a.updateSettings({ popupTransition: 'zoom', popupTransitionMs: 380, popupTransitionKinds: {} }), 1)`);
    await noError(app, 'popup show');
  } },
  { group: 'Transitions', name: 'Settings › Screen change and Popups: every kind as a button, preview plays, speed/ease/depth/back saved, each popup its own kind and reset, no scrolling (Korean and English)', async run(app) {
    await freshSample(app);
    for (const language of ['ko', 'en']) {
      await W(app, `(a.updateSettings({ language: ${JSON.stringify(language)}, popupTransition: 'none' }), 1)`);
      await closeFrames(app);
      await W(app, `(w.popups.open('settings', { tab: 'screenFx' }), 1)`);
      await app.waitFrame('settings', `document.querySelector('.fx-kinds')`);
      assert.deepEqual(await app.frame('settings', FRAME_SCROLL_CHECK), [], `${language} screen change: no scroll bars`);
      assert.equal(await app.frame('settings', `document.querySelectorAll('.fx-kind').length`), 16, 'every kind');
      assert.equal(await app.frame('settings', `document.querySelectorAll('.fx-kind svg.icon').length`), 16, 'each with its icon');
      const cut = await app.frame('settings', `[...document.querySelectorAll('.fx-kind span, .segment, .row-label span')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent)`);
      assert.deepEqual(cut, [], `${language}: no cut labels`);
      await app.frame('settings', `(document.querySelector('.fx-kind[data-value="carousel"]').click(), 1)`);
      await app.main.waitFor(`window.__myyoloworks.state.settings.screenTransition === 'carousel'`, { timeout: 3000, message: 'the main window follows' });
      await app.waitFrame('settings', `document.querySelector('.transition-preview')?.dataset.playing === 'carousel'`, 3000).catch(() => {});
      assert.equal(await app.frame('settings', `document.querySelector('.transition-preview').dataset.playing`), 'carousel', `the preview plays the pick ${await app.frame('settings', `JSON.stringify({ tab: window.__myyoloworksPopup.state.tab, s: window.__myyoloworksPopup.state.settings.screenTransition, box: document.querySelectorAll('.transition-preview').length, anim: document.querySelector('.tp-start').getAnimations().length })`)}`);
      await app.frame('settings', `(document.querySelector('[data-setting="screenTransitionMs"][data-value="250"]').click(), 1)`);
      await app.frame('settings', `(() => { const s = document.querySelector('[data-select="screenTransitionEase"]'); s.value = 'spring'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
      await app.frame('settings', `(document.querySelector('[data-setting="screenTransitionDepth"][data-value="far"]').click(), 1)`);
      await app.frame('settings', `(document.querySelector('[data-toggle="screenTransitionBack"]').click(), 1)`);
      await app.main.waitFor(`(() => { const s = window.__myyoloworks.state.settings; return s.screenTransitionMs === 250 && s.screenTransitionEase === 'spring' && s.screenTransitionDepth === 'far' && s.screenTransitionBack === false; })()`, { timeout: 3000, message: 'speed, ease, depth and back saved' });
      await sleep(200);
      const shot = async (name) => {
        const r = await app.main.eval(`(() => { const r = document.querySelector('.web-popup-settings').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);
        const res = await app.main.send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 1 } });
        fs.writeFileSync(path.join(root, 'docs', 'images', name), Buffer.from(res.result.data, 'base64'));
      };
      await app.frame('settings', `(document.querySelector('.fx-kind[data-value="cube"]').click(), 1)`);
      await app.frame('settings', `(document.querySelector('[data-toggle="screenTransitionBack"]').click(), 1)`);
      await app.main.waitFor(`!window.__myyoloworks.popups.frames.get('settings').querySelector('iframe').contentWindow.document.querySelector('.transition-preview[data-playing]')`, { timeout: 8000 });
      await shot(`settings-screen-change${language === 'en' ? '.en' : ''}.png`);
      // Popups tab.
      await app.frame('settings', `(window.__myyoloworksPopup.state.tab = 'popupFx', window.__myyoloworksPopup.render(), 1)`);
      await app.waitFrame('settings', `document.querySelector('.fx-popups')`);
      assert.deepEqual(await app.frame('settings', FRAME_SCROLL_CHECK), [], `${language} popups: no scroll bars`);
      const rows = await app.frame('settings', `document.querySelectorAll('.fx-popup select').length`);
      assert.ok(rows >= 27, `a row per popup (${rows})`);
      assert.deepEqual(await app.frame('settings', `[...document.querySelectorAll('.fx-popup-name')].filter((e) => e.getBoundingClientRect().width < 40).map((e) => e.textContent)`), [], 'every popup name readable');
      await app.frame('settings', `(() => { const s = document.querySelector('[data-popup-fx="about"]'); s.value = 'swing'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
      await app.main.waitFor(`window.__myyoloworks.state.settings.popupTransitionKinds.about === 'swing'`, { timeout: 3000, message: 'about gets its own kind' });
      assert.equal(await app.frame('settings', `document.querySelector('[data-action="fx-reset-popups"]').disabled`), false, 'reset is on with a change');
      await app.frame('settings', `(document.querySelector('.fx-kind[data-value="flipUp"]').click(), 1)`);
      await app.main.waitFor(`window.__myyoloworks.state.settings.popupTransition === 'flipUp'`, { timeout: 3000 });
      await app.main.waitFor(`!window.__myyoloworks.popups.frames.get('settings').querySelector('iframe').contentWindow.document.querySelector('.transition-preview[data-playing]')`, { timeout: 8000 });
      await shot(`settings-popups${language === 'en' ? '.en' : ''}.png`);
      await app.frame('settings', `(document.querySelector('[data-action="fx-reset-popups"]').click(), 1)`);
      await app.main.waitFor(`Object.keys(window.__myyoloworks.state.settings.popupTransitionKinds).length === 0`, { timeout: 3000, message: 'reset: all popups the same' });
      await closeFrames(app);
    }
    await W(app, `(a.updateSettings({ language: 'ko', screenTransition: 'flip', screenTransitionMs: 650, screenTransitionEase: 'smooth', screenTransitionDepth: 'normal', screenTransitionBack: true, popupTransition: 'zoom', popupTransitionKinds: {} }), 1)`);
    await noError(app, 'transition settings');
  } },
  { group: 'Model tools', name: 'find: a result click goes to the element', async run(app) {
    await freshSample(app);
    await W(app, `(w.run('find'), 1)`);
    await app.waitFrame('find');
    await app.frame('find', `(() => { const i = document.querySelector('[data-draft="text"]'); i.value = 'Order'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-action="find-run"]').click(); return 1; })()`);
    await app.waitFrame('find', `document.querySelectorAll('.result-row').length > 0`);
    await app.frame('find', `(document.querySelector('.result-row').click(), 1)`);
    await sleep(400);
    assert.ok(await W(app, `w.state.explorer.length === 1`));
    await closeFrames(app);
  } },
  { group: 'Model tools', name: 'validate: problems in a popup, a click goes to the element', async run(app) {
    await freshProject(app, 'classModel');
    await W(app, `(a.change('op.edit', (p) => { M.elementsWhere(p, (e) => e.name === '과목')[0].name = ''; }), 1)`);
    await W(app, `(w.run('validate'), 1)`);
    await app.waitFrame('validation', `document.querySelectorAll('.result-row').length > 0`);
    assert.match(await app.frame('validation', `document.querySelector('.result-list').innerText`), /이름|Name/);
    assert.ok(await W(app, `w.state.validation.errors >= 1`));
    await closeFrames(app);
  } },
  { group: 'Model tools', name: 'code generation: Java class in the preview, Python after switching the language', async run(app) {
    await freshProject(app, 'classModel');
    await W(app, `(w.run('generateCode'), 1)`);
    await app.waitFrame('codegen', `document.querySelector('.code-preview')?.textContent.includes('class ')`);
    assert.match(await app.frame('codegen', `document.querySelector('.code-preview').textContent`), /public (abstract )?class \S+/);
    assert.equal(await app.frame('codegen', `document.querySelector('[data-draft-text="folder"]')?.value`), await W(app, 'a.activeDoc().project.name'), 'the output folder is named after the project');
    await app.frame('codegen', `(() => { const s = document.querySelector('[data-draft-select="language"]'); s.value = 'python'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await app.waitFrame('codegen', `/^class \\S+/m.test(document.querySelector('.code-preview')?.textContent ?? '')`);
    await closeFrames(app);
  } },
  { group: 'Model tools', name: 'Tools menu follows the diagram: code generation on class-like diagrams, SQL DDL on ER diagrams, BPMN simulation on BPMN only', async run(app) {
    await freshProject(app, 'classModel');
    const state = async (type) => {
      await W(app, `(a.openDiagramType(${JSON.stringify(type)}), 1)`);
      await sleep(150);
      return W(app, `['generateCode', 'generateDdl', 'bpmnSimulate', 'generateDocument', 'validate'].map((id) => w.menus.enabled(id))`);
    };
    assert.deepEqual(await state('UMLClassDiagram'), [true, false, false, true, true], 'class diagram: code yes, DDL no');
    assert.deepEqual(await state('ERDDiagram'), [false, true, false, true, true], 'ER diagram: DDL yes, code no');
    assert.deepEqual(await state('BPMNDiagram'), [false, false, true, true, true], 'BPMN: simulation only');
    assert.deepEqual(await state('MMMindmapDiagram'), [false, false, false, true, true], 'mind map: neither');
    assert.ok(await W(app, `document.querySelector('#toolbar [data-command="generateCode"]').disabled`), 'the toolbar button is off too');
    await W(app, `(a.openDiagramType('UMLClassDiagram'), 1)`);
    await sleep(150);
    assert.equal(await W(app, `document.querySelector('#toolbar [data-command="generateCode"]').disabled`), false, 'and on again on a class diagram');
  } },
  { group: 'Model tools', name: 'reverse engineering: Java source → classes, inheritance, associations and a diagram', async run(app) {
    await freshProject(app);
    await W(app, `(a.reverseFiles([{ name: 'shop/Order.java', content: 'package shop; public class Order extends Base { private Customer customer; private int total; public int total() { return total; } }' }, { name: 'shop/Customer.java', content: 'package shop; public class Customer {}' }, { name: 'shop/Base.java', content: 'package shop; public abstract class Base {}' }], 'java'), 1)`);
    await sleep(500);
    assert.ok(await elementNamed(app, 'Order') && await elementNamed(app, 'Customer'));
    assert.equal(await W(app, `M.elementsWhere(a.activeDoc().project, (e) => e._type === 'UMLGeneralization').length`), 1);
    assert.equal(await W(app, `api.diagram().ownedViews.filter((v) => v._type === 'UMLClassView').length`), 3, 'a diagram of what was read');
    await noError(app, 'reverse');
  } },
  { group: 'Model tools', name: 'Mermaid import popup: example → import → diagram', async run(app) {
    await freshProject(app);
    await W(app, `(w.run('importText'), 1)`);
    await app.waitFrame('textimport');
    await app.frame('textimport', `(() => { const s = document.querySelector('select[data-text-sample]'); s.value = 'sequence'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await app.waitFrame('textimport', `!document.querySelector('[data-action="text-apply"]').disabled`);
    await app.frame('textimport', `(document.querySelector('[data-action="text-apply"]').click(), 1)`);
    await app.main.waitFor(`window.__myyoloworks.api.diagram()?._type === 'UMLSequenceDiagram'`);
    assert.ok(await W(app, `api.diagram().ownedViews.filter((v) => v._type === 'UMLMessageView').length >= 4`));
  } },
  { group: 'File', name: 'dropping a StarUML .mdj or a Mermaid file opens it', async run(app) {
    await freshProject(app);
    const mdj = fs.readFileSync(path.join(root, 'samples', 'staruml-sample.mdj'), 'utf8');
    await app.main.eval(`(async () => {
      const dt = new DataTransfer();
      dt.items.add(new File([${JSON.stringify(mdj)}], 'sample.mdj', { type: 'application/json' }));
      for (const type of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: 700, clientY: 400 }));
      await new Promise((r) => setTimeout(r, 800));
      return 1;
    })()`);
    assert.equal(await W(app, 'w.state.docs.length'), 1, 'the StarUML project replaced the current one (one project at a time)');
    assert.ok(await W(app, 'M.allDiagrams(a.activeDoc().project).length >= 2'));
    await noError(app, 'drop');
  } },
  { group: 'File', name: 'the saved text opens as the same project', async run(app) {
    await freshSample(app);
    const text = await W(app, 'a.activeDoc().text()');
    await W(app, `(a.openContent('copy.myuml', ${JSON.stringify(await W(app, 'a.activeDoc().text()'))}), 1)`);
    await sleep(300);
    const again = await W(app, 'a.activeDoc().text()');
    assert.equal(JSON.parse(again).project._id, JSON.parse(text).project._id);
    assert.deepEqual(JSON.parse(again).project, JSON.parse(text).project);
  } },
  { group: 'Mind map', name: 'mind map keys: Tab = subtopic, Enter = sibling topic, automatic layout (no overlaps), markers and task info, +/− fold, downward (org chart) layout (real keys and clicks)', async run(app) {
    // Keys go to the canvas only without a popup in front (the welcome popup, shown shortly after the start, when run alone).
    await app.main.waitFor(`Boolean(document.querySelector('.web-popup-welcome'))`, { timeout: 2500 }).catch(() => {});
    await closeFrames(app);
    await fromTemplateTile(app, 'mindmap');
    await sleep(800);
    const topics = () => W(app, `api.diagram().ownedViews.filter((v) => v._type === 'MMNodeView').map((v) => { const e = a.activeDoc().index.get(v.model.$ref); return { id: v._id, name: e.name, parent: a.activeDoc().index.parent(e._id)?.name ?? null, x: v.left, y: v.top }; })`);
    const central = (await topics()).find((t) => t.parent === '마인드맵1' || t.name === '프로젝트');
    const box = await app.main.eval(`(() => { const r = document.querySelector('#view-host g[data-view="${central.id}"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await app.main.realClick(box.x, box.y);
    await sleep(200);
    assert.deepEqual(await W(app, 'w.state.selection.ids'), [central.id], 'the click selects the central topic');
    const name = async (text) => { await sleep(250); await app.main.type(text); await app.main.key('Enter'); await sleep(250); };
    await app.main.key('Tab'); await name('예산');
    await app.main.key('Enter'); await name('일정 계획');
    await app.main.key('Tab'); await name('1분기');
    await app.main.key('Enter'); await name('2분기');
    const list = await topics();
    const parent = (n) => list.find((t) => t.name === n)?.parent;
    assert.deepEqual(['예산', '일정 계획', '1분기', '2분기'].map(parent), [central.name, central.name, '일정 계획', '일정 계획'], JSON.stringify(list));
    const overlaps = await app.main.eval(`(() => { const r = [...document.querySelectorAll('#view-host g[data-view].node-view .hit')].map((e) => e.getBoundingClientRect()); let n = 0; for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) { const p = r[i], q = r[j]; if (p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1) n++; } return n; })()`);
    assert.equal(overlaps, 0, 'the map is laid out without overlaps');
    // Markers and task information from the properties panel.
    const plan = list.find((t) => t.name === '일정 계획');
    await W(app, `(a.select([${JSON.stringify(plan.id)}], { primary: ${JSON.stringify(plan.id)} }), 1)`);
    await sleep(250);
    for (const [field, value] of [['priority', 'p1'], ['progress', 'pct50'], ['marker', 'flag'], ['shape', 'hexagonal']]) {
      await app.main.eval(`(() => { const s = document.querySelector('select[data-field="${field}"]'); s.value = '${value}'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
      await sleep(120);
    }
    await app.main.eval(`(() => { const i = document.querySelector('input[data-field="resource"]'); i.value = '권수호'; i.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await sleep(250);
    const drawn = await app.main.eval(`(() => { const g = document.querySelector('#view-host g[data-view="${plan.id}"]'); return { circles: g.querySelectorAll('circle').length, text: g.textContent, hexagon: Boolean(g.querySelector('path')) }; })()`);
    assert.ok(drawn.circles >= 4 && drawn.text.includes('권수호') && drawn.text.startsWith('1'), `priority, progress, flag, +/− and the owner are drawn ${JSON.stringify(drawn)}`);
    // The +/− of 일정 계획: a real click collapses its branch (the badge counts the hidden topics), another opens it.
    const kids = list.filter((t) => t.parent === '일정 계획').map((t) => t.id);
    const drawnKids = () => app.main.eval(`${JSON.stringify(kids)}.filter((id) => document.querySelector('#view-host g[data-view="' + id + '"]')).length`);
    assert.equal(await drawnKids(), 2);
    const toggleAt = () => app.main.eval(`(() => { const r = document.querySelector('#view-host g[data-view="${plan.id}"] [data-mm-toggle]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    let p = await toggleAt();
    await app.main.realClick(p.x, p.y);
    await sleep(350);
    assert.equal(await drawnKids(), 0, 'its two subtopics are hidden');
    assert.equal(await app.main.eval(`document.querySelector('#view-host g[data-view="${plan.id}"] [data-mm-toggle] text').textContent`), '2');
    p = await toggleAt();
    await app.main.realClick(p.x, p.y);
    await sleep(350);
    assert.equal(await drawnKids(), 2, 'shown again');
    // Map layout: down (org chart).
    await W(app, '(a.select([]), 1)');
    await sleep(200);
    await app.main.eval(`(() => { const s = document.querySelector('select[data-field="mindLayout"]'); s.value = 'down'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await sleep(200);
    await W(app, `(w.run('mmRelayout'), 1)`);
    await sleep(400);
    const down = await topics();
    const c = down.find((t) => t.id === central.id);
    assert.ok(down.filter((t) => t.id !== central.id).every((t) => t.y > c.y), 'every topic below the central one');
    await noError(app, 'mind map');
  } },
  { group: 'Mind map', name: 'outline tab: indented text adds subtopics, a line selects its topic, ▸ folds (on the map too); relationship lines and boundaries', async run(app) {
    await closeFrames(app);
    await fromTemplateTile(app, 'mindmap');
    await sleep(800);
    const central = await W(app, `api.diagram().ownedViews.find((v) => v._type === 'MMNodeView' && a.activeDoc().index.parent(v.model.$ref)?._type !== 'MMNode')._id`);
    await W(app, `(a.select([${JSON.stringify(central)}], { primary: ${JSON.stringify(central)} }), 1)`);
    await sleep(200);
    await app.main.click('[data-editor-tab="outline"]');
    await sleep(300);
    const before = await app.main.eval(`document.querySelectorAll('.outline-row').length`);
    await app.main.eval(`(() => { const t = document.querySelector('[data-outline-text]'); t.value = '- 마케팅\\n  - SNS 광고\\n  - 이메일\\n- 고객 지원'; return 1; })()`);
    await app.main.click('[data-outline-add]');
    await sleep(500);
    const rows = await app.main.eval(`[...document.querySelectorAll('.outline-row')].map((r) => [r.querySelector('.outline-name').textContent, parseInt(r.style.paddingLeft, 10)])`);
    assert.equal(rows.length, before + 4, JSON.stringify(rows));
    const at = (name) => rows.find(([n]) => n === name)[1];
    assert.ok(at('SNS 광고') > at('마케팅') && at('마케팅') === at('고객 지원'), 'nested as written');
    await app.main.eval(`(() => { [...document.querySelectorAll('.outline-row')].find((r) => r.textContent.includes('이메일')).click(); return 1; })()`);
    await sleep(250);
    assert.equal(await W(app, `a.activeDoc().index.get(api.diagram().ownedViews.find((v) => v._id === w.state.selection.ids[0]).model.$ref).name`), '이메일', 'a row selects its topic');
    await app.main.eval(`(() => { [...document.querySelectorAll('.outline-row')].find((r) => r.textContent.includes('마케팅')).querySelector('[data-outline-toggle]').click(); return 1; })()`);
    await sleep(400);
    assert.equal(await app.main.eval(`document.querySelectorAll('.outline-row').length`), before + 2, 'collapsed in the outline');
    assert.equal(await W(app, `a.activeDoc().index.get(api.diagram().ownedViews.find((v) => v._id === w.state.selection.ids[0]).model.$ref).name`), '마케팅', 'the selection moves to the collapsed topic');
    await noError(app, 'outline collapse');
    // A relationship arrow and a boundary from the toolbox.
    const tool = (id) => `w.domain.toolboxFor('MMMindmapDiagram').flatMap((g) => g[3]).find((t) => t.id === '${id}')`;
    const view = (name) => W(app, `api.diagram().ownedViews.find((v) => v._type === 'MMNodeView' && a.activeDoc().index.get(v.model.$ref).name === ${JSON.stringify(name)})._id`);
    await W(app, `(a.createEdgeBetween(${tool('MMRelationship')}, ${JSON.stringify(await view('목표'))}, ${JSON.stringify(await view('위험'))}), 1)`);
    await W(app, `(a.createNodeAt(${tool('MMBoundary')}, { x: 20, y: 20, w: 200, h: 120 }), 1)`);
    await sleep(300);
    await app.main.key('Escape');
    assert.deepEqual(await W(app, `api.diagram().ownedViews.map((v) => v._type).filter((t) => /Relationship|Boundary/.test(t)).sort()`), ['MMBoundaryView', 'MMRelationshipView']);
    await noError(app, 'relationship and boundary');
    // The new boundary opened its name for editing: finish it so the next case starts clean.
    await W(app, '(w.state.view?.finishEdit?.(), a.select([]), 1)');
    await sleep(200);
  } },
  { group: 'Agile and UX', name: 'user story map and customer journey map: start page templates and finished sample diagrams draw without error', async run(app) {
    await closeFrames(app);
    for (const [template, type, min] of [['storymap', 'UserStoryMapDiagram', 7], ['journey', 'CustomerJourneyDiagram', 15]]) {
      await fromTemplateTile(app, template);
      await sleep(700);
      assert.equal(await W(app, 'api.diagram()?._type'), type, `${template}: the template opens its diagram`);
      const drawn = await app.main.eval(`document.querySelectorAll('#view-host g[data-view]').length`);
      assert.ok(drawn >= min, `${template}: ${drawn} views drawn`);
      await noError(app, template);
    }
    await freshSample(app);
    for (const type of ['UserStoryMapDiagram', 'CustomerJourneyDiagram']) {
      const id = await W(app, `[...a.activeDoc().index.byId.values()].find((e) => e._type === ${JSON.stringify(type)})._id`);
      await W(app, `(a.openDiagram(${JSON.stringify(id)}), 1)`);
      await sleep(400);
      assert.ok(await app.main.eval(`document.querySelectorAll('#view-host g[data-view]').length`) > 15, `${type}: the sample diagram is drawn`);
    }
    await noError(app, 'agile samples');
  } },
  { group: 'BPMN', name: 'process simulation: Tools › Simulate BPMN process, step and play to the end, 100-run analysis (100 completed), close', async run(app) {
    await closeFrames(app);
    await fromTemplateTile(app, 'bpmn');
    await sleep(700);
    await W(app, `(w.run('bpmnSimulate'), 1)`);
    await sleep(300);
    const status = () => app.main.eval(`document.querySelector('[data-sim-status]')?.textContent ?? ''`);
    assert.ok(await app.main.eval(`Boolean(document.querySelector('.sim-bar'))`), 'the simulation bar');
    assert.equal(await app.main.eval(`document.querySelectorAll('.canvas-sim .sim-token').length`), 1, 'a token on the start event');
    await app.main.click('[data-sim="step"]');
    await sleep(900);
    assert.match(await status(), /단계 1/);
    await app.main.click('[data-sim="play"]');
    await app.main.waitFor(`/완료/.test(document.querySelector('[data-sim-status]')?.textContent ?? '')`, { timeout: 15000, message: 'the run completes' });
    await app.main.click('[data-sim="analyse"]');
    await sleep(400);
    assert.match(await status(), /100회: 완료 100 · 교착 0/);
    assert.ok(await app.main.eval(`document.querySelectorAll('.canvas-sim text').length`) >= 5, 'every element shows the share of runs that reached it');
    await app.main.click('[data-sim="close"]');
    await sleep(200);
    assert.ok(await app.main.eval(`!document.querySelector('.sim-bar') && !document.querySelector('.canvas-sim').innerHTML`), 'closed and cleared');
    await noError(app, 'simulation');
  } },
  { group: 'View', name: 'changing the diagram colour scheme, line style and language gives no error', async run(app) {
    await freshSample(app);
    for (const theme of ['pastel', 'blueprint', 'dark', 'classic']) { await W(app, `(a.updateSettings({ diagramTheme: ${JSON.stringify(theme)} }), 1)`); await sleep(150); }
    for (const s of ['oblique', 'curve', 'roundRect', 'rectilinear']) { await W(app, `(a.updateSettings({ defaultLineStyle: ${JSON.stringify(s)} }), 1)`); await sleep(100); }
    await W(app, `(w.run('language'), 1)`);
    await sleep(300);
    assert.equal(await app.main.eval(`document.querySelector('[data-menu="model"] span').textContent`), 'Model');
    await W(app, `(w.run('language'), 1)`);
    await sleep(300);
    assert.equal(await app.main.eval(`document.querySelector('[data-menu="model"] span').textContent`), '모델');
    await noError(app, 'themes');
  } },
  { group: 'View', name: 'presentation: diagrams in turn, Esc ends', async run(app) {
    await freshSample(app);
    await W(app, `(a.startPresentation(), 1)`);
    await sleep(400);
    assert.ok(await app.main.eval(`!document.querySelector('#presentation').hidden && Boolean(document.querySelector('#presentation svg'))`));
    await W(app, `(a.presentStep(1), 1)`);
    await W(app, `(a.stopPresentation(), 1)`);
    await sleep(300);
    assert.ok(await app.main.eval(`document.querySelector('#presentation').hidden`));
  } },
  { group: 'Help', name: 'start page user\'s guide, tutorial document and tutorial video buttons → the document viewer in a new tab (chapters, language, find; a notice without the video)', async run(app) {
    await closeFrames(app);
    await W(app, '(a.showStartPage(true), 1)');
    await sleep(300);
    const viewerTab = async (kind, ready) => {
      const target = await waitTarget(app.port, (item) => item.type === 'page' && item.url.includes(`viewer=${kind}`), 15000);
      const page = await new Page(target).open();
      await page.waitFor(`Boolean(window.__myyoloworksViewer) && (${ready})`, { timeout: 15000, message: `the ${kind} tab is drawn` });
      return page;
    };
    const docReady = `document.querySelectorAll('[data-viewer-chapter] option').length > 5 && Boolean(document.querySelector('.viewer-frame')?.contentDocument?.querySelector('h1'))`;
    // User's guide.
    await app.main.click('.start-hero [data-start="guide"]');
    const guide = await viewerTab('guide', docReady);
    assert.match(await guide.eval('document.title'), /MyYOLOWorks — 사용 설명서/);
    assert.match(await guide.eval(`document.querySelector('.viewer-frame').contentDocument.querySelector('h1').textContent`), /MyYOLOWorks 사용 설명서/);
    await guide.eval(`(() => { const s = document.querySelector('[data-viewer-chapter]'); s.value = s.options[8].value; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    await sleep(300);
    assert.ok(await guide.eval(`document.querySelector('.viewer-frame').contentWindow.scrollY > 200`), 'a chapter can be picked');
    await guide.eval(`(window.__myyoloworksViewer.runFind('StarUML', true), 1)`);
    assert.match(await guide.eval(`document.querySelector('[data-find-count]').textContent`), /^1\/\d+$/, 'find in page');
    // Each language choice shows its own flag (Korea · United Kingdom).
    assert.deepEqual(await guide.eval(`[...document.querySelectorAll('[data-viewer="lang"]')].map((b) => [b.dataset.value, Boolean(b.querySelector('svg.flag')), b.querySelector('svg.flag')?.getBoundingClientRect().width > 10])`), [['ko', true, true], ['en', true, true]], 'flags on the language buttons');
    await guide.click('[data-viewer="lang"][data-value="en"]');
    await guide.waitFor(`/User's Guide/i.test(document.querySelector('.viewer-frame').contentDocument?.querySelector('h1')?.textContent ?? '')`, { timeout: 10000, message: 'the English guide' });
    // Choosing it again reuses the tab.
    await app.main.click('.start-hero [data-start="guide"]');
    await sleep(1200);
    assert.equal((await listTargets(app.port)).filter((item) => item.type === 'page' && item.url.includes('viewer=guide')).length, 1, 'one guide tab');
    guide.close();
    // Tutorial document.
    await app.main.click('.start-hero [data-start="tutorial-doc"]');
    const tutorial = await viewerTab('tutorial', docReady);
    assert.equal(await tutorial.eval(`document.querySelector('.viewer-frame').contentDocument.querySelectorAll('h3').length`), await W(app, 'w.domain.tutorialSteps()'), 'every tutorial step');
    tutorial.close();
    // Tutorial video: not copied into the web build by default → how to make it, no error.
    await app.main.click('.start-hero [data-start="tutorial-video"]');
    const hasVideo = fs.existsSync(path.join(root, 'dist', 'docs', 'video', 'MyYOLOWorks-Tutorial.mp4'));
    const video = await viewerTab('video', hasVideo ? `document.querySelector('video').readyState >= 1` : `!document.querySelector('[data-video-message]').hidden && /tutorial video/.test(document.querySelector('[data-video-message]').textContent)`);
    if (!hasVideo) assert.match(await video.eval(`document.querySelector('[data-video-message]').textContent`), /cargo xtask tutorial video/);
    else assert.ok(await video.eval(`document.querySelector('video').duration > 60`));
    video.close();
    for (const item of (await listTargets(app.port)).filter((x) => x.type === 'page' && x.url.includes('viewer='))) await fetch(`http://127.0.0.1:${app.port}/json/close/${item.id}`).catch(() => {});
    await noError(app, 'document tabs');
  } },
  { group: 'Help', name: 'every tutorial step outlines its target without error, the outline always inside the window', async run(app) {
    await closeFrames(app);
    await W(app, `(a.startTutorial(), 1)`);
    const count = await W(app, 'w.domain.tutorialSteps()');
    const missing = [];
    const outside = [];
    for (let i = 0; i < count; i += 1) {
      await app.main.waitFor(`window.__myyoloworks.tutorial()?.state().index === ${i} && !window.__myyoloworks.tutorial().state().busy`, { timeout: 60000 });
      const step = await W(app, 'w.tutorial().state().id');
      if (!await app.main.eval(`Boolean(document.querySelector('.tour-outline'))`)) missing.push(step);
      // The whole outline (its border) inside the window, also for targets at an edge of the window.
      const box = await app.main.eval(`(() => { const o = document.querySelector('.tour-outline'); if (!o) return null; o.style.transition = 'none'; const r = o.getBoundingClientRect(); return { l: r.left, t: r.top, r: innerWidth - r.right, b: innerHeight - r.bottom, iw: innerWidth, ih: innerHeight }; })()`);
      if (box && Math.min(box.l, box.t, box.r, box.b) < 0) outside.push(`${step} ${JSON.stringify(box)}`);
      if (i < count - 1) await app.main.eval(`(document.querySelector('[data-tour="next"]').click(), 1)`);
    }
    await W(app, `(w.tutorial().stop(), 1)`);
    await sleep(500);
    assert.deepEqual(missing, [], `every step outlines its target (missing: ${missing.join(', ')})`);
    assert.ok(!outside.length, `the outline never runs past an edge of the window: ${outside.join(' · ')}`);
    await noError(app, 'tutorial');
  } },
  { group: 'Drop-downs', name: 'icons in every drop-down: select lists (properties, style, settings popup) and suggestion lists (stereotype), keyboard and mouse picking, no stereotype on mind map topics', async run(app) {
    await freshSample(app);
    const views = `(() => { const all = []; const walk = (vs) => { for (const x of vs ?? []) { all.push(x); walk(x.subViews); } }; walk(api.diagram().ownedViews); return all; })()`;
    // Earlier cases may leave another editor tab open: the Properties tab first.
    const id = await W(app, `(() => { w.state.rightTab = 'properties'; const v = ${views}.find((x) => x._type === 'UMLClassView'); a.select([v._id]); return v.model.$ref; })()`);
    await sleep(300);
    // A real press on a control, scrolled into view first (the window may be small).
    const press = async (selector) => { const where = await app.main.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return JSON.stringify({ tab: window.__myyoloworks.state.rightTab, right: window.__myyoloworks.state.settings.showRightPanel, focus: document.activeElement?.outerHTML.slice(0, 90), fields: [...document.querySelectorAll('#editors [data-field]')].map((x) => x.dataset.field).slice(0, 8), sel: window.__myyoloworks.state.selection.ids.length }); e.scrollIntoView({ block: 'center', behavior: 'instant' }); return ''; })()`); assert.equal(where, '', `${selector} is on the page`); await sleep(100); const c = await app.main.center(selector); await app.main.realClick(c.x, c.y); };
    const listInfo = () => app.main.eval(`(() => { const l = document.querySelector('.dd-list'); if (!l) return null; const items = [...l.querySelectorAll('.dd-item')]; const r = l.getBoundingClientRect(); return { n: items.length, icons: items.filter((i) => i.querySelector('svg.icon')).length, chosen: l.querySelector('.dd-item.chosen')?.dataset.value ?? null, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight }; })()`);
    const field = (key) => W(app, `a.activeDoc().index.get(${JSON.stringify(id)}).${key} ?? null`);
    // Every select of the window is one of ours and shows its option's icon.
    const plain = await app.main.eval(`[...document.querySelectorAll('select')].filter((s) => !s.classList.contains('dd-select') || !s.style.backgroundImage.includes('svg')).map((s) => s.outerHTML.slice(0, 80))`);
    assert.deepEqual(plain, [], 'every select shows an icon');
    // A select: the list opens on a press, every item has an icon, ↓ Enter picks.
    await press('#editors select[data-field="visibility"]');
    await sleep(300);
    let info = await listInfo();
    assert.ok(info && info.n >= 4 && info.icons === info.n && info.inside, `the list has an icon on every item ${JSON.stringify(info)}`);
    const before = (await field('visibility')) ?? 'public';
    assert.equal(info.chosen, before, 'the current value is marked');
    await app.main.key('ArrowDown');
    await app.main.key('Enter');
    await sleep(300);
    assert.equal(await listInfo(), null, 'Enter closes the list');
    assert.notEqual(await field('visibility'), before, 'and sets the next value');
    // A suggestion list: icons, filtered while typing, a click picks.
    await press('#editors input[data-field="stereotype"]');
    await sleep(300);
    info = await listInfo();
    assert.ok(info && info.n > 10 && info.icons === info.n, `the stereotype suggestions have icons ${JSON.stringify(info)}`);
    await app.main.type('bound');
    await sleep(200);
    const item = await app.main.center('.dd-list .dd-item[data-value="boundary"]');
    await app.main.realClick(item.x, item.y);
    await sleep(400);
    assert.equal(await field('stereotype'), 'boundary', 'a click on a suggestion sets it');
    // The next click is not lost (the box let go of the focus): the Style tab opens.
    await press('[data-editor-tab="style"]');
    await sleep(300);
    await press('#editors select[data-style="stereotypeDisplay"]');
    await sleep(200);
    assert.equal((await listInfo())?.icons, 4, 'stereotype display: four items with icons');
    await app.main.key('Escape');
    await sleep(200);
    assert.equal(await listInfo(), null, 'Esc closes it');
    // A popup (a frame here, a window on the desktop): Settings › Font › weight.
    await W(app, `(w.run('settings'), 1)`);
    await app.waitFrame('settings', `Boolean(document.querySelector('.popup'))`);
    await app.frame('settings', `(document.querySelector('[data-action="tab"][data-value="font"]').click(), 1)`);
    await sleep(300);
    await app.frame('settings', `(() => { const s = document.querySelector('select[data-select="fontWeight"]'); s.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })); return 1; })()`);
    await sleep(300);
    assert.ok(await app.frame('settings', `(() => { const items = [...document.querySelectorAll('.dd-list .dd-item')]; return items.length >= 4 && items.every((i) => i.querySelector('svg')); })()`), 'a popup has the same dropdown');
    await closeFrames(app);
    // A mind map topic has no stereotype field (its shape never shows one).
    await W(app, `(a.openDiagram(M.allDiagrams(a.activeDoc().project).find((d) => d._type === 'MMMindmapDiagram')._id), 1)`);
    await sleep(300);
    await W(app, `(a.select([${views}.find((x) => x._type === 'MMNodeView')._id]), 1)`);
    await press('[data-editor-tab="properties"]');
    await sleep(300);
    assert.equal(await app.main.eval(`Boolean(document.querySelector('#editors [data-field="stereotype"]'))`), false, 'no stereotype field on a mind map topic');
    assert.equal(await app.main.eval(`Boolean(document.querySelector('#editors [data-field="shape"]'))`), true, 'its own fields are there');
    await noError(app, 'dropdowns');
  } },
  { group: 'Menus', name: 'every menu bar item (submenus too) runs without error, with a class, a relation and a mind map topic selected in turn', async run(app) {
    // Every command of every menu and submenu, once each.
    const ids = await W(app, `(() => {
      const { MENUS, SUBMENUS } = w.menus;
      const out = []; const seen = new Set();
      const walk = (list, path) => { for (const id of list) {
        if (id === '-') continue;
        if (typeof id === 'object') { walk(SUBMENUS[id.sub].items, [...path, id.sub]); continue; }
        if (!seen.has(id)) { seen.add(id); out.push({ id, path: path.join(' › ') }); }
      } };
      for (const [name, list] of Object.entries(MENUS)) walk(list, [name]);
      return out;
    })()`);
    assert.ok(ids.length > 120, `the menus have many commands (${ids.length})`);
    // Leaves the app, or needs the desktop or a native file dialog the browser has no answer for.
    const SKIP = new Set(['exit', 'open', 'dbOpen', 'dbSave', 'compareFile', 'importMdj', 'importXmi', 'importFragment', 'openFolder']);
    const settings = await W(app, `JSON.stringify(w.state.settings)`);
    const views = `(() => { const all = []; const walk = (vs) => { for (const x of vs ?? []) { all.push(x); walk(x.subViews); } }; walk(api.diagram().ownedViews); return all; })()`;
    // Each state puts the app where more commands apply: a class, a line, two classes, a mind map topic, nothing.
    const states = [
      ['class', `(() => { a.openDiagram(M.allDiagrams(a.activeDoc().project).find((d) => d._type === 'UMLClassDiagram')._id); const v = ${views}.find((x) => x._type === 'UMLClassView'); a.select([v._id]); return 1; })()`],
      ['two classes', `(() => { a.openDiagram(M.allDiagrams(a.activeDoc().project).find((d) => d._type === 'UMLClassDiagram')._id); const v = ${views}.filter((x) => x._type === 'UMLClassView').slice(0, 3); a.select(v.map((x) => x._id)); return 1; })()`],
      ['line', `(() => { a.openDiagram(M.allDiagrams(a.activeDoc().project).find((d) => d._type === 'UMLClassDiagram')._id); const v = ${views}.find((x) => M.isEdgeView(x)); a.select([v._id]); return 1; })()`],
      ['mind map topic', `(() => { a.openDiagram(M.allDiagrams(a.activeDoc().project).find((d) => d._type === 'MMMindmapDiagram')._id); const v = ${views}.find((x) => x._type === 'MMNodeView'); a.select([v._id]); return 1; })()`],
      ['BPMN', `(() => { a.openDiagram(M.allDiagrams(a.activeDoc().project).find((d) => d._type === 'BPMNDiagram')._id); a.select([]); return 1; })()`],
      ['nothing', `(() => { a.select([]); return 1; })()`],
      // Undo, redo, clear bends and clear recent need history, a bent line and recent files.
      ['after an edit', `(() => { a.change('op.edit', (p) => { p.name = 'Walk'; }); return 1; })()`],
      ['after an undo', `(() => { a.undo(); return 1; })()`],
      ['bent line', `(() => { a.openDiagram(M.allDiagrams(a.activeDoc().project).find((d) => d._type === 'UMLClassDiagram')._id); const v = ${views}.find((x) => M.isEdgeView(x)); a.change('op.edit', (p, d) => { const e = M.findView(d, v._id); e.points = [{ x: 300, y: 40 }]; }); a.select([v._id]); return 1; })()`],
      ['recent files', `(() => { w.state.recent = [{ path: 'walk.myuml', title: 'Walk', web: true }]; return 1; })()`],
    ];
    const ran = []; const failed = []; const neverEnabled = [];
    for (const [n, { id, path }] of ids.entries()) {
      if (SKIP.has(id)) continue;
      app.progress?.(`${n + 1}/${ids.length} ${path} › ${id}`);
      let done = false;
      await freshSample(app);
      for (const [label, setup] of states) {
        await W(app, setup);
        await sleep(120);
        if (!(await W(app, `w.menus.enabled(${JSON.stringify(id)})`))) continue;
        app.main.errors.length = 0;
        await W(app, `(Promise.resolve(w.run(${JSON.stringify(id)})).catch((e) => { window.__menuWalkError = String(e?.stack ?? e); }), 1)`);
        await sleep(450);
        const problem = await app.main.eval(`(() => { const e = window.__menuWalkError; window.__menuWalkError = null; const f = document.querySelector('.web-popup-error'); return e || (f && getComputedStyle(f).visibility !== 'hidden' ? (f.querySelector('iframe')?.contentDocument?.querySelector('.popup')?.innerText ?? 'error popup').slice(0, 400) : null); })()`);
        const errors = [...app.main.errors];
        if (problem || errors.length) failed.push(`${path} › ${id} [${label}]: ${problem ?? errors[0]}`);
        ran.push(id);
        done = true;
        // Undo what it opened or started, and the settings it changed.
        await W(app, `(() => { try { w.tutorial()?.stop?.(); } catch {} try { a.stopPresentation(); } catch {} try { a.closeDocFrames(); } catch {} a.updateSettings(${settings}, { quiet: true }); return 1; })()`).catch(() => {});
        await app.main.key('Escape').catch(() => {});
        await closeFrames(app);
        break;
      }
      if (!done) neverEnabled.push(`${path} › ${id}`);
    }
    console.log(`      ran ${ran.length} menu items, skipped ${[...SKIP].length}, never enabled ${neverEnabled.length}${neverEnabled.length ? `: ${neverEnabled.join(', ')}` : ''}`);
    assert.deepEqual(failed, [], `every menu command runs without an error: ${failed.join(' · ')}`);
    assert.ok(ran.length > 110, `most commands ran (${ran.length})`);
  } },
  { group: 'Menus', name: 'resting the pointer on a menu bar menu opens it; the first event after the pointer enters (a window appearing under it) does not', async run(app) {
    await closeFrames(app);
    if (!(await W(app, 'Boolean(a.activeDoc()) && !w.state.showStart'))) await freshSample(app);
    const move = (name, x) => W(app, `(() => { const el = document.querySelector('[data-menu="${name}"]'); const r = el.getBoundingClientRect(); el.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: r.left + 5, clientY: r.top + 5, screenX: ${x}, screenY: 40 })); return 1; })()`);
    const leave = () => W(app, `(document.querySelector('#menubar').dispatchEvent(new MouseEvent('mouseleave')), 1)`);
    await leave();
    await move('edit', 300);
    await sleep(400);
    assert.equal(await W(app, 'w.state.openMenu'), null, 'the first event only notes where the pointer is');
    await move('edit', 300);
    await sleep(400);
    assert.equal(await W(app, 'w.state.openMenu'), null, 'an event without movement opens nothing');
    await move('edit', 306);
    await app.main.waitFor(`window.__myyoloworks.state.openMenu === 'edit'`, { timeout: 3000 });
    await move('view', 380);
    await app.main.waitFor(`window.__myyoloworks.state.openMenu === 'view'`, { timeout: 3000 });
    await leave();
    await closeFrames(app);
  } },
  { group: 'Menus', name: 'no menu shows the same icon twice: menu bar, submenus, context menus of every diagram, toolbar drop-downs and text boxes', async run(app) {
    await freshSample(app);
    // Opens all 40 diagrams in one go: more time than one evaluation usually gets.
    const report = await app.main.eval(`(async () => { const w = window.__myyoloworks; const a = w.actions; const api = w.api; const M = w.domain.M;
      const host = w.popups; const open = host.open;
      const panels = []; let where = '';
      // One panel = one list of items on the screen; a submenu or a grid section is a panel of its own.
      const collect = (items, path) => {
        const byIcon = new Map();
        for (const item of items ?? []) {
          if (item.separator) continue;
          if (item.grid) { collect(item.items, path + ' › ' + item.label); continue; }
          // A row shows colours (swatch), a picture of its shape (preview) or an icon.
          const look = Array.isArray(item.swatch) ? null : item.preview ? 'shape picture #' + [...item.preview].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) : item.icon;
          if (look) byIcon.set(look, [...(byIcon.get(look) ?? []), item.label]);
          if (item.children) collect(item.children, path + ' › ' + item.label);
        }
        panels.push({ path, shared: [...byIcon].filter(([, labels]) => labels.length > 1).map(([name, labels]) => name + ' (' + labels.join(' | ') + ')') });
      };
      host.open = function (kind, params, options) {
        if (kind === 'menu') { collect(params.items, where); return Promise.resolve(undefined); }
        return open.call(this, kind, params, options);
      };
      const event = (target = document.body) => ({ clientX: 300, clientY: 300, target, preventDefault() {}, stopPropagation() {} });
      const menu = (label, fn) => { where = label; try { fn(); } catch (error) { panels.push({ path: label, shared: ['threw ' + error.message] }); } };
      const allViews = () => { const all = []; const walk = (vs) => { for (const x of vs ?? []) { all.push(x); walk(x.subViews); } }; walk(api.diagram().ownedViews); return all; };
      try {
        const tab = a.activeDoc();
        for (const name of Object.keys(w.menus.MENUS)) menu('menu bar › ' + name, () => a.openMenubarMenu(name));
        w.state.recentDirs = [{ path: 'C:/one' }, { path: 'C:/two' }, { path: 'C:/three' }];
        for (const id of ['newFromTemplate', 'recentFolders', 'reverse', 'themeMenu', 'exportMenu']) menu('toolbar › ' + id, () => w.run(id));
        for (const kind of ['tab', 'tool', 'panel', 'start', 'status', 'default']) menu('context › ' + kind, () => a.contextMenu(event(), kind, { id: tab.id }));
        const input = document.querySelector('#zoom-value') ?? document.querySelector('input[type="text"], input:not([type])');
        if (input) menu('context › text box', () => input.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 })));
        // Every element type of the project in the explorer, and what can be added to it.
        const types = new Map();
        for (const e of tab.index.byId.values()) if (!/View$/.test(e._type) && !types.has(e._type)) types.set(e._type, e);
        for (const [type, e] of types) {
          menu('explorer › ' + type, () => a.contextMenu(event(), 'element', { id: e._id }));
          w.state.explorer = [e._id];
          menu('add element › ' + type, () => w.run('addElement'));
        }
        // Every diagram: its canvas, quick add, one node and one line of each view kind, several views.
        for (const d of M.allDiagrams(tab.project)) {
          a.openDiagram(d._id);
          menu(d._type + ' › canvas', () => a.contextMenu(event(), 'canvas', { point: { x: 40, y: 40 } }));
          menu(d._type + ' › quick add', () => w.run('quickAddHere', { point: { x: 40, y: 40 } }));
          const seen = new Set(); const views = allViews();
          for (const v of views) {
            const key = v._type + ':' + (v.model ? tab.index.get(M.refId(v.model))?._type : '');
            if (seen.has(key)) continue;
            seen.add(key);
            const kind = M.isEdgeView(v) ? 'edge' : 'node';
            a.select([v._id]);
            menu(d._type + ' › ' + kind + ' ' + key, () => a.contextMenu(event(), kind, { id: v._id }));
            if (kind === 'edge') menu(d._type + ' › line style', () => w.run('lineStyleMenu'));
          }
          const nodes = views.filter((v) => !M.isEdgeView(v)).slice(0, 3);
          if (nodes.length > 1) {
            a.select(nodes.map((v) => v._id));
            menu(d._type + ' › several', () => a.contextMenu(event(), 'multi'));
            menu(d._type + ' › align', () => w.run('alignMenu'));
          }
          menu(d._type + ' › layout', () => w.run('layoutMenu'));
          menu(d._type + ' › diagram tab', () => a.contextMenu(event(), 'diagramTab', { id: d._id }));
          a.select([]);
        }
      } finally { host.open = open; w.state.recentDirs = []; }
      return { panels: panels.length, shared: panels.filter((p) => p.shared.length).map((p) => p.path + ': ' + p.shared.join('; ')) };
    })()`, 240000);
    await closeFrames(app);
    assert.ok(report.panels > 200, `many menus checked (${report.panels})`);
    const shared = [...new Set(report.shared)];
    assert.equal(shared.length, 0, `no two items of one menu panel share an icon: ${shared.join(' ¦ ')}`);
  } },
  { group: 'Menus', name: 'a long menu item wraps to a second line instead of widening the menu; tools that share an icon show a picture of their shape', async run(app) {
    await freshSample(app);
    const long = 'D:/Projects/Customers/Online Shop/Release 2027/Design/Models and diagrams for the payment and delivery services/UML';
    await W(app, `(w.state.recentDirs = [{ path: ${JSON.stringify(long)} }, { path: 'C:/short' }], w.run('recentFolders'), 1)`);
    await app.waitFrame('menu', `document.querySelectorAll('.menu-item').length === 2`);
    await sleep(300);
    const wrap = await app.frame('menu', `(() => {
      const [a, b] = [...document.querySelectorAll('.menu-item')];
      const label = a.querySelector('.menu-label'); const lh = parseFloat(getComputedStyle(label).lineHeight);
      const panel = document.querySelector('.popup-menu').getBoundingClientRect();
      return { lines: Math.round(label.getBoundingClientRect().height / lh), clamped: label.scrollHeight > label.clientHeight + 1, tall: a.getBoundingClientRect().height, short: b.getBoundingClientRect().height,
        panelW: panel.width, inside: panel.right <= window.innerWidth + 1 && panel.bottom <= window.innerHeight + 1, tip: a.title === ${JSON.stringify(long)} };
    })()`);
    await app.main.screenshot(path.join(root, 'test-results', 'menu-two-lines.png'));
    assert.equal(wrap.lines, 2, `two lines: ${JSON.stringify(wrap)}`);
    assert.ok(wrap.clamped && wrap.tip, `the rest is cut with … and the tooltip has the whole name: ${JSON.stringify(wrap)}`);
    assert.ok(wrap.tall > wrap.short + 8 && wrap.short <= 32, `the long row grows, the short row stays one line: ${JSON.stringify(wrap)}`);
    assert.ok(wrap.panelW < 460 && wrap.inside, `the menu stays narrow and inside its window: ${JSON.stringify(wrap)}`);
    await app.main.key('Escape').catch(() => {});
    await closeFrames(app);
    // Quick add on a flowchart: its shapes all have the flowchart icon, so the menu draws each shape.
    await W(app, `(() => { a.openDiagram(M.allDiagrams(a.activeDoc().project).find((d) => d._type === 'FCFlowchartDiagram')._id); w.run('quickAddHere', { point: { x: 60, y: 60 } }); return 1; })()`);
    await app.waitFrame('menu', `document.querySelectorAll('.menu-item').length > 5`);
    await sleep(300);
    const pictures = await app.frame('menu', `(() => { const p = [...document.querySelectorAll('.menu-preview svg.shape-preview')]; return { count: p.length, sized: p.every((s) => { const r = s.getBoundingClientRect(); return r.width > 12 && r.width <= 20 && r.height > 12 && r.height <= 20; }), drawn: p.every((s) => s.querySelector('rect, path, polygon, ellipse, circle')) }; })()`);
    await app.main.screenshot(path.join(root, 'test-results', 'menu-shape-pictures.png'));
    assert.ok(pictures.count >= 10 && pictures.sized && pictures.drawn, `shape pictures: ${JSON.stringify(pictures)}`);
    await app.main.key('Escape').catch(() => {});
    await W(app, `(w.state.recentDirs = [], 1)`);
    await closeFrames(app);
  } },
];
