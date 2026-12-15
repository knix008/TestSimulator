// WebM / Matroska demuxer for the first video track. It walks the element headers in order (one
// window of the file at a time) and keeps only where each frame lies, never the frame data. Segments
// and clusters of unknown size (recordings written live, without Cues or Duration) are handled by
// reading the elements flat: a cluster simply ends where the next top-level element starts.
//
// demuxWebm(reader) → same shape as demuxMp4, or null. cts = time of the block; dts is the sorted
// presentation times handed out in decode order, so it rises even when frames are reordered.
import { av1Codec, avcCodec, hevcCodec, vp9Codec, vp9LevelFor } from './demux-mp4.js';

const ID = {
  EBML: 0x1a45dfa3, DocType: 0x4282,
  Segment: 0x18538067, SeekHead: 0x114d9b74, Info: 0x1549a966, Tracks: 0x1654ae6b, Cues: 0x1c53bb6b,
  Cluster: 0x1f43b675, Chapters: 0x1043a770, Tags: 0x1254c367, Attachments: 0x1941a469,
  TimecodeScale: 0x2ad7b1, Duration: 0x4489,
  TrackEntry: 0xae, TrackNumber: 0xd7, TrackType: 0x83, CodecID: 0x86, CodecPrivate: 0x63a2,
  DefaultDuration: 0x23e383, Video: 0xe0, PixelWidth: 0xb0, PixelHeight: 0xba, ContentEncodings: 0x6d80,
  Timecode: 0xe7, SimpleBlock: 0xa3, BlockGroup: 0xa0, Block: 0xa1, ReferenceBlock: 0xfb, BlockDuration: 0x9b,
};

const WINDOW = 4 * 1024 * 1024;

/** True when the bytes start with the EBML magic. */
export const looksLikeWebm = (bytes) => bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;

/** A variable-length integer at `at`: { value, length, unknown } or null. */
export function readVint(bytes, at, keepMarker = false) {
  const first = bytes[at];
  if (!first || at >= bytes.length) return null;
  const length = Math.clz32(first) - 23;
  if (length > 8 || at + length > bytes.length) return null;
  let value = keepMarker ? first : first & (0xff >> length);
  let allOnes = value === (0xff >> length);
  for (let i = 1; i < length; i++) {
    const b = bytes[at + i];
    value = value * 256 + b;
    if (b !== 0xff) allOnes = false;
  }
  return { value, length, unknown: !keepMarker && allOnes };
}

/** Sequential access through a few-megabyte window, so headers cost no extra reads. */
class Windowed {
  constructor(reader) {
    this.reader = reader;
    this.start = 0;
    this.bytes = new Uint8Array(0);
  }

  async get(pos, length) {
    const end = Math.min(pos + length, this.reader.size);
    if (pos < this.start || end > this.start + this.bytes.length) {
      this.start = pos;
      this.bytes = await this.reader.read(pos, Math.min(Math.max(WINDOW, length), this.reader.size - pos));
    }
    return this.bytes.subarray(pos - this.start, end - this.start);
  }

  /** Element header at `pos`: { id, size (null if unknown), data } or null. */
  async header(pos) {
    if (pos >= this.reader.size) return null;
    const b = await this.get(pos, 12);
    const id = readVint(b, 0, true);
    if (!id || id.length > 4) return null;
    const size = readVint(b, id.length);
    if (!size) return null;
    return { id: id.value, size: size.unknown ? null : size.value, data: pos + id.length + size.length };
  }
}

// ---------- elements held in memory ----------

function* elements(bytes, start = 0, end = bytes.length) {
  let at = start;
  while (at < end) {
    const id = readVint(bytes, at, true);
    if (!id) return;
    const size = readVint(bytes, at + id.length);
    if (!size) return;
    const data = at + id.length + size.length;
    const stop = size.unknown ? end : Math.min(data + size.value, end);
    yield { id: id.value, data, end: stop };
    at = stop;
  }
}

const uint = (bytes, el) => {
  let v = 0;
  for (let i = el.data; i < el.end; i++) v = v * 256 + bytes[i];
  return v;
};

const float = (bytes, el) => {
  const dv = new DataView(bytes.buffer, bytes.byteOffset + el.data, el.end - el.data);
  return el.end - el.data === 4 ? dv.getFloat32(0) : el.end - el.data === 8 ? dv.getFloat64(0) : 0;
};

const text = (bytes, el) => String.fromCharCode(...bytes.subarray(el.data, el.end)).replace(/\0+$/, '');

