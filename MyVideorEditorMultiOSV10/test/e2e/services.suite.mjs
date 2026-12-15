// End-to-end cases of the converter's later features and of everything that speaks to the web: files
// from an address, subtitles found online, uploads. The services are stand-ins (mock-services.mjs).
// AI_MODELS=1 also runs the ones that download a model.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { root } from './harness.mjs';
import { mockServices } from './mock-services.mjs';
import { fixture } from './tools.suite.mjs';
import { fresh, noError, W } from './web.suite.mjs';

const MOVE = fixture('move.mp4', 'video/mp4');
const SRT = '1\n00:00:00,200 --> 00:00:01,500\n안녕하세요\n\n2\n00:00:02,000 --> 00:00:03,000\n두 번째\n';
const CLIP = fs.readFileSync(path.join(root, 'test', 'fixtures', 'move.mp4'));
/** The questions of a command are answered in order: `answers` are laid over the fields' own values. */
export const answering = (answers, body) => `
  const open = w.popups.open; const answers = ${JSON.stringify(answers)}; const asked = [];
  w.popups.open = (k, x, o) => {
    if (k === 'confirm') return Promise.resolve({ choice: ['get', 'download', 'discard'].find((id) => x?.buttons?.some((b) => b.id === id)) });
    if (k !== 'form') return open(k, x, o);
    asked.push(x); const a = answers.shift();
    return Promise.resolve(a && { ...Object.fromEntries(x.fields.map((f) => [f.key, f.value ?? f.options?.[0]?.[0] ?? ''])), ...a });
  };
  window.__myvideoeditorNoDownloads = true;
  const { engine } = await import('/src/convert/engine.js');
  try { ${body} } finally { w.popups.open = open; }`;
const CONVERT = `const convert = async (view) => { await view.on_start(); const item = view.items[0]; if (!item.result) throw new Error(item.error || 'nothing was written'); return { item, name: item.result.name, facts: await engine.probe({ name: item.result.name, ...(item.result.path ? { path: item.result.path } : { file: item.result.file }) }), file: item.result }; };`;
const srtFile = (name, text = SRT) => `{ name: '${name}', file: new File([${JSON.stringify(text)}], '${name}', { type: 'text/plain' }) }`;

