// End-to-end cases of the editor's later clip tools (features/clip-more.js) and the ready-made blocks.
// AI_MODELS=1 also runs the ones that download a model (picture enhancement, backgrounds).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sleep } from './cdp.mjs';
import { root } from './harness.mjs';
import { colourAt, fixture, follow, place, until } from './tools.suite.mjs';
import { fresh, noError, W } from './web.suite.mjs';

const ALIGN = fs.readFileSync(path.join(root, 'test', 'align.mjs'), 'utf8').replace('export function', 'function');
const MOVE = fixture('move.mp4', 'video/mp4');
/** Runs a command, answering its form with `answer` laid over the fields' own values. */
const answered = (app, command, answer = {}) => W(app, `
  const open = w.popups.open;
  w.popups.open = (k, x, o) => (k === 'form' ? Promise.resolve({ ...Object.fromEntries(x.fields.map((f) => [f.key, f.value ?? f.options?.[0]?.[0] ?? ''])), ...${JSON.stringify(answer)} }) : k === 'confirm' && x?.buttons?.some((b) => b.id === 'download') ? Promise.resolve({ choice: 'download' }) : open(k, x, o));
  try { await api.run('${command}'); } finally { w.popups.open = open; }
  return api.project().clips.length;`);
/** A sound made here: a WAV whose value at t is the body `fn` of (t). */
const sound = (name, seconds, fn) => `await (async () => { const { encodeWav } = await import('/src/export/wav.js'); const f = (t) => { ${fn} }; return new File([encodeWav([Float32Array.from({ length: 48000 * ${seconds} }, (x, i) => f(i / 48000))], 48000)], '${name}', { type: 'audio/wav' }); })()`;
const picture = (name, body, w = 640, h = 360) => `await (async () => { const c = new OffscreenCanvas(${w}, ${h}); const g = c.getContext('2d'); ${body}; return new File([await c.convertToBlob()], '${name}', { type: 'image/png' }); })()`;
const loudness = (app, index) => W(app, `
  const p = api.project(); const m = p.media.find((x) => x.id === p.clips[${index}].mediaId);
  const b = await api.library.decode(m); const d = b.getChannelData(0); const rms = (from, to) => { let s = 0; const [i, j] = [Math.floor(from * b.sampleRate), Math.floor(to * b.sampleRate)]; for (let k = i; k < j; k += 1) s += d[k] ** 2; return Math.sqrt(s / (j - i)); };
  return { first: rms(0.5, 1.5), second: rms(2.5, 3.5), seconds: b.duration };`);

