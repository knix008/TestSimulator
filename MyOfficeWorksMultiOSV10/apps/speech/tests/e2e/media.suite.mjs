// E2E for the 'media' package: video / audio playback options through the inspector, the trim
// dialog (real mouse drags on its handles), bookmarks, captions, poster frames, the editor
// playback bar, Record Audio (fake microphone), live camera elements (fake camera), 3D models
// (WebGL view, drag-to-rotate, Pan & Zoom, views gallery, 3D animation), Record Slide Show
// (narration + ink), recordings / soundtrack / bookmarks in the show, and the movie, GIF and
// image-sequence exports.
import { launch, page, sleep } from './cdp.mjs';

const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };

const HELPERS = `
window.__md = {
  // a 2.5 s WebM with moving colour and a tone, made with the page's own recorder
  async clip(sec = 2.5) {
    const c = document.createElement('canvas'); c.width = 320; c.height = 180;
    const g = c.getContext('2d');
    const ac = new AudioContext(); const osc = ac.createOscillator(); const dst = ac.createMediaStreamDestination();
    osc.frequency.value = 440; osc.connect(dst); osc.start();
    const s = c.captureStream(30);
    const rec = new MediaRecorder(new MediaStream([...s.getVideoTracks(), ...dst.stream.getAudioTracks()]), { mimeType: 'video/webm;codecs=vp8,opus' });
    const chunks = []; rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.start(200);
    let size = 0; rec.addEventListener('dataavailable', (e) => { size += e.data.size; });
    // the first encoder of the process takes seconds to start: keep drawing until data flows
    let t0 = performance.now();
    for (let i = 0; i < 200 && size < 2000; i++) { g.fillStyle = '#000'; g.fillRect(0, 0, 320, 180); await new Promise((r) => setTimeout(r, 50)); }
    t0 = performance.now();
    while (performance.now() - t0 < sec * 1000) { const k = (performance.now() - t0) / (sec * 1000); g.fillStyle = 'hsl(' + Math.round(k * 300) + ',80%,50%)'; g.fillRect(0, 0, 320, 180); g.fillStyle = '#fff'; g.fillRect(k * 280, 70, 40, 40); await new Promise((r) => setTimeout(r, 30)); }
    await new Promise((r) => { rec.onstop = r; rec.stop(); });
    osc.stop(); ac.close();
    return new Uint8Array(await new Blob(chunks).arrayBuffer());
  },
  stl() {
    // a unit cube as ASCII STL
    const v = [[0,0,0],[1,0,0],[1,1,0],[0,1,0],[0,0,1],[1,0,1],[1,1,1],[0,1,1]];
    const f = [[0,2,1],[0,3,2],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[2,3,7],[2,7,6],[1,2,6],[1,6,5],[0,4,7],[0,7,3]];
    let s = 'solid cube\\n';
    for (const t of f) { s += 'facet normal 0 0 0\\nouter loop\\n'; for (const i of t) s += 'vertex ' + v[i].join(' ') + '\\n'; s += 'endloop\\nendfacet\\n'; }
    return new TextEncoder().encode(s + 'endsolid cube\\n');
  },
  el() { return __msm.store.selected()[0]; },
  node(id) { return document.querySelector('#canvas-slide-host .el[data-id="' + id + '"]'); },
  rect(sel, root = document) { const el = typeof sel === 'string' ? root.querySelector(sel) : sel; if (!el) return null; el.scrollIntoView?.({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; },
  // like rect(), but waits until the element stops moving (a dialog / bar still opening) and is the element under
  // its centre; a failure says what is there instead
  async hit(sel, root = document) {
    let last = null;
    for (let i = 0; i < 30; i++) {
      const el = typeof sel === 'string' ? root.querySelector(sel) : sel;
      const r = el && this.rect(el);
      if (r) {
        const top = document.elementFromPoint(r.cx, r.cy);
        r.hit = !!top && (el === top || el.contains(top));
        r.under = top ? top.tagName + '.' + (top.getAttribute('class') || '') + '#' + top.id : 'none';
        if (r.hit && last && Math.abs(last.cx - r.cx) < 0.5 && Math.abs(last.cy - r.cy) < 0.5) return r;
        last = r;
      }
      await new Promise((res) => setTimeout(res, 100));
    }
    return last;
  },
  check(text) { const l = [...document.querySelectorAll('#inspector label.dlg-check')].find((x) => x.textContent.trim() === text); return l ? this.rect(l.querySelector('input')) : null; },
  btn(text, root = '#inspector') { const b = [...document.querySelectorAll(root + ' button')].find((x) => x.textContent.trim() === text || x.title === text); return b ? this.hit(b) : null; },
  painted(canvas) { const c = document.createElement('canvas'); c.width = canvas.width; c.height = canvas.height; const g = c.getContext('2d'); g.drawImage(canvas, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 16) if (d[i] > 0) n++; return n; },
};
1`;

