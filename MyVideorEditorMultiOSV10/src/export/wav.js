// WAV (RIFF/WAVE) writer: interleaved 16- or 24-bit integer PCM, or 32-bit float.

import { ByteWriter } from './bytes.js';

const WAVE_FORMAT_PCM = 1;
const WAVE_FORMAT_IEEE_FLOAT = 3;

/** Encodes planar Float32 channels as a WAV file. `bits` is 16, 24 or 32 (float). */
export function encodeWav(channels, sampleRate, { bits = 16 } = {}) {
  if (![16, 24, 32].includes(bits)) throw new Error(`WAV: unsupported bit depth ${bits}`);
  const count = channels.length;
  const frames = count ? Math.min(...channels.map((channel) => channel.length)) : 0;
  const isFloat = bits === 32;
  const blockAlign = count * (bits / 8);
  const dataSize = frames * blockAlign;
  const fmtSize = isFloat ? 18 : 16;
  const factSize = isFloat ? 12 : 0;

  const w = new ByteWriter(44 + 2 + factSize + dataSize);
  w.ascii('RIFF').u32le(4 + (8 + fmtSize) + factSize + 8 + dataSize).ascii('WAVE');
  w.ascii('fmt ').u32le(fmtSize).u16le(isFloat ? WAVE_FORMAT_IEEE_FLOAT : WAVE_FORMAT_PCM).u16le(count);
  w.u32le(sampleRate).u32le(sampleRate * blockAlign).u16le(blockAlign).u16le(bits);
  if (isFloat) w.u16le(0).ascii('fact').u32le(4).u32le(frames);
  w.ascii('data').u32le(dataSize);

  w.reserve(dataSize);
  const view = w.view;
  let at = w.length;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < count; c++) {
      const raw = channels[c][i];
      const s = raw > 1 ? 1 : raw < -1 ? -1 : raw || 0;
      if (bits === 16) {
        view.setInt16(at, Math.round(s < 0 ? s * 32768 : s * 32767), true);
        at += 2;
      } else if (bits === 24) {
        const v = Math.round(s < 0 ? s * 8388608 : s * 8388607);
        view.setUint8(at, v & 0xff);
        view.setUint8(at + 1, (v >> 8) & 0xff);
        view.setUint8(at + 2, (v >> 16) & 0xff);
        at += 3;
      } else {
        view.setFloat32(at, s, true);
        at += 4;
      }
    }
  }
  w.length = at;
  return w.toBytes();
}

/** Convenience wrapper for an AudioBuffer-like object (`numberOfChannels`, `sampleRate`, `getChannelData`). */
export function audioBufferToWav(audioBuffer, options) {
  const channels = [];
  for (let c = 0; c < audioBuffer.numberOfChannels; c++) channels.push(audioBuffer.getChannelData(c));
  return encodeWav(channels, audioBuffer.sampleRate, options);
}
