// E2E for the 'pictures' package: Picture Format window (corrections / colour / artistic /
// transparency / crop / styles galleries rendered from the picture), the derived bitmap used
// by editor, thumbnails and export, Set Transparent Color and the alpha tool on the slide,
// Remove Background (GrabCut) with marks, crop helpers, picture styles / border / effects,
// Compress Pictures, Reset, Save as Picture, Photo Album and Screen Clipping.
// Driven with real mouse events over CDP where the feature is a mouse feature.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

// page helpers (installed once)
const HELPERS = `
window.__pt = {
  async png(w = 400, h = 300) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.fillStyle = '#2a7fd4'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#e03a2a'; g.beginPath(); g.arc(w / 2, h / 2, h * 0.3, 0, 7); g.fill();
    g.fillStyle = '#ffffff'; g.fillRect(w * 0.08, h * 0.08, w * 0.1, h * 0.1);
    return new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/png'))).arrayBuffer());
  },
  el() { return __msm.store.selected()[0]; },
  async pix(mediaId, fx, fy) {
    const m = __msm.store.media.get(mediaId);
    const b = await createImageBitmap(new Blob([m.data], { type: m.mime }));
    const c = new OffscreenCanvas(b.width, b.height); const g = c.getContext('2d'); g.drawImage(b, 0, 0);
    const d = g.getImageData(Math.min(b.width - 1, Math.round(fx * (b.width - 1))), Math.min(b.height - 1, Math.round(fy * (b.height - 1))), 1, 1).data;
    return { r: d[0], g: d[1], b: d[2], a: d[3], w: b.width, h: b.height, mime: m.mime };
  },
  async ready() { const m = await import('/js/pictures/picEngine.js'); for (let i = 0; i < 200; i++) { if (m.pendingCount() === 0) return true; await new Promise((r) => setTimeout(r, 50)); } return false; },
  shownSrc() { const e = this.el(); const img = document.querySelector('#canvas-slide-host .el[data-id="' + e.id + '"] .el-img img'); return img ? img.getAttribute('src') : null; },
  rect(sel) { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; },
  elRect() { const e = this.el(); return this.rect('#canvas-slide-host .el[data-id="' + e.id + '"]'); },
};
1`;

