// E2E for the 'text' package: equation editor (galleries, built-ins, symbols, double-click
// edit, Format panel, MathML in editor / thumbnails / PNG export, OMML), Ink Equation through a
// fake local AI server (vision and non-vision models), text effects and Art Text (styles, transform
// warp, shadow / glow / soft edges / reflection / bevel / 3-D), paragraph / tabs / ruler
// indents / text box options / font / bullets / change case / replace fonts, Merge Shapes,
// Edit Points, Break Apart, eyedropper, Format Painter, Selection Pane, Alt Text, Size and
// Position, align to slide. Real mouse and keyboard over CDP where the feature is one.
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
        const models = srv.models || ['llama3.2:1b', 'llava:7b'];
        if (req.url.startsWith('/api/tags')) { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ models: models.map((name) => ({ name })) })); return; }
        if (req.url.startsWith('/api/show')) {
          const q = JSON.parse(body || '{}');
          const vision = /llava/.test(q.model || q.name || '');
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ capabilities: vision ? ['completion', 'vision'] : ['completion'], details: { families: vision ? ['llama', 'clip'] : ['llama'] } }));
          return;
        }
        if (req.url.startsWith('/api/chat')) {
          const q = JSON.parse(body);
          srv.lastChat = q;
          const hasImage = q.messages.some((m) => m.images?.length);
          const answer = hasImage ? '```latex\n\\frac{a}{b}+c^{2}\n```' : 'no image';
          res.writeHead(200, { 'content-type': 'application/x-ndjson' });
          for (const part of answer.match(/.{1,6}/gs)) res.write(`${JSON.stringify({ message: { role: 'assistant', content: part }, done: false })}\n`);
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
window.__tt = {
  el(i = 0) { return __msm.store.selected()[i]; },
  byId(id) { return __msm.store.slide.elements.find((e) => e.id === id); },
  node(id) { return document.querySelector('#canvas-slide-host .slide-layer > .el[data-id="' + id + '"]'); },
  rect(sel) { const el = typeof sel === 'string' ? document.querySelector(sel) : sel; if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; },
  elRect(id) { return this.rect(this.node(id)); },
  clear() { __msm.store.select([]); const s = __msm.store.slide; __msm.store.change('clear', () => { s.elements = []; s.animations = []; }); },
  shape(kind, x, y, w, h, color) { const el = __msm.ops.insertShape(kind, { x, y, w, h }); __msm.store.change('c', () => { const e = __tt.byId(el.id); e.fill = { type: 'solid', color }; }); return el.id; },
  text(str, x = 100, y = 100, w = 500) { const el = __msm.ops.insertText(''); __msm.store.change('p', () => { const e = __tt.byId(el.id); e.x = x; e.y = y; e.w = w; const p0 = e.text.paragraphs[0]; e.text.paragraphs = str.split('\\n').map((line) => ({ ...JSON.parse(JSON.stringify(p0)), runs: [{ ...p0.runs[0], text: line }] })); }); return el.id; },
  menuRow(text) { const rows = [...document.querySelectorAll('#context-menu .ctx-item, .ctx-submenu .ctx-item')].filter((r) => r.getClientRects().length && getComputedStyle(r).visibility !== 'hidden'); const lab = (r) => (r.querySelector('.ctx-label')?.textContent || '').trim(); const hit = rows.reverse().find((r) => lab(r) === text) || rows.find((r) => lab(r).startsWith(text)); hit?.scrollIntoView({ block: 'nearest' }); return hit; },
  visible(id) { return !!document.querySelector('#' + id + '-overlay.visible'); },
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
    await p.eval(`__msm.settings.save = () => {}; localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0, showStart: false, ai: { provider: 'localAi', localAiUrl: '${aiUrl}', localAiModel: 'llama3.2:1b' } })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED|requestIdleCallback/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = async (type, x, y, buttons = 0, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? (buttons ? 'left' : 'none') : extra.button || 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : extra.clickCount || 1, modifiers: extra.modifiers || 0 });
    const click = async (x, y, extra = {}) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, extra.button === 'right' ? 2 : 1, extra); await mouse('mouseReleased', x, y, 0, extra); await sleep(140); };
    const dblclick = async (x, y) => { await click(x, y); await mouse('mousePressed', x, y, 1, { clickCount: 2 }); await mouse('mouseReleased', x, y, 0, { clickCount: 2 }); await sleep(250); };
    const clickSel = async (sel, extra) => { const r = await E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`); ok(r, `no element ${sel}`); await click(r.x, r.y, extra); };
    const drag = async (pts, modifiers = 0) => {
      await mouse('mouseMoved', pts[0].x, pts[0].y);
      await mouse('mousePressed', pts[0].x, pts[0].y, 1, { modifiers });
      for (let i = 1; i < pts.length; i++) { await mouse('mouseMoved', pts[i].x, pts[i].y, 1, { modifiers }); await sleep(16); }
      const l = pts[pts.length - 1];
      await mouse('mouseReleased', l.x, l.y, 0, { modifiers });
      await sleep(220);
    };
    const line = (a, b2, n = 10) => Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b2.x - a.x) * i) / n, y: a.y + ((b2.y - a.y) * i) / n }));
    // menu bar → row (→ sub-menu row)
    const menu = async (menuId, ...rows) => {
      await E(`(document.getElementById('menubar-${menuId}') ? (document.getElementById('menubar-${menuId}').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })), 1) : import('/js/editor/menubarFit.js').then((f) => (f.openMenuById('${menuId}'), 1))); 1`);
      await sleep(150);
      const find = (label) => E(`(() => { const row = __tt.menuRow(${JSON.stringify(label)}); if (!row) return null; const b = row.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
      for (const [i, label] of rows.entries()) {
        let r = await find(label);
        for (let k = 0; k < 10 && !r; k++) {
          await sleep(200);
          // a menu closed by a late focus change (a dialog that just closed): open it again
          if (i === 0 && k % 3 === 2 && !(await E('!!document.querySelector("#context-menu .ctx-item") && document.querySelector("#context-menu").getClientRects().length > 0'))) {
            await E(`(document.getElementById('menubar-${menuId}') ? (document.getElementById('menubar-${menuId}').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })), 1) : import('/js/editor/menubarFit.js').then((f) => (f.openMenuById('${menuId}'), 1))); 1`);
          }
          r = await find(label);
        }
        ok(r, `menu row ${label}: ${await E("[...document.querySelectorAll(\"#context-menu .ctx-item .ctx-label\")].map((x) => x.textContent).join(\"|\")")}`);
        if (i < rows.length - 1) {
          // hover until the sub-menu shows its next row (and stays put)
          let nx = null;
          for (let k = 0; k < 12 && !nx; k++) { await mouse('mouseMoved', r.x - 4 + (k % 2) * 8, r.y); await sleep(250); nx = await find(rows[i + 1]); }
          ok(nx, `sub-menu of ${label} did not open`);
          await mouse('mouseMoved', r.x + 30, r.y); await sleep(150);
        } else {
          // measured again right before the click; the row must be the element under the pointer (the menu can
          // still settle just after it opened)
          for (let k = 0; k < 6; k++) {
            const under = await E(`(document.elementFromPoint(${r.x}, ${r.y})?.closest('.ctx-item')?.querySelector('.ctx-label')?.textContent || '').trim()`);
            if (under === label) break;
            await sleep(150);
            r = (await find(label)) || r;
          }
          await click(r.x, r.y);
        }
      }
      await sleep(250);
    };
    const key = async (k, code, vk, modifiers = 0) => {
      await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
      await sleep(80);
    };
    const footer = async (id, primary = true) => { await E(`document.querySelector('#${id}-overlay .dialog-footer button${primary ? '.primary' : ''}').click(); 1`); await sleep(250); };

    await test('setup', 'boot and a new document', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await sleep(300);
      await E(HELPERS);
      await E('__msm.run("new")');
      await sleep(500);
      await E('__tt.clear(); 1');
      await E('__msm.ui.setLeftTab("slides"); 1');
      noErrors();
    });

    // ── equations ──
    await test('equation', 'Insert › Equation opens the editor; typing shows a live MathML preview', async () => {
      await menu('insert', 'Equations & Symbols', 'Equation');
      ok(await E('__tt.visible("equation")'), 'dialog');
      await clickSel('#equation-overlay .eq-input');
      await E('document.querySelector("#equation-overlay .eq-input").value = ""; 1');
      await p.type('E=mc^2+');
      await sleep(150);
      ok(await E('!!document.querySelector("#equation-overlay .eq-preview math msup")'), 'preview msup');
      noErrors();
    });
    await test('equation', 'structure galleries insert templates (Fraction, Radical, Matrix) and the symbol palette inserts symbols', async () => {
      await clickSel('#equation-overlay .eq-struct[data-gallery="frac"]');
      ok(await E('document.querySelectorAll(".msm-popover .eq-cell").length') >= 6, 'fraction cells');
      await clickSel('.msm-popover .eq-cell');
      await p.type('x');
      await key('ArrowRight', 'ArrowRight', 39); await key('ArrowRight', 'ArrowRight', 39);
      await p.type('y');
      const v = await E('document.querySelector("#equation-overlay .eq-input").value');
      ok(/\\frac\{x\}\{y\}/.test(v), `value ${v}`);
      ok(await E('!!document.querySelector("#equation-overlay .eq-preview mfrac")'), 'mfrac');
      await clickSel('#equation-overlay .eq-struct[data-gallery="matrix"]');
      ok(await E('document.querySelectorAll(".msm-popover .eq-cell").length') >= 10, 'matrix cells');
      await E('document.querySelector(".msm-popover")._close(); 1');
      await clickSel('#equation-overlay .eq-sym[title="\\\\pi"]');
      ok((await E('document.querySelector("#equation-overlay .eq-input").value')).includes('\\pi'), 'symbol');
      noErrors();
    });
    await test('equation', 'Insert makes an equation object rendered as MathML on the slide and in the thumbnail', async () => {
      await footer('equation');
      const e = await E('JSON.parse(JSON.stringify(__tt.el()))');
      ok(e?.type === 'equation' && /frac/.test(e.latex), `element ${JSON.stringify(e)}`);
      ok(e.w > 60 && e.h > 30, 'sized');
      ok(await E(`!!__tt.node('${e.id}').querySelector('math mfrac')`), 'canvas MathML');
      await sleep(500);
      ok(await E('!!document.querySelector("#slides-list .thumb-row math")'), 'thumbnail MathML');
      noErrors();
    });
    await test('equation', 'built-in equations gallery (quadratic formula) and the display / inline styles', async () => {
      await E('__msm.run("equation")'); await sleep(300);
      await clickSel('#equation-overlay .eq-struct[data-gallery="builtin"]');
      ok(await E('document.querySelectorAll(".msm-popover .eq-builtin").length') === 9, 'nine built-ins');
      await clickSel('.msm-popover .eq-builtin[data-builtin="quadratic"]');
      ok(/sqrt\{b\^2-4ac\}/.test(await E('document.querySelector("#equation-overlay .eq-input").value')), 'quadratic latex');
      ok(await E('!!document.querySelector("#equation-overlay .eq-preview msqrt")'), 'sqrt preview');
      await footer('equation');
      ok(await E('__tt.el().type') === 'equation', 'inserted');
      noErrors();
    });
    await test('equation', 'double-clicking an equation opens it in the editor; OK changes it', async () => {
      const id = await E('__tt.el().id');
      const r = await E(`__tt.elRect('${id}')`);
      await dblclick(r.cx, r.cy);
      ok(await E('__tt.visible("equation")'), `editor open ${JSON.stringify(r)} ${await E('__msm.store.selection.join()')} ${id}`);
      ok(/sqrt/.test(await E('document.querySelector("#equation-overlay .eq-input").value')), 'loaded latex');
      await E('const ta = document.querySelector("#equation-overlay .eq-input"); ta.value = "\\\\sum_{i=1}^{n} i = \\\\frac{n(n+1)}{2}"; ta.dispatchEvent(new Event("input")); 1');
      await footer('equation');
      ok(/sum_\{i=1\}/.test(await E(`__tt.byId('${id}').latex`)), 'updated');
      ok(await E(`!!__tt.node('${id}').querySelector('munderover mo[largeop]')`), 'sum with limits');
      noErrors();
    });
    await test('equation', 'the Format panel equation section changes size and style (Equation ribbon)', async () => {
      await E('__msm.ui.showInspector("format"); 1'); await sleep(250);
      ok(await E('document.querySelectorAll("#inspector .eq-structs .eq-struct").length') === 12, 'structure buttons');
      const w0 = await E('__tt.el().w');
      await E(`(() => { const sec = [...document.querySelectorAll('#inspector .insp-sec')].find((s) => s.querySelector('.eq-structs')); const inp = sec.querySelector('.num-field input'); inp.value = 48; inp.dispatchEvent(new Event('change')); })()`);
      await sleep(250);
      ok(await E('__tt.el().fontSize') === 48 && await E('__tt.el().w') > w0, 'bigger');
      noErrors();
    });
    await test('equation', 'OMML for PPTX (fractions, n-ary, delimiters, matrices) and PNG export draws the MathML', async () => {
      const r = await E(`import('/js/render/math.js').then((m) => [m.latexToOmml('\\\\frac{a}{b}'), m.latexToOmml('\\\\sum_{k=0}^{n} k'), m.latexToOmml('\\\\left(x\\\\right)'), m.latexToOmml('\\\\begin{pmatrix}1&0\\\\\\\\0&1\\\\end{pmatrix}')])`);
      ok(r[0].includes('<m:f>') && r[1].includes('<m:nary>') && r[2].includes('<m:d>') && r[3].includes('<m:m>'), JSON.stringify(r).slice(0, 300));
      const px = await E(`(async () => { const { slideToCanvas } = await import('/js/io/rasterize.js'); const e = __tt.el(); const d = __msm.store.doc; const cv = await slideToCanvas(__msm.store.slide, d, (id) => __msm.store.media.get(id), d.size.w, { background: '#ffffff' }); const g = cv.getContext('2d'); const data = g.getImageData(Math.round(e.x), Math.round(e.y), Math.round(e.w), Math.round(e.h)).data; let dark = 0; for (let i = 0; i < data.length; i += 4) if (data[i] < 128) dark++; return dark; })()`);
      ok(px > 40, `dark pixels ${px}`);
      noErrors();
    });
    await test('equation', 'Ink Equation: handwriting is read by an installed vision model (llava) when the chosen one cannot see', async () => {
      await E('__msm.run("inkEquation")'); await sleep(300);
      ok(await E('__tt.visible("inkequation")'), 'pad');
      const r = await E('__tt.rect("#inkequation-overlay .ink-pad")');
      await drag(line({ x: r.x + 40, y: r.y + 60 }, { x: r.x + 140, y: r.y + 60 }, 6));
      await drag(line({ x: r.x + 60, y: r.y + 30 }, { x: r.x + 90, y: r.y + 120 }, 6));
      await clickSel('#inkequation-overlay .ibtn.primary');
      try { await p.waitFor('document.querySelector("#inkequation-overlay textarea").value.length > 0', 8000); } catch (e) { throw new Error(`no result: ${await E('document.querySelector("#inkequation-overlay .ink-status").textContent')}`); }
      ok(await E('document.querySelector("#inkequation-overlay textarea").value') === '\\frac{a}{b}+c^{2}', 'latex cleaned');
      ok(/llava/.test(await E('document.querySelector("#inkequation-overlay .ink-status").textContent')), 'substituted model named');
      await footer('inkequation');
      ok(await E('__tt.el().latex') === '\\frac{a}{b}+c^{2}', 'equation inserted');
      noErrors();
    });
    await test('equation', 'Ink Equation explains clearly when no installed model can read images', async () => {
      ai.models = ['llama3.2:1b'];
      await E('__msm.run("inkEquation")'); await sleep(300);
      const r = await E('__tt.rect("#inkequation-overlay .ink-pad")');
      await drag(line({ x: r.x + 40, y: r.y + 60 }, { x: r.x + 140, y: r.y + 90 }, 5));
      await clickSel('#inkequation-overlay .ibtn.primary');
      await p.waitFor('document.querySelector("#inkequation-overlay .ink-status").classList.contains("err")', 8000);
      ok(/cannot read images/.test(await E('document.querySelector("#inkequation-overlay .ink-status").textContent')), 'message');
      await E('document.querySelector("#inkequation-overlay .dialog-close-btn").click(); 1'); await sleep(200);
      ai.models = null;
      noErrors();
    });

    // ── text effects, Art Text, shape styles and effects ──
    const openDetails = async (id) => { await E(`(() => { const d = document.querySelector('#inspector details[data-id="${id}"]'); if (d && !d.open) d.querySelector('summary').click(); return !!d; })()`); await sleep(120); };
    await test('effects', 'Art Text styles from the Format panel style the text (gradient fill, outline)', async () => {
      await E('__tt.clear(); 1');
      const id = await E('__tt.text("Art Text Title", 200, 120, 700)');
      await E(`__msm.store.select(['${id}']); __msm.ui.showInspector('format'); 1`); await sleep(300);
      ok(await E('document.querySelectorAll("#inspector .wa-cell").length') === 20, 'twenty Art Text styles');
      await E('document.querySelectorAll("#inspector .wa-cell")[5].closest("button").scrollIntoView(); 1');
      await clickSel('#inspector .fx-cell:has(.wa-cell) ~ .fx-cell:nth-child(6)');
      const r = await E(`__tt.byId('${id}').text.paragraphs[0].runs[0]`);
      ok(r.fill?.type === 'gradient' && r.outline?.width > 0, JSON.stringify(r));
      ok(/background-clip:\s*text/.test(await E(`__tt.node('${id}').querySelector('.el-text-inner span').getAttribute('style')`)), 'gradient text CSS');
      noErrors();
    });
    await test('effects', 'Transform (Art Text warp): Arch draws per-glyph warped SVG text; editing shows the plain text', async () => {
      const id = await E('__tt.el().id');
      await openDetails('tx-warp');
      ok(await E('document.querySelectorAll("#inspector details[data-id=tx-warp] .fx-cell").length') === 33, 'warp gallery');
      await clickSel('#inspector details[data-id="tx-warp"] .fx-cell:nth-child(2)');
      ok(await E(`__tt.byId('${id}').text.warp?.kind`) === 'textArchUp', 'warp set');
      const n = await E(`__tt.node('${id}').querySelectorAll('.el-warp text, .el-warp clipPath text').length`);
      ok(n >= 12, `glyphs ${n}`);
      const tr = await E(`[...__tt.node('${id}').querySelectorAll('.el-warp text')].slice(0, 3).map((t) => t.getAttribute('transform'))`);
      ok(new Set(tr).size === tr.length && tr.every((x) => /^matrix\(/.test(x)), `transforms ${tr}`);
      await E(`__msm.canvas.beginEdit('${id}'); 1`); await sleep(150);
      ok(await E(`getComputedStyle(__tt.node('${id}').querySelector('.el-text-inner')).visibility`) === 'visible', 'plain text while editing');
      await E('__msm.canvas.endEdit(); 1'); await sleep(100);
      await E(`__msm.store.select(['${id}']); 1`); await sleep(250);
      noErrors();
    });
    await test('effects', 'text shadow / glow presets from the panel', async () => {
      const id = await E('__tt.el().id');
      await openDetails('tx-glow');
      await clickSel('#inspector details[data-id="tx-glow"] .fx-cell:nth-child(3)');
      ok(await E(`!!__tt.byId('${id}').text.paragraphs[0].runs[0].glow`), 'glow');
      ok(/text-shadow|drop-shadow/.test(await E(`__tt.node('${id}').querySelector('.el-warp')?.getAttribute('style') || __tt.node('${id}').querySelector('.el-text-inner span').getAttribute('style')`)), 'drawn');
      noErrors();
    });
    await test('effects', 'shape effects: inner shadow, glow, soft edges, bevel, 3-D rotation and reflection render on the shape', async () => {
      await E('__tt.clear(); 1');
      const id = await E('__tt.shape("roundRect", 300, 150, 300, 200, "#3b82f6")');
      await E(`__msm.store.select(['${id}']); 1`); await sleep(300);
      await openDetails('effects-shadow');
      await clickSel('#inspector details[data-id="effects-shadow"] .fx-cell:nth-child(11)');   // first inner preset
      ok(await E(`__tt.byId('${id}').shadow?.kind`) === 'inner', 'inner shadow');
      ok(/url\(#fx-is-/.test(await E(`__tt.node('${id}').querySelector('.el-svg').getAttribute('style')`)), 'inner shadow filter');
      await openDetails('effects-glow'); await clickSel('#inspector details[data-id="effects-glow"] .fx-cell:nth-child(9)');
      await openDetails('effects-soft'); await clickSel('#inspector details[data-id="effects-soft"] .fx-cell:nth-child(3)');
      await openDetails('effects-3d'); await clickSel('#inspector details[data-id="effects-3d"] .fx-cell:nth-child(2)');
      await openDetails('effects-rot3d'); await clickSel('#inspector details[data-id="effects-rot3d"] .fx-cell:nth-child(20)');
      await openDetails('effects-reflection'); await clickSel('#inspector details[data-id="effects-reflection"] .fx-cell:nth-child(3)');
      const e = await E(`JSON.parse(JSON.stringify(__tt.byId('${id}')))`);
      ok(e.glow?.size > 0 && e.softEdge > 0 && e.format3d?.bevel?.kind === 'circle' && e.rot3d?.preset && e.reflection?.size > 0, JSON.stringify({ g: e.glow, s: e.softEdge, f: e.format3d, r: e.rot3d, rf: e.reflection }));
      const fx = await E(`__tt.node('${id}').querySelector('.el-fx').getAttribute('style')`);
      ok(/drop-shadow/.test(fx) && /perspective\(|rotateY/.test(fx) && /box-reflect/.test(fx), fx);
      ok(await E(`!!__tt.node('${id}').querySelector('filter feSpecularLighting') && !!__tt.node('${id}').querySelector('filter feMorphology')`), 'bevel + soft edge filters');
      noErrors();
    });
    await test('effects', 'Shape Styles gallery (42): intense effect adds a gradient, shadow and bevel', async () => {
      ok(await E('document.querySelectorAll("#inspector .ss-sw").length') === 42, 'forty-two styles');
      await E('document.querySelectorAll("#inspector .ss-sw")[38].closest("button").click(); 1'); await sleep(200);
      const e = await E('JSON.parse(JSON.stringify(__tt.el()))');
      ok(e.fill.type === 'gradient' && e.shadow && e.format3d?.bevel, JSON.stringify({ f: e.fill.type, s: e.shadow, b: e.format3d }));
      noErrors();
    });

    // ── paragraph, tabs, ruler, text box ──
    await test('paragraph', 'Paragraph dialog: double line spacing, hanging indent, space before', async () => {
      await E('__tt.clear(); 1');
      const id = await E('__tt.text("First paragraph with enough words to wrap onto the next line of the text box\\nSecond", 100, 100, 420)');
      await E(`__msm.store.select(['${id}']); 1`); await sleep(150);
      await menu('format', 'Paragraph', 'Paragraph…');
      ok(await E('__tt.visible("paradlg")'), 'dialog');
      await E(`(() => { const ov = document.querySelector('#paradlg-overlay'); const sels = ov.querySelectorAll('select'); sels[0].value = 'hanging'; sels[0].dispatchEvent(new Event('change')); sels[1].value = 'double'; sels[1].dispatchEvent(new Event('change'));
        const nums = ov.querySelectorAll('.num-field input'); nums[0].value = 40; nums[0].dispatchEvent(new Event('change')); nums[1].value = 24; nums[1].dispatchEvent(new Event('change')); nums[2].value = 12; nums[2].dispatchEvent(new Event('change')); })()`);
      await footer('paradlg');
      const pp = await E(`__tt.byId('${id}').text.paragraphs[0]`);
      ok(pp.marL === 40 && pp.indent === -24 && pp.spaceBefore === 12 && Math.abs(pp.lineHeight - 2.4) < 0.01, JSON.stringify(pp));
      ok(/text-indent:\s*calc\(-24/.test(await E(`__tt.node('${id}').querySelector('.tp').getAttribute('style')`)), 'hanging rendered');
      noErrors();
    });
    await test('paragraph', 'typing Tab inside a paragraph inserts a tab; a tab stop added on the ruler lines the text up', async () => {
      const id = await E('__tt.clear(); __tt.text("Name", 100, 200, 600)');
      await E(`__msm.store.select(['${id}']); 1`); await sleep(150);
      const r = await E(`__tt.elRect('${id}')`);
      await dblclick(r.x + 30, r.cy);
      await E(`(() => { const ed = __msm.canvas.editing.el; const s = getSelection(); const rg = document.createRange(); rg.selectNodeContents(ed); rg.collapse(false); s.removeAllRanges(); s.addRange(rg); })()`);
      await key('Tab', 'Tab', 9);
      await p.type('12.50');
      await sleep(100);
      const typed = await E('__msm.canvas.editing ? JSON.stringify(__msm.canvas.editing.el.textContent) : "not editing"');
      ok(typed.includes('\\t'), `tab typed ${typed}`);
      // a decimal tab stop at 300 px from the ruler (lower half, inside the text column)
      const rr = await E('__tt.rect("#ruler-h")');
      await E('__msm.canvas.drawRulers(); 1');
      ok(await E('!!document.querySelector("#ruler-h .rt-first") && !!document.querySelector("#ruler-h .rt-hang")'), 'indent markers');
      await E('document.querySelector("#ruler-corner .rt-kind").click(); document.querySelector("#ruler-corner .rt-kind").click(); document.querySelector("#ruler-corner .rt-kind").click(); 1');   // → decimal
      const x = await E(`(() => { const e = __tt.byId('${id}'); const z = __msm.canvas.zoom; return __msm.canvas.host.offsetLeft - __msm.canvas.scroll.scrollLeft + (e.x + 10 + 300) * z; })()`);
      await click(rr.x + x, rr.y + rr.h * 0.8);
      await E('__msm.canvas.endEdit(); 1'); await sleep(200);
      const pp = await E(`__tt.byId('${id}').text.paragraphs[0]`);
      ok(pp.tabs?.length === 1 && pp.tabs[0].align === 'dec' && Math.abs(pp.tabs[0].pos - 300) < 3, JSON.stringify(pp.tabs));
      ok(pp.runs.map((x) => x.text).join('') === 'Name\t12.50', JSON.stringify(pp.runs));
      const tw = await E(`parseFloat(getComputedStyle(__tt.node('${id}').querySelector('.tp-tab')).width)`);
      ok(tw > 150, `tab spacer ${tw}`);
      noErrors();
    });
    await test('paragraph', 'dragging the first-line indent marker on the ruler indents the paragraph', async () => {
      const id = await E('__tt.el().id');
      await E('__msm.canvas.drawRulers(); 1');
      const m = await E('__tt.rect("#ruler-h .rt-first")');
      ok(m, 'marker');
      await drag(line({ x: m.cx, y: m.cy }, { x: m.cx + 40, y: m.cy }, 8));
      const pp = await E(`__tt.byId('${id}').text.paragraphs[0]`);
      ok(pp.indent > 20, JSON.stringify({ marL: pp.marL, indent: pp.indent }));
      noErrors();
    });
    await test('paragraph', 'Text Box options: columns with spacing, direction, margins, autofit', async () => {
      const id = await E('__tt.el().id');
      await E('__msm.run("textOptions")'); await sleep(300);
      await E(`(() => { const ov = document.querySelector('#textopts-overlay'); const sels = ov.querySelectorAll('select'); sels[0].value = 'eaVert'; sels[0].dispatchEvent(new Event('change')); sels[1].value = 'shrink'; sels[1].dispatchEvent(new Event('change'));
        const nums = [...ov.querySelectorAll('.num-field input')]; nums[4].value = 2; nums[4].dispatchEvent(new Event('change')); nums[5].value = 30; nums[5].dispatchEvent(new Event('change')); nums[0].value = 20; nums[0].dispatchEvent(new Event('change')); })()`);
      await footer('textopts');
      const tb = await E(`__tt.byId('${id}').text`);
      ok(tb.dir === 'eaVert' && tb.columns === 2 && tb.colGap === 30 && tb.inset.l === 20 && tb.autofit === 'shrink', JSON.stringify(tb).slice(0, 200));
      const st = await E(`__tt.node('${id}').querySelector('.el-text').getAttribute('style') + __tt.node('${id}').querySelector('.el-text-inner').getAttribute('style')`);
      ok(/writing-mode:\s*vertical-rl/.test(st) && /column-gap:\s*30px/.test(st), st);
      await E(`__msm.store.change('d', () => { delete __tt.byId('${id}').text.dir; __tt.byId('${id}').text.columns = 1; }); 1`);
      noErrors();
    });
    for (const dir of ['horz', 'vert', 'vert270', 'wordArtVert', 'eaVert']) {
      await test('paragraph', `autofit in direction ${dir}: shrink fits the text without over-shrinking, resize grows the right side, none leaves it`, async () => {
        const r = await E(`(async () => {
          __tt.clear();
          const long = 'Autofit 가나다 text that is far too long for this small box. '.repeat(6);
          const mk = (autofit, short) => { const id = __tt.text(short ? 'Short' : long, 100, 100, 260); __msm.store.change('d', () => { const t = __tt.byId(id).text; if (${JSON.stringify(dir)} !== 'horz') t.dir = ${JSON.stringify(dir)}; t.autofit = autofit; __tt.byId(id).h = 220; t.paragraphs.forEach((p) => p.runs.forEach((x) => { x.size = 24; })); }); return id; };
          const ids = { shrink: mk('shrink'), none: mk('none'), resize: mk('resize'), short: mk('shrink', true) };
          await new Promise((res) => setTimeout(res, 400));
          const tn = (id) => __tt.node(id).querySelector('.el-text');
          const fits = (id) => { const t = tn(id), inner = t.querySelector('.el-text-inner'), cs = getComputedStyle(t); const aw = t.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), ah = t.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom); return { w: inner.scrollWidth <= aw + 1, h: inner.scrollHeight <= ah + 1 }; };
          const e = (id) => __tt.byId(id);
          const fit = e(ids.shrink).text.fit;
          const f1 = fits(ids.shrink);
          // a little bigger must no longer fit (not over-shrunk)
          tn(ids.shrink).style.setProperty('--fit', String(Math.min(1, fit * 1.06)));
          const f2 = fits(ids.shrink);
          return { fit, fitsNow: f1.w && f1.h, biggerFits: f2.w && f2.h, shortFit: e(ids.short).text.fit ?? 1, none: e(ids.none).text.fit ?? 1, rw: e(ids.resize).w, rh: e(ids.resize).h, wm: getComputedStyle(tn(ids.shrink)).writingMode };
        })()`);
        const vertical = dir !== 'horz';
        ok(r.fit > 0.1 && r.fit < 1, `shrink fit ${JSON.stringify(r)}`);
        ok(r.fitsNow && !r.biggerFits, `fits exactly ${JSON.stringify(r)}`);
        ok(r.shortFit === 1 && r.none === 1, `no shrink when not needed ${JSON.stringify(r)}`);
        ok(vertical ? r.rw > 300 && r.rh === 220 : r.rh > 220 && r.rw === 260, `resize ${JSON.stringify(r)}`);
        ok(vertical ? /vertical/.test(r.wm) : r.wm === 'horizontal-tb', r.wm);
        noErrors();
      });
    }
    await test('paragraph', 'decimal / right / center tab stops line up exactly with mixed fonts, sizes, bold and letter-spacing (editor and PNG export)', async () => {
      const r = await E(`(async () => {
        __tt.clear();
        const id = __tt.text('x', 60, 80, 900);
        const tabs = [{ pos: 300, align: 'r' }, { pos: 500, align: 'ctr' }, { pos: 760, align: 'dec' }];
        const rows = [
          [['Item', 'Georgia', 24], ['\\tright\\tcenter\\t', 'Arial', 20], ['12.345', 'Courier New', 28, true]],
          [['Longer item', 'Arial', 18, false, 3], ['\\tR\\tmid text here\\t1234', 'Times New Roman', 26], ['.5', 'Verdana', 16]],
          [['x\\t', 'Segoe UI', 30], ['wide right\\tc\\t', 'Impact', 22], ['7,25', 'Tahoma', 22, false, 2]],
        ];
        __msm.store.change('t', () => { __tt.byId(id).text.paragraphs = rows.map((row) => ({ align: 'left', tabs, runs: row.map(([text, font, size, b, spacing]) => ({ text, font, size, b, spacing, color: '#000000' })) })); __tt.byId(id).h = 220; });
        await new Promise((res) => setTimeout(res, 300));
        const measure = (root, left) => [...root.querySelectorAll('.tp')].map((tp) => {
          const sp = [...tp.querySelectorAll('.tp-tab')];
          const after = (i) => { const rg = document.createRange(); rg.setStartAfter(sp[i]); if (sp[i + 1]) rg.setEndBefore(sp[i + 1]); else rg.setEnd(tp, tp.childNodes.length); return [...rg.getClientRects()].filter((x) => x.width > 0); };
          const a0 = after(0), a1 = after(1);
          let dec = null; const w = document.createTreeWalker(tp, 4); let n; let seen = 0;
          while ((n = w.nextNode())) { if (n.parentElement.closest('.tp-tab')) { seen++; continue; } if (seen < 3) continue; const k = n.nodeValue.search(/[.,]/); if (k >= 0) { const d = document.createRange(); d.setStart(n, k); d.setEnd(n, k + 1); dec = d.getBoundingClientRect().left; break; } }
          return { right: Math.max(...a0.map((x) => x.right)) - left, center: (Math.min(...a1.map((x) => x.left)) + Math.max(...a1.map((x) => x.right))) / 2 - left, dec: dec - left };
        });
        const z = __msm.canvas.zoom;
        const inner = __tt.node(id).querySelector('.el-text-inner');
        const live = measure(inner, inner.getBoundingClientRect().left).map((o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v / z])));
        // the PNG export path: off-screen layout through rasterize's correction
        const { renderSlide } = await import('/js/render/render.js');
        const { alignTabStops } = await import('/js/render/textfx.js');
        const el = renderSlide(__msm.store.slide, __msm.store.doc, { mode: 'print' });
        const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:0;top:0'; host.appendChild(el); document.body.appendChild(host);
        alignTabStops(el);
        const pin = el.querySelector('.el-text-inner');
        const printed = measure(pin, pin.getBoundingClientRect().left);
        host.remove();
        return { live, printed };
      })()`);
      for (const [name, rows] of Object.entries(r)) {
        for (const row of rows) {
          ok(Math.abs(row.right - 300) < 0.6, `${name} right ${JSON.stringify(rows)}`);
          ok(Math.abs(row.center - 500) < 0.6, `${name} center ${JSON.stringify(rows)}`);
          ok(Math.abs(row.dec - 760) < 0.6, `${name} decimal ${JSON.stringify(rows)}`);
        }
      }
      noErrors();
    });
    await test('effects', 'extrusion depth on shapes draws lit side faces and a back face (real 3-D look)', async () => {
      const r = await E(`(() => { __tt.clear(); const id = __tt.shape('roundRect', 300, 200, 240, 160, '#3b82f6');
        __msm.store.change('d', () => { const e = __tt.byId(id); e.format3d = { depth: { size: 30, color: '#1e3a8a' }, bevel: { kind: 'circle', w: 6, h: 6 }, material: 'plastic', lighting: 'threePt' }; e.rot3d = { preset: 'isometricLeftDown', x: 45, y: 35, z: 0, persp: 0 }; });
        const n = __tt.node(id); const faces = [...n.querySelectorAll('.el-extrude path')].map((p) => p.getAttribute('fill'));
        const geo = n.querySelector('.el-svg').getAttribute('style');
        return { faces: faces.length, shades: new Set(faces).size, dropDepth: /drop-shadow\\(.*0 rgba/.test(geo), order: [...n.querySelector('.el-fx').children].map((c) => c.getAttribute('class')) }; })()`);
      ok(r.faces > 10 && r.shades > 4, JSON.stringify(r));
      ok(!r.dropDepth, 'no stacked-shadow depth on shapes');
      ok(r.order.indexOf('el-extrude') < r.order.indexOf('el-svg'), `behind the front face ${r.order}`);
      noErrors();
    });
    await test('paragraph', 'Font dialog: small caps, double underline, character spacing; Change Case and character spacing menus', async () => {
      const id = await E('__tt.clear(); __tt.text("name\tfield", 100, 100, 600)');
      await E(`__msm.store.select(['${id}']); 1`); await sleep(150);
      await menu('format', 'Font', 'Font…');
      await p.waitFor('!!document.querySelector("#fontdlg-overlay.visible")', 6000).catch(() => {});
      await E(`(() => { const ov = document.querySelector('#fontdlg-overlay'); const u = [...ov.querySelectorAll('select')][2]; u.value = 'dbl'; u.dispatchEvent(new Event('change')); const c = [...ov.querySelectorAll('.tx-checks input')][4]; c.click(); })()`);
      await footer('fontdlg'); await sleep(500);
      let r = await E(`__tt.byId('${id}').text.paragraphs[0].runs[0]`);
      ok(r.u === 'dbl' && r.smallCaps === true, JSON.stringify(r));
      // menus can be closed by a late focus change elsewhere in the app: retry the pick, then check
      const txt = () => E(`__tt.byId('${id}').text.paragraphs[0].runs.map((x) => x.text).join('')`);
      const pick = async (rows, done) => { for (let k = 0; k < 3; k++) { try { await E('ContextMenu.hide(); 1'); await sleep(200); await menu('format', 'Font', ...rows); } catch { /* menu closed under us */ } if (await done()) return true; } return false; };
      ok(await pick(['Change Case', 'UPPERCASE'], async () => (await txt()).startsWith('NAME')), 'upper');
      ok(await pick(['Change Case', 'Sentence case.'], async () => (await txt()).startsWith('Name')), 'sentence');
      await pick(['Character Spacing', 'Very Loose'], async () => (await E(`__tt.byId('${id}').text.paragraphs[0].runs[0].spacing`)) === 8);
      r = await E(`__tt.byId('${id}').text.paragraphs[0].runs[0]`);
      ok(r.spacing === 8, `spacing ${r.spacing}`);
      noErrors();
    });
    await test('paragraph', 'Bullets and Numbering: (a) numbering from 3, bullet size and colour; picture bullets render', async () => {
      const id = await E('__tt.clear(); __tt.text("One\\nTwo\\nThree", 100, 100, 500)');
      await E(`__msm.store.select(['${id}']); 1`); await sleep(150);
      await E('__msm.run("bulletsDialog")'); await sleep(300);
      await clickSel('#bulletsdlg-overlay .dlg-tab[data-tab="num"]');
      await E(`(() => { const ov = document.querySelector('#bulletsdlg-overlay'); const cell = [...ov.querySelectorAll('.bn-cell')].find((c) => c.title === '(a)'); cell.click(); })()`);
      await E(`(() => { const ov = document.querySelector('#bulletsdlg-overlay'); const nums = ov.querySelectorAll('.num-field input'); nums[0].value = 150; nums[0].dispatchEvent(new Event('change')); nums[1].value = 3; nums[1].dispatchEvent(new Event('change')); })()`);
      await footer('bulletsdlg');
      const bl = await E(`__tt.byId('${id}').text.paragraphs[1].bullet`);
      ok(bl.type === 'num' && bl.style === '(a)' && bl.start === 3 && bl.size === 150, JSON.stringify(bl));
      ok(/'\(d\) '/.test(await E(`__tt.node('${id}').querySelectorAll('.tp')[1].getAttribute('style')`)), 'marker (d)');
      const png = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAE0lEQVR4nGP4z8DwnwEJMBHmAABZ2wUDOUnc8QAAAABJRU5ErkJggg==';
      await E(`(() => { const m = __msm.store.addMedia(Uint8Array.from(atob('${png}'), (c) => c.charCodeAt(0)), 'image/png', 'b.png'); __msm.store.change('pic', () => { for (const p of __tt.byId('${id}').text.paragraphs) p.bullet = { type: 'pic', media: m, size: 120 }; }); })()`);
      await sleep(150);
      ok(await E(`__tt.node('${id}').querySelectorAll('.tp-bullet img').length`) === 3, 'picture bullets');
      noErrors();
    });
    await test('paragraph', 'Replace Fonts replaces a font everywhere', async () => {
      const id = await E('__tt.el().id');
      await E(`__msm.store.change('f', () => { for (const p of __tt.byId('${id}').text.paragraphs) for (const r of p.runs) r.font = 'Georgia'; }); 1`);
      await E('__msm.run("replaceFonts")'); await sleep(400);
      await E(`(() => { const ov = document.querySelector('#replacefonts-overlay'); const s = ov.querySelectorAll('select'); s[0].value = 'Georgia'; s[0].dispatchEvent(new Event('change')); s[1].value = 'Arial'; s[1].dispatchEvent(new Event('change')); })()`);
      await footer('replacefonts');
      ok(await E(`__tt.byId('${id}').text.paragraphs.every((p) => p.runs.every((r) => r.font === 'Arial'))`), 'replaced');
      await E('document.querySelector("#replacefonts-overlay .dialog-close-btn").click(); 1'); await sleep(150);
      noErrors();
    });

    // ── merge shapes, edit points, break apart ──
    const twoSquares = async () => {
      await E('__tt.clear(); 1');
      const a = await E('__tt.shape("rect", 200, 150, 200, 200, "#ff0000")');
      const b2 = await E('__tt.shape("ellipse", 300, 250, 200, 200, "#00ff00")');
      await E('__msm.store.select([]); 1'); await sleep(150);
      const ra = await E(`__tt.elRect('${a}')`), rb = await E(`__tt.elRect('${b2}')`);
      await click(ra.x + 20, ra.y + 20);
      await click(rb.x + rb.w - 40, rb.y + rb.h / 2, { modifiers: 8 });
      return [a, b2];
    };
    await test('merge', 'Union / Combine / Intersect / Subtract on shapes picked with the mouse', async () => {
      const [a] = await twoSquares();
      ok(await E('__msm.store.selection.length') === 2, 'two selected');
      await menu('format', 'Shape', 'Merge Shapes', 'Union');
      let els = await E('__msm.store.slide.elements.map((e) => ({ t: e.type, x: e.x, y: e.y, w: e.w, h: e.h, f: e.fill?.color }))');
      ok(els.length === 1 && els[0].t === 'freeform' && Math.round(els[0].w) === 300 && Math.round(els[0].h) === 300 && els[0].f === '#ff0000', JSON.stringify(els));
      await E('__msm.run("undo")'); await sleep(150);
      ok(await E('__msm.store.slide.elements.length') === 2, 'undo');
      for (const [op, n] of [['intersect', 1], ['subtract', 1], ['combine', 1]]) {
        await E(`__msm.store.select(__msm.store.slide.elements.map((e) => e.id)); __msm.run('merge${op[0].toUpperCase() + op.slice(1)}'); 1`);
        await sleep(150);
        const r = await E('__msm.store.slide.elements.map((e) => ({ t: e.type, w: e.w, h: e.h, rule: e.fillRule }))');
        ok(r.length === n && r[0].t === 'freeform' && r[0].rule === 'evenodd', `${op} ${JSON.stringify(r)}`);
        if (op === 'intersect') ok(Math.round(r[0].w) === 100 && Math.round(r[0].h) === 100, `intersect box ${JSON.stringify(r)}`);
        await E('__msm.run("undo")'); await sleep(120);
      }
      void a;
      noErrors();
    });
    await test('merge', 'Fragment splits the overlap into separate pieces; a hole stays a hole (even-odd)', async () => {
      await E(`__msm.store.select(__msm.store.slide.elements.map((e) => e.id)); __msm.run('mergeFragment'); 1`); await sleep(150);
      ok(await E('__msm.store.slide.elements.length') === 3, 'three fragments');
      await E('__tt.clear(); 1');
      const big = await E('__tt.shape("rect", 100, 100, 400, 300, "#123456")'); const small = await E('__tt.shape("rect", 200, 180, 100, 100, "#654321")');
      await E(`__msm.store.select(['${big}', '${small}']); __msm.run('mergeSubtract'); 1`); await sleep(150);
      const e = await E('__tt.el()');
      ok((e.path.match(/M/g) || []).length === 2 && e.fillRule === 'evenodd', e.path);
      noErrors();
    });
    await test('merge', 'Edit Points: drag a point with the mouse, add one on a segment, delete one from its menu, Esc ends', async () => {
      await E('__tt.clear(); 1');
      const id = await E('__tt.shape("rect", 300, 200, 200, 200, "#2563eb")');
      await E(`__msm.store.select(['${id}']); 1`); await sleep(100);
      await menu('format', 'Shape', 'Edit Points');
      ok(await E(`__tt.byId('${id}').type`) === 'freeform', 'converted to freeform');
      ok(await E('document.querySelectorAll(".pt-overlay .pt-node").length') === 4, 'four points');
      const n = await E('__tt.rect(document.querySelectorAll(".pt-overlay .pt-node")[2])');
      await drag(line({ x: n.cx, y: n.cy }, { x: n.cx + 60, y: n.cy + 40 }, 8));
      const e1 = await E(`JSON.parse(JSON.stringify(__tt.byId('${id}')))`);
      ok(e1.w > 220 && e1.h > 220, `box grew ${e1.w}×${e1.h}`);
      const seg = await E('(() => { const s = document.querySelector(".pt-overlay .pt-seg"); const l = s.getTotalLength(); const p = s.getPointAtLength(l / 2); const m = s.getScreenCTM(); return { x: p.x * m.a + m.e, y: p.y * m.d + m.f }; })()');
      await click(seg.x, seg.y);
      ok(await E('document.querySelectorAll(".pt-overlay .pt-node").length') === 5, 'point added');
      const n2 = await E('__tt.rect(document.querySelectorAll(".pt-overlay .pt-node")[0])');
      await click(n2.cx, n2.cy, { button: 'right' });
      await sleep(200);
      const del = await E('(() => { const r = __tt.menuRow("Delete Point"); if (!r) return null; const b = r.getBoundingClientRect(); return { x: b.left + 10, y: b.top + b.height / 2 }; })()');
      ok(del, 'point menu');
      await click(del.x, del.y);
      ok(await E('document.querySelectorAll(".pt-overlay .pt-node").length') === 4, 'point deleted');
      await key('Escape', 'Escape', 27);
      ok(await E('!document.querySelector(".pt-overlay")'), 'ended');
      noErrors();
    });
    await test('merge', 'Break Apart splits a freeform made of several parts; Convert to Freeform keeps the outline', async () => {
      await E(`__msm.store.select(__msm.store.slide.elements.map((e) => e.id)); 1`);
      await E('__tt.clear(); 1');
      const big = await E('__tt.shape("rect", 100, 100, 400, 300, "#123456")'); const small = await E('__tt.shape("rect", 200, 180, 100, 100, "#654321")');
      await E(`__msm.store.select(['${big}', '${small}']); __msm.run('mergeCombine'); 1`); await sleep(120);
      await menu('format', 'Shape', 'Break Apart');
      const els = await E('__msm.store.slide.elements.map((e) => ({ t: e.type, x: Math.round(e.x), y: Math.round(e.y), w: Math.round(e.w), h: Math.round(e.h) }))');
      ok(els.length === 2 && els.some((e) => e.w === 400 && e.h === 300 && e.x === 100) && els.some((e) => e.w === 100 && e.x === 200 && e.y === 180), JSON.stringify(els));
      const sid = await E('__tt.shape("star5", 600, 100, 200, 200, "#ff9900")');
      await E(`__msm.store.select(['${sid}']); __msm.run('toFreeform'); 1`); await sleep(120);
      const f = await E(`__tt.byId('${sid}')`);
      ok(f.type === 'freeform' && /C|L/.test(f.path) && f.closed, JSON.stringify(f).slice(0, 200));
      noErrors();
    });

    // ── eyedropper, format painter ──
    await test('color', 'eyedropper: fill colour sampled from the slide with the mouse (slide-picture fallback)', async () => {
      await E('__tt.clear(); globalThis.__msmForceSampleEyedropper = true; 1');
      const a = await E('__tt.shape("rect", 100, 100, 200, 150, "#12a34b")'); const b2 = await E('__tt.shape("rect", 500, 100, 200, 150, "#ffffff")');
      await E(`__msm.store.select(['${b2}']); __msm.run('eyedropperFill'); 1`);
      await p.waitFor('document.querySelector("#canvas-scroll").classList.contains("eyedropping")', 5000);
      const ra = await E(`__tt.elRect('${a}')`);
      await mouse('mouseMoved', ra.cx, ra.cy); await sleep(80);
      ok(await E('!!document.querySelector(".eyedrop-loupe i")'), 'loupe');
      await click(ra.cx, ra.cy);
      await sleep(200);
      ok(await E(`__tt.byId('${b2}').fill.color`) === '#12a34b', `fill ${await E(`JSON.stringify(__tt.byId('${b2}').fill)`)}`);
      await E('globalThis.__msmForceSampleEyedropper = false; 1');
      noErrors();
    });
    await test('color', 'Format Painter: one click applies once; a double-click keeps it on until Esc', async () => {
      await E('__tt.clear(); 1');
      const a = await E('__tt.shape("rect", 80, 80, 160, 120, "#ff00aa")');
      await E(`__msm.store.change('fx', () => { const e = __tt.byId('${a}'); e.shadow = { kind: 'outer', color: '#00000066', blur: 6, dx: 4, dy: 4 }; e.glow = { color: '#00ff00', size: 8 }; }); 1`);
      const ids = [];
      for (let i = 0; i < 3; i++) ids.push(await E(`__tt.shape("ellipse", ${320 + i * 220}, 80, 160, 120, "#cccccc")`));
      await E(`__msm.store.select(['${a}']); 1`); await sleep(100);
      await clickSel('#toolbar [data-cmd="formatPainter"]');
      ok(await E('document.getElementById("canvas-scroll").classList.contains("painting")'), 'painting');
      let r = await E(`__tt.elRect('${ids[0]}')`);
      await click(r.cx, r.cy);
      ok(await E(`__tt.byId('${ids[0]}').fill.color`) === '#ff00aa' && await E(`!!__tt.byId('${ids[0]}').glow`), 'applied once');
      ok(!(await E('document.getElementById("canvas-scroll").classList.contains("painting")')), 'off after one');
      await E(`__msm.store.select(['${a}']); 1`); await sleep(100);
      const tb = await E('__tt.rect(\'#toolbar [data-cmd="formatPainter"]\')');
      await dblclick(tb.cx, tb.cy);
      for (const i of [1, 2]) { r = await E(`__tt.elRect('${ids[i]}')`); await click(r.cx, r.cy); }
      ok(await E(`__tt.byId('${ids[1]}').fill.color === '#ff00aa' && __tt.byId('${ids[2]}').fill.color === '#ff00aa'`), 'applied twice');
      ok(await E('document.getElementById("canvas-scroll").classList.contains("painting")'), 'still on');
      await key('Escape', 'Escape', 27);
      ok(!(await E('document.getElementById("canvas-scroll").classList.contains("painting")')), 'Esc ends');
      noErrors();
    });

    await test('color', 'Format Painter on text: the formatting at the caret is painted onto text selected with the mouse', async () => {
      const id = await E('__tt.clear(); __tt.text("Source\\ntarget words here", 200, 200, 600)');
      await E(`__msm.store.change('f', () => { const r = __tt.byId('${id}').text.paragraphs[0].runs[0]; r.b = true; r.color = '#cc0000'; r.size = 30; }); __msm.store.select(['${id}']); 1`);
      await sleep(150);
      await E(`__msm.canvas.beginEdit('${id}'); (() => { const sp = __msm.canvas.editing.el.querySelector('.tp span'); const rg = document.createRange(); rg.setStart(sp.firstChild, 2); rg.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(rg); })(); 1`);
      await sleep(100);
      await clickSel('#toolbar [data-cmd="formatPainter"]');
      ok(await E('!!__msm.canvas.editing'), 'still editing');
      const w = await E(`(() => { const sp = __msm.canvas.editing.el.querySelectorAll('.tp')[1].querySelector('span'); const rg = document.createRange(); rg.setStart(sp.firstChild, 0); rg.setEnd(sp.firstChild, 6); const r = rg.getBoundingClientRect(); return { x1: r.left + 1, x2: r.right - 1, y: r.top + r.height / 2 }; })()`);
      await drag(line({ x: w.x1, y: w.y }, { x: w.x2, y: w.y }, 6));
      await sleep(150);
      await E('__msm.canvas.endEdit(); 1'); await sleep(150);
      const runs = await E(`__tt.byId('${id}').text.paragraphs[1].runs`);
      const t0 = runs.find((r) => r.text.startsWith('target'));
      ok(t0 && t0.b === true && t0.color === '#cc0000' && t0.text === 'target', JSON.stringify(runs));
      ok(runs.some((r) => r.text.includes('words') && !r.b), 'only the selection');
      noErrors();
    });

    // ── selection pane, alt text, size & position, arrange ──
    await test('arrange', 'Selection Pane: rows front first, select, rename, hide / show all, lock, reorder by dragging, groups as a tree', async () => {
      await E('__tt.clear(); for (let i = 0; i < 4; i++) __tt.shape("rect", 80 + i * 200, 100, 150, 100, "#ff00aa"); __msm.store.select([]); 1');
      await clickSel('#left-tabs .panel-tab[data-tab="selection"]');
      ok(!(await E('document.getElementById("selection-pane").hidden')), 'pane shown');
      const ids = await E('__msm.store.slide.elements.map((e) => e.id)');
      ok(await E('document.querySelectorAll("#selection-pane .sp-row").length') === ids.length, 'rows');
      ok(await E('document.querySelector("#selection-pane .sp-row").dataset.id') === ids.at(-1), 'front first');
      await clickSel(`#selection-pane .sp-row[data-id="${ids[0]}"] .sp-name`);
      ok(await E('__msm.store.selection[0]') === ids[0], 'selected from the pane');
      const nr = await E(`__tt.rect('#selection-pane .sp-row[data-id="${ids[0]}"] .sp-name')`);
      await dblclick(nr.cx, nr.cy);
      await E('document.querySelector("#selection-pane .sp-rename").select(); 1');
      await p.type('Painter source');
      await key('Enter', 'Enter', 13);
      ok(await E(`__tt.byId('${ids[0]}').name`) === 'Painter source', 'renamed');
      await clickSel(`#selection-pane .sp-row[data-id="${ids[1]}"] .sp-eye`);
      ok(await E(`__tt.byId('${ids[1]}').hidden`) === true, 'hidden');
      await clickSel('#selpane-hideall');
      ok(await E('__msm.store.slide.elements.every((e) => e.hidden)'), 'hide all');
      await clickSel('#selpane-showall');
      ok(await E('__msm.store.slide.elements.every((e) => !e.hidden)'), 'show all');
      await clickSel(`#selection-pane .sp-row[data-id="${ids[2]}"] .sp-lock`);
      ok(await E(`__tt.byId('${ids[2]}').locked`) === true, 'locked');
      // drag the back-most row above the front-most one
      await E(`(() => { const from = document.querySelector('#selection-pane .sp-row[data-id="${ids[0]}"]'); const to = document.querySelector('#selection-pane .sp-row[data-id="${ids.at(-1)}"]'); const dt = new DataTransfer(); from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt })); const r = to.getBoundingClientRect(); to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientY: r.top + 2 })); to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt, clientY: r.top + 2 })); from.dispatchEvent(new DragEvent('dragend', { bubbles: true })); })()`);
      await sleep(150);
      ok(await E('__msm.store.slide.elements.at(-1).id') === ids[0], 'moved to the front');
      await E(`__msm.store.change('u', () => { __tt.byId('${ids[2]}').locked = false; }); __msm.store.select(['${ids[1]}', '${ids[2]}']); __msm.run('group'); 1`); await sleep(200);
      ok(await E('[...document.querySelectorAll("#selection-pane .sp-row")].some((r) => r.style.paddingLeft === "22px")'), 'group children indented');
      await E('__msm.ui.setLeftTab("slides"); 1');
      noErrors();
    });
    await test('arrange', 'Alt Text dialog stores a description or the decorative mark', async () => {
      const id = await E('__msm.store.slide.elements[0].id');
      await E(`__msm.store.select(['${id}']); __msm.run('editAltText'); 1`); await sleep(300);
      await clickSel('#alttext-overlay .alt-input');
      await p.type('A pink rectangle');
      await footer('alttext');
      ok(await E(`__tt.byId('${id}').alt?.text`) === 'A pink rectangle', 'description');
      noErrors();
    });
    await test('arrange', 'Size and Position: lock aspect ratio scales both sides, rotation by degrees, scale %', async () => {
      const id = await E('__tt.clear(); __tt.shape("rect", 100, 100, 200, 100, "#333333")');
      await E(`__msm.store.select(['${id}']); __msm.run('sizePosition'); 1`); await sleep(300);
      await E(`(() => { const ov = document.querySelector('#sizepos-overlay'); const lock = [...ov.querySelectorAll('.tx-checks input')][0]; if (!lock.checked) lock.click(); const nums = ov.querySelectorAll('.num-field input'); nums[1].value = 400; nums[1].dispatchEvent(new Event('change')); nums[2].value = 30; nums[2].dispatchEvent(new Event('change')); })()`);
      await footer('sizepos');
      const e = await E(`__tt.byId('${id}')`);
      ok(Math.round(e.w) === 400 && Math.round(e.h) === 200 && e.rot === 30 && e.keepRatio, JSON.stringify({ w: e.w, h: e.h, r: e.rot }));
      noErrors();
    });
    await test('arrange', 'Align to Slide vs. Align Selected Objects; Arrange › Unlock', async () => {
      await E('__tt.clear(); 1');
      const a = await E('__tt.shape("rect", 300, 100, 100, 100, "#111111")'); const b2 = await E('__tt.shape("rect", 500, 300, 100, 100, "#222222")');
      await E(`__msm.store.select(['${a}', '${b2}']); __msm.run('alignToSlide'); __msm.run('alignL'); 1`); await sleep(100);
      ok(await E(`__tt.byId('${a}').x === 0 && __tt.byId('${b2}').x === 0`), 'to slide');
      await E(`__msm.run('alignToSelected'); __msm.store.change('m', () => { __tt.byId('${a}').x = 300; }); __msm.store.select(['${a}', '${b2}']); __msm.run('alignR'); 1`); await sleep(100);
      ok(await E(`__tt.byId('${a}').x === 300 && __tt.byId('${b2}').x === 300`), 'to selection');
      await E(`__msm.store.select(['${a}']); __msm.run('lock'); 1`);
      ok(await E(`__tt.byId('${a}').locked`), 'locked');
      await menu('arrange', 'Unlock');
      ok(!(await E(`__tt.byId('${a}').locked`)), 'unlocked');
      noErrors();
    });
    await test('arrange', 'every new command has an icon and both languages; print rendering of effects, warp and equations has no errors', async () => {
      const bad = await E(`import('/js/editor/commands.js').then(async (m) => { const { ICONS } = await import('/js/editor/uiIcons.js'); const { STRINGS } = await import('/js/core/strings.js'); return ['inkEquation','fontDialog','paragraphDialog','tabsDialog','bulletsDialog','textOptions','replaceFonts','mergeUnion','mergeFragment','editPoints','breakApart','eyedropperFill','formatPainter','selectionPane','editAltText','sizePosition','rotateBy','alignToSlide','unlockEl'].filter((id) => { const c = m.COMMANDS[id]; return !c || !ICONS[c.icon] || !STRINGS[c.label]; }); })`);
      ok(!bad.length, `bad ${bad}`);
      const n = await E(`(async () => { const { renderSlide } = await import('/js/render/render.js'); const d = __msm.store.doc; const s = { id: 'x', elements: [
        { id: 'a', type: 'equation', x: 10, y: 10, w: 300, h: 80, latex: '\\\\int_0^1 x^2\\\\,dx = \\\\frac{1}{3}', fontSize: 24, display: true, rot: 0, opacity: 1 },
        { id: 'b', type: 'text', x: 10, y: 200, w: 400, h: 120, rot: 0, opacity: 1, fill: { type: 'none' }, line: { width: 0 }, text: { paragraphs: [{ align: 'center', runs: [{ text: 'Wave text', size: 40, color: '#ff0000', outline: { width: 1, color: '#000' } }] }], warp: { kind: 'textWave1', amount: 0.5 }, vAlign: 'middle', inset: { l: 4, t: 4, r: 4, b: 4 } } },
        { id: 'c', type: 'shape', shape: 'ellipse', x: 500, y: 100, w: 200, h: 200, rot: 0, opacity: 1, fill: { type: 'solid', color: '#00f' }, line: { width: 0 }, shadow: { kind: 'perspective', color: '#00000066', blur: 6, skew: 40, scale: 0.4, dx: 0, dy: 0 }, format3d: { bevel: { kind: 'angle', w: 6, h: 6 }, depth: { size: 10, color: '#003' }, material: 'metal', lighting: 'sunset' }, rot3d: { preset: 'isometricLeftDown', x: 45, y: 35, z: 0, persp: 0 } },
      ], background: null, hideMaster: true }; const el = renderSlide(s, d, { mode: 'print' }); return el.querySelectorAll('math, .el-warp text, .el-pshadow, filter').length; })()`);
      ok(n >= 5, `rendered parts ${n}`);
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close();
    ai.close();
  }
}
