// Neural voice model TTS inference (package tts) — a JavaScript port of the reference pipeline
// (the model author's MIT example code and sherpa-onnx's offline TTS implementation) for the
// sherpa-onnx INT8 model packages: duration_predictor / text_encoder / vector_estimator /
// vocoder (.int8.onnx), tts.json, unicode_indexer.bin (int32 per UTF-16 code unit) and
// voice.bin (6 × int64 dims header, then every speaker's style_ttl, then every style_dp).
//
// The ONNX runtime is injected (`ort`: onnxruntime-web in the page, the same package in Node
// tests), so this module has no DOM or file-system access of its own. DOM-free.

export const NEURAL_VOICE_LANGS = ['en', 'ko', 'ja', 'ar', 'bg', 'cs', 'da', 'de', 'el', 'es', 'et', 'fi', 'fr', 'hi', 'hr', 'hu', 'id', 'it',
  'lt', 'lv', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sv', 'tr', 'uk', 'vi', 'na'];

const MIN_DURATION = 0.1;      // s: no zero-length audio
const MAX_LATENT = 10000;      // frames: an OOM guard (as sherpa-onnx)

/** voice.bin → { count, ttlShape:[n,a,b], dpShape:[n,c,d], ttl: Float32Array, dp: Float32Array }. */
export function parseVoiceBin(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u8.byteLength < 48) throw new Error('voice.bin: too small');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const dims = [];
  for (let i = 0; i < 6; i++) dims.push(Number(dv.getBigInt64(i * 8, true)));
  if (dims.some((d) => !(d > 0))) throw new Error('voice.bin: bad dims');
  const ttlN = dims[0] * dims[1] * dims[2], dpN = dims[3] * dims[4] * dims[5];
  if (u8.byteLength !== 48 + 4 * (ttlN + dpN)) throw new Error('voice.bin: size mismatch');
  if (dims[0] !== dims[3]) throw new Error('voice.bin: speaker counts differ');
  const copy = (off, n) => { const out = new Float32Array(n); for (let i = 0; i < n; i++) out[i] = dv.getFloat32(off + i * 4, true); return out; };
  return { count: dims[0], ttlShape: dims.slice(0, 3), dpShape: dims.slice(3), ttl: copy(48, ttlN), dp: copy(48 + ttlN * 4, dpN) };
}

/** unicode_indexer.bin → Int32Array (index by UTF-16 code unit; -1/0 = unknown). */
export function parseIndexer(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (!u8.byteLength || u8.byteLength % 4) throw new Error('unicode_indexer.bin: bad size');
  const out = new Int32Array(u8.byteLength / 4);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  for (let i = 0; i < out.length; i++) out[i] = dv.getInt32(i * 4, true);
  return out;
}

const REPLACE = [['–', '-'], ['‑', '-'], ['—', '-'], ['_', ' '], ['“', '"'], ['”', '"'], ['‘', "'"], ['’', "'"], ['´', "'"], ['`', "'"],
  ['[', ' '], [']', ' '], ['|', ' '], ['/', ' '], ['#', ' '], ['→', ' '], ['←', ' '], ['♥', ''], ['☆', ''], ['♡', ''], ['©', ''], ['\\', ''], ['@', ' at '],
  ['e.g.,', 'for example, '], ['i.e.,', 'that is, ']];
const END_PUNCT = new Set(['.', '!', '?', ';', ':', ',', "'", '"', ')', ']', '}', '>', '…', '。', '」', '』', '】', '〉', '》', '›', '»', '“', '”', '‘', '’']);