function parseInfo(bytes, info) {
  for (const el of elements(bytes)) {
    if (el.id === ID.TimecodeScale) info.scale = uint(bytes, el) || 1e6;
    else if (el.id === ID.Duration) info.duration = float(bytes, el);
  }
}

function parseTracks(bytes, tracks) {
  for (const entry of elements(bytes)) {
    if (entry.id !== ID.TrackEntry) continue;
    const t = { number: 0, type: 0, codecId: '', priv: null, width: 0, height: 0, defaultDuration: 0, encoded: false };
    for (const el of elements(bytes, entry.data, entry.end)) {
      if (el.id === ID.TrackNumber) t.number = uint(bytes, el);
      else if (el.id === ID.TrackType) t.type = uint(bytes, el);
      else if (el.id === ID.CodecID) t.codecId = text(bytes, el);
      else if (el.id === ID.CodecPrivate) t.priv = bytes.slice(el.data, el.end);
      else if (el.id === ID.DefaultDuration) t.defaultDuration = uint(bytes, el);
      else if (el.id === ID.ContentEncodings) t.encoded = true;
      else if (el.id === ID.Video) {
        for (const v of elements(bytes, el.data, el.end)) {
          if (v.id === ID.PixelWidth) t.width = uint(bytes, v);
          else if (v.id === ID.PixelHeight) t.height = uint(bytes, v);
        }
      }
    }
    tracks.push(t);
  }
}

/** Track number, relative time, flags and header length of a (Simple)Block, or null if laced. */
function blockHeader(b) {
  const track = readVint(b, 0);
  if (!track || b.length < track.length + 3) return null;
  const rel = (b[track.length] << 8 | b[track.length + 1]) << 16 >> 16; // signed 16-bit
  const flags = b[track.length + 2];
  return { track: track.value, rel, flags, length: track.length + 3, laced: (flags & 0x06) !== 0 };
}

// ---------- VP9 details ----------

/** VP9 profile and bit depth from the CodecPrivate feature list, if it has them. */
function vp9Private(priv) {
  const out = {};
  for (let at = 0; priv && at + 2 <= priv.length;) {
    const id = priv[at];
    const len = priv[at + 1];
    if (len === 1) {
      if (id === 1) out.profile = priv[at + 2];
      else if (id === 2) out.level = priv[at + 2];
      else if (id === 3) out.depth = priv[at + 2];
    }
    at += 2 + len;
  }
  return out;
}

/** Profile and bit depth from the uncompressed header of a VP9 key frame. */
export function vp9FrameInfo(b) {
  let bit = 0;
  const read = (n) => {
    let v = 0;
    for (let i = 0; i < n; i++, bit++) v = (v << 1) | ((b[bit >> 3] >> (7 - (bit & 7))) & 1);
    return v;
  };
  if (!b || b.length < 8 || read(2) !== 2) return null;
  const low = read(1);
  const profile = (read(1) << 1) | low;
  if (profile === 3) read(1);
  if (read(1)) return { profile, depth: 8 }; // shows an existing frame: no colour config here
  const keyframe = read(1) === 0;
  read(2); // show_frame, error_resilient_mode
  if (!keyframe || read(24) !== 0x498342) return { profile, depth: 8 };
  const depth = profile >= 2 ? (read(1) ? 12 : 10) : 8;
  return { profile, depth };
}

// ---------- the demuxer ----------

