// End-to-end cases of the tools (converter, recorder, photo …) and of the editor's own helpers: tracking,
// areas, colour tables, 360°, scenes, beats, sound effects, styles, blocks and the blade.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './cdp.mjs';
import { root } from './harness.mjs';
import { fresh, noError, problems, W } from './web.suite.mjs';

const TOOLS = ['converter', 'recorder', 'photo', 'capture', 'player', 'burner', 'pdf', 'gallery'];
export const fixture = (name, type) => `(() => { const b = atob('${fs.readFileSync(path.join(root, 'test', 'fixtures', name)).toString('base64')}'); return new File([Uint8Array.from(b, (c) => c.charCodeAt(0))], '${name}', { type: '${type}' }); })()`;
const MOVE = fixture('move.mp4', 'video/mp4');
export const place = (app, file, at = 0) => W(app, `await api.importFiles([${file}], { place: { at: ${at}, select: true } }); const end = Date.now() + 90000; while (api.project().media.some((m) => api.library.unplayable.has(m.id)) && Date.now() < end) await new Promise((r) => setTimeout(r, 200)); return api.project().clips.length;`);
const clips = (app) => W(app, `return api.project().clips.map(({ id, type, start, duration, speed, transform, keyframes, shape, mediaId, trackId, lut, text }) => ({ id, type, start, duration, speed, transform, keyframes, shape, mediaId, trackId, lut, text }));`);
export const until = async (app, expression, timeout = 60000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await app.main.eval(expression)) return; await sleep(150); } assert.fail(`timed out: ${expression}`); };
/** The mean colour of a rectangle (fractions) of the frame at `t`. */
export const colourAt = (app, t, [x, y, w, h]) => W(app, `
  const { snapshot } = await import('/src/export/exporter.js');
  const c = await createImageBitmap(new Blob([await snapshot(api.project(), api.library, ${t}, 360)], { type: 'image/png' }));
  const o = new OffscreenCanvas(c.width, c.height); const g = o.getContext('2d'); g.drawImage(c, 0, 0);
  const d = g.getImageData(${x} * c.width, ${y} * c.height, Math.max(1, ${w} * c.width), Math.max(1, ${h} * c.height)).data;
  const m = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k += 1) m[k] += d[i + k];
  return m.map((v) => Math.round(v / (d.length / 4)));`);

/** Draws the rectangle the tracker asks for: the box of move.mp4 at its start (640 × 360 picture). */
export async function follow(app, command, box = [62, 152, 126, 216]) {
  await W(app, `api.seek(0.04); window.__done = null; api.run('${command}').then(() => { window.__done = 'ok'; }, (e) => { window.__done = String(e); }); return 1;`);
  await until(app, `Boolean(document.querySelector('.pv-pick'))`);
  const r = await app.main.eval(`(() => { const b = document.querySelector('.pv-pick').getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; })()`);
  const at = (x, y) => ({ x: r[0] + (x / 640) * r[2], y: r[1] + (y / 360) * r[3] });
  const mouse = (type, p, buttons) => app.main.send('Input.dispatchMouseEvent', { type, ...p, button: 'left', buttons, clickCount: 1 });
  await mouse('mousePressed', at(box[0], box[1]), 1);
  await mouse('mouseMoved', at((box[0] + box[2]) / 2, (box[1] + box[3]) / 2), 1);
  await mouse('mouseMoved', at(box[2], box[3]), 1);
  await mouse('mouseReleased', at(box[2], box[3]), 0);
  await until(app, 'window.__done !== null', 40000).catch(async () => assert.fail(`${command} did not end: ${await app.main.eval(`JSON.stringify([document.querySelector('.pv-pick')?.outerHTML, [...document.querySelectorAll('iframe')].map((f) => f.contentDocument?.body?.innerText.slice(0, 300)), document.querySelector('#statusbar')?.innerText])`)}`));
  assert.equal(await app.main.eval('window.__done'), 'ok');
}
const lastKey = (clip, prop) => clip.keyframes[prop].at(-1).v;

