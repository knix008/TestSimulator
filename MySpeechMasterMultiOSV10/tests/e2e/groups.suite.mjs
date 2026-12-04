// E2E: editing inside groups (as in files that came from other presentation programs), the
// no-wrap text box that grew on every redraw (slides froze for seconds), and the Open dialog's
// format list (PPT 97-2003 named, All files). Real mouse events over CDP.
//   click a group → the group; click again → the object under the pointer inside it
//   drag / nudge / resize it alone, the group's box follows; double-click → edit its text
//   delete / duplicate / z-order stay inside the group; a group left with one object dissolves
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };
const J = (v) => JSON.stringify(v);

export async function run(url, test) {
  const b = await launch({ width: 1500, height: 950 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0, showStart: false })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = async (type, x, y, buttons = 0, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? (buttons ? 'left' : 'none') : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : (extra.clickCount || 1) });
    const click = async (x, y, wait = 250) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, 1); await mouse('mouseReleased', x, y, 0); await sleep(wait); };
    const dbl = async (x, y) => { await click(x, y, 40); await mouse('mousePressed', x, y, 1, { clickCount: 2 }); await mouse('mouseReleased', x, y, 0, { clickCount: 2 }); await sleep(350); };
    const drag = async (x0, y0, x1, y1, steps = 12) => {
      await mouse('mouseMoved', x0, y0); await mouse('mousePressed', x0, y0, 1);
      for (let i = 1; i <= steps; i++) { await mouse('mouseMoved', x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, 1); await sleep(16); }
      await mouse('mouseReleased', x1, y1, 0); await sleep(300);
    };
    const key = async (k, code, vk, mods = 0) => { await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods }); await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers: mods }); await sleep(200); };
    // slide px → screen px
    const at = (x, y) => E(`(() => { const r = document.getElementById('canvas-slide-host').getBoundingClientRect(); const z = __msm.canvas.zoom; return [r.left + ${x} * z, r.top + ${y} * z]; })()`);
    const el = (id) => E(`(() => { const { findElement } = window.__model; const f = findElement(__msm.store.slide, '${id}'); return f ? { x: Math.round(f.el.x), y: Math.round(f.el.y), w: Math.round(f.el.w), h: Math.round(f.el.h), parent: f.parent?.id || null, text: f.el.text ? f.el.text.paragraphs.map((q) => q.runs.map((r) => r.text).join('')).join('|') : null } : null; })()`);
    const sel = () => E('JSON.stringify(__msm.store.selection)');
    let G, A, B;   // group, rect "Alpha" (with text), ellipse (no text)
    const makeGroup = async () => {
      const r = await E(`(async () => {
        window.__model = await import('/js/core/model.js');
        const { textBody, paragraph } = window.__model;
        const a = __msm.ops.insertShape('rect', { x: 200, y: 200, w: 240, h: 120 });
        __msm.ops.updateEl(a.id, 't', (o) => { o.text = textBody([paragraph('Alpha', { align: 'center' }, { color: '#ffffff' })], { vAlign: 'middle' }); });
        const b = __msm.ops.insertShape('ellipse', { x: 560, y: 220, w: 180, h: 120 });
        __msm.store.select([a.id, b.id]); __msm.run('group');
        await new Promise((r) => setTimeout(r, 200));
        const g = __msm.store.slide.elements.find((e) => e.type === 'group');
        __msm.store.select([]);
        return { g: g.id, a: a.id, b: b.id };
      })()`);
      G = r.g; A = r.a; B = r.b;
    };

    await test('setup', 'the page starts and a new presentation opens', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await E('__msm.run("new")');
      await p.waitFor('document.getElementById("start-page").hidden && __msm.store.doc && __msm.store.doc.slides.length === 1', 10000);
      await E('(__msm.store.change("clear", () => { __msm.store.slide.elements = []; }), 1)');
      await sleep(400);
      noErrors();
    });

    await test('groups', 'click a group selects it; a second click selects the object inside under the pointer', async () => {
      await makeGroup();
      const [x, y] = await at(320, 260);
      await click(x, y);
      ok(await sel() === J([G]), `first click: ${await sel()}`);
      await click(x, y);
      ok(await sel() === J([A]), `second click: ${await sel()}`);
      // another object of the same group with one click now
      const [x2, y2] = await at(650, 280);
      await click(x2, y2);
      ok(await sel() === J([B]), `sibling: ${await sel()}`);
      // outside: nothing; then the group again first
      const [x3, y3] = await at(100, 600);
      await click(x3, y3);
      ok(await sel() === '[]', 'outside');
      await click(x2, y2);
      ok(await sel() === J([G]), 'group first again');
      noErrors();
    });

    await test('groups', 'real mouse: dragging an object inside a group moves only it; the group box follows; undo restores', async () => {
      const [x, y] = await at(320, 260);
      await click(x, y); await click(x, y);
      ok(await sel() === J([A]), 'child selected');
      const [x1, y1] = await at(320, 160);
      await drag(x, y, x1 + 0.5, y1 + 0.5);
      const a = await el(A), bb = await el(B), g = await el(G);
      ok(Math.abs(a.x - 200) <= 2 && Math.abs(a.y - 100) <= 3 && a.parent === G, `moved: ${J(a)}`);
      ok(bb.x === 560 && bb.y === 220 && bb.parent === G, `sibling still: ${J(bb)}`);
      ok(Math.abs(g.y - a.y) <= 1 && Math.abs(g.x - 200) <= 2 && Math.abs(g.x + g.w - 740) <= 2 && Math.abs(g.y + g.h - 340) <= 2, `group box ${J(g)} a ${J(a)}`);
      // drawn where the model says (the child is placed relative to its group)
      const box = await E(`(() => { const r = __msm.canvas.elNode('${A}').getBoundingClientRect(); const h = document.getElementById('canvas-slide-host').getBoundingClientRect(); const z = __msm.canvas.zoom; return [Math.round((r.left - h.left) / z), Math.round((r.top - h.top) / z)]; })()`);
      ok(Math.abs(box[0] - a.x) <= 2 && Math.abs(box[1] - a.y) <= 2, `drawn at ${box} model ${a.x},${a.y}`);
      await E('__msm.run("undo")'); await sleep(250);
      const a2 = await el(A), g2 = await el(G);
      ok(a2.x === 200 && a2.y === 200 && g2.y === 200, `undo ${J(a2)} ${J(g2)}`);
      noErrors();
    });

    await test('groups', 'arrow keys and a resize handle work on an object inside a group', async () => {
      const [x, y] = await at(650, 280);
      await click(x, y); await click(x, y);
      ok(await sel() === J([B]), 'ellipse selected');
      await key('ArrowRight', 'ArrowRight', 39, 8); // Shift: 10 px
      const b1 = await el(B);
      ok(b1.x === 570 && b1.parent === G, `nudged ${J(b1)}`);
      ok((await el(G)).w === 570 + 180 - 200, 'group box widened');
      // bottom-right handle of the selection
      const hd = await E(`(() => { const hs = [...document.querySelectorAll('#canvas-overlay .sel-handle, .sel-handle')].filter((h) => h.getClientRects().length); const rs = hs.map((h) => h.getBoundingClientRect()); const best = rs.sort((a, b) => (b.left + b.top) - (a.left + a.top))[0]; return best ? [best.left + best.width / 2, best.top + best.height / 2] : null; })()`);
      ok(hd, 'handle');
      const z = await E('__msm.canvas.zoom');
      await drag(hd[0], hd[1], hd[0] + 40 * z, hd[1] + 30 * z);
      const b2 = await el(B);
      // (an edge may snap to the slide's centre line or another object)
      ok(Math.abs(b2.w - 220) <= 12 && Math.abs(b2.h - 150) <= 12 && b2.x === 570 && b2.parent === G, `resized ${J(b2)}`);
      const g = await el(G);
      ok(Math.abs(g.x + g.w - (b2.x + b2.w)) <= 2 && Math.abs(g.y + g.h - (b2.y + b2.h)) <= 2, `group follows ${J(g)}`);
      noErrors();
    });

    await test('groups', 'double-click edits the text of an object inside a group; a shape without text gets some', async () => {
      await key('Escape', 'Escape', 27);
      const [x, y] = await at(320, 260);
      await dbl(x, y);
      ok(await E(`__msm.canvas.editing?.id === '${A}'`), `editing: ${await E('__msm.canvas.editing?.id || null')}`);
      await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
      await p.send('Input.insertText', { text: ' Beta' }); await sleep(200);
      await key('Escape', 'Escape', 27); await sleep(200);
      const a = await el(A);
      ok(a.text === 'Alpha Beta' && a.parent === G, `text ${J(a)}`);
      // the ellipse had no text
      const bb = await el(B);
      const [x2, y2] = await at(bb.x + bb.w / 2, bb.y + bb.h / 2);
      await key('Escape', 'Escape', 27);
      await dbl(x2, y2);
      ok(await E(`__msm.canvas.editing?.id === '${B}'`), 'editing the ellipse');
      await p.send('Input.insertText', { text: 'Gamma' }); await sleep(200);
      await key('Escape', 'Escape', 27); await sleep(200);
      ok((await el(B)).text === 'Gamma', `ellipse text ${J(await el(B))}`);
      ok(await E(`__msm.store.slide.elements.length === 1 && __msm.store.slide.elements[0].id === '${G}'`), 'still one group');
      noErrors();
    });

    await test('groups', 'duplicate and z-order stay inside the group; deleting down to one object dissolves the group', async () => {
      await E(`(__msm.store.select(['${B}']), 1)`);
      await E('__msm.run("duplicate")'); await sleep(200);
      const copy = await E('__msm.store.selection[0]');
      ok(copy !== B && (await el(copy)).parent === G, `copy in group: ${J(await el(copy))}`);
      ok(await E(`__msm.store.slide.elements.find((e) => e.id === '${G}').children.map((c) => c.id).join() === ['${A}', '${B}', '${copy}'].join()`), 'right above the original');
      await E('__msm.run("back")'); await sleep(200);
      ok(await E(`__msm.store.slide.elements.find((e) => e.id === '${G}').children[0].id === '${copy}'`), 'sent to the back inside the group');
      ok(await E('__msm.store.slide.elements.length === 1'), 'slide list unchanged');
      await E('__msm.run("delete")'); await sleep(200);
      ok((await el(G)) && (await el(A)).parent === G, 'two left, still a group');
      await E(`(__msm.store.select(['${B}']), 1)`);
      await E('__msm.run("delete")'); await sleep(200);
      ok(!(await el(G)) && (await el(A)) && (await el(A)).parent === null, `group dissolved, Alpha on the slide: ${J(await el(A))}`);
      await E('__msm.run("undo")'); await sleep(200);
      ok((await el(B))?.parent === G, 'undo brings the group back');
      noErrors();
    });

    await test('groups', 'a group from a PPTX file: its objects can be selected, moved and their text edited', async () => {
      // save this slide as PPTX and open it again (groups come back as groups)
      await E(`(async () => { const { docToBundle } = await import('/js/io/document.js'); const P = await import('/js/io/platform.js'); const bytes = await P.packBundle(docToBundle(__msm.store.doc, __msm.store.media), 'pptx'); const files = await import('/js/io/files.js'); await files.openBytes(bytes, 'grouped.pptx'); return 1; })()`);
      await sleep(800);
      const g = await E(`(() => { const g = __msm.store.slide.elements.find((e) => e.type === 'group'); return g ? { id: g.id, kids: g.children.map((c) => c.id), x: g.x, y: g.y } : null; })()`);
      ok(g && g.kids.length >= 2, `group came back: ${J(g)}`);
      const k0 = await el(g.kids[0]);
      const [x, y] = await at(k0.x + k0.w / 2, k0.y + k0.h / 2);
      await click(x, y); await click(x, y);
      ok(await sel() === J([g.kids[0]]), `child of the imported group: ${await sel()}`);
      await key('ArrowDown', 'ArrowDown', 40, 8);
      ok((await el(g.kids[0])).y === k0.y + 10, 'nudged');
      await dbl(x, y + 10 * (await E('__msm.canvas.zoom')));
      ok(await E(`__msm.canvas.editing?.id === '${g.kids[0]}'`), 'editing text of the imported child');
      await key('Escape', 'Escape', 27);
      noErrors();
    });

    await test('perf', 'a no-wrap text box keeps its width over redraws (it grew 3 px per pass: slides froze for seconds)', async () => {
      const r = await E(`(async () => {
        const { textBody, paragraph } = window.__model;
        const t = __msm.ops.insertText('Short line that does not wrap');
        __msm.ops.updateEl(t.id, 'nowrap', (o) => { o.w = 900; o.text.wrap = false; o.text.autofit = 'resize'; });
        await new Promise((r) => setTimeout(r, 300));
        const w1 = __msm.store.slide.elements.find((e) => e.id === t.id).w;
        const t0 = performance.now();
        for (let i = 0; i < 5; i++) { __msm.canvas.render(); await new Promise((r) => requestAnimationFrame(r)); }
        const ms = performance.now() - t0;
        const w2 = __msm.store.slide.elements.find((e) => e.id === t.id).w;
        const textW = (() => { const n = __msm.canvas.elNode(t.id); const rg = document.createRange(); rg.selectNodeContents(n.querySelector('.el-text-inner')); return [...rg.getClientRects()].reduce((m, q) => Math.max(m, q.width), 0) / __msm.canvas.zoom; })();
        return { w1, w2, ms: Math.round(ms), textW: Math.round(textW) };
      })()`);
      ok(r.w1 === r.w2, `width stable ${J(r)}`);
      ok(r.w1 < 600 && r.w1 >= r.textW, `fits the text, not the old box: ${J(r)}`);
      ok(r.ms < 2000, `redraws fast: ${J(r)}`);
      noErrors();
    });

    await test('open', 'the Open dialog lists every format first, PPT 97-2003 on its own, and All files', async () => {
      const f = await E(`import('/js/io/platform.js').then((P) => P.FILTERS.presentation)`);
      ok(f[0].extensions.includes('ppt') && f[0].extensions.includes('pptx') && f[0].extensions.includes('odp') && f[0].extensions.includes('spch'), J(f[0]));
      ok(f.some((x) => /PPT 97-2003/.test(x.name) && x.extensions.join() === 'ppt,pps,pot'), 'ppt entry');
      ok(f[f.length - 1].extensions.join() === '*' && f[f.length - 1].name === 'All files', 'all files');
      noErrors();
    });

  } finally {
    p?.close();
    await b.close();
  }
}
