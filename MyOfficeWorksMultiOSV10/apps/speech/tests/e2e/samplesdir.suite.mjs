// E2E for package samplesdir: the samples come from real files in /samples. The start page's
// Samples card and the Samples dialog (Help › Sample Presentations) show the thumbnail pictures
// from samples/thumbs and open the .spch file (fetched, opened by the core) as an untitled copy
// in a new tab. Driven with real mouse clicks over CDP.
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

export async function run(url, test) {
  const b = await launch({ width: 1500, height: 950 });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0 })); Storage.prototype.setItem = () => {}; 1`);
    // every request stays listed (the page loads more modules than the default 250 entries)
    await p.send('Page.addScriptToEvaluateOnNewDocument', { source: 'performance.setResourceTimingBufferSize(20000)' });
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = (type, x, y, buttons = 0) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
    const click = async (x, y, wait = 250) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, 1); await sleep(60); await mouse('mouseReleased', x, y, 0); await sleep(wait); };
    // the element is scrolled into view and must be the one under the pointer
    const clickEl = async (sel, wait = 250) => {
      const r = await E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center' }); const b = el.getBoundingClientRect(); const x = b.left + b.width / 2, y = b.top + b.height / 2; return { x, y, hit: el.contains(document.elementFromPoint(x, y)) }; })()`);
      ok(r, `missing ${sel}`);
      ok(r.hit, `${sel} is covered at its centre`);
      await click(r.x, r.y, wait);
    };
    const index = () => E(`fetch('./samples/index.json').then((r) => r.json())`);
    const tabState = () => E(`(() => { const S = __msm.sessions; return { n: S.list.length, title: __msm.store.doc?.title, path: __msm.store.filePath, origin: S.active?.origin, dirty: __msm.store.dirty, slides: __msm.store.doc?.slides.length, w: __msm.store.doc?.size.w, h: __msm.store.doc?.size.h, id: __msm.store.doc?.id }; })()`);
    const fetched = (re) => E(`performance.getEntriesByType('resource').map((e) => e.name).filter((n) => ${re}.test(n))`);

    await test('setup', 'the page starts with the start screen', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await p.waitFor('document.querySelectorAll(".sp-card-samples .sp-thumb").length >= 40', 10000);
      await sleep(300);
      noErrors();
    });

    await test('samplesdir', 'the web server serves /samples: index.json, every .spch and thumbnail', async () => {
      const ix = await index();
      ok(ix.format === 'myspeech-samples' && ix.samples.length >= 40, `index ${ix.samples.length}`);
      const bad = await E(`(async () => { const ix = await fetch('./samples/index.json').then((r) => r.json()); const bad = []; for (const s of ix.samples) for (const rel of [...Object.values(s.files), ...Object.values(s.thumbs)]) { const r = await fetch('./samples/' + rel, { method: 'HEAD' }); if (!r.ok) bad.push(rel + ' ' + r.status); } return bad; })()`);
      ok(!bad.length, `not served: ${bad.join(', ')}`);
      ok(await E(`fetch('./samples/nope.spch').then((r) => r.status)`) === 404, 'missing file → 404');
      ok(await E(`fetch('./samples/../server.js').then((r) => r.status)`) !== 200, 'no way out of the folder');
      p.errors.length = 0;   // the browser logs those 404s
    });

    await test('samplesdir', 'the start page Samples card lists the samples from index.json with their thumbnail pictures', async () => {
      const ix = await index();
      const ids = await E(`[...document.querySelectorAll('.sp-card-samples .sp-thumb')].map((t) => t.dataset.id)`);
      ok(JSON.stringify([...ids].sort()) === JSON.stringify(ix.samples.map((s) => s.id).sort()), 'same ids as index.json');
      ok(await E(`document.querySelector('.sp-card-samples .sp-card-head .cnt')?.textContent`) === String(ix.samples.length), 'count');
      // pictures, loaded from samples/thumbs (lazy: scroll the first ones into view)
      await E(`document.querySelector('.sp-card-samples .sp-thumb').scrollIntoView({ block: 'center' }); 1`);
      await p.waitFor(`(() => { const im = document.querySelector('.sp-card-samples .sp-thumb img.sample-thumb'); return im && im.complete && im.naturalWidth > 0; })()`, 6000);
      const im = await E(`(() => { const im = document.querySelector('.sp-card-samples .sp-thumb img.sample-thumb'); return { src: im.src, w: im.width, h: im.height, nw: im.naturalWidth }; })()`);
      ok(/\/samples\/thumbs\/smp-[a-z0-9-]+\.en\.png$/.test(im.src), im.src);
      ok(im.w <= 132 && im.h <= 74 && im.nw >= 2 * im.w - 2, JSON.stringify(im));
      ok(!(await E(`!!document.querySelector('.sp-card-samples .sp-thumb .slide-scaled')`)), 'thumbnails are pictures, not slides rendered by the page');
      noErrors();
    });

    await test('samplesdir', 'clicking a sample on the start page opens its file as an untitled copy in a new tab', async () => {
      const ix = await index();
      const s = ix.samples.find((x) => x.id === 'smp-company-pitch');
      const before = await tabState();
      await clickEl(`.sp-card-samples .sp-thumb[data-id="${s.id}"]`, 400);
      await p.waitFor(`__msm.store.doc?.title === ${JSON.stringify(s.en)}`, 8000);
      const st = await tabState();
      ok(st.n === before.n + (before.n && before.origin === 'blank' && !before.dirty ? 0 : 1), `tabs ${before.n} → ${st.n} (an untouched blank tab is reused)`);
      ok(st.path === null && st.origin === 'built' && st.dirty === false, `untitled copy ${JSON.stringify(st)}`);
      ok(st.slides === s.slides.en && st.w === s.width && st.h === s.height, `the file's slides ${JSON.stringify(st)}`);
      ok((await fetched(/\/samples\/smp-company-pitch\.en\.spch$/)).length >= 1, 'the .spch file was fetched');
      ok(!(await fetched(/\/js\/content\/samples\.js/)).length, 'the generator module was never loaded');
      ok(await E(`document.getElementById('start-page').hidden && !document.body.classList.contains('home-open')`), 'the editor is shown');
      noErrors();
    });

    await test('samplesdir', 'Help › Sample Presentations opens the Samples dialog with the thumbnail pictures; a card opens its file', async () => {
      const ix = await index();
      const r = await E(`(() => { const m = document.getElementById('menubar-help'); const b = m.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
      await click(r.x, r.y, 400);
      const row = await E(`(() => { const r = [...document.querySelectorAll('#context-menu .ctx-item')].find((x) => x.querySelector('.ctx-label')?.textContent.trim() === 'Sample Presentations'); if (!r) return null; const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
      ok(row, 'menu row');
      ok(await E(`document.elementFromPoint(${row.x}, ${row.y})?.closest('.ctx-item')?.querySelector('.ctx-label')?.textContent.trim()`) === 'Sample Presentations', 'row under the pointer');
      await click(row.x, row.y, 300);
      await p.waitFor('document.querySelectorAll("#gallery-overlay .pick-card").length >= 40', 6000);
      ok(await E('document.querySelectorAll("#gallery-overlay .pick-card").length') === ix.samples.length, 'every sample');
      await p.waitFor(`[...document.querySelectorAll('#gallery-overlay .pick-card img.sample-thumb')].slice(0, 5).every((im) => im.complete && im.naturalWidth > 0)`, 6000);
      ok(await E(`[...document.querySelectorAll('#gallery-overlay .pick-card img.sample-thumb')].every((im) => /\\/samples\\/thumbs\\//.test(im.src))`), 'pictures from samples/thumbs');
      // a poster: the thumbnail keeps the page shape
      const poster = ix.samples.find((x) => x.height > x.width);
      const pi = await E(`(() => { const im = document.querySelector('#gallery-overlay .pick-card[data-id="${poster.id}"] img'); return { w: im.width, h: im.height }; })()`);
      ok(pi.h === 112 || pi.w === 168, `poster thumbnail ${JSON.stringify(pi)}`);
      ok(Math.abs(pi.w / pi.h - poster.width / poster.height) < 0.05, 'page shape');
      const before = await tabState();
      await clickEl(`#gallery-overlay .pick-card[data-id="${poster.id}"]`, 400);
      await p.waitFor(`__msm.store.doc?.title === ${JSON.stringify(poster.en)}`, 8000);
      const st = await tabState();
      ok(st.n === before.n + 1, `a new tab ${before.n} → ${st.n}`);
      ok(st.path === null && st.slides === poster.slides.en && st.w === poster.width && st.h === poster.height, JSON.stringify(st));
      ok(!(await E('!!document.querySelector("#gallery-overlay")')), 'the dialog closed');
      ok((await fetched(new RegExp(`/samples/${poster.id}\\.en\\.spch$`))).length >= 1, 'fetched');
      noErrors();
    });

    await test('samplesdir', 'the same sample twice gives two independent documents (new id each time), and Korean opens the Korean file', async () => {
      const ix = await index();
      const s = ix.samples[3];
      const a = await E(`(async () => { const sf = await import('/js/content/sampleFiles.js'); const it = (await sf.sampleList()).find((x) => x.id === ${JSON.stringify(s.id)}); await sf.openSample(it, 'en'); const x = __msm.store.doc.id; await sf.openSample(it, 'ko'); return [x, __msm.store.doc.id, __msm.store.doc.title]; })()`);
      ok(a[0] !== a[1], 'different document ids');
      ok(a[2] === s.ko, `Korean title ${a[2]}`);
      ok((await fetched(new RegExp(`/samples/${s.id}\\.ko\\.spch$`))).length >= 1, 'the Korean file');
      // editing the copy never touches the sample (no path, Save asks where)
      await E(`__msm.store.change('t', (d) => { d.title = 'Mine'; }); 1`);
      ok((await tabState()).path === null, 'no path');
      const again = await E(`(async () => { const sf = await import('/js/content/sampleFiles.js'); const it = (await sf.sampleList()).find((x) => x.id === ${JSON.stringify(s.id)}); return (await sf.readSample(it, 'ko')).doc.title; })()`);
      ok(again === s.ko, 'the file is unchanged');
      noErrors();
    });

    await test('samplesdir', 'a missing sample file shows an error message (no crash)', async () => {
      const r = await E(`(async () => { const sf = await import('/js/content/sampleFiles.js'); return sf.openSample({ id: 'smp-missing', ko: 'x', en: 'x', files: { ko: 'smp-missing.ko.spch', en: 'smp-missing.en.spch' } }, 'en'); })()`);
      ok(r === false, 'not opened');
      await sleep(300);
      ok(await E(`/404|smp-missing/.test(document.body.innerText)`), 'the message names the problem');
      await E(`document.querySelectorAll('.dialog-overlay .dialog-close-btn, .dialog-overlay .dialog-footer button').forEach((b) => b.click()); 1`);
      p.errors.length = 0;   // the 404 itself is logged by the browser
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close();
  }
}
