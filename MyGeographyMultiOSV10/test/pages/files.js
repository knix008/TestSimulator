const { ask: ask2, land: land2 } = await import('/src/engine.js');
let saved = null; app.save = (name, data, kind) => { saved = { name, data, kind }; return null; };
const text = (d) => (typeof d === 'string' ? d : new TextDecoder('latin1').decode(d));
const bytes = (t) => new TextEncoder().encode(t);
const checks = {
  'a map is saved and comes back as it was': async () => {
    await land({ overlays: ['places'] }); app.change((d) => { d.marks.push({ id: 'a', name: '가', lon: 127.5, lat: 37.5, color: '#e0362c' }); d.look.up = 2; }); await app.keepFile(); must(app.saved && saved.name === 'test.mygeo', saved?.name); const was = JSON.parse(saved.data); await app.openFile('x.mygeo', bytes(saved.data)); await made(); const now = JSON.parse(app.textOf()); for (const d of [was, now]) for (const m of d.marks) delete m.z; for (const k of ['region', 'map', 'overlays', 'height', 'date', 'minutes', 'marks', 'look', 'zone']) must(JSON.stringify(was[k]) === JSON.stringify(now[k]), `${k} differs`); for (const k of ['turn', 'tilt', 'far']) close(now.camera[k], was.camera[k], 0.5, k);
  },
  'the sixty-five examples are files that open from the start page': async () => {
    const { EXAMPLES, fileOf } = await import('/src/examples.js'); must(EXAMPLES.length === 65, `${EXAMPLES.length} examples`);
    for (const e of EXAMPLES) {
      const d = app.read(await (await fetch(fileOf(e))).text());
      must(d.name === e.ko && d.marks.length && d.shapes.length && d.views.length === 3, `${e.id}: ${JSON.stringify(d).slice(0, 120)}`);
      must([d.region.lon, d.region.lat].join() === [e.lon, e.lat].join() && d.date.endsWith(e.date) && !('en' in d), `${e.id} is not what the list says: cargo xtask samples`);
      const b = [e.w / 2 / 111 / Math.cos(e.lat * Math.PI / 180), e.h / 2 / 110]; for (const p of [[d.marks[0].lon, d.marks[0].lat], ...d.shapes.flatMap((s) => s.points)]) must(Math.abs(p[0] - e.lon) < b[0] * 1.02 && Math.abs(p[1] - e.lat) < b[1] * 1.02, `${e.id}: ${p} is outside`);
    }
    app.saved = true; app.home(); await wait(200); const card = q('[data-sample=jiri]'); must(card.querySelector('img').src.endsWith('jiri.webp'), 'no picture'); card.click(); await until(() => app.doc.name === '지리산 천왕봉', 'not opened'); await made();
    app.left = 'places'; app.leftPanel(); must(all('#left .item').length === 5, `${all('#left .item').length} things under Places`); must(app.saved, 'an untouched example asks to be saved');
    const { setLanguage } = await import('/src/i18n.js'); setLanguage('en'); const english = app.read(await (await fetch(fileOf(EXAMPLES[0]))).text()); setLanguage('ko'); must(english.name === 'Seoraksan' && english.marks[0].name === 'Highest point', 'no English name');
    // The ways to begin start from these files too, with measures of their own.
    for (const [id, n] of [['hike', 0], ['light', 0], ['sight', 1], ['cut', 1]]) { const was = app.doc; app.saved = true; app.run(`begin-${id}`); await until(() => app.doc !== was && !app.stale && app.doc.shapes.length === n && !app.doc.marks.length, `begin ${id}: ${app.doc.shapes.length} measures`); await made(); }
    app.left = 'maps'; app.leftPanel();
  },
  'broken files are refused with words': async () => {
    for (const t of ['', '{', '{"format":"other"}', '{"format":"mygeo","version":1,"region":{"lon":500,"lat":0,"w":1,"h":1}}', '{"format":"mygeo","version":99,"region":{"lon":5,"lat":0,"w":1000,"h":1000}}']) { const was = app.doc; app.saved = true; const r = await app.openFile('x.mygeo', bytes(t)); must(!r && app.doc === was, `taken: ${t}`); must(q('#notice')?.textContent, 'nothing is said'); }
  },
  'a track opens on its land with its section': async () => {
    app.saved = true; const pts = Array.from({ length: 40 }, (_, i) => `<trkpt lat="${37.49 + i * 0.0006}" lon="${127.48 + i * 0.0009}"><ele>100</ele></trkpt>`).join('');
    await app.openFile('walk.gpx', bytes(`<?xml version="1.0"?><gpx><wpt lat="37.5" lon="127.5"><name>쉼터</name></wpt><trk><name>아침</name><trkseg>${pts}</trkseg></trk></gpx>`)); await made(); must(app.doc.ways.length === 1 && app.doc.ways[0].name === '아침' && app.doc.marks.some((m) => m.name === '쉼터'), 'not there'); await until(() => q('[data-section]'), 'no section');
    await app.openFile('a.geojson', bytes('{"type":"Feature","properties":{"name":"g"},"geometry":{"type":"LineString","coordinates":[[127.49,37.49],[127.5,37.5]]}}')); must(app.doc.ways.length === 2, 'no GeoJSON');
    await app.openFile('b.kml', bytes('<kml><Placemark><name>k</name><LineString><coordinates>127.49,37.5,0 127.5,37.49,0</coordinates></LineString></Placemark></kml>')); must(app.doc.ways.length === 3, 'no KML');
  },
  'heights of a file replace those of the service': async () => {
    const n = 60; const row = Array(n).fill(777).join(' '); await app.openFile('own.asc', bytes(`ncols ${n}\nnrows ${n}\nxllcorner 127.48\nyllcorner 37.48\ncellsize 0.0005\nNODATA_value -9999\n${Array(n).fill(row).join('\n')}\n`)); await wait(600); await made(); const { region } = app.scene.land; close(region.lon, 127.495, 0.001, 'place'); close(region.w, 2600, 80, 'width'); close(app.v3.heightAt(0, 0), 777, 0.5, 'height'); must(q('[data-act=goown-0]'), 'not listed');
    press('[data-act=unown-0]'); await wait(300); await made(); must(Math.abs(app.v3.heightAt(0, 0) - 777) > 5, 'it stays');
  },
  'every kind of model and table is written': async () => {
    await land(); const t = (f) => { const b = saved.data; return f(b); };
    for (const [k, test] of Object.entries({ glb: (b) => text(b.slice(0, 4)) === 'glTF' && b.length > 100000, obj: (b) => /^v /m.test(text(b.slice(0, 4000))), tif: (b) => /^(II|MM)/.test(text(b.slice(0, 2))), png16: (b) => b[1] === 80 && b[24] === 16, asc: (b) => /ncols/i.test(text(b.slice(0, 100))), dxf: (b) => /LWPOLYLINE|POLYLINE/.test(text(b.slice(0, 200000))), geojson: (b) => JSON.parse(text(b)).features.length > 3 })) { saved = null; await app.run(`export-${k}`); await until(() => saved, `${k}: nothing`); must(t(test), `${k}: not what it should be`); }
    saved = null; app.run('export-stl'); await until(() => q('[data-dialog=stl]'), 'no questions'); await ok('stl'); await until(() => saved, 'no STL'); const v = new DataView(saved.data.buffer, saved.data.byteOffset); must(saved.data.length === 84 + 50 * v.getUint32(80, true), 'a broken STL');
  },
  'pictures of both views': async () => { for (const k of ['picture', 'flat']) { saved = null; await app.run(`export-${k}`); await until(() => saved, k); must(saved.data.size > 20000, `${k}: ${saved.data.size} bytes`); } },
  'a section as a table': async () => { app.addShape('cut', [[127.48, 37.49], [127.52, 37.51]]); await until(() => app.section, 'no section'); saved = null; press('[data-act=csv]'); must(saved.data.split('\r\n').length > 300 && saved.data.includes('높이'), 'no table'); },
  'unsaved work is asked about': async () => { app.change((d) => { d.name = 'x'; }); app.run('new'); await until(() => q('[data-dialog=unsaved]'), 'not asked'); press('[data-dialog=unsaved] [data-x]'); await wait(60); must(app.doc.name === 'x', 'lost'); app.run('new'); await until(() => q('[data-dialog=unsaved]'), 'not asked again'); await ok('unsaved', 'drop'); await until(() => app.doc.name !== 'x', 'not new'); await made(); },
  'the print window gets true-to-scale pages': async () => {
    await land(); app.extra = () => {}; const all1 = app.run('print'); await until(() => q('.dialog'), 'no questions'); const id = q('.dialog').dataset.dialog ?? q('[data-dialog]').dataset.dialog; await ok(id); await until(() => localStorage.getItem('mygeography.print'), 'no job'); await all1; const j = localStorage.getItem('mygeography.print'); must(j.length > 5000 && /<svg/.test(j), j.slice(0, 200));
    // Measured on the sheet as the window lays it out: 6000 m at the scale that is written there.
    const f = document.createElement('iframe'); f.src = '/print.html'; f.style.cssText = 'position:fixed;inset:0;width:1400px;height:850px;z-index:99999;background:#fff'; document.body.append(f);
    await until(() => f.contentWindow.__ready, 'no print window');
    const d = f.contentDocument; const scale = Number([...d.querySelectorAll('.page text')].map((t) => /1:([\d,]+)$/.exec(t.textContent)?.[1]).find(Boolean).replace(/,/g, '')); const page = d.querySelector('.page').getBoundingClientRect(); const map = d.querySelector('.page image').getBoundingClientRect();
    const mm = map.width / page.width * f.contentWindow.__print.wanted().widthMm; close(mm, 6000 / scale * 1000, 0.3, `millimetres at 1:${scale}`); f.remove();
  },
};
