// E2E for package tts (read aloud / slide show narration). A stub synthesizer (tts.js
// makeStubSynth: a tone as long as the text) stands in for the neural voice, so no real model is
// downloaded; the model download runs against a local fake server (tiny model, Range, CORS).
// Covered: Settings › Read Aloud (real clicks), the download popup (percent, cancel, resume,
// delete), the show holding each slide until its notes are read and then advancing, builds
// following the speech, Next interrupting, T / Shift+T, the right-click menu, the next slide
// synthesized ahead, the presenter view (toggle, sentence highlight), Reading View, Play Notes,
// the narrated movie (audio track, duration = speech), narration saved to the slides, the live
// recording, the system-voice fallback, and onnxruntime-web loading in the worker.
import http from 'node:http';
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

/** Fake model host: GET /test/tiny/resolve/main/<file>, Range + CORS, slowed down so the popup can be seen. */
function fakeHost(files, { chunk = 32768, delayMs = 25 } = {}) {
  const log = [];
  const srv = http.createServer((req, res) => {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'range', 'access-control-expose-headers': 'content-length, content-range' };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors).end(); return; }
    const name = decodeURIComponent(req.url.split('?')[0].split('/').pop());
    const body = files[name];
    log.push({ name, range: req.headers.range || '' });
    if (!body) { res.writeHead(404, cors).end(); return; }
    const m = /bytes=(\d+)-/.exec(req.headers.range || '');
    const start = m ? Number(m[1]) : 0;
    const slice = body.subarray(start);
    res.writeHead(m ? 206 : 200, { ...cors, 'content-type': 'application/octet-stream', 'content-length': slice.length, ...(m ? { 'content-range': `bytes ${start}-${body.length - 1}/${body.length}` } : {}) });
    let o = 0;
    const step = () => { if (res.destroyed) return; if (o >= slice.length) { res.end(); return; } res.write(slice.subarray(o, o + chunk)); o += chunk; setTimeout(step, delayMs); };
    step();
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ base: `http://127.0.0.1:${srv.address().port}`, log, close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r); }) })));
}

