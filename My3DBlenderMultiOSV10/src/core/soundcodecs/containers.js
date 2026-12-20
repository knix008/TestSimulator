// Files around sound: WAV, Ogg and Matroska.
import { crcOf, join } from './bits.js';

const FLOAT = { F32: 32, F64: 64 };
const MASKS = { STEREO_LFE: 0xb, SURROUND4: 0x33, SURROUND5: 0x37, SURROUND51: 0x60f, SURROUND61: 0x70f, SURROUND71: 0x63f };
export const bitsOf = (format) => Number(format.slice(1));

/** Samples one channel after the other for each moment, as `format` (U8, S16, S24, S32, F32, F64) has them, with the lowest byte first. */
export function packSamples(channels, format, from = 0, to = channels[0].length) {
  const size = bitsOf(format) / 8;
  const out = new Uint8Array((to - from) * channels.length * size);
  const v = new DataView(out.buffer);
  const put = {
    U8: (at, x) => { out[at] = Math.max(0, Math.min(255, Math.floor(x * 127 + 127))); },
    S16: (at, x) => v.setInt16(at, Math.max(-32768, Math.min(32767, Math.trunc(x * 32767))), true),
    S24: (at, x) => { const q = Math.max(-8388608, Math.min(8388607, Math.floor(x * 8388608))); out[at] = q & 255; out[at + 1] = (q >> 8) & 255; out[at + 2] = (q >> 16) & 255; },
    S32: (at, x) => v.setInt32(at, Math.max(-2147483648, Math.min(2147483647, Math.trunc(x * 2147483648))), true),
    F32: (at, x) => v.setFloat32(at, x, true),
    F64: (at, x) => v.setFloat64(at, x, true),
  }[format];
  for (let i = from, at = 0; i < to; i++) for (const c of channels) { put(at, c[i]); at += size; }
  return out;
}

export function wavFile({ rate, channels, layout = null }, format = 'S16') {
  const n = channels.length;
  const bits = bitsOf(format);
  const float = format in FLOAT;
  const data = packSamples(channels, format);
  const wide = !float && (bits > 16 || n > 2) || n > 2;
  const head = new DataView(new ArrayBuffer(wide ? 68 : float ? 58 : 44));
  const word = (at, s) => { for (let i = 0; i < s.length; i++) head.setUint8(at + i, s.charCodeAt(i)); };
  const fmt = wide ? 40 : float ? 18 : 16;
  word(0, 'RIFF'); head.setUint32(4, head.byteLength - 8 + data.length + (data.length & 1), true); word(8, 'WAVE'); word(12, 'fmt ');
  head.setUint32(16, fmt, true); head.setUint16(20, wide ? 0xfffe : float ? 3 : 1, true); head.setUint16(22, n, true); head.setUint32(24, rate, true);
  head.setUint32(28, (rate * n * bits) / 8, true); head.setUint16(32, (n * bits) / 8, true); head.setUint16(34, bits, true);
  let at = 20 + fmt;
  if (wide) {
    head.setUint16(36, 22, true); head.setUint16(38, bits, true); head.setUint32(40, MASKS[layout] ?? [0, 4, 3][n] ?? 0, true);
    head.setUint16(44, float ? 3 : 1, true);
    [0, 0, 0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113].forEach((b, i) => head.setUint8(46 + i, b));
  } else if (float) { word(at, 'fact'); head.setUint32(at + 4, 4, true); head.setUint32(at + 8, channels[0].length, true); at += 12; }
  word(at, 'data'); head.setUint32(at + 4, data.length, true);
  return join([new Uint8Array(head.buffer), data, new Uint8Array(data.length & 1)]);
}

