// The word processor's picture and object tools (src/picturetools.js): cropping, turning, size and place,
// light and colours, styles, one colour shown through, replacing, saving and compressing, lining up,
// order and groups — on the page, in files and in the PDF. Loaded by test/checks.js.
export default function checks(h) {
  const { app, mod, expect, settle, exec, dialogBox, press, setDoc, reimport, WEB } = h;
  const tools = () => app().objects;
  const v = () => app().view();
  const body = () => v().body;
  const $ = (s) => body().querySelector(s);
  const $$ = (s) => [...body().querySelectorAll(s)];
  const native = () => mod('/src/platform/native.js');
  const same = (a, b, what = '') => expect(JSON.stringify(a) === JSON.stringify(b), () => `${what} ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
  const near = (a, b, by = 1, what = '') => expect(Math.abs(a - b) <= by, () => `${what} ${a} ≠ ${b}`);
  /** A picture: the left half red, the right half blue, a white frame. */
  function drawn(w = 80, h2 = 40, type = 'image/png') {
    const c = document.createElement('canvas');
    [c.width, c.height] = [w, h2];
    const g = c.getContext('2d');
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h2);
    g.fillStyle = '#d02020'; g.fillRect(w * 0.1, h2 * 0.1, w * 0.4, h2 * 0.8);
    g.fillStyle = '#2030d0'; g.fillRect(w * 0.5, h2 * 0.1, w * 0.4, h2 * 0.8);
    return c.toDataURL(type);
  }
  const img = (id, attrs = '', style = 'width:120pt;height:60pt') => `<img id="${id}" src="${drawn()}" alt="${id}" ${attrs} style="${style}">`;
  const free = (id, x, y, w = 60, h2 = 30, wrap = 'front') => img(id, `data-wrap="${wrap}" data-x="${x}" data-y="${y}"`, `position:absolute;left:${x}pt;top:${y}pt;width:${w}pt;height:${h2}pt`);
  async function page(html, pick = 'img') {
    await exec('new');
    await setDoc(html);
    await Promise.all($$('img').map((i) => i.decode().catch(() => {})));
    const el = $$('img').find((i) => i.id === pick || i.alt === pick) ?? $('img');
    v().selectObject(el);
    await settle();
    return el;
  }
  const by = (alt) => $$('img').find((i) => i.alt === alt);
  const x = (el = $('img')) => tools().objectX(el);
  const rect = (el) => { const r = el.getBoundingClientRect(); const z = v().zoom; return { left: r.left / z, top: r.top / z, right: r.right / z, bottom: r.bottom / z, width: r.width / z, height: r.height / z, cx: (r.left + r.right) / 2 / z, cy: (r.top + r.bottom) / 2 / z }; };
  async function model() { return app().modelOf(app().activeDoc()); }
  async function exported(format) { const n = await native(); return n.fromBase64(await n.core('export', { doc: await model(), format })); }
  async function roundTrip(format) { return JSON.parse(await reimport(`x.${format}`, await exported(format))); }
  const imagesOf = (m) => { const out = []; JSON.stringify(m.blocks, (k, val) => { if (val && typeof val === 'object' && typeof val.src === 'string' && 'wrap' in val) out.push(val); return val; }); return out; };
  /** The editor's own look and the one the core writes back are the same. */
  async function parity() {
    const n = await native();
    const again = document.createElement('div');
    again.innerHTML = (await n.core('toEditor', { doc: await model() })).body;
    const norm = (el) => { const d = document.createElement('div'); d.setAttribute('style', el.getAttribute('style') ?? ''); return [...d.style].sort().map((k) => `${k}:${d.style.getPropertyValue(k).replace(/[\d.]+/g, (m) => String(Math.round(m * 10) / 10))}`).join(';'); };
    const [a, b] = [$$('img'), [...again.querySelectorAll('img')]];
    same(a.length, b.length, 'pictures');
    a.forEach((el, i) => expect(norm(el) === norm(b[i]), () => `written back otherwise:\n${norm(el)}\n${norm(b[i])}`));
  }
  async function pdfOps() {
    const n = await native();
    const { documentPdf } = await mod('/src/editor/pdfpages.js');
    const ops = [];
    await documentPdf(await model(), { core: async (m, args) => { ops.push(...(args?.pages ?? []).flatMap((p) => p.ops ?? p)); return n.core(m, args); }, settings: app().state.settings, name: 'x' });
    return ops;
  }
  const drag = async (el, dx, dy, at = null) => {
    const r = el.getBoundingClientRect();
    const [cx, cy] = at ?? [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
    const fire = (type, px, py, target = window) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, pointerId: 1, clientX: px, clientY: py }));
    fire('pointerdown', cx, cy, el);
    fire('pointermove', cx + dx / 2, cy + dy / 2);
    fire('pointermove', cx + dx, cy + dy);
    fire('pointerup', cx + dx, cy + dy);
    await settle();
  };

  return [
    ['picture', 'pictureCrop', 'handles on the page cut a side off, the rest stays where it was; Enter takes it, undo brings it back', async () => {
      await page(`<p>x ${img('a')} y</p>`);
      const before = rect($('img'));
      await exec('pictureCrop');
      const frame = v().stack.querySelector('.crop-frame');
      expect(frame && frame.querySelectorAll('.crop-handle').length === 8, 'eight handles');
      await drag(frame.querySelector('[data-crop="w"]'), 40 * v().zoom, 0);
      dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await settle();
      expect(!v().stack.querySelector('.crop-frame'), 'the frame is gone');
      same(x().crop.map(Math.round), [0, 0, 0, 25], 'crop');
      near(rect($('img')).width, before.width - 40, 1, 'width');
      near(rect($('img')).height, before.height, 1, 'height');
      await parity();
      for (const format of ['docx', 'odt', 'odocx']) same(imagesOf(await roundTrip(format))[0].fx.crop.map(Math.round), [0, 0, 0, 25], format);
      await exec('undo');
      await settle();
      near(rect($('img')).width, before.width, 1, 'undone');
    }, WEB],
    ['picture', 'pictureCrop', 'by numbers; a mirrored and turned picture is cut too; Esc leaves it as it was', async () => {
      await page(`<p>x ${img('a')} y</p>`);
      await tools().pictureCrop({ top: 10, right: 20, bottom: 10, left: 0 });
      same(x().crop, [10, 20, 10, 0]);
      near(rect($('img')).width, 160 * 0.8, 1);
      await exec('flipAcross');
      await exec('pictureCrop');
      const frame = v().stack.querySelector('.crop-frame');
      await drag(frame.querySelector('[data-crop="e"]'), -20, 0);
      dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      await settle();
      same(x().crop, [10, 20, 10, 0], 'after Esc');
      expect(getComputedStyle($('img')).visibility === 'visible', 'the picture shows again');
    }],
    ['picture', 'pictureStyles', 'the gallery puts an outline, corners, a shadow or a reflection on', async () => {
      await page(`<p>x ${img('a')} y</p>`);
      const done = exec('pictureStyles');
      const box = await dialogBox('picturestyles');
      same(box.querySelectorAll('[data-style-id]').length, 16, 'styles');
      box.querySelector('[data-style-id="print"]').click();
      await press(box, 'ok');
      await done;
      await settle();
      same([x().border, x().shadowDist, tools().pictureStyleOf($('img'))], ['7pt solid #ffffff', 2, 'print']);
      await tools().pictureStyles('mirrorSoft');
      same([x().border ?? '', x().radius, x().reflection], ['', 8, 35]);
      await parity();
      await tools().pictureStyles('plain');
      expect(!$('img').dataset.ix, 'nothing is left of it');
    }, WEB],
    ['picture', 'objectFormat', 'light, colours, outline, shadow, glow and reflection from the dialog: on the page, in files and in the PDF', async () => {
      await page(`<p>x ${img('a')} y</p>`);
      const done = exec('objectFormat');
      const box = await dialogBox('form');
      const set = (id, value) => { const f = box.querySelector(`[data-field="${id}"]`); f.value = value; f.dispatchEvent(new Event('change', { bubbles: true })); };
      for (const [id, value] of [['brightness', 20], ['contrast', -10], ['saturation', -40], ['transparency', 30], ['lineWidth', 3], ['line', 'dashed'], ['lineColor', '#c00000'], ['form', 'round'], ['radius', 10], ['shadowDist', 4], ['glowSize', 5], ['reflection', 40]]) set(id, value);
      await press(box, 'ok');
      await done;
      await settle();
      const cs = getComputedStyle($('img'));
      expect(/brightness/.test(cs.filter) && cs.borderTopStyle === 'dashed' && parseFloat(cs.borderTopLeftRadius) > 8 && cs.opacity === '0.7', () => `${cs.filter} ${cs.borderTopStyle} ${cs.borderTopLeftRadius} ${cs.opacity}`);
      await parity();
      for (const format of ['docx', 'odt', 'odocx']) {
        const f = imagesOf(await roundTrip(format))[0].fx;
        same([f.brightness, f.contrast, f.saturation, f.transparency].map(Math.round), [20, -10, -40, 30], format);
        expect(/dashed #c00000/.test(f.border) && f.glow && f.shadow && Math.round(f.reflection) === 40, () => `${format}: ${JSON.stringify(f)}`);
      }
      const ops = await pdfOps();
      const picture = ops.filter((o) => o.op === 'image');
      same(picture.length, 1, `one picture in the PDF ${JSON.stringify(picture.map((o) => [o.x, o.y, o.w, o.h]))}`);
      expect(picture[0].h > 60 * 1.2, () => `the reflection and shadow are in it: ${picture[0].h}`);
    }, WEB],
    ['picture', 'objectFormat', 'greyscale, sepia and black and white', async () => {
      await page(`<p>x ${img('a')} y</p>`);
      const seen = new Set();
      for (const tone of ['gray', 'sepia', 'black']) {
        await tools().objectFormat({ tone });
        seen.add(getComputedStyle($('img')).filter);
        same(imagesOf(await roundTrip('docx'))[0].fx.tone, tone, 'docx');
      }
      same(seen.size, 3);
      await tools().objectFormat({ tone: '' });
      same(getComputedStyle($('img')).filter, 'none');
    }],
    ['picture', 'objectSize', 'one behind the text stays under it whatever its number in the order; a watermark is light where the picture is dark', async () => {
      const { setObjectX } = await mod('/src/editor/picturelook.js');
      await page(`<p>${free('a', 0, 0, 60, 30, 'behind')}${free('b', 80, 0)}text</p>`);
      setObjectX(by('a'), { order: 7, brightness: 70, contrast: -50, tone: 'gray' });
      setObjectX(by('b'), { order: 3 });
      expect(Number(getComputedStyle(by('a')).zIndex) < 0 && Number(getComputedStyle(by('b')).zIndex) === 3, () => `${by('a').style.zIndex} / ${by('b').style.zIndex}`);
      const look = [by('a').style.zIndex, by('a').style.filter];
      // The tone: black to a light grey, white to white.
      const c = document.createElement('canvas');
      [c.width, c.height] = [2, 1];
      const g = c.getContext('2d', { willReadFrequently: true });
      g.filter = look[1];
      g.fillStyle = '#000000'; g.fillRect(0, 0, 1, 1);
      g.fillStyle = '#ffffff'; g.fillRect(1, 0, 1, 1);
      const [dark, , , , light] = g.getImageData(0, 0, 2, 1).data;
      expect(dark > 185 && dark < 210 && light === 255, () => `black ${dark}, white ${light}`);
      { const bytes = await exported('hwpx'); await app().openFile({ file: new File([bytes], 'x.hwpx'), path: 'x.hwpx' }); await settle(); }
      const back = $$('img').find((i) => i.dataset.wrap === 'behind');
      same([back.style.zIndex, back.style.filter], look, 'as the core writes it');
    }, WEB],
    ['picture', 'objectSize', 'pictures above and below the text of one paragraph stand beside each other where there is room', async () => {
      const { setObjectX } = await mod('/src/editor/picturelook.js');
      const one = (id) => img(id, 'data-wrap="topBottom" data-align="left" data-dist="6"', 'width:120pt;height:60pt;display:block;margin:6pt auto 6pt 0');
      await page(`<p>before</p><p>${one('a')}${one('b')}text</p>`);
      setObjectX(by('a'), { obj: { at: [0, 0], overlap: true } });
      setObjectX(by('b'), { obj: { at: [200, 0], overlap: true } });
      v().queueLayout(); await settle(); v().layout(); await settle();
      const [a, b] = [rect(by('a')), rect(by('b'))];
      near(a.top, b.top, 2, 'their tops');
      near(b.left - a.left, 200 / 0.75, 3, 'their distance');
    }],
    ['picture', 'objectSize', 'mm and per cent, with the proportions kept; behind the text, measured from the page', async () => {
      await page(`<p>x ${img('a')} y</p><p>${'word '.repeat(200)}</p>`);
      const done = exec('objectSize');
      const box = await dialogBox('form');
      expect(box.querySelector('[data-field="lock"]').checked, 'the proportions are kept');
      box.querySelector('[data-field="width"]').value = '60';
      await press(box, 'ok');
      await done;
      await settle();
      near(rect($('img')).width, 60 / 25.4 * 96, 1, 'width');
      near(rect($('img')).height, 30 / 25.4 * 96, 1, 'height');
      await tools().objectSize({ scale: 50 });
      near(rect($('img')).width, 40, 1, 'half its own size');
      await tools().objectSize({ lock: false, width: 50, height: 10 });
      near(rect($('img')).height, 10 / 25.4 * 96, 1);
      expect(x().unlocked === true, 'unlocked');
      await tools().objectSize({ wrap: 'behind', relH: 'page', alignH: '', x: 10, relV: 'page', alignV: '', y: 15 });
      await settle();
      const sheet = v().stack.getBoundingClientRect();
      const r = $('img').getBoundingClientRect();
      const left = v().boxes[0].p.x ?? 0;
      near((r.left - sheet.left) / v().zoom - left, 10 / 25.4 * 96, 1.5, 'from the left of the page');
      near((r.top - sheet.top) / v().zoom - v().boxes[0].top, 15 / 25.4 * 96, 1.5, 'from the top of the page');
      await tools().objectSize({ relH: 'margin', alignH: 'center', relV: 'margin', alignV: 'middle' });
      for (const format of ['docx', 'odt', 'odocx']) {
        const f = imagesOf(await roundTrip(format))[0];
        same([f.wrap, f.fx.relH, f.fx.alignH, f.fx.relV, f.fx.alignV], ['behind', 'margin', 'center', 'margin', 'middle'], format);
      }
    }, WEB],
    ['picture', 'rotateRight', 'a quarter turn; the handle turns it freely and the frame follows', async () => {
      await page(`<p>x ${img('a')} y</p>`);
      await exec('rotateRight');
      same(x().rotate, 90);
      const r = rect($('img'));
      near(r.width, 80, 1.5, 'lies on its side');
      near(r.height, 160, 1.5);
      const handle = v().frame.querySelector('.object-turn');
      const f = $('img').getBoundingClientRect();
      const [cx, cy] = [(f.left + f.right) / 2, (f.top + f.bottom) / 2];
      // From straight above the middle a quarter round it.
      await drag(handle, 100, 100, [cx, cy - 100]);
      near(Math.abs(x().rotate), 180, 0.5, 'turned by hand');
      await parity();
      for (const format of ['docx', 'odt', 'odocx']) near(Math.abs(imagesOf(await roundTrip(format))[0].fx.rotate), 180, 0.5, format);
    }, WEB],
    ['picture', 'rotateLeft', 'a quarter turn back', async () => { await page(`<p>x ${img('a')} y</p>`); await exec('rotateLeft'); same(x().rotate, 270); await exec('rotateRight'); expect(!x().rotate, 'straight again'); }],
    ['picture', 'flipAcross', 'mirrored left to right', async () => { await page(`<p>x ${img('a')} y</p>`); await exec('flipAcross'); expect(x().flipH, 'mirrored'); await parity(); same(imagesOf(await roundTrip('docx'))[0].fx.flipH, true); await exec('flipAcross'); expect(!x().flipH, 'and back'); }],
    ['picture', 'flipDown', 'mirrored top to bottom', async () => { await page(`<p>x ${img('a')} y</p>`); await exec('flipDown'); expect(x().flipV, 'mirrored'); same(imagesOf(await roundTrip('odt'))[0].fx.flipV, true); }],
    ['picture', 'pictureKey', 'the colour of the corner becomes see-through; the reset brings it back', async () => {
      await page(`<p>x ${img('a')} y</p>`);
      const src = $('img').src;
      const done = exec('pictureKey');
      const box = await dialogBox('form');
      same(box.querySelector('[data-field="color"]').value, '#ffffff', 'the corner\'s colour');
      await press(box, 'ok');
      await done;
      await settle();
      const c = document.createElement('canvas');
      [c.width, c.height] = [80, 40];
      const g = c.getContext('2d');
      g.drawImage($('img'), 0, 0);
      same([g.getImageData(1, 1, 1, 1).data[3], g.getImageData(20, 20, 1, 1).data[3]], [0, 255], 'alpha of the corner and the middle');
      same(x().original, src, 'the picture itself is kept');
      same(imagesOf(await roundTrip('docx'))[0].fx.key, '#ffffff', 'docx');
      await tools().pictureReset();
      same($('img').src, src);
    }, { inPage: true }],
    ['picture', 'pictureReplace', 'another picture: as wide, with the same look', async () => {
      await page(`<p>x ${img('a')} y</p>`);
      await tools().objectFormat({ lineWidth: 2 });
      await tools().pictureReplace({ url: drawn(40, 40), alt: 'new' });
      same([$('img').alt, Math.round(parseFloat($('img').style.width)), Math.round(parseFloat($('img').style.height)), x().border], ['new', 120, 120, '2pt solid #000000']);
    }],
    ['picture', 'pictureReset', 'without effects, its proportions as they were', async () => {
      await page(`<p>x ${img('a', '', 'width:120pt;height:90pt')} y</p>`);
      await tools().objectFormat({ brightness: 30, lineWidth: 2 });
      await tools().pictureCrop({ left: 25 });
      await exec('pictureReset');
      expect(!$('img').dataset.ix, () => $('img').dataset.ix);
      same([parseFloat($('img').style.width), parseFloat($('img').style.height)].map(Math.round), [120, 60]);
    }],
    ['picture', 'pictureSave', 'as it is shown, or the picture it was made from', async () => {
      await page(`<p>x ${img('a')} y</p>`);
      const shown = await tools().pictureSave({ as: 'shown', only: true });
      const own = await tools().pictureSave({ as: 'original', only: true });
      same([shown.name, own.name, shown.bytes[1], own.bytes[1]], ['a.png', 'a.png', 0x50, 0x50]);
      expect(atob($('img').src.split(',')[1]).length === own.bytes.length, 'the very file');
    }],
    ['picture', 'pictureCompress', 'a large picture at a small size takes less room; what is cropped away goes', async () => {
      const c = document.createElement('canvas');
      c.width = c.height = 900;
      const g = c.getContext('2d');
      for (let i = 0; i < 900; i += 3) for (let j = 0; j < 900; j += 30) { g.fillStyle = `rgb(${(i * 7) % 256} ${(j * 5 + i) % 256} ${(i * j) % 256})`; g.fillRect(i, j, 3, 30); }
      await page(`<p><img alt="big" src="${c.toDataURL()}" style="width:100pt;height:100pt"></p>`, 'big');
      await tools().pictureCrop({ left: 50 });
      const before = $('img').src.length;
      const saved = await tools().pictureCompress({ scope: 'one', ppi: 150, cut: true });
      await settle();
      expect(saved > 0 && $('img').src.length < before / 3, () => `${before} → ${$('img').src.length}`);
      expect(!x().crop, 'the part that was cut is gone');
      near($('img').naturalWidth, 104, 2, 'pixels across');
    }],
    ['picture', 'objectAlt', 'the words for those who cannot see it', async () => {
      await page(`<p>x ${img('a')} y</p>`);
      const done = exec('objectAlt');
      const box = await dialogBox('form');
      box.querySelector('[data-field="alt"]').value = 'Two colours side by side';
      await press(box, 'ok');
      await done;
      same($('img').alt, 'Two colours side by side');
      same(imagesOf(await roundTrip('docx'))[0].alt, 'Two colours side by side');
    }, { inPage: true }],
    ...[['objectFront', 'a', ['b', 'c', 'a']], ['objectBack', 'c', ['c', 'a', 'b']], ['objectForward', 'a', ['b', 'a', 'c']], ['objectBackward', 'c', ['a', 'c', 'b']]].map(([id, pick, want]) => ['picture', id, 'its place among the objects over the text, kept in files', async () => {
      await page(`<p>${free('a', 10, 10)}${free('b', 30, 20)}${free('c', 50, 30)}text</p>`, pick);
      await exec(id);
      const order = () => $$('img').map((el, i) => ({ alt: el.alt, z: Number(getComputedStyle(el).zIndex) || 0, i })).sort((p, q) => p.z - q.z || p.i - q.i).map((o) => o.alt);
      same(order(), want);
      const docx = imagesOf(await roundTrip('docx')).map((i, k) => ({ alt: i.alt, o: i.fx.order ?? 0, k })).sort((p, q) => p.o - q.o || p.k - q.k).map((o) => o.alt);
      same(docx, want, 'docx');
    }]),
    ['picture', 'objectGroup', 'what is grouped is chosen and moved as one, also after the file is read again', async () => {
      await page(`<p>${free('a', 10, 10)}${free('b', 90, 60)}text</p>`, 'a');
      tools().chooseObjects([by('a'), by('b')]);
      await exec('objectGroup');
      expect(x(by('a')).group && x(by('a')).group === x(by('b')).group, 'one group');
      v().selectObject(null);
      v().selectObject(by('a'));
      same(tools().chosenObjects().length, 2, 'both are chosen');
      const before = [rect(by('a')), rect(by('b'))];
      const r = by('a').getBoundingClientRect();
      await drag(by('a'), 30, 20, [r.left + 5, r.top + 5]);
      const after = [rect(by('a')), rect(by('b'))];
      near(after[0].left - before[0].left, after[1].left - before[1].left, 0.6, 'moved together');
      for (const format of ['docx', 'odt']) { const g = imagesOf(await roundTrip(format)).map((i) => i.fx.group); expect(g[0] && g[0] === g[1], () => `${format}: ${g}`); }
    }, WEB],
    ['picture', 'objectUngroup', 'each is on its own again', async () => {
      await page(`<p>${free('a', 10, 10)}${free('b', 90, 60)}text</p>`, 'a');
      tools().chooseObjects([by('a'), by('b')]);
      await exec('objectGroup');
      await exec('objectUngroup');
      expect(!x(by('a')).group && !x(by('b')).group, 'no group');
    }],
    ...[['objectAlignLeft', 'left'], ['objectAlignCenter', 'cx'], ['objectAlignRight', 'right'], ['objectAlignTop', 'top'], ['objectAlignMiddle', 'cy'], ['objectAlignBottom', 'bottom']].map(([id, edge]) => ['picture', id, 'two pictures of different sizes are lined up', async () => {
      await page(`<p>${free('a', 20, 10, 60, 30)}${free('b', 130, 70, 100, 50)}text</p>`, 'a');
      tools().chooseObjects([by('a'), by('b')]);
      await exec(id);
      await settle();
      near(rect(by('a'))[edge], rect(by('b'))[edge], 0.6, edge);
    }]),
    ...[['objectSpaceAcross', 'left', 'right'], ['objectSpaceDown', 'top', 'bottom']].map(([id, a, b]) => ['picture', id, 'the same room between three pictures', async () => {
      await page(`<p>${free('a', 10, 10)}${free('b', 90, 60)}${free('c', 260, 190)}text</p>`, 'a');
      tools().chooseObjects(['a', 'b', 'c'].map(by));
      await exec(id);
      await settle();
      const [p, q, r] = ['a', 'b', 'c'].map((n) => rect(by(n)));
      near(q[a] - p[b], r[a] - q[b], 0.6, 'the gaps');
    }]),
    ['picture', 'objectSize', 'the bar under a chosen picture has the tools; Ctrl and a press choose another one too', async () => {
      await page(`<p>${free('a', 10, 10)}${free('b', 130, 80)}text</p>`, 'a');
      const bar = v().stack.querySelector('.object-bar:not(.table-bar)');
      expect(bar && !bar.hidden && bar.querySelectorAll('button').length === 8, 'eight buttons');
      by('b').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, ctrlKey: true }));
      same(tools().chosenObjects().length, 2);
      expect(v().stack.querySelector('.chosen-frame'), 'the other one has a frame');
      v().selectObject(null);
      expect(bar.hidden && !v().stack.querySelector('.chosen-frame'), 'nothing is chosen any more');
    }],
  ];
}
