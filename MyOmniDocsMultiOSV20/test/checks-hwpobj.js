// Drawn shapes, groups, captions, equations and pictures with all they have in HWP documents
// (src/objecttools.js, src/editor/drawnedit.js, drawnlook.js): on the page, in files of every format
// and in the PDF. Loaded by test/checks.js. Each check: [group, command id, what it shows, fn, opts?].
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
  const FORMATS = ['hwp', 'hwpx', 'docx', 'odt', 'odocx', 'rtf', 'doc'];
  const rect = (el) => { const r = el.getBoundingClientRect(); const z = v().zoom; return { left: r.left / z, top: r.top / z, right: r.right / z, bottom: r.bottom / z, width: r.width / z, height: r.height / z }; };
  function dot(type = 'image/png', w = 40, h2 = 20) {
    const c = document.createElement('canvas');
    [c.width, c.height] = [w, h2];
    const g = c.getContext('2d');
    g.fillStyle = '#d02020'; g.fillRect(0, 0, w / 2, h2);
    g.fillStyle = '#2030d0'; g.fillRect(w / 2, 0, w / 2, h2);
    return c.toDataURL(type);
  }
  const shape = (kind, w, h2, attrs = '', text = '') => `<span class="shape" data-shape="${kind}" data-w="${w}" data-h="${h2}" data-fill="#ffeecc" data-stroke="#113355" data-sw="1.5" ${attrs} style="display:inline-block;width:${w}pt;height:${h2}pt;background:#ffeecc;border:1.5pt solid #113355">${text}</span>`;
  const picture = (id, attrs = '', style = 'width:120pt;height:60pt') => `<img id="${id}" src="${dot()}" alt="${id}" ${attrs} style="${style}">`;
  async function page(html, pick) {
    await exec('new');
    await setDoc(html);
    await Promise.all($$('img').map((i) => i.decode().catch(() => {})));
    const el = $(pick);
    v().selectObject(el);
    await settle();
    return el;
  }
  const model = () => app().modelOf(app().activeDoc());
  async function bytesAs(format) { const n = await native(); return n.fromBase64(await n.core('export', { doc: await model(), format })); }
  async function again(format) { return JSON.parse(await reimport(`x.${format}`, await bytesAs(format))); }
  /** The document as a file of the format, opened in the editor. */
  async function reopened(format) {
    const bytes = await bytesAs(format);
    await app().openFile({ file: new File([bytes], `x.${format}`), path: `x.${format}` });
    await settle();
    await Promise.all($$('img').map((i) => i.decode().catch(() => {})));
  }
  const objectsOf = (m) => { const out = []; const walk = (x) => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === 'object') { if (['image', 'shape', 'equation'].includes(x.type)) out.push(x); else Object.values(x).forEach(walk); } }; walk(m.blocks); return out; };
  /** What is drawn on the page is what the core draws. */
  async function parity() {
    const n = await native();
    const other = document.createElement('div');
    other.innerHTML = (await n.core('toEditor', { doc: await model() })).body;
    const draws = (root) => [...root.querySelectorAll('.shape > svg.draw')].map((s) => s.outerHTML.replace(/-?\d+\.\d+/g, (x) => String(Math.round(x * 10) / 10)));
    const [a, b] = [draws(body()), draws(other)];
    same(a.length, b.length, 'drawings');
    a.forEach((one, i) => expect(one === b[i], () => `drawn otherwise:\n${one.slice(0, 700)}\n${b[i].slice(0, 700)}`));
  }
  async function pdfOps() {
    const n = await native();
    const { documentPdf } = await mod('/src/editor/pdfpages.js');
    const ops = [];
    await documentPdf(await model(), { core: async (m, args) => { ops.push(...(args?.pages ?? []).flatMap((p) => p.ops ?? p)); return n.core(m, args); }, settings: app().state.settings, name: 'x' });
    return ops;
  }
  const set = (box, id, value) => { const f = box.querySelector(`[data-field="${id}"]`); expect(f, () => `no field ${id}`); if (f.type === 'checkbox') f.checked = value; else f.value = value; f.dispatchEvent(new Event('change', { bubbles: true })); };

  const attrOf = (x) => JSON.stringify(x).replace(/"/g, '&quot;');
  /** A short film, red, 64 × 48. */
  async function filmOf() {
    const c = document.createElement('canvas');
    [c.width, c.height] = [64, 48];
    const g = c.getContext('2d');
    const rec = new MediaRecorder(c.captureStream(20), { mimeType: 'video/webm;codecs=vp8' });
    const parts = [];
    rec.ondataavailable = (e) => parts.push(e.data);
    const end = new Promise((ok) => { rec.onstop = ok; });
    rec.start();
    for (let i = 0; i < 30; i += 1) { g.fillStyle = `rgb(${200 + i},20,20)`; g.fillRect(0, 0, 64, 48); await h.sleep(60); }
    rec.stop();
    await end;
    return new Uint8Array(await new Blob(parts).arrayBuffer());
  }
  /** A TIFF of 4 × 4 red dots, not packed. */
  function tiff() {
    const tags = [[256, 3, 1, 4], [257, 3, 1, 4], [258, 3, 3, 0], [259, 3, 1, 1], [262, 3, 1, 2], [273, 4, 1, 0], [277, 3, 1, 3], [278, 3, 1, 4], [279, 4, 1, 48]];
    const bits = 8 + 2 + tags.length * 12 + 4;
    tags[2][3] = bits; tags[5][3] = bits + 6;
    const d = new DataView(new ArrayBuffer(bits + 6 + 48));
    d.setUint16(0, 0x4949); d.setUint16(2, 42, true); d.setUint32(4, 8, true); d.setUint16(8, tags.length, true);
    tags.forEach(([tag, type, count, value], i) => { const at = 10 + i * 12; d.setUint16(at, tag, true); d.setUint16(at + 2, type, true); d.setUint32(at + 4, count, true); d.setUint32(at + 8, value, true); });
    for (let i = 0; i < 3; i += 1) d.setUint16(bits + i * 2, 8, true);
    for (let i = 0; i < 16; i += 1) d.setUint8(bits + 6 + i * 3, 230);
    return new Uint8Array(d.buffer);
  }
  /** A Windows metafile: a red rectangle over all of it. */
  function wmf() {
    const rec = (fn, ...words) => [(words.length + 3) & 0xffff, 0, fn, ...words];
    const records = [rec(0x020b, 0, 0), rec(0x020c, 1000, 1000), rec(0x02fc, 0, 230, 0, 0), rec(0x012d, 0), rec(0x041b, 1000, 1000, 0, 0), rec(0)];
    const size = 9 + records.flat().length;
    const placeable = [0xcdd7, 0x9ac6, 0, 0, 0, 1000, 1000, 1000, 0, 0];
    placeable.push(placeable.reduce((a, b) => a ^ b, 0));
    const header = [1, 9, 0x0300, size & 0xffff, size >> 16, 1, Math.max(...records.map((r) => r.length)), 0, 0];
    return new Uint8Array(Uint16Array.from([...placeable, ...header, ...records.flat()]).buffer);
  }
  async function dragOf(el, dx, dy) {
    const r = el.getBoundingClientRect();
    const [x, y] = [(r.left + r.right) / 2, (r.top + r.bottom) / 2];
    const fire = (type, px, py, target = window) => target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, pointerId: 1, clientX: px, clientY: py }));
    fire('pointerdown', x, y, el);
    fire('pointermove', x + dx / 2, y + dy / 2);
    fire('pointermove', x + dx, y + dy);
    fire('pointerup', x + dx, y + dy);
    await settle();
  }

  return [
    ['hwp objects', 'objectProps', 'a shape: its window sets size, line, arrow heads, gradient and shadow; the core draws the same; every format keeps them', async () => {
      await page(`<p>a ${shape('rect', 90, 50)} b</p>`, '.shape');
      const done = exec('objectProps');
      const box = await dialogBox('form');
      for (const [id, value] of [['width', 50], ['height', 30], ['lineKind', 'dashDot'], ['lineWidth', 2], ['lineColor', '#c00000'], ['round', 25], ['fillKind', 'radial'], ['color1', '#ff0000'], ['color2', '#0000ff'], ['cx', 30], ['cy', 60], ['steps', 40], ['shadowKind', '4'], ['shadowX', 2], ['shadowY', 1], ['valign', 'middle'], ['innerLeft', 3]]) set(box, id, value);
      await press(box, 'ok');
      await done;
      await settle();
      near(rect($('.shape')).width, (50 * 96) / 25.4, 1.5, 'width');
      expect($('.shape > svg.draw radialGradient') && $('.shape > svg.draw [stroke-dasharray]'), 'the gradient and the dashes are drawn');
      await parity();
      for (const format of FORMATS) {
        const [s] = objectsOf(await again(format));
        const o = s.fx.obj;
        near(s.width, (50 * 72) / 25.4, 0.3, format);
        same([o.line.kind, s.stroke, o.geo.round, o.fill.kind, o.fill.colors, o.fill.cx, o.fill.cy, o.fill.steps, o.cast.kind, o.valign], ['dashDot', '#c00000', 25, 'radial', ['#ff0000', '#0000ff'], 30, 60, 40, 4, 'middle'], format);
      }
      await exec('undo');
      await settle();
      near(rect($('.shape')).width, (90 * 96) / 72, 4, 'undone');
    }, WEB],
    ['hwp objects', 'objectProps', 'a line gets arrow heads, a picture its margins, light, frame and place by the page', async () => {
      await page(`<p>a ${shape('line', 90, 20)} b ${picture('p')}</p>`, '.shape');
      await tools().objectProps({ head: 'arrow', tail: 'diamond', headSize: '8', tailSize: '4', lineKind: 'dash' });
      v().selectObject($('img'));
      await tools().objectProps({ brightness: 20, contrast: -10, tone: 'gray', transparency: 25, lineWidth: 2, lineColor: '#00aa00', innerTop: 1, innerLeft: 2, outerTop: 3, outerLeft: 4, wrap: 'square', relH: 'page', alignH: 'right', relV: 'margin', y: 30, href: 'https://example.org/', alt: 'two halves' });
      await settle();
      await parity();
      const paper = $('img').closest('.page, .flow') ?? body();
      expect(paper, 'a page');
      for (const format of FORMATS) {
        const list = objectsOf(await again(format));
        const line = list.find((x) => x.type === 'shape');
        const img = list.find((x) => x.type === 'image');
        same([line.fx.obj.line.head, line.fx.obj.line.tail, line.fx.obj.line.headSize, line.fx.obj.line.tailSize], ['arrow', 'diamond', 8, 4], format);
        same([img.fx.brightness, img.fx.contrast, img.fx.tone, Math.round(img.fx.transparency), img.alt, img.fx.relH, img.fx.alignH, img.fx.relV, img.fx.obj.href], [20, -10, 'gray', 25, 'two halves', 'page', 'right', 'margin', 'https://example.org/'], format);
        near(img.fx.relY, (30 * 72) / 25.4, 0.3, `${format} down`);
        near(img.fx.obj.margins[3], (4 * 72) / 25.4, 0.2, `${format} margin`);
      }
    }, WEB],
    ['hwp objects', 'objectProps', 'a caption on each of the four sides: its words stay beside the picture, in files too', async () => {
      await page(`<p>before</p><p>${picture('p')}</p><p>after</p>`, 'img');
      for (const side of ['bottom', 'top', 'left', 'right', 'none']) {
        v().selectObject($('img'));
        await tools().objectProps({ capSide: side, capGap: 3, capWidth: 25 });
        await settle();
        const cap = $$('p.caption, .caption, .cap').find((x) => x.offsetParent !== null);
        if (side === 'none') { expect(!cap, 'no caption is left'); continue; }
        expect(cap, () => `no caption on the ${side}`);
        const [p, c] = [rect($('img')), rect(cap)];
        const ok = { bottom: c.top >= p.bottom - 2, top: c.bottom <= p.top + 2, left: c.right <= p.left + 2, right: c.left >= p.right - 2 }[side];
        expect(ok, () => `${side}: the picture ${JSON.stringify(p)}, the caption ${JSON.stringify(c)}`);
        for (const format of ['hwp', 'hwpx']) {
          const m = await again(format);
          const fx = JSON.stringify(m.blocks);
          const want = side === 'bottom' ? /"cap":\{/ : new RegExp(`"cap":\\{[^}]*"side":"${side}"`);
          expect(want.test(fx), () => `${format} ${side}: ${fx.slice(0, 900).replace(/data:[^"]+/g, '…')}`);
        }
      }
    }, WEB],
    ['hwp objects', 'objectProps', 'an equation: its script makes the formula; size and colour are kept', async () => {
      await page('<p>so <span class="math" data-tex="x">x</span> it is</p>', '.math');
      await tools().objectProps({ script: 'a over b', eqSize: 16, eqColor: '#0000ff' });
      await settle();
      expect(/\\frac/.test($('.math').dataset.tex) && $('.math mfrac'), () => `the formula: ${$('.math').dataset.tex}`);
      for (const format of FORMATS) {
        const [e] = objectsOf(await again(format));
        const eq = e.place.fx.obj.eq;
        same([eq.script.trim(), eq.size, eq.color], ['a over b', 16, '#0000ff'], format);
      }
    }, WEB],
    ['hwp objects', 'shapeText', 'the caret goes into a shape; what is typed there is its text, with looks of its own', async () => {
      await page(`<p>a ${shape('rect', 120, 50, '', 'old')} b</p>`, '.shape');
      await exec('shapeText');
      await settle();
      const box = document.activeElement.closest?.('.bt') ?? document.activeElement;
      expect(box?.closest?.('.shape'), () => `the caret is in ${document.activeElement.className}`);
      await exec('selectAll');
      document.execCommand('insertText', false, 'new words 새 글');
      await settle();
      getSelection().selectAllChildren(box.querySelector('p') ?? box);
      await exec('bold');
      await settle();
      expect(!body().innerHTML.includes('>old<') && $('.shape').textContent.includes('새 글'), () => $('.shape').textContent);
      for (const format of FORMATS) {
        const [s] = objectsOf(await again(format));
        const run = s.blocks?.[0]?.inlines?.find((x) => x.type === 'text');
        expect(run?.text.includes('새 글') && run.bold, () => `${format}: ${JSON.stringify(s.blocks).slice(0, 400)}`);
      }
      const escape = () => (document.activeElement ?? body()).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
      box.focus();
      escape();
      expect($('.object-selected') && !getSelection().anchorNode?.parentElement.closest('.shape'), 'Escape leaves the text: the shape itself is taken');
      escape();
      expect(!$('.object-selected'), 'Escape again: back to the text around it');
      await parity();
    }, WEB],
    ['hwp objects', 'objectProps', 'an object of the header goes by the frame of the header, on every page; one above its paragraph stands there', async () => {
      const ix = (x) => JSON.stringify(x).replace(/"/g, '&quot;');
      await page('<p>one</p><hr class="page-break"><p>two</p>', 'p');
      v().parts.header = `<p>${picture('h', `data-wrap="front" data-x="0" data-y="0" data-ix="${ix({ relH: 'page', alignH: 'right', relX: 5 })}"`, 'position:absolute;width:60pt;height:20pt')}head</p>`;
      v().layout();
      await settle();
      const heads = [...v().stack.querySelectorAll('.sheet-header img')];
      expect(heads.length === 2, () => `${heads.length} headers`);
      for (const img of heads) {
        const [a, b] = [img.getBoundingClientRect(), img.closest('.sheet-part').getBoundingClientRect()];
        const off = (b.right - a.right) / v().zoom;
        expect(Math.abs(off - (5 * 96) / 72) < 1.5, () => `${off} px from the right of the header`);
      }
      v().parts.header = '';
      const line = 'line '.repeat(60);
      await page(`<p>over</p><p>${line}</p><p>${picture('up', `data-wrap="square" data-align="left" data-ix="${ix({ obj: { at: [30, -40] } })}"`, 'width:60pt;height:20pt;float:left;margin:-40pt 0pt 0pt 30pt')}text</p>`, '#up');
      const [a, b] = [$('#up').getBoundingClientRect(), $('#up').closest('p').getBoundingClientRect()];
      expect(Math.abs((b.top - a.top) / v().zoom - (40 * 96) / 72) < 2, () => `${(b.top - a.top) / v().zoom} px over its paragraph`);
      const [up] = objectsOf(await again('hwp'));
      same(up.fx.obj.at.map(Math.round), [30, -40], 'kept in the file');
    }, WEB],
    ['hwp objects', 'objectGroup','objects grouped are one group object in an HWP file; it opens as one, and comes apart again', async () => {
      const free = (id, x, y) => picture(id, `data-wrap="front" data-x="${x}" data-y="${y}"`, `position:absolute;left:${x}pt;top:${y}pt;width:60pt;height:30pt`);
      await page(`<p>${free('a', 40, 20)}${free('b', 140, 70)}text</p><p>more</p>`, '#a');
      tools().chooseObjects([$('#a'), $('#b')]);
      await exec('objectGroup');
      await settle();
      for (const format of ['hwp', 'hwpx']) {
        const [g] = objectsOf(await again(format));
        same([g.kind, g.parts.length, Math.round(g.width), Math.round(g.height)], ['group', 2, 160, 80], format);
      }
      const was = [rect($('#a')), rect($('#b'))];
      await reopened('hwp');
      const group = $('.shape[data-shape="group"]');
      expect(group, 'a group on the page');
      const now = [...group.querySelectorAll('img')].map(rect);
      near(now[1].left - now[0].left, was[1].left - was[0].left, 1.5, 'across');
      near(now[1].top - now[0].top, was[1].top - was[0].top, 1.5, 'down');
      v().selectObject(group);
      await exec('objectUngroup');
      await settle();
      expect(!$('.shape[data-shape="group"]') && $$('img').length === 2, 'apart');
      near(rect($$('img')[1]).left - rect($$('img')[0]).left, was[1].left - was[0].left, 1.5, 'where they were');
    }, WEB],
    ['hwp objects', 'objectData', 'a picture kept as its own file: the file comes back byte for byte', async () => {
      // (A bitmap of 2 × 2 dots, 24 bits.)
      const bmp = new Uint8Array([0x42, 0x4d, 70, 0, 0, 0, 0, 0, 0, 0, 54, 0, 0, 0, 40, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 1, 0, 24, 0, 0, 0, 0, 0, 16, 0, 0, 0, 19, 11, 0, 0, 19, 11, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 0, 0, 255, 255, 255, 255, 0, 0]);
      await page('<p>x</p>', 'p');
      await app().api.insertPictureFile({ file: new File([bmp], 'dots.bmp', { type: 'image/bmp' }), path: 'dots.bmp' });
      await settle();
      v().selectObject($('img'));
      await settle();
      for (const format of ['hwp', 'hwpx', 'docx']) {
        const [i] = objectsOf(await again(format));
        const kept = i.fx?.obj?.file || i.src;
        expect(kept, () => `${format}: nothing kept`);
      }
      if (app().commands.objectData.enabled()) {
        const { bytes } = await tools().objectData({ only: true });
        same([...bytes], [...bmp], 'the file');
      }
    }, WEB],
    ['hwp objects', 'openObject', 'an embedded file opens in a tab of its own, and is saved under its own name', async () => {
      await page('<p>x</p>', 'p');
      const data = btoa('# Inside');
      await app().word.insertObject({ name: 'plan.md', mode: 'embed', data });
      await settle();
      v().selectObject($('img'));
      await settle();
      const { name, bytes } = await tools().objectData({ only: true });
      same([name, new TextDecoder().decode(bytes)], ['plan.md', '# Inside'], 'the file');
      const before = app().activeDoc();
      await exec('openObject');
      await settle();
      const opened = app().activeDoc();
      const text = opened.editor?.text ?? body().textContent;
      expect(opened !== before && /plan/.test(opened.name) && text.includes('Inside'), () => `opened: ${opened.name}`);
      await app().closeDocument(opened, { force: true });
    }, WEB],
    ['hwp objects', 'objectProps', 'in the PDF a shape is drawn and its words are text', async () => {
      await page(`<p>a ${shape('rect', 120, 50, '', 'boxed words')} b</p>`, '.shape');
      await tools().objectProps({ fillKind: 'linear', color1: '#ff0000', color2: '#00ff00' });
      await settle();
      const ops = await pdfOps();
      expect(ops.some((o) => o.op === 'image'), 'the drawing');
      const words = ops.filter((o) => o.op === 'text').flatMap((o) => o.words.map((w) => w[0])).join(' ');
      expect(/boxed\s*words/.test(words), () => words.slice(0, 300));
    }, WEB],
    ['hwp objects', 'linkTextBox', 'linked text boxes: the text runs from one into the next as it is typed, in the PDF and on paper too; the file has it in the first', async () => {
      const box = (id, next, text = '') => `<p>${shape('textbox', 100, 45, `id="${id}" data-name="${id}"${next ? ` data-next="${next}"` : ''} data-ix="${attrOf({ obj: { pad: [3, 3, 3, 3] } })}"`, text)}</p>`;
      await page(`${box('one', 'two', 'First words of a text that is longer than its box is, so that it goes on in the next of the three boxes of the chain. <b>End.</b>')}${box('two', 'three')}${box('three', '')}`, '#one');
      v().selectObject(null);
      v().layout();
      await settle();
      const words = (el) => el.textContent.replace(/\s+/g, ' ').trim();
      const shown = () => $$('.shape').map(words);
      const now = shown();
      expect(now.length === 3 && now[0] && now[1] && now.join(' ').replace(/\s+/g, ' ').endsWith('End.'), () => JSON.stringify(now));
      expect(now[0].startsWith('First words') && !now[0].includes('End.'), () => now[0]);
      const inside = $$('.shape').slice(0, 2).map((s) => { const r = document.createRange(); r.selectNodeContents(s.querySelector('.bt') ?? s.querySelector('.bx') ?? s); return [r.getBoundingClientRect().bottom, s.getBoundingClientRect().bottom]; });
      for (const [text, edge] of inside) expect(text <= edge + 2, () => `the text ends ${text - edge} px under its box`);
      const inPdf = (await pdfOps()).filter((o) => o.op === 'text').flatMap((o) => o.words.map((w) => w[0])).join(' ').replace(/\s+/g, ' ');
      same(inPdf.split('longer').length, 2, `once in the PDF: ${inPdf}`);
      expect(inPdf.includes('End.'), inPdf);
      const paper = new DOMParser().parseFromString((await app().printContent(app().activeDoc())).html, 'text/html');
      same([...paper.querySelectorAll('.shape')].map(words), now, 'on paper');
      for (const format of ['hwp', 'hwpx', 'docx', 'odt']) {
        const list = objectsOf(await again(format)).filter((o) => o.type === 'shape');
        const texts = list.map((s) => (s.blocks ?? []).flatMap((b) => (b.inlines ?? []).map((i) => i.text ?? '')).join(' ').replace(/\s+/g, ' ').trim());
        expect(texts[0].endsWith('chain. End.') && !texts[1] && !texts[2], () => `${format}: ${JSON.stringify(texts)}`);
      }
      // Less text: it comes back from the next box.
      const first = $('#one p');
      first.textContent = 'Short.';
      first.dispatchEvent(new InputEvent('input', { bubbles: true }));
      v().layout();
      await settle();
      expect(shown()[0].startsWith('Short.'), () => JSON.stringify(shown()));
    }, WEB],
    ['hwp objects', 'pictureBullet', 'a list whose bullets are a picture: on the page, in files and in the PDF', async () => {
      await page('<p id="a">one</p><p>two</p>', 'p');
      v().selectObject(null);
      const r = document.createRange();
      r.setStart($$('p')[0].firstChild, 0); r.setEnd($$('p')[1].firstChild, 3);
      getSelection().removeAllRanges(); getSelection().addRange(r);
      await app().commands.pictureBullet.run(null, { src: dot('image/png', 12, 12) });
      await settle();
      const list = $('ul');
      expect(list && /url\(/.test(getComputedStyle(list.querySelector('li')).listStyleImage + getComputedStyle(list).listStyleImage), () => body().innerHTML.slice(0, 500));
      for (const format of ['hwp', 'hwpx', 'docx', 'odt', 'odocx']) {
        const formats = (await again(format)).blocks.map((b) => b.list?.format).filter(Boolean);
        expect(formats.length === 2 && formats.every((f) => f.startsWith('bullet:data:image/')), () => `${format}: ${JSON.stringify(formats).slice(0, 200)}`);
      }
      const inPdf = (await pdfOps()).filter((o) => o.op === 'image' && o.w === o.h);
      same(inPdf.length, 2, 'bullets in the PDF');
      same(inPdf[0].image, inPdf[1].image, 'one picture for both');
    }, WEB],
    ['hwp objects', 'insertFilm', 'a film goes in behind a picture of it, is played in a window and saved; both Hangul formats keep it', async () => {
      const film = await filmOf();
      await page('<p>x</p>', 'p');
      v().selectObject(null);
      const at = document.createRange(); at.selectNodeContents($('p')); at.collapse(false);
      getSelection().removeAllRanges(); getSelection().addRange(at);
      const n = await native();
      await tools().insertFilm({ name: 'red.webm', data: n.toBase64 ? n.toBase64(film) : btoa(String.fromCharCode(...film)) });
      await settle();
      await $('img').decode();
      expect($('img').naturalWidth === 64, () => `its first moment: ${$('img').naturalWidth}`);
      for (const format of ['hwp', 'hwpx']) {
        const [i] = objectsOf(await again(format));
        expect(i.fx.obj?.video?.src.startsWith('data:'), () => `${format}: ${JSON.stringify(i.fx).slice(0, 300)}`);
        same([...n.fromBase64(i.fx.obj.video.src.split(',')[1])].length, film.length, `${format}: its bytes`);
      }
    }, WEB],
    ['hwp objects', 'playFilm', 'playing a film shows it in a window; one this browser cannot play says so', async () => {
      const put = async (bytes, type) => {
        await page(`<p>${picture('f', `data-ix="${attrOf({ obj: { video: { src: `data:${type};base64,${btoa(String.fromCharCode(...bytes))}`, name: `f.${type.split('/')[1]}` } } })}"`)}</p>`, 'img');
        const done = exec('playFilm');
        return [done, await dialogBox('film')];
      };
      const [done, box] = await put(await filmOf(), 'video/webm');
      const video = box.querySelector('video');
      await h.until(() => video.readyState >= 2, 5000, 'the film');
      same([video.videoWidth, video.videoHeight], [64, 48]);
      press(box, 'cancel');
      await done;
      const [end, other] = await put([1, 2, 3, 4], 'video/mp4');
      await h.until(() => !other.querySelector('.film-cannot').hidden, 5000, 'the note');
      press(other, 'cancel');
      await end;
    }, WEB],
    ['hwp objects', 'saveFilm', 'a film’s file comes out as it went in', async () => {
      await page(`<p>${picture('f', `data-ix="${attrOf({ obj: { video: { src: 'data:video/mp4;base64,AQIDBA==', name: 'a.mp4' } } })}"`)}</p>`, 'img');
      const got = await tools().saveFilm({ only: true });
      same([got.name, [...got.bytes]], ['a.mp4', [1, 2, 3, 4]]);
    }, WEB],
    ['hwp objects', 'headerFromHere', 'a header from a later page on: the pages before keep theirs; both Hangul formats have both', async () => {
      await page('<p>one</p><hr class="page-break"><p>two</p><hr class="page-break"><p>three</p>', 'p');
      v().selectObject(null);
      v().parts.header = '<p>from the start</p>';
      v().layout();
      await settle();
      const at = document.createRange(); at.selectNodeContents($$('p')[1]); at.collapse(true);
      v().body.focus();
      getSelection().removeAllRanges(); getSelection().addRange(at);
      await settle();
      await app().commands.headerFromHere.run(null, { kind: 'header', pages: 'both' });
      await settle();
      const editing = v().stack.querySelector('.sheet-header.editing');
      expect(editing && editing.textContent.includes('from the start'), 'the new one begins as the old one and is open to be written');
      editing.innerHTML = '<p>another</p>';
      editing.dispatchEvent(new InputEvent('input', { bubbles: true }));
      v().finishPartEdit();
      v().layout();
      await settle();
      const heads = () => [...v().stack.querySelectorAll('.sheet-header')].map((e) => e.textContent.trim());
      same(heads(), ['from the start', 'another', 'another']);
      for (const format of ['hwp', 'hwpx', 'docx', 'odt']) {
        await reopened(format);
        same(heads(), ['from the start', 'another', 'another'], format);
      }
    }, WEB],
    ['hwp objects', 'pageBackground', 'a background on the first page alone', async () => {
      await page('<p>one</p><hr class="page-break"><p>two</p>', 'p');
      v().selectObject(null);
      await app().commands.pageBackground.run(null, { color: '#ffeeaa', pages: 'first' });
      await settle();
      const shades = () => [...v().stack.querySelectorAll('.sheet')].map((s) => s.querySelectorAll('.sheet-shade').length);
      same(shades(), [1, 0]);
      for (const format of ['hwp', 'hwpx']) { await reopened(format); same(shades(), [1, 0], format); }
    }, WEB],
    ['hwp objects', 'objectProps', 'an object wholly outside its table cell is not shown in a Hangul document; taken, it is', async () => {
      const off = (id, y) => picture(id, `data-wrap="front" data-x="10" data-y="${y}"`, `position:absolute;left:10pt;top:${y}pt;width:30pt;height:15pt`);
      await page(`<table><tbody><tr><td style="width:120pt"><p>${off('in', 0)}${off('out', 200)}cell</p></td></tr></tbody></table><p>after</p>`, 'p');
      await reopened('hwp');
      // (Spaces half a letter wide: a document of a Hangul word processor.)
      const { look } = app().activeDoc().model;
      look.x = { ...(look.x ?? {}), halfSpaces: true };
      v().layout();
      v().selectObject(null);
      await settle();
      const list = $$('td img').sort((a, b) => rect(a).top - rect(b).top);
      same(list.length, 2);
      same(list.map((i) => getComputedStyle(i).visibility), ['visible', 'hidden']);
      expect(!(await model()).body?.includes?.('data-away') && !v().plainHtml?.().includes('data-away'), 'nothing of it is saved');
      v().selectObject(list[1]);
      same(getComputedStyle(list[1]).visibility, 'visible', 'taken');
    }, WEB],
    ['hwp objects', 'objectProps', 'text in a box is of the size of the document, whatever its paragraph has, and stands in the middle or at the foot as the box says; boxes of a centered cell stay inside it', async () => {
      const box = (y, valign) => `<span class="shape drawn" data-shape="textbox" data-w="150" data-h="90" data-fill="#ffffff" data-stroke="#000000" data-sw="1" data-wrap="front" data-x="10" data-y="${y}" data-ix='${JSON.stringify({ obj: { valign, pad: [0, 0, 0, 0] } })}'>boxed</span>`;
      await page(`<table><tbody><tr style="height:220pt"><td style="width:300pt;vertical-align:middle"><p style="font-size:26pt">${box(10, 'middle')}${box(120, 'bottom')}big</p></td></tr></tbody></table><p>after</p>`, 'p');
      await reopened('hwp');
      const { look } = app().activeDoc().model;
      look.x = { ...(look.x ?? {}), halfSpaces: true };
      v().layout();
      await settle();
      const shapes = $$('td .shape.drawn').sort((a, b) => rect(a).top - rect(b).top);
      same(shapes.length, 2);
      const [middle, foot] = shapes.map((s) => ({ s: rect(s), p: rect(s.querySelector('p')), after: parseFloat(getComputedStyle(s.querySelector('p')).marginBottom), size: getComputedStyle(s.querySelector('p')).fontSize }));
      const plain = getComputedStyle($$('p').find((p) => p.textContent.trim() === 'after')).fontSize;
      same([middle.size, foot.size], [plain, plain], 'the size of the document');
      near(middle.p.top - middle.s.top, middle.s.bottom - middle.p.bottom - middle.after, 3, 'in the middle');
      expect(foot.s.bottom - foot.p.bottom - foot.after < 6, () => `at the foot: ${foot.s.bottom - foot.p.bottom}`);
      const cell = rect($('td'));
      expect(foot.s.bottom <= cell.bottom + 1.5 && middle.s.top >= cell.top - 1.5, () => `${middle.s.top} … ${foot.s.bottom} in ${cell.top} … ${cell.bottom}`);
    }, WEB],
    ['hwp objects', 'headerFromHere', 'a centered line with tabs stands at its stops, as in the headers of examination papers', async () => {
      await page('<p style="text-align:center" data-tabs="200:center,400:right"><span class="tab" data-tab="1">\t</span><b>middle</b><span class="tab" data-tab="1">\t</span><i>end</i></p>', 'p');
      v().layout();
      await settle();
      const [p, b, i] = ['p', 'b', 'i'].map((s) => rect($(s)));
      const line = rect($('.tab')).left; // (the line as a whole is centered)
      near((b.left + b.right) / 2 - line, (200 * 96) / 72, 2, 'the middle stop');
      near(i.right - line, (400 * 96) / 72, 2, 'the right stop');
      near(line - p.left, p.right - i.right, 2, 'the line in the middle');
      same($('p').style.textAlign, 'center');
    }, WEB],
    ['hwp objects', 'objectGroup', 'a part of a group is moved and sized with the mouse; the group grows with it, files keep it', async () => {
      const free = (id, x, y) => picture(id, `data-wrap="front" data-x="${x}" data-y="${y}"`, `position:absolute;left:${x}pt;top:${y}pt;width:60pt;height:30pt`);
      await page(`<p>${free('a', 40, 20)}${free('b', 140, 70)}text</p>`, '#a');
      tools().chooseObjects([$('#a'), $('#b')]);
      await exec('objectGroup');
      await settle();
      await reopened('hwp');
      const parts = () => $$('.shape[data-shape="group"] img');
      const [still, part] = parts();
      v().selectObject($('.shape[data-shape="group"]'));
      part.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
      expect(v().object === part, 'a second press takes the part');
      const was = [rect(still), rect(part)];
      await dragOf(part, 40 * v().zoom, 30 * v().zoom);
      const now = [rect(still), rect(part)];
      near(now[1].left - now[0].left, was[1].left - was[0].left + 40, 1.5, 'across');
      near(now[1].top - now[0].top, was[1].top - was[0].top + 30, 1.5, 'down');
      near(now[0].left, was[0].left, 1.5, 'the other part stays');
      v().selectObject(part);
      await dragOf(v().stack.querySelector('.object-handle[data-handle="se"]'), 32 * v().zoom, 16 * v().zoom);
      near(rect(part).width, was[1].width + 32, 3, 'wider');
      const g = rect($('.shape[data-shape="group"]'));
      expect(g.right >= rect(part).right - 1.5 && g.bottom >= rect(part).bottom - 1.5, 'the group holds it');
      const size = [rect(part).width, rect(part).left - rect(still).left];
      for (const format of ['hwp', 'hwpx']) {
        const [o] = objectsOf(await again(format));
        const [p, q] = o.parts;
        near((q.width * 96) / 72, size[0], 2, `${format} width`);
        near(((q.place?.x ?? q.x ?? q.fx?.x) - (p.place?.x ?? p.x ?? p.fx?.x)) * (96 / 72), size[1], 2, `${format} place ${JSON.stringify(q).replace(/data:[^"]+/, '').slice(0, 300)}`);
      }
    }, WEB],
    ['hwp objects', 'objectData', 'a TIFF and a Windows metafile are put in: shown, and kept as they are in the file', async () => {
      for (const [name, bytes] of [['red.tif', tiff()], ['box.wmf', wmf()]]) {
        await page('<p>x</p>', 'p');
        v().selectObject(null);
        const at = document.createRange(); at.selectNodeContents($('p')); at.collapse(false);
        getSelection().removeAllRanges(); getSelection().addRange(at);
        await app().api.insertPictureFile({ file: new File([bytes], name), path: name });
        await settle();
        const img = $('img');
        expect(img, () => `${name}: nothing was put in`);
        await img.decode();
        const c = document.createElement('canvas'); [c.width, c.height] = [10, 10];
        const g = c.getContext('2d'); g.drawImage(img, 0, 0, 10, 10);
        const [r, gr, b, a] = g.getImageData(5, 5, 1, 1).data;
        expect(r > 180 && gr < 60 && b < 60 && a > 200, () => `${name}: ${[r, gr, b, a]}`);
        v().selectObject(img);
        for (const format of ['hwp', 'hwpx', 'docx']) {
          const [i] = objectsOf(await again(format));
          const kept = i.fx?.obj?.file || i.src;
          const { bytesOfUrl } = await mod('/src/objecttools.js');
          same([...await bytesOfUrl(kept)], [...bytes], `${name} in ${format}`);
        }
      }
    }, WEB],
    ['hwp objects', 'objectProps', 'Ctrl and a click follow the link of a picture, a shape and the group around them', async () => {
      await page(`<p>${picture('p')} ${shape('rect', 60, 30)}</p>`, 'img');
      await tools().objectProps({ href: 'https://example.org/a' });
      v().selectObject($('.shape'));
      await tools().objectProps({ href: 'https://example.org/b' });
      await settle();
      v().selectObject(null);
      const seen = [];
      const was = v().hooks.onLink;
      v().hooks.onLink = (x) => seen.push(x);
      try {
        for (const el of [$('img'), $('.shape')]) {
          v().selectObject(null);
          el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
          el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
        }
      } finally { v().hooks.onLink = was; }
      same(seen, ['https://example.org/a', 'https://example.org/b']);
    }],
    ['hwp objects', 'print', 'the page for the printer has the drawn shapes as the screen has them', async () => {
      await page(`<p>a ${shape('star5', 60, 60)} ${shape('rect', 90, 40, '', 'boxed')} ${shape('line', 80, 10)} ${picture('p')}</p><table><tbody><tr><td><p>${shape('ellipse', 50, 30)}cell</p></td></tr></tbody></table>`, '.shape');
      await tools().objectProps({ fillKind: 'radial', color1: '#ff0000', color2: '#0000ff', shadowKind: '4', shadowX: 2, shadowY: 1 });
      v().selectObject(null);
      await settle();
      const printed = await app().printContent(app().activeDoc());
      const frame = document.createElement('iframe');
      frame.style.cssText = 'position:fixed;left:0;top:0;width:900px;height:1200px;opacity:0;pointer-events:none';
      document.body.append(frame);
      try {
        await new Promise((ok) => { frame.onload = ok; frame.srcdoc = printed.html.replace(/<script[\s\S]*?<\/script>/gi, ''); });
        const d = frame.contentDocument;
        await Promise.all([...d.images].map((i) => i.decode().catch(() => {})));
        const list = (root) => [...root.querySelectorAll('.shape, img')].filter((e) => !e.parentElement.closest('.shape') && e.getClientRects().length);
        const [a, b] = [list(body()), list(d.body).filter((e) => !e.closest('.sheet-part'))];
        same(b.length, a.length, 'objects on paper');
        const [ra, rb] = [a[0].getBoundingClientRect(), b[0].getBoundingClientRect()];
        const k = v().zoom;
        a.forEach((e, i) => {
          const [x, y] = [e.getBoundingClientRect(), b[i].getBoundingClientRect()];
          near(x.width / k, y.width, 1.5, `${i} width`); near(x.height / k, y.height, 1.5, `${i} height`);
          near((x.left - ra.left) / k, y.left - rb.left, 2, `${i} across`); near((x.top - ra.top) / k, y.top - rb.top, 2, `${i} down`);
          const drawing = (el) => [...el.querySelectorAll(':scope > svg.draw *')].map((s) => s.tagName).join();
          same(drawing(b[i]), drawing(e), `${i} drawing`);
        });
      } finally { frame.remove(); }
    }, WEB],
  ];
}
