// The globe, the countries on it, the atlas inside the program, and the way from there to an area in 3D.
const { onBall, sunAt } = await import('/src/globe.js'); const net = await import('/src/net.js'); const { ask } = await import('/src/engine.js'); const { PLACES, GROUPS } = await import('/src/places.js');
const ball = () => q('#globe canvas');
const on = (lon, lat) => { const r = ball().getBoundingClientRect(); const p = app.globe.toScreen(lon, lat); must(p, `${lon}, ${lat} is behind the earth`); return { clientX: r.left + p[0], clientY: r.top + p[1] }; };
const world = async (more = {}) => { app.saved = true; app.keep({ still: true, detail: 'fast' }); app.dress(); await app.opened(app.fresh(more)); app.globe.show(127, 30, 1.3e7, { at: true }); await wait(150); };
const pull = async (a, b) => { send(ball(), 'pointerdown', a); for (const t of [0.3, 0.7, 1]) send(ball(), 'pointermove', { clientX: a.clientX + (b.clientX - a.clientX) * t, clientY: a.clientY + (b.clientY - a.clientY) * t }); send(ball(), 'pointerup', b); await wait(60); };
const checks = {
  'a new map begins with the whole earth, without an area': async () => {
    await world(); must(app.view === 'globe' && q('#globe').offsetWidth && !q('#flat').offsetWidth && !q('#three').offsetWidth, 'not the globe'); must(!app.doc.picked && !app.flat.area && !app.globe.area && !app.making, 'an area nobody chose');
    must(q('#bar [data-act=make]').disabled, '3D can be made of nothing'); app.show('split'); await wait(80); must(q('#three .invite').offsetWidth && q('#three .invite [data-act=tool-area-new]'), 'nobody tells what to do'); app.show('globe'); must(app.globe.g.getError() === 0, 'a WebGL error'); must(/16,|km|mi/.test(q('#ratio').textContent), q('#ratio').textContent);
  },
  'places and points of the picture belong together': async () => {
    const g = app.globe; for (const far of [2.6, 0.8, 0.05, 0.002]) for (const [lon, lat] of [[127, 37], [-70, -45], [179.9, 10], [20, 80]]) { Object.assign(g.camera, { lon, lat, far }); g.frame(); for (const [x, y] of [[0.5, 0.5], [0.42, 0.56], [0.58, 0.47]]) { const p = g.toPlace(g.w * x, g.h * y); must(p, 'beside the earth'); const s = g.toScreen(p.lon, p.lat); close(s[0], g.w * x, 0.05, `x at ${far}`); close(s[1], g.h * y, 0.05, `y at ${far}`); } }
    g.show(127, 30, 1.3e7, { at: true }); must(g.toPlace(3, 3) === null && g.toScreen(-53, -30) === null, 'the far side is seen');
  },
  'a hand turns it, the wheel keeps the place under the mouse': async () => {
    const g = app.globe; const was = { ...g.camera }; const m = middle('#globe'); await pull(m, { clientX: m.clientX - 120, clientY: m.clientY + 50 }); must(g.camera.lon > was.lon + 10 && g.camera.lat > was.lat + 4, `${g.camera.lon}, ${g.camera.lat}`);
    const at = { clientX: m.clientX + 70, clientY: m.clientY - 40 }; const r = ball().getBoundingClientRect(); const p = [at.clientX - r.left, at.clientY - r.top]; const a = g.toPlace(...p); const far = g.camera.far; for (let i = 0; i < 6; i++) ball().dispatchEvent(new WheelEvent('wheel', { deltaY: -200, bubbles: true, cancelable: true, ...at })); const b = g.toPlace(...p); must(g.camera.far < far / 4, 'not closer'); close(b.lon, a.lon, 1, 'longitude'); close(b.lat, a.lat, 1, 'latitude');
    ball().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); must(g.camera.lon !== b.lon, 'no keys'); g.show(127, 30, 1.3e7, { at: true });
  },
  'a click tells the country and draws its border': async () => {
    await tap(on(127.8, 36.4), ball()); must(app.country?.a3 === 'KOR' && app.globe.country === app.country.id && app.flat.outline.points.length > 100, `${app.country?.en}`); const t = q('#right').textContent; for (const w of ['대한민국', '서울', '아시아', '인구', '넓이']) must(t.includes(w), `${w} is missing`); await wait(60); must(app.globe.lines.one?.n > 50 && app.globe.g.getError() === 0, 'no border');
    await tap(on(103, 46), ball()); must(app.country.a3 === 'MNG', app.country.en); await tap(on(150, 20), ball()); must(!app.country && app.globe.country === null && app.spot, 'a country in the ocean'); const r = ball().getBoundingClientRect(); await tap({ clientX: r.left + 4, clientY: r.top + 4 }, ball()); must(!app.spot, 'a point beside the earth');
    await tap(on(127.8, 36.4), ball()); press('[data-act=nation]'); await wait(40); close(app.globe.camera.lat, 36.3, 1.2, 'middle of the country'); must(app.globe.camera.far < 0.5, 'not closer'); press('[data-act=capital]'); await wait(40); close(app.globe.camera.lon, 126.98, 0.2, 'the capital');
  },
  'more names the closer one comes, none over another': async () => {
    const g = app.globe; g.show(10, 48, 1.3e7, { at: true }); g.frame(); const few = g.written; g.show(10, 48, 2.5e6, { at: true }); g.frame(); const more = g.written; must(few >= 8 && more > few, `${few} and ${more} names`); app.change((d) => { d.look.names = false; }); await wait(60); g.written = -1; g.frame(); must(g.written === -1, 'names cannot be switched off'); app.change((d) => { d.look.names = true; });
    const c = g.picture(); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; const seen = new Set(); for (let i = 0; i < d.length; i += 400) seen.add((d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | d[i + 2] >> 4); must(seen.size > 20, `only ${seen.size} colours`);
  },
  'day and night stand where they are': async () => {
    const near = (a, b) => a.reduce((n, v, i) => n + v * b[i], 0); must(near(sunAt(Date.UTC(2026, 2, 20, 12, 7)), onBall(0, 0)) > 0.999, 'noon at Greenwich'); must(near(sunAt(Date.UTC(2026, 5, 21, 3, 2)), onBall(135, 23.44)) > 0.999, 'the June sun over the tropic');
    app.keep({ sunlit: true }); app.change((d) => { d.date = '2026-03-20'; d.minutes = 12 * 60; d.zone = 'Asia/Seoul'; }, { undo: false }); app.dress(); await wait(50); const g = app.globe; const light = (lon) => { g.show(lon, 0, 1.3e7, { at: true }); g.frame(); const c = document.createElement('canvas'); c.width = c.height = 9; const k = c.getContext('2d'); k.drawImage(g.canvas, g.canvas.width * 0.5 - 4, g.canvas.height * 0.56, 9, 9, 0, 0, 9, 9); return k.getImageData(4, 4, 1, 1).data.slice(0, 3).reduce((a, b) => a + b); };
    light(127); light(-53); await until(() => g.calm, 'tiles do not come'); const [day, night] = [light(127), light(-53)]; must(day > night * 1.6 && night > 40, `${day} by day, ${night} by night`); app.keep({ sunlit: false }); app.dress();
  },
  'an area drawn on the globe becomes 3D': async () => {
    await world({ map: 'osm' }); app.globe.show(127.5, 37.5, 30000, { at: true }); await wait(50); app.setTool('area-new'); await pull(on(127.46, 37.53), on(127.54, 37.47)); must(app.doc.picked && app.view === 'split', 'nothing happened'); close(app.doc.region.w, 7060, 250, 'width'); close(app.doc.region.lon, 127.5, 0.002, 'middle'); await made(); must(app.scene.land.max > 400 && app.tool === 'select' && q('#three .invite').hidden, 'no land');
    key('z', { ctrlKey: true }); await wait(60); must(!app.doc.picked && !app.globe.area, 'cannot be undone'); key('y', { ctrlKey: true }); await made(); must(app.doc.picked, 'cannot be redone'); app.show('globe'); await wait(50); must(app.globe.area, 'the globe does not show it');
  },
  'a wide area is raised so that its mountains are seen': async () => {
    await world({ map: 'osm' }); app.setArea({ lon: 127.5, lat: 37.5, w: 200000, h: 180000 }, 'wide'); must(app.doc.look.up === 4, `× ${app.doc.look.up}`); await made(); app.change((d) => { d.look.up = 2; }); app.setArea({ lon: 127.5, lat: 37.5, w: 5000, h: 5000 }); must(app.doc.look.up === 2, 'a wish is forgotten'); await made();
  },
  'countries, towns and seas are found without a network': async () => {
    const keep = globalThis.__MYWORLD_FAKE__; globalThis.__MYWORLD_FAKE__ = `${location.origin}/none/`; try {
      for (const [t, l, kind, name] of [['프랑스', 'ko', 'country', '프랑스'], ['France', 'en', 'country', 'France'], ['나이로비', 'ko', 'town', '나이로비'], ['동해', 'ko', 'sea', '동해'], ['독도', 'ko', 'town', '독도']]) { const f = (await net.find(t, l))[0]; must(f?.kind === kind && f.name.includes(name), `${t}: ${JSON.stringify(f)}`); }
      await world(); await app.goTo((await net.find('France', 'ko'))[0]); must(app.view === 'globe' && app.country.a3 === 'FRA' && !app.doc.picked, 'the country is not shown');
      const s = app.source('esri-imagery'); const [i, why] = await net.pictureOr(s, 2, 3, 1, { key: '' }); must(i.width === 512 && why, 'no atlas where the service is away');
    } finally { globalThis.__MYWORLD_FAKE__ = keep; } app.log = []; await world();
  },
  'forty places, each where it says': async () => {
    must(PLACES.length === 40 && GROUPS.every((g) => g[4].length === 5) && new Set(PLACES.map((p) => p.id)).size === 40, 'not forty');
    const parts = { korea: ['Asia'], asia: ['Asia'], west: ['Asia', 'Europe'], europe: ['Europe'], africa: ['Africa'], north: ['North America'], south: ['South America'], ocean: ['Oceania', 'Antarctica'] };
    for (const e of PLACES) { const d = app.read(JSON.stringify({ format: 'myworld', version: 1, ...app.placeDoc(e) })); must(d.picked && d.region.lon === e.lon && d.region.w === e.w * 1000 && d.minutes === e.minutes, e.id); const t = ask('near', { lon: e.lon, lat: e.lat, most: 1 })[0]; const c = ask('country', { lon: e.lon, lat: e.lat }) ?? (t && Number.isInteger(t.c) ? ask('country', { id: t.c }) : null); must(c && (parts[e.group].includes(c.continent) || ['borabora'].includes(e.id)), `${e.id} lies in ${c?.en}`); }
    press('[data-act=tab-places]'); press('[data-act=kinds-africa]'); press('[data-act=see-giza]'); await wait(60); close(app.globe.camera.lon, 31.13, 0.01, 'the globe'); must(!app.doc.picked, 'looking makes an area'); press('[data-act=visit-giza]'); await until(() => app.doc.name === '기자 피라미드', 'not opened'); await made();
  },
  'favourites are kept and opened again': async () => {
    await land(); app.saved = true; app.run('favour'); must(app.s.favourites.length === 1, 'not kept'); app.run('favour'); must(app.s.favourites.length === 1, 'kept twice'); await world(); press('[data-act=favourite-0]'); await until(() => app.doc.picked, 'not opened'); await made(); close(app.doc.region.w, 6000, 1, 'width'); press('[data-act=unfavour-0]'); must(!app.s.favourites.length, 'it stays');
  },
  'a right click on the globe offers what fits': async () => {
    await world(); const at = on(127.8, 36.4); send(ball(), 'pointerdown', at, { button: 2, buttons: 2 }); send(ball(), 'pointerup', at, { button: 2 }); await until(() => q('.menu.strip'), 'no menu'); const b = all('.menu.strip button'); must(b.length >= 5 && b.every((x) => x.title), `${b.length} entries`); const g = b.map((x) => x.querySelector('.icon').outerHTML); must(new Set(g).size === g.length, 'a picture twice'); key('Escape');
  },
  'the globe is printed without an area': async () => {
    localStorage.removeItem('myworldmap.print'); app.extra = () => {}; const p = app.run('print'); await until(() => q('[data-dialog=paper]'), 'no questions'); must(all('[data-dialog=paper] [type=checkbox]').length === 1, 'asks about land that is not there'); await ok('paper'); await p; const j = JSON.parse(localStorage.getItem('myworldmap.print')); must(j.pages.length === 1 && j.pages[0].svg.length > 20000 && j.pages[0].svg.includes('지구본'), 'no page');
  },
};
