// Pictures of products: the window, its settings, the finishes of bodies and the saved picture.
const { solid } = app;
const made = () => until(() => solid.state && !solid.engine.busy && !q('#wait3:not([hidden])'), 'the engine is still at work', 90000);
const model = async (id = '') => { q('.menu')?.remove(); q('.dialog [data-x]')?.click(); for (const d of [...solid.docs]) { d.state.changed = false; await solid.close(d.id, true); } await app.run(id ? `start3-${id}` : 'new3'); await made(); await wait(450); };
const act = async (id, params) => { const r = await solid.act(id, params, true); must(r, `${id}: ${q('#log').lastElementChild?.textContent}`); return r; };
const errors = () => all('#log .bad').map((e) => e.textContent).join(' | ');
const box = () => q('[data-dialog=render]');
const fill = (k, v) => { const t = q(`[data-dialog=render] [data-r=${k}]`); if (t.type === 'checkbox') t.checked = v; else t.value = v; t.dispatchEvent(new Event('input', { bubbles: true })); };
const done = () => until(() => { must(box().dataset.state !== 'broken', box().textContent); return box().dataset.state === 'done' && !q('.render3-foot progress')?.matches('[value="0"]'); }, 'the picture does not get done', 60000);
/** The mean colour of a small square; places from 0 to 1. */
const seen = (x, y) => { const c = q('.render3-page canvas'); const d = c.getContext('2d').getImageData(Math.round(c.width * x) - 6, Math.round(c.height * y) - 6, 12, 12).data; const s = [0, 0, 0, 0]; d.forEach((v, i) => { s[i % 4] += v; }); return s.map((v) => v / 144); };
/** Opened small and quick, so that a test does not wait for beauty. */
const open = async (more = {}) => { q('.dialog [data-x]')?.click(); app.keep({ render3: { size: '1280x720', rounds: 16, ...more } }); app.run('render3'); await until(() => box(), 'no window'); await done(); };

const checks = {
  'a product is rendered with light and shadow': async () => {
    q('.dialog .btn')?.click(); await model(); must(q('[data-act=render3]').disabled, 'nothing to render, but the button works'); await app.run('render3'); must(!box(), 'a window for nothing');
    await act('solid.box', { length: 40, width: 40, height: 40, operation: 'new' }); await act('appearance.assign', { bodies: [solid.state.bodies[0].name], color: '#d02020', opacity: 1 }); solid.view.turn('home'); solid.view.fit(); await wait(500);
    await open(); const c = q('.render3-page canvas'); must(c.width === 1280 && c.height === 720, `${c.width} × ${c.height}`);
    const [body, back] = [seen(0.5, 0.5), seen(0.03, 0.05)]; must(body[0] > body[1] * 1.8 && body[3] === 255, `body ${body}`); must(Math.min(...back.slice(0, 3)) > 225, `backdrop ${back}`); must(!errors(), errors());
  },
  'the settings of a rendering change the picture': async () => {
    const before = seen(0.03, 0.05); fill('top', '#203040'); await done(); const dark = seen(0.03, 0.05); must(dark[0] < before[0] - 100 && dark[2] > dark[0], `${dark}`);
    fill('empty', true); await done(); must(seen(0.03, 0.05)[3] < 12 && seen(0.5, 0.5)[3] === 255, `not clear: ${seen(0.03, 0.05)}`); fill('empty', false); fill('size', '1200x1200'); await done(); const c = q('.render3-page canvas'); must(c.width === 1200 && c.height === 1200, 'size');
    const r = q('.render3-page').getBoundingClientRect(); must(close(r.width / r.height, 1, 0.02), `the page is ${r.width} × ${r.height}`); fill('rounds', '64'); must(box().dataset.state === 'busy', 'better quality is not made'); await done(); must(app.s.render3.rounds === 64 && app.s.render3.top === '#203040', 'settings are not kept');
    press('[data-dialog=render] [data-b=again]'); fill('rounds', '16'); fill('size', '1280x720'); await done(); must(seen(0.03, 0.05)[0] > 225, 'the first values do not come back');
  },
  'a rendering is turned with the mouse and saved': async () => {
    const c = q('.render3-page canvas'); const was = { ...solid.view.cam }; const before = c.toDataURL(); c.setPointerCapture = () => {}; const go = (type, x) => c.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: 300 }));
    go('pointerdown', 300); go('pointermove', 420); await wait(60); must(c.width < 600, 'no quick picture while turning'); go('pointerup', 420); await until(() => c.width === 1280, 'the full size does not come back'); await done(); must(c.toDataURL() !== before, 'not turned'); must(solid.view.cam.yaw === was.yaw, 'the model itself was turned');
    const got = []; const real = app.save; app.save = async (name, data, type) => { got.push([name, data, type]); return name; }; try { press('[data-dialog=render] [data-b=save]'); await until(() => got.length, 'not saved', 8000); } finally { app.save = real; }
    const [[name, blob]] = got; const image = await createImageBitmap(blob); must(/\.png$/.test(name) && image.width === 1280 && box(), `${name} ${image.width}`); press('[data-dialog=render] [data-b=close]'); await wait(50); must(!box(), 'still open');
  },
  'a body gets a finish and keeps it': async () => {
    const i = solid.view.items.find((x) => x?.type === 'face'); solid.picked = [{ type: 'body', body: i.body, name: i.body }]; solid.view.choose(solid.picked); solid.right(); const pick = () => q('[data-own3=finish]'); await until(pick, 'no finish among the properties'); must(pick().value === '', pick().value);
    pick().value = 'polished'; pick().dispatchEvent(new Event('change', { bubbles: true })); await made(); await until(() => solid.now.scene.bodies[0].finish, 'the finish does not arrive'); const f = solid.now.scene.bodies[0].finish; must(f.metallic === 1 && f.roughness < 0.1, JSON.stringify(f));
    await until(() => pick()?.value === 'polished', `the list shows ${pick()?.value}`); await open({ top: '#ffffff', low: '#ffffff' }); const [r, , b] = seen(0.5, 0.5); must(r > b, 'the colour of the metal is gone'); press('[data-dialog=render] [data-b=close]');
    press('[data-act=undo]'); await wait(80); await made(); must(!solid.now.scene.bodies[0].finish, 'undo'); must(!errors(), errors());
  },
  'a mechanism is rendered as it stands while it moves': async () => {
    const picture = async () => { await open(); const c = q('.render3-page canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; press('[data-dialog=render] [data-b=close]'); await wait(50); return d; };
    /** How many pixels differ clearly. */
    const apart = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 60) n += 1; return n; };
    await model('crank'); solid.player.rest(); solid.view.pose(null); const rest = await picture(); const { bodies } = solid.now.scene; solid.now.scene.bodies = []; const empty = await picture(); solid.now.scene.bodies = bodies; must(apart(rest, empty) > 5000, 'nothing to see at rest');
    await solid.player.to(0); must(solid.view.poses?.size, 'no poses'); const first = await picture(); must(apart(first, empty) > 5000, 'a moving model is not in the picture');
    await solid.player.to(0.3); const later = await picture(); must(apart(later, empty) > 5000 && apart(later, first) > 1000, `it does not stand elsewhere: ${apart(later, first)}`); must(!errors(), errors()); solid.player.rest();
  },
};