export async function run(url, test) {
  const b = await launch({ width: 1500, height: 950, extraArgs: ['--autoplay-policy=no-user-gesture-required'] });
  const sha = async (u8) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', u8))].map((x) => x.toString(16).padStart(2, '0')).join('');
  const tinyFiles = { 'a.bin': new Uint8Array(1_200_000).map((_, i) => (i * 13) & 255), 'b.bin': new Uint8Array(300_000).map((_, i) => (i * 7) & 255) };
  const tinyModel = { id: 'tiny-test', family: 'neural', label: 'Tiny Test Model', repo: 'test/tiny', revision: 'main', langs: ['en', 'ko'], speakers: 2, licence: 'test',
    files: [{ name: 'a.bin', size: tinyFiles['a.bin'].length, sha256: await sha(tinyFiles['a.bin']) }, { name: 'b.bin', size: tinyFiles['b.bin'].length, sha256: await sha(tinyFiles['b.bin']) }] };
  const host = await fakeHost(tinyFiles);
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    const seed = { welcomeSeen: true, lang: 'en', autosaveMin: 0, autoSave: false, showStart: false, presenter: false, tts: { on: false, engine: 'neural', model: 'supertonic3-int8', voice: 6, gap: 0.3, noNotesWait: 1, autoDownload: true, baseUrl: host.base, fallbackLang: 'en' } };
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', ${JSON.stringify(JSON.stringify(seed))}); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED|requestFullscreen|Permissions check failed|fullscreen/i.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = (type, x, y, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: extra.button || 'left', buttons: extra.button === 'right' ? 2 : 1, clickCount: 1, ...extra });
    const click = async (x, y, { button = 'left', wait = 150 } = {}) => {
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
      await mouse('mousePressed', x, y, { button });
      await sleep(60);
      await mouse('mouseReleased', x, y, { button, buttons: 0 });
      await sleep(wait);
    };
    const center = (sel) => E(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const at = document.elementFromPoint(x, y); return { x, y, hit: !!at?.closest(${JSON.stringify(sel)}), at: at ? at.tagName + '.' + at.className + '#' + at.id : null, w: r.width, h: r.height }; })()`);
    const clickSel = async (sel, opts) => { const c = await center(sel); ok(c, `missing ${sel}`); ok(c.hit, `${sel} is covered: ${JSON.stringify(c)}`); await click(c.x, c.y, opts); };
    const menuRow = (text) => E(`(() => { const r = [...document.querySelectorAll('#context-menu .ctx-item')].find((x) => x.getClientRects().length && (x.querySelector('.ctx-label')?.textContent || '').trim() === ${JSON.stringify(text)}); if (!r) return null; const q = r.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()`);
    // headless only: a menu is sometimes closed again right after it opened — `reopen` opens it once more
    const pickMenu = async (text, reopen = null) => {
      let last = null;
      for (let i = 0; i < 5; i++) {
        await sleep(150);
        let r = await menuRow(text);
        if (!r && reopen) { await reopen(); r = await menuRow(text); }
        if (!r) continue;
        const under = await E(`(() => { const el = document.elementFromPoint(${r.x}, ${r.y}); return { label: (el?.closest('.ctx-item')?.querySelector('.ctx-label')?.textContent || '').trim(), el: el ? el.tagName + '.' + el.className + '#' + el.id : null }; })()`);
        last = { r, under };
        if (under.label === text) { await click(r.x, r.y, { wait: 300 }); return; }
        if (reopen) { await E('window.ContextMenu?.hide?.(); 1'); await sleep(150); await reopen(); }
      }
      ok(false, `menu row "${text}" (${JSON.stringify(last)}): ${await E("[...document.querySelectorAll('#context-menu .ctx-label')].map((x) => x.textContent).join('|')")}`);
    };
    const engine = 'import("/js/show/launch.js").then((m) => m.activeEngine())';
    const stopShow = async () => { await E(`(async () => { const m = await import('/js/show/launch.js'); const e = m.activeEngine(); if (e) e.emit('exit'); return 1; })()`); await p.waitFor('!document.getElementById("inline-show")', 8000); await sleep(200); };
    const setTts = (patch) => E(`(() => { __msm.settings.set('tts', { ...(__msm.settings.get('tts') || {}), ...${JSON.stringify(patch)} }); return 1; })()`);
    /** A deck: slide 1 two notes sentences, slide 2 one sentence + 2 click builds with 2 paragraphs, slide 3 no notes. */
    const makeDeck = () => E(`(async () => {
      const M = await import('/js/core/model.js');
      __msm.run('new');
      await new Promise((r) => setTimeout(r, 300));
      __msm.store.change('deck', (d) => {
        const mk = () => { const s = M.makeSlide(d, 'title-content'); d.slides.push(s); return s; };
        while (d.slides.length < 3) mk();
        d.slides.forEach((s, i) => { const t = s.elements.find((e) => e.placeholder === 'title'); if (t) t.text = M.textBody([M.paragraph('Slide ' + (i + 1))]); s.transition = { ...s.transition, effect: 'none', advance: { ...(s.transition?.advance || {}), after: null } }; s.animations = []; });
        d.slides[0].notes = 'Alpha beta gamma delta epsilon.\\nZeta eta theta.';
        d.slides[1].notes = 'First build paragraph here.\\nSecond build paragraph here.';
        d.slides[2].notes = '';
        const s2 = d.slides[1];
        for (let i = 0; i < 2; i++) { const el = M.makeElement('shape', { x: 100 + i * 200, y: 300, w: 120, h: 120 }); s2.elements.push(el); s2.animations.push({ id: 'b' + i, target: el.id, kind: 'entrance', effect: 'appear', start: 'click', duration: 0.3, delay: 0 }); }
      });
      __msm.store.goto(__msm.store.doc.slides[0].id);
      return __msm.store.doc.slides.length;
    })()`);
    const installCapture = () => E(`window.__msmTtsCaptureStream = () => { const c = document.createElement('canvas'); c.width = 320; c.height = 180; const g = c.getContext('2d'); let i = 0; window.__capTimer = setInterval(() => { g.fillStyle = 'hsl(' + (i++ * 20) + ',70%,50%)'; g.fillRect(0, 0, 320, 180); }, 50); return c.captureStream(15); };
        window.__msmTtsRecorded = (out) => { window.__rec = { showOpen: !!document.getElementById('inline-show'), size: out.bytes.length, mime: out.mime, name: out.name, seconds: out.seconds, audio: /mp4a|A_OPUS|Opus|OpusHead/.test(new TextDecoder('latin1').decode(out.bytes)) }; }; 1`);
    const installStub = (spc = 0.06) => E(`import('/js/tts/tts.js').then((m) => { window.__msmTtsStub = m.makeStubSynth(${spc}); m.clearCache(); return 1; })`);
    /** Times (ms since the show started) of every slide / step change and every sentence read. */
    const watchShow = () => E(`(async () => {
      const e = await ${engine};
      const t0 = performance.now();
      window.__showLog = [];
      e.on('state', (s) => window.__showLog.push({ t: performance.now() - t0, kind: 'state', index: s.index, step: s.step, ended: s.ended }));
      e.on('tts', (s) => window.__showLog.push({ t: performance.now() - t0, kind: 'tts', on: s.on, paused: s.paused, text: s.current?.text || null, slide: s.current?.slideId || null, engine: s.engine }));
      return !!e.narrator;
    })()`);

    await test('setup', 'the page starts with the stub voice', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await installStub();
      ok(await makeDeck() === 3, 'three slides');
      await sleep(300);
      noErrors();
    });

    await test('settings', '[F:TTS-007] Settings › Read Aloud: tab, on / off, engine, speaker, language, speed, quality, read source, preview (real clicks)', async () => {
      await E(`__msm.run('ttsSettings'); 1`);
      await p.waitFor('!!document.querySelector("#settings-overlay.visible .tts-enable")', 8000);
      ok(await E('[...document.querySelectorAll("#settings-overlay .dlg-tab")].some((b) => b.classList.contains("active") && /Read Aloud/.test(b.textContent))'), 'the Read Aloud tab is active');
      ok(await E('[...document.querySelectorAll("#settings-overlay .dlg-tab")].every((b) => b.querySelector("svg"))'), 'tabs have icons');
      // on / off (first row's check box)
      await sleep(400);
      await clickSel('#settings-overlay .tts-enable input');
      await p.waitFor('__msm.settings.get("tts").on === true', 4000);
      // speaker (the voice rows are on the Voice models tab)
      await E(`document.querySelector('#settings-overlay .set-tab[data-tab=ttsModels]').click()`); await sleep(300);
      await E(`(() => { const s = [...document.querySelectorAll('#settings-overlay select')].find((x) => [...x.options].some((o) => /\\(M3\\)/.test(o.text))); s.value = '7'; s.dispatchEvent(new Event('change')); return 1; })()`);
      ok(await E('__msm.settings.get("tts").voice') === 7, 'speaker saved');
      // every speaker of the model is offered
      ok(await E(`[...document.querySelectorAll('#settings-overlay select')].find((x) => [...x.options].some((o) => /\\(M3\\)/.test(o.text))).options.length`) === 10, 'ten speakers');
      // language: automatic + the model's 31 languages
      await E(`document.querySelector('#settings-overlay .set-tab[data-tab=tts]').click()`); await sleep(300);
      ok(await E(`[...document.querySelectorAll('#settings-overlay select')].find((x) => x.querySelector('option[value=auto]')).options.length`) === 32, 'automatic + 31 languages');
      // read source
      await E(`(() => { const s = [...document.querySelectorAll('#settings-overlay select')].find((x) => x.querySelector('option[value=notesSlide]')); s.value = 'notesSlide'; s.dispatchEvent(new Event('change')); return 1; })()`);
      ok(await E('__msm.settings.get("tts").source') === 'notesSlide', 'source saved');
      await setTts({ source: 'notes' });
      // preview speaks one sample in the chosen voice (the stub records it)
      await E(`document.querySelector('#settings-overlay .set-tab[data-tab=ttsModels]').click()`); await sleep(300);
      const before = await E('window.__msmTtsStub.calls.length');
      await clickSel('#settings-overlay .tts-preview');
      await p.waitFor(`window.__msmTtsStub.calls.length > ${before}`, 5000);
      ok(await E('window.__msmTtsStub.calls.at(-1).voice') === 7, 'preview uses the chosen speaker');
      // engine: system voices → a voice list instead of the speakers, pitch row
      await E(`(() => { const s = [...document.querySelectorAll('#settings-overlay select')].find((x) => x.querySelector('option[value=system]')); s.value = 'system'; s.dispatchEvent(new Event('change')); return 1; })()`);
      await sleep(300);
      ok(await E('__msm.settings.get("tts").engine') === 'system', 'engine saved');
      ok(await E('/Pitch/.test(document.querySelector("#settings-overlay").textContent)'), 'pitch for system voices');
      await setTts({ engine: 'neural' });
      await E(`document.querySelectorAll('#settings-overlay .dialog-close-btn').forEach((b) => b.click()); 1`);
      await sleep(300);
      noErrors();
    });

    await test('download', '[F:TTS-008] [F:TTS-009] model manager: download popup with percent and speed, cancel keeps the parts, resume completes, delete', async () => {
      await E(`window.__msmTtsExtraModels = [${JSON.stringify(tinyModel)}]; 1`);
      await E(`__msm.run('ttsSettings'); 1`);
      await p.waitFor('!!document.querySelector("#settings-overlay.visible .tts-enable")', 8000);
      await E(`document.querySelector('#settings-overlay .set-tab[data-tab=ttsModels]').click()`); await sleep(300);
      await p.waitFor('!!document.querySelector("#settings-overlay .tts-model[data-model=tiny-test] .tts-dl-btn")', 8000);
      ok(await E('document.querySelectorAll("#settings-overlay .tts-model").length') === 3, 'voice model 3, voice model 2 and the test model are listed');
      ok(/Not installed/.test(await E('document.querySelector("#settings-overlay .tts-model[data-model=tiny-test] .tts-model-status").textContent')), 'not installed');
      await clickSel('#settings-overlay .tts-model[data-model=tiny-test] .tts-dl-btn');
      await p.waitFor('!!document.querySelector("#tts-download-overlay.visible")', 5000);
      await p.waitFor('Number(document.querySelector("#tts-download-overlay .tts-dl")?.dataset.pct || 0) >= 20', 15000);
      const shown = await E('({ pct: document.querySelector("#tts-download-overlay .tts-dl-pct").textContent, bytes: document.querySelector("#tts-download-overlay .tts-dl-bytes").textContent, speed: document.querySelector("#tts-download-overlay .tts-dl-speed").textContent, file: document.querySelector("#tts-download-overlay .tts-dl-file").textContent })');
      ok(/^\d+%$/.test(shown.pct) && /MB|KB/.test(shown.bytes) && /\/s/.test(shown.speed) && /a\.bin/.test(shown.file), JSON.stringify(shown));
      // Cancel (real click on the popup button)
      await clickSel('#tts-download-overlay .dialog-footer button');
      await p.waitFor('!document.querySelector("#tts-download-overlay")', 5000);
      await sleep(500);
      await E(`(async () => { const m = await import('/js/editor/settingsDialog.js'); document.querySelectorAll('#settings-overlay .dialog-close-btn').forEach((b) => b.click()); await new Promise((r) => setTimeout(r, 200)); m.openSettings('ttsModels'); return 1; })()`);
      await p.waitFor('/Partly downloaded/.test(document.querySelector("#settings-overlay .tts-model[data-model=tiny-test] .tts-model-status")?.textContent || "")', 8000);
      ok(/Resume/.test(await E('document.querySelector("#settings-overlay .tts-model[data-model=tiny-test] .tts-dl-btn").textContent')), 'the button says Resume');
      const requests = host.log.length;
      await clickSel('#settings-overlay .tts-model[data-model=tiny-test] .tts-dl-btn');
      await p.waitFor('/Installed/.test(document.querySelector("#settings-overlay .tts-model[data-model=tiny-test] .tts-model-status")?.textContent || "")', 20000);
      const resumed = host.log.slice(requests);
      ok(resumed[0]?.range && /^bytes=\d+-$/.test(resumed[0].range) && Number(resumed[0].range.slice(6, -1)) > 0, `resumed with Range: ${JSON.stringify(resumed)}`);
      ok(await E(`import('/js/tts/modelStore.js').then((m) => m.isInstalled('tiny-test'))`) === true, 'installed');
      const bytesOk = await E(`import('/js/tts/modelStore.js').then(async (m) => { const d = await new Promise((r) => { const q = indexedDB.open('msm-tts'); q.onsuccess = () => r(q.result); }); const blob = await new Promise((r) => { const g = d.transaction('files').objectStore('files').get('tiny-test/a.bin'); g.onsuccess = () => r(g.result); }); return blob.size; })`);
      ok(bytesOk === tinyFiles['a.bin'].length, `stored size ${bytesOk}`);
      // Delete (confirm in the popup)
      await clickSel('#settings-overlay .tts-model[data-model=tiny-test] .tts-del-btn');
      await p.waitFor('!!document.querySelector(".dialog-overlay.visible .dialog-footer button.primary") && /Delete the Tiny Test Model/.test(document.body.textContent)', 5000);
      await E(`[...document.querySelectorAll('.dialog-overlay.visible .dialog-footer button.primary')].at(-1).click(); 1`);
      await p.waitFor('/Not installed/.test(document.querySelector("#settings-overlay .tts-model[data-model=tiny-test] .tts-model-status")?.textContent || "")', 8000);
      ok(await E(`import('/js/tts/modelStore.js').then((m) => m.isInstalled('tiny-test'))`) === false, 'deleted');
      ok(!(await E('!!document.querySelector("#settings-overlay .tts-folder-btn")')), 'no Open Folder button on the web');
      await E(`document.querySelectorAll('#settings-overlay .dialog-close-btn').forEach((b) => b.click()); 1`);
      await sleep(300);
      noErrors();
    });

    await test('download', '[F:TTS-010] turning narration on without a model downloads it automatically (progress popup), then speaks with it', async () => {
      await E(`window.__msmTtsExtraModels = [${JSON.stringify(tinyModel)}]; 1`);
      await E('delete window.__msmTtsStub; 1');
      await setTts({ on: false, model: 'tiny-test', autoDownload: true });
      await E(`__msm.run('ttsNarrate'); 1`);
      await p.waitFor('!!document.querySelector("#tts-download-overlay.visible")', 5000);
      await p.waitFor('!document.querySelector("#tts-download-overlay")', 20000);
      ok(await E(`import('/js/tts/modelStore.js').then((m) => m.isInstalled('tiny-test'))`) === true, 'downloaded on its own');
      ok(await E('__msm.settings.get("tts").on') === true, 'narration is on');
      ok(await E(`import('/js/tts/tts.js').then((m) => m.resolveEngine()).then((e) => e.engine)`) === 'neural', 'the neural engine is used once the model is there');
      await E(`import('/js/tts/modelStore.js').then((m) => m.deleteModel('tiny-test'))`);
      noErrors();
    });

    await test('download', '[F:TTS-010] without a model and with automatic download off: asked, "Use System Voices" falls back with a notice', async () => {
      await setTts({ on: false, model: 'supertonic2-int8', autoDownload: false });
      await E(`__msm.run('ttsNarrate'); 1`);
      await p.waitFor('[...document.querySelectorAll(".dialog-overlay.visible .dialog-footer button")].some((b) => /Use System Voices/.test(b.textContent))', 5000);
      ok(/Neural Voice 2 INT8 voice model \(9\d\.\d MB\)/.test(await E('document.querySelector(".dialog-overlay.visible .dlg-msg").textContent')), 'names the model and its size');
      const btn = await E(`(() => { const b = [...document.querySelectorAll('.dialog-overlay.visible .dialog-footer button')].find((x) => /Use System Voices/.test(x.textContent)); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await click(btn.x, btn.y, { wait: 400 });
      await p.waitFor('/system voices read instead/.test(document.getElementById("toast-host")?.textContent || "")', 4000);
      const eng = await E(`import('/js/tts/tts.js').then((m) => m.resolveEngine())`);
      ok(eng.fallback === true && (eng.engine === 'system' || eng.engine === 'none'), JSON.stringify(eng));
      await installStub();
      await setTts({ on: true, model: 'supertonic3-int8', autoDownload: true });
      noErrors();
    });

    await test('show', '[F:TTS-001] [F:TTS-014] the show reads the notes, holds the slide until the reading ends, then advances; the next slide is synthesized ahead', async () => {
      await installStub(0.06);
      await setTts({ on: true, splitBuilds: true, gap: 0.3, noNotesWait: 1 });
      await E(`__msm.store.goto(__msm.store.doc.slides[0].id); __msm.run('playStart'); 1`);
      await p.waitFor('!!document.getElementById("inline-show")', 8000);
      ok(await watchShow(), 'narration attached to the show');
      await p.waitFor('window.__showLog.some((x) => x.kind === "state" && x.index === 1)', 15000);
      const log = await E('window.__showLog');
      const s2 = log.find((x) => x.kind === 'tts' && x.text === 'Zeta eta theta.');
      const adv = log.find((x) => x.kind === 'state' && x.index === 1);
      ok(s2 && adv, JSON.stringify(log));
      const clip = 'Zeta eta theta.'.length * 0.06;
      ok(adv.t - s2.t >= clip * 1000 - 60, `the slide stayed while the last sentence played (${Math.round(adv.t - s2.t)} ms ≥ ${clip * 1000} ms)`);
      ok(adv.t - s2.t < clip * 1000 + 2500, `and moved on soon after (${Math.round(adv.t - s2.t)} ms)`);
      const first = log.find((x) => x.kind === 'tts' && x.text === 'Alpha beta gamma delta epsilon.');
      ok(!first || first.t < s2.t, 'sentences in order');
      ok(await E('window.__msmTtsStub.calls.some((c) => c.text === "Alpha beta gamma delta epsilon.")'), 'the first sentence was read');
      // the next slide's notes were synthesized before the show got there
      const calls = await E('window.__msmTtsStub.calls.map((c) => c.text)');
      const iNext = calls.indexOf('First build paragraph here.');
      ok(iNext >= 0, `next slide synthesized: ${calls}`);
      ok(await E('window.__msmTtsStub.calls.find((c) => c.text === "Zeta eta theta.").voice === __msm.settings.get("tts").voice'), 'the chosen speaker');
      noErrors();
    });

    await test('show', '[F:TTS-011] builds follow the speech: one notes paragraph per click, then the next slide; a slide without notes waits its seconds', async () => {
      await p.waitFor('window.__showLog.some((x) => x.kind === "state" && x.index === 2)', 20000);
      const log = await E('window.__showLog');
      const p1 = log.find((x) => x.kind === 'tts' && x.text === 'First build paragraph here.');
      const step1 = log.find((x) => x.kind === 'state' && x.index === 1 && x.step === 1);
      const p2 = log.find((x) => x.kind === 'tts' && x.text === 'Second build paragraph here.');
      ok(p1 && step1 && p2, JSON.stringify(log.slice(-12)));
      ok(step1.t >= p1.t + 'First build paragraph here.'.length * 60 - 60, 'the click came after paragraph 1 was read');
      ok(p2.t >= step1.t, 'paragraph 2 is read at build 1');
      // slide 3 has no notes: it stays noNotesWait (1 s), then the show ends
      await p.waitFor('window.__showLog.some((x) => x.kind === "state" && x.ended)', 8000);
      const log2 = await E('window.__showLog');
      const s3 = log2.find((x) => x.kind === 'state' && x.index === 2);
      const end = log2.find((x) => x.kind === 'state' && x.ended);
      ok(end.t - s3.t >= 900 && end.t - s3.t < 3500, `a slide without notes stays ~1 s (${Math.round(end.t - s3.t)} ms)`);
      await stopShow();
      noErrors();
    });

    await test('show', '[F:TTS-012] in the show: Next interrupts and reads the next slide, T turns narration off / on, Shift+T pauses, right-click menu', async () => {
      await installStub(0.12);
      await setTts({ on: true });
      await E(`__msm.store.goto(__msm.store.doc.slides[0].id); __msm.run('playStart'); 1`);
      await p.waitFor('!!document.getElementById("inline-show")', 8000);
      await watchShow();
      await p.waitFor(`${engine}.then((e) => e.narrator?.current?.text === "Alpha beta gamma delta epsilon.")`, 8000);
      await p.key('ArrowRight', 'ArrowRight');
      await p.waitFor('window.__showLog.some((x) => x.kind === "state" && x.index === 1)', 5000);
      await p.waitFor('window.__showLog.some((x) => x.kind === "tts" && x.text === "First build paragraph here.")', 8000);
      ok(!(await E('window.__showLog.some((x) => x.kind === "tts" && x.text === "Zeta eta theta.")')), 'the rest of slide 1 was not read after Next');
      // T: off (badge), T: on
      await p.key('t', 'KeyT');
      await p.waitFor('window.__showLog.some((x) => x.kind === "tts" && x.on === false)', 3000);
      ok(await E('document.querySelector("#inline-show .tts-badge")?.dataset.state') === 'off', 'badge says off');
      await p.key('t', 'KeyT');
      await p.waitFor('(window.__showLog.filter((x) => x.kind === "tts").at(-1) || {}).on === true', 3000);
      // Shift+T: pause, again: resume
      await p.key('T', 'KeyT', 8);
      await p.waitFor('(window.__showLog.filter((x) => x.kind === "tts").at(-1) || {}).paused === true', 3000);
      const idx = await E('window.__showLog.filter((x) => x.kind === "state").at(-1).index');
      await sleep(2500);
      ok(await E('window.__showLog.filter((x) => x.kind === "state").at(-1).index') === idx, 'paused: the show does not move on');
      await p.key('T', 'KeyT', 8);
      await p.waitFor('(window.__showLog.filter((x) => x.kind === "tts").at(-1) || {}).paused === false', 3000);
      // the right-click menu has the narration rows (app menu, not the webview's)
      await click(700, 400, { button: 'right', wait: 400 });
      await p.waitFor('!!document.querySelector("#context-menu .ctx-item")', 3000);
      const labels = await E('[...document.querySelectorAll("#context-menu .ctx-item .ctx-label")].map((x) => x.textContent.trim())');
      ok(labels.includes('Narration (T)') && labels.includes('Pause Narration (Shift+T)') && labels.includes('Record Show with Narration'), labels.join('|'));
      ok(await E('[...document.querySelectorAll("#context-menu .ctx-item")].filter((r) => /Narration|Record Show/.test(r.textContent)).every((r) => r.querySelector(".ctx-icon svg"))'), 'menu rows have icons');
      await pickMenu('Narration (T)');
      await p.waitFor('(window.__showLog.filter((x) => x.kind === "tts").at(-1) || {}).on === false', 3000);
      await stopShow();
      await setTts({ on: true });
      noErrors();
    });

    await test('show', '[F:TTS-013] presenter view: narration buttons drive the show, the sentence being read is highlighted in the notes', async () => {
      await installStub(0.15);
      await setTts({ on: true });
      await E(`(async () => { const m = await import('/js/show/launch.js'); __msm.store.goto(__msm.store.doc.slides[0].id); m.startShow({ presenter: true }); return 1; })()`);
      await p.waitFor('!!document.getElementById("inline-show")', 8000);
      await watchShow();
      // the presenter page in its own tab (a pop-up needs a click; the BroadcastChannel is the same)
      const tgt = await p.send('Target.createTarget', { url: `${url}presenter.html`, background: true });
      const pv = await page(b, /presenter\.html/);
      try {
        await pv.waitFor('!!document.getElementById("pv-tts") && document.getElementById("pv-notes").textContent.length > 5', 10000);
        await pv.waitFor('CSS.highlights.has("msm-tts")', 8000);
        const hl = await pv.eval('(() => { const r = [...CSS.highlights.get("msm-tts")][0]; return r.toString(); })()');
        ok(/Alpha beta gamma delta epsilon\.|Zeta eta theta\./.test(hl), `highlighted "${hl}"`);
        ok(await pv.eval('document.getElementById("pv-tts").classList.contains("on") && !!document.querySelector("#pv-tts svg")'), 'the narration button is on, with an icon');
        // click the button in the presenter view: narration goes off in the show
        const r = await pv.eval('(() => { const q = document.getElementById("pv-tts").getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()');
        for (const type of ['mousePressed', 'mouseReleased']) await pv.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
        await p.waitFor('(window.__showLog.filter((x) => x.kind === "tts").at(-1) || {}).on === false', 5000);
        await pv.waitFor('!document.getElementById("pv-tts").classList.contains("on") && !CSS.highlights.has("msm-tts")', 5000);
        // and on again from the presenter's keyboard (T)
        await pv.key('t', 'KeyT');
        await p.waitFor('(window.__showLog.filter((x) => x.kind === "tts").at(-1) || {}).on === true', 5000);
      } finally { pv.close(); await p.send('Target.closeTarget', { targetId: tgt.targetId }).catch(() => {}); await p.send('Page.bringToFront').catch(() => {}); }
      await stopShow();
      noErrors();
    });

    await test('show', '[F:TTS-015] [F:TTS-002] Reading View is narrated too; Play from Start with Narration turns narration on and starts the show', async () => {
      await installStub(0.05);
      await setTts({ on: true });
      await E(`__msm.store.goto(__msm.store.doc.slides[0].id); __msm.run('readingView'); 1`);
      await p.waitFor('!!document.querySelector("#inline-show.reading-view")', 8000);
      await watchShow();
      await p.waitFor('window.__showLog.some((x) => x.kind === "state" && x.index === 1)', 12000);
      ok(await E('window.__showLog.some((x) => x.kind === "tts" && x.text === "Zeta eta theta.")'), 'notes read in Reading View');
      await stopShow();
      await setTts({ on: false });
      await E(`__msm.run('ttsPlayFromStart'); 1`);
      await p.waitFor('!!document.getElementById("inline-show")', 8000);
      ok(await E('__msm.settings.get("tts").on') === true, 'narration on');
      ok(await E(`${engine}.then((e) => e.index === 0 && !!e.narrator?.on)`), 'from the first slide, narrated');
      await stopShow();
      noErrors();
    });

    await test('notes', '[F:TTS-004] Play Notes in the notes pane: reads the slide\'s notes with the sentence highlighted, the button stops it', async () => {
      await installStub(0.15);
      await E(`__msm.store.goto(__msm.store.doc.slides[0].id); __msm.ui?.setBottomTab?.('notes'); 1`);
      await p.waitFor('!!document.querySelector("#notes-pane .tts-notes-play")', 8000);
      ok(await E('!!document.querySelector("#notes-pane .tts-notes-play svg")'), 'the button has an icon');
      await clickSel('#notes-pane .tts-notes-play');
      await p.waitFor('CSS.highlights.has("msm-tts")', 5000);
      ok(/Alpha beta gamma delta epsilon\./.test(await E('[...CSS.highlights.get("msm-tts")][0].toString()')), 'first sentence highlighted in the notes editor');
      ok(await E('document.querySelector("#notes-pane .tts-notes-play").classList.contains("on")'), 'button shows Stop');
      await p.waitFor('/Zeta eta theta/.test(CSS.highlights.has("msm-tts") ? [...CSS.highlights.get("msm-tts")][0].toString() : "")', 8000);
      await clickSel('#notes-pane .tts-notes-play');
      const stopped = '!CSS.highlights.has("msm-tts") && !document.querySelector("#notes-pane .tts-notes-play").classList.contains("on")';
      // a busy machine: the press can land while the pane redraws the button — press Stop once more if it still plays
      if (!(await p.waitFor(stopped, 2000).catch(() => false))) { await clickSel('#notes-pane .tts-notes-play'); }
      await p.waitFor(stopped, 4000);
      noErrors();
    });

    await test('export', '[F:TTS-006] Movie with Narration: video + audio track, each slide as long as its narration', async () => {
      await installStub(0.05);
      const r = await E(`(async () => {
        const m = await import('/js/tts/ttsUi.js');
        const res = await m.exportNarratedMovie({ target: '', res: '480p', fps: 10, seconds: 1.5, anims: false });
        if (!res) return null;
        const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = URL.createObjectURL(new Blob([res.bytes], { type: res.mime }));
        await new Promise((r) => { v.onloadedmetadata = r; v.onerror = r; setTimeout(r, 5000); });
        const txt = new TextDecoder('latin1').decode(res.bytes);
        let rms = 0;
        try { const ac = new OfflineAudioContext(1, 1, 48000); const buf = await ac.decodeAudioData(res.bytes.slice().buffer); const d = buf.getChannelData(0); let s = 0; for (let i = 0; i < d.length; i += 7) s += d[i] * d[i]; rms = Math.sqrt(s / (d.length / 7)); } catch (e) { rms = -1; }
        const narr = [...res.narration.values()].map((x) => x.duration);
        return { container: res.container, n: res.bytes.length, h: v.videoHeight, dur: v.duration, duration: res.duration, audio: /mp4a|A_OPUS/.test(txt), rms, narr, slides: res.narration.size };
      })()`);
      ok(r, 'rendered');
      ok(r.n > 3000 && r.h === 480, JSON.stringify(r));
      ok(r.audio && r.rms > 0.001, `narration audio track ${JSON.stringify(r)}`);
      ok(r.slides === 2, 'two slides have notes');
      const speech = r.narr.reduce((a, b) => a + b, 0);
      // slide 3 (no notes) is shown 1.5 s; the movie = narrations + that slide (+ small transition/settle time)
      ok(r.duration >= speech + 1.4 && r.duration <= speech + 4, `movie ${r.duration}s vs narration ${speech}s + 1.5s`);
      noErrors();
    });

    await test('export', '[F:TTS-005] Save Narration to Slides: WAV recordings with the speech length and build clicks; undoable', async () => {
      await installStub(0.05);
      const n = await E(`import('/js/tts/ttsUi.js').then((m) => m.saveNarrationToSlides({ ask: false }))`);
      ok(n === 2, `slides with narration ${n}`);
      const rec = await E(`(() => { const d = __msm.store.doc; return d.slides.map((s) => s.recording ? { mime: d.media?.[s.recording.media]?.mime || __msm.store.media.get(s.recording.media)?.mime, duration: s.recording.duration, steps: s.recording.steps } : null); })()`);
      ok(rec[0] && rec[0].mime === 'audio/wav' && rec[0].duration > 2, JSON.stringify(rec));
      ok(rec[1] && rec[1].steps.length === 2 && rec[1].steps[0] > 1, `build clicks timed by the speech ${JSON.stringify(rec[1])}`);
      ok(rec[2] === null, 'no recording for the slide without notes');
      ok(await E('__msm.store.doc.settings.useRecordings') === true, 'recordings are used');
      // PPTX export: the WAV is embedded as a hidden audio shape that plays on entry, the slide advances after the speech
      const px = await E(`(async () => {
        const D = await import('/js/io/document.js'); const P = await import('/js/io/platform.js'); const Z = await import('/js/io/zip.js');
        const bytes = await P.packBundle(D.docToBundle(__msm.store.doc, __msm.store.media), 'pptx');
        const z = await Z.readZip(bytes);
        const get = (n) => { const f = z instanceof Map ? z.get(n) : (Array.isArray(z) ? z.find((x) => x.name === n)?.data : z[n]); return f ? new TextDecoder().decode(f) : ''; };
        const names = z instanceof Map ? [...z.keys()] : Array.isArray(z) ? z.map((x) => x.name) : Object.keys(z);
        const s1 = get('ppt/slides/slide1.xml');
        return { wavs: names.filter((n) => n.startsWith('ppt/media/') && n.endsWith('.wav')).length, ct: get('[Content_Types].xml').includes('Extension="wav" ContentType="audio/wav"'), adv: (/advTm="([0-9]+)"/.exec(s1) || [])[1], audio: s1.includes(':audioFile'), timing: s1.includes('<p:audio>') };
      })()`);
      ok(px.wavs === 2 && px.ct && px.audio && px.timing && Math.abs(Number(px.adv) - rec[0].duration * 1000) < 2, `pptx narration ${JSON.stringify(px)}`);
      await E('__msm.store.undo(); 1');
      ok(await E('!__msm.store.doc.slides[0].recording'), 'undo removes them');
      noErrors();
    });

    await test('record', '[F:TTS-003] live recording of the running show: the show with the narration track is saved as a video', async () => {
      await installStub(0.08);
      await setTts({ on: true });
      await installCapture();
      await E(`__msm.store.goto(__msm.store.doc.slides[0].id); __msm.run('playStart'); 1`);
      await p.waitFor('!!document.getElementById("inline-show")', 8000);
      await sleep(400);
      // the show command (the presenter view / main window path; the menu rows run the same code — see the T test)
      await E(`import('/js/show/launch.js').then((m) => m.sendShowCommand({ cmd: 'ttsRecord', on: true }))`);
      await p.waitFor('import("/js/tts/liveRecord.js").then((m) => m.liveRecording())', 5000);
      await sleep(3500);
      ok(await E(`${engine}.then((e) => e.index >= 0 && !!e.narrator?.on)`), 'the show goes on narrated while recording');
      await E(`import('/js/show/launch.js').then((m) => m.sendShowCommand({ cmd: 'ttsRecord', on: false }))`);
      await p.waitFor('!!window.__rec', 10000);
      const rec = await E('window.__rec');
      ok(rec.size > 2000 && /video\/(webm|mp4)/.test(rec.mime) && /-narrated\.(webm|mp4)$/.test(rec.name), JSON.stringify(rec));
      ok(rec.audio, `the narration track is in the file ${JSON.stringify(rec)}`);
      await E('clearInterval(window.__capTimer); 1');
      await stopShow();
      noErrors();
    });

    await test('record', '[F:TTS-003] full-screen show: the app right-click menu stays above the show, and its rows start / stop the live recording (real clicks)', async () => {
      await installStub(0.08);
      await setTts({ on: true });
      await E('window.__rec = null; 1');
      await installCapture();
      // a real click starts the show (the user activation lets it go full screen)
      await E(`(() => { const b = document.createElement('button'); b.id = 'tts-go'; b.textContent = 'go'; b.style.cssText = 'position:fixed;left:10px;top:200px;z-index:99999;width:80px;height:40px'; b.onclick = () => { b.remove(); __msm.store.goto(__msm.store.doc.slides[0].id); __msm.run('playStart'); }; document.body.appendChild(b); return 1; })()`);
      // the headless browser refuses real full screen ("not granted"): record which element asks for it. The page root is
      // full screen (not the show host), so the menu, tooltips and dialogs keep their z-order above the show instead
      // of staying behind a top-layer host.
      await E(`window.__fsAsk = []; window.__fsOrig = Element.prototype.requestFullscreen; Element.prototype.requestFullscreen = function () { window.__fsAsk.push(this === document.documentElement ? 'root' : (this.id || this.tagName)); return Promise.resolve(); }; 1`);
      await clickSel('#tts-go', { wait: 600 });
      await p.waitFor('!!document.getElementById("inline-show")', 8000);
      await p.waitFor('window.__fsAsk.length > 0', 5000);
      ok(await E('JSON.stringify(window.__fsAsk)') === '["root"]', `full screen asked for ${await E('JSON.stringify(window.__fsAsk)')}`);
      const showMenu = () => click(700, 400, { button: 'right', wait: 400 });
      await showMenu();
      ok(await E('(() => { const r = document.querySelector("#context-menu .ctx-item"); if (!r) return false; const q = r.getBoundingClientRect(); return !!document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)?.closest("#context-menu"); })()'), 'the menu is on top of the full-screen show');
      await pickMenu('Record Show with Narration', showMenu);
      await p.waitFor('import("/js/tts/liveRecord.js").then((m) => m.liveRecording())', 5000);
      await sleep(3000);
      await showMenu();
      await pickMenu('Stop Recording and Save', showMenu);
      await p.waitFor('!!window.__rec', 10000);
      const rec = await E('window.__rec');
      ok(rec.size > 2000 && rec.audio, JSON.stringify(rec));
      ok(await E('!!document.getElementById("inline-show")'), 'still in the show');
      // the tooltip / toast layers sit above the show too
      ok(await E('(() => { const z = (el) => +getComputedStyle(el).zIndex || 0; const show = z(document.getElementById("inline-show")); return [document.getElementById("toast-host"), document.getElementById("tooltip")].every((el) => !el || z(el) > show); })()'), 'tooltip and toast layers above the show');
      await p.key('Escape', 'Escape');
      await p.waitFor('!document.getElementById("inline-show")', 8000);
      await E('clearInterval(window.__capTimer); Element.prototype.requestFullscreen = window.__fsOrig; 1');
      await sleep(300);
      noErrors();
    });

    await test('record', '[F:TTS-003] presenter End while recording: the recording is saved before the show closes', async () => {
      await installStub(0.08);
      await setTts({ on: true });
      await E('window.__rec = null; 1');
      await installCapture();
      await E(`(async () => { const m = await import('/js/show/launch.js'); __msm.store.goto(__msm.store.doc.slides[0].id); m.startShow({ presenter: true }); return 1; })()`);
      await p.waitFor('!!document.getElementById("inline-show")', 8000);
      const tgt = await p.send('Target.createTarget', { url: `${url}presenter.html`, background: true });
      const pv = await page(b, /presenter\.html/);
      try {
        await pv.waitFor('!!document.getElementById("pv-end") && document.getElementById("pv-notes").textContent.length > 5', 10000);
        await E(`import('/js/show/launch.js').then((m) => m.sendShowCommand({ cmd: 'ttsRecord', on: true }))`);
        await p.waitFor('import("/js/tts/liveRecord.js").then((m) => m.liveRecording())', 5000);
        await sleep(2500);
        const r = await pv.eval('(() => { const q = document.getElementById("pv-end").getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; })()');
        for (const type of ['mousePressed', 'mouseReleased']) await pv.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
        await p.waitFor('!document.getElementById("inline-show")', 10000);
        const rec = await E('window.__rec');
        ok(rec && rec.size > 2000 && rec.audio && rec.showOpen, `saved before closing: ${JSON.stringify(rec)}`);
      } finally { pv.close(); await p.send('Target.closeTarget', { targetId: tgt.targetId }).catch(() => {}); await p.send('Page.bringToFront').catch(() => {}); }
      await E('clearInterval(window.__capTimer); 1');
      noErrors();
    });

    await test('notes', '[F:TTS-004] Review › Read Aloud uses the TTS voice (neural voice model / stub) with the word highlight on the slide', async () => {
      await installStub(0.1);
      await E(`(async () => { const M = await import('/js/core/model.js'); __msm.store.goto(__msm.store.doc.slides[0].id); __msm.store.change('t', (d) => { const t = d.slides[0].elements.find((e) => e.placeholder === 'title'); t.text = M.textBody([M.paragraph('Read this title aloud please')]); }); __msm.store.select([]); return 1; })()`);
      const before = await E('window.__msmTtsStub.calls.length');
      await E(`__msm.run('readAloud'); 1`);
      await p.waitFor(`window.__msmTtsStub.calls.slice(${before}).some((c) => c.text === 'Read this title aloud please')`, 6000);
      await p.waitFor('CSS.highlights.has("msm-read")', 5000);
      const w1 = await E('[...CSS.highlights.get("msm-read")][0].toString()');
      await p.waitFor(`CSS.highlights.has("msm-read") && [...CSS.highlights.get("msm-read")][0].toString() !== ${JSON.stringify(w1)}`, 5000);
      ok(['Read', 'this', 'title', 'aloud', 'please'].includes(w1), `word highlighted "${w1}"`);
      ok(await E(`import('/js/proof/speech.js').then((m) => !!m.readingState())`), 'reading');
      await E(`import('/js/proof/speech.js').then((m) => { m.pauseReading(); return m.readingState().paused; })`);
      await E(`import('/js/proof/speech.js').then((m) => m.stopReading())`);
      await p.waitFor('!CSS.highlights.has("msm-read")', 3000);
      noErrors();
    });

    await test('engine', '[F:TTS-016] onnxruntime-web loads in the TTS worker (WASM) and checks the model it is given', async () => {
      const r = await E(`(async () => {
        const w = new Worker('/js/tts/ttsWorker.js', { type: 'module' });
        const dims = new BigInt64Array([1n, 1n, 1n, 1n, 1n, 1n]);
        const voices = new Uint8Array(48 + 8); voices.set(new Uint8Array(dims.buffer), 0);
        const cfg = new TextEncoder().encode(JSON.stringify({ ae: { sample_rate: 44100, base_chunk_size: 512 }, ttl: { chunk_compress_factor: 6, latent_dim: 24 } }));
        const junk = () => new Uint8Array([8, 1, 18, 3, 1, 2, 3]).buffer;
        const res = await new Promise((resolve) => { w.onmessage = (e) => resolve(e.data); w.onerror = (e) => resolve({ ok: false, error: 'worker: ' + e.message }); w.postMessage({ id: 1, type: 'load', model: 'x', files: { dp: junk(), te: junk(), ve: junk(), voc: junk(), ttsJson: cfg.buffer, indexer: new Uint8Array(8).buffer, voices: voices.buffer } }); setTimeout(() => resolve({ ok: false, error: 'timeout' }), 20000); });
        w.terminate();
        return res;
      })()`);
      ok(r.ok === false && !/timeout|worker:|backend|wasm|fetch|import/i.test(r.error) && /protobuf|model|load|session|parse/i.test(r.error), `ORT loaded and refused the junk model: ${JSON.stringify(r)}`);
      noErrors();
    });
  } finally {
    await host.close();
    p?.close();
    await b.close();
  }
}
