// The start page as a globe: turned, brought closer, pointed at.
const begin = async (more = {}) => { app.saved = true; app.opened1 = false; app.aim = null; app.found = null; app.limbs = {}; app.shut = undefined; app.keep({ homeView: 'earth', earthSpin: false, earthKind: 'satellite', earthNames: true, earthNight: false, still: true, ...more }); app.home(); await wait(150); return app.backdrop; };
const on = (b, lon, lat) => { const r = b.canvas.getBoundingClientRect(); const [x, y] = b.toScreen(lon, lat); return { clientX: r.left + x, clientY: r.top + y }; };
const click = (b, at) => { for (const k of ['pointermove', 'pointerdown', 'pointerup']) send(b.canvas, k, at, k === 'pointermove' ? { buttons: 0 } : {}); };
const SITE = Object.fromEntries((await import('/src/home.js')).SITES.map((s) => [s[0], s[3]]));
const card = () => q('[data-aim]');
const checks = {
  'the start page shows a globe that can be reached': async () => {
    const b = await begin(); must(app.view === 'start' && !q('#start .cards') && !b.hidden, 'no globe'); b.show(110, 20, 1.3e7, { at: true });
    const at = on(b, 110, 20); must(document.elementFromPoint(at.clientX, at.clientY) === b.canvas, 'something lies over the globe'); await until(() => [...b.tiles.values()].some((t) => t.map), 'no map');
    const [l, r] = [q('.dock').getBoundingClientRect().right, innerWidth]; close(at.clientX, (l + r) / 2, 8, 'the middle of the globe'); must(q('#start .credits').textContent, 'no source named'); must(b.list.length === 40, `${b.list.length} pins`);
    must(app.view === 'start' && q('#start').scrollHeight <= q('#start').clientHeight + 1, 'the page scrolls');
  },
  'wheel, buttons, keys and a hand move it': async () => {
    const b = await begin(); b.show(100, 20, 1.3e7, { at: true }); const far = b.camera.far; b.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, bubbles: true, cancelable: true, ...on(b, 100, 20) })); must(b.camera.far < far * 0.9, 'the wheel does not bring it closer');
    const two = b.camera.far; press('[data-act=earth-in]'); await wait(30); close(b.camera.far, two / 1.8, 0.01, 'closer'); press('[data-act=earth-out]'); await wait(30); close(b.camera.far, two, 0.01, 'farther'); key('+'); await wait(30); must(b.camera.far < two * 0.7, 'the key +'); key('-'); await wait(30); close(b.camera.far, two, 0.01, 'the key -');
    press('[data-act=earth-whole]'); await wait(30); must(b.camera.far > 1.5, 'not the whole earth'); const lon = b.camera.lon; const a = on(b, lon, 20); send(b.canvas, 'pointerdown', a); send(b.canvas, 'pointermove', { clientX: a.clientX + 90, clientY: a.clientY }); send(b.canvas, 'pointerup', { clientX: a.clientX + 90, clientY: a.clientY }); must(Math.abs(b.camera.lon - lon) > 5 && !app.aim, 'a hand does not turn it');
  },
  'a click chooses a place; it becomes 3D in the size asked for': async () => {
    const b = await begin(); b.show(100, 30, 1.3e7, { at: true }); click(b, on(b, 78, 23)); await wait(30);
    must(!card().hidden && card().textContent.includes('인도') && b.country && b.area, 'no card'); close(app.aim.lon, 78, 0.5, 'longitude'); type('[data-earth-size]', 12); await wait(30); must(b.area.w === 12000, 'the size is not shown'); const { lon } = app.aim;
    key('Escape'); must(card().hidden && !b.area && b.country === null, 'it stays chosen'); click(b, on(b, 78, 23)); type('[data-earth-size]', 12); press('[data-act=earth-make]'); await until(() => app.view !== 'start', 'not opened'); await made(); must(app.doc.picked && app.doc.region.w === 12000, 'another size'); close(app.doc.region.lon, lon, 0.5, 'longitude');
  },
  'pins, the tree and the search choose too': async () => {
    const b = await begin(); b.show(127, 36, 6e5, { at: true }); await wait(50); must(b.list.some((x) => x.name), 'pins without names when close'); const { PLACES } = await import('/src/places.js'); const e = PLACES.find((x) => x.id === 'halla');
    const at = on(b, e.lon, e.lat); click(b, { clientX: at.clientX, clientY: at.clientY - 12 }); must(app.aim?.id === 'halla' && card().querySelector('img'), 'the pin is not chosen');
    press('[data-act=earth-ready-seorak]'); await wait(40); must(app.aim.id === 'seorak' && q('[data-act=earth-ready-seorak]').closest('.item').classList.contains('on'), 'the tree'); close(b.camera.lat, 38.12, 0.2, 'not flown there');
    await app.search('브라질'); press('[data-act=earth-found-0]'); await wait(40); must(app.aim.whole && b.country && b.camera.lat < 0, 'Brazil'); press('#start [data-act=unfind]'); must(!app.found, 'not cleared');
    press('[data-act=earth-ready-seorak]'); press('[data-act=earth-map]'); await until(() => app.view === 'map', 'no map'); const c = app.flat; must(c, 'no flat map'); app.saved = true;
  },
  'it turns by itself until a hand comes; names and night': async () => {
    const b = await begin({ still: false, earthSpin: true }); const a = b.camera.lon; await wait(300); must(b.camera.lon !== a && q('[data-act=earth-spin]').classList.contains('on'), 'it stands still'); send(b.canvas, 'pointerdown', on(b, b.camera.lon, 20)); send(b.canvas, 'pointercancel', on(b, b.camera.lon, 20)); const s = b.camera.lon; await wait(150); must(b.camera.lon === s, 'it turns on under the hand');
    press('[data-act=earth-names]'); must(!b.looks.names && app.s.earthNames === false, 'names'); press('[data-act=earth-night]'); must(b.looks.sunlit, 'night'); type('[data-earth-kind]', 'nations'); must(b.source.id === 'atlas' && app.s.earthKind === 'nations', 'another map');
  },
  'the map grows finer as one comes closer, also after a service failed for a moment': async () => {
    const b = await begin(); b.setSource(app.source('atlas')); b.tiles.clear(); const real = window.fetch; let bad = 0; window.fetch = (...a) => (bad++ < 40 ? Promise.reject(new TypeError('no network')) : real(...a));
    const seen = () => { const c = b.choose(b.basis()); return { z: Math.max(...c.map((q) => q.z)), all: c.every((q) => { const t = b.tiles.get((b.key?.(q.z, q.x, q.y) ?? `${b.source.id}|${q.z}/${q.x}/${q.y}`)); return t?.map && !t.stand; }) }; };
    try { app.home(); b.show(100, 30, 1.3e7, { at: true }); await until(() => bad >= 40 && seen().all, 'the map of the service does not come back', 15000); } finally { window.fetch = real; }
    must(b.source.id === 'esri-imagery', `another map: ${b.source.id}`); let was = seen().z;
    for (const w of [2e6, 2e5, 2e4, 2e3, 500]) { b.show(100, 30, w, { at: true }); await until(() => seen().all, `${w} m: not all tiles`, 15000); const { z } = seen(); must(z > was, `${w} m: still level ${z}`); was = z; } must(was >= 17, `no finer than level ${was}`);
    for (const kind of ['blue', 'nations', 'plain', 'dark', 'clear', 'relief', 'dusk', 'night']) { type('[data-earth-kind]', kind); b.show(100, 30, 1500, { at: true }); await wait(30); must(seen().z >= 15, `${kind}: no finer than level ${seen().z}`); }
  },
  'where a map ends early its last level is enlarged': async () => {
    const { pictureOr } = await import('/src/net.js'); const real = window.fetch; const asked = []; window.fetch = (u, ...a) => { const z = Number(String(u).match(/fake\/map\/(\d+)/)?.[1]); if (/\/(14\/13971|13\/6985|12\/3492)\//.test(u)) asked.push(z); return z > 12 ? Promise.resolve(new Response('', { status: 404 })) : real(u, ...a); };
    try { const [i, e] = await pictureOr(app.source('esri-imagery'), 14, 13971, 6345, {}); must(i.width === 256 && !e && asked.join() === '14,13,12', `${asked} ${e}`); } finally { window.fetch = real; }
  },
  'globe and cards change places': async () => {
    const b = await begin(); press('[data-act=homeview-cards]'); await wait(100); must(all('[data-visit]').length === 40 && !b.list.length && !b.looks.names, 'no clean cards'); press('[data-act=homeview-earth]'); await wait(100); must(q('.dock') && b.list.length === 40 && b.looks.names, 'no globe'); app.keep({ homeView: 'cards', siteKind: 'blue' }); app.applied(); await wait(100); must(!b.list.length && !b.looks.names && b.source.id === SITE[app.siteNow], `the settings leave names or the map of the globe behind: ${b.source.id}`); app.keep({ still: false });
  },
  'everything on the page stands straight, in both languages': async () => {
    for (const language of ['en', 'ko']) {
      app.keep({ language }); await app.applied(true); await begin(); press('[data-act=earth-ready-seoul]'); await wait(40);
      for (const e of all('#start :is(.btn, .aim h2 > span, .dock h1, select)')) must(e.scrollWidth <= e.clientWidth + 1, `${language}: “${e.textContent.trim().slice(0, 30)}” is cut off`);
      const mid = (e) => { const r = e.getBoundingClientRect(); return r.left + r.width / 2; }; const ends = all('.dock .tree :is(.item > .btn, small:not(.more), h3 > .btn)').map(mid); must(Math.max(...ends) - Math.min(...ends) < 0.7, `${language}: ends of rows ${Math.min(...ends)} to ${Math.max(...ends)}`);
      for (const h of all('.dock h3')) { const r = [...h.children].map((e) => { const x = e.getBoundingClientRect(); return x.top + x.height / 2; }); must(Math.max(...r) - Math.min(...r) < 0.7, `${language}: a section stands on two lines`); }
      const boxes = ['.dock', '.bar1 .segment', '.pick1', '.aim', '.touch'].map((x) => [x, q(x).getBoundingClientRect()]); for (const [i, [n, r]] of boxes.entries()) for (const [m, s] of boxes.slice(i + 1)) must(r.right <= s.left || s.right <= r.left || r.bottom <= s.top || s.bottom <= r.top, `${n} lies over ${m}`);
    }
  },
};
