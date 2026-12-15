// Noise taken out of speech by a small neural network (an RNNoise model in FFmpeg's "arnndn" filter).
// The model is a 300 kB file, fetched once and kept.
import { audioFilters, optionsWith } from '../convert/args.js';
import { engine, fetchKept } from '../convert/engine.js';

const REVISION = '0fda24c46d78f0207d820bb970fbe85c1971b39c';
const BASE = `https://cdn.jsdelivr.net/gh/richardpl/arnndn-models@${REVISION}/`;
/** `std`: voices in ordinary rooms; `cb`: a conversation with other people around; `mp`: music kept. */
export const NOISE_MODELS = { std: 'std.rnnn', cb: 'cb.rnnn', mp: 'mp.rnnn' };

/** The model as a file FFmpeg can read: { name, file }. */
export async function noiseModel(kind = 'std') {
  const bytes = await fetchKept(`${BASE}${NOISE_MODELS[kind] ?? NOISE_MODELS.std}`);
  return { name: 'model.rnnn', file: new Blob([bytes]) };
}

/** A sound file (or a video's sound) without its noise: WAV, 48 kHz. `model`: from noiseModel(). */
export async function cleanSound(source, model, { signal, seconds = 0, onProgress } = {}) {
  const result = await engine.run({
    inputs: [source, model], target: { ext: 'wav' }, type: 'audio/wav', seconds, signal, onProgress,
    build: ({ inputs, output }) => [['-i', inputs[0], '-vn', '-map', '0:a:0', '-af', audioFilters(optionsWith({ noiseModel: inputs[1] })).join(','), '-c:a', 'pcm_s16le', output]],
  });
  return engine.blob(result, 'audio/wav');
}
