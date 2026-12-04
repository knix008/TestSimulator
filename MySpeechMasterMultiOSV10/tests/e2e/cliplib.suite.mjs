// E2E for the 'cliplib' package: the left panel becomes a stack (slides / outline / selection
// above, the image library below) with a real-mouse divider and a fold button per section; the
// image library dock: full tile rows at several panel widths, search with a stretched last row,
// category drop-down, click insert, real HTML5 drag & drop onto the slide, set as background,
// editable-shape insert, favourites that survive a reload, Insert ▸ Image Library, both languages,
// nothing overflowing and no page errors. Driven with real mouse events over CDP.
import path from 'node:path';
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };
const SHOTS = process.env.CLIPLIB_SHOTS || '';

export async function run(url, test) {
  const b = await launch({ width: 1500, height: 950 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0 })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const shot = async (name) => { if (SHOTS) await p.screenshot(path.join(SHOTS, `${name}.png`)); };
    const mouse = async (type, x, y, buttons = 0, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? (buttons ? 'left' : 'none') : (extra.button || 'left'), buttons, clickCount: type === 'mouseMoved' ? 0 : (extra.clickCount || 1), ...extra });
    const click = async (x, y, opts = {}) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, opts.button === 'right' ? 2 : 1, opts); await mouse('mouseReleased', x, y, 0, opts); await sleep(opts.wait ?? 200); };
    const drag = async (x0, y0, x1, y1, steps = 12) => {
      await mouse('mouseMoved', x0, y0);
      await mouse('mousePressed', x0, y0, 1);
      for (let i = 1; i <= steps; i++) { await mouse('mouseMoved', x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, 1); await sleep(16); }
      await mouse('mouseReleased', x1, y1, 0);
      await sleep(250);
    };
    const rect = (sel) => E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2, b: r.bottom, r: r.right }; })()`);
    const tile = async (id) => { const sel = `#cl-scroll .cl-tile[data-id="${id}"]`; await E(`document.querySelector('${sel}').scrollIntoView({ block: 'center' })`); await sleep(150); return { ...(await rect(sel)), sel }; };
    const menuRow = (text) => E(`(() => { const rows = [...document.querySelectorAll('#context-menu .ctx-item')].filter((r) => r.getClientRects().length); const hit = rows.find((r) => (r.querySelector('.ctx-label')?.textContent || '').trim() === ${JSON.stringify(text)}); if (!hit) return null; const r = hit.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    let lastMenuAt = null;
    // `sel`: the element to right-click; it is measured again before every attempt and must be the element under
    // the pointer (the headless window is sometimes resized for a moment, which moves the panel and closes the menu)
    const openMenuAt = async (x, y, sel = null) => {
      lastMenuAt = { x, y, sel };
      for (let i = 0; i < 4; i++) {
        if (sel) {
          const r = await E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const q = el.getBoundingClientRect(); const cx = q.left + q.width / 2, cy = q.top + q.height / 2; return { cx, cy, hit: !!document.elementFromPoint(cx, cy)?.closest(${JSON.stringify(sel)}) }; })()`);
          if (r) { x = r.cx; y = r.cy; }
          if (r && !r.hit) { await E(`window.ContextMenu?.hide?.(); 1`); await sleep(150); continue; }
        }
        await click(x, y, { button: 'right', wait: 350 });
        if (await E(`(() => { const m = document.getElementById('context-menu'); return !!m && getComputedStyle(m).display !== 'none' && [...m.querySelectorAll('.ctx-item')].some((r) => r.getClientRects().length); })()`)) return;
        await E(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); 1`);
        await sleep(150);
      }
    };
    // the row is measured again right before the click and must be the element under that point
    // (the menu can still settle its position just after opening)
    const pickMenu = async (text) => {
      await sleep(150);
      for (let i = 0; i < 4; i++) {
        let r = await menuRow(text);
        // headless only: the menu is sometimes closed again right after it opened — open it once more
        if (!r && lastMenuAt) { await openMenuAt(lastMenuAt.x, lastMenuAt.y, lastMenuAt.sel); r = await menuRow(text); }
        ok(r, `menu row "${text}": ${await E("[...document.querySelectorAll('#context-menu .ctx-label')].map((x) => x.textContent).join('|')")}`);
        const under = await E(`(() => { const el = document.elementFromPoint(${r.x}, ${r.y}); return (el?.closest('.ctx-item')?.querySelector('.ctx-label')?.textContent || '').trim(); })()`);
        if (under === text) { await click(r.x, r.y, { wait: 300 }); return; }
        await sleep(120);
      }
      ok(false, `menu row "${text}" never settled under the pointer`);
    };
    // every tile row of every grid fills the grid's width (no empty slots)
    const rowsAudit = () => E(`(() => {
      const out = { grids: 0, rows: 0, bad: [], cols: +document.getElementById('imglib-dock').dataset.cols };
      for (const g of document.querySelectorAll('#cl-scroll .cl-grid')) {
        out.grids++;
        const gr = g.getBoundingClientRect();
        const rows = new Map();
        for (const t of g.querySelectorAll('.cl-tile')) { const r = t.getBoundingClientRect(); const k = Math.round(r.top); if (!rows.has(k)) rows.set(k, []); rows.get(k).push(r); }
        for (const [top, list] of rows) {
          out.rows++;
          const l = Math.min(...list.map((r) => r.left)), rr = Math.max(...list.map((r) => r.right));
          const widths = list.map((r) => r.width);
          if (Math.abs(l - gr.left) > 1.5 || Math.abs(rr - gr.right) > 1.5) out.bad.push(g.dataset.sec + '@' + top + ' spans ' + Math.round(l) + '..' + Math.round(rr) + ' of ' + Math.round(gr.left) + '..' + Math.round(gr.right));
          if (Math.max(...widths) - Math.min(...widths) > 1.5) out.bad.push(g.dataset.sec + '@' + top + ' uneven tiles ' + widths.map(Math.round));
        }
      }
      return out;
    })()`);
    const setLeftWidth = async (w) => { await E(`(() => { __msm.settings.v.panels = { ...__msm.settings.get('panels'), leftW: ${w}, left: true }; __msm.ui.applyPanels(); return 1; })()`); await sleep(350); };
    const heights = () => E(`(() => { const n = document.getElementById('nav-section').getBoundingClientRect(), i = document.getElementById('imglib-section').getBoundingClientRect(), s = document.getElementById('left-stack').getBoundingClientRect(); return { nav: Math.round(n.height), lib: Math.round(i.height), navTop: Math.round(n.top), libTop: Math.round(i.top), navBottom: Math.round(n.bottom), libBottom: Math.round(i.bottom), stackTop: Math.round(s.top), stackBottom: Math.round(s.bottom) }; })()`);
    const overflow = () => E(`(() => { const bad = []; for (const sel of ['#left-panel', '#left-stack', '#nav-section', '#imglib-section', '#imglib-dock', '.cl-bar', '#cl-scroll', '.cl-cat', '.cl-search']) { const el = document.querySelector(sel); if (el && el.scrollWidth > el.clientWidth + 1) bad.push(sel + ' ' + el.scrollWidth + '>' + el.clientWidth); } const lp = document.getElementById('left-panel').getBoundingClientRect(); for (const el of document.querySelectorAll('#left-panel .stack-header > *, .cl-bar > *, .cl-bar *')) { const r = el.getBoundingClientRect(); if (r.width && (r.right > lp.right + 0.5 || r.left < lp.left - 0.5)) bad.push('outside: ' + el.className); } return bad; })()`);

    await test('setup', 'the page starts and a new presentation opens', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await E('__msm.run("new")');
      await p.waitFor('document.getElementById("start-page").hidden && __msm.store.doc && __msm.store.doc.slides.length === 1', 10000);
      await sleep(500);
      noErrors();
    });

    await test('cliplib', 'catalogue: at least 500 pictures and 100 emoticons, every category a multiple of 24', async () => {
      const r = await E(`import('/js/imglib/catalog.js').then((m) => ({ n: m.allItems().length, cats: m.categories().map((c) => [c.id, c.count]) }))`);
      ok(r.n >= 500, `items ${r.n}`);
      ok(r.cats.find(([id]) => id === 'emoticons')[1] >= 100, 'emoticons');
      for (const [id, n] of r.cats) ok(n % 24 === 0, `${id} ${n}`);
    });

    // ── the left panel: an activity bar at its left edge; the chosen section fills the panel (user rule 2026-12-04) ──
    const bar = async (part) => { const r = await rect(`#left-actbar .rail-item[data-part="${part}"]`); ok(r && r.w > 0, `bar button ${part}`); await click(r.cx, r.cy, { wait: 400 }); };
    const shown = () => E(`[...document.querySelectorAll('#left-stack > .stack-section')].filter((s) => s.getClientRects().length && s.getBoundingClientRect().height > 0).map((s) => s.dataset.section)`);
    await test('cliplib', 'activity bar: a button (icon + vertical label) per section at the left edge; the chosen one fills the panel, the others are hidden', async () => {
      const b = await E(`[...document.querySelectorAll('#left-actbar .rail-item')].map((x) => ({ part: x.dataset.part, label: x.querySelector('.panel-rail-title').textContent, icon: !!x.querySelector('svg'), vertical: getComputedStyle(x.querySelector('.panel-rail-title')).writingMode.startsWith('vertical') }))`);
      ok(JSON.stringify(b.map((x) => x.part)) === JSON.stringify(['nav', 'shapes', 'imglib']) && b.every((x) => x.icon && x.vertical && x.label), `buttons ${JSON.stringify(b)}`);
      const lp = await rect('#left-panel'), ab = await rect('#left-actbar');
      ok(ab && Math.abs(ab.x - lp.x) <= 1 && ab.w >= 30 && ab.w <= 44 && ab.h >= lp.h - 2, `bar at the left edge ${JSON.stringify(ab)} of ${JSON.stringify(lp)}`);
      for (const part of ['shapes', 'imglib', 'nav']) {
        await bar(part);
        const s = await shown();
        ok(JSON.stringify(s) === JSON.stringify([part]), `${part} alone: ${JSON.stringify(s)}`);
        const st = await rect('#left-stack'), sec = await rect(`#left-stack > .stack-section[data-section="${part}"]`);
        ok(Math.abs(sec.h - st.h) <= 2, `${part} fills the panel: ${sec.h} of ${st.h}`);
        ok(await E(`document.querySelector('#left-actbar .rail-item[data-part="${part}"]').classList.contains('active')`), `${part} marked`);
      }
      ok(await E(`document.querySelectorAll('#slides-list .thumb-row').length`) === 1, 'the slide list still works');
      await bar('imglib');
      const tiles = await E(`document.querySelectorAll('#cl-scroll .cl-tile').length`);
      ok(tiles >= 500, `tiles ${tiles}`);
      const loaded = await E(`[...document.querySelectorAll('#cl-scroll .cl-tile img')].filter((i) => i.getAttribute('src')).length`);
      ok(loaded > 0 && loaded < tiles, `lazy images: ${loaded} of ${tiles}`);
      await shot('dock-default');
      noErrors();
    });

    await test('cliplib', 'a second click on the shown section folds the panel to the bar (no fold / expand button on it); a section button opens it again on that section; the choice is kept after reload', async () => {
      await bar('imglib');
      ok(await E(`document.getElementById('left-panel').classList.contains('folded')`), 'folded by a second click');
      const ab = await rect('#left-actbar');
      ok(ab && ab.w > 20 && (await rect('#left-panel')).w <= 44, `the bar stays ${JSON.stringify(ab)}`);
      ok(!(await E(`!!document.querySelector('#left-actbar .rail-expand')`)), 'no fold / expand button on the bar');
      await bar('imglib');
      ok(await E(`!document.getElementById('left-panel').classList.contains('folded')`) && JSON.stringify(await shown()) === '["imglib"]', 'the section button opens it again');
      await bar('imglib');
      ok(await E(`document.getElementById('left-panel').classList.contains('folded')`), 'and folds it again');
      await bar('shapes');
      ok(await E(`!document.getElementById('left-panel').classList.contains('folded')`) && JSON.stringify(await shown()) === '["shapes"]', 'a section button opens it on that section');
      await p.goto(url);
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await E('__msm.run("new")');
      await p.waitFor('document.getElementById("start-page").hidden && !!__msm.store.doc', 10000);
      await sleep(500);
      ok(JSON.stringify(await shown()) === '["shapes"]', `kept after reload: ${JSON.stringify(await shown())}`);
      noErrors();
    });

    await test('shapes', 'Insert & Shapes section (chosen on the activity bar): header, one-line tool row with Text Box, the insert row, every shape', async () => {
      await setLeftWidth(260);
      if (JSON.stringify(await shown()) !== '["shapes"]') await bar('shapes');
      const sh = await rect('#shapes-section'), st = await rect('#left-stack');
      ok(sh && Math.abs(sh.h - st.h) <= 2, `fills the panel ${JSON.stringify(sh)} ${JSON.stringify(st)}`);
      const h = await E(`(() => { const h = document.querySelector('#shapes-section > .stack-header'); return { ico: !!h.querySelector('.panel-icon svg'), title: h.querySelector('.stack-title').textContent.trim(), btn: !!h.querySelector('.stack-fold svg') }; })()`);
      ok(h.ico && h.title === 'Insert & Shapes', `header (its fold button is gone: the activity bar picks the section) ${JSON.stringify(h)}`);
      const tools = await E(`(() => { const bs = [...document.querySelectorAll('#shapes-dock .sd-tools:not(.sd-insert) .sd-tool')]; return { ids: bs.map((b) => b.dataset.cmd), tops: [...new Set(bs.map((b) => Math.round(b.getBoundingClientRect().top)))], icons: bs.every((b) => b.querySelector('svg')), labels: bs.every((b) => b.getAttribute('aria-label')) }; })()`);
      for (const id of ['textBox', 'line', 'arrow', 'doubleArrow', 'elbow', 'curved', 'pen', 'shapeLibrary', 'myShapes']) ok(tools.ids.includes(id), `tool ${id}: ${tools.ids}`);
      ok(tools.tops.length === 1 && tools.icons && tools.labels, `one row with icons ${JSON.stringify(tools)}`);
      const n = await E(`import('/js/render/shapes.js').then((m) => ({ all: m.SHAPES.length, tiles: document.querySelectorAll('#shapes-dock .sd-tile svg').length, cats: document.querySelectorAll('#shapes-dock .sd-sec-h').length, nc: m.SHAPE_CATS.length }))`);
      ok(n.tiles === n.all && n.cats === n.nc, `tiles ${JSON.stringify(n)}`);
      const ov = await E(`(() => { const bad = []; for (const el of document.querySelectorAll('#shapes-dock, #shapes-dock .sd-tools, #shapes-dock .sd-scroll')) if (el.scrollWidth > el.clientWidth + 1) bad.push(el.className || el.id); return bad; })()`);
      ok(!ov.length, `overflow ${ov}`);
      await shot('shapes-section');
      noErrors();
    });

    await test('shapes', 'real mouse: click a shape tile, drag on the slide — that shape is drawn there; the tile is pressed while armed, released after', async () => {
      const n0 = await E('__msm.store.slide.elements.length');
      await E(`(document.querySelector('#shapes-dock .sd-tile[data-shape="star5"]') || document.querySelector('#shapes-dock .sd-grid[data-cat="stars"] .sd-tile')).scrollIntoView({ block: 'center' }), 1`); await sleep(150);
      const sel = await E(`(document.querySelector('#shapes-dock .sd-tile[data-shape="star5"]') ? '[data-shape="star5"]' : '[data-shape="' + document.querySelector('#shapes-dock .sd-grid[data-cat="stars"] .sd-tile').dataset.shape + '"]')`);
      const id = sel.match(/"(.+)"/)[1];
      const tile = await rect(`#shapes-dock .sd-tile${sel}`);
      await click(tile.cx, tile.cy, { wait: 200 });
      ok(await E(`JSON.stringify(__msm.canvas.tool)`) === JSON.stringify({ kind: 'shape', shape: id }), 'armed');
      ok(await E(`document.querySelector('#shapes-dock .sd-tile${sel}').classList.contains('active')`), 'pressed');
      const host = await rect('#canvas-slide-host');
      await drag(host.x + host.w * 0.3, host.y + host.h * 0.55, host.x + host.w * 0.45, host.y + host.h * 0.85);
      await sleep(250);
      const r = await E(`(() => { const els = __msm.store.slide.elements; const e = els[els.length - 1]; return { n: els.length, type: e.type, shape: e.shape, w: e.w, h: e.h, tool: __msm.canvas.tool, active: document.querySelectorAll('#shapes-dock .sd-tile.active').length }; })()`);
      ok(r.n === n0 + 1 && r.type === 'shape' && r.shape === id && r.w > 100 && r.h > 80, `drawn ${JSON.stringify(r)}`);
      ok(!r.tool && r.active === 0, `released ${JSON.stringify(r)}`);
      noErrors();
    });

    const tileRect = async (shape) => { await E(`(document.querySelector('#shapes-dock .sd-tile[data-shape="${shape}"]').scrollIntoView({ block: 'center' }), 1)`); await sleep(120); return rect(`#shapes-dock .sd-tile[data-shape="${shape}"]`); };
    await test('shapes', 'double-click keeps drawing the shape until Esc; a second click on an armed tile disarms it', async () => {
      const tile = await tileRect('ellipse');
      await click(tile.cx, tile.cy, { wait: 30 }); await mouse('mousePressed', tile.cx, tile.cy, 1, { clickCount: 2 }); await mouse('mouseReleased', tile.cx, tile.cy, 0, { clickCount: 2 }); await sleep(200);
      ok(await E('!!__msm.canvas.tool?.sticky && __msm.canvas.tool.shape === "ellipse"'), 'sticky');
      const n0 = await E('__msm.store.slide.elements.length');
      const host = await rect('#canvas-slide-host');
      for (const k of [0, 1]) { await drag(host.x + host.w * (0.6 + k * 0.15), host.y + host.h * 0.2, host.x + host.w * (0.7 + k * 0.15), host.y + host.h * 0.35); await sleep(200); }
      ok(await E('__msm.store.slide.elements.length') === n0 + 2, 'two drawn');
      ok(await E('__msm.canvas.tool?.shape === "ellipse" && document.querySelector(\'#shapes-dock .sd-tile[data-shape="ellipse"]\').classList.contains("sticky")'), 'still armed');
      await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(200);
      ok(await E('!__msm.canvas.tool && !document.querySelector("#shapes-dock .active")'), 'Esc ends');
      const t2 = await tileRect('rect');
      await click(t2.cx, t2.cy, { wait: 400 }); ok(await E('__msm.canvas.tool?.shape === "rect"'), 'armed rect');
      await click(t2.cx, t2.cy, { wait: 400 }); ok(await E('!__msm.canvas.tool'), 'second click disarms');
      noErrors();
    });

    await test('shapes', 'the pointer over the document follows the armed tool, also over an object: shape (cross + that shape), line, text box (I-beam), pen, draw-tab pen; back to normal after', async () => {
      const sh = await E(`(() => { const e = __msm.ops.insertShape('rect', { x: 300, y: 200, w: 300, h: 200 }); __msm.store.select([]); return e.id; })()`);
      await sleep(250);
      const cur = () => E(`(() => { const n = __msm.canvas.elNode('${sh}'); const r = n.getBoundingClientRect(); const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); const blank = document.getElementById('canvas-scroll'); return { onObj: getComputedStyle(at).cursor, blank: getComputedStyle(blank).cursor }; })()`);
      const plain = await cur();
      ok(plain.onObj === 'move', `no tool: move over an object (${plain.onObj})`);
      await E(`(window.__shapeDock.armShape('star5'), 1)`); await sleep(150);
      let c = await cur();
      ok(/^url\("data:image\/svg\+xml/.test(c.onObj) && c.onObj === c.blank, `shape tool over the object and the blank: ${JSON.stringify(c).slice(0, 200)}`);
      ok(decodeURIComponent(c.onObj).includes('<svg') && c.onObj !== (await (async () => { await E(`(window.__shapeDock.armShape('ellipse'), 1)`); await sleep(100); return (await cur()).onObj; })()), 'each shape its own picture');
      await E(`(__msm.run('arrow'), 1)`); await sleep(150);
      c = await cur(); ok(/^url\(/.test(c.onObj), `line tool ${c.onObj.slice(0, 40)}`);
      await E(`(__msm.run('textBox'), 1)`); await sleep(150);
      c = await cur(); ok(c.onObj === 'text' && c.blank === 'text', `text box tool ${JSON.stringify(c)}`);
      await E(`(__msm.run('pen'), 1)`); await sleep(150);
      c = await cur(); ok(/^url\(/.test(c.onObj), `pen ${c.onObj.slice(0, 40)}`);
      // the Draw tab's pen: its own pen pointer, over the object too
      await E(`import('/js/draw/drawMode.js').then((m) => { m.setTool('pen'); return 1; })`); await sleep(150);
      c = await cur(); ok(c.onObj.startsWith("url(") && c.onObj === c.blank, `draw-tab pen ${c.onObj.slice(0, 40)}`);
      await E(`import('/js/draw/drawMode.js').then((m) => { m.setTool(null); return 1; })`); await sleep(100);
      await E(`(__msm.canvas.setTool(null), 1)`); await sleep(150);
      c = await cur(); ok(c.onObj === 'move', `back to normal ${JSON.stringify(c)}`);
      await E(`(__msm.store.select(['${sh}']), __msm.run('delete'), 1)`);
      noErrors();
    });

    await test('shapes', 'tool row: Text Box, line kinds and pen arm their canvas tools (pressed); dropping a tile on the slide inserts the shape there', async () => {
      const expect = { textBox: { kind: 'text' }, line: { kind: 'line', lineKind: 'line' }, arrow: { kind: 'line', lineKind: 'arrow' }, doubleArrow: { kind: 'line', lineKind: 'doubleArrow' }, elbow: { kind: 'line', lineKind: 'elbow' }, curved: { kind: 'line', lineKind: 'curved' }, pen: { kind: 'pen' } };
      for (const [id, tool] of Object.entries(expect)) {
        const b = await rect(`#shapes-dock .sd-tool[data-cmd="${id}"]`);
        await click(b.cx, b.cy, { wait: 400 });
        const got = await E(`({ tool: __msm.canvas.tool, on: document.querySelector('#shapes-dock .sd-tool[data-cmd="${id}"]').classList.contains('active') })`);
        ok(JSON.stringify(got.tool) === JSON.stringify(tool) && got.on, `${id}: ${JSON.stringify(got)}`);
        await click(b.cx, b.cy, { wait: 400 });
        ok(await E('!__msm.canvas.tool'), `${id} toggles off`);
      }
      // the text box button draws a text box
      const b = await rect('#shapes-dock .sd-tool[data-cmd="textBox"]');
      await click(b.cx, b.cy, { wait: 200 });
      const host = await rect('#canvas-slide-host');
      await drag(host.x + host.w * 0.1, host.y + host.h * 0.1, host.x + host.w * 0.3, host.y + host.h * 0.2); await sleep(400);
      ok(await E('(() => { const els = __msm.store.slide.elements; return els[els.length - 1].type === "text"; })()'), 'text box drawn');
      await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(200);
      // drop (HTML5 drag data as the tile sets it)
      const n0 = await E('__msm.store.slide.elements.length');
      const at = await E(`(() => { const r = document.getElementById('canvas-slide-host').getBoundingClientRect(); const dt = new DataTransfer(); dt.setData('application/x-msm-shape', 'heart'); document.getElementById('canvas-scroll').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true })); return 1; })()`);
      await sleep(200);
      const r = await E(`(() => { const els = __msm.store.slide.elements; const e = els[els.length - 1]; const d = __msm.store.doc.size; return { n: els.length, shape: e.shape, cx: e.x + e.w / 2, cy: e.y + e.h / 2, W: d.w, H: d.h }; })()`);
      ok(at && r.n === n0 + 1 && r.shape === 'heart' && Math.abs(r.cx - r.W / 2) < 4 && Math.abs(r.cy - r.H / 2) < 4, `dropped ${JSON.stringify(r)}`);
      noErrors();
    });

    await test('cliplib', 'rows are always full: tiles at panel widths 150, 230, 300, 360 and 420 (one by a real-mouse panel drag)', async () => {
      if (JSON.stringify(await shown()) !== '["imglib"]') await bar('imglib');
      const seen = new Set();
      for (const w of [150, 230, 300, 360, 420]) {
        await setLeftWidth(w);
        const a = await rowsAudit();
        ok([3, 4, 6, 8, 12].includes(a.cols), `cols ${a.cols} at ${w}`);
        ok(a.grids >= 22 && a.rows >= 648 / a.cols && !a.bad.length, `width ${w}: ${JSON.stringify(a).slice(0, 600)}`);
        const ov = await overflow();
        ok(!ov.length, `overflow at ${w}: ${ov.join('; ')}`);
        seen.add(a.cols);
      }
      ok(seen.size >= 3, `column counts seen: ${[...seen]}`);
      // a real drag of the left panel edge
      await setLeftWidth(230);
      const r = await rect('#left-resize');
      await drag(r.cx, r.cy, r.cx + 110, r.cy);
      const w = await E(`document.getElementById('left-panel').getBoundingClientRect().width`);
      ok(Math.abs(w - 340 - (await rect('#left-actbar')).w) <= 4, `panel width ${w} (340 + the activity bar)`);
      const a = await rowsAudit();
      ok(!a.bad.length && a.cols >= 6, `after drag: ${JSON.stringify(a).slice(0, 300)}`);
      await shot('dock-wide');
      await setLeftWidth(260);
      noErrors();
    });

    await test('cliplib', 'search (English and Korean names, keywords) filters, and a partial last row is stretched', async () => {
      const box = await rect('#cl-search');
      await click(box.cx, box.cy);
      await p.type('heart');
      await sleep(400);
      const n = await E(`document.querySelectorAll('#cl-scroll .cl-tile').length`);
      ok(n >= 10 && n < 100, `heart results ${n}`);
      ok(/results/.test(await E(`document.querySelector('#cl-scroll .cl-sec-h').textContent`)), 'results header');
      let a = await rowsAudit();
      ok(!a.bad.length, `rows ${a.bad.join('; ')}`);
      const names = await E(`[...document.querySelectorAll('#cl-scroll .cl-tile')].map((t) => t.getAttribute('aria-label')).join('|')`);
      ok(/Heart/.test(names), names);
      // Korean query whose count leaves a partial row → those tiles are wider
      await E(`(() => { const i = document.getElementById('cl-search'); i.value = ''; i.dispatchEvent(new Event('input')); return 1; })()`);
      await sleep(250);
      await click(box.cx, box.cy);
      await p.type('케이크');
      await sleep(400);
      const r = await E(`(() => { const t = [...document.querySelectorAll('#cl-scroll .cl-tile')]; return { n: t.length, cols: +document.getElementById('imglib-dock').dataset.cols, w: t.map((x) => Math.round(x.getBoundingClientRect().width)) }; })()`);
      ok(r.n >= 2, `케이크 results ${r.n}`);
      a = await rowsAudit();
      ok(!a.bad.length, `rows ${a.bad.join('; ')}`);
      if (r.n < r.cols) ok(r.w.every((x) => Math.abs(x - r.w[0]) <= 1) && r.w[0] * r.n > 150, `single partial row stretched ${JSON.stringify(r)}`);
      else if (r.n % r.cols) ok(r.w.at(-1) > r.w[0] + 4, `last row stretched ${JSON.stringify(r)}`);
      else ok(true);
      // a query with a known remainder: 5 or 7 results in 4 or 6 columns
      await E(`(() => { const i = document.getElementById('cl-search'); i.value = 'sun'; i.dispatchEvent(new Event('input')); return 1; })()`);
      await sleep(400);
      const s = await E(`(() => { const t = [...document.querySelectorAll('#cl-scroll .cl-tile')]; return { n: t.length, cols: +document.getElementById('imglib-dock').dataset.cols, w: t.map((x) => Math.round(x.getBoundingClientRect().width)) }; })()`);
      a = await rowsAudit();
      ok(!a.bad.length && s.n > 0, `sun rows ${JSON.stringify(s)} ${a.bad.join('; ')}`);
      if (s.n > s.cols && s.n % s.cols) ok(s.w.at(-1) > s.w[0] + 4, `sun last row stretched ${JSON.stringify(s)}`);
      await shot('search');
      // nothing found → a message, no tiles
      await E(`(() => { const i = document.getElementById('cl-search'); i.value = 'zzqqxx'; i.dispatchEvent(new Event('input')); return 1; })()`);
      await sleep(350);
      ok(await E(`!document.querySelector('#cl-scroll .cl-tile') && !!document.querySelector('#cl-scroll .cl-empty')`), 'empty state');
      const clr = await rect('#cl-clear');
      await click(clr.cx, clr.cy, { wait: 350 });
      ok(await E(`document.getElementById('cl-search').value === '' && document.querySelectorAll('#cl-scroll .cl-tile').length >= 500`), 'cleared');
      noErrors();
    });

    await test('cliplib', 'category drop-down lists every category with its count; picking one shows only it', async () => {
      const c = await rect('#cl-cat');
      await click(c.cx, c.cy, { wait: 300 });
      const rows = await E(`[...document.querySelectorAll('#context-menu .ctx-item')].filter((r) => r.getClientRects().length).map((r) => ({ l: r.querySelector('.ctx-label')?.textContent.trim(), d: r.querySelector('.ctx-shortcut')?.textContent.trim(), ic: !!r.querySelector('.ctx-icon img, .ctx-icon svg'), h: r.getBoundingClientRect().height, lines: (() => { const l = r.querySelector('.ctx-label'); return l ? Math.round(l.getBoundingClientRect().height / parseFloat(getComputedStyle(l).lineHeight || '16')) : 0; })(), detail: !!r.querySelector('.ctx-detail') }))`);
      ok(rows.length >= 25, `rows ${rows.length}`);
      ok(rows.every((r) => r.ic && /^\d+$/.test(r.d || '')), `icons and counts ${JSON.stringify(rows.slice(0, 5))}`);
      // user rule: every category row is a single line (count at the right, no second line)
      const h0 = Math.min(...rows.map((r) => r.h));
      ok(rows.every((r) => !r.detail && Math.abs(r.h - h0) <= 1), `one-line rows ${JSON.stringify(rows.filter((r) => r.detail || Math.abs(r.h - h0) > 1).slice(0, 4))}`);
      await pickMenu('Emoticons');
      ok(await E(`document.querySelectorAll('#cl-scroll .cl-tile').length`) === 120, 'emoticons only');
      ok(/Emoticons/.test(await E(`document.getElementById('cl-cat').textContent`)) && /120/.test(await E(`document.getElementById('cl-cat').textContent`)), 'button shows category and count');
      const a = await rowsAudit();
      ok(!a.bad.length, a.bad.join('; '));
      noErrors();
    });

    await test('cliplib', 'hovering a tile shows a tooltip with both names', async () => {
      const t = await tile('emo-smile');
      await mouse('mouseMoved', t.cx - 3, t.cy - 3);
      await mouse('mouseMoved', t.cx, t.cy);
      await sleep(900);
      const tip = await E(`(() => { const t = document.getElementById('tooltip'); return t && t.style.display === 'block' ? t.textContent : ''; })()`);
      ok(/Smile/.test(tip) && /미소/.test(tip), `tooltip "${tip}"`);
      await mouse('mouseMoved', 700, 400);
    });

    await test('cliplib', 'clicking a tile inserts it as an SVG picture in the middle of the slide', async () => {
      const n0 = await E('__msm.store.slide.elements.length');
      const t = await tile('emo-love');
      await click(t.cx, t.cy, { wait: 400 });
      const r = await E(`(() => { const s = __msm.store.slide, e = s.elements.at(-1); return { n: s.elements.length, type: e.type, mime: __msm.store.doc.media[e.media]?.mime, cx: e.x + e.w / 2, cy: e.y + e.h / 2, w: e.w, h: e.h, sel: __msm.store.selection[0] === e.id, name: e.name, W: __msm.store.doc.size.w, H: __msm.store.doc.size.h }; })()`);
      ok(r.n === n0 + 1 && r.type === 'image' && r.mime === 'image/svg+xml' && r.sel, JSON.stringify(r));
      ok(Math.abs(r.cx - r.W / 2) < 2 && Math.abs(r.cy - r.H / 2) < 2 && r.w === r.h && r.w >= 40 && r.w <= 80, `emoticon goes in small, about a large letter (user rule): ${JSON.stringify(r)}`);
      ok(r.name === 'Heart Eyes', r.name);
      ok(await E(`!!document.querySelector('#canvas-slide-host img[src^="blob:"]')`), 'drawn on the canvas');
      ok((await E(`__msm.settings.get('imgLib').recent[0]`)) === 'emo-love', 'recent');
      noErrors();
    });

    await test('cliplib', 'real HTML5 drag & drop of a tile onto the slide inserts it at the drop position', async () => {
      await E(`(async () => { (await import('/js/imglib/dock.js')).setCategory('animals'); return 1; })()`);
      await sleep(400);
      const t = await tile('animals-panda');
      const host = await rect('#canvas-slide-host');
      const tx = host.x + host.w * 0.25, ty = host.y + host.h * 0.3;
      let intercepted = null;
      p.on('Input.dragIntercepted', (ev) => { intercepted = ev.data; });
      await p.send('Input.setInterceptDrags', { enabled: true });
      await mouse('mouseMoved', t.cx, t.cy);
      await mouse('mousePressed', t.cx, t.cy, 1);
      for (let i = 1; i <= 10; i++) { await mouse('mouseMoved', t.cx + ((tx - t.cx) * i) / 10, t.cy + ((ty - t.cy) * i) / 10, 1); await sleep(20); }
      for (let i = 0; i < 30 && !intercepted; i++) await sleep(50);
      ok(intercepted, 'the browser started a drag');
      ok(intercepted.items.some((x) => x.mimeType === 'application/x-msm-cliplib' && x.data === 'animals-panda'), `drag data ${JSON.stringify(intercepted.items)}`);
      for (const type of ['dragEnter', 'dragOver', 'drop']) await p.send('Input.dispatchDragEvent', { type, x: tx, y: ty, data: intercepted, modifiers: 0 });
      await mouse('mouseReleased', tx, ty, 0);
      await p.send('Input.setInterceptDrags', { enabled: false });
      await sleep(400);
      const r = await E(`(() => { const e = __msm.store.slide.elements.at(-1); const at = __msm.canvas.toSlide({ clientX: ${tx}, clientY: ${ty} }); return { name: e.name, type: e.type, cx: e.x + e.w / 2, cy: e.y + e.h / 2, ax: at.x, ay: at.y }; })()`);
      ok(r.type === 'image' && r.name === 'Panda', JSON.stringify(r));
      ok(Math.abs(r.cx - r.ax) <= 2 && Math.abs(r.cy - r.ay) <= 2, `drop position ${JSON.stringify(r)}`);
      noErrors();
    });

    await test('cliplib', 'right-click menu: set as slide background (coloured icons), and clicking a background tile', async () => {
      await E(`(async () => { (await import('/js/imglib/dock.js')).setCategory('backgrounds'); return 1; })()`);
      await sleep(400);
      const t = await tile('backgrounds-starry');
      await openMenuAt(t.cx, t.cy, t.sel);
      const icons = await E(`[...document.querySelectorAll('#context-menu .ctx-item')].filter((r) => r.getClientRects().length).map((r) => !!r.querySelector('.ctx-icon svg'))`);
      ok(icons.length >= 4 && icons.every(Boolean), `menu icons ${icons}`);
      await pickMenu('Set as Slide Background');
      const bg = await E(`(() => { const b = __msm.store.slide.background; return b && { type: b.type, mime: __msm.store.doc.media[b.media]?.mime, mode: b.mode }; })()`);
      ok(bg?.type === 'image' && bg.mime === 'image/svg+xml' && bg.mode === 'cover', JSON.stringify(bg));
      const m1 = await E('__msm.store.slide.background.media');
      const t2 = await tile('backgrounds-meadow');
      await click(t2.cx, t2.cy, { wait: 400 });
      ok(await E('__msm.store.slide.background.media') !== m1, 'click on a background tile sets it');
      await E('__msm.store.undo()');
      ok(await E('__msm.store.slide.background.media') === m1, 'undoable');
      await shot('background');
      noErrors();
    });

    await test('cliplib', 'one-colour icons insert as an editable, recolourable shape', async () => {
      await E(`(async () => { (await import('/js/imglib/dock.js')).setCategory('icons'); return 1; })()`);
      await sleep(400);
      const t = await tile('icons-mono-rocket');
      await openMenuAt(t.cx, t.cy, t.sel);
      await pickMenu('Insert as Editable Shape (Recolorable)');
      const r = await E(`(() => { const e = __msm.store.slide.elements.at(-1); return { type: e.type, rule: e.fillRule, fill: e.fill, closed: e.closed, path: e.path.slice(0, 20), w: e.w, h: e.h }; })()`);
      ok(r.type === 'freeform' && r.rule === 'evenodd' && r.fill.type === 'solid' && r.closed && /^M/.test(r.path), JSON.stringify(r));
      await E(`__msm.ops.updateSel('fill', (x) => { x.fill = { type: 'solid', color: '#ff0000' }; })`);
      ok(await E(`!!document.querySelector('#canvas-slide-host path[fill="#ff0000"]')`), 'recoloured');
      noErrors();
    });

    await test('cliplib', 'favourites: add from the menu, star marker, Favorites view, kept after reload; Copy then Paste', async () => {
      await E(`(async () => { (await import('/js/imglib/dock.js')).setCategory('food'); return 1; })()`);
      await sleep(400);
      for (const id of ['food-pizza', 'food-coffee']) {
        const t = await tile(id);
        await openMenuAt(t.cx, t.cy, t.sel);
        await pickMenu('Add to Favorites');
        await p.waitFor(`((__msm.settings.get('imgLib') || {}).favs || []).includes('${id}')`, 4000).catch(() => {});
      }
      // the dock redraws after the setting is saved: wait for it instead of reading at once
      await p.waitFor(`(() => { const f = (__msm.settings.get('imgLib') || {}).favs || []; return f.includes('food-pizza') && f.includes('food-coffee') && !!document.querySelector('#cl-scroll .cl-tile[data-id="food-pizza"].fav'); })()`, 4000).catch(() => {});
      ok(await E(`document.querySelector('#cl-scroll .cl-tile[data-id="food-pizza"]').classList.contains('fav')`), 'star marker');
      const favs = JSON.stringify(await E(`__msm.settings.get('imgLib').favs`));
      ok(favs === '["food-pizza","food-coffee"]', `saved ${favs}`);
      // copy → paste
      const n0 = await E('__msm.store.slide.elements.length');
      const t = await tile('food-coffee');
      await openMenuAt(t.cx, t.cy, t.sel);
      await pickMenu('Copy');
      await E('__msm.ops.paste()');
      await sleep(200);
      ok(await E('__msm.store.slide.elements.length') === n0 + 1 && await E('__msm.store.slide.elements.at(-1).name') === 'Coffee', 'pasted');
      await p.goto(url);
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await E('__msm.run("new")');
      await p.waitFor('document.getElementById("start-page").hidden && !!__msm.store.doc', 10000);
      await sleep(400);
      const c = await rect('#cl-cat');
      await click(c.cx, c.cy, { wait: 300 });
      await pickMenu('Favorites');
      const ids = await E(`[...document.querySelectorAll('#cl-scroll .cl-tile')].map((t) => t.dataset.id).join()`);
      ok(ids === 'food-pizza,food-coffee', ids);
      const a = await rowsAudit();
      ok(!a.bad.length, `two favourites fill the row: ${a.bad.join('; ')}`);
      // remove one
      const t2 = await tile('food-pizza');
      await openMenuAt(t2.cx, t2.cy, t2.sel);
      await pickMenu('Remove from Favorites');
      ok(await E(`[...document.querySelectorAll('#cl-scroll .cl-tile')].map((t) => t.dataset.id).join()`) === 'food-coffee', 'removed');
      noErrors();
    });

    await test('cliplib', 'Insert ▸ Image Library… opens the folded left panel on the library and focuses the search box', async () => {
      await bar('shapes');
      await E(`__msm.ui.togglePanel('left', false)`);
      await sleep(200);
      ok(await E(`document.getElementById('left-panel').classList.contains('folded')`), 'panel closed');
      ok(await E(`(async () => { const { menubarDefs } = await import('/js/editor/menus.js'); const ins = menubarDefs().find((m) => m.id === 'insert'); const items = typeof ins.items === 'function' ? ins.items() : ins.items; const pics = items.find((x) => x && x.label === 'Pictures'); const sub = pics && (typeof pics.submenu === 'function' ? pics.submenu() : pics.submenu); return !!sub && sub.some((x) => x && x.label === 'Image Library…'); })()`), 'in Insert › Pictures');
      await E('__msm.run("imageLibrary")');
      await sleep(500);
      ok(await E(`!document.getElementById('left-panel').classList.contains('folded')`) && JSON.stringify(await shown()) === '["imglib"]', 'shown');
      ok(await E(`document.activeElement === document.getElementById('cl-search')`), 'search focused');
      noErrors();
    });

    await test('cliplib', 'Korean UI: titles, button and tile names switch language', async () => {
      await E(`__msm.ui.setLanguage('ko')`);
      await sleep(500);
      ok(await E(`document.querySelector('#imglib-section .stack-title').textContent.trim()`) === '이미지 라이브러리', 'title');
      ok(await E(`document.querySelector('#nav-section .stack-title').textContent.trim()`) === '슬라이드·개요', 'nav title');
      await E(`(async () => { (await import('/js/imglib/dock.js')).setCategory('favorites'); return 1; })()`);
      ok(/즐겨찾기/.test(await E(`document.getElementById('cl-cat').textContent`)), 'category button');
      ok(/검색/.test(await E(`document.getElementById('cl-search').placeholder`)), 'placeholder');
      await E(`(async () => { (await import('/js/imglib/dock.js')).setCategory('emoticons'); return 1; })()`);
      await sleep(300);
      ok(await E(`document.querySelector('#cl-scroll .cl-tile[data-id="emo-smile"]').getAttribute('aria-label')`) === '미소', 'tile name');
      const ov = await overflow();
      ok(!ov.length, ov.join('; '));
      await shot('dock-ko');
      await E(`__msm.ui.setLanguage('en')`);
      await sleep(300);
      noErrors();
    });
  } finally {
    p?.close();
    await b.close();
  }
}
