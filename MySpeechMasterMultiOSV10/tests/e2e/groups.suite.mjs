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

    // where every object of the slide is drawn (screen boxes of the shapes' own pictures) — for
    // "ungroup / regroup keep everything where it was"
    const drawn = () => E(`(() => { const out = {}; for (const n of document.querySelectorAll('.slide-layer .el:not(.el-group)')) { const r = (n.querySelector(':scope > svg') || n).getBoundingClientRect(); out[n.dataset.id] = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; } return out; })()`);
    const sameDrawn = (a, b, tol = 2) => Object.keys(a).every((k) => b[k] && a[k].every((v, i) => Math.abs(v - b[k][i]) <= tol));

    await test('groups', 'Ungroup then Regroup (menu, Ctrl+Shift+J) on a rotated and flipped group: nothing moves on screen, the group comes back with its name', async () => {
      await E(`(async () => {
        __msm.run('new'); await new Promise((r) => setTimeout(r, 500));
        __msm.store.change('clear', () => { __msm.store.slide.elements = []; });
        const a = __msm.ops.insertShape('rightArrow', { x: 300, y: 200, w: 220, h: 100 });
        const b = __msm.ops.insertShape('triangle', { x: 560, y: 260, w: 120, h: 140 });
        __msm.ops.updateEl(b.id, 'r', (o) => { o.rot = 30; });
        __msm.store.select([a.id, b.id]); __msm.run('group');
        await new Promise((r) => setTimeout(r, 200));
        __msm.ops.updateSel('g', (g) => { g.rot = 40; g.flipH = true; g.name = 'Arrow and triangle'; });
        window.__gid = __msm.store.selection[0];
        return 1;
      })()`);
      await sleep(300);
      const before = await drawn();
      ok(Object.keys(before).length === 2, J(before));
      // Arrange menu › Ungroup through the command, then the context menu offers Regroup
      await E('__msm.run("ungroup")'); await sleep(300);
      ok(await E('__msm.store.slide.elements.length === 2 && __msm.store.selection.length === 2'), 'two objects selected');
      const after = await drawn();
      ok(sameDrawn(before, after), `ungroup keeps them in place:\n${J(before)}\n${J(after)}`);
      ok(await E(`__msm.store.slide.elements.every((e) => e.flipH) && __msm.store.slide.elements.map((e) => Math.round(e.rot)).join() === '40,10'`), `flip and rotation handed down: ${await E('JSON.stringify(__msm.store.slide.elements.map((e) => [e.rot, e.flipH]))')}`);
      // one of them selected is enough
      await E(`(__msm.store.select([__msm.store.slide.elements[1].id]), 1)`);
      const menu = await E(`import('/js/editor/menus.js').then((m) => m.elementMenu ? m.elementMenu(__msm.store.selected()[0]).filter(Boolean).map((i) => i.label) : [])`).catch(() => []);
      if (menu.length) ok(menu.includes('Regroup'), `context menu: ${J(menu)}`);
      ok(await E(`!!__msm.ops.regroupTarget()`), 'regroup possible');
      await key('J', 'KeyJ', 74, 2 | 8);   // Ctrl+Shift+J
      ok(await E(`__msm.store.slide.elements.length === 1 && __msm.store.slide.elements[0].id === window.__gid && __msm.store.slide.elements[0].name === 'Arrow and triangle'`), `regrouped ${await E('JSON.stringify(__msm.store.slide.elements.map((e) => [e.type, e.id, e.name]))')}`);
      ok(sameDrawn(before, await drawn()), 'regroup keeps them in place');
      ok(await E('Math.round(__msm.store.slide.elements[0].rot) === 40 && __msm.store.slide.elements[0].flipH'), 'rotation and flip back on the group');
      // undo / redo
      await E('__msm.run("undo")'); await sleep(200);
      ok(await E('__msm.store.slide.elements.length === 2'), 'undo regroup');
      noErrors();
    });

    await test('groups', 'objects inside a group can be grouped (a nested group); objects from different levels are refused', async () => {
      await E(`(async () => {
        __msm.store.change('clear', () => { __msm.store.slide.elements = []; });
        const ids = [0, 1, 2].map((i) => __msm.ops.insertShape('rect', { x: 150 + i * 220, y: 250, w: 160, h: 100 }).id);
        __msm.store.select(ids); __msm.run('group'); await new Promise((r) => setTimeout(r, 200));
        window.__ids = ids; window.__outer = __msm.store.selection[0];
        return 1;
      })()`);
      await E('(__msm.store.select(window.__ids.slice(0, 2)), 1)');
      await E('__msm.run("group")'); await sleep(200);
      const r = await E(`(() => { const g = __msm.store.slide.elements[0]; return { top: __msm.store.slide.elements.length, outer: g.id === window.__outer, kids: g.children.map((c) => c.type + (c.children ? c.children.length : '')), inner: g.children.find((c) => c.type === 'group')?.id === __msm.store.selection[0] }; })()`);
      ok(r.top === 1 && r.outer && r.kids.join() === 'group2,shape' && r.inner, `nested ${J(r)}`);
      // a rectangle on the slide and one inside the group: not grouped
      await E(`(() => { const s = __msm.ops.insertShape('ellipse', { x: 100, y: 500, w: 100, h: 80 }); __msm.store.select([s.id, window.__ids[2]]); return 1; })()`);
      await E('__msm.run("group")'); await sleep(200);
      ok(await E('__msm.store.slide.elements.length === 2 && !__msm.store.slide.elements.some((e) => e.type === "group" && e.children.length === 0)'), 'refused, no empty group');
      noErrors();
    });

    await test('groups', 'real mouse: Shift-click adds another object of the same group, Ctrl-click takes it off again', async () => {
      await E(`(async () => {
        __msm.store.change('clear', () => { __msm.store.slide.elements = []; });
        const ids = [0, 1, 2].map((i) => __msm.ops.insertShape('rect', { x: 150 + i * 220, y: 250, w: 160, h: 100 }).id);
        __msm.store.select(ids); __msm.run('group'); await new Promise((r) => setTimeout(r, 200));
        __msm.store.select([]); window.__ids = ids; return 1;
      })()`);
      const ids = await E('window.__ids');
      const pt = (i) => at(150 + i * 220 + 80, 300);
      const [x0, y0] = await pt(0), [x1, y1] = await pt(1), [x2, y2] = await pt(2);
      await click(x0, y0); await click(x0, y0);
      ok(await sel() === J([ids[0]]), 'first object');
      const shiftClick = async (x, y, mods) => { await mouse('mouseMoved', x, y); await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, modifiers: mods }); await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1, modifiers: mods }); await sleep(250); };
      await shiftClick(x2, y2, 8);
      ok(await sel() === J([ids[0], ids[2]]), `shift-click adds: ${await sel()}`);
      await shiftClick(x1, y1, 2);
      ok(await sel() === J([ids[0], ids[2], ids[1]]), `ctrl-click adds: ${await sel()}`);
      await shiftClick(x2, y2, 2);
      ok(await sel() === J([ids[0], ids[1]]), `ctrl-click again takes it off: ${await sel()}`);
      noErrors();
    });

    await test('groups', 'a whole group: the format bar and Format pane change fill, line and text of every object in it', async () => {
      await E(`(async () => {
        const { textBody, paragraph } = await import('/js/core/model.js');
        __msm.store.change('clear', () => { __msm.store.slide.elements = []; });
        const a = __msm.ops.insertShape('rect', { x: 200, y: 200, w: 240, h: 120 });
        __msm.ops.updateEl(a.id, 't', (o) => { o.text = textBody([paragraph('One')]); });
        const b = __msm.ops.insertShape('ellipse', { x: 560, y: 220, w: 180, h: 120 });
        __msm.ops.updateEl(b.id, 't', (o) => { o.text = textBody([paragraph('Two')]); });
        __msm.store.select([a.id, b.id]); __msm.run('group'); await new Promise((r) => setTimeout(r, 400));
        return 1;
      })()`);
      const fb = await E(`[...document.querySelectorAll('#format-bar .fb-group')].map((g) => g.classList.contains('is-off'))`);
      ok(fb.length && fb.every((off) => !off), `format bar on for a group: ${J(fb)}`);
      // Bold on the format bar (a real click)
      const bb = await E(`(() => { const b = [...document.querySelectorAll('#format-bar button')].find((x) => /^(Bold|굵게)/.test(x.title)); const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
      await click(bb[0], bb[1], 400);
      const r = await E(`(() => { const g = __msm.store.slide.elements[0]; return { type: g.type, bold: g.children.map((c) => c.text.paragraphs[0].runs.every((x) => x.b)), gtext: !!g.text }; })()`);
      ok(r.type === 'group' && r.bold.every(Boolean) && !r.gtext, `bold on both: ${J(r)}`);
      await E(`(__msm.ops.updateSel('fill', (x) => { if (x.type !== 'line') x.fill = { type: 'solid', color: '#112233' }; }), 1)`);
      ok(await E(`__msm.store.slide.elements[0].children.every((c) => c.fill?.color === '#112233') && !__msm.store.slide.elements[0].fill`), 'fill on every object, not the group');
      const sec = await E(`document.getElementById('right-panel').textContent`);
      ok(/Fill/.test(sec) && /Line/.test(sec), 'Format pane shows Fill and Line for a group');
      noErrors();
    });

    await test('groups', 'a line does not cover the text right above it (its padding lets clicks through); the line itself is still picked by its stroke', async () => {
      const ids = await E(`(async () => {
        const { textBody, paragraph } = await import('/js/core/model.js');
        __msm.store.change('clear', () => { __msm.store.slide.elements = []; });
        const t = __msm.ops.insertText('Title over a rule');
        __msm.ops.updateEl(t.id, 'p', (o) => { o.x = 40; o.y = 40; o.w = 800; o.h = 60; });
        const l = __msm.ops.insertLine('line', { x: 40, y: 110, w: 1000, h: 0 });
        __msm.ops.updateEl(l.id, 'w', (o) => { o.x = 40; o.y = 110; o.w = 1000; o.h = 0; o.line = { ...(o.line || {}), width: 8, color: '#c00000' }; });
        __msm.store.select([]);
        await new Promise((r) => setTimeout(r, 300));
        return [t.id, l.id];
      })()`);
      const [tx, ty] = await at(300, 80);
      await dbl(tx, ty);
      ok(await E(`__msm.canvas.editing?.id === '${ids[0]}'`), `text editing: ${await E('__msm.canvas.editing?.id || null')} sel ${await sel()}`);
      await key('Escape', 'Escape', 27); await key('Escape', 'Escape', 27);
      const [lx, ly] = await at(600, 112);
      await click(lx, ly);
      ok(await sel() === J([ids[1]]), `the line by its stroke: ${await sel()}`);
      noErrors();
    });

    await test('perf','a no-wrap text box keeps its width over redraws (it grew 3 px per pass: slides froze for seconds)', async () => {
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