export async function run(url, test) {
  const b = await launch({ width: 1500, height: 950 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0, showStart: false })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    // (proof/spell.js's requestIdleCallback start-up error belongs to the proof package, not to pictures)
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED|proof\/spell\.js/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = async (type, x, y, buttons = 0, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? (buttons ? 'left' : 'none') : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, ...extra });
    const click = async (x, y) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, 1); await mouse('mouseReleased', x, y, 0); await sleep(120); };
    const clickSel = async (sel) => { const r = await E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`); ok(r, `no element ${sel}`); await click(r.x, r.y); };
    const drag = async (pts, modifiers = 0) => {
      await mouse('mouseMoved', pts[0].x, pts[0].y);
      await mouse('mousePressed', pts[0].x, pts[0].y, 1, { modifiers });
      for (let i = 1; i < pts.length; i++) { await mouse('mouseMoved', pts[i].x, pts[i].y, 1, { modifiers }); await sleep(16); }
      const l = pts[pts.length - 1];
      await mouse('mouseReleased', l.x, l.y, 0, { modifiers });
      await sleep(200);
    };
    const line = (a, b2, n = 10) => Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b2.x - a.x) * i) / n, y: a.y + ((b2.y - a.y) * i) / n }));
    const pic = () => E('JSON.parse(JSON.stringify(__pt.el()))');
    const ready = async () => ok(await E('__pt.ready()'), 'derived bitmap not ready');
    const closeDialog = async (id) => { await E(`document.querySelector('#${id}-overlay .dialog-close-btn')?.click(); 1`); await sleep(150); };

    await test('setup', 'boot, a new document and a test picture', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await sleep(300);
      await E(HELPERS);
      await E('__msm.run("new")');
      await sleep(400);
      await E(`(async () => { __msm.store.select([]); const s = __msm.store.slide; __msm.store.change('clear', () => { s.elements = []; }); const el = await __msm.files.addImageBytes(await __pt.png(), 'test.png'); __msm.store.select([el.id]); return el.id; })()`);
      await sleep(400);
      ok(await E('__pt.el()?.type') === 'image', 'picture inserted');
      noErrors();
    });

    await test('picture', 'the inspector shows the Picture tools and the Adjust sliders', async () => {
      await E('__msm.ui.showInspector?.("format"); 1');
      await sleep(200);
      const n = await E('document.querySelectorAll("#inspector .pic-tools .ibtn").length');
      ok(n >= 17, `picture tool buttons ${n}`);
      ok(await E('document.querySelectorAll("#inspector .pf-opt .num-field.stepper input").length') >= 6, 'adjust values: − value + (no sliders, user rule)');
      noErrors();
    });

    await test('corrections', 'Corrections gallery from the picture; a click applies brightness/contrast and the slide shows the derived bitmap', async () => {
      await clickSel('#inspector .pic-tools .ibtn[title="Corrections"]');
      await p.waitFor('document.querySelectorAll("#pic-format-overlay .pf-cell").length >= 30');
      await p.waitFor('document.querySelectorAll("#pic-format-overlay .pf-cell img").length >= 30', 15000);
      // "Brightness +40% Contrast 0%" : row contrast 0 (3rd row), column +40 (5th)
      await clickSel('#pic-format-overlay .pf-grid.five:nth-of-type(4) .pf-cell:nth-child(15)');
      await sleep(200);
      const e = await pic();
      ok(e.pic && e.pic.brightness === 40 && !e.pic.contrast, JSON.stringify(e.pic));
      await ready();
      const e2 = await pic();
      ok(e2.picOut && e2.picOut.media, 'picOut');
      ok(await E(`__pt.shownSrc() === __msm.store.mediaUrl(${JSON.stringify(e2.picOut.media)})`), 'the slide shows the derived picture');
      const o = await E(`__pt.pix(${JSON.stringify(e2.media)}, 0.5, 0.95)`), d = await E(`__pt.pix(${JSON.stringify(e2.picOut.media)}, 0.5, 0.95)`);
      ok(d.r > o.r + 40 && d.b >= o.b, `brighter: ${JSON.stringify(o)} → ${JSON.stringify(d)}`);
      noErrors();
    });

    await test('color', 'Recolor: Grayscale from the Color tab gives grey pixels; temperature and saturation sliders apply', async () => {
      await clickSel('#pic-format-overlay .dlg-tab[data-tab="color"]');
      await p.waitFor('document.querySelectorAll("#pic-format-overlay .pf-cell").length >= 9 + 9 + 21');
      await clickSel('#pic-format-overlay .pf-cell[title="Grayscale"]');
      await sleep(150);
      ok((await pic()).pic.recolor?.kind === 'grayscale', 'grayscale set');
      await ready();
      const e = await pic();
      const px = await E(`__pt.pix(${JSON.stringify(e.picOut.media)}, 0.5, 0.5)`);
      ok(Math.abs(px.r - px.g) < 3 && Math.abs(px.g - px.b) < 3, `grey: ${JSON.stringify(px)}`);
      await clickSel('#pic-format-overlay .pf-cell[title="Temperature: 11200K"]');
      ok((await pic()).pic.temperature === 11200, 'temperature');
      noErrors();
    });

    await test('artistic', 'Artistic Effects: 22 effects + None with thumbnails; Pencil Sketch applies with an intensity', async () => {
      await clickSel('#pic-format-overlay .dlg-tab[data-tab="artistic"]');
      await p.waitFor('document.querySelectorAll("#pic-format-overlay .pf-cell img").length >= 23', 20000);
      ok(await E('document.querySelectorAll("#pic-format-overlay .pf-cell").length') === 23, 'cells');
      await clickSel('#pic-format-overlay .pf-cell[title="Pencil Sketch"]');
      await sleep(150);
      const e = await pic();
      ok(e.pic.artistic?.effect === 'pencilSketch' && e.pic.artistic.amount === 50, JSON.stringify(e.pic.artistic));
      await ready();
      noErrors();
    });

    await test('transparency', 'Transparency 50% bakes alpha into the derived picture', async () => {
      await clickSel('#pic-format-overlay .dlg-tab[data-tab="transparency"]');
      await p.waitFor('document.querySelectorAll("#pic-format-overlay .pf-cell").length >= 7');
      await clickSel('#pic-format-overlay .pf-cell[title="Transparency: 50%"]');
      await ready();
      const e = await pic();
      const px = await E(`__pt.pix(${JSON.stringify(e.picOut.media)}, 0.5, 0.5)`);
      ok(px.a > 110 && px.a < 145 && px.mime === 'image/png', JSON.stringify(px));
      await closeDialog('pic-format');
      noErrors();
    });

    await test('export', 'image export and thumbnails draw the same derived pixels as the editor', async () => {
      const r = await E(`(async () => { const { slideToCanvas } = await import('/js/io/rasterize.js'); const d = __msm.store.doc; const e = __pt.el();
        const cv = await slideToCanvas(__msm.store.slide, d, (id) => __msm.store.media.get(id), d.size.w, { background: '#ffffff' });
        const g = cv.getContext('2d'); const px = g.getImageData(Math.round(e.x + e.w / 2), Math.round(e.y + e.h * 0.5), 1, 1).data;
        const th = [...document.querySelectorAll('#slides-list img, #slides-list .el-img img')].map((i) => i.getAttribute('src'));
        return { px: [...px], usesOut: th.some((s) => s === __msm.store.mediaUrl(e.picOut.media)) || !!document.querySelector('#slides-list .el-img img[src="' + __msm.store.mediaUrl(e.picOut.media) + '"]') }; })()`);
      // grayscale + 50 % transparent over white: grey
      ok(Math.abs(r.px[0] - r.px[1]) < 6 && Math.abs(r.px[1] - r.px[2]) < 6, `export pixel ${r.px}`);
      ok(r.usesOut, 'slide thumbnail uses the derived picture');
      noErrors();
    });

    await test('transparent', 'Set Transparent Color: a real click on the picture makes that colour transparent', async () => {
      await E(`__msm.run('picReset'); 1`);
      await sleep(200);
      ok(!(await pic()).pic, 'reset');
      await E(`__msm.run('picSetTransparent'); 1`);
      await p.waitFor('!!document.getElementById("pic-mode-bar")');
      const r = await E('__pt.elRect()');
      await click(r.x + r.w * 0.5, r.y + r.h * 0.92);   // the blue background
      await sleep(200);
      const e = await pic();
      ok(e.pic?.transparentColor?.color?.toLowerCase() === '#2a7fd4', JSON.stringify(e.pic));
      ok(!(await E('!!document.getElementById("pic-mode-bar")')), 'tool ended');
      await ready();
      const e2 = await pic();
      const bg = await E(`__pt.pix(${JSON.stringify(e2.picOut.media)}, 0.5, 0.95)`), fg = await E(`__pt.pix(${JSON.stringify(e2.picOut.media)}, 0.5, 0.5)`);
      ok(bg.a === 0 && fg.a === 255, `${JSON.stringify(bg)} ${JSON.stringify(fg)}`);
      noErrors();
    });

    await test('alpha', 'alpha tool: dragging over the red circle removes it (contiguous), Done ends the tool', async () => {
      await E(`__msm.run('picReset'); 1`);
      await E(`__msm.run('picInstantAlpha'); 1`);
      await p.waitFor('!!document.getElementById("pic-mode-bar")');
      const r = await E('__pt.elRect()');
      await drag(line({ x: r.cx, y: r.cy }, { x: r.cx + 30, y: r.cy + 10 }, 8));
      const e = await pic();
      ok(e.pic?.alpha?.length === 1 && e.pic.alpha[0].contiguous === true && e.pic.alpha[0].tolerance > 10, JSON.stringify(e.pic));
      await clickSel('#pic-mode-bar [data-act="done"]');
      ok(!(await E('!!document.getElementById("pic-mode-bar")')), 'done');
      await ready();
      const e2 = await pic();
      const c = await E(`__pt.pix(${JSON.stringify(e2.picOut.media)}, 0.5, 0.5)`), bg = await E(`__pt.pix(${JSON.stringify(e2.picOut.media)}, 0.5, 0.95)`);
      ok(c.a === 0 && bg.a === 255, `${JSON.stringify(c)} ${JSON.stringify(bg)}`);
      // the original media is untouched
      const o = await E(`__pt.pix(${JSON.stringify(e2.media)}, 0.5, 0.5)`);
      ok(o.a === 255 && o.r > 200, 'original kept');
      noErrors();
    });

    await test('background', 'Remove Background: automatic detection, a keep mark drawn with the mouse, Keep Changes', async () => {
      await E(`__msm.run('picReset'); 1`);
      await E(`__msm.run('picRemoveBg'); 1`);
      await p.waitFor('document.getElementById("pic-bg-canvas")?.dataset.ready === "1"', 15000);
      await sleep(300);
      const kept0 = await E('document.getElementById("pic-bg-status").textContent');
      const r = await E('__pt.rect("#pic-bg-canvas")');
      await drag(line({ x: r.x + r.w * 0.45, y: r.y + r.h * 0.5 }, { x: r.x + r.w * 0.55, y: r.y + r.h * 0.5 }, 6));
      await p.waitFor('!!document.getElementById("pic-bg-status").textContent.match(/kept/)');
      await clickSel('#pic-bg-keep');
      await sleep(400);
      const e = await pic();
      ok(e.pic?.bg?.mask && e.pic.bg.keep.length === 1, JSON.stringify(e.pic));
      await ready();
      const e2 = await pic();
      const c = await E(`__pt.pix(${JSON.stringify(e2.picOut.media)}, 0.5, 0.5)`), corner = await E(`__pt.pix(${JSON.stringify(e2.picOut.media)}, 0.02, 0.98)`);
      ok(c.a > 200 && corner.a < 30, `centre ${JSON.stringify(c)} corner ${JSON.stringify(corner)} (${kept0})`);
      noErrors();
    });

    await test('crop', 'crop: aspect ratio 1:1, crop to shape, Fill / Fit, Reset Picture & Size', async () => {
      await E(`__msm.run('picReset'); 1`);
      await E(`import('/js/pictures/picUI.js').then((m) => m.cropToAspect(1))`);
      await sleep(100);
      let e = await pic();
      ok(Math.abs(e.w - e.h) < 0.5 && e.crop.l > 0.1, `1:1 ${e.w}x${e.h} ${JSON.stringify(e.crop)}`);
      await E(`import('/js/pictures/picUI.js').then((m) => m.setMaskShape('star5'))`);
      ok((await pic()).mask === 'star5', 'mask');
      ok(await E('!!document.querySelector(\'#canvas-slide-host .el-img[style*="clip-path"]\')'), 'clip path drawn');
      await E(`__msm.run('picFitCrop'); 1`);
      await sleep(150);
      e = await pic();
      ok(e.crop.t < 0 && e.crop.l === 0, `fit ${JSON.stringify(e.crop)}`);
      await E(`__msm.run('picFillCrop'); 1`);
      await sleep(150);
      e = await pic();
      ok(e.crop.l > 0 && e.crop.t === 0, `fill ${JSON.stringify(e.crop)}`);
      await E(`__msm.run('picResetSize'); 1`);
      await sleep(300);
      e = await pic();
      ok(!e.mask && e.crop.l === 0 && Math.abs(e.w / e.h - 4 / 3) < 0.01, `reset size ${e.w}x${e.h}`);
      noErrors();
    });

    await test('styles', 'Picture Styles: 28+ styles drawn with the picture; Double Frame, Black gives a compound border', async () => {
      await E(`__msm.run('picStyles'); 1`);
      await p.waitFor('document.querySelectorAll("#pic-format-overlay .pf-cell .slide").length >= 28');
      await clickSel('#pic-format-overlay .pf-cell[title="Double Frame, Black"]');
      await sleep(200);
      const e = await pic();
      ok(e.line.compound === 'dbl' && e.line.width > 5 && e.picStyle === 'doubleFrameBlack', JSON.stringify(e.line));
      ok(await E(`document.querySelectorAll('#canvas-slide-host .el[data-id="' + __pt.el().id + '"] .el-img-border path').length`) === 2, 'two strokes');
      await clickSel('#pic-format-overlay .pf-cell[title="Soft Edge Oval"]');
      await sleep(200);
      const e2 = await pic();
      ok(e2.mask === 'ellipse' && e2.softEdge > 0 && !(e2.line.width > 0), JSON.stringify({ m: e2.mask, s: e2.softEdge }));
      await closeDialog('pic-format');
      noErrors();
    });

    await test('effects', 'Picture Effects menu: glow and 3-D rotation; Picture Border menu weight', async () => {
      const r = await E(`(async () => { const m = await import('/js/pictures/picUI.js'); const menu = m.effectsMenu();
        const glow = menu.find((x) => x.label === 'Glow'); glow.submenu[1].submenu[0].action();
        const r3 = menu.find((x) => x.label === '3-D Rotation'); r3.submenu[2].submenu[1].action();
        const b = m.borderMenu(); b.find((x) => x.label === 'Weight').submenu[4].action();
        return JSON.parse(JSON.stringify(__pt.el())); })()`);
      ok(r.glow && r.glow.size > 0 && r.rot3d?.preset, JSON.stringify({ g: r.glow, r: r.rot3d }));
      ok(Math.abs(r.line.width - 2) < 0.01, `border ${r.line.width}`);
      ok(await E(`!!document.querySelector('#canvas-slide-host .el[data-id="' + __pt.el().id + '"] .el-fx')`), 'effects drawn');
      await E(`__msm.run('picReset'); 1`);
      noErrors();
    });

    await test('previews', 'Crop tab, Border and Effects menus preview the selected picture itself', async () => {
      await E(`import('/js/pictures/picUI.js').then((m) => m.picThumbAsync(__pt.el())).then(() => 1)`);
      const r = await E(`(async () => { const m = await import('/js/pictures/picUI.js');
        const all = (items) => items.flatMap((x) => [x, ...(Array.isArray(x.submenu) ? all(x.submenu) : [])]);
        const fx = all(m.effectsMenu()), bd = all(m.borderMenu()), cr = all(m.cropMenu());
        const pic = (l) => l.filter((x) => typeof x.icon === 'string' && x.icon.includes('<image')).length;
        return { fx: pic(fx), fxAll: fx.filter((x) => x.action).length, bd: pic(bd), bdAll: bd.filter((x) => x.action).length, cr: pic(cr), crAll: cr.filter((x) => x.action).length }; })()`);
      ok(r.fx >= r.fxAll - 1 && r.fx > 60, `effects ${JSON.stringify(r)}`);
      ok(r.bd >= r.bdAll && r.bd > 30, `border ${JSON.stringify(r)}`);
      ok(r.cr >= 115 + 13, `crop ${JSON.stringify(r)}`);
      // a real menu opened from the inspector shows the picture in its rows
      await clickSel('#inspector .pic-tools .ibtn[title="Picture Effects"]');
      await sleep(250);
      ok(await E('document.querySelectorAll("#context-menu .ctx-item svg image").length') >= 5, 'effects menu rows show the picture');
      await E('ContextMenu.hide(); 1');
      await E(`__msm.run('picCropShape'); 1`);
      await p.waitFor('document.querySelectorAll("#pic-format-overlay .pf-shapes button svg image").length >= 100', 10000);
      ok(await E('document.querySelectorAll("#pic-format-overlay .pf-cell[data-ratio] svg image").length') >= 13, 'aspect previews');
      await clickSel('#pic-format-overlay .pf-shapes button[data-shape="ellipse"]');
      await sleep(150);
      ok((await pic()).mask === 'ellipse', 'crop to shape from the gallery');
      await closeDialog('pic-format');
      await E(`__msm.run('picReset'); 1`);
      noErrors();
    });

    await test('vector', 'Save as Picture › SVG is real vector SVG (paths, text, image) without foreignObject', async () => {
      const r = await E(`(async () => { const o = __msm.ops; const pic = __pt.el();
        const sh = o.insertShape('star5'); const tx = o.insertText('Vector text here'); const tb = o.insertTable(2, 2);
        __msm.store.select([pic.id, sh.id, tx.id, __msm.store.slide.elements.at(-1).id]);
        const m = await import('/js/pictures/picDialogs.js');
        const out = m.selectionVectorSvg(__msm.store.selected());
        const doc = new DOMParser().parseFromString(out.svg, 'image/svg+xml');
        const whole = m.selectionVectorSvg([]);
        return { ok: !doc.querySelector('parsererror'), fo: out.svg.includes('foreignObject'), paths: doc.querySelectorAll('path').length, text: [...doc.querySelectorAll('text')].map((t) => t.textContent).join('|'), images: doc.querySelectorAll('image').length, rects: doc.querySelectorAll('rect').length, fallbacks: out.fallbacks, slide: whole.svg.startsWith('<svg') && !whole.svg.includes('foreignObject') }; })()`);
      ok(r.ok && !r.fo && r.fallbacks === 0, JSON.stringify(r));
      ok(r.paths >= 1 && r.images === 1 && r.rects >= 4 && /Vector text here/.test(r.text), JSON.stringify(r));
      ok(r.slide, 'whole slide as vector');
      // clean up: keep only the picture
      await E(`(() => { const id = __msm.store.slide.elements.find((e) => e.type === 'image').id; __msm.store.change('t', () => { __msm.store.slide.elements = __msm.store.slide.elements.filter((e) => e.id === id); }); __msm.store.select([id]); return 1; })()`);
      noErrors();
    });

    await test('change', 'Change Picture through the page file chooser keeps size, position and formatting', async () => {
      // the browser's file chooser is answered over CDP with a real file (no OS dialog)
      const b64 = await E(`__pt.png(600, 200).then((u) => { let s = ''; for (const c of u) s += String.fromCharCode(c); return btoa(s); })`);
      const file = path.join(os.tmpdir(), `msm-pictures-change-${process.pid}.png`);
      fs.writeFileSync(file, Buffer.from(b64, 'base64'));
      await p.send('DOM.enable');
      await p.send('Page.setInterceptFileChooserDialog', { enabled: true });
      p.on('Page.fileChooserOpened', (ev) => { p.send('DOM.setFileInputFiles', { files: [file], backendNodeId: ev.backendNodeId }); });
      await E(`import('/js/pictures/picUI.js').then((m) => m.setPic('t', { brightness: 30 })).then(() => __msm.ops.updateEl(__pt.el().id, 'b', (x) => { x.line = { color: '#ff0000', width: 6, dash: 'solid' }; })).then(() => 1)`);
      const before = await pic();
      await E(`__msm.run('picChange'); 1`);
      await p.waitFor(`__pt.el().media !== ${JSON.stringify(before.media)}`, 10000);
      await p.send('Page.setInterceptFileChooserDialog', { enabled: false });
      try { fs.unlinkSync(file); } catch { /* */ }
      const e = await pic();
      ok(e.x === before.x && e.y === before.y && e.w === before.w && e.h === before.h, 'same box');
      ok(e.natW === 600 && e.natH === 200 && e.crop.l > 0.1 && e.crop.t === 0, `filled: ${JSON.stringify(e.crop)}`);
      ok(e.pic?.brightness === 30 && e.line.width === 6, 'formatting kept');
      await ready();
      noErrors();
    });

    await test('compress', 'Compress Pictures: 96 ppi and delete cropped areas re-encodes the media', async () => {
      await E(`(async () => { const big = await __pt.png(1600, 1200); const el = await __msm.files.addImageBytes(big, 'big.png'); __msm.store.select([el.id]); __msm.ops.updateEl(el.id, 'size', (x) => { x.w = 200; x.h = 150; x.crop = { l: 0.25, t: 0, r: 0, b: 0 }; x.w = 150; }); })()`);
      await sleep(200);
      const before = await pic();
      await E(`__msm.run('picCompress'); 1`);
      await p.waitFor('!!document.getElementById("pic-compress-ok")');
      // the radio may sit under a toast from the previous case: scroll it into view, click, and check it took
      const R96 = JSON.stringify('#pic-compress-overlay input[name="pic-ppi"][value="96"]');
      for (let i = 0; i < 3 && !(await E(`document.querySelector(${R96}).checked`)); i++) {
        await E(`document.querySelectorAll('.toast').forEach((t) => t.remove()); document.querySelector(${R96}).scrollIntoView({ block: 'center' }); 1`);
        await sleep(100);
        await clickSel('#pic-compress-overlay input[name="pic-ppi"][value="96"]');
        await sleep(100);
      }
      ok(await E(`document.querySelector(${R96}).checked`), '96 ppi chosen');
      await clickSel('#pic-compress-ok');
      await p.waitFor(`__pt.el().media !== ${JSON.stringify(before.media)}`, 15000);
      const e = await pic();
      ok(e.crop.l === 0 && e.natW <= 160 && e.natW >= 140, `natW ${e.natW} crop ${JSON.stringify(e.crop)} before ${JSON.stringify({ w: before.w, h: before.h, natW: before.natW, natH: before.natH, crop: before.crop })} after ${JSON.stringify({ w: e.w, h: e.h, natH: e.natH })}`);
      const px = await E(`__pt.pix(${JSON.stringify(e.media)}, 0.5, 0.5)`);
      ok(px.w === e.natW, 'media size');
      noErrors();
    });

    await test('save', 'Save as Picture renders the selection to PNG and SVG', async () => {
      const r = await E(`(async () => { const m = await import('/js/pictures/picDialogs.js'); const els = __msm.store.selected();
        const png = await m.selectionImage(els, { scale: 1 }); const svg = m.selectionSvg(els).svg;
        return { sig: [...png.slice(1, 4)].map((c) => String.fromCharCode(c)).join(''), svg: svg.startsWith('<svg') && svg.includes('foreignObject'), n: png.length }; })()`);
      ok(r.sig === 'PNG' && r.svg && r.n > 200, JSON.stringify(r));
      await E(`__msm.run('picSaveAs'); 1`);
      await p.waitFor('!!document.getElementById("pic-save-ok")');
      await closeDialog('pic-save');
      noErrors();
    });

    await test('album', 'Photo Album: pictures, layout "2 pictures with title", captions → a new document', async () => {
      await E(`__msm.run('photoAlbum'); 1`);
      await p.waitFor('!!document.getElementById("pic-album-create")');
      // the file picker cannot be driven headless: the dialog's own add handler gets the files
      await E(`(async () => { const files = []; for (let i = 0; i < 3; i++) files.push({ name: 'photo' + i + '.png', bytes: await __pt.png(300 + i * 50, 200) }); await document.getElementById('pic-album-list').__add(files); })()`);
      await p.waitFor('document.querySelectorAll("#pic-album-list .pf-item").length === 3');
      await E(`(() => { const s = document.getElementById('pic-album-layout'); s.value = '2t'; s.dispatchEvent(new Event('change')); })()`);
      await clickSel('#pic-album-overlay .dlg-check input');   // captions
      const tabs0 = await E('__msm.sessions.count');
      await clickSel('#pic-album-create');
      await p.waitFor(`__msm.sessions.count === ${tabs0 + 1}`, 10000);
      const d = await E('({ n: __msm.store.doc.slides.length, pics: __msm.store.doc.slides.flatMap((s) => s.elements).filter((e) => e.type === "image").length, caps: __msm.store.doc.slides.flatMap((s) => s.elements).filter((e) => e.name === "Caption").length, media: __msm.store.media.size })');
      ok(d.n === 3 && d.pics === 3 && d.caps === 3 && d.media >= 3, JSON.stringify(d));
      noErrors();
    });

    await test('album', 'Edit Photo Album: reopen, reorder, change layout and frame, Update regenerates the slides; Undo restores', async () => {
      ok(await E('!!__msm.store.doc.settings.photoAlbum'), 'album metadata kept');
      const n0 = await E('__msm.store.doc.slides.length');
      await E(`__msm.run('editPhotoAlbum'); 1`);
      await p.waitFor('document.querySelectorAll("#pic-album-list .pf-item").length === 3', 10000);
      ok(await E('document.querySelector("#pic-album-overlay .dlg-title-text").textContent') === 'Edit Photo Album', 'title');
      // move the first picture down, one picture per slide, black frame
      await clickSel('#pic-album-list .pf-item:nth-child(1)');
      await clickSel('#pic-album-overlay .ibtn[title="Move Down"]');
      await E(`(() => { const s = document.getElementById('pic-album-layout'); s.value = '1'; s.dispatchEvent(new Event('change')); const f = [...document.querySelectorAll('#pic-album-overlay select')][1]; f.value = 'simpleBlack'; f.dispatchEvent(new Event('change')); return 1; })()`);
      await clickSel('#pic-album-create');
      await sleep(400);
      const d = await E(`({ n: __msm.store.doc.slides.length, album: __msm.store.doc.slides.filter((s) => s.album).length, first: __msm.store.doc.slides.find((s) => s.album).elements.find((e) => e.type === 'image').name, framed: __msm.store.doc.slides.filter((s) => s.album).every((s) => s.elements.find((e) => e.type === 'image').line.width > 0), meta: __msm.store.doc.settings.photoAlbum.layout })`);
      ok(n0 === 3 && d.n === 4 && d.album === 3 && d.first === 'photo1.png' && d.framed && d.meta === '1', JSON.stringify({ n0, ...d }));
      await E('__msm.run("undo"); 1');
      await sleep(200);
      ok(await E('__msm.store.doc.slides.length') === n0 && await E('__msm.store.doc.settings.photoAlbum.layout') === '2t', 'undo');
      await E('__msm.run("redo"); 1');
      await sleep(200);
      ok(await E('__msm.store.doc.slides.length') === 4, 'redo');
      noErrors();
    });

    await test('screenshot', 'Screen Clipping: drag a region on a captured frame, Insert puts the clip on the slide', async () => {
      await E(`(async () => { const c = document.createElement('canvas'); c.width = 800; c.height = 500; const g = c.getContext('2d'); g.fillStyle = '#123456'; g.fillRect(0, 0, 800, 500); g.fillStyle = '#f0c020'; g.fillRect(200, 100, 300, 200);
        const m = await import('/js/pictures/picDialogs.js'); m.clipDialog(c, { title: 'Screen Clipping', clip: true }); })()`);
      await p.waitFor('!!document.getElementById("pic-clip-canvas")');
      await sleep(500);   // the dialog's opening transition
      const r = await E('__pt.rect("#pic-clip-canvas")');
      const n0 = await E('__msm.store.slide.elements.length');
      await drag(line({ x: r.x + r.w * 0.25, y: r.y + r.h * 0.2 }, { x: r.x + r.w * 0.625, y: r.y + r.h * 0.45 }, 8));
      await clickSel('#pic-clip-insert');
      await p.waitFor(`__msm.store.slide.elements.length === ${n0 + 1}`);
      const e = await pic();
      ok(e.type === 'image' && Math.abs(e.natW / e.natH - 2.4) < 0.15, `${e.natW}x${e.natH}`);
      const px = await E(`__pt.pix(${JSON.stringify(e.media)}, 0.5, 0.5)`);
      ok(px.r > 200 && px.g > 150 && px.b < 80, JSON.stringify(px));
      noErrors();
    });

    await test('undo', 'undo restores the picture settings and the slide shows the matching bitmap', async () => {
      await E(`__msm.store.select([__msm.store.slide.elements.find((x) => x.type === 'image').id]); 1`);
      await E(`import('/js/pictures/picUI.js').then((m) => m.setPic('t', { recolor: { kind: 'sepia' } }))`);
      await ready();
      await E(`import('/js/pictures/picUI.js').then((m) => m.setPic('t', { recolor: { kind: 'bw', level: 50 } }))`);
      await ready();
      await E('__msm.run("undo"); 1');
      await sleep(200);
      await E(`__msm.store.select([__msm.store.slide.elements.find((x) => x.type === 'image').id]); 1`);
      await ready();
      const e = await pic();
      ok(e.pic?.recolor?.kind === 'sepia' && e.picOut?.media, JSON.stringify(e.pic));
      ok(await E(`__pt.shownSrc() === __msm.store.mediaUrl(__pt.el().picOut.media)`), 'shown');
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close();
  }
}
