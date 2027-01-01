// The presentation's fills, effects, diagonal borders and picture work (loaded by test/checks.js, which passes
// its helpers). Each check looks at the drawing, the model and the files written.
import { kit } from './checks-slide-plus.js';

export default function checks(h) {
  const { expect, until } = h;
  const { deck, run, sel, same, field, shape, table, cells, settle, near, inDialog } = kit(h);
  const G = 'slide look';
  const node = (e, id = sel().id) => e.canvas.querySelector(`.sp-el[data-id="${id}"]`);
  const act = async (a) => { const b = document.querySelector(`#right-panel [data-act="${a}"]`); expect(b, () => `no ${a} in the panel`); b.click(); await settle(); };
  const size = (src) => new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = src; });
  /** A drawing as a picture: fn(g) paints 200 × 120. */
  const paint = (fn, w = 200, hh = 120) => { const c = document.createElement('canvas'); c.width = w; c.height = hh; fn(c.getContext('2d'), w, hh); return c.toDataURL('image/png'); };
  const pixel = async (src, x, y) => { const i = await size(src); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return [...g.getImageData(Math.floor(x * c.width), Math.floor(y * c.height), 1, 1).data]; };
  const picture = async (src, more = {}) => { const e = await deck(); e.insert({ type: 'image', x: 60, y: 60, w: 200, h: 120, rot: 0, src, ...more }); await settle(); return e; };
  const el0 = (p, type) => p.slides[0].elements.find((x) => x.type === type && !x.placeholder);

  return [
    [G, 'sl.fillOptions', 'a gradient with three colours, its places and transparency, from the panel to every file', async () => {
      const e = await deck(); await shape(e);
      await run('sl.fillOptions');
      await field('fill:shape:kind', 'gradient');
      await act('fillAdd:shape');
      await field('fill:shape:stopColor', '#00ff00'); await field('fill:shape:stopPos', '30'); await field('fill:shape:stopAlpha', '40'); await field('fill:shape:angle', '45');
      const f = sel().fill;
      expect(f.stops.length === 3 && f.stops[1].color === '#00ff00' && near(f.stops[1].pos, 0.3) && near(f.stops[1].alpha, 0.6) && f.angle === 45, () => JSON.stringify(f));
      expect(node(e).querySelectorAll('linearGradient stop').length === 3, 'not drawn');
      await same((p) => { const q = el0(p, 'shape').fill; return (q.stops?.length === 3 && near(q.stops[1].pos, 0.3, 0.02) && near(q.stops[1].alpha, 0.6, 0.02) && near(q.angle, 45, 1)) || q; }, 'the gradient');
      await act('fillTurn:shape'); expect(near(sel().fill.stops[1].pos, 0.7), 'not turned round');
      await act('fillStop:shape:1'); await act('fillDrop:shape'); expect(sel().fill.stops.length === 2, 'not removed');
      await field('fill:shape:way', 'radial'); expect(node(e).querySelector('radialGradient'), 'no radial gradient');
    }],
    [G, 'sl.fillOptions', 'patterns and textures for a shape', async () => {
      const e = await deck(); await shape(e);
      await field('fill:shape:kind', 'pattern');
      const tiles = document.querySelectorAll('#right-panel .fill-tiles .fill-tile');
      expect(tiles.length >= 40, () => `${tiles.length} patterns`);
      await act('fillPat:shape:cross'); await field('fill:shape:back', '#ffff00');
      expect(sel().fill.pattern === 'cross' && node(e).querySelector('pattern image'), () => JSON.stringify(sel().fill));
      await same((p) => { const q = el0(p, 'shape').fill; return (q.pattern === 'cross' && q.back === '#ffff00') || q; }, 'the pattern');
      await field('fill:shape:kind', 'image'); await act('fillTex:shape:oak'); await field('fill:shape:pictureAlpha', '50');
      expect(sel().fill.fit === 'tile' && sel().fill.src.startsWith('data:image/') && node(e).querySelector('path[fill-opacity="0.5"]'), 'no texture');
      await same((p) => { const x = el0(p, 'shape'); return (x.fill.type === 'image' && x.fill.fit === 'tile' && near(x.effects?.fillAlpha ?? 1, 0.5, 0.02)) || [x.fill.fit, x.effects]; }, 'the texture');
    }],
    [G, 'sl.background', 'a pattern and a texture behind the slide', async () => {
      const e = await deck();
      document.querySelector('#right-panel [data-panel-tab="right:slide"]')?.click(); await settle();
      await field('fill:bg:kind', 'pattern'); await act('fillPat:bg:dkHorz');
      expect(e.canvas.querySelector('.sp-slide').style.background.includes('data:image/svg'), () => e.canvas.querySelector('.sp-slide').getAttribute('style'));
      await same((p) => p.slides[0].background?.pattern === 'dkHorz' || p.slides[0].background, 'the pattern behind');
      await field('fill:bg:kind', 'image'); await act('fillTex:bg:linen');
      await same((p) => (p.slides[0].background?.type === 'image' && p.slides[0].background.fit === 'tile') || p.slides[0].background?.fit, 'the texture behind');
      document.querySelector('#right-panel [data-panel-tab="right:format"]')?.click(); await settle();
    }],
    [G, 'sl.shapeEffects', 'shadow, glow, soft edges, reflection, raised edge and turn are drawn and kept', async () => {
      const e = await deck(); await shape(e);
      await field('fx:shadow', 'outer'); await field('fx:shBlur', '9'); await field('fx:shDist', '10'); await field('fx:shAngle', '90');
      expect(near(sel().shadow.dy, 10) && near(sel().shadow.dx, 0) && sel().shadow.blur === 9, () => JSON.stringify(sel().shadow));
      await field('fx:glow', '8'); await field('fx:glowColor', '#ff00ff'); await field('fx:soft', '4');
      await field('fx:reflection', 'half'); await field('fx:bevel', 'angle'); await field('fx:turn', 'left');
      const x = node(e); const look = x.getAttribute('style');
      expect((look.match(/drop-shadow/g) ?? []).length === 3 && look.includes('box-reflect') && look.includes('rotateY(') && look.includes('perspective('), look);
      expect(x.querySelector('filter feDiffuseLighting') && x.querySelector('filter feMorphology') && x.querySelector('svg.sp-shape').style.filter.includes('url('), 'the surface is not drawn');
      await same((p) => { const q = el0(p, 'shape'); const f = q.effects ?? {}; return (q.shadow?.blur && f.glow?.color === '#ff00ff' && near(f.soft, 4) && near(f.reflection?.size ?? 0, 0.55, 0.02) && f.bevel?.kind === 'angle' && near(f.turn?.y ?? 0, 30)) || q; }, 'the effects');
      await field('fx:shadow', 'inner'); expect(!sel().shadow && sel().effects.inner && node(e).querySelector('filter feFlood'), 'no inner shadow');
      await same((p) => Boolean(el0(p, 'shape').effects?.inner) || el0(p, 'shape'), 'the inner shadow', ['pptx']);
      await run('sl.shapeEffects', { values: { shadow: 'none', glow: null, soft: 0, reflection: null, bevel: null, turn: null } });
      expect(!sel().effects && !sel().shadow, () => JSON.stringify(sel().effects));
    }],
    [G, 'sl.shapeEffects', 'a blurred reflection is drawn under the shape, in pictures of the slide too, and kept', async () => {
      const e = await deck(); await shape(e, { x: 100, y: 60, w: 200, h: 100, fill: { type: 'solid', color: '#c00000' } });
      await run('sl.shapeEffects', { values: { reflection: { alpha: 0.9, size: 0.9, gap: 0 } } });
      await field('fx:mBlur', '8');
      const mirror = node(e).querySelector('img.sp-mirror');
      expect(mirror?.style.filter.includes('blur(') && !node(e).getAttribute('style').includes('box-reflect'), () => node(e).getAttribute('style'));
      await field('fx:mBlur', '14');
      expect(node(e).querySelector('img.sp-mirror').style.filter !== mirror.style.filter, 'the old blur stays');
      await field('fx:mBlur', '8');
      const { slidePng } = await h.mod('/src/slide/picture.js');
      const png = await slidePng(e.pres, e.slide, 1, e.pres.width);
      const under = await pixel(png, 200 / e.pres.width, 175 / e.pres.height); const far = await pixel(png, 200 / e.pres.width, 320 / e.pres.height);
      expect(under[0] - under[1] > 60 && Math.abs(far[0] - far[1]) < 12, () => JSON.stringify([[...under], [...far]]));
      await same((p) => near(el0(p, 'shape').effects?.reflection?.blur ?? 0, 8, 0.1) || el0(p, 'shape').effects, 'the blur', ['pptx', 'odp']);
    }],
    [G, 'sl.recolor', 'a picture in grey, two colours and black and white', async () => {
      const e = await picture(paint((g, w, hh) => { g.fillStyle = '#ff0000'; g.fillRect(0, 0, w / 2, hh); g.fillStyle = '#0000ff'; g.fillRect(w / 2, 0, w, hh); }));
      await run('sl.recolor', { values: { to: 'gray' } });
      expect(node(e).querySelector('img').style.filter.includes('url(') && node(e).querySelector('feColorMatrix'), 'not drawn');
      await same((p) => el0(p, 'image').effects?.recolor === 'gray' || el0(p, 'image').effects, 'grey');
      await field('fx:recolor', 'sepia');
      expect(sel().effects.recolor.startsWith('duo:'), 'no sepia');
      await same((p) => el0(p, 'image').effects?.recolor === sel().effects.recolor || el0(p, 'image').effects, 'sepia');
      await field('fx:recolor', 'none'); expect(!sel().effects, 'not back');
    }],
    [G, 'sl.transparentColor', 'one colour of a picture shows through', async () => {
      await picture(paint((g, w, hh) => { g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, hh); g.fillStyle = '#c00000'; g.fillRect(60, 30, 80, 60); }));
      await run('sl.transparentColor', { values: { color: '#ffffff' } });
      expect((await pixel(sel().src, 0.05, 0.05))[3] === 0 && (await pixel(sel().src, 0.5, 0.5))[3] === 255, 'the white stays');
    }],
    [G, 'sl.removeBackground', 'takes the background away, keeps the same colour inside the subject', async () => {
      await picture(paint((g, w, hh) => {
        const sky = g.createLinearGradient(0, 0, 0, hh); sky.addColorStop(0, '#9fd0ff'); sky.addColorStop(1, '#c4e4ff'); g.fillStyle = sky; g.fillRect(0, 0, w, hh);
        g.fillStyle = '#803000'; g.beginPath(); g.arc(100, 60, 40, 0, 7); g.fill(); g.fillStyle = '#b0d8ff'; g.beginPath(); g.arc(100, 60, 12, 0, 7); g.fill();
      }));
      const was = sel().src;
      await inDialog('sl.removeBackground', async (box) => { await until(() => box.querySelector('.cutout-view img').src.startsWith('data:'), 5000, 'the preview'); });
      await until(() => sel().src !== was, 5000, 'the new picture');
      const out = sel().src;
      expect((await pixel(out, 0.03, 0.05))[3] === 0 && (await pixel(out, 0.97, 0.95))[3] === 0, 'the sky stays');
      expect((await pixel(out, 0.5, 0.25))[3] === 255 && (await pixel(out, 0.5, 0.5))[3] === 255, 'the subject is cut');
      await same((p) => el0(p, 'image').src.length === out.length || [el0(p, 'image').src.length, out.length], 'the picture', ['pptx']);
    }],
    [G, 'sl.removeBackground', 'the brush: a mark takes a part of the subject away, another keeps a piece of the background', async () => {
      const e = await picture(paint((g, w, hh) => { g.fillStyle = '#a0d0ff'; g.fillRect(0, 0, w, hh); g.fillStyle = '#c02020'; g.beginPath(); g.arc(50, 60, 25, 0, 7); g.arc(150, 60, 25, 0, 7); g.fill(); }));
      const was = sel().src;
      await inDialog('sl.removeBackground', async (box) => {
        const img = box.querySelector('.cutout-view img'); await until(() => img.src.startsWith('data:') && img.clientWidth > 20, 5000, 'the preview'); await settle();
        const pad = box.querySelector('.cutout-view canvas'); const r = pad.getBoundingClientRect();
        const stroke = (points) => { const ev = (type, [x, y]) => new PointerEvent(type, { clientX: r.left + x * r.width, clientY: r.top + y * r.height, bubbles: true, cancelable: true, pointerId: 1, button: 0, buttons: type === 'pointerup' ? 0 : 1 }); pad.dispatchEvent(ev('pointerdown', points[0])); for (const p of points.slice(1)) window.dispatchEvent(ev('pointermove', p)); window.dispatchEvent(ev('pointerup', points.at(-1))); };
        box.querySelector('[data-brush="remove"]').click(); stroke([[0.68, 0.5], [0.82, 0.5]]);
        box.querySelector('[data-brush="keep"]').click(); stroke([[0.5, 0.1], [0.5, 0.1]]);
        await settle();
      });
      await until(() => sel().src !== was, 8000, 'the new picture');
      const out = sel().src; const a = async (x, y) => (await pixel(out, x, y))[3];
      const seen = [await a(0.25, 0.5), await a(0.75, 0.5), await a(0.5, 0.1), await a(0.5, 0.9)];
      expect(seen.join() === '255,0,255,0', () => seen.join());
    }],
    [G, 'sl.compressPictures', 'makes a fine picture as fine as it shows, without the cropped part', async () => {
      const e = await picture(paint((g, w, hh) => { for (let i = 0; i < 4000; i += 1) { g.fillStyle = `hsl(${(i * 37) % 360} 70% ${30 + (i % 40)}%)`; g.fillRect((i * 97) % w, (i * 61) % hh, 40, 30); } }, 2000, 1200), { crop: { l: 0.5 } });
      const was = sel().src.length;
      await inDialog('sl.compressPictures', (box) => { const q = box.querySelector('[data-c="ppi"]'); q.value = '96'; });
      await until(() => sel().src.length < was, 5000, 'a smaller picture');
      const i = await size(sel().src);
      expect(i.naturalWidth <= 270 && !sel().crop?.l, () => `${i.naturalWidth} × ${i.naturalHeight} ${JSON.stringify(sel().crop)}`);
      e.undo(); expect(e.slide.elements.find((x) => x.type === 'image').src.length === was, 'not undone');
    }],
    [G, 'sl.cellBorders', 'diagonal lines in a cell, and a pattern behind another', async () => {
      const e = await deck(); await table(e);
      await cells(0, 0, 0, 0);
      await run('sl.cellBorders', { values: { which: 'cross', pen: { color: '#ff0000', width: 2, dash: 'solid' } } });
      const b = sel().table.rows[0][0].borders;
      expect(b.down.color === '#ff0000' && b.up.width === 2 && !b.l, () => JSON.stringify(b));
      expect(node(e).querySelector('td[data-r="0"][data-c="0"]').style.background.includes('data:image/svg'), 'not drawn');
      await same((p) => { const q = p.slides[0].elements.find((x) => x.type === 'table').table.rows[0][0].borders; return (q?.down?.color === '#ff0000' && near(q.up?.width ?? 0, 2)) || q; }, 'the lines');
      await cells(1, 1, 1, 1);
      await field('fill:cell:kind', 'pattern'); await act('fillPat:cell:pct25');
      await same((p) => p.slides[0].elements.find((x) => x.type === 'table').table.rows[1][1].fill?.pattern === 'pct25' || p.slides[0].elements.find((x) => x.type === 'table').table.rows[1][1], 'the pattern in the cell');
    }],
  ];
}
