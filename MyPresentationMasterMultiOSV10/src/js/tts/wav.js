// PCM helpers for narration audio (package tts) — DOM-free, unit tested.

/** Float32 mono PCM → 16-bit PCM WAV bytes. */
export function encodeWav(pcm, sampleRate) {
  const n = pcm.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const dv = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  str(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round((pcm[i] || 0) * 32767))), true);
  return new Uint8Array(buf);
}

/** WAV bytes (16-bit PCM or 32-bit float, any channels) → { pcm (mono), sampleRate }. */
export function decodeWav(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const tag = (o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a WAV file');
  let o = 12, fmt = null;
  while (o + 8 <= u8.length) {
    const id = tag(o), size = dv.getUint32(o + 4, true);
    if (id === 'fmt ') fmt = { format: dv.getUint16(o + 8, true), channels: dv.getUint16(o + 10, true), rate: dv.getUint32(o + 12, true), bits: dv.getUint16(o + 22, true) };
    if (id === 'data' && fmt) {
      const bps = fmt.bits / 8, frames = Math.floor(size / (bps * fmt.channels));
      const pcm = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let v = 0;
        for (let c = 0; c < fmt.channels; c++) {
          const p = o + 8 + (i * fmt.channels + c) * bps;
          v += fmt.format === 3 ? dv.getFloat32(p, true) : fmt.bits === 16 ? dv.getInt16(p, true) / 32768 : (u8[p] - 128) / 128;
        }
        pcm[i] = v / fmt.channels;
      }
      return { pcm, sampleRate: fmt.rate };
    }
    o += 8 + size + (size & 1);
  }
  throw new Error('WAV without data');
}

/** Linear resampling (narration only; good enough for speech). */
export function resample(pcm, from, to) {
  if (from === to || !pcm.length) return pcm;
  const n = Math.max(1, Math.round(pcm.length * to / from));
  const out = new Float32Array(n);
  const k = from / to;
  for (let i = 0; i < n; i++) {
    const x = i * k, i0 = Math.floor(x), f = x - i0;
    const a = pcm[Math.min(pcm.length - 1, i0)], b = pcm[Math.min(pcm.length - 1, i0 + 1)];
    out[i] = a + (b - a) * f;
  }
  return out;
}

/**
 * Lay clips out on a timeline: clips [{ pcm, sampleRate, at (s) }] → one Float32Array at `rate`,
 * `duration` seconds long (silence between).
 */
export function mixTimeline(clips, duration, rate = 44100) {
  const out = new Float32Array(Math.max(1, Math.ceil(duration * rate)));
  for (const c of clips) {
    const pcm = resample(c.pcm, c.sampleRate, rate);
    const o = Math.round(c.at * rate);
    for (let i = 0; i < pcm.length && o + i < out.length; i++) out[o + i] += pcm[i];
  }
  return out;
}

/** Peak-normalise quiet speech to ~-1 dBFS (never louder than ×4). */
export function normalize(pcm, target = 0.89) {
  let pk = 0;
  for (const v of pcm) pk = Math.max(pk, Math.abs(v));
  if (pk < 1e-4) return pcm;
  const g = Math.min(4, target / pk);
  if (Math.abs(g - 1) < 0.02) return pcm;
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] * g;
  return out;
}

/** A test tone standing in for speech (stub synthesizer): `seconds` of a soft 220 Hz hum. */
export function tonePcm(seconds, sampleRate = 22050, freq = 220) {
  const n = Math.max(1, Math.round(seconds * sampleRate));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) { const env = Math.min(1, i / 400, (n - i) / 400); out[i] = 0.25 * env * Math.sin(2 * Math.PI * freq * i / sampleRate); }
  return out;
}
