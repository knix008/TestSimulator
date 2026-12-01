// Containers for WebCodecs output (DOM-free): WebM (VP8 / VP9 + Opus) and MP4 (H.264 + AAC).
// Input chunks: { type: 'key'|'delta', timestamp (µs), duration (µs), data: Uint8Array }.

const enc = new TextEncoder();
function concat(parts) {
  const n = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// ───────── WebM (Matroska / EBML) ─────────
function idBytes(id) { const b = []; let v = id; while (v > 0) { b.unshift(v & 255); v = Math.floor(v / 256); } return Uint8Array.from(b); }
function sizeBytes(n) {   // 8-byte EBML size
  const b = new Uint8Array(8); b[0] = 0x01;
  let v = n;
  for (let i = 7; i >= 1; i--) { b[i] = v % 256; v = Math.floor(v / 256); }
  return b;
}
const el = (id, ...kids) => { const data = concat(kids.map((k) => (k instanceof Uint8Array ? k : k))); return concat([idBytes(id), sizeBytes(data.length), data]); };
const uint = (id, v, len = 0) => {
  const b = [];
  let x = Math.max(0, Math.round(v));
  do { b.unshift(x % 256); x = Math.floor(x / 256); } while (x > 0);
  while (b.length < len) b.unshift(0);
  return el(id, Uint8Array.from(b));
};
const float = (id, v) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v); return el(id, b); };
const str = (id, s) => el(id, enc.encode(s));

export function opusHead(channels = 2, sampleRate = 48000, preSkip = 312) {
  const b = new Uint8Array(19);
  b.set(enc.encode('OpusHead'));
  const d = new DataView(b.buffer);
  b[8] = 1; b[9] = channels;
  d.setUint16(10, preSkip, true); d.setUint32(12, sampleRate, true); d.setInt16(16, 0, true); b[18] = 0;
  return b;
}

/**
 * @param video { codec: 'V_VP9'|'V_VP8', width, height, chunks }
 * @param audio { codec: 'A_OPUS', sampleRate, channels, codecPrivate, chunks } | null
 */
export function muxWebM({ video, audio = null, durationMs }) {
  const tracks = [el(0xAE, uint(0xD7, 1), uint(0x73C5, 1), uint(0x83, 1), str(0x86, video.codec), el(0xE0, uint(0xB0, video.width), uint(0xBA, video.height)))];
  if (audio) {
    tracks.push(el(0xAE, uint(0xD7, 2), uint(0x73C5, 2), uint(0x83, 2), str(0x86, audio.codec), el(0x63A2, audio.codecPrivate || opusHead(audio.channels, audio.sampleRate)),
      uint(0x56AA, 6500000), uint(0x56BB, 80000000), el(0xE1, float(0xB5, audio.sampleRate), uint(0x9F, audio.channels))));
  }
  const info = el(0x1549A966, uint(0x2AD7B1, 1000000), str(0x4D80, 'MySpeechMaster'), str(0x5741, 'MySpeechMaster'), float(0x4489, durationMs));
  const tracksEl = el(0x1654AE6B, ...tracks);
  // interleave by time; a cluster every ~2 s (and at video key frames after 1 s)
  const all = [...video.chunks.map((c) => ({ ...c, track: 1 })), ...(audio ? audio.chunks.map((c) => ({ ...c, track: 2 })) : [])].sort((a, b) => a.timestamp - b.timestamp || a.track - b.track);
  const clusters = [];
  const cues = [];
  let cur = null;
  const flush = () => { if (cur) { clusters.push({ time: cur.time, bytes: el(0x1F43B675, uint(0xE7, cur.time), ...cur.blocks), key: cur.key }); cur = null; } };
  for (const c of all) {
    const ms = Math.round(c.timestamp / 1000);
    const isKey = c.track === 1 && c.type === 'key';
    if (!cur || ms - cur.time > 30000 || (isKey && ms - cur.time >= 1000) || (ms - cur.time >= 2000 && !video.chunks.length)) { flush(); cur = { time: ms, blocks: [], key: isKey }; }
    const head = new Uint8Array(4);
    head[0] = 0x80 | c.track;
    new DataView(head.buffer).setInt16(1, ms - cur.time);
    head[3] = (c.type === 'key' || c.track === 2) ? 0x80 : 0x00;
    cur.blocks.push(el(0xA3, head, c.data));
  }
  flush();
  // positions (relative to the segment data start): SeekHead | Info | Tracks | Clusters | Cues
  const seekEntry = (id, pos) => el(0x4DBB, el(0x53AB, idBytes(id)), uint(0x53AC, pos, 8));
  const seekLen = el(0x114D9B74, seekEntry(0x1549A966, 0), seekEntry(0x1654AE6B, 0), seekEntry(0x1C53BB6B, 0)).length;
  let pos = seekLen + info.length + tracksEl.length;
  for (const cl of clusters) { if (cl.key || cues.length === 0) cues.push({ time: cl.time, pos }); pos += cl.bytes.length; }
  const cuesEl = el(0x1C53BB6B, ...cues.map((q) => el(0xBB, uint(0xB3, q.time), el(0xB7, uint(0xF7, 1), uint(0xF1, q.pos, 8)))));
  const seek = el(0x114D9B74, seekEntry(0x1549A966, seekLen), seekEntry(0x1654AE6B, seekLen + info.length), seekEntry(0x1C53BB6B, pos));
  const ebml = el(0x1A45DFA3, uint(0x4286, 1), uint(0x42F7, 1), uint(0x42F2, 4), uint(0x42F3, 8), str(0x4282, 'webm'), uint(0x4287, 4), uint(0x4285, 2));
  const segment = el(0x18538067, seek, info, tracksEl, ...clusters.map((c) => c.bytes), cuesEl);
  return concat([ebml, segment]);
}

