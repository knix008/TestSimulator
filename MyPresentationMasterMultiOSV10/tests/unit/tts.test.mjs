// Package tts: what a slide says (notes / slide text → sentences, build steps, languages), the
// narration timing (= the slide time of recordings and movies), the model catalog, WAV helpers,
// the download manager against a fake HTTP server (progress, Range resume after a broken
// connection, cancel, checksum) and the neural voice model pipeline (text → ids, voice.bin, the four
// ONNX stages with a fake runtime). MSM_TTS_REAL=1 adds a real-model smoke test (downloads
// neural voice model 2 INT8 to a scratch folder and synthesizes a sentence with onnxruntime-web).
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { newDoc, normalizeDoc, makeSlide, makeElement, textBody, paragraph } from '../../src/js/core/model.js';
import { splitSentences, planSlide, narrationTiming, detectLang, speakable, notesParagraphs, slideTextParagraphs, clipKey } from '../../src/js/tts/text.js';
import { MODELS, DEFAULT_MODEL, SPEAKERS, fileUrl, modelForLang, modelBytes, speakerLabel, NEURAL_VOICE3_LANGS } from '../../src/js/tts/catalog.js';
import { encodeWav, decodeWav, resample, mixTimeline, normalize, tonePcm } from '../../src/js/tts/wav.js';
import { downloadModel, memoryStorage, sha256Hex, speedMeter } from '../../src/js/tts/download.js';
import { preprocessText, textToIds, parseVoiceBin, parseIndexer, chunkText, normalRng, NeuralVoiceModel } from '../../src/js/tts/neural.js';
import { STRINGS } from '../../src/js/core/strings.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function deckWith(notes, { builds = 0, title = 'Title', body = [] } = {}) {
  const d = normalizeDoc(newDoc({ title: 'T' }));
  const s = d.slides[0];
  const t = s.elements.find((e) => e.placeholder === 'title');
  if (t) t.text = textBody([paragraph(title)]);
  if (body.length) s.elements.push(makeElement('text', { x: 50, y: 200, w: 600, h: 200, text: textBody(body.map((b) => paragraph(b))) }));
  for (let i = 0; i < builds; i++) {
    const el = makeElement('shape', { x: 10 * i, y: 10, w: 50, h: 50 });
    s.elements.push(el);
    s.animations.push({ id: `a${i}`, target: el.id, kind: 'entrance', effect: 'appear', start: 'click', duration: 0.5, delay: 0 });
  }
  s.notes = notes;
  return { d, s };
}

/** A fake server: GET /<repo>/resolve/main/<file> with Range; `cutOnce` drops the first response after n bytes. */
function fakeServer(files, { cutOnce = 0, delayMs = 0 } = {}) {
  let cut = cutOnce;
  const log = [];
  const srv = http.createServer((req, res) => {
    const name = decodeURIComponent(req.url.split('/').pop());
    const body = files[name];
    log.push({ name, range: req.headers.range || '' });
    if (!body) { res.writeHead(404).end(); return; }
    const m = /bytes=(\d+)-/.exec(req.headers.range || '');
    const start = m ? Number(m[1]) : 0;
    const slice = body.subarray(start);
    res.writeHead(m ? 206 : 200, { 'content-length': slice.length, ...(m ? { 'content-range': `bytes ${start}-${body.length - 1}/${body.length}` } : {}) });
    if (cut > 0) { const n = cut; cut = 0; res.write(slice.subarray(0, n)); setTimeout(() => res.destroy(), 20); return; }
    if (delayMs) { let o = 0; const step = () => { if (o >= slice.length) { res.end(); return; } res.write(slice.subarray(o, o + 4096)); o += 4096; setTimeout(step, delayMs); }; step(); return; }
    res.end(slice);
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, base: `http://127.0.0.1:${srv.address().port}`, log, close: () => new Promise((r) => srv.close(r)) })));
}
async function tinyModel(sizes = [70000, 1500]) {
  const files = {}, specs = [];
  sizes.forEach((n, i) => { const name = `part${i}.bin`; const u8 = new Uint8Array(n).map((_, j) => (j * 7 + i) & 255); files[name] = u8; specs.push({ name, size: n }); });
  for (const sp of specs) sp.sha256 = await sha256Hex(files[sp.name]);
  return { files, model: { id: 'tiny', repo: 'test/tiny', revision: 'main', langs: ['en'], speakers: 1, files: specs } };
}

