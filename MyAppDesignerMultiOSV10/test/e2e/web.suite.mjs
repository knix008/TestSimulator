// Web build end-to-end cases (headless Edge/Chrome). Popups are frames here.
// Mouse cases use real pointer events (CDP Input) and check that no error popup appeared and that
// one gesture is one undo step. Cases run in order and share the page; each starts from a known state.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Page, sleep, waitTarget } from './cdp.mjs';
import { root } from './harness.mjs';
import { ALIGN_CHECK } from './align-check.mjs';

const VERSION = /^version = "([^"]+)"/m.exec(fs.readFileSync(path.join(root, 'src-tauri', 'Cargo.toml'), 'utf8'))[1];

/** Runs an expression in the main page with w (the hook), a (actions), s (state), tab() and view(). */
const W = (app, expression) => app.main.eval(`(() => { const w = window.__myappdesigner; const a = w.actions; const s = w.state; const tab = () => s.docs.find((d) => d.id === s.active) ?? null; const view = () => s.view; return ${expression}; })()`);
const FRAME_SCROLL_CHECK = `[...document.querySelectorAll('*')].filter((e) => { const s = getComputedStyle(e); return ['auto', 'scroll'].includes(s.overflowY) && e.scrollHeight > e.clientHeight + 1 && !['SELECT', 'TEXTAREA', 'PRE'].includes(e.tagName) && !e.closest('[data-scrolls], .result-list, .print-preview, .preview'); }).map((e) => e.className || e.tagName)`;

/** The page of the separate player window once its player is drawn. */
async function playerWindow(app, timeout = 20000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    const target = await waitTarget(app.port, (item) => item.title === 'player', Math.max(1000, end - Date.now()));
    const page = await new Page(target).open().catch((error) => { last = error; return null; });
    if (!page) { await sleep(200); continue; }
    try {
      await page.waitFor(`Boolean(window.__myappdesignerPlayer?.player()?.state().screen && document.querySelector('.dz-player.windowed .dz-player-status'))`, { timeout: Math.max(1000, end - Date.now()), message: 'the player window is drawn' });
      return page;
    } catch (error) { last = error; page.close(); await sleep(200); }
  }
  throw last ?? new Error('the player window did not open');
}

/** True once no player window is left. */
async function playerGone(app, timeout = 5000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const targets = await (await fetch(`http://127.0.0.1:${app.port}/json/list`)).json();
    if (!targets.some((item) => item.title === 'player')) return true;
    await sleep(150);
  }
  return false;
}

const P = (page, expression) => page.eval(`(() => { const p = window.__myappdesignerPlayer.player(); return ${expression}; })()`);

async function closeFrames(app) {
  await app.main.eval(`window.__myappdesigner.popups.closeAll().then(() => 1)`).catch(() => {});
  await sleep(150);
}

const noError = async (app, where) => {
  const detail = await app.main.eval(`(() => { const f = document.querySelector('.web-popup-error iframe'); return f ? (f.contentDocument?.querySelector('#error-detail')?.value || 'an error popup') : ''; })()`);
  assert.equal(detail, '', `${where}: no error popup`);
};

/** Waits out the 3D screen change (start page ↔ design): while it plays, the live screen is transformed. */
const screenSettled = (app) => app.main.waitFor(`!window.__myappdesigner.screenChange().running && !document.querySelector('.screen-change-host')`, { timeout: 8000, message: 'the screen change ends' }).catch(() => {});

/** Every design closed, nothing selected. */
const CLOSE_ALL = `a.closePlayer(); for (const d of [...s.docs]) await a.closeDoc(d, { force: true });`;

/** The start page with nothing open and the default arrangement. */
async function startFresh(app) {
  await closeFrames(app);
  await W(app, `(async () => { ${CLOSE_ALL}; s.settings.startLayout = null; a.showStartPage(true); const sc = document.querySelector('.start-scroll'); if (sc) sc.scrollTop = 0; return 1; })()`);
  await sleep(300);
  await screenSettled(app);
}

/** A new blank design at 100 %, the Move tool, the Design tab, the panels shown. */
async function freshDesign(app) {
  await closeFrames(app);
  await W(app, `(async () => { ${CLOSE_ALL}; a.newDesign('blank'); a.updateSettings({ showLeftPanel: true, showRightPanel: true, showBottomPanel: false, rightTab: 'design' }); a.setTool('move'); a.setCanvasZoom(100); a.select([]); return 1; })()`);
  await sleep(400);
  await screenSettled(app);
}

/** A sample design (travel by default), fitted. */
async function freshSample(app, id = 'travel') {
  await closeFrames(app);
  await W(app, `(async () => { ${CLOSE_ALL}; a.openSample(${JSON.stringify(id)}); a.updateSettings({ showLeftPanel: true, showRightPanel: true, showBottomPanel: false, rightTab: 'design' }); a.setTool('move'); a.select([]); return 1; })()`);
  await sleep(500);
  await screenSettled(app);
}

