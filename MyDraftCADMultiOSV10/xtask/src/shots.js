// The pictures of doc/ (cargo xtask shots): each scene starts from an empty page, brings the real
// program into a state by its own buttons, and may name the window to cut the picture to.
const ko = document.documentElement.lang === 'ko';
const T = (k, e) => (ko ? k : e);
const lesson = async (n) => {
  await blank(); app.teach(0); await wait(80);
  for (let i = 0; i < n; i++) { press('[data-t=make]'); await wait(40); if (i < n - 1) press('[data-t=next]'); await wait(40); }
  view.box(...(n === 10 ? [[-75, -110], [235, 165]] : n === 9 ? [[-24, -72], [190, 112]] : [[-24, -26], [190, 118]])); await wait(120);
};
/** What the tutorial makes, for the window at the start: nothing but the finished drawing. */
const result = async () => {
  await lesson(9); app.tutorial.stop(); app.keep({ rulers: false, scaleBar: false, grid: false, left: false, right: false, bottom: false }); app.arrange(); view.zero = () => {}; await wait(120); view.box([-20, -28], [190, 112]); await wait(200);
  const v = q('#view').getBoundingClientRect(); const o = document.createElement('div'); o.id = 'cut'; o.style.cssText = `position:fixed;pointer-events:none;left:${v.left + (v.width - 1000) / 2}px;top:${v.top + (v.height - 600) / 2}px;width:1000px;height:600px`; document.body.append(o); return '#cut';
};
/** A window of its own, shown over the whole page. */
const windowed = async (src) => { const f = document.createElement('iframe'); f.dataset.dialog = 'window'; f.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:99;border:0'; f.src = src; document.body.append(f); await new Promise((r) => { f.onload = r; }); for (let i = 0; i < 200 && !f.contentWindow.__ready; i++) await wait(50); await wait(300); return f; };
const printed = async () => { const real = window.open; window.open = () => ({}); app.run('print'); await wait(100); window.open = real; return windowed('print.html'); };
const { solid } = app;
/** A 3D model of the start page, or an empty one. */
const model = async (id = '') => { await app.run(id ? `start3-${id}` : 'new3'); await until(() => solid.state && !q('#wait3:not([hidden])'), 'no model', 90000); await wait(500); };
/** Only the model, for its button on the start page. */
const portrait = async (id) => {
  await model(id); app.keep({ grid3: !id, left: false, right: false, bottom: false }); app.arrange(); solid.dress(); q('#cube3').style.display = q('#play3').style.display = 'none'; await wait(200); solid.player.rest(); solid.view.size(); solid.view.fit(solid.player.study ? (await solid.player.frames()).box : undefined); solid.view.cam.far *= 1.02; solid.view.draw(); await wait(400);
  const v = q('#view3').getBoundingClientRect(); const h = Math.min(v.height, v.width / 1.45) * 0.86; const w = h * 1.45;
  const o = document.createElement('div'); o.id = 'cut'; o.style.cssText = `position:fixed;pointer-events:none;left:${v.left + (v.width - w) / 2}px;top:${v.top + (v.height - h) / 2}px;width:${w}px;height:${h}px`; document.body.append(o); return '#cut';
};
/** Its motion in 48 pictures, eight in a row (src/styles.css .film). */
const film = async (t) => {
  await portrait(t.id); const cut = q('#cut').getBoundingClientRect(); const v = solid.view.canvas.getBoundingClientRect(); const k = solid.view.canvas.width / v.width;
  const c = document.createElement('canvas'); c.width = 8 * 320; c.height = 6 * 220; c.id = 'cut'; c.style.cssText = 'position:fixed;left:0;top:0;width:1280px;height:660px;z-index:99'; const g = c.getContext('2d');
  for (let i = 0; i < 48; i++) { solid.player.at = (i / 48) * t.film; solid.player.show(); solid.view.paintNow(); g.drawImage(solid.view.canvas, (cut.x - v.x) * k, (cut.y - v.y) * k, cut.width * k, cut.height * k, (i % 8) * 320, Math.floor(i / 8) * 220, 320, 220); }
  q('#cut').remove(); document.body.append(c); await wait(200); return '#cut';
};
const { STARTS } = await import('/src/solid/starts.js');
const { EXAMPLE } = await import('/src/ai/design.js');
/** A made-up AI: the pictures show what the program does, not what one model happens to say. */
const answering = (...answers) => {
  const real = window.fetch;
  window.fetch = async (u, o) => {
    if (!String(u).startsWith('http://127.0.0.1:11434')) return real(u, o);
    if (!o?.body) return new Response(JSON.stringify({ models: [{ name: 'qwen3-coder:30b' }, { name: 'gpt-oss:20b' }] }));
    return new Response(`${JSON.stringify({ message: { content: answers.shift() }, done: true, done_reason: 'stop' })}\n`);
  };
  app.keep({ models: [{ id: 'ma', kind: 'ollama', name: T('이 컴퓨터', 'This computer'), url: 'http://127.0.0.1:11434', key: '', model: 'qwen3-coder:30b' }, { id: 'mb', kind: 'anthropic', name: 'Anthropic', url: 'https://api.anthropic.com', key: 'x', model: 'claude-opus-5-6' }], model: 'ma' });
};
const wished = async (words) => { app.run('ai'); await wait(80); const i = q('#wish'); type(i, words); i.focus(); key('Enter'); await until(() => q('#talk .turn') && !q('#talk .now'), 'the AI does not answer', 90000); await wait(500); };
const block = (say, lines) => `${say}\n\u0060\u0060\u0060design\n${lines.join('\n')}\n\u0060\u0060\u0060`;
const scenes = {
  aistart: async () => { answering(); app.home(); press('[data-act=aiidea-0]'); q('[data-card=ai]').scrollIntoView({ block: 'center' }); document.activeElement.blur(); await wait(900); return '[data-card=ai]'; },
  aisettings: async () => { answering(); app.home(); await app.run('settings-ai'); await wait(150); press('.ai-test'); await wait(400); document.activeElement.blur(); return '[data-dialog=settings]'; },
  aidrawing: async () => { answering(block(T('100 × 100 mm 플랜지입니다. 가운데 지름 40 구멍과 지름 11 볼트 구멍 네 개를 그리고 치수를 넣었습니다.', 'A flange of 100 × 100 mm with a bore of 40 and four bolt holes of 11, with its dimensions.'), EXAMPLE)); await blank(); await wished(T('100 mm 정사각 플랜지, 가운데 구멍 40, 볼트 구멍 네 개', 'A square flange of 100 mm, a bore of 40 and four bolt holes')); view.fit(); await wait(200); },
  aimodel: async () => { answering(block(T('문틀과 문짝을 만들고 경첩으로 이었습니다. 문은 110도까지 열렸다가 닫힙니다.', 'A frame and a door on a hinge. The door opens to 110 degrees and closes again.'), STARTS.find((s) => s.id === 'door').steps().map(([c, p]) => `${c} ${JSON.stringify(p)}`))); await model(); await wished(T('경첩으로 열리는 문을 움직임까지', 'A door that opens on its hinge, with the movement')); await solid.player.to(0.3); await wait(500); },
  start: async () => { app.home(); await wait(900); },
  examples: async () => { app.home(); q('[data-card=examples]').scrollIntoView(); await wait(900); },
  backdrop: async () => { app.home(); q('[data-card=scene]').scrollIntoView({ block: 'end' }); await wait(700); },
  startsettings: async () => { app.home(); app.run('settings-home'); await wait(150); document.activeElement.blur(); return '[data-dialog=settings]'; },
  welcome: async () => { app.keep({ tutorial: true, lessons: [] }); app.home(); app.welcome(); await wait(700); },
  result,
  lesson1: () => lesson(1), lesson2: () => lesson(2), lesson3: () => lesson(3), lesson4: () => lesson(4), lesson5: () => lesson(5), lesson6: () => lesson(6), lesson7: () => lesson(7), lesson8: () => lesson(8), lesson9: () => lesson(9), lesson10: () => lesson(10),
  window: async () => { await sample('flange'); await wait(300); },
  drawing: async () => { await blank(); app.start('line'); click([0, 0]); click([60, 0]); hover([60.4, 40.3]); await wait(150); },
  snapping: async () => { await blank(); enter('ci; 40,30; 20'); enter('li; 0,0; 90,60', ''); app.start('line'); click([10, 50]); hover([40.5, 30.4]); await wait(150); },
  snapmenu: async () => { await blank(); app.snapMenu({ x: 560, y: 380 }); await wait(80); },
  selecting: async () => { await sample('bracket'); app.run('select-none'); view.box([-10, -20], [130, 100]); const a = at([-6, 92]); const b = at([84, -6]); send('pointermove', a, { buttons: 0 }); send('pointerdown', a); send('pointermove', { clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 }); send('pointermove', b); await wait(150); },
  properties: async () => { await sample('flange'); ask('choose', { ids: [shapes().find((e) => e.shape.kind === 'circle').id] }); app.refresh(true); await wait(150); },
  modify: async () => { await blank(); enter('rec; 0,0; 60,40', 'k', 'ci; 30,20; 8', 'k'); app.run('select-all'); app.start('rotate'); type('[data-opt=angle]', 30); type('[data-opt=keep]', true); type('[data-opt=copies]', 3); hover([30, 20]); await wait(150); },
  hatching: async () => { await sample('front'); app.start('hatch'); app.run('pattern'); await wait(200); return '[data-dialog=pattern]'; },
  dimensions: async () => { await sample('shaft'); view.box([-20, -62], [285, 62]); await wait(150); },
  dimsettings: async () => { await sample('shaft'); app.run('drawing-dims'); await wait(120); return '[data-dialog=drawing]'; },
  layers: async () => { await sample('house'); app.run('tab-layers'); await wait(150); },
  layerform: async () => { await sample('house'); app.run('layer_edit-axes'); await sample('house'); app.run('layer_edit-walls'); await wait(120); return '[data-dialog=layer]'; },
  parts: async () => { await sample('flange'); app.keep({ openParts: ['gears'], recentParts: ['hexbolt_m8x40', 'spring'].filter((i) => app.library.of.has(i)) }); app.run('tab-library'); q('[data-kind=gears]').scrollIntoView(); q('#left .scroll').scrollTop -= 90; await wait(700); },
  blocks: async () => { await sample('house'); for (const id of ['bed2', 'desk', 'round']) { await app.part(id); await wait(30); } app.start(''); app.run('tab-blocks'); await wait(300); },
  typing: async () => { await blank(); enter('rec; 0,0; 100,60', 'k', 'ci; 50,30; 20', 'k', 'x=12.5', 'cal', '2*pi*x', 'sqrt(3^2+4^2)', 'cal', 'li; 0,0; @50<30; @20,0', ''); app.view2d.fit(); await wait(150); },
  own: async () => { await blank(); app.keep({ words: { [T('선분', 'seg')]: 'line', gu: 'fillet' }, hot: { 'Alt+L': 'tool-line', 'Alt+C': 'tool-circle' }, mine: ['line', 'circle', 'trim', 'fillet'] }); app.tools(); app.run('own'); await wait(150); return '[data-dialog=own]'; },
  exportcad: async () => { await sample('flange'); app.run('export-cad'); await wait(150); return '[data-dialog=cad]'; },
  machine: async () => { await sample('flange'); app.run('export-machine'); await wait(150); return '[data-dialog=machine]'; },
  commands: async () => { await blank(); app.run('commands'); await wait(150); return '[data-dialog=commands]'; },
  measuring: async () => { await sample('bracket'); app.start('info_distance'); click([0, 0]); click([120, 14]); await wait(200); },
  paper: async () => { await sample('house'); app.run('page'); await wait(150); return '[data-dialog=page]'; },
  onpaper: async () => { await sample('house'); app.keep({ paper: true, widths: true }); view.fit(); app.bar(); await wait(200); },
  settings: async () => { app.home(); app.run('settings'); await wait(150); return '[data-dialog=settings]'; },
  viewsettings: async () => { app.home(); app.run('settings-view'); await wait(150); return '[data-dialog=settings]'; },
  printing: async () => { await sample('house'); await printed(); },
  printguide: async () => {
    localStorage.setItem('mydraftcad.print', JSON.stringify({ title: '', document: 'tutorial', size: 100, language: T('ko', 'en'), theme: 'light' }));
    const f = await windowed('print.html'); const t = q('[data-k=together]', f.contentDocument); t.value = 2; t.dispatchEvent(new Event('input', { bubbles: true })); q('[data-act=zoom-page]', f.contentDocument).click(); await wait(900); localStorage.removeItem('mydraftcad.print.setup.text');
  },
  dark: async () => { app.keep({ theme: 'midnight' }); app.theme(); await sample('motor'); await wait(300); },
  solidwindow: async () => { await model('bracket'); },
  solidsketch: async () => { await model(); await solid.act('sketch.create', { plane: 'XY' }, true); await solid.act('sketch.rectangle.two_point', { p0: [0, 0], p1: [60, 40] }, true); await solid.act('sketch.circle.center', { center: [30, 20], radius: 9 }, true); await solid.act('sketch.dimension', { entities: ['l1'], text_at: [30, -9] }, true); await solid.act('sketch.dimension', { entities: ['c1'], text_at: [44, 30] }, true); solid.view.fit(); await wait(400); },
  solidextrude: async () => { await model(); for (const [id, p] of [['sketch.create', { plane: 'XY' }], ['sketch.rectangle.two_point', { p0: [0, 0], p1: [60, 40] }], ['sketch.circle.center', { center: [30, 20], radius: 9 }], ['sketch.finish', {}]]) await solid.act(id, p, true); await app.run('do3-solid.extrude'); const i = solid.view.items.find((x) => x?.type === 'profile'); solid.form.pick(i, { point: [5, 5, 0] }); solid.view.fit(); await wait(700); },
  solidfillet: async () => { await model('housing'); await app.run('do3-solid.chamfer'); solid.form.pick(solid.view.items.find((x) => x?.type === 'edge' && x.point[2] > 27.9), {}); await wait(900); },
  solidchange: async () => { await model('bracket'); await app.run('change3-2'); await wait(700); },
  solidbody: async () => { await model('mug'); const b = solid.state.bodies[0].name; solid.picked = [{ type: 'body', body: b, name: b }]; solid.view.choose(solid.picked); solid.right(); await wait(900); },
  solidvalues: async () => { await model(); const w = T('너비', 'width'); for (const [name, expression] of [[w, '60 mm'], [T('두께', 'thickness'), `${w} / 5`]]) await solid.act('parameters.add', { name, expression, comment: '' }, true); await solid.act('solid.box', { length: w, width: `${w} * 2 / 3`, height: T('두께', 'thickness'), operation: 'new' }, true); await app.run('tab3-values'); solid.view.fit(); await wait(700); },
  solidmotion: async () => { await model('crank'); await app.run('tab3-parts'); await solid.player.to(0.18); await wait(500); },
  solidexplode: async () => { await model('crank'); await app.run('do3-explode.create'); await wait(200); await solid.finish(); await until(() => solid.player.study?.view && solid.player.on, 'does not come apart'); await solid.player.to(0.45); await wait(500); },
  solidsection: async () => { await model('housing'); await app.run('do3-inspect.section'); await wait(500); },
  solidzebra: async () => { await model('vase'); await app.run('do3-inspect.zebra'); await wait(500); },
  render: async () => {
    app.keep({ render3: { size: '1920x1080', rounds: 64 } }); await model('housing'); await solid.act('appearance.assign', { bodies: [solid.state.bodies[0].name], color: '#c4c9d0', opacity: 1, pbr: { metallic: 1, roughness: 0.32, dielectric_ior: 1.5 } }, true);
    await solid.act('solid.sphere', { center: [66, 74, 12], diameter: 24, operation: 'new' }, true); await solid.act('appearance.assign', { bodies: [solid.state.bodies[1].name], color: '#d8392b', opacity: 1, pbr: { metallic: 0, roughness: 0.22, dielectric_ior: 1.5 } }, true);
    await solid.act('solid.cylinder', { base: [104, 18, 0], diameter: 26, height: 30, axis: 'Z', operation: 'new' }, true); await solid.act('appearance.assign', { bodies: [solid.state.bodies[2].name], color: '#bfe3ee', opacity: 0.12 }, true);
    solid.view.turn('home'); solid.view.fit(); await wait(900); app.run('render3'); await until(() => q('[data-dialog=render]')?.dataset.state === 'done', 'no picture', 90000); document.activeElement.blur(); await wait(200); return '[data-dialog=render]';
  },
  linksettings: async () => {
    app.home(); await app.run('settings-link'); await wait(150); const { links } = await import('/src/ai/remote.js'); const about = { cursor: true, claude: false, code: 'claude mcp add mydraftcad -- "C:\\Program Files\\MyDraftCAD\\MyDraftCAD.exe" --mcp' };
    q('[data-dialog=settings] .sets').innerHTML = links({ link: true }, about).html(); await wait(100); document.activeElement.blur(); return '[data-dialog=settings]';
  },
  solidparts: async () => { await sample('bracket'); app.run('to3'); await until(() => q('[data-dialog=to3]'), 'no window'); press('[data-dialog=to3] [data-b=ok]'); await until(() => app.view === 'model' && solid.state?.bodies.length === 1 && !q('#wait3')?.textContent && !solid.engine.busy, 'no model'); await wait(700); q('#notice')?.remove(); },
  solidsheet: async () => { await model('bracket'); app.run('to2'); await wait(200); press('[data-dialog=to2] [data-b=ok]'); await until(() => app.view === 'draw', 'no drawing'); await wait(600); },
  solidcommands: async () => { await model('bracket'); await app.run('commands3'); await wait(300); return '[data-dialog=commands3]'; },
  soliddark: async () => { app.keep({ theme: 'midnight' }); app.theme(); await model('flange'); await wait(400); },
};
for (const t of STARTS) { scenes[`model_${t.id || 'empty'}`] = () => portrait(t.id); if (t.film) scenes[`film_${t.id}`] = () => film(t); }