export const tests = [
  { name: '[F:TTS-001] sentences: split at . ! ? 。, abbreviations and decimals stay whole, offsets point into the paragraph', run() {
    const p = 'Hello there. Version 3.5 is out! See e.g. the docs? 좋습니다。 Last one';
    const ss = splitSentences(p);
    assert.deepEqual(ss.map((x) => x.text), ['Hello there.', 'Version 3.5 is out!', 'See e.g. the docs?', '좋습니다。', 'Last one']);
    for (const s of ss) assert.equal(p.slice(s.start, s.end), s.text);
    assert.deepEqual(splitSentences('   '), []);
    assert.deepEqual(splitSentences('...'), []);
  } },
  { name: 'languages: Hangul → ko, kana → ja, Cyrillic → ru, Latin → the fallback; URLs and bullets are not read', run() {
    assert.equal(detectLang('안녕하세요', 'en'), 'ko');
    assert.equal(detectLang('こんにちは', 'en'), 'ja');
    assert.equal(detectLang('Привет', 'en'), 'ru');
    assert.equal(detectLang('Hola', 'es'), 'es');
    assert.equal(speakable('See https://example.com/x now ✓'), 'See now');
  } },
  { name: '[F:TTS-011] plan: without builds everything is read at once; with builds notes paragraph i goes to click i (rest on the last)', run() {
    const { s } = deckWith('First para. Two.\n\nSecond para.\nThird para.\nFourth para.');
    const p1 = planSlide(s, { source: 'notes', steps: 1, fallbackLang: 'en' });
    assert.equal(p1.groups.length, 1);
    assert.deepEqual(p1.groups[0].items.map((x) => x.text), ['First para.', 'Two.', 'Second para.', 'Third para.', 'Fourth para.']);
    assert.deepEqual(p1.groups[0].items.map((x) => x.para), [0, 0, 2, 3, 4], 'paragraph indexes follow the notes lines (blank lines count)');
    const p3 = planSlide(s, { source: 'notes', steps: 3, fallbackLang: 'en' });
    assert.deepEqual(p3.groups.map((g) => g.items.map((x) => x.text)), [['First para.', 'Two.'], ['Second para.'], ['Third para.', 'Fourth para.']]);
    assert.equal(planSlide(deckWith('').s, { source: 'notes' }).empty, true);
    assert.deepEqual(notesParagraphs({ notes: '  ' }), []);
  } },
  { name: 'plan: slide text (titles / body in reading order) before the notes; slide text only', run() {
    const { s } = deckWith('Note here.', { title: 'Big Title', body: ['Point one', 'Point two'] });
    assert.deepEqual(slideTextParagraphs(s), ['Big Title', 'Point one', 'Point two']);
    const p = planSlide(s, { source: 'notesSlide', steps: 1, fallbackLang: 'en' });
    assert.deepEqual(p.groups[0].items.map((x) => `${x.kind}:${x.text}`), ['slide:Big Title', 'slide:Point one', 'slide:Point two', 'notes:Note here.']);
    assert.deepEqual(planSlide(s, { source: 'slide' }).groups[0].items.map((x) => x.kind), ['slide', 'slide', 'slide']);
    const ko = planSlide(deckWith('안녕하세요. Hello.').s, { lang: 'auto', fallbackLang: 'en' });
    assert.deepEqual(ko.groups[0].items.map((x) => x.lang), ['ko', 'en']);
  } },
  { name: '[F:TTS-005] timing: slide time = lead + clips + gaps + tail; build clicks at each group start', run() {
    const { s } = deckWith('A one. A two.\nB.\nC.');
    const plan = planSlide(s, { steps: 3, fallbackLang: 'en' });
    const tm = narrationTiming(plan, [[1, 2], [1.5], [0.5]], { gap: 0.5, sentenceGap: 0.15, lead: 0.3, tail: 0.6 });
    // group 0: 0.3 + 1 + 0.15 + 2 = 3.45, + gap 0.5 → group 1 at 3.95; + 1.5 + 0.5 → group 2 at 5.95; + 0.5 + tail 0.6
    assert.deepEqual(tm.groupStarts.map((x) => Math.round(x * 100) / 100), [0.3, 3.95, 5.95]);
    assert.deepEqual(tm.steps, [3.95, 5.95]);
    assert.equal(tm.duration, 7.05);
    assert.deepEqual(tm.itemStarts[0].map((x) => Math.round(x * 100) / 100), [0.3, 1.45]);
    assert.notEqual(clipKey('x', { lang: 'en', voice: 1, speed: 1 }), clipKey('x', { lang: 'en', voice: 2, speed: 1 }));
  } },
  { name: '[F:TTS-016] catalog: voice model 3 (31 languages) is the default, voice model 2 the small one; model download URLs; 10 speakers', run() {
    assert.equal(DEFAULT_MODEL, 'supertonic3-int8');
    const s3 = MODELS.find((m) => m.id === 'supertonic3-int8'), s2 = MODELS.find((m) => m.id === 'supertonic2-int8');
    assert.equal(s3.langs.length, 31);
    assert.ok(s3.langs.includes('ko') && s2.langs.includes('ko'));
    assert.ok(modelBytes(s3) > 140e6 && modelBytes(s3) < 150e6, `S3 ${modelBytes(s3)}`);
    assert.ok(modelBytes(s2) > 90e6 && modelBytes(s2) < 100e6, `S2 ${modelBytes(s2)}`);
    for (const m of MODELS) for (const f of m.files) assert.ok(f.size > 0 && (f.sha256 === null || /^[0-9a-f]{64}$/.test(f.sha256)), f.name);
    assert.equal(fileUrl(s2, s2.files[0]), 'https://huggingface.co/csukuangfj2/sherpa-onnx-supertonic-tts-int8-2026-03-06/resolve/main/duration_predictor.int8.onnx');
    assert.equal(fileUrl(s2, s2.files[0], 'http://127.0.0.1:9/'), 'http://127.0.0.1:9/csukuangfj2/sherpa-onnx-supertonic-tts-int8-2026-03-06/resolve/main/duration_predictor.int8.onnx');
    assert.equal(modelForLang('ja', 'supertonic2-int8').id, 'supertonic3-int8', 'Japanese needs voice model 3');
    assert.equal(modelForLang('ko', 'supertonic2-int8').id, 'supertonic2-int8');
    assert.equal(SPEAKERS.length, 10);
    assert.equal(speakerLabel(5, 'en'), 'Energetic male (M1)');
    assert.ok(NEURAL_VOICE3_LANGS.every((l) => /^[a-z]{2}$/.test(l)));
  } },
  { name: 'WAV: encode / decode round trip, resample, timeline mix, normalise, test tone', run() {
    const pcm = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const wav = encodeWav(pcm, 22050);
    assert.equal(wav.length, 44 + 10);
    const back = decodeWav(wav);
    assert.equal(back.sampleRate, 22050);
    back.pcm.forEach((v, i) => assert.ok(Math.abs(v - pcm[i]) < 1e-3));
    assert.equal(resample(new Float32Array(100), 22050, 44100).length, 200);
    const mix = mixTimeline([{ pcm: new Float32Array(10).fill(0.5), sampleRate: 10, at: 1 }], 3, 10);
    assert.equal(mix.length, 30);
    assert.equal(mix[9], 0); assert.equal(mix[10], 0.5); assert.equal(mix[19], 0.5); assert.equal(mix[20], 0);
    const n = normalize(new Float32Array([0.1, -0.2]));
    assert.ok(Math.abs(Math.max(...n.map(Math.abs)) - 0.8) < 1e-6, 'gain is capped at ×4');
    assert.equal(tonePcm(0.5, 1000).length, 500);
  } },
  { name: '[F:TTS-008] download: fake server, progress to 100 %, files verified by SHA-256, installed manifest', async run() {
    const { files, model } = await tinyModel();
    const fs0 = await fakeServer(files);
    try {
      const storage = memoryStorage();
      const seen = [];
      const man = await downloadModel(model, { storage, base: fs0.base, chunkBytes: 16384, onProgress: (e) => seen.push(e) });
      assert.equal(man.model, 'tiny');
      assert.ok(storage.installed.has('tiny'));
      assert.deepEqual(storage.files.get('tiny/part0.bin'), files['part0.bin']);
      const last = seen.at(-1);
      assert.equal(last.phase, 'done');
      assert.equal(last.received, last.total);
      assert.ok(seen.some((e) => e.phase === 'verify'));
      for (let i = 1; i < seen.length; i++) assert.ok(seen[i].received >= seen[i - 1].received || seen[i].phase !== seen[i - 1].phase, 'progress never goes back');
      // a second run finds everything installed and downloads nothing
      const n = fs0.log.length;
      await downloadModel(model, { storage, base: fs0.base });
      assert.equal(fs0.log.length, n);
    } finally { await fs0.close(); }
  } },
  { name: '[F:TTS-008] download: a broken connection resumes with Range from the stored parts', async run() {
    const { files, model } = await tinyModel([200000]);
    const fs0 = await fakeServer(files, { cutOnce: 60000 });
    try {
      const storage = memoryStorage();
      await assert.rejects(downloadModel(model, { storage, base: fs0.base, chunkBytes: 8192 }));
      const kept = await storage.partSize('tiny', 'part0.bin');
      assert.ok(kept >= 50000 && kept <= 60000, `kept ${kept}`);
      await downloadModel(model, { storage, base: fs0.base, chunkBytes: 8192 });
      assert.equal(fs0.log.at(-1).range, `bytes=${kept}-`, 'the second request asks for the rest only');
      assert.deepEqual(storage.files.get('tiny/part0.bin'), files['part0.bin']);
    } finally { await fs0.close(); }
  } },
  { name: '[F:TTS-008] download: cancel keeps what arrived (resumable); a wrong checksum is refused', async run() {
    const { files, model } = await tinyModel([400000]);
    const fs0 = await fakeServer(files, { delayMs: 2 });
    try {
      const storage = memoryStorage();
      const ctl = new AbortController();
      const p = downloadModel(model, { storage, base: fs0.base, signal: ctl.signal, chunkBytes: 8192, onProgress: (e) => { if (e.received > 60000) ctl.abort(); } });
      await assert.rejects(p, (e) => e.canceled === true);
      assert.ok(await storage.partSize('tiny', 'part0.bin') > 0, 'parts kept for resume');
      assert.ok(!storage.installed.has('tiny'));
      const bad = { ...model, id: 'bad', files: [{ ...model.files[0], sha256: '0'.repeat(64) }] };
      await assert.rejects(downloadModel(bad, { storage: memoryStorage(), base: fs0.base }), /checksum/);
    } finally { await fs0.close(); }
    const m = speedMeter(10000);
    m(0, 1000); assert.equal(m(1000, 2000), 1000);
  } },
  { name: '[F:TTS-016] neural voice text: NFKD Hangul jamo, punctuation fixes, language tags, ids through the indexer', run() {
    assert.equal(preprocessText('Hello — world', 'en'), '<en>Hello - world.</en>');
    assert.equal(preprocessText('“Quote” ,ok', 'en'), '<en>"Quote",ok.</en>');
    assert.equal(preprocessText('Hi 😀 there!', 'en'), '<en>Hi there!</en>');
    const ko = preprocessText('한', 'ko');
    assert.deepEqual([...ko.slice(4, 7)].map((c) => c.charCodeAt(0).toString(16)), ['1112', '1161', '11ab'], '한 → ᄒ ᅡ ᆫ');
    const idx = new Int32Array(65536).fill(-1);
    for (const ch of '<en>Hi.</') idx[ch.charCodeAt(0)] = ch.charCodeAt(0) % 50 + 1;
    const ids = textToIds('Hi', 'en', idx);
    assert.equal(ids.length, '<en>Hi.</en>'.length);
    assert.equal(typeof ids[0], 'bigint');
    const bin = new Uint8Array(new Int32Array([5, -1, 7]).buffer);
    assert.deepEqual([...parseIndexer(bin)], [5, -1, 7]);
    assert.deepEqual(chunkText('One. Two. Three.', 9), ['One. Two.', 'Three.']);
    assert.ok(chunkText('word '.repeat(100), 50).every((c) => c.length <= 50));
    const r1 = normalRng(3), r2 = normalRng(3);
    assert.equal(r1(), r2());
  } },
  { name: '[F:TTS-016] neural voice pipeline: voice.bin speakers, duration → latent length, N denoising steps, vocoder trimmed to the duration', async run() {
    // voice.bin: 2 speakers, ttl [2,2,3], dp [2,1,2]
    const dims = [2, 2, 3, 2, 1, 2];
    const ttl = Float32Array.from({ length: 12 }, (_, i) => i), dp = Float32Array.from({ length: 4 }, (_, i) => 100 + i);
    const vb = new Uint8Array(48 + 4 * 16);
    const dv = new DataView(vb.buffer);
    dims.forEach((d, i) => dv.setBigInt64(i * 8, BigInt(d), true));
    [...ttl, ...dp].forEach((v, i) => dv.setFloat32(48 + i * 4, v, true));
    const v = parseVoiceBin(vb);
    assert.equal(v.count, 2);
    assert.deepEqual([...v.dp], [100, 101, 102, 103]);
    // a fake onnxruntime: records the calls
    const calls = [];
    class Tensor { constructor(type, data, dims) { this.type = type; this.data = data; this.dims = dims; } }
    const sess = (name, inputNames, outputNames, fn) => ({ inputNames, outputNames, async run(feeds) { calls.push({ name, feeds }); return { [outputNames[0]]: fn(feeds) }; }, async release() {} });
    const ort = { Tensor, InferenceSession: { create: async (bytes) => {
      const which = bytes[0];
      if (which === 1) return sess('dp', ['text_ids', 'style_dp', 'text_mask'], ['duration'], () => new Tensor('float32', new Float32Array([2.0]), [1]));
      if (which === 2) return sess('te', ['text_ids', 'style_ttl', 'text_mask'], ['text_emb'], (f) => new Tensor('float32', new Float32Array(4 * f.text_ids.dims[1]), [1, 4, f.text_ids.dims[1]]));
      if (which === 3) return sess('ve', ['noisy_latent', 'text_emb', 'style_ttl', 'latent_mask', 'text_mask', 'current_step', 'total_step'], ['denoised_latent'], (f) => new Tensor('float32', f.noisy_latent.data.map((x) => x * 0.5), f.noisy_latent.dims));
      return sess('voc', ['latent'], ['wav_tts'], (f) => new Tensor('float32', new Float32Array(f.latent.dims[2] * 3072).fill(0.1), [1, f.latent.dims[2] * 3072]));
    } } };
    const idx = new Uint8Array(65536 * 4);
    const cfg = { ae: { sample_rate: 1000, base_chunk_size: 512 }, ttl: { chunk_compress_factor: 6, latent_dim: 24 } };
    const m = await NeuralVoiceModel.load(ort, { dp: new Uint8Array([1]), te: new Uint8Array([2]), ve: new Uint8Array([3]), voc: new Uint8Array([4]), ttsJson: JSON.stringify(cfg), indexer: idx, voices: vb });
    assert.equal(m.speakerCount, 2);
    const r = await m.synth('Hi', { lang: 'en', sid: 1, speed: 1, steps: 4 });
    // duration 2 s at 1000 Hz → 2000 samples (the vocoder gave ceil(2000/3072) * 3072)
    assert.equal(r.pcm.length, 2000);
    assert.equal(r.sampleRate, 1000);
    const ve = calls.filter((c) => c.name === 've');
    assert.equal(ve.length, 4, 'one vector-estimator run per denoising step');
    assert.deepEqual(ve.map((c) => c.feeds.current_step.data[0]), [0, 1, 2, 3]);
    assert.deepEqual(ve[0].feeds.noisy_latent.dims, [1, 144, 1], 'latent dim = 24 × 6, length = ceil(2000 / 3072)');
    const dpc = calls.find((c) => c.name === 'dp');
    assert.deepEqual([...dpc.feeds.style_dp.data], [102, 103], 'speaker 1 style');
    assert.equal(dpc.feeds.text_ids.type, 'int64');
  } },
  { name: 'strings: every tts key has Korean and English', run() {
    const keys = Object.keys(STRINGS).filter((k) => k.startsWith('tts.') || k.startsWith('cmd.tts'));
    assert.ok(keys.length > 60);
    for (const k of keys) assert.ok(STRINGS[k][0] && STRINGS[k][1], k);
  } },
  { name: '[F:TTS-016] real model (MSM_TTS_REAL=1): download voice model 2 INT8 to a scratch folder, synthesize Korean and English with onnxruntime-web', async run() {
    if (process.env.MSM_TTS_REAL !== '1') return 'skip';
    const model = MODELS.find((m) => m.id === 'supertonic2-int8');
    const dir = process.env.MSM_TTS_DIR || path.join(os.tmpdir(), 'msm-tts-real');
    fs.mkdirSync(dir, { recursive: true });
    // a file storage in the scratch folder (resumes between runs)
    const fp = (f) => path.join(dir, f);
    const storage = {
      async has(m, f) { return fs.existsSync(fp(f)); },
      async partSize(m, f) { return fs.existsSync(fp(`${f}.part`)) ? fs.statSync(fp(`${f}.part`)).size : 0; },
      async appendPart(m, f, u8) { fs.appendFileSync(fp(`${f}.part`), u8); },
      async resetParts(m, f) { fs.rmSync(fp(`${f}.part`), { force: true }); },
      async finish(m, f) { fs.renameSync(fp(`${f}.part`), fp(f)); return new Uint8Array(fs.readFileSync(fp(f))); },
      async drop(m, f) { fs.rmSync(fp(f), { force: true }); },
      async setInstalled() {},
    };
    await downloadModel(model, { storage });
    const ort = await import(pathToFileURL(path.join(root, 'src/vendor/onnxruntime-web/ort.wasm.min.mjs')).href);
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = pathToFileURL(path.join(root, 'src/vendor/onnxruntime-web/')).href;
    const rd = (f) => new Uint8Array(fs.readFileSync(fp(f)));
    const m = await NeuralVoiceModel.load(ort, { dp: rd('duration_predictor.int8.onnx'), te: rd('text_encoder.int8.onnx'), ve: rd('vector_estimator.int8.onnx'), voc: rd('vocoder.int8.onnx'), ttsJson: fs.readFileSync(fp('tts.json'), 'utf8'), indexer: rd('unicode_indexer.bin'), voices: rd('voice.bin') });
    for (const [text, lang] of [['안녕하세요. 발표를 시작하겠습니다.', 'ko'], ['Hello, welcome to the presentation.', 'en']]) {
      const r = await m.synth(text, { lang, sid: 5 });
      const sec = r.pcm.length / r.sampleRate;
      let pk = 0; for (const x of r.pcm) pk = Math.max(pk, Math.abs(x));
      assert.ok(sec > 1 && sec < 8, `${lang} ${sec}s`);
      assert.ok(pk > 0.05, `${lang} audible (${pk})`);
      fs.writeFileSync(path.join(dir, `sample-${lang}.wav`), encodeWav(r.pcm, r.sampleRate));
    }
    await m.release();
  } },
];