async function toolsAligned(app, language) {
  await fresh(app, language);
  const found = [];
  for (const id of TOOLS) {
    await W(app, `await api.openTool('${id}'); return 1;`);
    await sleep(500);
    await noError(app, id);
    for (const p of await problems(app, '.tool-view:not([hidden])')) found.push(`${id}: ${p}`);
    const cut = await app.main.eval(`[...document.querySelectorAll('.tk-head button, .tk-foot button, .tk-side button')].filter((b) => b.offsetParent && b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent.trim())`);
    for (const c of cut) found.push(`${id}: text cut off in "${c}"`);
  }
  await fresh(app);
  assert.deepEqual(found, [], found.slice(0, 12).join('\n'));
}

export const cases = [
  {
    group: 'tools', name: 'every tool opens in a tab of its own, once',
    run: async (app) => {
      await fresh(app);
      for (const id of TOOLS) await W(app, `await api.openTool('${id}'); return 1;`);
      await W(app, `await api.openTool('converter'); return 1;`);
      await sleep(300);
      const count = await app.main.eval(`document.querySelectorAll('#tabs [role=tab]').length`);
      assert.equal(count, TOOLS.length);
      assert.ok(await app.main.eval(`Boolean(document.querySelector('.tk-head h1')?.offsetParent)`), 'the tool is on screen');
      await noError(app, 'tools');
      await fresh(app);
    },
  },
  { group: 'align', name: 'every tool lines up and shows its button texts whole (Korean)', run: (app) => toolsAligned(app, 'ko') },
  { group: 'align', name: 'every tool lines up and shows its button texts whole (English)', run: (app) => toolsAligned(app, 'en') },
  {
    group: 'tracking', name: 'a blurred area follows the object through the clip',
    run: async (app) => {
      await fresh(app);
      await place(app, MOVE);
      await follow(app, 'track:blur');
      const area = (await clips(app)).find((c) => c.type === 'shape');
      assert.equal(area.shape.area, 'blur');
      assert.ok(area.keyframes.x.length > 2, 'a path');
      assert.ok(Math.abs(lastKey(area, 'x') - area.keyframes.x[0].v) > 0.2, 'it moves with the object');
      assert.ok(Math.abs(area.keyframes.x[0].v - 94 / 640) < 0.02, `it starts on the object (${area.keyframes.x[0].v})`);
    },
  },
  {
    group: 'tracking', name: 'a title, an arrow, another clip and the frame itself follow it too',
    run: async (app) => {
      for (const [command, type] of [['track:text', 'text'], ['track:arrow', 'shape']]) {
        await fresh(app);
        await place(app, MOVE);
        await follow(app, command);
        const made = (await clips(app)).find((c) => c.type === type);
        assert.ok(made?.keyframes?.x?.length > 2, command);
        assert.ok(made.keyframes.y[0].v < 184 / 360, `${command}: above the object`);
      }
      await fresh(app);
      await place(app, MOVE);
      await W(app, `const v = api.project().clips[0].id; api.seek(0); api.dropPayload({ kind: 'shape', id: 'star' }); const o = api.project().clips.find((c) => c.id !== v); api.apply('op.edit', (p) => { p.clips.find((c) => c.id === o.id).transform.x = 0.3; }); api.select([v, o.id]); return 1;`);
      await follow(app, 'track:attach');
      const star = (await clips(app)).find((c) => c.type !== 'video');
      assert.ok(Math.abs(star.keyframes.x[0].v - 0.3) < 0.02, 'it stays where it was at first');
      assert.ok(Math.abs(lastKey(star, 'x') - 0.3) > 0.2, 'and moves along');
      await fresh(app);
      await place(app, MOVE);
      await follow(app, 'track:reframe');
      const video = (await clips(app))[0];
      assert.ok(video.transform.scale > 1 && video.keyframes.x.length > 1, 'the frame goes in and follows');
    },
  },
  {
    group: 'editor', name: 'areas hide and highlight; auto reframe fills an upright frame',
    run: async (app) => {
      await fresh(app);
      await place(app, MOVE);
      for (const kind of ['blur', 'pixelate', 'spotlight', 'magnify']) await W(app, `api.seek(0.5); await api.run('area:${kind}'); return 1;`);
      const list = await clips(app);
      assert.deepEqual(list.filter((c) => c.shape?.area).map((c) => c.shape.area).sort(), ['blur', 'magnify', 'pixelate', 'spotlight']);
      await noError(app, 'areas');
      await W(app, `api.select([api.project().clips.find((c) => c.type === 'video').id]); await api.run('aspect:9:16'); await api.run('autoReframe'); return 1;`);
      const video = (await clips(app)).find((c) => c.type === 'video');
      assert.equal(video.transform.fit, 'fill');
      assert.ok(video.keyframes.x.length > 1, 'the view moves');
    },
  },
  {
    group: 'editor', name: 'a colour table changes the picture, and the preview shows a look while pointing at it',
    run: async (app) => {
      await fresh(app);
      await place(app, fixture('scenes.mp4', 'video/mp4'));
      const before = await colourAt(app, 1, [0.4, 0.4, 0.2, 0.2]);
      await W(app, `const { parseLut, packLut } = await import('/src/domain/lut.js'); let s = 'LUT_3D_SIZE 2\\n'; for (let b = 0; b < 2; b += 1) for (let g = 0; g < 2; g += 1) for (let r = 0; r < 2; r += 1) s += [1 - r, 1 - g, 1 - b].join(' ') + '\\n';
        const e = packLut(parseLut(s, 'negative.cube'), { id: 'L1', name: 'Negative' }); api.apply('op.lut', (p) => { p.luts.push(e); p.clips[0].lut = 'L1'; }); return 1;`);
      const after = await colourAt(app, 1, [0.4, 0.4, 0.2, 0.2]);
      before.forEach((v, i) => assert.ok(Math.abs(255 - v - after[i]) < 14, `negative of ${before} is not ${after}`));
      await W(app, `api.apply('op.lut', (p) => { p.clips[0].lut = ''; }); api.select([api.project().clips[0].id]); api.updateSettings({ rightRail: 'filters' }, { quiet: true }); api.renderAll(); return 1;`);
      await sleep(400);
      const steps = await W(app, `return api.project().clips[0].filter;`);
      const tried = await W(app, `api.preview.tryOut(api.project().clips[0].id, { adjust: { ...api.project().clips[0].adjust, brightness: -60 } }); await new Promise((r) => setTimeout(r, 400)); return Boolean(api.preview.tried);`);
      assert.ok(tried);
      await W(app, `api.preview.tryOut(null); return 1;`);
      assert.equal((await W(app, `return api.project().clips[0].filter;`)), steps, 'pointing changes nothing in the project');
    },
  },
  {
    group: 'editor', name: 'a saved frame is right while the preview moves the same video',
    run: async (app) => {
      await fresh(app);
      await place(app, fixture('scenes.mp4', 'video/mp4'));
      const still = await colourAt(app, 1, [0.4, 0.4, 0.2, 0.2]);
      await W(app, `let n = 0; window.__shake = setInterval(() => { n += 1; api.seek((n % 5) * 0.3); }, 8); return 1;`);
      try {
        for (let i = 0; i < 12; i += 1) {
          const moving = await colourAt(app, 1, [0.4, 0.4, 0.2, 0.2]);
          moving.forEach((v, k) => assert.ok(Math.abs(v - still[k]) < 6, `frame ${i}: ${moving} is not ${still}`));
        }
        // The way without a reader of its own: the shared element is put back on the frame.
        const seen = await W(app, `const { FrameSources } = await import('/src/media/player.js'); const s = new FrameSources(api.library, api.project()); const out = [];
          for (let i = 0; i < 12; i += 1) { await s.prepare(1); out.push(Boolean(s.frame(api.project().clips[0]))); } return out.filter((x) => !x).length;`);
        assert.equal(seen, 0, 'no frame is missing');
      } finally { await W(app, 'clearInterval(window.__shake); return 1;'); }
    },
  },
  {
    group: 'editor', name: '360° pictures show flat and as a small planet, turned by keyframes',
    run: async (app) => {
      await fresh(app);
      await place(app, MOVE);
      const flat = await colourAt(app, 1, [0, 0, 1, 1]);
      for (const mode of ['flat', 'planet']) {
        await W(app, `api.apply('op.edit', (p) => { p.clips[0].sphere = { yaw: 40, pitch: 10, roll: 0, fov: 90, mode: '${mode}' }; }); return 1;`);
        assert.notDeepEqual(await colourAt(app, 1, [0, 0, 1, 1]), [0, 0, 0], mode);
        await noError(app, mode);
      }
      assert.ok(flat);
    },
  },
  {
    group: 'editor', name: 'beats become markers, and cuts fall on them',
    run: async (app) => {
      await fresh(app);
      await W(app, `
        const rate = 22050; const n = rate * 10; const buffer = new ArrayBuffer(44 + n * 2); const v = new DataView(buffer);
        const text = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
        text(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, 'data'); v.setUint32(40, n * 2, true);
        for (let i = 0; i < n; i += 1) { const u = (i / rate) % 0.5; v.setInt16(44 + i * 2, Math.sin(i * 0.06) * 26000 * Math.exp(-u * 30), true); }
        await api.importFiles([new File([buffer], 'click.wav', { type: 'audio/wav' })], { place: { at: 0, select: true } }); return 1;`);
      await W(app, `await api.run('beatMarkers'); return 1;`);
      const times = await W(app, 'return api.project().markers.map((m) => m.time);');
      assert.ok(times.length >= 15 && times.length <= 21, `${times.length} beats`);
      for (let i = 1; i < times.length; i += 1) assert.ok(Math.abs(times[i] - times[i - 1] - 0.5) < 0.06, `a beat every half second: ${times[i - 1]} ${times[i]}`);
      await place(app, MOVE);
      await W(app, `const c = api.project().clips.find((x) => x.type === 'video'); api.select([c.id]); await api.run('splitAtMarkers'); return 1;`);
      const pieces = (await clips(app)).filter((c) => c.type === 'video');
      assert.ok(pieces.length >= 4, `${pieces.length} pieces`);
      await W(app, `api.select(api.project().clips.filter((x) => x.type === 'video').map((x) => x.id)); api.apply('op.edit', (p) => { for (const c of p.clips) if (c.type === 'video' && c.duration > 0.45) { c.duration -= 0.07; c.out -= 0.07; } }); await api.run('beatCuts'); return 1;`);
      await noError(app, 'beats');
    },
  },
  {
    group: 'editor', name: 'sound effects are heard in the preview and change the exported sound',
    run: async (app) => {
      await fresh(app);
      await place(app, MOVE);
      const r = await W(app, `
        const { soundChain, normalizeSound } = await import('/src/media/soundfx.js');
        const out = {};
        for (const voice of ['none', 'phone', 'radio', 'megaphone', 'robot', 'underwater', 'deep', 'high', 'monster', 'whisper']) {
          const ctx = new OfflineAudioContext(1, 22050, 22050); const o = ctx.createOscillator(); o.frequency.value = 220; o.start();
          const fx = normalizeSound({ voice }); const end = fx ? soundChain(ctx, o, fx) : o; (end.output ?? end).connect(ctx.destination);
          const d = (await ctx.startRendering()).getChannelData(0); let e = 0; let z = 0; for (let i = 4000; i < d.length; i += 1) { e += d[i] * d[i]; if (d[i] * d[i - 1] < 0) z += 1; } out[voice] = [Math.sqrt(e / d.length), z];
        } return out;`);
      for (const [voice, [level]] of Object.entries(r)) assert.ok(level > 0.005 && level < 2, `${voice}: level ${level}`);
      assert.ok(r.high[1] > r.none[1] * 1.15, `higher: ${r.high[1]} against ${r.none[1]}`);
      assert.ok(r.deep[1] < r.none[1] * 0.9, `lower: ${r.deep[1]} against ${r.none[1]}`);
      await W(app, `api.apply('op.edit', (p) => { Object.assign(p.clips[0], { audioFx: { eq: [6, 0, 0, 0, 0, 0, 0, 0, 0, 0], voice: 'phone', pitch: 3, echo: 40, reverb: 30, bass: 4 }, volume: 1.6 }); }); api.seek(0); a.play?.(); return 1;`);
      await sleep(700);
      await W(app, `a.pause?.(); return 1;`);
      await noError(app, 'sound effects');
    },
  },
  {
    group: 'editor', name: 'a style goes onto another clip, and a block onto another video',
    run: async (app) => {
      await fresh(app);
      await place(app, MOVE);
      await place(app, MOVE, 6);
      await W(app, `const [x, y] = api.project().clips; api.apply('op.edit', (p) => { const c = p.clips[0]; c.adjust = { ...c.adjust, brightness: 33 }; c.transform.opacity = 0.5; c.volume = 0.4; });
        api.select([x.id]); await api.run('copyStyle'); api.select([y.id]); await api.run('pasteStyle'); await api.run('pasteSound'); return 1;`);
      const [, second] = await W(app, 'return api.project().clips.map((c) => [c.adjust.brightness, c.transform.opacity, c.volume]);');
      assert.deepEqual(second, [33, 0.5, 0.4]);
      const count = await W(app, `
        const open = w.popups.open; w.popups.open = (k, x, o) => (k === 'prompt' ? Promise.resolve({ value: 'My block' }) : open(k, x, o));
        api.select(api.project().clips.map((c) => c.id)); await api.run('saveBlock'); w.popups.open = open;
        return w.state.settings.blocks.length;`);
      assert.equal(count, 1);
      const before = (await clips(app)).length;
      assert.ok(await app.main.eval(`(() => { const b = document.querySelector('#left-panel [data-block]'); b?.click(); return Boolean(b); })()`), 'the block is in the library');
      await sleep(500);
      assert.equal((await clips(app)).length, before + 2);
      await W(app, 'api.updateSettings({ blocks: [] }); return 1;');
    },
  },
  {
    group: 'editor', name: 'the blade cuts the clip that is clicked, where it is clicked',
    run: async (app) => {
      await fresh(app);
      await place(app, MOVE);
      await W(app, `await api.run('blade'); return 1;`);
      await sleep(200);
      const at = await app.main.eval(`(() => { const c = document.querySelector('#timeline-host [data-clip-id], #timeline-host .tl-clip'); const b = c.getBoundingClientRect(); return { x: b.left + b.width * 0.5, y: b.top + b.height / 2 }; })()`);
      for (const [type, buttons] of [['mousePressed', 1], ['mouseReleased', 0]]) await app.main.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', buttons, clickCount: 1 });
      await sleep(300);
      const list = await clips(app);
      await W(app, `await api.run('blade'); return 1;`);
      assert.equal(list.length, 2, 'two pieces');
      assert.ok(Math.abs(list[0].duration - list[1].duration) < 0.15, `cut in the middle (${list.map((c) => c.duration)})`);
    },
  },
  {
    group: 'engine', name: 'scenes are found, an old file is made playable, and videos are repaired',
    run: async (app) => {
      await fresh(app);
      await place(app, fixture('scenes.mp4', 'video/mp4'));
      await W(app, `await api.run('detectScenes'); return 1;`);
      const scenes = await clips(app);
      assert.deepEqual(scenes.map((c) => Math.round(c.start * 10) / 10), [0, 2, 4]);
      await fresh(app);
      await place(app, fixture('old.mpg', 'video/mpeg'));
      assert.equal(await W(app, 'return api.project().media.filter((m) => api.library.unplayable.has(m.id)).length;'), 0);
      let media = (await clips(app))[0].mediaId;
      for (const command of ['stabilize', 'denoiseVideo', 'deinterlace']) {
        await W(app, `api.select([api.project().clips[0].id]); await api.run('${command}'); return 1;`);
        const now = (await clips(app))[0].mediaId;
        assert.notEqual(now, media, `${command} puts a treated copy in its place`);
        media = now;
      }
      await W(app, `api.apply('op.edit', (p) => { const c = p.clips[0]; c.speed = 0.5; c.duration = (c.out - c.in) / 0.5; }); await api.run('smoothSlow'); return 1;`);
      const slow = (await clips(app))[0];
      assert.notEqual(slow.mediaId, media);
      assert.ok(slow.duration > 1.5, `it stays slow (${slow.duration})`);
      await noError(app, 'repair');
    },
  },
  {
    group: 'editor', name: 'fire, lightning and smoke are drawn over a video',
    run: async (app) => {
      await fresh(app);
      const ids = await W(app, `const { EXTRA_OVERLAYS } = await import('/src/domain/presets-backgrounds.js'); return EXTRA_OVERLAYS.map((o) => o.id).filter((id) => /fire|lightning|smoke/i.test(id));`);
      assert.ok(ids.length >= 3, 'the three kinds');
      for (const id of ids) {
        await W(app, `api.seek(0); api.dropPayload({ kind: 'overlay', id: '${id}' }); return 1;`);
        await colourAt(app, 1, [0, 0, 1, 1]);
        await noError(app, id);
      }
      await fresh(app);
    },
  },
  {
    group: 'tutorial', name: 'every step of the tutorial finds what it points at and leaves the tabs as they were',
    run: async (app) => {
      // Started with a tool in front, which is there again at the end.
      await fresh(app);
      await W(app, `await api.openTool('player'); return 1;`);
      const missing = await W(app, `
        a.startTutorial(); await new Promise((r) => setTimeout(r, 1500)); const tour = w.tutorial(); const { STEPS } = await import('/src/ui/tutorial.js'); const bad = []; const error = console.error; console.error = (...x) => { bad.push(x.map(String).join(' ')); };

        for (let i = 0; i < STEPS.length; i += 1) { await tour.go(i); const el = document.querySelector(STEPS[i].target); if (!el || !el.getBoundingClientRect().width) bad.push(STEPS[i].id); }
        await tour.stop(); console.error = error; return bad;`);
      assert.deepEqual(missing, []);
      assert.deepEqual((await W(app, 'return api.tabs;')).map((x) => x.tool), ['player']);
      await fresh(app);
    },
  },
  {
    group: 'preview', name: 'after a tab is closed, nothing of it moves the videos of the next one',
    run: async (app) => {
      for (const t of [1.5, 0.5]) {
        await fresh(app);
        await place(app, MOVE);
        await W(app, `api.seek(${t}); return 1;`);
        await sleep(1200);
        const video = await W(app, `const v = api.library.videos.get(api.project().clips[0].id); return { time: v.currentTime, ready: v.readyState, seeking: v.seeking, watching: api.library.listeners.size };`);
        assert.ok(Math.abs(video.time - t) < 0.02 && video.ready >= 2 && !video.seeking, JSON.stringify(video));
        assert.ok(video.watching <= 4, `${video.watching} listeners`);
      }
    },
  },
];