export async function run(url, test) {
  const b = await launch({ width: 1500, height: 950, extraArgs: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--auto-select-desktop-capture-source=Entire screen'] });
  let p;
  try {
    p = await page(b);
    await p.goto(url);
    await p.eval(`localStorage.clear(); localStorage.setItem('msm.settings', JSON.stringify({ welcomeSeen: true, lang: 'en', autosaveMin: 0, showStart: false })); Storage.prototype.setItem = () => {}; 1`);
    await p.goto(url);
    const E = (expr) => p.eval(expr);
    const errorsSince = () => { const e = p.errors.filter((x) => !/favicon|help\/.*\.md|11434|ERR_CONNECTION_REFUSED|play\(\) request was interrupted|AbortError/.test(x)); p.errors.length = 0; return e; };
    const noErrors = () => { const e = errorsSince(); ok(!e.length, `page errors:\n${e.join('\n')}`); };
    const mouse = async (type, x, y, buttons = 0, extra = {}) => p.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? (buttons ? 'left' : 'none') : (extra.button || 'left'), buttons, clickCount: type === 'mouseMoved' ? 0 : 1, ...extra });
    const click = async (x, y) => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, 1); await mouse('mouseReleased', x, y, 0); await sleep(150); };
    const clickR = async (r, what) => { ok(r, `not found: ${what}`); ok(r.hit !== false, `${what} is not under the pointer (${r.under} at ${Math.round(r.cx)},${Math.round(r.cy)}; viewport ${await E('innerWidth + "x" + innerHeight')})`); await click(r.cx, r.cy); };
    const drag = async (a, z, n = 12) => {
      await mouse('mouseMoved', a.x, a.y);
      await mouse('mousePressed', a.x, a.y, 1);
      for (let i = 1; i <= n; i++) { await mouse('mouseMoved', a.x + ((z.x - a.x) * i) / n, a.y + ((z.y - a.y) * i) / n, 1); await sleep(16); }
      await mouse('mouseReleased', z.x, z.y, 0);
      await sleep(250);
    };
    const el = () => E('JSON.parse(JSON.stringify(__md.el() || null))');
    let videoId = null;
    // a case that failed half-way must not leave its dialog over the next one (it covered the 3D handles)
    { const rawTest = test; test = (g, n, fn) => rawTest(g, n, g === 'setup' ? fn : async () => { await E(`(async () => { for (let i = 0; i < 4 && document.querySelector('.dialog-overlay.visible'); i++) { document.querySelectorAll('.dialog-overlay.visible .dialog-close-btn').forEach((b) => b.click()); await new Promise((r) => setTimeout(r, 150)); } window.ContextMenu?.hide?.(); return 1; })()`).catch(() => {}); await fn(); }); }
    const window_log = [];

    await test('setup', 'boot, a new document and the test helpers', async () => {
      await p.waitFor('document.body.dataset.ready === "1"', 20000);
      await sleep(300);
      await E(HELPERS);
      await E('__msm.run("new")');
      await sleep(400);
      await E(`(() => { const s = __msm.store.slide; __msm.store.change('clear', () => { s.elements = []; }); __msm.ops.addSlide('blank'); __msm.store.goto(__msm.store.doc.slides[0].id); return 1; })()`);
      noErrors();
    });

    await test('video', 'a dropped video is inserted with its aspect ratio and a poster frame', async () => {
      videoId = await E(`(async () => { const bytes = await __md.clip(); const f = new File([bytes], 'clip.webm', { type: 'video/webm' }); await __msm.files.handleDrop([f], null); return __md.el().id; })()`);
      await p.waitFor('!!__md.el()?.poster', 10000);
      const e = await el();
      ok(e.type === 'media' && e.kind === 'video', 'video element');
      ok(Math.abs(e.w / e.h - 16 / 9) < 0.05, `aspect ${e.w}x${e.h}`);
      ok(await E(`__msm.store.media.get(${JSON.stringify(e.poster)})?.mime === 'image/png'`), 'poster png');
      ok(await E(`!!document.querySelector('#canvas-slide-host [data-media-el="${videoId}"]')`), 'editor video node');
      noErrors();
    });

    await test('inspector', 'Playback options in the inspector: start, volume, fades, checkboxes', async () => {
      await E('__msm.ui.showInspector("format")');
      await sleep(250);
      ok(await E('!!document.querySelector("#inspector select")'), 'inspector rendered');
      // start: In Click Sequence → a media animation appears
      await E(`(() => { const s = [...document.querySelectorAll('#inspector select')].find((x) => [...x.options].some((o) => o.value === 'sequence')); s.value = 'sequence'; s.dispatchEvent(new Event('change')); return 1; })()`);
      await sleep(200);
      ok((await el()).startMode === 'sequence', 'startMode');
      ok(await E(`__msm.store.slide.animations.some((a) => a.kind === 'media' && a.target === ${JSON.stringify(videoId)})`), 'media animation');
      await clickR(await E('__md.btn("Medium")'), 'Medium');
      ok((await el()).volume === 0.5, 'volume medium');
      for (const label of ['Play Full Screen', 'Loop until Stopped', 'Rewind after Playing']) { await clickR(await E(`__md.check(${JSON.stringify(label)})`), label); await sleep(150); }
      const e = await el();
      ok(e.fullScreen && e.loop && e.rewind, JSON.stringify({ f: e.fullScreen, l: e.loop, r: e.rewind }));
      await E(`(() => { const inp = [...document.querySelectorAll('#inspector .insp-row')].find((r) => r.querySelector('label')?.textContent === 'Fade In').querySelector('input'); inp.value = '0.5'; inp.dispatchEvent(new Event('change')); return 1; })()`);
      await sleep(150);
      ok((await el()).fadeIn === 0.5, 'fade in');
      noErrors();
    });

    await test('trim', 'Trim dialog: drag the green and red handles with the mouse, preview, OK', async () => {
      await clickR(await E('__md.btn("Trim…")'), 'Trim…');
      await p.waitFor('!!document.querySelector("#media-trim-overlay .md-h.s")', 8000);
      await sleep(600);
      const s = await E('__md.hit("#media-trim-overlay .md-h.s")'), en = await E('__md.hit("#media-trim-overlay .md-h.e")'), strip = await E('__md.rect("#media-trim-overlay .md-strip")');
      ok(s?.hit && en?.hit, `trim handles under the pointer: ${s?.under} / ${en?.under}`);
      await drag({ x: s.cx, y: s.cy }, { x: strip.x + strip.w * 0.2, y: s.cy });
      await drag({ x: en.cx, y: en.cy }, { x: strip.x + strip.w * 0.8, y: en.cy });
      await clickR(await E('__md.btn("Preview", "#media-trim-overlay")'), 'preview');
      await sleep(400);
      await clickR(await E('__md.rect("#media-trim-overlay .dialog-footer button.primary")'), 'OK');
      await sleep(300);
      const e = await el();
      const dur = await E(`(async () => (await import('/js/media/mediaDialogs.js')).mediaDuration(__msm.store.mediaUrl(__md.el().media), 'video'))()`);
      ok(Math.abs(e.start - dur * 0.2) < dur * 0.06 && e.end != null && Math.abs(e.end - dur * 0.8) < dur * 0.06, `trim ${e.start}–${e.end} of ${dur}`);
      noErrors();
    });

    await test('playback', 'the editor playback bar plays the clip; a bookmark is added at the playhead', async () => {
      await E('__msm.canvas.drawOverlay(); 1');
      await sleep(200);
      const bar = await E('__md.hit(".media-bar-editor .mb-play")');
      ok(bar?.hit, `play button under the pointer: ${bar?.under}`);
      await clickR(bar, 'play button');
      await p.waitFor(`(() => { const v = document.querySelector('#canvas-slide-host [data-media-el="${videoId}"]'); return v && !v.paused && v.currentTime > 0; })()`, 6000);
      await sleep(300);
      await clickR(await E('__md.btn("Add Bookmark at Playhead")'), 'add bookmark');
      await sleep(200);
      const e = await el();
      ok(e.bookmarks.length === 1 && e.bookmarks[0].time > 0, JSON.stringify(e.bookmarks));
      await E(`document.querySelector('#canvas-slide-host [data-media-el="${videoId}"]').pause(); 1`);
      noErrors();
    });

    await test('captions', 'captions (WebVTT) become a track in the editor and the show; poster from the current frame', async () => {
      await E(`(async () => { const v = 'WEBVTT\\n\\n00:00:00.000 --> 00:00:05.000\\nHello captions\\n'; const id = __msm.store.addMedia(new TextEncoder().encode(v), 'text/vtt', 'c.vtt'); const m = await import('/js/media/mediaOps.js'); m.changeEl(${JSON.stringify(videoId)}, 'cap', (x) => { x.captions = id; }); await m.posterFromFrame(${JSON.stringify(videoId)}, 0.6); return 1; })()`);
      await sleep(300);
      ok(await E(`!!document.querySelector('#canvas-slide-host [data-media-el="${videoId}"] track[kind=captions]')`), 'track');
      ok((await el()).posterAuto === false, 'poster from frame');
      noErrors();
    });

    await test('context', 'the object context menu has the media commands', async () => {
      const r = await E(`__md.hit(__md.node(${JSON.stringify(videoId)}))`);
      ok(r?.hit, `video under the pointer: ${r?.under}`);
      await mouse('mouseMoved', r.cx, r.cy);
      await mouse('mousePressed', r.cx, r.cy, 2, { button: 'right' });
      await mouse('mouseReleased', r.cx, r.cy, 0, { button: 'right' });
      await sleep(300);
      const txt = await E('document.getElementById("context-menu")?.textContent || ""');
      ok(/Trim Media/.test(txt) && /Add Bookmark/.test(txt), txt.slice(0, 200));
      await E('window.ContextMenu?.hide(); 1');
      noErrors();
    });

    await test('record', 'Record Audio: fake microphone, level meter, record / stop, insert an audio element', async () => {
      await E('__msm.run("recordAudio"), 1');
      await p.waitFor('!!document.querySelector("#record-audio-overlay .md-btns")', 5000);
      await sleep(800);
      await clickR(await E('__md.btn("Record", "#record-audio-overlay")'), 'record');
      // the meter follows the fake microphone once the audio graph runs (slower while the machine is busy)
      await p.waitFor('parseFloat(document.querySelector("#record-audio-overlay .md-meter i").style.width) > 0', 8000).catch(() => {});
      ok(await E('parseFloat(document.querySelector("#record-audio-overlay .md-meter i").style.width) > 0'), 'level meter moves');
      await sleep(800);
      await clickR(await E('__md.btn("Stop", "#record-audio-overlay")'), 'stop');
      await p.waitFor('document.querySelector("#record-audio-overlay audio")?.style.display === ""', 5000);
      await clickR(await E('__md.rect("#record-audio-overlay .dialog-footer button.primary")'), 'insert');
      await p.waitFor('__md.el()?.kind === "audio"', 5000);
      const e = await el();
      ok(await E(`__msm.store.media.get(${JSON.stringify(e.media)}).data.length > 1000`), 'recorded bytes');
      // Play in Background preset
      await E('__msm.ui.showInspector("format")'); await sleep(200);
      await clickR(await E('__md.btn("Play in Background")'), 'background');
      const a = await el();
      ok(a.startMode === 'auto' && a.acrossSlides && a.loop && a.hideIcon, 'background preset');
      noErrors();
    });

    await test('camera', 'Live Video: the source picker shows the fake camera; the element shows the live feed', async () => {
      await E('__msm.run("cameraInsert"), 1');
      await p.waitFor('document.querySelectorAll("#camera-pick-overlay .md-cam").length >= 1', 8000);
      await clickR(await E('__md.rect("#camera-pick-overlay .dialog-footer button.primary")'), 'ok');
      await p.waitFor('__md.el()?.type === "camera"', 4000);
      const id = (await el()).id;
      await p.waitFor(`(() => { const v = __md.node(${JSON.stringify(id)})?.querySelector('video.el-camera'); return v && v.videoWidth > 0; })()`, 8000);
      // thumbnails and export use the placeholder (no live video there)
      ok(await E(`!document.querySelector('#slides-list .el[data-id="${id}"] video')`), 'thumbnail without live feed');
      noErrors();
    });

    let modelId = null;
    await test('model3d', '3D model: STL inserted, WebGL view drawn, poster snapshot', async () => {
      modelId = await E(`(async () => { const m = await import('/js/media/mediaOps.js'); const e = await m.insertModelBytes(__md.stl(), 'cube.stl'); return e && e.id; })()`);
      ok(modelId, 'inserted');
      const e = await el();
      ok(e.type === 'model3d' && e.format === 'stl' && typeof e.rot === 'number' && e.orbit, 'model fields');
      ok(e.poster, 'poster');
      await p.waitFor(`(() => { const c = __md.node(${JSON.stringify(modelId)})?.querySelector('canvas.m3d-canvas'); return c && c.width > 10 && __md.painted(c) > 20; })()`, 10000);
      noErrors();
    });

    await test('model3d', 'drag the 3D rotate handle with the mouse; Pan & Zoom handles; views gallery', async () => {
      await E('__msm.canvas.drawOverlay(); 1');
      await sleep(150);
      const before = (await el()).orbit;
      const h = await E('__md.hit(".m3d-rot-handle")');
      ok(h?.hit, `3D rotate handle under the pointer: ${h?.under}`);
      await drag({ x: h.cx, y: h.cy }, { x: h.cx + 80, y: h.cy + 30 });
      const after = (await el()).orbit;
      ok(after.y !== before.y && after.x !== before.x, `${JSON.stringify(before)} → ${JSON.stringify(after)}`);
      await E('__msm.ui.showInspector("format")'); await sleep(200);
      await clickR(await E('__md.btn("Pan & Zoom")'), 'pan & zoom');
      await sleep(200);
      const z = await E('__md.rect(".m3d-zoom-handle")');
      await drag({ x: z.cx, y: z.cy }, { x: z.cx, y: z.cy - 60 });
      ok((await el()).zoom > 1.1, 'zoomed');
      const cover = await E('__md.rect(".m3d-pan-cover")');
      await drag({ x: cover.x + cover.w * 0.2, y: cover.y + cover.h * 0.2 }, { x: cover.x + cover.w * 0.2 + 40, y: cover.y + cover.h * 0.2 });
      ok((await el()).pan.x > 0, 'panned');
      await clickR(await E('__md.btn("Top")'), 'Top view');
      const t = await el();
      ok(t.view === 'top' && t.orbit.x === 90, 'view preset');
      noErrors();
    });

    await test('model3d', '3D animations exist and animate the model custom properties', async () => {
      const r = await E(`(async () => { const fx = await import('/js/show/effects.js'); const ok1 = ['arrive3d','turntable3d','swing3d','jumpTurn3d','leave3d'].every((x) => Object.values(fx.ANIM_EFFECTS).flat().includes(x)); const f = fx.animFrames({ kind: 'emphasis', effect: 'turntable3d', duration: 1 }, __md.el(), __msm.store.doc.size); const d = document.createElement('div'); document.body.appendChild(d); const a = d.animate(f.frames, f.options); a.pause(); a.currentTime = 500; const v = parseFloat(getComputedStyle(d).getPropertyValue('--m3d-yaw')); d.remove(); return { ok1, v }; })()`);
      ok(r.ok1, 'effects listed');
      ok(r.v > 100 && r.v < 260, `yaw half-way ${r.v}`);
      noErrors();
    });

    await test('recordShow', 'Record Slide Show: narration from the fake microphone, a pen stroke, next slide, save', async () => {
      await E('__msm.store.goto(__msm.store.doc.slides[0].id); __msm.run("recordFromCurrent"), 1');
      await p.waitFor('!!document.querySelector("#record-show-overlay .rs-stage .show-stage")', 8000);
      await sleep(1000);
      const rb = await E('__md.btn("Record", "#record-show-overlay")');
      window_log.push(await E(`(() => { const e = document.elementFromPoint(${rb.cx}, ${rb.cy}); return 'at record: ' + (e ? e.tagName + '.' + e.className + ' ' + (e.closest('button')?.textContent || '') : 'none'); })()`));
      await clickR(rb, 'record');
      await sleep(600);
      window_log.push(await E(`JSON.stringify({ afterRecord: window.__msmRecordShow?.state, seg: !!window.__msmRecordShow?.seg })`));
      await clickR(await E('__md.btn("Pen", "#record-show-overlay")'), 'pen');
      const ink = await E('__md.rect("#record-show-overlay .rs-ink")');
      await drag({ x: ink.x + ink.w * 0.3, y: ink.y + ink.h * 0.3 }, { x: ink.x + ink.w * 0.6, y: ink.y + ink.h * 0.5 });
      await sleep(600);
      // slide 1 has a click-sequence video: the first Next is a build click, the second moves on
      await clickR(await E('__md.btn("Next", "#record-show-overlay")'), 'next (build)');
      await sleep(500);
      await clickR(await E('__md.btn("Next", "#record-show-overlay")'), 'next (slide)');
      await sleep(900);
      window_log.push(await E(`JSON.stringify({ beforeStop: window.__msmRecordShow?.state, seg: window.__msmRecordShow?.seg?.slideId, res: [...window.__msmRecordShow.results.keys()] })`));
      await clickR(await E('__md.btn("Stop", "#record-show-overlay")'), 'stop');
      await sleep(400);
      await clickR(await E('__md.rect("#record-show-overlay .dialog-footer button.primary")'), 'save');
      try { await p.waitFor('!!__msm.store.doc.slides[0].recording', 8000); } catch {
        const st = await E(`JSON.stringify({ dlg: !!document.querySelector('#record-show-overlay'), state: window.__msmRecordShow?.state, results: [...(window.__msmRecordShow?.results?.keys() || [])], seg: !!window.__msmRecordShow?.seg, mic: !!window.__msmRecordShow?.mic })`);
        throw new Error(`no recording saved: ${st} | ${p.errors.join(' | ')} | ${window_log.join(' | ')}`);
      }
      const rec = await E('JSON.parse(JSON.stringify(__msm.store.doc.slides[0].recording))');
      ok(rec.duration > 1 && rec.media, `recording ${JSON.stringify({ d: rec.duration, m: rec.media })}`);
      ok(rec.ink.some((x) => x.kind === 'stroke' && x.pts.length > 3), 'ink recorded');
      ok(rec.steps.length === 1, `build click recorded ${JSON.stringify(rec.steps)}`);
      ok(await E('!!__msm.store.doc.slides[1].recording'), 'second slide recorded');
      noErrors();
    });

    await test('show', 'in the show: auto audio, soundtrack, narration, the click-sequence video and its bookmark event', async () => {
      await E(`(async () => { const m = await import('/js/media/mediaOps.js'); const id = __msm.store.doc.slides[0].elements.find((e) => e.kind === 'audio').media; m.soundtrackChange('st', (s) => { s.items = [id]; s.mode = 'loop'; }); return 1; })()`);
      await E('window.__bm = []; __msm.run("playStart"), 1');
      await p.waitFor('!!document.querySelector("#inline-show .show-stage")', 5000);
      await sleep(600);
      const st = await E(`(() => { const h = document.querySelector('#inline-show'); const aud = [...h.querySelectorAll('audio')]; return { audios: aud.length, playing: aud.filter((a) => !a.paused).length }; })()`);
      ok(st.audios >= 3 && st.playing >= 2, `show audio ${JSON.stringify(st)}`);
      // engine events: the next click plays the video (click sequence); its bookmark fires
      await E(`(async () => { const { ShowEngine } = await import('/js/show/engine.js'); return 1; })()`);
      await E(`(() => { const host = document.querySelector('#inline-show'); window.__vid = host.querySelector('video.el-video'); return !!window.__vid; })()`);
      await p.key('ArrowRight');
      await p.waitFor('window.__vid && !window.__vid.paused', 5000);
      await p.key('Escape');
      await sleep(500);
      ok(await E('!document.querySelector("#inline-show")'), 'show closed');
      noErrors();
    });

    await test('show', 'ShowMedia emits bookmark events while the clip plays', async () => {
      const r = await E(`(async () => {
        const { ShowEngine } = await import('/js/show/engine.js');
        const host = document.createElement('div'); host.style.cssText = 'position:fixed;left:0;top:0;width:640px;height:360px'; document.body.appendChild(host);
        const d = JSON.parse(JSON.stringify(__msm.store.doc)); d.soundtrack = { mode: 'off', items: [], volume: 1 }; d.settings.useRecordings = false;
        const v = d.slides[0].elements.find((e) => e.id === ${JSON.stringify(videoId)}); v.startMode = 'auto'; v.bookmarks = [{ id: 'bmA', time: v.start + 0.3, name: 'A' }];
        d.slides[0].animations = [];
        const eng = new ShowEngine(host, d, (id) => __msm.store.mediaUrl(id), { interactive: false });
        const got = [];
        eng.on('bookmark', (b) => got.push(b));
        for (let i = 0; i < 40 && !got.length; i++) await new Promise((r) => setTimeout(r, 100));
        eng.destroy(); host.remove();
        return got;
      })()`);
      ok(r.length && r[0].bookmark === 'bmA' && r[0].target === videoId, JSON.stringify(r));
      noErrors();
    });

    await test('export', 'Animated GIF export: frames, size and loop', async () => {
      const r = await E(`(async () => { const m = await import('/js/media/exportMedia.js'); const bytes = await m.renderGif(__msm.store.doc.slides, { width: 240, fps: 5, seconds: 1, anims: true }); const url = URL.createObjectURL(new Blob([bytes], { type: 'image/gif' })); const im = new Image(); await new Promise((r) => { im.onload = r; im.onerror = r; im.src = url; }); return { head: String.fromCharCode(...bytes.slice(0, 6)), w: im.naturalWidth, h: im.naturalHeight, n: bytes.length, loop: new TextDecoder().decode(bytes).includes('NETSCAPE2.0') }; })()`);
      ok(r.head === 'GIF89a' && r.w === 240 && r.h === 136 && r.loop && r.n > 400, JSON.stringify(r));
      noErrors();
    });

    await test('export', 'Images export: one picture per build stage', async () => {
      const r = await E(`(async () => {
        const m = await import('/js/media/exportMedia.js');
        __msm.store.goto(__msm.store.doc.slides[1].id);
        __msm.ops.insertShape('rect');
        const id = __msm.store.selected()[0].id;
        __msm.store.change('anim', () => { __msm.store.slide.animations.push({ id: 'ax', target: id, kind: 'entrance', effect: 'fade', start: 'click', duration: 0.5, delay: 0 }); });
        const files = await m.renderImageSequence([__msm.store.slide], { format: 'png', scale: 0.5, builds: true });
        return files.map((f) => f.name);
      })()`);
      ok(r.length === 2 && /\.002-01\.png$/.test(r[0]) && /\.002-02\.png$/.test(r[1]), JSON.stringify(r));
      noErrors();
    });

    await test('model3d', 'glTF keyframe animation plays (AnimationMixer) in the editor view', async () => {
      const r = await E(`(async () => {
        // one triangle on a node that turns 0 → 180° around Y in 1 s
        const pos = new Float32Array([-1,-1,0, 1,-1,0, 0,1,0]);
        const times = new Float32Array([0, 1]);
        const q = new Float32Array([0,0,0,1, 0,1,0,0]);
        const bin = new Uint8Array(pos.byteLength + times.byteLength + q.byteLength);
        bin.set(new Uint8Array(pos.buffer), 0); bin.set(new Uint8Array(times.buffer), 36); bin.set(new Uint8Array(q.buffer), 44);
        let b64 = ''; for (const x of bin) b64 += String.fromCharCode(x);
        const g = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
          buffers: [{ byteLength: bin.length, uri: 'data:application/octet-stream;base64,' + btoa(b64) }],
          bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 8 }, { buffer: 0, byteOffset: 44, byteLength: 32 }],
          accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-1,-1,0], max: [1,1,0] }, { bufferView: 1, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] }, { bufferView: 2, componentType: 5126, count: 2, type: 'VEC4' }],
          animations: [{ name: 'Turn', channels: [{ sampler: 0, target: { node: 0, path: 'rotation' } }], samplers: [{ input: 1, output: 2 }] }] };
        const m = await import('/js/media/mediaOps.js');
        const e = await m.insertModelBytes(new TextEncoder().encode(JSON.stringify(g)), 'turn.gltf');
        const t3 = await import('/js/media/three3d.js');
        const model = await t3.loadModelUrl(__msm.store.mediaUrl(e.media), 'gltf', { color: e.color });
        await new Promise((r) => setTimeout(r, 600));
        const c = __md.node(e.id).querySelector('canvas.m3d-canvas');
        // frames come when the machine has time: compare for up to 3 s
        const a = c.toDataURL();
        let changed = false;
        for (let i = 0; i < 10 && !changed; i++) { await new Promise((r) => setTimeout(r, 300)); changed = c.toDataURL() !== a; }
        return { clips: t3.clipNames(model), anim: e.animation, changed };
      })()`);
      ok(r.clips.length === 1 && r.clips[0] === 'Turn', JSON.stringify(r.clips));
      ok(r.anim && r.anim.play === true && r.anim.loop === true, JSON.stringify(r.anim));
      ok(r.changed, 'the view changes while the animation plays');
      noErrors();
    });

    await test('export', 'the movie / GIF run the real show: WebGL transition and a by-letter text build give many frames', async () => {
      const r = await E(`(async () => {
        __msm.ops.addSlide('blank');
        const s = __msm.store.slide;
        __msm.ops.insertText('Letters');
        const tid = __msm.store.selected()[0].id;
        __msm.store.change('fx', () => { s.transition = { ...s.transition, effect: 'vortex', duration: 1 }; s.animations.push({ id: 'aL', target: tid, kind: 'entrance', effect: 'fade', start: 'with', duration: 1, delay: 0, textBy: 'letter' }); });
        const prev = __msm.store.doc.slides[__msm.store.doc.slides.indexOf(s) - 1];
        const m = await import('/js/media/exportMedia.js');
        const bytes = await m.renderGif([prev, s], { width: 240, fps: 10, seconds: 0.5, anims: true });
        let frames = 0; for (let i = 0; i + 3 < bytes.length; i++) if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 4) frames++;
        return { head: String.fromCharCode(...bytes.slice(0, 6)), frames };
      })()`);
      ok(r.head === 'GIF89a' && r.frames >= 12, JSON.stringify(r));
      noErrors();
    });

    await test('export', 'Movie export: WebCodecs MP4 / WebM with video, sound (media, narration, soundtrack) at the chosen resolution', async () => {
      const r = await E(`(async () => {
        const m = await import('/js/media/exportMedia.js');
        const res = await m.renderMovie(__msm.store.doc.slides.slice(0, 2), { res: '480p', seconds: 1, fps: 24, audio: true, anims: true, useRec: true });
        const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = URL.createObjectURL(new Blob([res.bytes], { type: res.mime }));
        await new Promise((r) => { v.onloadedmetadata = r; v.onerror = r; setTimeout(r, 5000); });
        const txt = new TextDecoder('latin1').decode(res.bytes);
        let rms = 0;
        try { const ac = new OfflineAudioContext(1, 1, 48000); const buf = await ac.decodeAudioData(res.bytes.slice().buffer); const d = buf.getChannelData(0); let s = 0; for (let i = 0; i < d.length; i += 7) s += d[i] * d[i]; rms = Math.sqrt(s / (d.length / 7)); } catch (e) { rms = -1; }
        return { container: res.container, n: res.bytes.length, w: v.videoWidth, h: v.videoHeight, dur: v.duration, err: v.error && v.error.message, audio: /mp4a|A_OPUS/.test(txt), rms };
      })()`);
      ok(r.n > 5000 && r.h === 480 && r.w === 854, JSON.stringify(r));
      ok(r.dur > 2, `duration ${JSON.stringify(r)}`);
      ok(r.audio && r.rms > 0.001, `sound track ${JSON.stringify(r)}`);
      noErrors();
    });

    await test('file', 'save / load keeps captions, posters, recordings, soundtrack and 3D models', async () => {
      const r = await E(`(async () => {
        const io = await import('/js/io/document.js');
        const { doc, media } = io.bundleToDoc(io.docToBundle(__msm.store.doc, __msm.store.media));
        const v = doc.slides[0].elements.find((e) => e.type === 'media' && e.kind === 'video');
        const m3 = doc.slides[0].elements.find((e) => e.type === 'model3d');
        return { cap: media.has(v.captions), poster: media.has(v.poster), narr: media.has(doc.slides[0].recording.media), st: media.has(doc.soundtrack.items[0]), model: media.has(m3.media), bm: v.bookmarks.length };
      })()`);
      ok(Object.values(r).every(Boolean), JSON.stringify(r));
      noErrors();
    });
  } finally {
    try { p?.close(); } catch { /* */ }
    await b.close();
  }
}