export const cases = [
  {
    group: 'clips', name: 'the questions of the clip tools line up in both languages', webOnly: true,
    run: async (app) => {
      const bad = [];
      for (const language of ['ko', 'en']) {
        await fresh(app, language);
        await place(app, MOVE);
        await place(app, picture('a.png', `g.fillStyle = '#c33'; g.fillRect(0, 0, 640, 360)`), 8);
        for (const [command, select] of [['repeatClip', 'all'], ['splitScreen', 'all'], ['changeBackground', 'all'], ['aiEnhance', 'video'], ['levelSounds', 'audio'], ['aiNoise', 'audio'], ['duckMusic', 'audio'], ['removeSilence', 'audio']]) {
          if (select === 'audio' && !(await W(app, `return api.project().clips.some((c) => c.type === 'audio');`))) {
            await place(app, sound('music.wav', 4, 'return 0.2 * Math.sin(t * 2000)'));
            await place(app, sound('speech.wav', 4, 'return t % 2 < 1 ? 0.4 * Math.sin(t * 900) : 0'));
          }
          await W(app, `api.select(api.project().clips.filter((c) => '${select}' === 'all' ? c.type !== 'audio' : c.type === '${select}').map((c) => c.id)); if (!w.menus.enabled('${command}')) throw new Error('${command} is off'); window.__run = api.run('${command}').catch(() => {}); return 1;`);
          await app.waitFrame('form', 'document.querySelector(".form-view")', 30000);
          await sleep(350);
          const found = await app.main.eval(`document.querySelector('.web-popup-form iframe').contentWindow.eval(${JSON.stringify(`(() => { ${ALIGN}; const cut = [...document.querySelectorAll('button, .row-label')].filter((b) => b.offsetParent && b.scrollWidth > b.clientWidth + 1).map((b) => 'cut off: ' + b.textContent.trim()); const v = document.querySelector('.popup-body, .editor'); const missing = [...document.querySelectorAll('[data-missing]')].map((x) => 'no icon ' + x.dataset.missing); const raw = document.body.innerText.match(/\\b(more|op|blocks)\\.[a-zA-Z.]+/g) ?? []; return [...alignmentProblems('body'), ...cut, ...missing, ...raw, ...(v.scrollHeight > v.clientHeight + 2 ? ['body scrolls ' + v.scrollHeight + '>' + v.clientHeight] : [])]; })()`)})`);
          for (const f of found) bad.push(`${language} ${command}: ${f}`);
          if (process.env.FORM_SHOTS) fs.writeFileSync(path.join(process.env.FORM_SHOTS, `${command}-${language}.png`), Buffer.from((await app.main.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));
          await W(app, 'await w.popups.closeAll(); await window.__run; return 1;');
        }
      }
      assert.deepEqual(bad, [], bad.slice(0, 20).join('\n'));
    },
  },
  {
    group: 'clips', name: 'there and back, three times, and two clips on one screen',
    run: async (app) => {
      await fresh(app);
      await place(app, MOVE);
      await W(app, `await api.run('boomerang'); return 1;`);
      let clips = await W(app, `return api.project().clips.map((c) => [c.start, c.duration, c.reverse]);`);
      assert.equal(clips.length, 2);
      assert.ok(Math.abs(clips[1][0] - clips[0][1]) < 1e-6 && clips[1][2]);
      // The first picture of the copy is the last of the clip.
      const d = clips[0][1];
      const [end, turned] = [await colourAt(app, d - 0.04, [0.5, 0.2, 0.4, 0.6]), await colourAt(app, d + 0.04, [0.5, 0.2, 0.4, 0.6])];
      assert.ok(end.every((v, i) => Math.abs(v - turned[i]) < 12), `${end} ${turned}`);
      assert.equal(await answered(app, 'repeatClip', { times: 3 }), 4);

      await fresh(app);
      await place(app, picture('red.png', `g.fillStyle = '#d02020'; g.fillRect(0, 0, 640, 360)`));
      await place(app, picture('blue.png', `g.fillStyle = '#2030d0'; g.fillRect(0, 0, 640, 360)`), 6);
      await W(app, `api.select(api.project().clips.map((c) => c.id)); return 1;`);
      await answered(app, 'splitScreen', { layout: 0, gap: 0 });
      const [l, r] = [await colourAt(app, 1, [0.05, 0.1, 0.4, 0.8]), await colourAt(app, 1, [0.55, 0.1, 0.4, 0.8])];
      assert.ok(l[0] > 180 && l[2] < 80 && r[2] > 180 && r[0] < 80, `${l} | ${r}`);
      clips = await W(app, `return new Set(api.project().clips.map((c) => c.start)).size;`);
      assert.equal(clips, 1);
      await noError(app, 'split screen');
    },
  },
  {
    group: 'clips', name: 'black bars are cut off and colours put right',
    run: async (app) => {
      await fresh(app);
      await place(app, picture('bars.png', `g.fillStyle = '#000'; g.fillRect(0, 0, 640, 360); const s = g.createLinearGradient(0, 0, 640, 0); s.addColorStop(0, '#20243a'); s.addColorStop(1, '#505a80'); g.fillStyle = s; g.fillRect(0, 50, 640, 260)`));
      await W(app, `await api.run('cutBars'); return 1;`);
      const crop = await W(app, `return api.project().clips[0].transform.crop;`);
      assert.ok(Math.abs(crop.t - 50 / 360) < 0.02 && Math.abs(crop.b - 50 / 360) < 0.02 && crop.l === 0, JSON.stringify(crop));
      const before = await colourAt(app, 1, [0.1, 0.02, 0.8, 0.1]);
      assert.ok(before[2] > 60, `no bar at the top: ${before}`);
      await W(app, `await api.run('autoColour'); return 1;`);
      const after = await colourAt(app, 1, [0.1, 0.1, 0.8, 0.8]);
      assert.ok(after[0] > before[0] + 15, `brighter: ${before} ${after}`);
    },
  },
  {
    group: 'clips', name: 'a logo is painted over from what is round it',
    run: async (app) => {
      await fresh(app);
      await place(app, MOVE);
      const before = await colourAt(app, 0.04, [80 / 640, 170 / 360, 28 / 640, 28 / 360]);
      await follow(app, 'removeLogo', [52, 140, 136, 226]);
      const after = await colourAt(app, 0.04, [80 / 640, 170 / 360, 28 / 640, 28 / 360]);
      assert.ok(before.some((v, i) => Math.abs(v - after[i]) > 25), `${before} → ${after}`);
      await noError(app, 'logo');
    },
  },
  {
    group: 'clips', name: 'noise goes by the model; volumes meet; music steps back; silence goes',
    run: async (app) => {
      await fresh(app);
      await place(app, sound('noise.wav', 4, 'let v = 0; f.v = v = 0.97 * (f.v ?? 0) + 0.03 * (Math.random() * 2 - 1); return v * 1.2'));
      const before = await loudness(app, 0);
      await answered(app, 'aiNoise');
      const after = await loudness(app, 0);
      assert.ok(after.second < before.second * 0.4, `${JSON.stringify(before)} → ${JSON.stringify(after)}`);
      assert.ok(Math.abs(after.seconds - before.seconds) < 0.1);

      await fresh(app);
      await place(app, sound('music.wav', 8, 'return 0.5 * Math.sin(t * 2000)'));
      await place(app, sound('speech.wav', 4, 'return t < 2 ? 0.1 * Math.sin(t * 900) : 0'), 2);
      await W(app, `api.select(api.project().clips.map((c) => c.id)); return 1;`);
      await answered(app, 'levelSounds', { target: -18 });
      const volumes = await W(app, `return api.project().clips.map((c) => c.volume);`);
      assert.ok(volumes[0] < 0.5 && volumes[1] > 1.5, `${volumes}`);
      await W(app, `api.select([api.project().clips[0].id]); return 1;`);
      await answered(app, 'duckMusic', { low: 25 });
      const keys = await W(app, `return api.project().clips[0].keyframes.volume;`);
      assert.ok(keys.length >= 4 && keys.some((k) => k.v < volumes[0] * 0.3) && Math.abs(keys.at(-1).v - volumes[0]) < 0.01, JSON.stringify(keys));
      await W(app, `api.select([api.project().clips[1].id]); return 1;`);
      await answered(app, 'removeSilence', { threshold: -40, min: 0.5, padding: 0 });
      const left = await W(app, `const id = api.project().media.find((m) => m.name === 'speech.wav').id; return api.project().clips.filter((c) => c.mediaId === id).reduce((s, c) => s + c.duration, 0);`);
      assert.ok(Math.abs(left - 2) < 0.25, `${left} s left`);
      assert.equal(await W(app, 'return api.settings().silenceMin;'), 0.5);
      await noError(app, 'sound');
    },
  },
  {
    group: 'clips', name: 'every ready-made block goes in from the library and draws',
    run: async (app) => {
      await fresh(app);
      await W(app, `api.newProject({ silent: true }); document.querySelector('[data-rail="templates"]').click(); return 1;`);
      await until(app, `Boolean(document.querySelector('[data-ready-block]'))`);
      const all = await W(app, `return (await import('/src/domain/blocks.js')).READY_BLOCKS.map((b) => [b.id, b.group]);`);
      const bad = [];
      for (const [id, group] of all) {
        await app.main.eval(`(() => { const s = document.querySelector('[data-preset-category="block"]'); s.value = '${group}'; s.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
        await app.main.eval(`(document.querySelector('[data-ready-block="${id}"]').click(), 1)`);
        const r = await W(app, `const { snapshot } = await import('/src/export/exporter.js'); const p = api.project(); const n = p.clips.length; const d = Math.max(...p.clips.map((c) => c.start + c.duration));
          let best = 0; for (const t of [0.3, 0.55, 0.8]) { const c = await createImageBitmap(new Blob([await snapshot(p, api.library, d * t, 180)], { type: 'image/png' })); const o = new OffscreenCanvas(c.width, c.height); const g = o.getContext('2d'); g.drawImage(c, 0, 0); const px = g.getImageData(0, 0, c.width, c.height).data; let [lo, hi] = [255, 0]; for (let i = 0; i < px.length; i += 4) { const v = (px[i] + px[i + 1] + px[i + 2]) / 3; lo = Math.min(lo, v); hi = Math.max(hi, v); } best = Math.max(best, hi - lo); }
          return { n, best };`);
        if (!r.n || r.best < 40) bad.push(`${id}: ${JSON.stringify(r)}`);
        await W(app, `while (w.menus.enabled('undo')) await api.run('undo'); return 1;`);
      }
      assert.deepEqual(bad, []);
      await noError(app, 'blocks');
    },
  },
  {
    group: 'clips', name: 'speech can be in any of 99 languages', webOnly: true,
    run: async (app) => {
      await fresh(app, 'en');
      await place(app, sound('speech.wav', 2, 'return 0.3 * Math.sin(t * 900)'));
      await W(app, `window.__run = api.run('aiCaptions').catch(() => {}); return 1;`);
      await app.waitFrame('ai', 'document.querySelector(\'[data-video-field="language"]\')', 15000);
      assert.equal(await app.frame('ai', `document.querySelector('[data-video-field="language"]').options.length`), 100);
      await W(app, 'await w.popups.closeAll(); return 1;');
    },
  },
  ...(process.env.AI_MODELS ? [{
    group: 'ai', name: 'AI: enhancement enlarges a clip; another background goes behind a person',
    run: async (app) => {
      await fresh(app);
      await place(app, MOVE);
      await W(app, `const c = api.project().clips[0]; api.apply('op.trim', () => { c.out = c.in + 0.15; c.duration = 0.15; }); return 1;`);
      await answered(app, 'aiEnhance', { scale: 2 });
      const media = await W(app, `const p = api.project(); const m = p.media.find((x) => x.id === p.clips[0].mediaId); return [m.width, m.height, m.duration];`);
      assert.deepEqual(media.slice(0, 2), [1280, 720], `${media}`);
      await noError(app, 'enhance');
      await fresh(app);
      await place(app, picture('someone.png', `g.fillStyle = '#7aa'; g.fillRect(0, 0, 640, 360); g.fillStyle = '#a65'; g.beginPath(); g.arc(320, 130, 60, 0, 7); g.fill(); g.fillRect(230, 190, 180, 170)`));
      await answered(app, 'changeBackground', { kind: 'color', color: '#00ff00' });
      const clips = await W(app, `return api.project().clips.map((c) => [c.type, c.removeBg]);`);
      assert.equal(clips.length, 2);
      await noError(app, 'background');
    },
  }] : []),
];