// ───────── MP4 (ISO BMFF) ─────────
const u32 = (v) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0); return b; };
const u16 = (v) => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, v); return b; };
const u64 = (v) => { const b = new Uint8Array(8); const d = new DataView(b.buffer); d.setUint32(0, Math.floor(v / 2 ** 32)); d.setUint32(4, v >>> 0); return b; };
const i32 = (v) => { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v); return b; };
const box = (type, ...kids) => { const data = concat(kids); return concat([u32(data.length + 8), enc.encode(type), data]); };
const full = (type, version, flags, ...kids) => box(type, Uint8Array.from([version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255]), ...kids);
const MATRIX = concat([u32(0x00010000), u32(0), u32(0), u32(0), u32(0x00010000), u32(0), u32(0), u32(0), u32(0x40000000)]);
const zeros = (n) => new Uint8Array(n);

function descriptor(tag, body) {
  const len = body.length;
  return concat([Uint8Array.from([tag, 0x80 | ((len >> 21) & 127), 0x80 | ((len >> 14) & 127), 0x80 | ((len >> 7) & 127), len & 127]), body]);
}
function esds(asc, bitrate = 192000) {
  const dsi = descriptor(0x05, asc);
  const dcd = descriptor(0x04, concat([Uint8Array.from([0x40, 0x15, 0, 0, 0]), u32(bitrate), u32(bitrate), dsi]));
  const sl = descriptor(0x06, Uint8Array.from([0x02]));
  return full('esds', 0, 0, descriptor(0x03, concat([u16(1), Uint8Array.from([0]), dcd, sl])));
}
/** AAC-LC AudioSpecificConfig when the encoder gives none. */
export function aacConfig(sampleRate = 48000, channels = 2) {
  const idx = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350].indexOf(sampleRate);
  const v = (2 << 11) | ((idx < 0 ? 3 : idx) << 7) | (channels << 3);
  return Uint8Array.from([v >> 8, v & 255]);
}

