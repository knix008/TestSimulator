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
    ['hwp objects', 'objectGroup', 'objects grouped are one group object in an HWP file; it opens as one, and comes apart again', async () => {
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
    ['hwp objects', 'objectProps', 'in the PDF a shape is drawn and its words are text', async () => {
      await page(`<p>a ${shape('rect', 120, 50, '', 'boxed words')} b</p>`, '.shape');
      await tools().objectProps({ fillKind: 'linear', color1: '#ff0000', color2: '#00ff00' });
      await settle();
      const ops = await pdfOps();
      expect(ops.some((o) => o.op === 'image'), 'the drawing');
      const words = ops.filter((o) => o.op === 'text').flatMap((o) => o.words.map((w) => w[0])).join(' ');
      expect(/boxed\s*words/.test(words), () => words.slice(0, 300));
    }, WEB],
  ];
}
