// The 3D part, with the real engine: sketches by the mouse, features, changes, files, sheets, looks.
const { solid } = app;
const made = () => until(() => solid.state && !solid.engine.busy && !q('#wait3:not([hidden])'), 'the engine is still at work', 90000);
/** Every model is closed, then one of the start page or an empty one. */
const model = async (id = '') => { q('.menu')?.remove(); q('.dialog [data-x]')?.click(); for (const d of [...solid.docs]) { d.state.changed = false; await solid.close(d.id, true); } await app.run(id ? `start3-${id}` : 'new3'); await made(); await wait(450); };
const act = async (id, params) => { const r = await solid.act(id, params, true); must(r, `${id}: ${q('#log').lastElementChild?.textContent}`); return r; };
const size = async () => (await solid.engine.ask('run', { id: 'inspect.measure', params: {} })).result;
const pixel = (p) => { const r = solid.view.canvas.getBoundingClientRect(); const [a, b] = solid.view.screen(p); return { clientX: r.left + a, clientY: r.top + b }; };
const poke = (type, p, more = {}) => solid.view.canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, ...p, ...more }));
const tap = async (p, more = {}) => { solid.view.canvas.setPointerCapture = () => {}; const c = pixel(p); poke('pointermove', c, { buttons: 0, ...more }); await wait(50); poke('pointerdown', c, more); poke('pointerup', c, more); await wait(60); await made(); };
const features = () => solid.state.features.map((f) => f.name).join(' ');
const errors = () => all('#log .bad').map((e) => e.textContent).join(' | ');
const rub = () => { solid.view.pass(false); const { gl } = solid.view; const b = new Uint8Array(4 * 400 * 400); gl.readPixels(gl.drawingBufferWidth / 2 - 200, gl.drawingBufferHeight / 2 - 200, 400, 400, gl.RGBA, gl.UNSIGNED_BYTE, b); let n = 0; for (const v of b) n = (n * 31 + v) >>> 0; return n; };

