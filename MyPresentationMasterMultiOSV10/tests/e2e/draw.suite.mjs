// Package draw E2E: the Draw tab with real mouse / pen drags through CDP — pens (pressure),
// highlighter, the three erasers, lasso select and move, the ruler (wheel rotation, straight
// strokes), Ink to Shape for every shape kind, Convert to Shape, Ink Replay (progress), the
// Replay build, Ink to Text / Math through a fake Ollama vision model (and the offline message),
// pen presets, the Draw menu and PowerPoint export of native ink.
import http from 'node:http';
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

function fakeLocalAi() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Headers', '*');
      if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
      let body = '';
      req.on('data', (d) => { body += d; });
      req.on('end', () => {
        if (req.url.startsWith('/api/tags')) { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ models: [{ name: 'llava:7b' }] })); return; }
        if (req.url.startsWith('/api/show')) { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ capabilities: ['completion', 'vision'] })); return; }
        if (req.url.startsWith('/api/chat')) {
          const q = JSON.parse(body);
          srv.prompts = [...(srv.prompts || []), q.messages[0].content];
          const isText = /handwritten text/i.test(q.messages[0].content);
          const answer = !q.messages[0].images?.length ? 'no image' : isText ? '"Hello\nworld"' : '```latex\nx^{2}+y^{2}=r^{2}\n```';
          res.writeHead(200, { 'content-type': 'application/x-ndjson' });
          for (const part of answer.match(/.{1,5}/gs)) res.write(`${JSON.stringify({ message: { role: 'assistant', content: part }, done: false })}\n`);
          res.end(`${JSON.stringify({ message: { role: 'assistant', content: '' }, done: true })}\n`);
          return;
        }
        res.writeHead(404).end();
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

const HELPERS = `
window.__dt = {
  slide() { return __msm.store.slide; },
  inks() { return __msm.store.slide.elements.filter((e) => e.type === 'ink'); },
  byId(id) { return __msm.store.slide.elements.find((e) => e.id === id); },
  clear() { __msm.store.select([]); const s = __msm.store.slide; __msm.store.change('clear', () => { s.elements = []; s.animations = []; }); return import('./js/draw/drawMode.js').then((m) => { m.draw.inkToShape = false; m.draw.ruler = null; m.draw.session = null; m.draw.emit('change'); return 1; }); },
  scr(x, y) { const r = document.getElementById('canvas-slide-host').getBoundingClientRect(); const z = __msm.canvas.zoom; return { x: r.left + x * z, y: r.top + y * z }; },
  rect(sel) { const el = typeof sel === 'string' ? document.querySelector(sel) : sel; if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; },
  visible(id) { return !!document.querySelector('#' + id + '-overlay.visible'); },
  menuRow(text) { const rows = [...document.querySelectorAll('#context-menu .ctx-item, .ctx-submenu .ctx-item')].filter((r) => r.getClientRects().length && getComputedStyle(r).visibility !== 'hidden'); const lab = (r) => (r.querySelector('.ctx-label')?.textContent || '').trim(); return rows.reverse().find((r) => lab(r) === text) || rows.find((r) => lab(r).startsWith(text)); },
  lastShapes() { return __msm.store.slide.elements.filter((e) => e.type !== 'ink'); },
};
1`;