/** The reference text normalisation, then the language tags: "<ko>…</ko>". */
export function preprocessText(text, lang = 'en') {
  let s = String(text ?? '').split('´').join("'").split('‑').join('-').normalize('NFKD');
  // drop emoji (astral plane and U+2600..U+27BF)
  s = Array.from(s).filter((ch) => { const c = ch.codePointAt(0); return c <= 0xffff && !(c >= 0x2600 && c <= 0x27bf); }).join('');
  for (const [a, b] of REPLACE) s = s.split(a).join(b);
  s = s.replace(/ ([,.!?;:'])/g, '$1');
  s = s.replace(/`/g, '').replace(/(["'])\1+/g, '$1');
  s = s.replace(/\s+/g, ' ').trim();
  if (s && !END_PUNCT.has(s[s.length - 1])) s += '.';
  return `<${lang}>${s}</${lang}>`;
}

/** Text → BigInt64Array of model token ids. */
export function textToIds(text, lang, indexer) {
  const p = preprocessText(text, lang);
  const ids = new BigInt64Array(p.length);
  for (let i = 0; i < p.length; i++) {
    const u = p.charCodeAt(i);
    const v = u < indexer.length ? indexer[u] : 0;
    ids[i] = BigInt(v < 0 ? 0 : v);
  }
  return ids;
}

/** A seeded normal(0,1) generator (mulberry32 + Box–Muller), so a seed reproduces the audio. */
export function normalRng(seed = 1) {
  let a = (seed >>> 0) || 0x9e3779b9;
  const u = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967297; };
  let spare = null;
  return () => {
    if (spare != null) { const v = spare; spare = null; return v; }
    const r = Math.sqrt(-2 * Math.log(u())), th = 2 * Math.PI * u();
    spare = r * Math.sin(th);
    return r * Math.cos(th);
  };
}

/**
 * A loaded neural voice model. `files`: { dp, te, ve, voc (model bytes), ttsJson (object or text),
 * indexer (bytes), voices (bytes) }. `ort`: the onnxruntime-web module.
 */
export class NeuralVoiceModel {
  static async load(ort, files, { onProgress } = {}) {
    const m = new NeuralVoiceModel();
    m.ort = ort;
    const cfg = typeof files.ttsJson === 'string' ? JSON.parse(files.ttsJson) : files.ttsJson instanceof Uint8Array || files.ttsJson instanceof ArrayBuffer ? JSON.parse(new TextDecoder().decode(files.ttsJson)) : files.ttsJson;
    m.sampleRate = cfg.ae.sample_rate;
    m.baseChunk = cfg.ae.base_chunk_size;
    m.compress = cfg.ttl.chunk_compress_factor;
    m.latentDim = cfg.ttl.latent_dim;
    m.indexer = parseIndexer(files.indexer);
    m.voices = parseVoiceBin(files.voices);
    const opts = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    const parts = [['dp', 'duration_predictor'], ['te', 'text_encoder'], ['ve', 'vector_estimator'], ['voc', 'vocoder']];
    m.sess = {};
    for (let i = 0; i < parts.length; i++) {
      const [k] = parts[i];
      const bytes = files[k] instanceof Uint8Array ? files[k] : new Uint8Array(files[k]);
      m.sess[k] = await ort.InferenceSession.create(bytes, opts);
      onProgress?.((i + 1) / parts.length);
    }
    return m;
  }

  get speakerCount() { return this.voices.count; }

  style(sid) {
    const v = this.voices;
    const s = Math.max(0, Math.min(v.count - 1, sid | 0));
    const ttlN = v.ttlShape[1] * v.ttlShape[2], dpN = v.dpShape[1] * v.dpShape[2];
    const T = this.ort.Tensor;
    return {
      ttl: new T('float32', v.ttl.slice(s * ttlN, (s + 1) * ttlN), [1, v.ttlShape[1], v.ttlShape[2]]),
      dp: new T('float32', v.dp.slice(s * dpN, (s + 1) * dpN), [1, v.dpShape[1], v.dpShape[2]]),
    };
  }

  /** One chunk of text → Float32Array PCM at this.sampleRate. */
  async synthChunk(text, { lang = 'en', sid = 0, speed = 1.05, steps = 5, rng = normalRng(1) } = {}) {
    const T = this.ort.Tensor;
    const ids = textToIds(text, lang, this.indexer);
    const n = ids.length;
    const idsT = new T('int64', ids, [1, n]);
    const mask = new T('float32', new Float32Array(n).fill(1), [1, 1, n]);
    const st = this.style(sid);
    const dpOut = await this.sess.dp.run({ [this.sess.dp.inputNames[0]]: idsT, [this.sess.dp.inputNames[1]]: st.dp, [this.sess.dp.inputNames[2]]: mask });
    let dur = Number(dpOut[this.sess.dp.outputNames[0]].data[0]);
    if (speed > 0 && speed !== 1) dur = Math.max(MIN_DURATION, dur / speed);
    const teOut = await this.sess.te.run({ [this.sess.te.inputNames[0]]: idsT, [this.sess.te.inputNames[1]]: st.ttl, [this.sess.te.inputNames[2]]: mask });
    const emb = teOut[this.sess.te.outputNames[0]];
    const wavLen = Math.max(1, Math.floor(dur * this.sampleRate));
    const chunk = this.baseChunk * this.compress;
    const latLen = Math.min(MAX_LATENT, Math.ceil(wavLen / chunk));
    const dim = this.latentDim * this.compress;
    let xt = new Float32Array(dim * latLen);
    for (let i = 0; i < xt.length; i++) xt[i] = rng();
    const latMask = new T('float32', new Float32Array(latLen).fill(1), [1, 1, latLen]);
    const total = new T('float32', new Float32Array([steps]), [1]);
    const ve = this.sess.ve;
    // the inputs by name (the sherpa packages keep the reference names)
    const nm = (want, i) => ve.inputNames.find((x) => x === want) || ve.inputNames[i];
    for (let step = 0; step < steps; step++) {
      const out = await ve.run({
        [nm('noisy_latent', 0)]: new T('float32', xt, [1, dim, latLen]),
        [nm('text_emb', 1)]: emb,
        [nm('style_ttl', 2)]: st.ttl,
        [nm('latent_mask', 3)]: latMask,
        [nm('text_mask', 4)]: mask,
        [nm('current_step', 5)]: new T('float32', new Float32Array([step]), [1]),
        [nm('total_step', 6)]: total,
      });
      xt = new Float32Array(out[ve.outputNames[0]].data);
    }
    const vo = await this.sess.voc.run({ [this.sess.voc.inputNames[0]]: new T('float32', xt, [1, dim, latLen]) });
    const wav = vo[this.sess.voc.outputNames[0]].data;
    return Float32Array.from(wav.subarray(0, Math.min(wav.length, wavLen)));
  }

  /** Text (already a sentence or a short paragraph) → { pcm, sampleRate }; long text is chunked. */
  async synth(text, { lang = 'en', sid = 0, speed = 1.05, steps = 5, seed = 1, silence = 0.3 } = {}) {
    const max = lang === 'ko' || lang === 'ja' ? 120 : 300;
    const chunks = chunkText(text, max);
    const rng = normalRng(seed);
    const parts = [];
    for (const c of chunks) parts.push(await this.synthChunk(c, { lang, sid, speed, steps, rng }));
    const gap = Math.round(silence * this.sampleRate);
    const len = parts.reduce((a, p) => a + p.length, 0) + Math.max(0, parts.length - 1) * gap;
    const pcm = new Float32Array(len);
    let o = 0;
    parts.forEach((p, i) => { if (i) o += gap; pcm.set(p, o); o += p.length; });
    return { pcm, sampleRate: this.sampleRate };
  }

  async release() { for (const s of Object.values(this.sess || {})) { try { await s.release(); } catch { /* */ } } this.sess = {}; }
}

/** Split text into chunks of at most `max` characters at sentence, then clause, then word boundaries. */
export function chunkText(text, max = 300) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (!s) return [];
  if (s.length <= max) return [s];
  const out = [];
  const sentences = s.match(/[^.!?。！？…]+[.!?。！？…]*["'”’)\]]*\s*/g) || [s];
  let cur = '';
  const push = (piece) => {
    piece = piece.trim();
    if (!piece) return;
    if (piece.length > max) {
      const clauses = piece.split(/(?<=[,;:，、])\s*/);
      if (clauses.length > 1) { clauses.forEach(push); return; }
      const words = piece.split(' ');
      let w = '';
      for (const x of words) {
        if ((w + ' ' + x).trim().length > max && w) { out.push(w.trim()); w = ''; }
        if (x.length > max) { for (let i = 0; i < x.length; i += max) out.push(x.slice(i, i + max)); continue; }
        w += ` ${x}`;
      }
      if (w.trim()) out.push(w.trim());
      return;
    }
    out.push(piece);
  };
  for (const sen of sentences) {
    if ((cur + sen).trim().length > max && cur.trim()) { push(cur); cur = ''; }
    cur += sen;
  }
  push(cur);
  return out;
}