export async function demuxWebm(reader) {
  const src = new Windowed(reader);
  const ebml = await src.header(0);
  if (!ebml || ebml.id !== ID.EBML || ebml.size === null) return null;
  const head = await src.get(ebml.data, ebml.size);
  for (const el of elements(head)) {
    if (el.id === ID.DocType && !/^(webm|matroska)$/.test(text(head, el))) return null;
  }

  // Find the Segment.
  let pos = ebml.data + ebml.size;
  let seg = await src.header(pos);
  while (seg && seg.id !== ID.Segment && seg.size !== null) seg = await src.header(seg.data + seg.size);
  if (!seg || seg.id !== ID.Segment) return null;
  const segEnd = seg.size === null ? reader.size : Math.min(seg.data + seg.size, reader.size);

  const info = { scale: 1e6, duration: 0 };
  const tracks = [];
  const blocks = []; // { track, time (ticks), offset, size, key, duration (ticks) }
  let clusterTime = 0;
  pos = seg.data;
  while (pos < segEnd) {
    const h = await src.header(pos);
    if (!h) break;
    const size = h.size;
    if (h.id === ID.Cluster) {
      // Step inside: its children are read flat, so an unknown size needs no special care.
      clusterTime = 0;
      pos = h.data;
      continue;
    }
    if (size === null) break; // only Segment and Cluster may be open-ended
    const end = h.data + size;
    if (h.id === ID.Info) parseInfo(await src.get(h.data, size), info);
    else if (h.id === ID.Tracks) parseTracks(await src.get(h.data, size), tracks);
    else if (h.id === ID.Timecode) clusterTime = uint(await src.get(h.data, size), { data: 0, end: size });
    else if (h.id === ID.SimpleBlock) {
      const b = blockHeader(await src.get(h.data, Math.min(size, 16)));
      if (b && !b.laced && end <= reader.size) {
        blocks.push({ track: b.track, time: clusterTime + b.rel, offset: h.data + b.length, size: size - b.length, key: (b.flags & 0x80) !== 0, duration: 0 });
      }
    } else if (h.id === ID.BlockGroup) {
      let block = null;
      let key = true;
      let duration = 0;
      for (let at = h.data; at < end;) {
        const c = await src.header(at);
        if (!c || c.size === null) break;
        if (c.id === ID.Block) {
          const b = blockHeader(await src.get(c.data, Math.min(c.size, 16)));
          if (b && !b.laced) block = { track: b.track, time: clusterTime + b.rel, offset: c.data + b.length, size: c.size - b.length };
        } else if (c.id === ID.ReferenceBlock) key = false;
        else if (c.id === ID.BlockDuration) duration = uint(await src.get(c.data, c.size), { data: 0, end: c.size });
        at = c.data + c.size;
      }
      if (block && end <= reader.size) blocks.push({ ...block, key, duration });
    }
    pos = end; // everything else (Cues, SeekHead, Tags, Void …) is skipped by its size
  }

  const track = tracks.find((t) => t.type === 1);
  if (!track || track.encoded) return null;
  const mine = blocks.filter((b) => b.track === track.number);
  if (!mine.length) return null;

  const tick = info.scale / 1e9; // seconds per timecode unit
  let codec = null;
  let description;
  const priv = track.priv;
  switch (track.codecId) {
    case 'V_VP8':
      codec = 'vp8';
      break;
    case 'V_VP9': {
      const feats = vp9Private(priv);
      let { profile, depth } = feats;
      if (profile === undefined || depth === undefined) {
        const first = mine.find((b) => b.key) ?? mine[0];
        const frame = vp9FrameInfo(await reader.read(first.offset, Math.min(first.size, 16)));
        profile ??= frame?.profile ?? 0;
        depth ??= frame?.depth ?? 8;
      }
      codec = vp9Codec(profile, feats.level ?? vp9LevelFor(track.width, track.height), depth);
      break;
    }
    case 'V_AV1':
      codec = av1Codec(priv) ?? 'av01.0.04M.08';
      description = priv && priv.length >= 4 ? priv : undefined;
      break;
    case 'V_MPEG4/ISO/AVC':
      description = priv;
      codec = avcCodec(priv);
      break;
    case 'V_MPEGH/ISO/HEVC':
      description = priv;
      codec = hevcCodec(priv, 'hvc1');
      break;
    default:
      return null;
  }
  if (!codec) return null;

  // Durations from the next frame in presentation order; dts from the sorted times in decode order.
  const order = mine.map((_, i) => i).sort((a, b) => mine[a].time - mine[b].time);
  const durations = new Array(mine.length);
  for (let k = 0; k < order.length; k++) {
    const cur = mine[order[k]];
    if (k + 1 < order.length) durations[order[k]] = (mine[order[k + 1]].time - cur.time) * tick;
    else if (cur.duration) durations[order[k]] = cur.duration * tick;
    else if (track.defaultDuration) durations[order[k]] = track.defaultDuration / 1e9;
    else durations[order[k]] = k > 0 ? durations[order[k - 1]] : 0;
  }
  const samples = mine.map((b, i) => ({
    offset: b.offset,
    size: b.size,
    dts: mine[order[i]].time * tick,
    cts: b.time * tick,
    duration: durations[i],
    key: b.key,
  }));
  const last = mine[order[order.length - 1]];
  const duration = info.duration ? info.duration * tick : last.time * tick + durations[order[order.length - 1]];

  return {
    container: 'webm',
    codec,
    description,
    codedWidth: track.width,
    codedHeight: track.height,
    width: track.width,
    height: track.height,
    timescale: 1 / tick,
    precision: tick,
    duration,
    samples,
  };
}