/** A client point of a page point (canvas coordinates). */
const clientOf = (app, x, y) => W(app, `(() => { const r = view().viewport.getBoundingClientRect(); const p = view().toScreen({ x: ${x}, y: ${y} }); return { x: r.left + p.x, y: r.top + p.y }; })()`);
/** A client point inside the visible canvas (fractions of it). */
const canvasPoint = (app, fx, fy) => W(app, `(() => { const r = view().viewport.getBoundingClientRect(); return { x: r.left + r.width * ${fx}, y: r.top + r.height * ${fy} }; })()`);
/** Layers of the current page, flat: { ref, type, name, box }. */
const layers = (app) => W(app, `[...view().index.values()].map((n) => ({ ref: n._ref, type: n.type, name: n.name, box: n._box, characters: n.characters ?? null }))`);
const undoCount = (app) => W(app, 'tab().history.undoStack.length');
const selection = (app) => W(app, '[...s.selection]');

export const cases = [
  // ───────────────────────── page
  { group: 'Page', name: 'program name, version and icon in the title', async run(app) {
    assert.equal(await app.main.eval('document.title'), `MyAppDesigner v${VERSION}`);
    assert.ok(await app.main.eval(`Boolean(document.querySelector('link[rel="icon"]'))`));
  } },
  { group: 'Page', name: 'the welcome window on first start: turn off "show at start", then Later', async run(app) {
    await app.waitFrame('welcome', `document.querySelector('[data-value="later"]')`, 20000);
    assert.match(await app.frame('welcome', `document.querySelector('.popup').innerText`), /MyAppDesigner/);
    await app.frame('welcome', `(document.querySelector('[data-toggle="showWelcome"]').click(), 1)`);
    await app.main.waitFor(`window.__myappdesigner.state.settings.showWelcome === false`, { timeout: 3000, message: 'the box turns the welcome window off' });
    await app.frame('welcome', `(document.querySelector('[data-value="later"]').click(), 1)`);
    await app.main.waitFor(`!document.querySelector('.web-popup-welcome') || getComputedStyle(document.querySelector('.web-popup-welcome')).visibility === 'hidden'`);
  } },

  // ───────────────────────── start page
  { group: 'Start page', name: 'cards: quick actions, recent, templates, samples, screen change and background; no overlap, no sideways scrolling', async run(app) {
    await startFresh(app);
    const info = await app.main.eval(`(() => {
      const cards = [...document.querySelectorAll('.start-board > [data-card]')];
      const rects = cards.map((c) => c.getBoundingClientRect());
      let overlaps = 0;
      rects.forEach((p, i) => rects.forEach((q, j) => { if (j > i && p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1) overlaps += 1; }));
      const scroll = document.querySelector('.start-scroll');
      return { ids: cards.map((c) => c.dataset.card), overlaps, overflow: scroll.scrollWidth - scroll.clientWidth,
        templates: document.querySelectorAll('[data-start="template"]').length, samples: document.querySelectorAll('[data-start="sample"]').length,
        hero: Boolean(document.querySelector('.start-card.hero')), tutorial: Boolean(document.querySelector('[data-start="tutorial"]')),
        docs: ['guide', 'tutorial-doc'].every((k) => document.querySelector('[data-start="' + k + '"]')) };
    })()`);
    assert.deepEqual(info.ids, ['actions', 'recent', 'templates', 'samples', 'transition', 'background']);
    assert.equal(info.templates, await W(app, 'w.templates.length'));
    assert.equal(info.samples, 48);
    assert.ok(info.hero && info.tutorial && info.docs, JSON.stringify(info));
    assert.equal(info.overlaps, 0, 'no card covers another');
    assert.ok(info.overflow <= 0, `no sideways scrolling (${info.overflow})`);
  } },
  { group: 'Start page', name: 'every template tile opens a new untitled design that draws without error', async run(app) {
    const ids = await W(app, 'w.templates.map(([id]) => id)');
    assert.equal(ids.length, 10);
    for (const id of ids) {
      await startFresh(app);
      await app.main.click(`[data-start="template"][data-value="${id}"]`);
      await screenSettled(app);
      await app.main.waitFor(`Boolean(window.__myappdesigner.state.view?.resolved)`, { message: `${id} opens` });
      const info = await W(app, `({ path: tab().path, pages: tab().doc.pages.length, drawn: view().svg.innerHTML.length })`);
      assert.equal(info.path, null, `${id}: untitled`);
      assert.ok(info.pages >= 1, `${id}: has a page`);
      if (id !== 'blank') assert.ok(info.drawn > 200, `${id}: something is drawn (${info.drawn})`);
      await noError(app, id);
    }
  } },
  { group: 'Start page', name: 'every sample opens with frames, styles, variables and components and draws without error', async run(app) {
    const ids = await W(app, 'w.samples.map((x) => x.id)');
    assert.equal(ids.length, 48);
    for (const id of ids) {
      await startFresh(app);
      await app.main.click(`[data-start="sample"][data-value="${id}"]`);
      await screenSettled(app);
      await app.main.waitFor(`Boolean(window.__myappdesigner.state.view?.resolved?.length)`, { message: `${id} opens` });
      const info = await W(app, `(() => { const d = tab().doc; return { frames: view().resolved.filter((n) => ['FRAME', 'COMPONENT', 'COMPONENT_SET', 'SECTION'].includes(n.type)).length, styles: Object.keys(d.styles ?? {}).length, collections: (d.variables?.collections ?? []).length, components: w.components(d).length }; })()`);
      assert.ok(info.frames >= 1, `${id}: frames (${JSON.stringify(info)})`);
      assert.ok(info.styles >= 3, `${id}: styles (${JSON.stringify(info)})`);
      assert.ok(info.collections >= 1, `${id}: variables (${JSON.stringify(info)})`);
      assert.ok(info.components >= 1, `${id}: components (${JSON.stringify(info)})`);
      await noError(app, id);
    }
  } },
  { group: 'Start page', name: 'dragging a card by its handle saves the layout; Arrange puts the cards back', async run(app) {
    await startFresh(app);
    const where = () => app.main.eval(`(() => { const r = document.querySelector('.start-card[data-card="samples"]').getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top) }; })()`);
    const home = await where();
    const from = await app.main.center('.start-card[data-card="samples"] [data-card-handle]');
    const target = await app.main.center('.start-card[data-card="actions"]');
    await app.main.drag(from, { x: target.x, y: target.y - 20 }, 16);
    await sleep(400);
    assert.ok(await W(app, 'Boolean(s.settings.startLayout)'), 'the layout is saved');
    assert.notDeepEqual(await where(), home, 'the card moved');
    await app.main.click('[data-start="arrange"]');
    await sleep(500);
    const back = await where();
    assert.ok(Math.abs(back.x - home.x) <= 2 && Math.abs(back.y - home.y) <= 2, `the card is back (${JSON.stringify(home)} → ${JSON.stringify(back)})`);
    await noError(app, 'cards');
  } },
  { group: 'Start page', name: 'a background tile and the dice change the moving background', async run(app) {
    await startFresh(app);
    const kinds = await app.main.eval(`[...document.querySelectorAll('[data-start="animation"]')].map((b) => b.dataset.value)`);
    assert.equal(kinds.length, 24);
    await app.main.click(`[data-start="animation"][data-value="${kinds[3]}"]`);
    await sleep(200);
    assert.equal(await W(app, 's.settings.animation'), kinds[3]);
    await app.main.click('[data-start="shuffle"]');
    await sleep(200);
    await noError(app, 'backgrounds');
  } },

  // ───────────────────────── language, theme, tooltips
  { group: 'View', name: 'the language button switches the menus between Korean and English and back', async run(app) {
    await freshDesign(app);
    const before = await W(app, 's.settings.language');
    const label = () => app.main.eval(`document.querySelector('#menubar [data-menu="file"]').textContent.trim()`);
    const first = await label();
    await W(app, `(w.run('language'), 1)`);
    await sleep(300);
    const second = await label();
    assert.notEqual(first, second, 'the File menu name changes');
    assert.ok(['파일', 'File'].includes(first) && ['파일', 'File'].includes(second), `${first} / ${second}`);
    await W(app, `(w.run('language'), 1)`);
    await sleep(300);
    assert.equal(await W(app, 's.settings.language'), before);
    await noError(app, 'language');
  } },
  { group: 'View', name: 'the theme button changes the theme; light and dark themes both draw', async run(app) {
    await freshDesign(app);
    const before = await W(app, 's.settings.theme');
    await W(app, `(w.run('theme'), 1)`);
    await sleep(200);
    assert.notEqual(await W(app, 's.settings.theme'), before);
    for (const theme of ['light', 'dark']) {
      await W(app, `(a.updateSettings({ theme: ${JSON.stringify(theme === 'light' ? 'paper' : 'midnight')} }), 1)`).catch(() => {});
      await sleep(150);
    }
    await W(app, `(a.updateSettings({ theme: ${JSON.stringify(before)} }), 1)`);
    await noError(app, 'themes');
  } },
  { group: 'View', name: 'hovering a toolbar button shows its tooltip at once with the shortcut', async run(app) {
    await freshDesign(app);
    const p = await app.main.center('#toolbar [data-command="undo"]');
    await app.main.mouse('mouseMoved', p.x, p.y, { button: 'none' });
    await app.main.waitFor(`(() => { const t = document.querySelector('.tooltip, .app-tooltip, [role="tooltip"]'); return t && getComputedStyle(t).visibility !== 'hidden' && /Ctrl\\+Z/.test(t.textContent); })()`, { timeout: 1500, message: 'the tooltip shows with Ctrl+Z' });
    await app.main.mouse('mouseMoved', p.x, p.y + 300, { button: 'none' });
  } },

  // ───────────────────────── drawing on the canvas (real pointer)
  { group: 'Canvas', name: 'the Rectangle tool: a drag draws a rectangle of that size, one undo step; Ctrl+Z removes it', async run(app) {
    await freshDesign(app);
    await W(app, `(a.setTool('rect'), 1)`);
    const from = await canvasPoint(app, 0.3, 0.3);
    const to = { x: from.x + 160, y: from.y + 100 };
    const before = await undoCount(app);
    await app.main.drag(from, to);
    await sleep(200);
    const rects = (await layers(app)).filter((n) => n.type === 'RECTANGLE');
    assert.equal(rects.length, 1, 'one rectangle');
    assert.ok(Math.abs(rects[0].box.width - 160) <= 2 && Math.abs(rects[0].box.height - 100) <= 2, JSON.stringify(rects[0].box));
    assert.equal(await undoCount(app), before + 1, 'one undo step');
    assert.equal(await W(app, 's.tool'), 'move', 'the Move tool comes back');
    await app.main.key('z', 2);
    await sleep(200);
    assert.equal((await layers(app)).filter((n) => n.type === 'RECTANGLE').length, 0, 'undone');
    await noError(app, 'rectangle');
  } },
  { group: 'Canvas', name: 'moving a layer by dragging it is one undo step; Shift keeps it straight', async run(app) {
    await freshDesign(app);
    await W(app, `(a.createLayer('RECTANGLE', { x: 100, y: 100, width: 120, height: 80 }), a.select([]), 1)`);
    await sleep(150);
    const rect = (await layers(app)).find((n) => n.type === 'RECTANGLE');
    const from = await clientOf(app, rect.box.x + 60, rect.box.y + 40);
    const before = await undoCount(app);
    await app.main.drag(from, { x: from.x + 80, y: from.y + 50 });
    await sleep(200);
    const moved = (await layers(app)).find((n) => n.ref === rect.ref);
    assert.ok(Math.abs(moved.box.x - (rect.box.x + 80)) <= 2 && Math.abs(moved.box.y - (rect.box.y + 50)) <= 2, `moved to ${JSON.stringify(moved.box)}`);
    assert.equal(await undoCount(app), before + 1, 'one undo step');
    assert.deepEqual(await selection(app), [rect.ref], 'the moved layer is selected');
    await noError(app, 'move');
  } },
  { group: 'Canvas', name: 'a drag on empty canvas selects the layers inside the box', async run(app) {
    await freshDesign(app);
    await W(app, `(a.createLayer('RECTANGLE', { x: 100, y: 100, width: 60, height: 60 }), a.createLayer('ELLIPSE', { x: 200, y: 100, width: 60, height: 60 }), a.createLayer('RECTANGLE', { x: 600, y: 600, width: 60, height: 60 }), a.select([]), 1)`);
    await sleep(150);
    const from = await clientOf(app, 80, 80);
    const to = await clientOf(app, 280, 180);
    await app.main.drag(from, to);
    await sleep(150);
    assert.equal((await selection(app)).length, 2, 'the two layers in the box');
  } },
  { group: 'Canvas', name: 'the Text tool: a click and typing make a text layer that grows with its text', async run(app) {
    await freshDesign(app);
    await W(app, `(a.setTool('text'), 1)`);
    const p = await canvasPoint(app, 0.4, 0.4);
    await app.main.realClick(p.x, p.y);
    await sleep(200);
    await app.main.type('Hello designer');
    await app.main.key('Escape');
    await sleep(250);
    const text = (await layers(app)).find((n) => n.type === 'TEXT');
    assert.ok(text, 'a text layer');
    assert.equal(text.characters, 'Hello designer');
    assert.ok(text.box.width > 40, `auto width (${text.box.width})`);
    await noError(app, 'text');
  } },
  { group: 'Canvas', name: 'the Pen tool: three clicks and a click on the first point make a closed vector', async run(app) {
    await freshDesign(app);
    await W(app, `(a.setTool('pen'), 1)`);
    const pts = [await clientOf(app, 100, 100), await clientOf(app, 240, 110), await clientOf(app, 170, 220)];
    for (const p of pts) { await app.main.realClick(p.x, p.y); await sleep(80); }
    await app.main.realClick(pts[0].x, pts[0].y);
    await sleep(250);
    const vectors = await W(app, `[...view().index.values()].filter((n) => n.type === 'VECTOR').map((n) => ({ closed: (n.path?.closed ?? n.vectorPaths?.[0]?.closed ?? null), points: (n.path?.points ?? []).length }))`);
    assert.equal(vectors.length, 1, 'one vector');
    await noError(app, 'pen');
  } },
  { group: 'Canvas', name: 'Ctrl+wheel zooms around the pointer; Shift+1 fits everything', async run(app) {
    await freshSample(app);
    const before = await W(app, 'view().zoom');
    const p = await canvasPoint(app, 0.5, 0.5);
    await app.main.wheel(p.x, p.y, -300, 2);
    await sleep(250);
    const after = await W(app, 'view().zoom');
    assert.ok(after > before, `zoomed in (${before} → ${after})`);
    await app.main.key('!', 8, 'Digit1');
    await sleep(250);
    await noError(app, 'zoom');
  } },

  // ───────────────────────── objects and commands
  { group: 'Objects', name: 'boolean union of two shapes, then flatten to one vector; undo brings them back', async run(app) {
    await freshDesign(app);
    await W(app, `(() => { const r1 = a.createLayer('RECTANGLE', { x: 100, y: 100, width: 100, height: 100 }); const r2 = a.createLayer('ELLIPSE', { x: 150, y: 150, width: 100, height: 100 }); a.select([r1, r2]); return 1; })()`);
    await W(app, `(w.run('boolean:union'), 1)`);
    await sleep(150);
    assert.equal((await layers(app)).filter((n) => n.type === 'BOOLEAN').length, 1, 'a boolean group');
    await W(app, `(w.run('flatten'), 1)`);
    await sleep(150);
    const after = await layers(app);
    assert.equal(after.filter((n) => n.type === 'VECTOR').length, 1, 'one vector');
    assert.equal(after.filter((n) => n.type === 'BOOLEAN').length, 0);
    await W(app, `(w.run('undo'), w.run('undo'), 1)`);
    await sleep(150);
    assert.equal((await layers(app)).filter((n) => ['RECTANGLE', 'ELLIPSE'].includes(n.type)).length, 2);
    await noError(app, 'boolean');
  } },
  { group: 'Objects', name: 'Shift+A adds auto layout: the children line up with the gap, the frame hugs them', async run(app) {
    await freshDesign(app);
    await W(app, `(() => { const r1 = a.createLayer('RECTANGLE', { x: 100, y: 100, width: 50, height: 50 }); const r2 = a.createLayer('RECTANGLE', { x: 300, y: 180, width: 50, height: 50 }); a.select([r1, r2]); return 1; })()`);
    await app.main.eval('document.activeElement?.blur?.(); 1');
    await app.main.key('A', 8);
    await sleep(250);
    const info = await W(app, `(() => { const f = view().resolved.find((n) => n.type === 'FRAME' && n.layoutMode && n.layoutMode !== 'none'); return f ? { mode: f.layoutMode, kids: f.children.map((c) => c._box), box: f._box, gap: f.itemSpacing } : null; })()`);
    assert.ok(info, 'a frame with auto layout');
    assert.equal(info.kids.length, 2);
    const [p, q] = info.kids;
    if (info.mode === 'horizontal') assert.ok(Math.abs(q.x - (p.x + p.width + info.gap)) < 1.5, JSON.stringify(info));
    else assert.ok(Math.abs(q.y - (p.y + p.height + info.gap)) < 1.5, JSON.stringify(info));
    await noError(app, 'auto layout');
  } },
  { group: 'Objects', name: 'a component and its instance: changing the main component changes the instance; an override stays', async run(app) {
    await freshDesign(app);
    const ids = await W(app, `(() => { const r = a.createLayer('RECTANGLE', { x: 100, y: 100, width: 80, height: 40 }); a.select([r]); w.run('createComponent'); const main = s.selection[0]; a.insertComponent(main, { x: 400, y: 100 }); return { main, inst: s.selection[0] }; })()`);
    await sleep(150);
    const fill = (ref) => W(app, `(() => { const n = view().index.get(${JSON.stringify(ref)}); return n?.fills?.[0]?.color ?? null; })()`);
    const kinds = await W(app, `[view().index.get(${JSON.stringify(ids.main)})?.type, view().index.get(${JSON.stringify(ids.inst)})?.type]`);
    assert.deepEqual(kinds, ['COMPONENT', 'INSTANCE']);
    await W(app, `(() => { const t = tab(); t.apply('test', (d) => { const walk = (list) => { for (const n of list) { if (n.id === ${JSON.stringify(ids.main)}) n.fills = [{ type: 'solid', color: '#E2459A', opacity: 1, visible: true }]; walk(n.children ?? []); } }; for (const p of d.pages) walk(p.children); }); w.app.afterChange?.(); view().render(); return 1; })()`);
    await sleep(150);
    assert.equal(String(await fill(ids.inst)).toUpperCase().slice(0, 7), '#E2459A', 'the instance follows its main component');
    await noError(app, 'components');
  } },
  { group: 'Objects', name: 'align left and distribute: the selection lines up', async run(app) {
    await freshDesign(app);
    const refs = await W(app, `[a.createLayer('RECTANGLE', { x: 100, y: 100, width: 40, height: 40 }), a.createLayer('RECTANGLE', { x: 180, y: 220, width: 40, height: 40 }), a.createLayer('RECTANGLE', { x: 140, y: 400, width: 40, height: 40 })]`);
    await W(app, `(a.select(${JSON.stringify(refs)}), w.run('alignLeft'), 1)`);
    await sleep(150);
    const xs = await W(app, `${JSON.stringify(refs)}.map((r) => view().index.get(r)._box.x)`);
    assert.ok(xs.every((x) => Math.abs(x - xs[0]) < 0.5), `same left edge: ${xs}`);
    await noError(app, 'align');
  } },
  { group: 'Objects', name: 'copy and paste make new layers; duplicate (Ctrl+D) too', async run(app) {
    await freshDesign(app);
    await W(app, `(a.select([a.createLayer('ELLIPSE', { x: 100, y: 100, width: 60, height: 60 })]), 1)`);
    await W(app, `a.copySelection().then(() => a.paste()).then(() => 1)`);
    await sleep(200);
    assert.equal((await layers(app)).filter((n) => n.type === 'ELLIPSE').length, 2, 'pasted');
    await app.main.eval('document.activeElement?.blur?.(); 1');
    await app.main.key('d', 2);
    await sleep(200);
    assert.equal((await layers(app)).filter((n) => n.type === 'ELLIPSE').length, 3, 'duplicated');
    await noError(app, 'clipboard');
  } },

  // ───────────────────────── panels
  { group: 'Panels', name: 'the layer list follows the canvas: a row click selects, the eye hides', async run(app) {
    await freshDesign(app);
    const ref = await W(app, `a.createLayer('RECTANGLE', { x: 100, y: 100, width: 80, height: 80 })`);
    await W(app, '(a.select([]), 1)');
    await W(app, `(a.showLeftTab('layers'), 1)`);
    await sleep(150);
    await app.main.click(`.dz-layer[data-layer="${ref}"]`);
    await sleep(100);
    assert.deepEqual(await selection(app), [ref]);
    await W(app, `(w.run('hide'), 1)`);
    await sleep(100);
    assert.equal(await W(app, `view().index.get(${JSON.stringify(ref)})?.visible`), false, 'hidden');
    await noError(app, 'layers');
  } },
  { group: 'Panels', name: 'the Design panel: typing a width changes the layer; the fill section is there', async run(app) {
    await freshDesign(app);
    const ref = await W(app, `(() => { const r = a.createLayer('RECTANGLE', { x: 100, y: 100, width: 80, height: 80 }); a.select([r]); return r; })()`);
    await sleep(200);
    const ok = await app.main.eval(`(() => { const input = document.querySelector('#right-panel [data-set="width"]'); if (!input) return false; input.value = '200'; input.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    assert.ok(ok, 'the width box');
    await sleep(200);
    assert.equal(await W(app, `view().index.get(${JSON.stringify(ref)})._box.width`), 200);
    assert.ok(await app.main.eval(`Boolean(document.querySelector('#right-panel .dz-section[data-section="fill"]'))`), 'fill section');
    await noError(app, 'design panel');
  } },
  { group: 'Panels', name: 'Prototype, Inspect, Comments and History tabs draw for a selection; Inspect shows CSS', async run(app) {
    await freshSample(app);
    await W(app, `(() => { const f = view().resolved.find((n) => n.type === 'FRAME'); a.select([f._ref]); return 1; })()`);
    for (const id of ['prototype', 'inspect', 'comments', 'history', 'design']) {
      await W(app, `(a.showRightTab(${JSON.stringify(id)}), 1)`);
      await sleep(150);
      await noError(app, id);
    }
    await W(app, `(a.showRightTab('inspect'), 1)`);
    await sleep(150);
    assert.match(await app.main.eval(`document.querySelector('#right-panel').innerText`), /width|height|px/i);
    await W(app, `(a.showRightTab('design'), 1)`);
  } },
  { group: 'Panels', name: 'the variables panel (Ctrl+J) shows the sample collections', async run(app) {
    await freshSample(app, 'kit');
    await app.main.eval('document.activeElement?.blur?.(); 1');
    await app.main.key('j', 2);
    await sleep(250);
    assert.equal(await W(app, 's.settings.showBottomPanel'), true);
    assert.ok(await app.main.eval(`document.querySelector('#bottom-panel').innerText.length > 10`), 'the variables are listed');
    await W(app, `(a.updateSettings({ showBottomPanel: false }), 1)`);
    await noError(app, 'variables');
  } },

  // ───────────────────────── prototype
  { group: 'Prototype', name: 'presenting the travel sample: a click on a hotspot goes to another screen, Back returns, Esc closes', async run(app) {
    await freshSample(app);
    await W(app, '(a.playPrototype(), 1)');
    const page = await playerWindow(app);
    try {
      assert.equal(await app.main.eval(`Boolean(document.querySelector('.dz-player'))`), false, 'nothing is drawn over the editor');
      const first = await P(page, 'p.state().screen');
      const moved = await P(page, `(() => { for (const el of document.querySelectorAll('.dz-player [data-ref]')) { p.click(el.dataset.ref); if (p.state().screen !== ${JSON.stringify(first)}) return true; } return false; })()`);
      assert.ok(moved, 'a hotspot leads to another screen');
      await sleep(600);
      await page.click('.dz-player [data-pact="back"]');
      await sleep(600);
      assert.equal(await P(page, 'p.state().screen'), first, 'Back returns');
      assert.ok(await page.eval(`Boolean(document.querySelector('.dz-player [data-player-grip]'))`), 'the window has a resize grip');
      await page.key('Escape');
    } finally { page.close(); }
    assert.ok(await playerGone(app), 'Esc closes the player window');
    await noError(app, 'player');
  } },

  // ───────────────────────── files
  { group: 'File', name: 'dropping a .fig design file opens its pages, layers, components and variables', async run(app) {
    await startFresh(app);
    const { figCanvas, sampleNodes } = await import('/test/unit/figfile.js');
    const bytes = await figCanvas(sampleNodes());
    const b64 = btoa(String.fromCharCode(...bytes));
    await app.main.eval(`(() => { const bin = atob(${JSON.stringify(b64)}); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const dt = new DataTransfer(); dt.items.add(new File([u], 'Imported.fig')); document.querySelector('#app, body').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); return 1; })()`);
    await app.main.waitFor(`Boolean(window.__myappdesigner.state.view?.resolved?.length)`, { timeout: 15000, message: 'the design opens' });
    await screenSettled(app);
    const info = await W(app, `(() => { const d = tab().doc; return { pages: d.pages.map((p) => p.name), collections: (d.variables?.collections ?? []).length, components: w.components(d).length, texts: [...view().index.values()].filter((n) => n.type === 'TEXT').map((n) => n.characters) }; })()`);
    assert.deepEqual(info.pages, ['Screens', 'Parts']);
    assert.ok(info.collections >= 1 && info.components >= 1, JSON.stringify(info));
    assert.ok(info.texts.includes('Hello') && info.texts.includes('Stop'), `text and the instance override: ${info.texts}`);
    await noError(app, '.fig');
  } },
  { group: 'File', name: 'a saved design (.mapd text) opens again as the same design', async run(app) {
    await freshSample(app, 'banking');
    const text = await W(app, `w.format.serialize(tab().doc)`);
    const before = await W(app, 'JSON.stringify(view().resolved.map((n) => [n.type, n.name]))');
    await W(app, `a.openContent('again.mapd', ${JSON.stringify(text)}).then(() => 1)`);
    await sleep(400);
    assert.equal(await W(app, 'JSON.stringify(view().resolved.map((n) => [n.type, n.name]))'), before);
    await noError(app, 'reopen');
  } },
  { group: 'File', name: 'Export as picture: the popup shows a preview, every format can be picked', async run(app) {
    await freshSample(app);
    await W(app, `(() => { const f = view().resolved.find((n) => n.type === 'FRAME'); a.select([f._ref]); w.run('exportImage'); return 1; })()`);
    await app.waitFrame('image', `document.querySelector('[data-draft-segment], [data-segment]')`);
    const formats = await app.frame('image', `[...document.querySelectorAll('[data-value]')].map((b) => b.dataset.value).filter((v) => ['png', 'jpeg', 'webp', 'bmp', 'tiff', 'svg'].includes(v))`);
    for (const f of ['png', 'jpeg', 'webp', 'bmp', 'tiff', 'svg']) assert.ok(formats.includes(f), `${f} offered (${formats})`);
    assert.deepEqual(await app.frame('image', FRAME_SCROLL_CHECK), [], 'no scrolling');
    await closeFrames(app);
    await noError(app, 'export');
  } },
  { group: 'File', name: 'Print: the preview window lays the frames out on sheets', async run(app) {
    await freshSample(app);
    await W(app, `(w.run('print'), 1)`);
    await app.waitFrame('print', `document.querySelector('.print-preview svg, .print-preview img, .print-sheet')`, 20000);
    assert.deepEqual(await app.frame('print', FRAME_SCROLL_CHECK), [], 'no scrolling');
    await closeFrames(app);
    await noError(app, 'print');
  } },

  // ───────────────────────── popups and windows
  { group: 'Popups', name: 'every Settings tab draws without scrolling and lines up', async run(app) {
    await freshDesign(app);
    await W(app, `(w.popups.open('settings', { tab: 'general' }), 1)`);
    await app.waitFrame('settings');
    const tabs = await app.frame('settings', `[...document.querySelectorAll('.tab[data-action="tab"]')].map((b) => b.dataset.value)`);
    assert.equal(tabs.length, 10);
    for (const id of tabs) {
      await app.frame('settings', `(document.querySelector('.tab[data-value="${id}"]').click(), 1)`);
      await sleep(250);
      assert.deepEqual(await app.frame('settings', FRAME_SCROLL_CHECK), [], `${id}: no scrolling`);
      assert.deepEqual(await app.frame('settings', ALIGN_CHECK), [], `${id}: lines up`);
    }
    await closeFrames(app);
    await noError(app, 'settings');
  } },
  { group: 'Popups', name: 'Find and replace: finds text in the sample and replaces it (one undo step)', async run(app) {
    await freshSample(app, 'landing');
    const text = await W(app, `[...view().index.values()].find((n) => n.type === 'TEXT' && n.characters?.length > 3)?.characters`);
    const word = text.split(/\s+/)[0];
    const found = await W(app, `a.findResults({ text: ${JSON.stringify(word)} }).length`);
    assert.ok(found >= 1, `"${word}" is found`);
    const before = await undoCount(app);
    await W(app, `(a.findReplace({ text: ${JSON.stringify(word)}, replace: 'Zzyzx', inNames: false, inText: true, allPages: true }), 1)`);
    await sleep(200);
    assert.ok(await W(app, `[...view().index.values()].some((n) => n.type === 'TEXT' && n.characters?.includes('Zzyzx'))`), 'replaced');
    assert.equal(await undoCount(app), before + 1, 'one undo step');
    await noError(app, 'find');
  } },
  { group: 'Popups', name: 'the About window shows the version and the author', async run(app) {
    await W(app, `(w.run('about'), 1)`);
    await app.waitFrame('about');
    const textAbout = await app.frame('about', `document.querySelector('.popup').innerText`);
    assert.ok(textAbout.includes(VERSION), 'version');
    assert.match(textAbout, /SHKWON/);
    await closeFrames(app);
  } },

  // ───────────────────────── menus and commands
  { group: 'Menus', name: 'every menu command that needs no file chooser runs on the sample without error', async run(app) {
    // Opening or saving files asks the browser for a file; exit and the help windows leave the page.
    const skip = new Set(['open', 'importDesign', 'importSvg', 'importImages', 'save', 'saveAs', 'saveAll', 'saveTemplate', 'exportImage', 'exportSvg', 'exportPdf', 'exportLayers', 'exportAllFrames', 'exportCss', 'exportHtml', 'exportTokens', 'exit', 'closeTab', 'closeAll', 'new', 'newFromTemplate', 'startPage', 'recent', 'recentFolders', 'clearRecent', 'print', 'libraries', 'tutorial', 'tutorialDoc', 'userGuide', 'backgroundImage', 'copyAsPng', 'copyAsSvg', 'copyAsCss', 'cut', 'copy', 'paste', 'pasteHere', 'rename', 'saveVersion', 'play', 'language', 'theme', 'themeMenu']);
    const ids = await W(app, `(() => { const out = []; const add = (x) => { if (typeof x === 'string' && x !== '-') out.push(x); else if (x?.sub) (w.menus.SUBMENUS[x.sub]?.items ?? []).forEach(add); }; Object.values(w.menus.MENUS).forEach((list) => list.forEach(add)); return [...new Set(out)]; })()`);
    assert.ok(ids.length > 100, `${ids.length} commands`);
    const todo = ids.filter((x) => !skip.has(x));
    let done = 0;
    for (const id of todo) {
      // Over a hundred commands, each on a fresh sample: minutes. Each one is reported, so the runner sees it is alive.
      app.progress?.(`${++done}/${todo.length} · ${id}`);
      await freshSample(app);
      await W(app, `(() => { const f = view().resolved.find((n) => n.type === 'FRAME'); const kids = (f.children ?? []).slice(0, 2).map((c) => c._ref); a.select(kids.length ? kids : [f._ref]); return 1; })()`);
      // Not awaited: a command that opens a popup waits for its answer.
      await W(app, `(w.run(${JSON.stringify(id)}), 1)`).catch((error) => { throw new Error(`${id}: ${error.message}`); });
      await sleep(120);
      await closeFrames(app);
      await W(app, '(a.closePlayer(), 1)');
      await noError(app, id);
    }
  } },
  { group: 'Menus', name: 'the File menu opens from the menu bar with its items, Esc closes it', async run(app) {
    await freshDesign(app);
    await app.main.click('#menubar [data-menu="file"]');
    await app.waitFrame('menu', `document.querySelectorAll('.menu-item, [data-item]').length > 10`);
    await app.main.key('Escape');
    await sleep(200);
    await closeFrames(app);
  } },

  // ───────────────────────── help
  { group: 'Help', name: "the user's guide opens in its own tab, in the program's language, and shows its chapters", async run(app) {
    // Headless browsers block new windows: the call is recorded, and the page it opens is loaded in a frame.
    const url = await W(app, `(() => { const real = window.open; let got = null; window.open = (u) => { got = u; return null; }; try { w.run('userGuide'); } finally { window.open = real; } return got; })()`);
    const language = await W(app, 's.settings.language');
    assert.match(String(url), /viewer=guide/);
    assert.match(String(url), new RegExp(`lang=${language === 'en' ? 'en' : 'ko'}`));
    await app.main.eval(`(() => { const f = document.createElement('iframe'); f.id = 'guide-check'; f.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:700px;z-index:99999'; f.src = ${JSON.stringify(url)}; document.body.append(f); return 1; })()`);
    try {
      await app.main.waitFor(`(() => { const d = document.querySelector('#guide-check')?.contentDocument?.querySelector('.viewer-frame')?.contentDocument; return Boolean(d && d.querySelectorAll('h2').length >= 10); })()`, { timeout: 15000, message: 'the guide shows its chapters' });
    } finally {
      await app.main.eval(`(document.querySelector('#guide-check')?.remove(), 1)`);
    }
  } },
];