function sampleTables(chunks, timescale, offsets) {
  const n = chunks.length;
  const ts = chunks.map((c) => Math.round(c.timestamp * timescale / 1e6));
  // decode order = output order; durations from the next sample's time
  const sortedPts = [...ts].sort((a, b) => a - b);
  const dts = sortedPts;
  const deltas = [];
  for (let i = 0; i < n; i++) deltas.push(i + 1 < n ? Math.max(1, dts[i + 1] - dts[i]) : Math.max(1, Math.round((chunks[i].duration || 0) * timescale / 1e6) || 1));
  const stts = [];
  for (const d of deltas) { const last = stts.at(-1); if (last && last[1] === d) last[0]++; else stts.push([1, d]); }
  const ctts = ts.map((p, i) => p - dts[i]);
  const needCtts = ctts.some((x) => x !== 0);
  const keys = [];
  chunks.forEach((c, i) => { if (c.type === 'key') keys.push(i + 1); });
  const big = offsets.some((o) => o > 0xffffffff);
  const parts = [
    full('stts', 0, 0, u32(stts.length), ...stts.flatMap(([c, d]) => [u32(c), u32(d)])),
  ];
  if (needCtts) {
    const runs = [];
    for (const c of ctts) { const last = runs.at(-1); if (last && last[1] === c) last[0]++; else runs.push([1, c]); }
    parts.push(full('ctts', 1, 0, u32(runs.length), ...runs.flatMap(([c, o]) => [u32(c), i32(o)])));
  }
  parts.push(full('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1)));
  parts.push(full('stsz', 0, 0, u32(0), u32(n), ...chunks.map((c) => u32(c.data.length))));
  parts.push(big ? full('co64', 0, 0, u32(n), ...offsets.map(u64)) : full('stco', 0, 0, u32(n), ...offsets.map(u32)));
  return { parts, keys, duration: deltas.reduce((a, b) => a + b, 0) };
}

/**
 * @param video { width, height, avcC (Uint8Array), chunks }
 * @param audio { sampleRate, channels, asc (Uint8Array), chunks } | null
 */
export function muxMP4({ video, audio = null }) {
  const ftyp = box('ftyp', enc.encode('isom'), u32(512), enc.encode('isomiso2avc1mp41'));
  // mdat: video and audio samples interleaved by time
  const items = [...video.chunks.map((c, i) => ({ c, t: 'v', i })), ...(audio ? audio.chunks.map((c, i) => ({ c, t: 'a', i })) : [])].sort((a, b) => a.c.timestamp - b.c.timestamp);
  const mdatSize = items.reduce((a, x) => a + x.c.data.length, 0);
  const large = mdatSize + 16 > 0xffffffff;
  const mdatHead = large ? concat([u32(1), enc.encode('mdat'), u64(mdatSize + 16)]) : concat([u32(mdatSize + 8), enc.encode('mdat')]);
  let off = ftyp.length + mdatHead.length;
  const vOff = new Array(video.chunks.length), aOff = audio ? new Array(audio.chunks.length) : [];
  for (const x of items) { (x.t === 'v' ? vOff : aOff)[x.i] = off; off += x.c.data.length; }
  const VTS = 90000;
  const vt = sampleTables(video.chunks, VTS, vOff);
  const vDurMs = Math.round(vt.duration * 1000 / VTS);
  const avc1 = box('avc1', zeros(6), u16(1), zeros(16), u16(video.width), u16(video.height), u32(0x00480000), u32(0x00480000), u32(0), u16(1), zeros(32), u16(0x18), u16(0xffff), box('avcC', video.avcC));
  const vStbl = box('stbl', full('stsd', 0, 0, u32(1), avc1), ...vt.parts, full('stss', 0, 0, u32(vt.keys.length), ...vt.keys.map(u32)));
  const dinf = box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1)));
  const vTrak = box('trak',
    full('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(vDurMs), zeros(8), u16(0), u16(0), u16(0), u16(0), MATRIX, u32(video.width << 16), u32(video.height << 16)),
    box('mdia', full('mdhd', 0, 0, u32(0), u32(0), u32(VTS), u32(vt.duration), u16(0x55c4), u16(0)),
      full('hdlr', 0, 0, u32(0), enc.encode('vide'), zeros(12), enc.encode('VideoHandler\0')),
      box('minf', full('vmhd', 0, 1, zeros(8)), dinf, vStbl)));
  const traks = [vTrak];
  let durMs = vDurMs;
  if (audio && audio.chunks.length) {
    const at = sampleTables(audio.chunks, audio.sampleRate, aOff);
    const aDurMs = Math.round(at.duration * 1000 / audio.sampleRate);
    durMs = Math.max(durMs, aDurMs);
    const mp4a = box('mp4a', zeros(6), u16(1), zeros(8), u16(audio.channels), u16(16), u16(0), u16(0), u32(audio.sampleRate << 16), esds(audio.asc || aacConfig(audio.sampleRate, audio.channels)));
    traks.push(box('trak',
      full('tkhd', 0, 3, u32(0), u32(0), u32(2), u32(0), u32(aDurMs), zeros(8), u16(0), u16(1), u16(0x0100), u16(0), MATRIX, u32(0), u32(0)),
      box('mdia', full('mdhd', 0, 0, u32(0), u32(0), u32(audio.sampleRate), u32(at.duration), u16(0x55c4), u16(0)),
        full('hdlr', 0, 0, u32(0), enc.encode('soun'), zeros(12), enc.encode('SoundHandler\0')),
        box('minf', full('smhd', 0, 0, zeros(4)), dinf, box('stbl', full('stsd', 0, 0, u32(1), mp4a), ...at.parts)))));
  }
  const mvhd = full('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(durMs), u32(0x00010000), u16(0x0100), zeros(10), MATRIX, zeros(24), u32(traks.length + 1));
  const moov = box('moov', mvhd, ...traks);
  return concat([ftyp, mdatHead, ...items.map((x) => x.c.data), moov]);
}
