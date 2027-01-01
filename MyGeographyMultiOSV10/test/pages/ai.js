// The AI connection: each kind of service as it speaks, its plan built in 3D, and what goes wrong.
const ai = await import('/src/ai.js');
const { ask: ask2 } = await import('/src/engine.js');
const real = window.fetch;
let asked = []; let reply = () => ({});
window.fetch = async (url, o = {}) => { if (!String(url).startsWith('http://ai.test')) return real(url, o); const q = { path: String(url).slice(14), method: o.method, headers: o.headers, body: o.body && JSON.parse(o.body) }; asked.push(q); const r = await reply(q, o); return new Response(JSON.stringify(r.body ?? r), { status: r.status ?? 200 }); };
const PLAN = { name: '시험 섬', summary: '섬과 등대를 만들었습니다.', place: '', lon: 0, lat: 0, width_km: 6, height_km: 6, ground: 'sea', map: 'satellite', surface: 'map', exaggeration: 1, contours: true, water_level_m: 0, month_day: '10-20', time: '17:00', camera_turn: 30, camera_tilt: 30, camera_distance: 1, relief: [{ name: '산', kind: 'crater', east_m: 0, north_m: 0, radius_m: 2000, height_m: 600, length_m: 0, turn_deg: 0, roughness: 0.3 }], buildings: [{ name: '등대', shape: 'round', east_m: 1200, north_m: 0, width_m: 30, depth_m: 30, height_m: 60, base_m: 0, turn_deg: 0, taper: 0.7, color: '#ffffff' }, { name: '밖', shape: 'box', east_m: 90000, north_m: 0, width_m: 30, depth_m: 30, height_m: 60, base_m: 0, turn_deg: 0, taper: 1, color: '#ffffff' }], marks: [] };
const claude = (t) => ({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: t }] });
const openai = (t) => ({ choices: [{ finish_reason: 'stop', message: { content: t } }] });
const SAY = { ollama: (t) => ({ message: { content: t } }), anthropic: claude, openai, gemini: (t) => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: t }] } }] }), compatible: openai, xai: openai };
const use = (kind, model = 'm1') => { const m = { id: kind, kind, name: kind, url: 'http://ai.test', key: 'secret', model }; app.keep({ models: [m], model: kind }); app.bar(); asked = []; return m; };
const wish = async (words, { refine = false } = {}) => { app.run('ai'); await until(() => q('[data-dialog=wish]'), 'no window'); type('[data-wish]', words); if (refine) type('[data-refine]', true); press('[data-dialog=wish] [data-b=go]'); await wait(50); };
const gone = () => until(() => !q('[data-dialog=wish]') || !q('[data-error]').hidden, 'the window stays');
const checks = {
  'every service is asked in its own way': async () => {
    for (const kind of ['ollama', 'anthropic', 'openai', 'gemini', 'compatible', 'xai']) {
      const m = use(kind, kind === 'anthropic' ? 'claude-opus-5-6' : 'm1'); reply = () => SAY[kind](JSON.stringify(PLAN)); const p = await ai.plan(m, '섬', null); must(p.name === '시험 섬' && p.buildings.length === 1 && p.left === 1, `${kind}: ${JSON.stringify(p).slice(0, 100)}`);
      const { path, headers: h, body: b } = asked[0]; must(JSON.stringify(b).includes('섬'), `${kind}: the wish is missing`);
      if (kind === 'ollama') must(path === '/api/chat' && b.format.type === 'object' && !b.stream, path);
      if (kind === 'anthropic') must(path === '/v1/messages' && h['x-api-key'] === 'secret' && h['anthropic-version'] && b.output_config.format.type === 'json_schema' && b.fallbacks === 'default' && !('temperature' in b), JSON.stringify(h));
      if (kind === 'openai' || kind === 'xai') must(path === '/chat/completions' && h.authorization === 'Bearer secret' && b.response_format.json_schema.strict, path);
      if (kind === 'gemini') must(path === '/models/m1:generateContent' && h['x-goog-api-key'] === 'secret', path);
    }
    const m = use('anthropic', 'claude-haiku-4-5'); reply = () => claude(JSON.stringify(PLAN)); await ai.plan(m, '섬', null); must(!('fallbacks' in asked[0].body) && !('effort' in asked[0].body.output_config), 'a small model is asked for too much');
  },
  'a server that knows no forms is asked again more simply': async () => {
    const m = use('compatible'); reply = (q2) => (q2.body.response_format ? { status: 400, body: { error: { message: 'response_format is not supported' } } } : openai(`<think>…</think>\n${JSON.stringify(PLAN)}`)); const p = await ai.plan(m, '섬', null); must(asked.length === 3 && p.name === '시험 섬', `${asked.length} questions`); must(asked[2].body.messages[0].content.includes('JSON Schema'), 'the form is not told');
  },
  'what goes wrong is said in words': async () => {
    const m = use('anthropic', 'claude-opus-5-6'); const why = async (r, words) => { reply = r; asked = []; let e; try { await ai.plan(m, '섬', null); } catch (x) { e = x; } must(e && words.test(e.message), `${words}: ${e?.message}`); };
    await why(() => ({ status: 401, body: {} }), /키가/); await why(() => ({ status: 429, body: {} }), /한도/); await why(() => ({ stop_reason: 'refusal', content: [] }), /답하지 않았/); await why(() => ({ stop_reason: 'max_tokens', content: [] }), /끊겼/); await why(() => ({ stop_reason: 'schema_enforcement_failed', content: [] }), /답하지 않았/); must(asked.length === 2, 'not asked again'); await why(() => { throw new TypeError('x'); }, /연결할 수 없/);
    reply = () => claude('I cannot.'); app.saved = true; await land(); await wish('섬'); await gone(); must(/계획이 없/.test(q('[data-error]').textContent), q('[data-error]').textContent); must(app.doc.name === 'test', 'the map was touched'); press('[data-dialog=wish] [data-x]'); await wait(60); if (q('[data-dialog=unsaved]')) await ok('unsaved', 'drop');
  },
  'a wish becomes land and a building': async () => {
    app.saved = true; app.home(); use('ollama'); reply = () => SAY.ollama(JSON.stringify(PLAN)); await wish('가상의 섬'); await gone(); await made(); const { doc } = app; must(doc.name === '시험 섬' && doc.ground === 'sea' && doc.date.endsWith('10-20') && doc.minutes === 1020 && doc.look.contours && doc.look.mode === 'height', JSON.stringify(doc).slice(0, 300));
    const l = app.scene.land; must(l.max > 300 && l.min < -20, `${l.min} to ${l.max}`); must(app.v3.heightAt(0, 0) < l.max - 80, 'no crater'); must(app.scene.houses === 1, `${app.scene.houses} houses`); must(!app.saved, 'it counts as saved'); must(app.v3.painter.g.getError() === 0, 'a WebGL error');
    must(app.log.some((x) => x.text.includes('섬과 등대')) && app.log.some((x) => x.text.includes('벗어난 건물 1')), 'the log is silent');
  },
  'the present map is changed and can be undone': async () => {
    const was = app.doc.buildings.length; const cam = app.v3.camera.turn; reply = (q2) => { const now = JSON.parse(q2.body.messages[1].content.split('\n')[1]); must(now.buildings[0].name === '등대' && Math.abs(now.buildings[0].east_m - 1200) < 1, 'the map was not told'); return SAY.ollama(JSON.stringify({ ...now, buildings: [...now.buildings, { ...PLAN.buildings[0], name: '집', east_m: -1300 }], summary: '' })); };
    await wish('집도 한 채', { refine: true }); await gone(); await made(); await until(() => app.scene.houses === 2, `${app.scene.houses} houses`); must(app.doc.buildings.length === was + 1 && app.v3.camera.turn === cam, 'not added'); key('z', { ctrlKey: true }); await until(() => app.scene.houses === 1, 'not undone'); must(app.doc.buildings.length === 1, 'not undone');
  },
  'a real place is looked up, not believed': async () => {
    app.saved = true; reply = () => SAY.ollama(JSON.stringify({ ...PLAN, place: '시험산', lon: 127.3, lat: 37.4, ground: 'real', width_km: 5, height_km: 5, relief: [], marks: [{ name: '시험산', lon: 127.4, lat: 37.4 }], buildings: [{ ...PLAN.buildings[0], east_m: 0, height_m: 200 }] })); await wish('시험산'); await gone(); await made(); await until(() => app.scene.houses > 20, `${app.scene.houses} houses`);
    close(app.doc.region.lon, 127.5, 1e-6, 'longitude'); must(app.doc.marks.length === 1 && Math.abs(app.doc.marks[0].lon - 127.5) < 1e-6, 'the mark is elsewhere'); must(app.scene.tall >= 200, `tallest ${app.scene.tall}`); close(app.v3.heightAt(0, 0), truth1(127.5, 37.5), 3, 'height');
  },
  'a sunrise planned in the dark gets its sun': async () => {
    app.saved = true; use('ollama'); reply = () => SAY.ollama(JSON.stringify({ ...PLAN, time: '05:40', month_day: '10-20' })); await wish('섬의 해돋이'); await gone(); await made(); must(app.sun.altitude > 2 && app.sun.altitude < 9, `the sun stands at ${app.sun.altitude}`);
    app.saved = true; reply = () => SAY.ollama(JSON.stringify({ ...PLAN, time: '22:00' })); await wish('섬의 밤'); await gone(); must(app.doc.minutes === 1320, 'the night was taken away');
  },
  'without an AI the rules answer': async () => {
    app.saved = true; app.keep({ model: '' }); app.bar(); must(/AI 없음/.test(q('[data-act=models]').textContent), 'not shown'); await wish('시험산을 겨울 아침에 높이 2배로'); must(!asked.some((x) => x.body?.messages?.some?.((m) => m.content.includes('겨울'))), 'an AI was asked'); await gone(); await made(); must(app.doc.date.endsWith('12-21') && app.doc.minutes === 510 && app.doc.look.up === 2 && Math.abs(app.doc.region.lon - 127.5) < 1e-6, JSON.stringify(app.doc.region));
    app.saved = true; await wish('만들어 줘'); await gone(); must(/어느 곳/.test(q('[data-error]').textContent), q('[data-error]').textContent); press('[data-dialog=wish] [data-b=cancel]'); await wait(50);
  },
  'the toolbar fits the narrowest window': async () => {
    await land(); const bar = q('#bar'); const was = bar.style.width;
    for (const w of [1440, 1280, 1160, 1080, 1010]) { bar.style.width = `${w}px`; app.fitBar(); const last = [...bar.children].filter((x) => x.offsetWidth && !x.matches('.grow')).at(-1).getBoundingClientRect(); must(last.right <= w - 3, `${Math.round(last.right)} at ${w}`); if (w >= 1280) must(q('[data-act=models] span').offsetWidth > 15, `no name at ${w}`); }
    bar.style.width = was; app.fitBar();
  },
  'the toolbar chooses between the models': async () => {
    await land(); const mk = (id, model) => ({ id, kind: 'ollama', name: id, url: 'http://ai.test', key: '', model }); app.keep({ models: [mk('a', 'gemma'), mk('b', 'llama'), mk('c', '')], model: 'a' }); app.bar(); must(q('[data-act=models]').textContent.includes('gemma'), 'not shown'); press('[data-act=models]'); const b = all('.menu button'); must(b.length === 4, `${b.length} entries: one that is not set up is offered`); b[1].click(); await wait(40); must(q('[data-act=models] span').offsetWidth > 15 && q('[data-act=models]').title.includes('llama'), 'the name is not to be seen'); must(app.model.id === 'b' && q('[data-act=models]').textContent.includes('llama'), 'not chosen'); tidy('bar');
  },
  'a connection is set up, tested and used': async () => {
    app.keep({ models: [], model: '' }); app.run('settings-ai'); await until(() => q('[data-dialog=settings]'), 'no window'); press('[data-more]'); type('[data-f=kind]', 'openai'); await wait(30); must(q('[data-f=url]').value.includes('openai'), 'the address stays'); type('[data-f=url]', 'http://ai.test'); type('[data-f=key]', 'secret'); reply = () => ({ data: [{ id: 'big' }, { id: 'small' }] }); press('[data-test]'); await until(() => /2개/.test(q('[data-r]')?.textContent), 'no answer'); must(q('[data-f=model]').value === 'big' && q('[data-dialog=settings] .ai-list small').textContent === 'big', 'no model');
    reply = () => ({ status: 401, body: {} }); press('[data-test]'); await until(() => /키가/.test(q('[data-r]')?.textContent), 'the wrong key is not told'); const box = q('[data-dialog=settings] .sets'); must(box.scrollHeight <= box.clientHeight + 1 && box.scrollWidth <= box.clientWidth + 1, 'cut off');
    const edge = all('.ai-one .set > :is(select, input)').map((e) => e.getBoundingClientRect()); must(new Set(edge.map((r) => Math.round(r.left))).size === 1 && new Set(edge.map((r) => Math.round(r.right))).size === 1, 'the fields are not in line'); await ok('settings'); must(app.model?.model === 'big' && q('[data-act=models]').textContent.includes('big'), 'not in use');
  },
  'buildings and hills by hand': async () => {
    await land(); const n = app.scene.houses; app.spot = { lon: 127.501, lat: 37.501 }; app.run('raise-building'); await until(() => app.scene.houses > n - 5 && app.sel?.kind === 'building', 'not put up'); must(q('[data-item=h]').value === '120', 'no fields'); type('[data-item=h]', '333'); await until(() => app.scene.tall === 333, `${app.scene.tall}`); type('[data-item=shape]', 'hexagon'); await wait(200); must(app.doc.buildings[0].shape === 'hexagon', 'same shape'); tidy('right');
    app.pick(null); await tap([127.501, 37.501]); must(app.sel?.kind === 'building', 'a click does not find it'); app.run('delete'); await until(() => app.scene.tall < 333, 'it stays');
    const z = app.v3.heightAt(0, 0); app.spot = null; app.run('raise-relief'); await made(); must(app.v3.heightAt(0, 0) > z + 60, 'no hill'); type('[data-doc=ground]', 'flat'); await made(); must(app.scene.land.min > 1 && app.scene.land.min < 3, `${app.scene.land.min}`);
    app.save = (a, b) => { app.out = b; }; await app.keepFile(); const d = app.read(app.out); must(d.ground === 'flat' && d.relief.length === 1, 'not saved');
  },
  'walls are drawn and can be plain': async () => {
    await land({ map: 'esri-imagery' }); app.show('3d'); app.change((d) => { d.ground = 'flat'; d.buildings = [{ id: 'x', name: 'x', lon: 127.5, lat: 37.5, w: 90, d: 90, h: 120, from: 0, turn: 0, taper: 1, shape: 'box', color: '#c0c0c0' }]; }); await made(); app.v3.home({ turn: 0, tilt: 6, far: 0.1, z: 0.01 }); await wait(200);
    const seen = async () => { const c = await app.v3.picture(700, false); const d = c.getContext('2d').getImageData(c.width / 2 - 40, c.height / 2 - 40, 80, 60).data; const s = new Set(); for (let i = 0; i < d.length; i += 4) s.add(d[i] >> 2 << 12 | d[i + 1] >> 2 << 6 | d[i + 2] >> 2); return s.size; }; const a = await seen(); app.change((d) => { d.look.skin = false; }); await wait(100); const b = await seen(); must(a > b * 2 && a > 30, `${a} colours with walls, ${b} without`);
  },
};
const truth1 = (lon, lat) => { const r = Math.PI / 180; const s = Math.sin(lat * r); const x = (lon + 180) / 360 * 40075016; const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 40075016; return 500 + 260 * Math.sin(x / 2600) * Math.cos(y / 3100) + 130 * Math.sin(x / 900 + y / 1300) + 40 * Math.sin(x / 310) * Math.sin(y / 270); };