const checks = {
  'the 3D models of the start page open': async () => {
    q('.dialog .btn')?.click();
    for (const [id, volume] of [['bracket', 31491], ['housing', 0], ['flange', 103169], ['vase', 0]]) {
      await model(id); const s = await size();
      must(s.bodies.length === 1 && s.bodies[0].closed && s.total.volume_mm3 > 1000, `${id}: ${JSON.stringify(s.total)}`);
      if (volume) must(Math.abs(s.total.volume_mm3 - volume) < 2, `${id}: ${s.total.volume_mm3}`);
      must(solid.state.features.every((f) => !f.error && !f.warning), `${id}: ${JSON.stringify(solid.state.features)}`);
    }
    must(!errors(), errors());
  },
  'a sketch is drawn with the mouse and gets its size': async () => {
    await model(); press('[data-act="do3-sketch.create"]'); await wait(100); await made(); await tap([8, -8, 0]); must(solid.sketch !== null, 'no sketch'); await wait(450);
    press('[data-act="do3-sketch.rectangle.two_point"]'); await tap([0, 0, 0]); await tap([30, 20, 0]); must(solid.now.info.curves.length === 4, `${solid.now.info.curves.length} lines`);
    must(solid.now.info.constraints.some((c) => c.type === 'coincident' || c.type === 'fix'), 'the corner does not stay on the origin');
    await app.run('do3-sketch.dimension'); await tap([15, 0, 0]); await tap([15, -8, 0]); await until(() => q('.dim3 input'), 'nowhere to type'); const i = q('.dim3 input'); i.value = '45'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await wait(100); await made();
    const x = solid.now.info.points.map((p) => p.at[0]); must(close(Math.max(...x), 45, 1e-3), `width ${Math.max(...x)}`); await until(() => q('.dim3')?.textContent === '45', q('.dim3')?.textContent);
    press('[data-act="do3-sketch.finish"]'); await wait(60); await made(); must(solid.sketch === null && !errors(), errors());
  },
  'a profile is pulled up and its edge rounded': async () => {
    await app.run('do3-solid.extrude'); await made(); must(q('.ends3 [data-act=finish]').disabled, 'OK without a profile'); await tap([20, 10, 0]); type('#form3 [data-v=distance], #form3 input[inputmode=decimal]', '12'); await wait(300); await made(); must(solid.view.shadow, 'nothing to see beforehand');
    press('.ends3 [data-act=finish]'); await wait(60); await made(); must(features() === 'Sketch1 Extrude1', features()); const v = (await size()).total.volume_mm3; must(close(v, 45 * 20 * 12, 1), `${v}`);
    const e = solid.view.items.find((i) => i?.type === 'edge' && i.point[0] > 44.9 && i.point[2] > 11.9); await tap(e.point); must(solid.picked[0]?.type === 'edge' && solid.picked[0].index === e.index, JSON.stringify(solid.picked));
    await app.run('do3-solid.fillet'); await wait(300); await made(); press('.ends3 [data-act=finish]'); await wait(60); await made(); must(features().endsWith('Fillet1') && (await size()).total.volume_mm3 < v, features()); must(!errors(), errors());
  },
  'a step is changed later and the rest follows': async () => {
    await app.run('change3-2'); await wait(300); await made(); must(q('#form3 h4, #form3').textContent.match(/고치기|change/i), q('#form3').textContent.slice(0, 60)); type('#form3 [data-v=distance], #form3 input[inputmode=decimal]', '20'); await wait(200); press('.ends3 [data-act=finish]'); await wait(60); await made();
    const s = await size(); must(close(s.bodies[0].bbox.max[2], 20, 1e-6), JSON.stringify(s.bodies[0].bbox)); press('[data-act=undo]'); await wait(80); await made(); must(close((await size()).bodies[0].bbox.max[2], 12, 1e-6), 'undo'); press('[data-act=redo]'); await wait(80); await made(); must(close((await size()).bodies[0].bbox.max[2], 20, 1e-6), 'redo');
  },
  'steps are left out and brought back': async () => {
    const before = (await size()).total.volume_mm3; await act('timeline.suppress', { feature: 3, suppressed: true }); must((await size()).total.volume_mm3 > before, 'still rounded'); await act('timeline.suppress', { feature: 3, suppressed: false }); must(close((await size()).total.volume_mm3, before, 1e-3), 'not back');
  },
  'values with a name drive the model': async () => {
    await model(); await act('parameters.change', { name: 'w', expression: '30 mm' }); await act('solid.box', { length: 'w', width: 'w / 2', height: 10, operation: 'new' }); await act('parameters.change', { changes: { w: '50' } });
    const b = (await size()).bodies[0].bbox; must(close(b.max[0] - b.min[0], 50) && close(b.max[1] - b.min[1], 25), JSON.stringify(b)); await app.run('tab3-values'); await wait(60); must(/w/.test(q('#left').textContent) && q('#left input'), 'no list of values'); await app.run('tab3-tree');
  },
  'bodies are joined cut and overlapped': async () => {
    for (const [op, volume] of [['join', 1500], ['cut', 500], ['intersect', 500]]) { await model(); await act('solid.box', { length: 10, width: 10, height: 10, operation: 'new' }); await act('solid.box', { corner: [5, 0, 0], length: 10, width: 10, height: 10, operation: op }); const v = (await size()).total.volume_mm3; must(close(v, volume, 0.01), `${op}: ${v}`); }
  },
  'surfaces sheet metal frames and plastic parts': async () => {
    await model(); await act('sketch.create', { plane: 'XY' }); await act('sketch.line', { points: [[0, 0], [40, 0]] }); await act('sketch.finish', {}); await act('surface.extrude', { sketch: 1, curves: ['l1'], distance: 20 }); await act('surface.thicken', { bodies: ['Body1'], thickness: 2, operation: 'new' }); must(solid.state.bodies.length > 0, 'no thick surface');
    await model(); await act('sketch.create', { plane: 'XY' }); await act('sketch.rectangle.two_point', { p0: [0, 0], p1: [60, 40] }); await act('sketch.finish', {}); await act('sheet.flange', { type: 'base', profiles: 0 }); await act('sheet.flange', { edges: [[60, 20, 0]], height: 15 }); must(solid.state.bodies.length === 1, 'no sheet'); must((await solid.engine.ask('run', { id: 'sheet.flat_pattern', params: {} })).result.bends.length === 1, 'no bend in the flat sheet');
    await model(); await act('sketch.create', { plane: 'XY' }); await act('sketch.line', { points: [[0, 0], [300, 0], [300, 200]] }); await act('sketch.finish', {}); await app.run('do3-frame.member'); const F = solid.form; F.values.sketch = undefined; const [id, p] = F.request(); must(p.profile.kind === 'rect_tube' && p.profile.wall === 3, JSON.stringify(p)); await act(id, { ...p, sketch: 1 }); solid.stop(true); must(solid.state.bodies.length === 2, 'no two members');
    await model('housing'); await act('plastic.boss', { position: [40, 25, 2], diameter: 8, height: 12 });
  },
  'files are written and read again': async () => {
    await model('bracket'); const v = (await size()).total.volume_mm3; const { engine } = solid; await engine.ask('run', { id: 'file.export', params: { path: 'a.step' } }); const step = await engine.bytes('get', { path: 'a.step' }); must(new TextDecoder().decode(step.subarray(0, 13)) === 'ISO-10303-21;', 'no STEP');
    const own = await engine.bytes('keep'); const b64 = (b) => btoa(Array.from(b, (c) => String.fromCharCode(c)).join(''));
    must(await solid.open('back.step', b64(step)), 'STEP is not read'); must(Math.abs((await size()).total.volume_mm3 - v) < 1, 'STEP: another volume');
    must(await solid.open('own.sc', b64(own)), 'the own file is not read'); must(solid.state.features.length === 6 && close((await size()).total.volume_mm3, v, 1e-3), features()); must(solid.docs.length === 3, `${solid.docs.length} open`);
  },
  'every file kind is offered and made': async () => {
    await model('housing'); const { WRITES } = await import('/src/solid/model.js'); for (const [kind] of WRITES) { await solid.engine.ask('run', { id: 'file.export', params: { path: `x.${kind}` } }); must((await solid.engine.bytes('get', { path: `x.${kind}` })).length > 300, kind); }
  },
  'a drawing sheet is made of the model': async () => {
    await blank(); await model('bracket'); const { toDrawing } = await import('/src/convert.js'); await toDrawing(app, { what: 'all', hidden: false, first: '1', sizes: false, frame: false }); await until(() => app.view === 'draw', 'no drawing', 60000); must(shapes().length > 20 && !shapes().some((e) => e.shape.kind === 'text'), `${shapes().length} shapes`);
    must(ask('doc').paper.name === 'A3', ask('doc').paper.name); const [a, b] = ask('bounds').map((p) => view.toScreen(p)); must(Math.max((b[0] - a[0]) / view.w, (a[1] - b[1]) / view.h) > 0.7, `the sheet fills ${b[0] - a[0]} of ${view.w}`);
    must(all('.doc-tab').length === ask('state').tabs.length + 1, 'tabs'); await app.run(`doc3-${solid.docs[0].id}`); must(app.view === 'model' && q('#view').hidden && !q('#view3').hidden, app.view); await app.run('turn-prev'); must(app.view === 'draw', 'Ctrl+Tab does not reach the drawing'); await blank();
  },
  'looks change what is seen': async () => {
    await model('vase'); const seen = [rub()]; for (const id of ['inspect.zebra', 'inspect.environment_map', 'inspect.curvature_map', 'inspect.section']) { await app.run(`do3-${id}`); await wait(40); seen.push(rub()); } must(new Set(seen).size === seen.length, seen.join(' ')); await app.run('do3-inspect.section');
    for (const v of ['front', 'top', 'right', 'home']) { await app.run(`turn3-${v}`); await wait(400); } for (const k of ['edges3', 'faces3', 'clear3', 'grid3']) { const a = rub(); await app.run(`look3-${k}`); const b = rub(); await app.run(`look3-${k}`); if (k !== 'grid3') must(a !== b, `${k} changes nothing`); }
  },
  'every command of the tabs opens': async () => {
    await model('bracket'); const bad = []; const ids = solid.constructor.TABS.flatMap((t) => t.groups.flat().map((id) => [id, t.sketch])); must(ids.length > 260, `${ids.length} commands`); const old = console.error; console.error = (...a) => bad.push(a.join(' '));
    for (const [id, inside] of ids) {
      if (/^(assembly\.bom|drawing\.create|file\.save_mesh|sketch\.cancel|timeline\.(delete|play))$/.test(id)) continue;
      if (inside && solid.sketch === null) await solid.act('sketch.edit', { sketch: 1 }, true); const n = solid.state.features.length;
      try { await app.run(`do3-${id}`); } catch (e) { bad.push(`${id}: ${e.message}`); } if (q('#form3') && q('#form3').scrollWidth > q('#form3').clientWidth + 1) bad.push(`${id}: too wide`);
      solid.stop(true); if (solid.state.features.length > n) await app.run('undo'); if (!inside && solid.sketch !== null) await solid.act('sketch.finish', {}, true);
    }
    console.error = old; must(!bad.length, bad.slice(0, 6).join(' | '));
  },
  'every command has a name and a picture': async () => {
    const { iconOf } = await import('/src/solid/icons.js'); const { wordsOf } = await import('/src/solid/commands.js'); const bad = solid.constructor.TABS.flatMap((t) => t.groups.flat()).filter((id) => !iconOf(id) || !wordsOf(id)?.[0] || !wordsOf(id)?.[1] || !solid.commands[id]); must(!bad.length, bad.join(' '));
    const F = await import('/src/solid/fields.js'); const plain = new Set(); for (const t of solid.constructor.TABS) for (const id of t.groups.flat()) for (const f of F.fieldsOf(solid.commands[id])) if (!/[가-힣]/.test(F.label(f.k)) && !/^[xyz]$/.test(f.k)) plain.add(f.k); must(document.documentElement.lang !== 'ko' || !plain.size, `no Korean: ${[...plain].slice(0, 9)}`);
  },
  'a face can be picked while the model is still being weighed': async () => {
    await model('bracket'); solid.facts = null; solid.right(); solid.picked = [{ ...solid.view.items.find((i) => i?.type === 'face'), point: [50, 10, 8] }]; solid.right(); await until(() => solid.facts?.bodies.length, 'never weighed', 9000); await wait(60); must(q('#right').textContent.includes('mm'), q('#right').textContent); solid.stop();
  },
  'menus fit what was clicked': async () => {
    await model('bracket'); const menu = async (p) => { const c = pixel(p); poke('pointermove', c, { buttons: 0 }); await wait(50); poke('pointerdown', c, { button: 2, buttons: 2 }); poke('pointerup', c, { button: 2 }); solid.view.canvas.dispatchEvent(new MouseEvent('contextmenu', { ...c, bubbles: true, cancelable: true })); await wait(60); const t = all('.menu button').map((b) => b.textContent.trim()); q('.menu')?.remove(); return t; };
    const face = await menu([50, 10, 8]); must(face.length > 5 && face.length < 19, `face: ${face}`); const none = await menu([-60, -60, 0]); must(none.length > 3 && none.join() !== face.join(), `empty place: ${none}`);
    for (const id of ['file', 'edit', 'view', 'draw', 'help']) { await app.run(`menu-${id}`); const b = all('.menu > button'); must(b.length > 3 && b.length < 21, `${id}: ${b.length} rows`); const pictures = b.map((x) => q('svg', x)?.innerHTML); must(new Set(pictures).size === pictures.length, `${id}: the same picture twice`); must(b.at(-1).getBoundingClientRect().bottom <= innerHeight, `${id} is too long`); q('.menu').remove(); }
  },
  'rows stand straight and nothing is cut off': async () => {
    await model('bracket'); await app.run('tab3-tools'); tidy('the tools'); for (const tab of solid.constructor.TABS.filter((t) => !t.sketch)) { must(q(`[data-set="3${tab.key}"] .tool`), `${tab.key}: no tools`); straight(tab.key, `[data-set="3${tab.key}"] .btn`); }
    straight('top', '#bar .btn'); const fold = q('#left header .btn:last-child').getBoundingClientRect(); must(fold.right <= q('#left').getBoundingClientRect().right + 1, 'the left fold button is outside');
    for (const id of ['solid.extrude', 'solid.hole', 'solid.fillet', 'solid.loft']) { await app.run(`do3-${id}`); await wait(80); tidy(id); const inputs = all('#form3 .num, #form3 .value3, #form3 .pick3, #form3 select').map((e) => e.getBoundingClientRect()).filter((b) => b.width); for (const b of inputs) must(near(b.right, inputs[0].right), `${id}: the fields do not end in a line`); solid.stop(true); }
  },
  'the view and a sheet go to the print window': async () => {
    await model('bracket'); const real = window.open; let asked = ''; window.open = (u) => { asked = u; return {}; }; await app.run('print'); await until(() => asked, 'no print window', 60000); window.open = real; const p = JSON.parse(localStorage.getItem('mydraftcad.print')); must(/print/.test(asked) && p.pages.length === 2 && p.pages.every((x) => x.svg.startsWith('<')), `${asked} ${p.pages?.length}`);
  },
  'a closed model asks before it is lost': async () => {
    await model('bracket'); solid.close(solid.now.id); await until(() => q('.dialog'), 'no question'); q('.dialog [data-x], .dialog [data-b=cancel]').click(); await wait(60); must(solid.docs.length === 1, 'closed all the same'); await model(); solid.state.changed = false; await solid.close(solid.now.id); must(!solid.docs.length && app.view !== 'model', app.view);
  },
  'in English no Korean is left': async () => {
    app.keep({ language: 'en' }); app.relabel(); app.run('clearlog'); q('#notice')?.remove(); await model('bracket'); await app.run('do3-solid.hole'); await wait(100); const h = document.body.innerText.match(/[^\n]*[가-힣][^\n]*/); must(!h, h?.[0]); solid.stop(true); await app.run('tab3-tools'); tidy('en tools');
    const fold = q('#left header .btn:last-child').getBoundingClientRect(); must(fold.right <= q('#left').getBoundingClientRect().right + 1, 'the left fold button is outside'); app.keep({ language: 'ko' }); app.relabel(); must(!errors(), errors());
  },
};