const crc32 = crcOf(32, 0x04c11db7);
/** Packets ([{ bytes, granule }]) as pages of an Ogg file. The first `alone` ones get pages of their own, as the headers have to. */
export function oggFile(packets, alone = 1, serial = 1) {
  const pages = [];
  let segments = [];
  let body = [];
  let granule = -1;
  let carried = false;
  const flush = (last) => {
    if (!segments.length && !last) return;
    const head = new Uint8Array(27 + segments.length);
    const v = new DataView(head.buffer);
    head.set([79, 103, 103, 83]);
    head[5] = (carried ? 1 : 0) | (pages.length ? 0 : 2) | (last ? 4 : 0);
    const g = granule < 0 ? [0xffffffff, 0xffffffff] : [granule % 2 ** 32, Math.floor(granule / 2 ** 32)];
    v.setUint32(6, g[0], true); v.setUint32(10, g[1], true); v.setUint32(14, serial, true); v.setUint32(18, pages.length, true);
    head[26] = segments.length;
    head.set(segments, 27);
    const page = join([head, ...body]);
    new DataView(page.buffer).setUint32(22, crc32(page), true);
    pages.push(page);
    segments = []; body = []; granule = -1;
  };
  packets.forEach(({ bytes, granule: g }, i) => {
    let at = 0;
    for (;;) {
      if (segments.length === 255) { flush(false); carried = at > 0; }
      const take = Math.min(255, bytes.length - at);
      segments.push(take);
      body.push(bytes.subarray(at, at + take));
      at += take;
      if (take < 255) break;
    }
    granule = g;
    const last = i === packets.length - 1;
    if (last || i < alone || i === alone + (packets.headers ?? 0) - 1 || segments.length > 60) { flush(last); carried = false; }
  });
  return join(pages);
}

// ─────────────── Matroska
const size = (n) => { let len = 1; while (n >= 2 ** (7 * len) - 1) len++; const out = new Uint8Array(len); for (let i = len - 1; i >= 0; i--) { out[i] = n % 256; n = Math.floor(n / 256); } out[0] |= 1 << (8 - len); return out; };
const idBytes = (id) => { const out = []; for (; id > 0; id = Math.floor(id / 256)) out.unshift(id % 256); return Uint8Array.from(out); };
const part = (id, ...inside) => { const body = join(inside); return join([idBytes(id), size(body.length), body]); };
const whole = (id, n) => { const out = []; do { out.unshift(n % 256); n = Math.floor(n / 256); } while (n > 0); return part(id, Uint8Array.from(out)); };
const real = (id, v) => { const b = new DataView(new ArrayBuffer(8)); b.setFloat64(0, v); return part(id, new Uint8Array(b.buffer)); };
const text = (id, s) => part(id, new TextEncoder().encode(s));

/** One sound track. `packets`: [{ bytes, samples }]; `codec`: { id, private, bits, delay (samples the decoder gives before the sound) }. */
export function matroskaFile(packets, { id, private: setup = null, bits = 0, delay = 0 }, { rate, channels }) {
  const scale = 1000000; // a millisecond
  const ms = (samples) => Math.round((samples / rate) * 1000);
  const total = packets.reduce((n, p) => n + p.samples, 0);
  const head = part(0x1a45dfa3, whole(0x4286, 1), whole(0x42f7, 1), whole(0x42f2, 4), whole(0x42f3, 8), text(0x4282, 'matroska'), whole(0x4287, 4), whole(0x4285, 2));
  const info = part(0x1549a966, whole(0x2ad7b1, scale), real(0x4489, (total / rate) * 1000), text(0x4d80, 'sequence'), text(0x5741, 'sequence'));
  const track = part(0x1654ae6b, part(0xae, whole(0xd7, 1), whole(0x73c5, 1), whole(0x83, 2), whole(0x9c, 0), text(0x86, id), ...(setup ? [part(0x63a2, setup)] : []), ...(delay ? [whole(0x56aa, Math.round((delay / rate) * 1e9))] : []),
    part(0xe1, real(0xb5, rate), whole(0x9f, channels), ...(bits ? [whole(0x6264, bits)] : []))));
  const clusters = [];
  const places = [];
  let at = 0;
  let open = null;
  let offset = info.length + track.length;
  const close = () => { if (!open) return; const c = part(0x1f43b675, whole(0xe7, open.time), ...open.blocks); places.push([open.time, offset]); offset += c.length; clusters.push(c); open = null; };
  for (const p of packets) {
    const time = ms(at);
    if (!open || time - open.time > 5000) { close(); open = { time, blocks: [] }; }
    const rel = time - open.time;
    open.blocks.push(part(0xa3, Uint8Array.of(0x81, (rel >> 8) & 255, rel & 255, 0x80), p.bytes));
    at += p.samples;
  }
  close();
  const cues = part(0x1c53bb6b, ...places.map(([time, where]) => part(0xbb, whole(0xb3, time), part(0xb7, whole(0xf7, 1), whole(0xf1, where)))));
  return join([head, part(0x18538067, info, track, ...clusters, cues)]);
}