export async function run(url, test) {
  const ai = await fakeLocalAi();
  const aiUrl = `http://127.0.0.1:${ai.address().port}`;
  const b = await launch({ width: 1500, height: 950 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.waitFor('document.body.dataset.ready === "1"', 20000);
    await p.eval(`__msm.settings.save = () => {}; localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0, showStart: false, ai: { provider: 'localAi', localAiUrl: '${aiUrl}', localAiModel: 'llava:7b' } })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED|requestIdleCallback/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = (type, x, y, buttons = 0, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? (buttons ? 'left' : 'none') : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, modifiers: extra.modifiers || 0, ...(extra.pointerType ? { pointerType: extra.pointerType } : {}), ...(extra.force != null ? { force: extra.force } : {}) });
    const click = async (x, y) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, 1); await mouse('mouseReleased', x, y, 0); await sleep(150); };
    const clickSel = async (sel) => { const r = await E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`); ok(r, `no element ${sel}`); await click(r.x, r.y); };
    /** A real drag through slide points [[x, y, force?], …]. */
    const drawSlide = async (pts, { pen = false, wait = 6 } = {}) => {
      const s = [];
      for (const q of pts) s.push({ ...(await E(`__dt.scr(${q[0]}, ${q[1]})`)), force: q[2] });
      const ex = (i) => (pen ? { pointerType: 'pen', force: s[i].force ?? 0.5 } : {});
      await mouse('mouseMoved', s[0].x, s[0].y, 0, ex(0));
      await mouse('mousePressed', s[0].x, s[0].y, 1, ex(0));
      for (let i = 1; i < s.length; i++) { await mouse('mouseMoved', s[i].x, s[i].y, 1, ex(i)); if (wait) await sleep(wait); }
      await mouse('mouseReleased', s.at(-1).x, s.at(-1).y, 0, ex(s.length - 1));
      await sleep(180);
    };
    const seg = (a, b2, n = 12) => Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b2[0] - a[0]) * i) / n, a[1] + ((b2[1] - a[1]) * i) / n]);
    const poly = (v, n = 10) => [...v.flatMap((a, i) => seg(a, v[(i + 1) % v.length], n).slice(0, -1)), [v[0][0] + (v[1][0] - v[0][0]) * 0.06, v[0][1] + (v[1][1] - v[0][1]) * 0.06]];
    const regular = (n, cx, cy, r, start = -90) => Array.from({ length: n }, (_, i) => { const a = ((start + (360 / n) * i) * Math.PI) / 180; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r]; });
    const wobble = (pts, amp = 1.2) => pts.map(([x, y], i) => [x + Math.sin(i * 1.7) * amp, y + Math.cos(i * 2.3) * amp]);
    const openBar = () => E('(async () => { const m = await import("./js/draw/drawMode.js"); if (!m.draw.open) { m.setOpen(true); await new Promise((r) => setTimeout(r, 120)); } return 1; })()');
    const barBtn = async (cmd) => { await openBar(); await clickSel(`#draw-bar [data-cmd="${cmd}"]`); };
    const penBtn = async (id) => { await openBar(); await clickSel(`#draw-bar [data-pen="${id}"]`); };

    await test('setup', 'boot and a blank slide', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await sleep(300);
      await E(HELPERS);
      await E('__msm.run("new")');
      await sleep(500);
      await E('__dt.clear(); __msm.ui.setLeftTab("slides"); 1');
      noErrors();
    });

    await test('tab', '[F:DRAW-015] the toolbar Draw button opens the Draw tab; every button has a coloured icon; the bar is never clipped', async () => {
      await clickSel('#tb-drawTab');
      await sleep(200);
      ok(await E('!document.getElementById("draw-bar").hidden'), 'bar shown');
      const info = await E('(() => { const bar = document.getElementById("draw-bar"); const bs = [...bar.querySelectorAll("button")]; return { n: bs.length, noIcon: bs.filter((b) => !b.querySelector("svg")).length, clipped: bs.filter((b) => { const r = b.getBoundingClientRect(), br = bar.getBoundingClientRect(); return r.right > br.right + 1 || r.bottom > br.bottom + 1; }).length, pens: bar.querySelectorAll("[data-pen]").length }; })()');
      ok(info.n >= 20 && info.noIcon === 0 && info.clipped === 0 && info.pens === 6, JSON.stringify(info));
      ok(await E('document.getElementById("tb-drawTab").classList.contains("active")'), 'toolbar button shows the state');
      ok(await E('!!document.getElementById("menubar-draw")'), 'Draw menu in the menu bar');
      noErrors();
    });

    await test('pen', '[F:DRAW-001][F:DRAW-016] pen: a real drag makes an ink object; strokes drawn right after join it; Select ends drawing', async () => {
      await penBtn('p2');
      ok(await E('__msm.canvas.tool?.draw === "pen"'), 'pen tool active');
      await drawSlide(wobble(Array.from({ length: 40 }, (_, i) => [200 + i * 8, 200 + Math.sin(i / 5) * 40])));
      let inks = await E('__dt.inks().map((e) => ({ n: e.strokes.length, c: e.strokes[0].color, pts: e.strokes[0].pts.length, tool: e.strokes[0].tool }))');
      ok(inks.length === 1 && inks[0].n === 1 && inks[0].c === '#e71224' && inks[0].pts > 5 && inks[0].tool === 'pen', JSON.stringify(inks));
      ok(await E('!!document.querySelector("#canvas-slide-host .el-ink svg.ink-svg path.ink-s")'), 'drawn as SVG');
      await drawSlide(seg([200, 300], [500, 300], 20));
      inks = await E('__dt.inks().map((e) => ({ n: e.strokes.length, t: e.strokes[1]?.pts[0][3] }))');
      ok(inks.length === 1 && inks[0].n === 2 && inks[0].t > 0, `grouped with timing ${JSON.stringify(inks)}`);
      await barBtn('drawSelect');
      ok(await E('!__msm.canvas.tool'), 'Select stops drawing');
      noErrors();
    });

    await test('pen', '[F:DRAW-001] pen pressure: a stylus drag with changing force draws a variable-width outline', async () => {
      await E('__dt.clear(); 1');
      await penBtn('p1');
      const pts = Array.from({ length: 30 }, (_, i) => [200 + i * 12, 420, 0.1 + (i / 29) * 0.85]);
      await drawSlide(pts, { pen: true });
      const st = await E('__dt.inks()[0].strokes[0]');
      const ps = st.pts.map((q) => q[2]);
      ok(Math.max(...ps) - Math.min(...ps) > 0.4, `pressure recorded ${JSON.stringify(ps)}`);
      ok(await E('/Z$/.test(document.querySelector("#canvas-slide-host .el-ink path.ink-s").getAttribute("d")) && document.querySelector("#canvas-slide-host .el-ink path.ink-s").getAttribute("fill") !== "none"'), 'filled outline');
      noErrors();
    });

    await test('pen', '[F:DRAW-003][F:DRAW-002][F:DRAW-004] highlighter, pencil and an effect pen draw with their looks', async () => {
      await E('__dt.clear(); 1');
      await penBtn('p5');
      await drawSlide(seg([150, 500], [600, 500], 24));
      await sleep(2700);   // a new ink object (not grouped)
      await penBtn('p4');
      await drawSlide(seg([150, 600], [600, 560], 24));
      await sleep(2700);
      await penBtn('p3');
      await drawSlide(seg([700, 300], [1000, 450], 24));
      const tools = await E('__dt.inks().map((e) => e.strokes[0].tool + ":" + e.strokes[0].effect)');
      ok(JSON.stringify(tools) === JSON.stringify(['highlighter:none', 'pencil:none', 'pen:galaxy']), JSON.stringify(tools));
      const looks = await E('(() => { const n = [...document.querySelectorAll("#canvas-slide-host .el-ink")]; return { hl: n[0].innerHTML.includes("mix-blend-mode:multiply"), pencil: n[1].innerHTML.includes("feTurbulence"), galaxy: n[2].innerHTML.includes("<pattern") && n[2].innerHTML.includes("linearGradient") }; })()');
      ok(looks.hl && looks.pencil && looks.galaxy, JSON.stringify(looks));
      noErrors();
    });

    await test('eraser', '[F:DRAW-012][F:DRAW-009] stroke eraser: dragging across a stroke removes it (one undo step)', async () => {
      await E('__dt.clear(); 1');
      await penBtn('p1');
      await drawSlide(seg([200, 200], [700, 200], 25));
      await drawSlide(seg([200, 260], [700, 260], 25));
      ok(await E('__dt.inks()[0].strokes.length') === 2, 'two strokes');
      await clickSel('#db-eraser-menu');
      await sleep(250);
      await E('__dt.menuRow("Stroke Eraser").click(); 1');
      await sleep(150);
      ok(await E('__msm.canvas.tool?.draw === "eraser"'), 'eraser active');
      await drawSlide(seg([400, 150], [420, 230], 8));
      ok(await E('__dt.inks()[0].strokes.length') === 1, 'one stroke left');
      await E('__msm.run("undo"); 1');
      await sleep(150);
      ok(await E('__dt.inks()[0].strokes.length') === 2, 'undo brings it back');
      noErrors();
    });

    await test('eraser', '[F:DRAW-010] point eraser splits a stroke where it rubs', async () => {
      await E('__dt.clear(); 1');
      await penBtn('p1');
      await drawSlide(seg([200, 300], [800, 300], 30));
      await barBtn('drawEraser');
      await E('__msm.run("drawEraserPoint"); 1');
      await drawSlide(seg([500, 250], [500, 350], 10));
      const st = await E('__dt.inks()[0].strokes.map((s) => s.pts.length)');
      ok(st.length === 2, `two pieces ${JSON.stringify(st)}`);
      noErrors();
    });

    await test('eraser', '[F:DRAW-011] segment eraser removes a piece up to the crossing with other ink', async () => {
      await E('__dt.clear(); 1');
      await penBtn('p1');
      await drawSlide(seg([200, 300], [800, 300], 30));
      await drawSlide(seg([500, 150], [500, 450], 20));
      await E('__msm.run("drawEraserSegment"); 1');
      ok(await E('__msm.canvas.tool?.draw === "eraser"'), 'eraser');
      await drawSlide([[700, 297], [700, 303]]);
      const s = await E('__dt.inks()[0]');
      const abs = await E('(async () => { const G = await import("./js/draw/inkGeom.js"); return G.toSlideStrokes(__dt.inks()[0]).map((s) => [Math.min(...s.pts.map((q) => q[0])), Math.max(...s.pts.map((q) => q[0]))]); })()');
      ok(s.strokes.length === 2, `the horizontal piece right of the crossing is gone ${JSON.stringify(abs)}`);
      const h = abs.find((r) => r[1] - r[0] > 100);
      ok(h && Math.abs(h[1] - 500) < 6 && Math.abs(h[0] - 200) < 6, `left piece 200..500: ${JSON.stringify(abs)}`);
      noErrors();
    });

    await test('lasso', '[F:DRAW-017] lasso select: a loop picks the enclosed ink strokes (splitting ink) and objects; dragging inside moves them', async () => {
      await E('__dt.clear(); 1');
      await penBtn('p1');
      await drawSlide(seg([150, 150], [350, 150], 12));
      await drawSlide(seg([450, 150], [650, 150], 12));   // same ink object, outside the loop
      await E('(() => { const el = __msm.ops.insertShape("rect", { x: 160, y: 250, w: 150, h: 100 }); __msm.store.select([]); })(); 1');
      ok(await E('__dt.inks().length') === 1 && await E('__dt.inks()[0].strokes.length') === 2, 'one ink with two strokes');
      await barBtn('drawLasso');
      await drawSlide([...seg([100, 100], [420, 100], 8), ...seg([420, 100], [420, 400], 8), ...seg([420, 400], [100, 400], 8), ...seg([100, 400], [100, 110], 8)]);
      const sel = await E('__msm.store.selected().map((e) => e.type + ":" + (e.strokes ? e.strokes.length : 0)).sort()');
      ok(JSON.stringify(sel) === JSON.stringify(['ink:1', 'shape:0']), `selected ${JSON.stringify(sel)}`);
      ok(await E('__dt.inks().length') === 2, 'the ink was split');
      const before = await E('__msm.store.selected().map((e) => e.x)');
      ok(await E('__msm.canvas.tool?.draw === "lasso"'), 'lasso stays the tool');
      await sleep(700);   // the Format pane may open for the selection and change the zoom: let it settle
      const before2 = await E('__msm.store.selected().map((e) => e.x)');
      ok(JSON.stringify(before2) === JSON.stringify(before), 'unchanged before the move');
      await drawSlide(seg([230, 300], [330, 340], 10));
      const after = await E('__msm.store.selected().map((e) => e.x)');
      // (the pane beside the canvas may still be settling and change the zoom: check they moved together, to the right)
      const d0 = after[0] - before[0];
      ok(d0 > 40 && after.every((x, i) => Math.abs(x - before[i] - d0) < 0.5), `moved together: ${before} → ${after}`);
      noErrors();
    });

    await test('ruler', '[F:DRAW-013] ruler: shown on the slide, turned with the wheel, a stroke along its edge is straight', async () => {
      await E('__dt.clear(); 1');
      await barBtn('drawRuler');
      await sleep(150);
      ok(await E('!!document.getElementById("draw-ruler")'), 'ruler shown');
      const rc = await E('__dt.rect("#draw-ruler .dr-angle")');
      for (let i = 0; i < 30; i++) await p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: rc.x, y: rc.y, deltaX: 0, deltaY: 100 });
      await sleep(150);
      ok(await E('Number(document.getElementById("draw-ruler").dataset.angle)') === 30, `angle ${await E('document.getElementById("draw-ruler").dataset.angle')}`);
      ok(/30°/.test(await E('document.querySelector("#draw-ruler .dr-angle").textContent')), 'angle shown');
      const ruler = await E('(async () => (await import("./js/draw/drawMode.js")).draw.ruler)()');
      await penBtn('p1');
      const a = (ruler.angle * Math.PI) / 180;
      const pts = Array.from({ length: 25 }, (_, i) => [ruler.x + (i * 16 - 200) * Math.cos(a) + 6 * Math.sin(a) + Math.sin(i) * 3, ruler.y + (i * 16 - 200) * Math.sin(a) - 6 * Math.cos(a) + Math.cos(i) * 3]);
      await drawSlide(pts);
      const abs = await E('(async () => { const G = await import("./js/draw/inkGeom.js"); return G.toSlideStrokes(__dt.inks()[0])[0].pts; })()');
      const slope = Math.atan2(abs.at(-1)[1] - abs[0][1], abs.at(-1)[0] - abs[0][0]) * 180 / Math.PI;
      ok(Math.abs(slope - 30) < 0.5, `stroke at ${slope}°`);
      const off = abs.map((q) => Math.abs((q[0] - ruler.x) * Math.sin(a) - (q[1] - ruler.y) * Math.cos(a)));
      ok(Math.max(...off) < 0.6, `every point on the edge (max ${Math.max(...off)})`);
      await barBtn('drawRuler');
      ok(await E('!document.getElementById("draw-ruler")'), 'ruler hidden');
      noErrors();
    });

    await test('shape', '[F:DRAW-020] Ink to Shape: rectangle, triangle, circle, ellipse, line, arrow, pentagon, hexagon, star and diamond drawn with the mouse', async () => {
      await E('__dt.clear(); 1');
      await barBtn('drawInkToShape');
      ok(await E('(async () => (await import("./js/draw/drawMode.js")).draw.inkToShape)()'), 'mode on');
      await penBtn('p2');
      const ell = (cx, cy, rx, ry) => Array.from({ length: 50 }, (_, i) => [cx + Math.cos((i / 46) * Math.PI * 2) * rx, cy + Math.sin((i / 46) * Math.PI * 2) * ry]);
      const cases = [
        ['rect', poly([[60, 60], [260, 60], [260, 180], [60, 180]])],
        ['triangle', poly([[400, 40], [500, 200], [300, 200]])],
        ['ellipse:circle', ell(650, 120, 80, 80)],
        ['ellipse', ell(950, 120, 140, 70)],
        ['line', seg([60, 300], [360, 300], 20)],
        ['line:arrow', [...seg([450, 300], [750, 300], 20), [735, 288], [728, 282], [738, 292], [750, 300], [738, 310], [728, 318]]],
        ['pentagon', poly(regular(5, 160, 520, 100))],
        ['hexagon', poly(regular(6, 420, 520, 100, 0))],
        ['star5', (() => { const v = regular(5, 680, 520, 110); return poly([v[0], v[2], v[4], v[1], v[3]], 14); })()],
        ['diamond', poly([[950, 410], [1060, 520], [950, 630], [840, 520]])],
      ];
      for (const [, pts] of cases) await drawSlide(wobble(pts, 1));
      const got = await E('__dt.lastShapes().map((e) => e.type === "line" ? (e.line.tail === "triangle" ? "line:arrow" : "line") : e.shape + (e.shape === "ellipse" && Math.abs(e.w - e.h) < 1 ? ":circle" : ""))');
      ok(JSON.stringify(got) === JSON.stringify(cases.map((c) => c[0])), `got ${JSON.stringify(got)}`);
      ok(await E('__dt.inks().length') === 0, 'no ink left');
      const style = await E('__dt.lastShapes()[0]');
      ok(style.line.color === '#e71224' && style.fill.type === 'none', 'keeps the pen colour, no fill');
      // a separate "V" next to a converted line's end makes it an arrow
      await drawSlide(seg([60, 680], [400, 680], 20));
      await drawSlide([[380, 665], [400, 680], [380, 695]]);
      ok(await E('__dt.lastShapes().at(-1).line.tail') === 'triangle', 'second-stroke arrow head');
      await barBtn('drawInkToShape');
      noErrors();
    });

    await test('shape', '[F:DRAW-021] Convert to Shape turns selected ink that looks like shapes into shapes', async () => {
      await E('__dt.clear(); 1');
      await penBtn('p1');
      await drawSlide(Array.from({ length: 50 }, (_, i) => [400 + Math.cos((i / 46) * Math.PI * 2) * 100, 350 + Math.sin((i / 46) * Math.PI * 2) * 100]));
      ok(await E('__dt.inks().length') === 1, 'ink');
      await E('__msm.store.select([__dt.inks()[0].id]); 1');
      await sleep(100);
      await barBtn('drawConvertShape');
      ok(await E('__dt.inks().length') === 0 && await E('__msm.store.selected()[0]?.shape') === 'ellipse', 'ellipse');
      noErrors();
    });

    await test('replay', '[F:DRAW-024] Ink Replay plays the drawing back: progress grows, pause, rewind, forward', async () => {
      await E('__dt.clear(); 1');
      await penBtn('p1');
      await drawSlide(seg([200, 200], [700, 200], 30), { wait: 15 });
      await drawSlide(seg([200, 300], [700, 300], 30), { wait: 15 });
      await barBtn('drawSelect');
      await E('__msm.store.select([__dt.inks()[0].id]); 1');
      await sleep(100);
      await barBtn('drawReplay');
      ok(await E('!!document.getElementById("ink-replay")'), 'replay bar');
      await sleep(150);
      const p1 = Number(await E('document.getElementById("ink-replay").dataset.progress'));
      const partial = await E('document.querySelectorAll("#canvas-slide-host .el-ink path.ink-s").length');
      await sleep(500);
      const p2 = Number(await E('document.getElementById("ink-replay").dataset.progress'));
      ok(p2 > p1, `progress ${p1} → ${p2}`);
      ok(partial <= 2, 'drawn stroke by stroke');
      await p.waitFor('Number(document.getElementById("ink-replay").dataset.progress) >= 1', 8000);
      ok(await E('document.querySelectorAll("#canvas-slide-host .el-ink path.ink-s").length') === 2, 'complete at the end');
      await clickSel('#ink-replay .rp-rew');
      const back = Number(await E('document.getElementById("ink-replay").dataset.progress'));
      ok(back < 1, `rewind ${back}`);
      await clickSel('#ink-replay .rp-fwd');
      ok(Number(await E('document.getElementById("ink-replay").dataset.progress')) > back, 'forward');
      await clickSel('#ink-replay .rp-close');
      ok(await E('!document.getElementById("ink-replay")'), 'closed');
      noErrors();
    });

    await test('replay', '[F:DRAW-025] Replay animation and Line Draw on ink redraw it along its strokes in the show engine', async () => {
      await E('__msm.store.select([__dt.inks()[0].id]); 1');
      await barBtn('drawAddReplay');
      const a = await E('__msm.store.slide.animations.at(-1)');
      ok(a.effect === 'replay' && a.kind === 'entrance' && a.duration >= 0.5, JSON.stringify(a));
      const res = await E(`(async () => {
        const fx = await import('./js/show/effects.js');
        const el = __dt.inks()[0];
        const host = document.querySelector('#canvas-slide-host .el-ink').cloneNode(true);
        document.body.appendChild(host);
        const out = {};
        for (const effect of ['replay', 'lineDraw']) {
          const anims = fx.playBuild({ kind: 'entrance', effect, duration: 1, delay: 0 }, host, { box: el, size: { w: 1280, h: 720 }, node: host, resolveColor: (c) => c });
          anims.forEach((x) => x.pause());
          anims.forEach((x) => { x.currentTime = 500; });
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const mid = host.querySelectorAll('path.ink-s').length;
          anims.forEach((x) => x.finish());
          await new Promise((r) => setTimeout(r, 50));
          out[effect] = { mid, end: host.querySelectorAll('path.ink-s').length };
        }
        host.remove();
        return out;
      })()`);
      ok(res.replay.mid === 1 && res.replay.end === 2 && res.lineDraw.mid >= 1 && res.lineDraw.end === 2, JSON.stringify(res));
      noErrors();
    });

    await test('ai', '[F:DRAW-022] Ink to Text: the vision model reads the handwriting; Replace puts a text box in its place', async () => {
      await E('__msm.store.select([__dt.inks()[0].id]); 1');
      const box = await E('({ x: __dt.inks()[0].x, y: __dt.inks()[0].y })');
      await barBtn('drawInkToText');
      await p.waitFor('__dt.visible("inkai")', 5000);
      await p.waitFor('document.querySelector("#inkai-overlay .ink-ai-out").value.length > 0', 8000);
      ok(await E('document.querySelector("#inkai-overlay .ink-ai-out").value') === 'Hello\nworld', 'cleaned text');
      ok(await E('document.querySelector("#inkai-overlay .ink-ai-pic").naturalWidth > 50'), 'ink picture sent and shown');
      await E('document.querySelector("#inkai-overlay .dialog-footer button.primary").click(); 1');
      await sleep(300);
      const t = await E('__msm.store.selected()[0]');
      ok(t.type === 'text' && t.text.paragraphs.map((q) => q.runs.map((r) => r.text).join('')).join('|') === 'Hello|world', JSON.stringify(t.text?.paragraphs?.length));
      ok(Math.abs(t.x - box.x) < 1 && await E('__dt.inks().length') === 0, 'in place of the ink');
      ok(/handwritten text/i.test(ai.prompts.at(-1)), 'text prompt');
      noErrors();
    });

    await test('ai', '[F:DRAW-023] Ink to Math: LaTeX from the vision model becomes an equation', async () => {
      await penBtn('p1');
      await drawSlide(seg([300, 500], [500, 560], 16));
      await barBtn('drawSelect');
      await E('__msm.store.select([__dt.inks()[0].id]); 1');
      await barBtn('drawInkToMath');
      await p.waitFor('__dt.visible("inkai") && document.querySelector("#inkai-overlay .ink-ai-out").value.length > 0', 8000);
      ok(await E('document.querySelector("#inkai-overlay .ink-ai-out").value') === 'x^{2}+y^{2}=r^{2}', 'latex');
      ok(await E('!!document.querySelector("#inkai-overlay .ink-ai-prev math")'), 'math preview');
      await E('document.querySelector("#inkai-overlay .dialog-footer button.primary").click(); 1');
      await sleep(300);
      ok(await E('__msm.store.selected()[0]?.type') === 'equation' && await E('__msm.store.selected()[0]?.latex') === 'x^{2}+y^{2}=r^{2}', 'equation');
      noErrors();
    });

    await test('ai', '[F:DRAW-022] offline: no AI server gives a clear message (and the result can still be typed)', async () => {
      await E(`__msm.settings.set('ai', { ...__msm.settings.get('ai'), localAiUrl: 'http://127.0.0.1:9' }); 1`);
      await penBtn('p1');
      await drawSlide(seg([300, 400], [500, 420], 10));
      await barBtn('drawSelect');
      await E('__msm.store.select([__dt.inks()[0].id]); 1');
      await barBtn('drawInkToText');
      await p.waitFor('document.querySelector("#inkai-overlay .ink-ai-status.err")', 8000);
      const msg = await E('document.querySelector("#inkai-overlay .ink-ai-status").textContent');
      ok(/Cannot reach the Ollama server/.test(msg) && /offline/i.test(msg), msg);
      await E('document.querySelector("#inkai-overlay .dialog-close-btn").click(); 1');
      await sleep(200);
      await E(`__msm.settings.set('ai', { ...__msm.settings.get('ai'), localAiUrl: '${aiUrl}' }); 1`);
      errorsSince();
    });

    await test('pens', '[F:DRAW-006][F:DRAW-018][F:DRAW-019] Add Pen with an effect; the pen menu (second click) changes thickness; Remove Pen', async () => {
      const n0 = await E('document.querySelectorAll("#draw-bar [data-pen]").length');
      await E('__msm.run("drawAddPen"); 1');
      await p.waitFor('__dt.visible("pensettings")', 4000);
      await E('document.querySelector("#pensettings-overlay .pen-fxb[data-fx=rainbow]").click(); 1');
      await E('document.querySelector("#pensettings-overlay .dialog-footer button.primary").click(); 1');
      await sleep(300);
      ok(await E('document.querySelectorAll("#draw-bar [data-pen]").length') === n0 + 1, 'a new pen');
      const pen = await E('(async () => (await import("./js/draw/drawMode.js")).draw.pen)()');
      ok(pen.effect === 'rainbow' && pen.tool === 'pen', JSON.stringify(pen));
      // second press on the active pen → its menu
      await clickSel(`#draw-bar [data-pen="${pen.id}"]`);
      await sleep(300);
      ok(await E('!!__dt.menuRow("Thickness") && !!__dt.menuRow("Remove Pen")'), 'pen menu');
      const row = await E('(() => { const r = __dt.menuRow("Thickness").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()');
      for (let k = 0; k < 6 && !(await E('!!__dt.menuRow("10 px (2.65 mm)")')); k++) { await mouse('mouseMoved', row.x + (k % 2) * 6, row.y); await sleep(250); }
      await E('__dt.menuRow("10 px (2.65 mm)").click(); 1');
      await sleep(200);
      ok(await E('(async () => (await import("./js/draw/drawMode.js")).draw.pen.width)()') === 10, 'thickness');
      await E('__msm.run("drawPenSettings"); 1');
      await p.waitFor('__dt.visible("pensettings")', 4000);
      ok(await E('document.querySelector("#pensettings-overlay .pen-fxb.on")?.dataset.fx') === 'rainbow', 'Pen Settings shows the current pen');
      await E('[...document.querySelectorAll("#pensettings-overlay .pen-color")].find((b) => b.dataset.c === "#0099ff").click(); document.querySelector("#pensettings-overlay .dialog-footer button.primary").click(); 1');
      await sleep(200);
      ok(await E('(async () => (await import("./js/draw/drawMode.js")).draw.pen)()').then((x) => x.color === '#0099ff' && x.effect === 'none'), 'colour from Pen Settings');
      await E('__msm.run("drawRemovePen"); 1');
      await sleep(200);
      ok(await E('document.querySelectorAll("#draw-bar [data-pen]").length') === n0, 'removed');
      noErrors();
    });

    await test('pens', '[F:DRAW-007][F:DRAW-008][F:DRAW-005][F:DRAW-014] Add Pencil / Highlighter, drawing options (smoothing) and Draw with Touch', async () => {
      await E('__msm.run("drawAddHighlighter"); 1');
      await p.waitFor('__dt.visible("pensettings")', 4000);
      ok(await E('document.querySelector("#pensettings-overlay .seg button.on").title') === 'Highlighter', 'highlighter kind');
      await E('document.querySelector("#pensettings-overlay .dialog-footer button.primary").click(); 1');
      await sleep(200);
      ok(await E('(async () => (await import("./js/draw/drawMode.js")).draw.pen.tool)()') === 'highlighter', 'added');
      await E('__msm.run("drawRemovePen"); 1');
      await E('__msm.run("drawAddPencil"); 1');
      await p.waitFor('__dt.visible("pensettings")', 4000);
      await E('document.querySelector("#pensettings-overlay .dialog-footer button.primary").click(); 1');
      await sleep(200);
      ok(await E('(async () => (await import("./js/draw/drawMode.js")).draw.pen.tool)()') === 'pencil', 'pencil added');
      await E('__msm.run("drawRemovePen"); 1');
      await E('__msm.run("drawOptions"); 1');
      await p.waitFor('__dt.visible("drawoptions")', 4000);
      await E('(() => { const r = document.querySelector("#drawoptions-overlay input[type=range]"); r.value = "100"; r.dispatchEvent(new Event("input")); r.dispatchEvent(new Event("change")); })(); 1');
      await E('document.querySelector("#drawoptions-overlay .dialog-footer button.primary").click(); 1');
      await sleep(200);
      ok(await E('__msm.settings.get("drawSmoothing")') === 1, 'smoothing saved');
      // smoothing at 100 % makes a jittery stroke smoother than at 0 %
      // the zig-zag's height (slide px) of the last ink's stroke: smoothing flattens it
      const rough = async () => E('(async () => { const ys = (await import("./js/draw/inkGeom.js")).toSlideStrokes(__dt.inks().at(-1))[0].pts.slice(3, -3).map((q) => q[1]); return Math.max(...ys) - Math.min(...ys); })()');
      await E('__dt.clear(); 1');
      await penBtn('p1');
      const zig = Array.from({ length: 40 }, (_, i) => [200 + i * 10, 300 + (i % 2 ? 6 : -6)]);
      await drawSlide(zig);
      const r100 = await rough();
      await E('__msm.settings.set("drawSmoothing", 0); 1');
      await sleep(2700);
      await drawSlide(zig.map(([x, y]) => [x, y + 200]));
      const r0 = await rough();
      ok(r100 < r0 * 0.6, `smoothing ${r100} vs ${r0}`);
      const t0 = await E('__msm.settings.get("drawTouch") !== false');
      await barBtn('drawTouch');
      ok(await E('__msm.settings.get("drawTouch") !== false') === !t0, 'Draw with Touch toggles');
      await barBtn('drawTouch');
      noErrors();
    });

    await test('menu', '[F:DRAW-028][F:DRAW-029] Draw menu rows; Erase All Ink on Slide; ink can be moved, resized and recoloured', async () => {
      await E('__dt.clear(); 1');
      await penBtn('p1');
      await drawSlide(seg([300, 300], [600, 360], 16));
      await barBtn('drawSelect');
      const id = await E('__dt.inks()[0].id');
      // select by clicking the stroke, then recolour in the Format pane
      const mid = await E(`(() => { const p = document.querySelector('#canvas-slide-host .el-ink path.ink-hit'); const l = p.getTotalLength(); const pt = p.getPointAtLength(l / 2); const m = p.getScreenCTM(); return { x: m.a * pt.x + m.c * pt.y + m.e, y: m.b * pt.x + m.d * pt.y + m.f }; })()`);
      await click(mid.x, mid.y);
      ok(await E(`__msm.store.selection[0] === '${id}'`), 'a click on the stroke selects the ink');
      const x0 = await E('__dt.inks()[0].x');
      await mouse('mouseMoved', mid.x, mid.y); await mouse('mousePressed', mid.x, mid.y, 1);
      for (let i = 1; i <= 8; i++) { await mouse('mouseMoved', mid.x + i * 10, mid.y, 1); await sleep(16); }
      await mouse('mouseReleased', mid.x + 80, mid.y, 0); await sleep(200);
      const moved = (await E('__dt.inks()[0].x')) - x0, want = 80 / (await E('__msm.canvas.zoom'));
      ok(Math.abs(moved - want) < 12, `moved ${moved} (dragged ${want})`);
      await E(`(async () => { (await import('./js/draw/drawMode.js')).restyleSelectedInk({ color: '#00b050', width: 8 }); return 1; })()`);
      ok(await E('__dt.inks()[0].strokes[0].color') === '#00b050', 'recoloured');
      await E(`__msm.store.change('size', () => { const e = __dt.inks()[0]; e.w *= 2; e.h *= 2; }); 1`);
      ok(await E('document.querySelector("#canvas-slide-host .el-ink svg").getAttribute("width")') === String(await E('Math.round(__dt.inks()[0].w * 100) / 100')), 'resized drawing');
      ok(await E('!!document.querySelector("#inspector .ink-sec")'), 'Ink section in the Format pane');
      // Draw menu
      await E(`document.getElementById('menubar-draw').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); 1`);
      await sleep(250);
      const rows = await E('[...document.querySelectorAll("#context-menu .ctx-item .ctx-label")].map((x) => x.textContent.trim())');
      for (const r of ['Draw Tab', 'Lasso Select', 'Eraser', 'Ink to Shape', 'Ink to Text', 'Ink to Math', 'Ink Replay', 'Ruler (Draw)', 'Erase All Ink on Slide']) ok(rows.includes(r), `menu row ${r}: ${rows}`);
      await p.key('Escape');
      await sleep(150);
      await E('__msm.run("drawClearInk"); 1');
      ok(await E('__dt.inks().length') === 0, 'all ink erased');
      noErrors();
    });

    await test('pptx', '[F:DRAW-027] PowerPoint export writes native ink (InkML part + picture fallback) and reads it back as ink', async () => {
      await E('__dt.clear(); 1');
      await penBtn('p2');
      await drawSlide(Array.from({ length: 30 }, (_, i) => [300 + i * 12, 300 + Math.sin(i / 4) * 50]));
      await barBtn('drawSelect');
      const r = await E(`(async () => {
        const F = await import('./js/io/formats.js');
        const D = await import('./js/io/document.js');
        const P = await import('./js/io/platform.js');
        const doc = await F.forExport(__msm.store.doc);
        const ink = doc.slides.find((s) => s.id === __msm.store.slide.id).elements.find((e) => e.type === 'ink');
        const bytes = await P.packBundle(D.docToBundle(doc, __msm.store.media), 'pptx');
        const txt = new TextDecoder('latin1').decode(bytes);
        const back = D.bundleToDoc(await P.openDocumentBytes(bytes));
        const el = (back.doc || back).slides.find((s) => s.elements.some((e) => e.type === 'ink'))?.elements.find((e) => e.type === 'ink');
        return { png: (ink._inkPng || '').length, part: txt.includes('ppt/ink/ink1.xml'), el: el ? { n: el.strokes.length, pts: el.strokes[0].pts.length, color: el.strokes[0].color } : null };
      })()`);
      ok(r.png > 200 && r.part && r.el && r.el.n === 1 && r.el.pts > 5 && r.el.color === '#e71224', JSON.stringify(r));
      noErrors();
    });

    await E('(async () => (await import("./js/draw/drawMode.js")).setOpen(false))(); 1');
  } finally {
    await b.close();
    ai.close();
  }
}