export const cases = [
  {
    group: 'converter', name: 'subtitle files become tracks with a language, in MP4, MKV and WebM, and stay when converted again',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([], `${CONVERT}
        const view = await api.openTool('converter'); await view.add([{ name: 'move.mp4', file: ${MOVE} }]);
        view.tab = 'edit'; view.addTracks([${srtFile('move.ko.srt')}, ${srtFile('move.eng.srt')}]);
        const languages = [...view.host.querySelectorAll('[data-opt^="track."]')].map((s) => s.value);
        const out = {}; let mkv;
        for (const [id, options] of [['mp4', { height: 180 }], ['mkv', { height: 180 }], ['webm', { height: 120, quality: 20 }]]) { view.format = id; view.options = options; const c = await convert(view); out[id] = c.facts.subtitleTracks; if (id === 'mkv') mkv = c.file; }
        view.on_clear(); await view.add([mkv]); view.format = 'mp4'; view.options = { copy: true }; out.again = (await convert(view)).facts.subtitleTracks;
        view.option('edit.keepSubtitles', false); out.none = (await convert(view)).facts.subtitleTracks;
        return { languages, out };`));
      assert.deepEqual(r.languages, ['ko', 'en']);
      for (const id of ['mp4', 'mkv', 'webm', 'again']) assert.deepEqual(r.out[id].map((s) => s.language), ['kor', 'eng'], `${id}: ${JSON.stringify(r.out[id])}`);
      assert.deepEqual(r.out.none, []);
      await noError(app, 'tracks');
    },
  },
  {
    group: 'engine', name: 'every video and sound format is written in the browser too, with the codec it starts with', webOnly: true,
    run: async (app) => {
      await fresh(app);
      const bad = await W(app, answering([], `
        const { AUDIO_FORMATS, VIDEO_FORMATS } = await import('/src/convert/formats.js'); const { convertSteps } = await import('/src/convert/args.js');
        const info = await engine.ensure(); const source = { name: 'move.mp4', file: ${MOVE} }; const facts = await engine.probe(source); const bad = [];
        const tone = new File([(await import('/src/export/wav.js')).encodeWav([Float32Array.from({ length: 48000 }, (x, i) => Math.sin(i / 20) * 0.3)], 48000)], 't.wav');
        const both = await engine.run({ inputs: [source, { name: 't.wav', file: tone }], target: { ext: 'mp4' }, build: ({ inputs, output }) => [['-i', inputs[0], '-i', inputs[1], '-t', '0.6', '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-c:a', 'aac', output]] });
        const clip = { name: 'clip.mp4', file: both.blob }; const about = await engine.probe(clip);
        for (const f of [...VIDEO_FORMATS, ...AUDIO_FORMATS]) {
          if (['amr', 'spx'].includes(f.id)) continue; // no encoder in this build: the list leaves them out
          const job = engine.run({ inputs: [clip], target: { ext: f.ext }, build: ({ inputs, output }) => convertSteps({ input: inputs[0], output, format: f.id, source: about, options: { height: 90, quality: 20 }, encoders: info.encoders }).map((s) => s.args) });
          const r = await Promise.race([job.then((x) => (x.blob.size > 300 ? '' : 'tiny ' + x.blob.size), (e) => e.message.replace(/\\s+/g, ' ').slice(-160)), new Promise((ok) => setTimeout(() => ok('no end'), 30000))]);
          if (r) bad.push(f.id + ': ' + r); if (r === 'no end') break;
        }
        return bad;`));
      assert.equal(bad.join('\n'), '');
    },
  },
  {
    group: 'services', name: 'a file from an address goes into the converter and the media library; a web page is refused',
    run: async (app) => {
      await fresh(app);
      const mock = await mockServices({ '/get': { type: 'video/mp4', body: CLIP, headers: { 'Content-Disposition': 'attachment; filename="from far.mp4"' } }, '/page': { type: 'text/html', body: '<html>' } });
      try {
        const r = await W(app, answering([{ url: `${mock.url}/get` }, { url: `${mock.url}/get` }, { url: 'nonsense' }], `
          const view = await api.openTool('converter'); await view.on_addLink();
          const first = view.items[0];
          await api.run('importLink'); await api.run('importLink');
          const { fetchFromAddress } = await import('/src/features/from-web.js');
          const page = await fetchFromAddress(api, '${mock.url}/page').then(() => 'taken', (e) => e.message);
          return { name: first.source.name, width: first.facts.width, media: api.project().media.map((m) => [m.name, m.width]), page };`));
        assert.deepEqual([r.name, r.width], ['from far.mp4', 640]);
        assert.equal(r.media.length, 1);
        // The desktop app keeps the file fetched before: the second one gets a number.
        assert.match(r.media[0][0], /^from far( \(\d+\))?\.mp4$/); assert.equal(r.media[0][1], 640);
        assert.match(r.page, /웹 페이지/);
      } finally { await mock.close(); }
    },
  },
  {
    group: 'services', name: 'subtitles are looked up with the key, the title and the mark of the file, chosen and used',
    run: async (app) => {
      await fresh(app);
      const item = (id, release, exact, count) => ({ attributes: { language: 'ko', release, download_count: count, moviehash_match: exact, feature_details: { title: 'Move', year: 2020 }, files: [{ file_id: id, file_name: `${release}.srt` }] } });
      const mock = await mockServices({ '/file.srt': { type: 'text/plain', body: SRT } }, {
        'GET /api/subtitles': ({ headers }) => (headers['api-key'] === 'good' ? { body: { data: [item(1, 'Popular', false, 900), item(2, 'Exact', true, 3)] } } : { status: 403, body: { message: 'no' } }),
        'POST /api/download': () => ({ body: { link: `${mock.url}/file.srt`, file_name: 'Exact.srt', remaining: 4 } }),
      });
      try {
        const r = await W(app, answering([{ key: 'bad' }, { query: 'Move' }, { key: 'good' }, {}, {}, {}, {}], `
          api.updateSettings({ services: { ...api.settings().services, subtitleKey: '', subtitleServer: '${mock.url}/api' } }, { quiet: true });
          const { findSubtitles } = await import('/src/features/from-web.js');
          const refused = await findSubtitles(api, null).then(() => '', (e) => e.message);
          const view = await api.openTool('converter'); const big = new File([${MOVE}, new Uint8Array(200000)], 'My.Move.2020.1080p.mp4');
          await view.add([{ name: big.name, file: big }]); await view.on_findTrack();
          const tracks = view.items[0].tracks.map((x) => [x.source.name, x.language]);
          const list = asked.at(-1).fields[0].options.map((o) => o[1]);
          await api.run('searchSubtitles');
          const cues = api.project().clips.filter((c) => c.type === 'caption').map((c) => c.text.content);
          api.updateSettings({ services: { ...api.settings().services, subtitleKey: '', subtitleServer: '' } }, { quiet: true });
          return { refused, tracks, list, cues };`));
        assert.match(r.refused, /API 키/);
        assert.deepEqual(r.tracks, [['Exact.srt', 'ko']]);
        assert.deepEqual(r.list, ['Exact', 'Popular']);
        assert.deepEqual(r.cues, ['안녕하세요', '두 번째']);
        const asked = mock.calls.find((c) => c.path === '/api/subtitles' && c.query.moviehash);
        assert.equal(asked.query.query, 'my move 2020');
        assert.match(asked.query.moviehash, /^[0-9a-f]{16}$/);
        assert.equal(JSON.parse(mock.calls.find((c) => c.path === '/api/download').body).file_id, 2);
      } finally { await mock.close(); }
    },
  },
  {
    group: 'voice', name: 'a text becomes a spoken clip with an AI voice',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([{ text: '안녕하세요. 첫 영상입니다.', voice: 'ai:F2', rate: 0, language: '', fine: false }], `
        const pack = await import('/src/ai/pack.js'); const ensure = api.ai.ensurePack; const parts = []; api.ai.ensurePack = async (p) => { parts.push(p); return true; };
        const post = Worker.prototype.postMessage; let said = [];
        const { store } = await import('/src/ai/store.js'); const get = store.get; store.get = async (k) => (/voices\\/|transformers/.test(k) ? new Float32Array(256).buffer : get.call(store, k));
        Worker.prototype.postMessage = function (m, ...x) { if (m?.type === 'speak' || m?.type === 'init') { if (m.type === 'speak') said.push([m.text, m.style.length]); setTimeout(() => this.onmessage({ data: { id: m.id, type: 'result', data: { data: Float32Array.from({ length: 44100 }, (_, i) => Math.sin(i / 20) / 2), rate: 44100 } } }), 5); } else post.call(this, m, ...x); };
        const real = w.popups.open; w.popups.open = (k, x, o) => (k === 'tts' ? Promise.resolve(answers.shift()) : real(k, x, o));
        try { await w.run('textToSpeech'); for (let i = 0; i < 60 && !api.project()?.clips.length; i += 1) await new Promise((x) => setTimeout(x, 50)); } finally { Worker.prototype.postMessage = post; store.get = get; api.ai.ensurePack = ensure; pack.closeWorker(); }
        const [clip] = api.project().clips; const media = api.project().media[0]; return { parts, said, type: clip.type, duration: clip.duration, name: media.name };`));
      assert.deepEqual(r.parts, [{ voice: true }]);
      assert.deepEqual(r.said, [['<ko>안녕하세요. 첫 영상입니다.</ko>', 256]]);
      assert.equal(r.type, 'audio');
      assert.ok(Math.abs(r.duration - 1) < 0.05, `${r.duration} s`);
      assert.match(r.name, /안녕하세요/);
      await noError(app, 'speaking');
    },
  },
  ...(process.env.AI_MODELS ? [{
    group: 'ai', name: 'AI: what a voice says is understood by the speech recognition',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([], `
        const pack = await import('/src/ai/pack.js'); const { speakText } = await import('/src/ai/voice.js'); const { store } = await import('/src/ai/store.js');
        await pack.installPack({ voice: true, speech: 'base' }); const status = await pack.packStatus(); const files = (await store.list()).map((e) => e.key).filter((k) => /tts/i.test(k)); const out = [];
        for (const [text, voice, language] of [['오늘은 날씨가 정말 좋습니다.', 'F1', 'ko'], ['The weather is very nice today.', 'M2', 'en']]) {
          const t0 = performance.now(); const said = await speakText(text, { voice }); const ms = Math.round(performance.now() - t0);
          const c = new OfflineAudioContext(1, Math.ceil(said.audio.length / said.rate * 16000), 16000); const b = c.createBuffer(1, said.audio.length, said.rate); b.copyToChannel(said.audio, 0); const s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start();
          const audio = (await c.startRendering()).getChannelData(0).slice(); const heard = await pack.runTask('transcribe', { audio, rate: 16000, language, model: pack.SPEECH_MODELS.base });
          out.push({ seconds: said.audio.length / said.rate, ms, language: said.language, heard: heard.chunks.map((x) => x.text).join(' ') }); }
        return { voice: status.voice, missing: pack.requiredFiles('voice').filter((k) => !files.includes(k)), extra: files.filter((k) => !pack.requiredFiles('voice').includes(k)), out };`));
      assert.equal(r.voice, true);
      assert.match(r.out[0].heard, /날씨/);
      assert.match(r.out[1].heard, /weather is very nice/i);
    },
  }, {
    group: 'ai', name: 'AI: the converter enlarges a picture and a short clip',
    run: async (app) => {
      await fresh(app);
      const r = await W(app, answering([], `${CONVERT}
        const c = new OffscreenCanvas(60, 40); const g = c.getContext('2d'); g.fillStyle = '#c84'; g.fillRect(0, 0, 60, 40); g.fillStyle = '#036'; g.fillRect(10, 10, 30, 20);
        const view = await api.openTool('converter'); await view.add([{ name: 'small.png', file: new File([await c.convertToBlob()], 'small.png', { type: 'image/png' }) }]);
        view.format = 'jpg'; view.options = { aiScale: 8, quality: 90 }; const a = await convert(view);
        view.on_clear(); await view.add([{ name: 'move.mp4', file: ${MOVE} }]); view.items[0].edit.to = 0.12; view.items[0].edit.crop = { x: 0, y: 0, w: 0.25, h: 0.25 };
        view.format = 'mp4'; view.options = { aiScale: 2 }; const b = await convert(view);
        return [[a.name, a.facts.width, a.facts.height], [b.name, b.facts.width, b.facts.height, b.facts.duration]];`));
      assert.deepEqual(r[0], ['small-8x.jpg', 480, 320]);
      assert.deepEqual(r[1].slice(0, 3), ['move-2x.mp4', 320, 180]);
      assert.ok(r[1][3] < 0.3, `${r[1][3]} s`);
      await noError(app, 'enlarging');
    },
  }] : []),
];
