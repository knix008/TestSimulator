// Drawing on slides, pictures, clips and the slide show's tools: their checks (loaded by test/checks.js,
// which passes its helpers). Each check: [group, command id, what it shows, async fn, opts?].
export default function checks(h) {
  const { app, expect, until, settle, sleep, exec, dialogBox, press, pngFile, closeOffice, WEB } = h;
  const ed = () => app().activeEditor('slide');
  const sel = () => ed().selected[0];
  const find = (id) => ed().find(id);
  const near = (a, b, d = 1) => Math.abs(a - b) <= d;

  async function deck(slides = 1) {
    await closeOffice('slide');
    await app().newOffice('slide');
    const e = await until(() => ed(), 5000, 'the presentation');
    await until(() => e.canvas.querySelector('.sp-slide'), 4000, 'the slide drawn');
    for (let i = 1; i < slides; i += 1) await e.addSlide('titleContent', e.pres.slides.length);
    e.change('test', () => { for (const s of e.pres.slides) { s.elements = []; delete s.transition; } });
    e.go(0);
    await settle();
    return e;
  }
  const shape = (e, extra = {}) => e.insert({ type: 'shape', shape: 'rect', x: 100, y: 100, w: 200, h: 100, fill: { type: 'solid', color: '#4472c4' }, line: { color: '#2f528f', width: 1 }, text: { paragraphs: [{ runs: [{ text: 'Alpha', size: 18 }] }], vAlign: 'middle', wrap: true }, ...extra });
  async function run(id, arg) {
    const command = app().commands[id];
    expect(command, `no command ${id}`);
    expect(!command.enabled || command.enabled(), `${id} is disabled`);
    const out = await command.run(arg);
    await settle();
    return out;
  }
  async function reopen(format) {
    const data = await ed().bytes(format);
    return ed().ctx.core('slide.import', { name: `check.${format}`, data });
  }
  const dataUrl = async (file) => new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(file); });
  const picture = async () => {
    const e = await deck();
    return e.insert({ type: 'image', x: 100, y: 100, w: 200, h: 200, src: await dataUrl(await pngFile()) });
  };
  /** Press, drag and release in a box, in units of `scale` px. */
  async function drag(target, box, scale, [x1, y1], [x2, y2], pointerType = 'mouse', pressure = 0.5) {
    const at = (x, y, extra) => ({ clientX: box.left + x * scale, clientY: box.top + y * scale, button: 0, buttons: 1, pointerId: 3, isPrimary: true, pointerType, pressure, bubbles: true, cancelable: true, ...extra });
    target.dispatchEvent(new PointerEvent('pointerdown', at(x1, y1)));
    const on = target.matches?.('canvas') ? target : window;
    for (const k of [0.3, 0.6, 1]) on.dispatchEvent(new PointerEvent('pointermove', at(x1 + (x2 - x1) * k, y1 + (y2 - y1) * k)));
    on.dispatchEvent(new PointerEvent('pointerup', at(x2, y2, { buttons: 0 })));
    await settle();
  }
  const onSlide = (from, to, type) => {
    const [e, box] = [ed(), ed().frame.getBoundingClientRect()];
    return drag(document.elementFromPoint(box.left + from[0] * e.scale, box.top + from[1] * e.scale) ?? e.canvas, box, e.scale, from, to, type);
  };

  /** A short silent clip the browser can play (one second, 8 kHz). */
  function wav(seconds = 2) {
    const n = 8000 * seconds;
    const b = new Uint8Array(44 + n).fill(128);
    const v = new DataView(b.buffer);
    const text = (at, s) => [...s].forEach((c, i) => { b[at + i] = c.charCodeAt(0); });
    text(0, 'RIFF'); v.setUint32(4, 36 + n, true); text(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); text(36, 'data'); v.setUint32(40, n, true);
    let s = '';
    for (const c of b) s += String.fromCharCode(c);
    return `data:audio/wav;base64,${btoa(s)}`;
  }
  const clip = async () => {
    const e = await deck();
    return e.insert({ type: 'media', x: 100, y: 100, w: 260, h: 60, src: wav(), media: { kind: 'audio', mime: 'audio/wav' } });
  };
  const VTT = 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHello\n\n00:00:01.000 --> 00:00:02.000\n안녕하세요\n';

  // ───────────────────────── the show
  async function show() {
    const done = exec('sl.showStart');
    const root = await until(() => document.querySelector('.slideshow:has(.show-slide .sp-slide)'), 4000, 'the slide show');
    const stage = root.querySelector('.show-stage');
    const tool = async (sel2) => { root.querySelector(`.show-tools ${sel2}`).click(); await settle(); };
    const key = async (k, extra = {}) => { window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra })); await settle(); };
    const write = async (from, to, type = 'mouse') => drag(root.querySelector('.ink-surface'), stage.getBoundingClientRect(), stage.clientWidth / ed().pres.width, from, to, type);
    const end = async () => { for (let i = 0; i < 6 && document.querySelector('.slideshow'); i += 1) await key('Escape'); await until(() => !document.querySelector('.slideshow'), 4000, 'the end of the show'); };
    return { done, root, stage, tool, key, write, end };
  }
  /** Is there ink on the show's canvas? */
  const inked = (root) => { const c = root.querySelector('.show-ink'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) return true; return false; };

  return [
    ['slide', 'sl.connector', 'joins two shapes; it follows them and is joined again after saving', async () => {
      const e = await deck();
      const a = shape(e, { x: 60, y: 60, w: 100, h: 60 }); const b = shape(e, { x: 360, y: 260, w: 100, h: 60 });
      e.select([]);
      await run('sl.connector', { values: { kind: 'elbow', ends: 'end' } });
      await onSlide([160, 90], [360, 290]);
      const c = sel();
      expect(c?.conn?.start?.id === a.id && c.conn.end?.id === b.id, () => JSON.stringify(c));
      const right = c.x + c.w;
      await onSlide([410, 270], [450, 270]);
      const now = find(c.id);
      expect(near(now.x + now.w - right, 40, 4), () => `${right} → ${now.x + now.w}`);
      for (const format of ['pptx', 'odp']) {
        const back = (await reopen(format)).slides[0].elements;
        const line = back.find((x) => x.conn);
        expect(line && back.some((x) => x.id === line.conn.start?.id) && back.some((x) => x.id === line.conn.end?.id), () => `${format}: ${JSON.stringify(back)}`);
      }
    }],
    ['slide', 'sl.ink', 'a pen writes on the slide; the strokes are one object and are kept in the file', async () => {
      const e = await deck();
      await run('sl.ink');
      const surface = await until(() => document.querySelector('.ink-surface'), 3000, 'the ink surface');
      const box = e.frame.getBoundingClientRect();
      await drag(surface, box, e.scale, [100, 100], [300, 180], 'pen', 0.7);
      await drag(surface, box, e.scale, [100, 180], [300, 100], 'touch');
      await run('sl.ink');
      const ink = e.slide.elements.filter((x) => x.type === 'ink');
      expect(ink.length === 1 && ink[0].ink.strokes.length === 2 && near(ink[0].x, 100, 8), () => JSON.stringify(ink));
      expect(!document.querySelector('.ink-surface'), 'the pen stays');
      for (const format of ['pptx', 'odp']) {
        const b = (await reopen(format)).slides[0].elements.find((x) => x.type === 'ink');
        expect(b?.ink?.strokes?.length === 2, () => `${format}: ${JSON.stringify(b)}`);
      }
    }, WEB],
    ['slide', 'sl.inkToText', 'handwriting becomes a text box in its place, in one step', async () => {
      const { written } = await import(h.partUrl('penstrokes.js'));
      const e = await deck();
      const add = (x, y, size) => { for (const s of written(x, y, size)) e.addStroke({ tool: 'pen', color: '#c00000', width: 2, points: s.map(([px, py]) => ({ x: px, y: py })) }); };
      await run('sl.ink');
      add(100, 100, 50);
      add(500, 400, 30);
      const button = document.querySelector('[data-ink-text]');
      expect(button, 'no button in the pen bar');
      button.click();
      const boxes = () => e.slide.elements.filter((x) => x.type === 'text');
      await until(() => boxes().length === 2, 20000, 'the text boxes');
      await run('sl.ink');
      const [a, b] = boxes();
      const run0 = (el) => el.text.paragraphs[0].runs[0];
      expect(run0(a).text === '우리 나라' && run0(b).text === '우리 나라', () => JSON.stringify(boxes()));
      expect(near(a.x, 93, 12) && near(a.y, 97, 12) && near(b.x, 493, 12) && run0(a).size > run0(b).size && run0(a).color === '#c00000', () => JSON.stringify(boxes()));
      expect(!e.slide.elements.some((x) => x.type === 'ink'), 'the strokes are still there');
      e.undo();
      expect(!boxes().length && e.slide.elements.some((x) => x.type === 'ink'), 'one Undo does not bring the handwriting back');
    }, WEB],
    ['slide', 'sl.wordArt', 'puts decorative text on the slide and reads it back', async () => {
      await deck();
      await run('sl.wordArt', { values: { text: 'Title 제목' } });
      const s = sel();
      expect(s?.type === 'wordart' && s.art.text === 'Title 제목', () => JSON.stringify(s));
      for (const format of ['pptx', 'odp']) {
        const b = (await reopen(format)).slides[0].elements[0];
        expect(b?.type === 'wordart' && b.art.text === 'Title 제목', () => `${format}: ${JSON.stringify(b)}`);
      }
    }],
    ['slide', 'sl.wordArt', 'its dialog opens with samples and makes the text', async () => {
      await deck();
      const done = exec('sl.wordArt');
      const box = await dialogBox('wordart');
      press(box, 'ok');
      await done;
      await until(() => sel()?.type === 'wordart', 4000, 'the decorative text');
    }, WEB],
    ['slide', 'sl.textEffects', 'gives letters an outline, a shadow and a glow', async () => {
      const e = await deck();
      const s = shape(e);
      const effect = 'outline:#ff0000:1;shadow:2:2:2:#333333;glow:#ffff00:4';
      await run('sl.textEffects', { values: { effect } });
      const r = find(s.id).text.paragraphs[0].runs[0];
      expect(r.effect === effect, () => JSON.stringify(r));
      const drawn = e.canvas.querySelector('.sp-para span');
      expect(/stroke|shadow/i.test(drawn.getAttribute('style')), () => drawn.outerHTML);
      for (const format of ['pptx', 'odp']) {
        const b = (await reopen(format)).slides[0].elements[0].text.paragraphs[0].runs[0];
        expect(/outline/.test(b.effect ?? ''), () => `${format}: ${JSON.stringify(b)}`);
      }
      await e.undo();
      expect(!find(s.id).text.paragraphs[0].runs[0].effect, 'undo left it');
    }],

    // ───────────────────────── pictures
    ['slide', 'sl.cropPicture', 'crops with the handles; the rest of the picture stays in the file', async () => {
      const p = await picture();
      await run('sl.cropPicture');
      const handle = await until(() => ed().canvas.querySelector('[data-crop="e"]') ?? document.querySelector('[data-crop="e"]'), 3000, 'the crop handles');
      const r = handle.getBoundingClientRect();
      const at = (dx) => ({ clientX: r.left + r.width / 2 + dx, clientY: r.top + r.height / 2, button: 0, buttons: 1, pointerId: 1, bubbles: true, cancelable: true });
      const move = -50 * ed().scale;
      handle.dispatchEvent(new PointerEvent('pointerdown', at(0)));
      window.dispatchEvent(new PointerEvent('pointermove', at(move / 2)));
      window.dispatchEvent(new PointerEvent('pointermove', at(move)));
      window.dispatchEvent(new PointerEvent('pointerup', at(move)));
      await settle();
      document.querySelector('[data-crop-act="done"]').click();
      await settle();
      const now = find(p.id);
      expect(near(now.crop?.r, 0.25, 0.02) && near(now.w, 150, 3), () => JSON.stringify({ ...now, src: '' }));
      for (const format of ['pptx', 'odp']) {
        const b = (await reopen(format)).slides[0].elements[0];
        expect(near(b.crop?.r, 0.25, 0.03) && near(b.w, 150, 3), () => `${format}: ${JSON.stringify({ ...b, src: '' })}`);
      }
    }],
    ['slide', 'sl.cutShape', 'cuts a picture to an ellipse', async () => {
      const p = await picture();
      await run('sl.cutShape', { values: { shape: 'ellipse' } });
      expect(find(p.id).shape === 'ellipse', 'not cut');
      expect((await reopen('pptx')).slides[0].elements[0].shape === 'ellipse', 'not in the file');
    }],
    ['slide', 'sl.pictureLook', 'changes brightness, contrast and transparency', async () => {
      const p = await picture();
      await run('sl.pictureLook', { values: { bright: 0.2, contrast: -0.2, opacity: 0.5 } });
      const now = find(p.id);
      expect(now.bright === 0.2 && now.contrast === -0.2 && now.opacity === 0.5, () => JSON.stringify({ ...now, src: '' }));
      for (const format of ['pptx', 'odp']) {
        const b = (await reopen(format)).slides[0].elements[0];
        expect(near(b.bright, 0.2, 0.01) && near(b.contrast, -0.2, 0.01) && near(b.opacity, 0.5, 0.01), () => `${format}: ${JSON.stringify({ ...b, src: '' })}`);
      }
    }],
    ['slide', 'sl.altText', 'describes an object', async () => {
      const p = await picture();
      await run('sl.altText', { values: { alt: 'A small dot' } });
      expect(find(p.id).alt === 'A small dot', 'not kept');
      for (const format of ['pptx', 'odp']) expect((await reopen(format)).slides[0].elements[0].alt === 'A small dot', `${format}: lost`);
    }],

    // ───────────────────────── animations and clips
    ['slide', 'sl.animationPainter', 'gives the animation of one object to another', async () => {
      const e = await deck();
      const a = shape(e, { x: 60, y: 60, anim: [{ kind: 'entrance', effect: 'fly', dir: 'l', trigger: 'click', duration: 0.7 }] });
      const b = shape(e, { x: 360, y: 260 });
      e.select(a.id);
      await run('sl.animationPainter');
      await onSlide([400, 280], [400, 280]);
      const got = find(b.id).anim;
      expect(got?.length === 1 && got[0].effect === 'fly' && got[0].duration === 0.7, () => JSON.stringify(got));
    }],
    ['slide', 'sl.trimClip', 'keeps a part of a clip, in the file too', async () => {
      const m = await clip();
      await run('sl.trimClip', { values: { start: 0.5, end: 1.5, duration: 2 } });
      const now = find(m.id).media;
      expect(now.trimStart === 0.5 && now.trimEnd === 1.5, () => JSON.stringify(now));
      for (const format of ['pptx', 'odp']) {
        const b = (await reopen(format)).slides[0].elements[0].media;
        expect(near(b.trimStart, 0.5, 0.01) && near(b.trimEnd, 1.5, 0.01), () => `${format}: ${JSON.stringify(b)}`);
      }
    }],
    ['slide', 'sl.trimClip', 'the dialog knows the clip’s length and takes new ends', async () => {
      const m = await clip();
      const done = exec('sl.trimClip');
      const box = await dialogBox('office');
      await until(() => box.querySelector('[data-trim="end"]').value === '2.00', 4000, 'the length of the clip');
      const start = box.querySelector('[data-trim="start"]');
      start.value = '0.75';
      start.dispatchEvent(new Event('change', { bubbles: true }));
      press(box, 'ok');
      await done;
      await settle();
      const now = find(m.id).media;
      expect(near(now.trimStart, 0.75, 0.01) && !now.trimEnd, () => JSON.stringify(now));
    }, WEB],
    ['slide', 'sl.captions', 'gives a clip captions, shown in the show and kept in the file', async () => {
      const m = await clip();
      await run('sl.captions', { values: { captions: [{ label: 'Korean', lang: 'ko', vtt: VTT }] } });
      expect(find(m.id).media.captions?.[0]?.lang === 'ko', () => JSON.stringify(find(m.id).media));
      for (const format of ['pptx', 'odp']) {
        const b = (await reopen(format)).slides[0].elements[0].media.captions;
        expect(b?.length === 1 && b[0].vtt.includes('안녕하세요') && b[0].label === 'Korean', () => `${format}: ${JSON.stringify(b)}`);
      }
      const s = await show();
      const player = s.root.querySelector('audio');
      await until(() => player.readyState > 0, 4000, 'the clip read');
      player.currentTime = 1.5;
      await until(() => s.root.querySelector('.show-caption')?.textContent === '안녕하세요', 4000, 'the caption');
      await s.tool('[data-do="captions"]');
      await until(() => !s.root.querySelector('.show-caption').textContent, 2000, 'captions off');
      await s.end();
      await s.done;
    }, WEB],
    ['slide', 'sl.captions', 'the dialog edits the tracks', async () => {
      const m = await clip();
      const done = exec('sl.captions');
      const box = await dialogBox('office');
      const text = box.querySelector('[data-cap="vtt"]');
      text.value = '1\n00:00:00,000 --> 00:00:01,500\nFrom a subtitle file\n';
      text.dispatchEvent(new Event('input', { bubbles: true }));
      press(box, 'ok');
      await done;
      await settle();
      const c = find(m.id).media.captions;
      expect(c?.length === 1 && c[0].vtt.startsWith('WEBVTT') && c[0].vtt.includes('00:00:01.500'), () => JSON.stringify(c));
    }, WEB],

    ['slide', 'sl.captions', 'the drawing tools’ panels, bars and dialogs line up in both languages', async () => {
      const { alignmentProblems } = await import(h.partUrl('align.js'));
      const before = app().state.settings.language;
      const out = [];
      const look = (where, name, opts) => out.push(...alignmentProblems(where, opts).map((p) => `${name}: ${p}`));
      for (const language of ['ko', 'en']) {
        app().updateSettings({ language, rightOpen: true }, { quiet: true });
        const e = await deck();
        const src = await dataUrl(await pngFile());
        const things = {
          shape: { type: 'shape', shape: 'rect', fill: { type: 'solid', color: '#4472c4' }, text: { paragraphs: [{ runs: [{ text: 'A', size: 18 }] }] } },
          line: { type: 'line', line: { color: '#000000', width: 2 } }, image: { type: 'image', src }, media: { type: 'media', src: wav(), media: { kind: 'audio', mime: 'audio/wav' } },
          ink: { type: 'ink', ink: { box: [100, 100, 300, 200], strokes: [{ tool: 'pen', color: '#000000', width: 2, points: [{ x: 110, y: 110 }, { x: 290, y: 190 }] }] } },
        };
        for (const [name, el] of Object.entries(things)) {
          e.insert({ x: 100, y: 100, w: 200, h: 100, ...el });
          await settle();
          look('#right-panel', `${language} ${name}`);
          if (name === 'image') { await run('sl.cropPicture'); look('.crop-bar', `${language} crop bar`); document.querySelector('[data-crop-act="done"]').click(); await settle(); }
          if (name === 'media') {
            for (const id of ['sl.captions', 'sl.trimClip']) {
              const done = exec(id);
              const box = await dialogBox('office');
              await settle();
              look('.dialog-overlay .popup', `${language} ${id}`, { bars: ['.dialog-overlay .popup-head'] });
              press(box, 'cancel');
              await done;
            }
          }
        }
        await run('sl.wordArt', { values: { text: 'Title' } });
        look('#right-panel', `${language} wordart`);
        await run('sl.ink');
        look('.ink-bar', `${language} ink bar`);
        await run('sl.ink');
        e.select([]);
        await settle();
        look('#right-panel', `${language} nothing selected`);
        const s = await show();
        await s.key('p', { ctrlKey: true });
        look('.show-hud', `${language} show bar`);
        await s.end();
        await s.done;
      }
      app().updateSettings({ language: before }, { quiet: true });
      expect(!out.length, () => `${out.length} problems: ${out.slice(0, 10).join(' · ')}`);
    }, WEB],

    // ───────────────────────── the show's tools
    ['slide', 'sl.showStart', 'pen, highlighter and eraser write on the slides; the ink can stay', async () => {
      const e = await deck(2);
      const s = await show();
      await s.key('p', { ctrlKey: true });
      await s.write([100, 100], [300, 200]);
      expect(inked(s.root), 'no ink');
      await s.tool('[data-tool="highlighter"]');
      await s.write([100, 300], [300, 300], 'touch');
      await s.key('PageDown');
      await until(() => !inked(s.root), 2000, 'the second slide without ink');
      await s.write([100, 100], [200, 100], 'pen');
      await s.key('e');
      expect(!inked(s.root), 'E erases what is on the slide');
      await s.key('PageUp');
      await until(() => inked(s.root), 2000, 'the first slide’s ink');
      await s.tool('[data-tool="eraser"]');
      await s.write([150, 290], [150, 310]);
      const ending = s.end();
      const box = await dialogBox('confirm').catch(() => dialogBox('alert'));
      press(box, 'yes');
      await ending;
      await s.done;
      await settle();
      const ink = e.pres.slides[0].elements.filter((x) => x.type === 'ink');
      expect(ink.length === 1 && ink[0].ink.strokes.length === 1 && near(ink[0].x, 98, 6), () => JSON.stringify(ink));
      expect(!e.pres.slides[1].elements.length, 'ink on the second slide');
    }, WEB],
    ['slide', 'sl.showStart', 'laser pointer, hidden pointer, black and white screen', async () => {
      await deck(2);
      const s = await show();
      await s.tool('[data-tool="laser"]');
      const r = s.stage.getBoundingClientRect();
      s.stage.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + 80, clientY: r.top + 60, bubbles: true, pointerType: 'mouse' }));
      const dot = s.root.querySelector('.show-laser');
      expect(dot.style.display === 'block' && near(parseFloat(dot.style.left), r.left + 80), () => dot.getAttribute('style'));
      await s.key('a', { ctrlKey: true });
      expect(!s.root.classList.contains('lasering'), 'the laser stays');
      await s.tool('[data-do="hide"]');
      expect(getComputedStyle(s.stage).cursor === 'none', () => getComputedStyle(s.stage).cursor);
      await s.tool('[data-do="black"]');
      expect(getComputedStyle(s.root.querySelector('.show-blank')).backgroundColor === 'rgb(0, 0, 0)' && getComputedStyle(s.root.querySelector('.show-blank')).display !== 'none', 'not black');
      await s.key('b');
      await s.key('w');
      expect(getComputedStyle(s.root.querySelector('.show-blank')).backgroundColor === 'rgb(255, 255, 255)', 'not white');
      await s.key('w');
      expect(getComputedStyle(s.root.querySelector('.show-blank')).display === 'none', 'still blank');
      await s.end();
      await s.done;
    }, WEB],
    ['slide', 'sl.showStart', 'zooms into a part; a finger swipes between slides and two fingers zoom', async () => {
      await deck(3);
      const s = await show();
      const count = () => s.root.querySelector('.show-count').textContent;
      await s.tool('[data-do="zoom"]');
      const r = s.stage.getBoundingClientRect();
      const click = (x, y) => s.stage.querySelector('.show-slide').dispatchEvent(new MouseEvent('click', { clientX: r.left + x, clientY: r.top + y, bubbles: true, cancelable: true }));
      click(r.width * 0.75, r.height * 0.75);
      await settle();
      const z = s.stage.getBoundingClientRect();
      expect(near(z.width, r.width * 2, 3) && count().startsWith('1'), () => `${z.width} of ${r.width}, ${count()}`);
      await s.key('z');
      expect(near(s.stage.getBoundingClientRect().width, r.width, 2), 'still zoomed');
      const finger = (type, id, x, y) => s.stage.dispatchEvent(new PointerEvent(type, { clientX: r.left + x, clientY: r.top + y, pointerId: id, pointerType: 'touch', button: 0, buttons: 1, bubbles: true, cancelable: true }));
      finger('pointerdown', 5, 300, 100); finger('pointermove', 5, 220, 100); finger('pointermove', 5, 150, 102); finger('pointerup', 5, 150, 102);
      await until(() => count().startsWith('2'), 2000, 'the next slide');
      await sleep(400);
      finger('pointerdown', 5, 100, 100); finger('pointerdown', 6, 200, 100);
      finger('pointermove', 5, 50, 100); finger('pointermove', 6, 250, 100);
      finger('pointerup', 5, 50, 100); finger('pointerup', 6, 250, 100);
      await settle();
      expect(near(s.stage.getBoundingClientRect().width / r.width, 2, 0.15), () => `${s.stage.getBoundingClientRect().width / r.width}`);
      await s.end();
      await s.done;
    }, WEB],
  ];
}
