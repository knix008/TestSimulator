// Checks for the drawing (ink) commands every editor with the ink bar has: lasso, ink to shape, ink to math,
// replay, ruler, pencil and the action pen. Loaded by test/checks.js; each check: [group, command id, what it shows, async fn, opts?].
export default function checks(h) {
  const { app, expect, until, settle, exec, setDoc, caretAt, closeOffice, WEB } = h;
  const near = (a, b, d = 1) => Math.abs(a - b) <= d;

  // ───────────────────────── shapes of strokes (points)
  const circle = (cx, cy, r, n = 40) => Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.cos((i / n) * Math.PI * 2) + Math.sin(i * 1.7) * 2.5, cy + r * Math.sin((i / n) * Math.PI * 2)]);
  const outline = (corners, k = 10) => { const out = []; corners.forEach((a, i) => { const b = corners[(i + 1) % corners.length]; for (let j = 0; j < k; j += 1) out.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k + Math.sin(j) * 0.6]); }); out.push(corners[0]); return out; };
  /** Back and forth over x0…x1, a little lower each time (points close together, as a pointer gives them). */
  const scratch = (x0, x1, y, n = 8) => Array.from({ length: n - 1 }, (_, i) => Array.from({ length: 12 }, (__, k) => { const f = k / 12; const [a, b] = i % 2 ? [x1, x0] : [x0, x1]; return [a + (b - a) * f, y + (i + f) * 1.5]; })).flat();
  const line = (x0, y0, x1, y1, n = 12) => Array.from({ length: n + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]);
  const wobble = (x0, y0, x1, n = 16) => Array.from({ length: n + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / n, y0 + Math.sin(i) * 4]);

  /** Draws on the ink surface: points in the units of `box` (scale px each, from the box's corner). */
  async function stroke(points, box, scale, type = 'mouse') {
    const surface = await until(() => document.querySelector('.ink-surface'), 3000, 'the ink surface');
    const ev = (name, [x, y], buttons) => new PointerEvent(name, { clientX: box.left + x * scale, clientY: box.top + y * scale, button: name === 'pointermove' ? -1 : 0, buttons, pointerId: 7, pointerType: type, pressure: 0.5, isPrimary: true, bubbles: true, cancelable: true });
    surface.dispatchEvent(ev('pointerdown', points[0], 1));
    for (const p of points.slice(1)) surface.dispatchEvent(ev('pointermove', p, 1));
    surface.dispatchEvent(ev('pointerup', points[points.length - 1], 0));
    await settle();
  }
  async function run(id, arg) {
    const command = app().commands[id];
    expect(command, `no command ${id}`);
    expect(!command.enabled || command.enabled(), `${id} is disabled`);
    const out = await command.run(arg);
    await settle();
    return out;
  }

  // ───────────────────────── the presentation and the sheet (one editor class: slideeditor.js)
  const slideEd = () => app().activeEditor('slide');
  async function deck() {
    await closeOffice('slide');
    await app().newOffice('slide');
    const e = await until(() => slideEd(), 5000, 'the presentation');
    await until(() => e.canvas.querySelector('.sp-slide'), 4000, 'the slide drawn');
    e.change('test', () => { for (const s of e.pres.slides) s.elements = []; });
    await settle();
    return e;
  }
  const sheetEd = () => app().activeEditor('sheet');
  async function sheet() {
    await closeOffice('sheet');
    await app().newOffice('sheet');
    const e = await until(() => sheetEd(), 6000, 'the sheet editor');
    e.select(0, 0);
    await settle();
    return e.shapes;
  }
  const boxOf = (e) => (e.canvas.querySelector('.sp-slide') ?? e.frame).getBoundingClientRect();
  const on = (e, points, type) => stroke(points, boxOf(e), e.scale, type);
  const els = (e) => e.slide.elements;
  async function reopenSlide(e, format) { return e.ctx.core('slide.import', { name: `check.${format}`, data: await e.bytes(format) }); }

  /** The checks every editor built on slideeditor.js gets: p = command prefix ('sl' or 'sh'), open() → the editor. */
  function layerChecks(group, p, open, formats) {
    return [
      [group, `${p}.inkPencil`, 'the pencil draws a grainy line that is kept as a pencil line in the file', async () => {
        const e = await open();
        await run(`${p}.inkPencil`);
        expect(e.ink && e.inkState.tool === 'pencil' && document.querySelector('[data-ink-tool="pencil"].active'), 'the pencil is not the tool');
        await on(e, wobble(60, 60, 200));
        const ink = els(e).filter((x) => x.type === 'ink');
        expect(ink.length === 1 && ink[0].ink.strokes[0].tool === 'pencil', () => JSON.stringify(ink));
        await run(`${p}.ink`);
        if (p === 'sl') for (const f of formats) { const b = (await reopenSlide(e, f)).slides[0].elements.find((x) => x.type === 'ink'); expect(b?.ink?.strokes?.[0]?.tool === 'pencil', () => `${f}: ${JSON.stringify(b)?.slice(0, 300)}`); }
      }, WEB],
      [group, `${p}.inkLasso`, 'a loop around strokes takes them out into an object of their own and picks it; the drawing mode ends', async () => {
        const e = await open();
        await run(`${p}.ink`);
        await on(e, line(60, 60, 120, 70));
        await on(e, line(130, 60, 190, 70));
        expect(els(e).filter((x) => x.type === 'ink').length === 1, 'the strokes are not one object');
        await run(`${p}.inkLasso`);
        expect(document.querySelector('[data-ink-tool="lasso"].active'), 'the lasso is not the tool');
        await on(e, outline([[50, 45], [125, 45], [125, 85], [50, 85]], 6));
        const ink = els(e).filter((x) => x.type === 'ink');
        expect(ink.length === 2 && !e.ink, () => `${ink.length} ink objects, mode ${Boolean(e.ink)}`);
        const picked = e.selected[0];
        expect(picked?.type === 'ink' && picked.ink.strokes.length === 1 && picked.x < 70, () => JSON.stringify(picked));
        e.undo(); await settle();
        expect(els(e).filter((x) => x.type === 'ink').length === 1, 'one Undo does not put the strokes back');
      }, WEB],
      [group, `${p}.inkActionPen`, 'scratching out deletes a shape and strokes; a line through text strikes it out', async () => {
        const e = await open();
        e.insert({ type: 'shape', shape: 'rect', x: 60, y: 60, w: 120, h: 60, fill: { type: 'solid', color: '#4472c4' } });
        const words = e.insert({ type: 'text', x: 60, y: 200, w: 200, h: 40, text: { paragraphs: [{ runs: [{ text: 'Strike me', size: 18 }] }] } });
        await run(`${p}.inkActionPen`);
        expect(e.inkState.tool === 'action' && document.querySelector('[data-ink-tool="action"].active'), 'not the action pen');
        await on(e, scratch(90, 150, 85));
        expect(!els(e).some((x) => x.type === 'shape') && !els(e).some((x) => x.type === 'ink'), () => JSON.stringify(els(e).map((x) => x.type)));
        e.inkState.tool = 'pen';
        await on(e, wobble(250, 80, 330));
        e.inkState.tool = 'action';
        expect(els(e).some((x) => x.type === 'ink'), 'no ink to scratch out');
        await on(e, scratch(260, 320, 76));
        expect(!els(e).some((x) => x.type === 'ink'), 'the strokes are still there');
        await on(e, line(70, 220, 250, 220));
        expect(e.find(words.id).text.paragraphs[0].runs.every((r) => r.strike), () => JSON.stringify(e.find(words.id).text));
        await run(`${p}.ink`);
      }, WEB],
      [group, `${p}.inkToShape`, 'a drawn circle, rectangle and triangle become an ellipse, a rectangle and a triangle outline', async () => {
        const e = await open();
        await run(`${p}.inkToShape`);
        expect(e.ink && e.inkState.shapes && document.querySelector('[data-ink-shapes][aria-pressed="true"]'), 'Ink to shape is not on');
        await on(e, circle(120, 120, 50));
        await on(e, outline([[220, 60], [360, 60], [360, 140], [220, 140]]));
        await on(e, outline([[120, 300], [200, 200], [280, 300]]));
        const shapes = els(e).filter((x) => x.type === 'shape');
        const [c, r, tri] = shapes;
        expect(shapes.length === 3 && !els(e).some((x) => x.type === 'ink'), () => JSON.stringify(els(e).map((x) => x.type)));
        expect(c.shape === 'ellipse' && near(c.w, 100, 4) && near(c.h, 100, 4) && c.fill.type === 'none' && c.line.color === e.inkState.color, () => JSON.stringify(c));
        expect(r.shape === 'rect' && near(r.x, 220, 3) && near(r.w, 140, 4), () => JSON.stringify(r));
        expect(tri.custom?.path && (tri.custom.path.match(/L/g) ?? []).length === 2, () => JSON.stringify(tri));
        await run(`${p}.inkToShape`);
        expect(!e.inkState.shapes, 'Ink to shape does not go off');
        await run(`${p}.ink`);
      }, WEB],
      [group, `${p}.inkRuler`, 'the ruler shows on the page, turns with the wheel; a line drawn along its edge comes out straight', async () => {
        const e = await open();
        await run(`${p}.inkRuler`);
        const ruler = await until(() => document.querySelector('.ink-ruler:not([hidden])'), 3000, 'the ruler');
        ruler.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }));
        expect(Math.abs(e.inkState.ruler.angle) === 1 && ruler.textContent.includes('1°'), () => JSON.stringify(e.inkState.ruler));
        Object.assign(e.inkState.ruler, { x: 300, y: 200, angle: 0 });
        e.ink.surface.refresh();
        const half = 28 / e.scale;
        await on(e, wobble(220, 200 - half - 3 / e.scale, 380));
        const s = els(e).find((x) => x.type === 'ink')?.ink.strokes[0];
        const ys = s?.points.map((q) => q.y) ?? [];
        expect(ys.length > 3 && Math.max(...ys) - Math.min(...ys) < 0.05, () => JSON.stringify(ys));
        await run(`${p}.inkRuler`);
        expect(document.querySelector('.ink-ruler')?.hidden, 'the ruler stays');
        await run(`${p}.ink`);
      }, WEB],
      [group, `${p}.inkReplay`, 'the ink is drawn again stroke by stroke over the page, with play, pause and from the start', async () => {
        const e = await open();
        await run(`${p}.ink`);
        await on(e, wobble(60, 60, 200)); await on(e, wobble(60, 100, 200));
        await run(`${p}.ink`);
        await run(`${p}.inkReplay`);
        const replay = e.inkReplaying;
        expect(replay && document.querySelector('.ink-replay') && document.querySelector('.ink-replay-bar'), 'no replay');
        const points = els(e).filter((x) => x.type === 'ink').flatMap((x) => x.ink.strokes).reduce((n, q) => n + q.points.length, 0);
        expect(replay.total === points, () => `${replay.total} ≠ ${points}`);
        await until(() => !replay.playing(), 5000, 'the replay to end');
        document.querySelector('[data-replay-restart]').click();
        expect(replay.playing() && replay.position() < replay.total, 'it does not start again');
        document.querySelector('[data-replay-play]').click();
        expect(!replay.playing(), 'it does not pause');
        document.querySelector('[data-replay-close]').click();
        await settle();
        expect(!document.querySelector('.ink-replay'), 'the replay stays');
      }, WEB],
      [group, `${p}.inkToMath`, 'an equation written by hand is read into TeX and put in as an equation', async () => {
        const e = await open();
        await run(`${p}.inkToMath`, { values: { latex: 'x^{2}' } });
        expect(els(e).some((x) => x.type === 'math' && x.math.latex === 'x^{2}'), 'no equation');
        run(`${p}.inkToMath`);
        const pad = await until(() => document.querySelector('.ink-math-pad')?.pad, 5000, 'the handwriting pad');
        const pt = (pts) => ({ tool: 'pen', color: '#000000', width: 2, points: pts.map(([x, y]) => ({ x, y })) });
        pad.add(pt(line(20, 50, 80, 50))); pad.add(pt(line(20, 66, 80, 66)));
        const tex = await pad.read();
        expect(tex === '=', () => tex);
        const source = document.querySelector('.equation-dialog [data-eq-source]');
        expect(source?.value === tex, () => source?.value);
        document.querySelector('.equation-dialog [data-dialog-button="insert"]').click();
        await until(() => els(e).some((x) => x.type === 'math' && x.math.latex === tex), 4000, 'the equation inserted');
        document.querySelector('.equation-dialog [data-dialog-button="cancel"]')?.click();
        await settle();
      }, WEB],
    ];
  }

  // ───────────────────────── the word processor
  const v = () => app().view();
  const $ = (s) => v().body.querySelector(s);
  const plus = () => app().plus;
  async function page(html) { await exec('new'); return setDoc(html); }
  const pictures = () => [...v().body.querySelectorAll('img[data-graphic="drawing"]')];
  const dataOf = (img) => JSON.parse(img.dataset.graphicData);
  /** Draws in client px. */
  const draw = (points) => stroke(points, { left: 0, top: 0 }, 1);
  const PT = 4 / 3;
  const toPage = (x, y) => { const s = v().stack.getBoundingClientRect(); return { x: (x - s.left) / v().zoom / PT, y: (y - s.top) / v().zoom / PT }; };
  const shift = (points, x, y) => points.map(([a, b]) => [a + x, b + y]);

  const word = [
    ['draw', 'inkPencil', 'the pencil writes a pencil line into the text; it stays one in the .docx', async () => {
      await page('<p>Above</p><p>Below</p>');
      await exec('inkPencil');
      expect(plus().modes.active() === 'ink' && plus().modes.ink.tool === 'pencil', 'not the pencil');
      const r = $('p').getBoundingClientRect();
      await draw(shift(wobble(0, 0, 120), r.left + 20, r.top + 10));
      expect(pictures().length === 1 && dataOf(pictures()[0]).strokes[0].tool === 'pencil', 'no pencil line');
      plus().modes.stop();
      plus().modes.ink.tool = 'pen';
    }],
    ['draw', 'inkLasso', 'a loop around one of two strokes takes it out into a picture of its own and picks it', async () => {
      await page('<p>Above</p><p>Below</p>');
      await exec('inkMode');
      plus().modes.ink.tool = 'pen';
      const r = $('p').getBoundingClientRect();
      await draw(shift(line(0, 0, 60, 8), r.left + 20, r.top + 10));
      await draw(shift(line(0, 0, 60, 8), r.left + 120, r.top + 10));
      expect(pictures().length === 1, 'not one picture');
      await exec('inkLasso');
      await draw(shift(outline([[0, 0], [90, 0], [90, 40], [0, 40]], 6), r.left + 5, r.top - 5));
      expect(pictures().length === 2 && !plus().modes.active(), () => `${pictures().length} pictures`);
      const picked = v().object;
      expect(picked && dataOf(picked).strokes.length === 1, 'the lasso did not pick its strokes');
      plus().modes.ink.tool = 'pen';
    }],
    ['draw', 'inkActionPen', 'scratching out a word deletes it; a line through a word strikes it out', async () => {
      await page('<p>Delete this word</p><p>Keep me</p>');
      await exec('inkActionPen');
      const range = document.createRange();
      const text = $('p').firstChild;
      range.setStart(text, 7); range.setEnd(text, 11);
      const w = range.getBoundingClientRect();
      await draw(scratch(w.left + 1, w.right - 1, w.top + w.height / 2 - 4));
      expect(!$('p').textContent.includes('this'), () => $('p').textContent);
      const k = v().body.querySelectorAll('p')[1].getBoundingClientRect();
      await draw(line(k.left + 1, k.top + k.height / 2, k.left + 30, k.top + k.height / 2));
      const second = v().body.querySelectorAll('p')[1];
      expect(second.querySelector('s, strike') || /line-through/.test(second.innerHTML), () => second.innerHTML);
      plus().modes.stop();
      plus().modes.ink.tool = 'pen';
    }],
    ['draw', 'inkToShape', 'a hand-drawn circle comes out a clean circle of ink', async () => {
      await page('<p>Above</p><p>Below</p>');
      await exec('inkToShape');
      expect(plus().modes.ink.shapes, 'not on');
      const r = $('p').getBoundingClientRect();
      await draw(circle(r.left + 80, r.top + 60, 40));
      const s = dataOf(pictures()[0]).strokes[0];
      const c = toPage(r.left + 80, r.top + 60);
      const radii = s.points.map((q) => Math.hypot(q.x - c.x, q.y - c.y));
      expect(s.points.length === 49 && (Math.max(...radii) - Math.min(...radii)) / Math.max(...radii) < 0.03, () => JSON.stringify(radii));
      await exec('inkToShape');
      expect(!plus().modes.ink.shapes, 'does not go off');
      plus().modes.stop();
    }],
    ['draw', 'inkRuler', 'the ruler lies on the page; a line drawn along its edge is straight', async () => {
      await page('<p>Above</p><p>Below</p>');
      await exec('inkRuler');
      const el = await until(() => document.querySelector('.ink-ruler:not([hidden])'), 3000, 'the ruler');
      const ruler = plus().modes.ink.ruler;
      ruler.angle = 0;
      plus().modes.current().surface.refresh();
      const b = el.getBoundingClientRect();
      await draw(wobble(b.left + 60, b.top - 6, b.left + 300));
      const ys = dataOf(pictures()[0]).strokes[0].points.map((q) => q.y);
      expect(Math.max(...ys) - Math.min(...ys) < 0.05, () => JSON.stringify(ys));
      await exec('inkRuler');
      expect(el.hidden, 'the ruler stays');
      plus().modes.stop();
    }],
    ['draw', 'inkReplay', 'the ink of the document is drawn again, stroke by stroke', async () => {
      await page('<p>Above</p><p>Below</p>');
      await exec('inkMode');
      const r = $('p').getBoundingClientRect();
      await draw(shift(wobble(0, 0, 100), r.left + 20, r.top + 10));
      plus().modes.stop();
      await exec('inkReplay');
      expect(document.querySelector('.ink-replay') && document.querySelector('.ink-replay-bar'), 'no replay');
      document.querySelector('[data-replay-close]').click();
      await settle();
      expect(!document.querySelector('.ink-replay') && !document.querySelector('.mode-surface.replay'), 'the replay stays');
    }],
    ['draw', 'inkToMath', 'the equation window opens with the handwriting pad; what is read goes in as an equation', async () => {
      await page('<p>Equation: </p>');
      caretAt($('p'), -1);
      exec('inkToMath');
      const pad = await until(() => document.querySelector('.ink-math-pad')?.pad, 5000, 'the handwriting pad');
      pad.add({ tool: 'pen', color: '#000000', width: 2, points: line(20, 50, 80, 50).map(([x, y]) => ({ x, y })) });
      pad.add({ tool: 'pen', color: '#000000', width: 2, points: line(20, 66, 80, 66).map(([x, y]) => ({ x, y })) });
      expect(await pad.read() === '=', 'not read as =');
      document.querySelector('.equation-dialog [data-dialog-button="insert"]').click();
      await until(() => $('.math')?.dataset.tex === '=', 4000, 'the equation in the text');
      document.querySelector('.equation-dialog [data-dialog-button="cancel"]')?.click();
      await settle();
    }, WEB],
  ];

  return [
    ...layerChecks('slide draw', 'sl', deck, ['pptx', 'odp']),
    ...layerChecks('sheet draw', 'sh', sheet, []),
    ...word,
  ];
}
