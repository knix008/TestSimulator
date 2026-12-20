import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { CONTAINERS, channelsIn, codecsOf, encodeSound, formatsOf, isLossy, rateFor } from '../../src/core/soundfiles.js';
import { newStrip } from '../../src/core/sequencer.js';
import { SPEAKERS, mixVoices, speakerGains } from '../../src/core/stripsound.js';

const RATE = 48000;
const close = (a, b, by, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not ${b}`);
const tone = (hz, n, loud = 0.4) => Float32Array.from({ length: n }, (_, i) => loud * Math.sin((2 * Math.PI * hz * i) / RATE));
const mixOf = (layout, n = RATE) => ({ rate: RATE, layout, channels: SPEAKERS[layout].map((_, i) => tone(300 + 170 * i, n)) });
const text = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));
const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0;
/** What another program hears in a file: its channels, or null when it cannot read it. */
function heard(bytes, count) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-f', 'f32le', '-acodec', 'pcm_f32le', 'pipe:1'], { input: bytes, maxBuffer: 1 << 28 });
  if (r.status !== 0 || r.stderr.length) return null;
  const all = new Float32Array(r.stdout.buffer.slice(r.stdout.byteOffset, r.stdout.byteOffset + (r.stdout.length & ~3)));
  return Array.from({ length: count }, (_, c) => Float32Array.from({ length: Math.floor(all.length / count) }, (_, i) => all[i * count + c]));
}
/** How far (dB) a sound stands above what is wrong in its copy, which may come a little later. */
function fidelity(want, got) {
  let best = -Infinity;
  for (let late = 0; late <= 2400; late++) {
    let [s, e] = [0, 0];
    for (let i = 12000; i < 13000; i++) { s += want[i] ** 2; e += (want[i] - (got[i + late] ?? 0)) ** 2; }
    best = Math.max(best, 10 * Math.log10(s / (e + 1e-12)));
  }
  return best;
}

describe('sound files', () => {
  test('a WAV file has its head, its channels one after another, and samples rounded as Blender does', async () => {
    const mix = { rate: RATE, channels: [Float32Array.of(0, 0.5, 1), Float32Array.of(-1, -0.5, 0.25)] };
    const { bytes, extension } = await encodeSound(mix, { container: 'WAV', codec: 'PCM', format: 'S16' });
    const v = new DataView(bytes.buffer, bytes.byteOffset);
    assert.deepEqual([extension, text(bytes, 0, 4), text(bytes, 8, 8), v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true), bytes.length], ['wav', 'RIFF', 'WAVEfmt ', 2, RATE, 16, 44 + 12]);
    const got = Array.from({ length: 6 }, (_, i) => v.getInt16(44 + i * 2, true));
    [0, -1, 0.5, -0.5, 1, 0.25].forEach((x, i) => close(got[i], x * 32768, 1.01));
    const sizes = { U8: 1, S16: 2, S24: 3, S32: 4, F32: 4, F64: 8 };
    for (const [format, size] of Object.entries(sizes)) { const f = (await encodeSound(mix, { container: 'WAV', format })).bytes; assert.ok(f.length >= 44 + 6 * size && f.length <= 100 + 6 * size, format); }
  });
  test('every container takes only its codecs, channels have a limit, and the nearest sample rate is used', async () => {
    for (const container of Object.keys(CONTAINERS)) for (const codec of codecsOf(container)) {
      const { bytes } = await encodeSound(mixOf('STEREO', 4800), { container, codec, bitrate: 192 });
      const lead = { WAV: 'RIFF', FLAC: 'fLaC', OGG: 'OggS' }[container];
      if (lead) assert.equal(text(bytes, 0, 4), lead);
      if (container === 'MATROSKA') assert.deepEqual([...bytes.subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3]);
      if (container === 'MP2' || container === 'MP3' || container === 'AAC') assert.ok(bytes[0] === 255 && bytes[1] >= 0xf0, container);
      if (container === 'AC3') assert.deepEqual([bytes[0], bytes[1]], [0x0b, 0x77]);
    }
    await assert.rejects(encodeSound(mixOf('STEREO', 100), { container: 'MP3', codec: 'VORBIS' }), /no VORBIS/);
    await assert.rejects(encodeSound(mixOf('SURROUND51', 100), { container: 'MP3' }), /2 channels at most/);
    assert.deepEqual([rateFor('MP3', 96000), rateFor('AC3', 22050), rateFor('FLAC', 96000), channelsIn('AC3'), formatsOf('FLAC'), isLossy('FLAC'), isLossy('AAC')], [48000, 32000, 96000, 6, ['S16', 'S24'], false, true]);
  });
  test('files with loss are as large as their bitrate says; silence and the shortest sounds work', async () => {
    for (const [container, bitrate] of [['MP2', 192], ['MP3', 128], ['AC3', 192], ['AAC', 128]]) { const { bytes } = await encodeSound(mixOf('STEREO'), { container, bitrate }); close(bytes.length * 8, bitrate * 1000, bitrate * 1000 * 0.12, container); }
    for (const container of Object.keys(CONTAINERS)) for (const n of [1, 700]) { const { bytes } = await encodeSound({ rate: RATE, channels: [new Float32Array(n)] }, { container }); assert.ok(bytes.length > 0, `${container} ${n}`); }
    const loose = (await encodeSound(mixOf('STEREO'), { container: 'FLAC' })).bytes.length;
    assert.ok(loose < RATE * 4 * 0.8, 'FLAC is smaller than the samples');
    assert.equal(await encodeSound(mixOf('STEREO'), { container: 'MP3', isCancelled: () => true }), null);
  });
  test('another program hears what went in, in every container, codec and layout', { skip: !ffmpeg && 'ffmpeg is not on this computer' }, async () => {
    const floor = { PCM: 70, FLAC: 70, AAC: 12, AC3: 12, MP2: 12, MP3: 12, VORBIS: 12 };
    for (const container of Object.keys(CONTAINERS)) for (const codec of codecsOf(container)) {
      const mix = mixOf('STEREO', 24000);
      const got = heard((await encodeSound(mix, { container, codec, bitrate: 192 })).bytes, 2);
      assert.ok(got, `${container} ${codec} can be read`);
      mix.channels.forEach((c, i) => { const k = fidelity(c, got[i]); assert.ok(k > floor[codec], `${container} ${codec} channel ${i}: ${k} dB`); });
    }
    for (const layout of ['MONO', 'SURROUND51', 'SURROUND71']) for (const [container, codec] of [['WAV', 'PCM'], ['FLAC', 'FLAC'], ['OGG', 'VORBIS'], ['AAC', 'AAC'], ['AC3', 'AC3']]) {
      const mix = mixOf(layout, 24000);
      if (mix.channels.length > channelsIn(codec)) continue;
      const got = heard((await encodeSound(mix, { container, codec, bitrate: 448 })).bytes, mix.channels.length);
      assert.ok(got, `${layout} ${codec} can be read`);
      // The low channel of codecs with loss holds only the lowest pitches.
      mix.channels.forEach((c, i) => { if (SPEAKERS[layout][i] === null && isLossy(codec)) return; const k = fidelity(c, got[i]); assert.ok(k > 10, `${layout} ${codec} channel ${i}: ${k} dB`); });
    }
  });
  test('a sound stands between the two speakers next to it, in each layout', () => {
    assert.deepEqual(Object.fromEntries(Object.entries(SPEAKERS).map(([k, v]) => [k, v.length])), { MONO: 1, STEREO: 2, STEREO_LFE: 3, SURROUND4: 4, SURROUND5: 5, SURROUND51: 6, SURROUND61: 7, SURROUND71: 8 });
    for (const [layout, at] of Object.entries(SPEAKERS)) {
      for (const angle of [-170, -90, -30, 0, 12, 90, 180]) close(speakerGains(layout, angle).reduce((a, g) => a + g * g, 0), 1, 1e-9, layout);
      if (at.length > 1) at.forEach((a, i) => { if (a !== null) close(speakerGains(layout, a)[i], 1, 1e-9, layout); });
    }
    const s = newStrip('SOUND', { clip: 'a', length: 24, total: 24 });
    const sounds = new Map([['a', { rate: RATE, channels: [tone(440, RATE, 0.5)] }]]);
    const peak = (c) => c.reduce((a, x) => Math.max(a, Math.abs(x)), 0);
    const out = mixVoices({ strips: [s] }, sounds, 24, 1, 24, RATE, null, { layout: 'SURROUND51' }).channels.map(peak);
    [0, 0, 0.5, 0, 0, 0].forEach((want, i) => close(out[i], want, 0.002, `speaker ${i}`));
  });
  test('a coarse accuracy looks at the volume less often', () => {
    const s = newStrip('SOUND', { clip: 'a', length: 24, total: 24 });
    s.anim = { fcurves: { volume: [{ f: 0, v: 0, interp: 'LINEAR' }, { f: 24, v: 1, interp: 'LINEAR' }] } };
    const sounds = new Map([['a', { rate: RATE, channels: [new Float32Array(RATE).fill(0.5)] }]]);
    const steps = (accuracy) => { const [c] = mixVoices({ strips: [s] }, sounds, 24, 1, 24, RATE, null, { layout: 'MONO', accuracy }).channels; return c; };
    const [fine, coarse] = [steps(64), steps(8192)];
    close(fine[24000], 0.25, 0.005); close(coarse[24000], 0.25, 0.03);
    // Between two looks the volume goes evenly, so a held stretch shows how far apart they are.
    s.anim.fcurves.volume = [{ f: 0, v: 0, interp: 'CONSTANT' }, { f: 12, v: 1, interp: 'LINEAR' }];
    const rise = (c) => c.reduce((n, x) => n + (x > 0.02 && x < 0.48 ? 1 : 0), 0);
    const [quick, slow] = [rise(steps(64)), rise(steps(8192))];
    assert.ok(quick < 2100 && slow > quick * 2, `${quick} and ${slow} samples to go from silent to loud`);
  });
});
