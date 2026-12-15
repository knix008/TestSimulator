// MP4 / MOV (ISO base media, QuickTime) demuxer for the first video track. It reads only the box
// headers on the top level and the moov box (plus moof boxes of a fragmented file), never the media
// data: the result lists where each sample lies so a decoder can fetch them one by one.
//
// demuxMp4(reader) → { codec, description, codedWidth, codedHeight, width, height, timescale,
//   duration, samples: [{ offset, size, dts, cts, duration, key }] } or null; times are seconds.
// `reader` is { size, read(offset, length) → Promise<Uint8Array> }.

const TOP_LEVEL = new Set([
  'ftyp', 'moov', 'mdat', 'free', 'skip', 'wide', 'pnot', 'uuid', 'styp', 'sidx', 'moof', 'mfra',
  'meta', 'pdin', 'prft', 'emsg', 'junk', 'PICT',
]);

const fourcc = (bytes, at) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
const hex2 = (n) => n.toString(16).padStart(2, '0');
const dec2 = (n) => String(n).padStart(2, '0');
const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** True when `bytes` (the first 8+ bytes of a file) start with a plausible ISO-BMFF box. */
export function looksLikeMp4(bytes) {
  if (bytes.length < 8) return false;
  const size = viewOf(bytes).getUint32(0);
  return TOP_LEVEL.has(fourcc(bytes, 4)) && (size === 0 || size === 1 || size >= 8);
}

// ---------- codec strings (shared with the WebM demuxer) ----------

/** 'avc1.PPCCLL' from an AVCDecoderConfigurationRecord. */
export function avcCodec(avcC) {
  if (!avcC || avcC.length < 4) return null;
  return `avc1.${hex2(avcC[1])}${hex2(avcC[2])}${hex2(avcC[3])}`;
}

/** 'hvc1.…' / 'hev1.…' from an HEVCDecoderConfigurationRecord (ISO/IEC 14496-15 annex E). */
export function hevcCodec(hvcC, prefix = 'hvc1') {
  if (!hvcC || hvcC.length < 13) return null;
  const dv = viewOf(hvcC);
  const space = hvcC[1] >> 6;
  const tier = (hvcC[1] >> 5) & 1;
  const profile = hvcC[1] & 31;
  // The compatibility flags are written bit-reversed.
  let flags = dv.getUint32(2);
  let reversed = 0;
  for (let i = 0; i < 32; i++) {
    reversed = (reversed << 1) | (flags & 1);
    flags >>>= 1;
  }
  const parts = [prefix, `${['', 'A', 'B', 'C'][space]}${profile}`, (reversed >>> 0).toString(16).toUpperCase(),
    `${tier ? 'H' : 'L'}${hvcC[12]}`];
  const constraints = Array.from(hvcC.subarray(6, 12));
  while (constraints.length && constraints[constraints.length - 1] === 0) constraints.pop();
  for (const b of constraints) parts.push(b.toString(16).toUpperCase());
  return parts.join('.');
}

/** 'av01.P.LLT.DD' from an AV1CodecConfigurationRecord. */
export function av1Codec(av1C) {
  if (!av1C || av1C.length < 4) return null;
  const profile = av1C[1] >> 5;
  const level = av1C[1] & 31;
  const tier = av1C[2] >> 7;
  const high = (av1C[2] >> 6) & 1;
  const twelve = (av1C[2] >> 5) & 1;
  const depth = high ? (twelve ? 12 : 10) : 8;
  return `av01.${profile}.${dec2(level)}${tier ? 'H' : 'M'}.${dec2(depth)}`;
}

/** 'vp09.PP.LL.DD'. */
export const vp9Codec = (profile, level, depth) => `vp09.${dec2(profile)}.${dec2(level)}.${dec2(depth)}`;

/** A VP9 level that fits a picture size, for files that do not state one. */
export function vp9LevelFor(width, height) {
  const area = width * height;
  const table = [[36864, 10], [73728, 11], [122880, 20], [245760, 21], [552960, 30], [983040, 31],
    [2228224, 41], [8912896, 51], [35651584, 61]];
  for (const [max, level] of table) if (area <= max) return level;
  return 62;
}

// ---------- boxes in memory ----------

function boxAt(dv, bytes, at, end) {
  if (at + 8 > end) return null;
  let size = dv.getUint32(at);
  const type = fourcc(bytes, at + 4);
  let header = 8;
  if (size === 1) {
    if (at + 16 > end) return null;
    size = Number(dv.getBigUint64(at + 8));
    header = 16;
  } else if (size === 0) {
    size = end - at;
  }
  if (size < header || at + size > end) return null; // truncated: stop rather than read garbage
  return { type, start: at, body: at + header, end: at + size };
}

function childrenOf(ctx, box, skip = 0) {
  const out = [];
  let at = box.body + skip;
  while (at < box.end) {
    const b = boxAt(ctx.dv, ctx.bytes, at, box.end);
    if (!b) break;
    out.push(b);
    at = b.end;
  }
  return out;
}

const child = (ctx, box, type) => (box ? childrenOf(ctx, box).find((b) => b.type === type) : undefined);
const path = (ctx, box, ...types) => types.reduce((b, t) => child(ctx, b, t), box);

// ---------- top level through the reader ----------

async function topLevelBoxes(reader) {
  const boxes = [];
  let at = 0;
  while (at + 8 <= reader.size) {
    const head = await reader.read(at, Math.min(16, reader.size - at));
    const dv = viewOf(head);
    let size = dv.getUint32(0);
    const type = fourcc(head, 4);
    let header = 8;
    if (size === 1) {
      if (head.length < 16) break;
      size = Number(dv.getBigUint64(8));
      header = 16;
    } else if (size === 0) {
      size = reader.size - at;
    }
    if (boxes.length === 0 && !TOP_LEVEL.has(type)) return null; // not an ISO-BMFF file
    if (size < header) break;
    boxes.push({ type, start: at, body: at + header, end: Math.min(at + size, reader.size) });
    at += size;
  }
  return boxes;
}

async function loadBox(reader, box) {
  const bytes = await reader.read(box.start, box.end - box.start);
  return { bytes, dv: viewOf(bytes), base: box.start };
}

// ---------- the track ----------

function handlerOf(ctx, trak) {
  const hdlr = path(ctx, trak, 'mdia', 'hdlr');
  return hdlr ? fourcc(ctx.bytes, hdlr.body + 8) : '';
}

function trackHeader(ctx, trak) {
  const tkhd = child(ctx, trak, 'tkhd');
  if (!tkhd) return { id: 0, width: 0, height: 0 };
  const v = ctx.bytes[tkhd.body];
  const id = ctx.dv.getUint32(tkhd.body + (v === 1 ? 20 : 12));
  const at = tkhd.body + (v === 1 ? 88 : 76);
  if (at + 8 > tkhd.end) return { id, width: 0, height: 0 };
  return { id, width: Math.round(ctx.dv.getUint32(at) / 65536), height: Math.round(ctx.dv.getUint32(at + 4) / 65536) };
}

function timescaleAndDuration(ctx, box) {
  if (!box) return { timescale: 0, duration: 0 };
  const v = ctx.bytes[box.body];
  if (v === 1) return { timescale: ctx.dv.getUint32(box.body + 20), duration: Number(ctx.dv.getBigUint64(box.body + 24)) };
  return { timescale: ctx.dv.getUint32(box.body + 12), duration: ctx.dv.getUint32(box.body + 16) };
}

function editList(ctx, trak) {
  const elst = path(ctx, trak, 'edts', 'elst');
  if (!elst) return null;
  const v = ctx.bytes[elst.body];
  const count = ctx.dv.getUint32(elst.body + 4);
  const entries = [];
  let at = elst.body + 8;
  for (let i = 0; i < count && at < elst.end; i++) {
    if (v === 1) {
      entries.push({ duration: Number(ctx.dv.getBigUint64(at)), mediaTime: Number(ctx.dv.getBigInt64(at + 8)) });
      at += 20;
    } else {
      entries.push({ duration: ctx.dv.getUint32(at), mediaTime: ctx.dv.getInt32(at + 4) });
      at += 12;
    }
  }
  return entries;
}

/** The decoder setup from the first sample entry, or null when the codec is not one WebCodecs knows. */
function sampleEntry(ctx, stsd) {
  const entry = boxAt(ctx.dv, ctx.bytes, stsd.body + 8, stsd.end);
  if (!entry || entry.body + 78 > entry.end) return null;
  const codedWidth = ctx.dv.getUint16(entry.body + 24);
  const codedHeight = ctx.dv.getUint16(entry.body + 26);
  const config = childrenOf(ctx, { body: entry.body + 78, end: entry.end });
  const payload = (type, skip = 0) => {
    const b = config.find((c) => c.type === type);
    return b ? ctx.bytes.slice(b.body + skip, b.end) : null;
  };
  let codec = null;
  let description;
  switch (entry.type) {
    case 'avc1': case 'avc3':
      description = payload('avcC');
      codec = avcCodec(description);
      break;
    case 'hvc1': case 'hev1':
      description = payload('hvcC');
      codec = hevcCodec(description, entry.type);
      break;
    case 'vp09': {
      const vpcC = payload('vpcC', 4); // a full box: skip version and flags
      codec = vpcC && vpcC.length >= 3 ? vp9Codec(vpcC[0], vpcC[1], vpcC[2] >> 4) : vp9Codec(0, vp9LevelFor(codedWidth, codedHeight), 8);
      break;
    }
    case 'vp08':
      codec = 'vp8';
      break;
    case 'av01':
      description = payload('av1C');
      codec = av1Codec(description);
      break;
    default:
      return null; // mp4v, ProRes, encrypted entries … are not decodable here
  }
  if (!codec) return null;
  return { codec, description: description ?? undefined, codedWidth, codedHeight };
}

function u32Table(ctx, box, start, count, width) {
  const out = new Array(count * width);
  let at = start;
  for (let i = 0; i < out.length && at + 4 <= box.end; i++, at += 4) out[i] = ctx.dv.getUint32(at);
  return out;
}

/** Samples of a non-fragmented track, in media timescale units. */
function sampleTable(ctx, stbl) {
  const get = (t) => child(ctx, stbl, t);
  const stsz = get('stsz');
  const stz2 = get('stz2');
  let sizes;
  if (stsz) {
    const fixed = ctx.dv.getUint32(stsz.body + 4);
    const count = ctx.dv.getUint32(stsz.body + 8);
    sizes = fixed ? new Array(count).fill(fixed) : u32Table(ctx, stsz, stsz.body + 12, count, 1);
  } else if (stz2) {
    const field = ctx.bytes[stz2.body + 7];
    const count = ctx.dv.getUint32(stz2.body + 8);
    sizes = new Array(count);
    const at = stz2.body + 12;
    for (let i = 0; i < count; i++) {
      if (field === 16) sizes[i] = ctx.dv.getUint16(at + i * 2);
      else if (field === 8) sizes[i] = ctx.bytes[at + i];
      else sizes[i] = (ctx.bytes[at + (i >> 1)] >> ((i & 1) ? 0 : 4)) & 15;
    }
  } else {
    return [];
  }
  const n = sizes.length;
  if (!n) return [];

  // Offsets: chunks hold runs of consecutive samples.
  const stco = get('stco');
  const co64 = get('co64');
  let chunks = [];
  if (stco) chunks = u32Table(ctx, stco, stco.body + 8, ctx.dv.getUint32(stco.body + 4), 1);
  else if (co64) {
    const count = ctx.dv.getUint32(co64.body + 4);
    for (let i = 0; i < count; i++) chunks.push(Number(ctx.dv.getBigUint64(co64.body + 8 + i * 8)));
  }
  const stsc = get('stsc');
  const runs = stsc ? u32Table(ctx, stsc, stsc.body + 8, ctx.dv.getUint32(stsc.body + 4), 3) : [1, n, 1];
  const offsets = new Array(n);
  let s = 0;
  for (let r = 0; r < runs.length && s < n; r += 3) {
    const first = runs[r] - 1;
    const last = r + 3 < runs.length ? runs[r + 3] - 1 : chunks.length;
    const per = runs[r + 1];
    for (let c = first; c < last && s < n; c++) {
      let at = chunks[c];
      for (let k = 0; k < per && s < n; k++, s++) {
        offsets[s] = at;
        at += sizes[s];
      }
    }
  }

  // Decode times, then composition offsets.
  const dts = new Array(n);
  const durations = new Array(n);
  const stts = get('stts');
  let t = 0;
  s = 0;
  if (stts) {
    const count = ctx.dv.getUint32(stts.body + 4);
    for (let e = 0, at = stts.body + 8; e < count && s < n; e++, at += 8) {
      const times = ctx.dv.getUint32(at);
      const delta = ctx.dv.getUint32(at + 4);
      for (let k = 0; k < times && s < n; k++, s++) {
        dts[s] = t;
        durations[s] = delta;
        t += delta;
      }
    }
  }
  for (; s < n; s++) { dts[s] = t; durations[s] = 0; }
  const cto = new Array(n).fill(0);
  const ctts = get('ctts');
  if (ctts) {
    const count = ctx.dv.getUint32(ctts.body + 4);
    s = 0;
    // Version 0 is unsigned on paper, but writers put negative offsets there too.
    for (let e = 0, at = ctts.body + 8; e < count && s < n; e++, at += 8) {
      const times = ctx.dv.getUint32(at);
      const offset = ctx.dv.getInt32(at + 4);
      for (let k = 0; k < times && s < n; k++, s++) cto[s] = offset;
    }
  }
  const stss = get('stss');
  let keys = null;
  if (stss) {
    keys = new Set(u32Table(ctx, stss, stss.body + 8, ctx.dv.getUint32(stss.body + 4), 1));
  }
  const samples = new Array(n);
  for (let i = 0; i < n; i++) {
    samples[i] = { offset: offsets[i] ?? 0, size: sizes[i], dts: dts[i], cts: dts[i] + cto[i], duration: durations[i], key: keys ? keys.has(i + 1) : true };
  }
  return samples;
}

// ---------- fragmented files ----------

function trackDefaults(ctx, moov, trackId) {
  for (const trex of childrenOf(ctx, path(ctx, moov, 'mvex') ?? { body: 0, end: 0 })) {
    if (trex.type !== 'trex' || ctx.dv.getUint32(trex.body + 4) !== trackId) continue;
    return { duration: ctx.dv.getUint32(trex.body + 12), size: ctx.dv.getUint32(trex.body + 16), flags: ctx.dv.getUint32(trex.body + 20) };
  }
  return { duration: 0, size: 0, flags: 0 };
}

/** Appends the samples of one moof (in media timescale units) and returns the next decode time. */
function fragmentSamples(ctx, moof, trackId, defaults, decodeTime, out) {
  let dataEnd = moof.start + ctx.base; // where the previous traf's data ended, in file terms
  for (const traf of childrenOf(ctx, moof)) {
    if (traf.type !== 'traf') continue;
    const parts = childrenOf(ctx, traf);
    const tfhd = parts.find((b) => b.type === 'tfhd');
    if (!tfhd || ctx.dv.getUint32(tfhd.body + 4) !== trackId) continue;
    const tf = ctx.dv.getUint32(tfhd.body) & 0xffffff;
    let at = tfhd.body + 8;
    let base = (tf & 0x20000) ? moof.start + ctx.base : dataEnd;
    if (tf & 0x1) { base = Number(ctx.dv.getBigUint64(at)); at += 8; }
    if (tf & 0x2) at += 4;
    let defDuration = defaults.duration;
    let defSize = defaults.size;
    let defFlags = defaults.flags;
    if (tf & 0x8) { defDuration = ctx.dv.getUint32(at); at += 4; }
    if (tf & 0x10) { defSize = ctx.dv.getUint32(at); at += 4; }
    if (tf & 0x20) { defFlags = ctx.dv.getUint32(at); at += 4; }
    const tfdt = parts.find((b) => b.type === 'tfdt');
    if (tfdt) decodeTime = ctx.bytes[tfdt.body] === 1 ? Number(ctx.dv.getBigUint64(tfdt.body + 4)) : ctx.dv.getUint32(tfdt.body + 4);
    let cursor = base;
    for (const trun of parts) {
      if (trun.type !== 'trun') continue;
      const version = ctx.bytes[trun.body];
      const rf = ctx.dv.getUint32(trun.body) & 0xffffff;
      const count = ctx.dv.getUint32(trun.body + 4);
      let p = trun.body + 8;
      if (rf & 0x1) { cursor = base + ctx.dv.getInt32(p); p += 4; }
      let firstFlags = null;
      if (rf & 0x4) { firstFlags = ctx.dv.getUint32(p); p += 4; }
      for (let i = 0; i < count && p <= trun.end; i++) {
        const duration = (rf & 0x100) ? ctx.dv.getUint32((p += 4) - 4) : defDuration;
        const size = (rf & 0x200) ? ctx.dv.getUint32((p += 4) - 4) : defSize;
        let flags = (rf & 0x400) ? ctx.dv.getUint32((p += 4) - 4) : defFlags;
        if (i === 0 && firstFlags !== null) flags = firstFlags;
        let cto = 0;
        if (rf & 0x800) cto = version === 0 ? ctx.dv.getUint32((p += 4) - 4) | 0 : ctx.dv.getInt32((p += 4) - 4);
        out.push({ offset: cursor, size, dts: decodeTime, cts: decodeTime + cto, duration, key: !(flags & 0x10000) });
        cursor += size;
        decodeTime += duration;
      }
    }
    dataEnd = cursor;
  }
  return decodeTime;
}

// ---------- the demuxer ----------

export async function demuxMp4(reader) {
  const top = await topLevelBoxes(reader);
  if (!top) return null;
  const moovBox = top.find((b) => b.type === 'moov');
  if (!moovBox) return null;
  const ctx = await loadBox(reader, moovBox);
  const moov = boxAt(ctx.dv, ctx.bytes, 0, ctx.bytes.length);
  if (!moov || child(ctx, moov, 'cmov')) return null; // compressed movie headers are not supported

  const trak = childrenOf(ctx, moov).find((b) => b.type === 'trak' && handlerOf(ctx, b) === 'vide');
  if (!trak) return null;
  const stbl = path(ctx, trak, 'mdia', 'minf', 'stbl');
  const stsd = stbl && child(ctx, stbl, 'stsd');
  if (!stsd) return null;
  const setup = sampleEntry(ctx, stsd);
  if (!setup) return null;

  const header = trackHeader(ctx, trak);
  const movie = timescaleAndDuration(ctx, child(ctx, moov, 'mvhd'));
  const media = timescaleAndDuration(ctx, path(ctx, trak, 'mdia', 'mdhd'));
  const timescale = media.timescale || 1;

  let raw = sampleTable(ctx, stbl);
  if (!raw.length && child(ctx, moov, 'mvex')) {
    // Fragmented: samples live in the moof boxes.
    const defaults = trackDefaults(ctx, moov, header.id);
    let decodeTime = 0;
    for (const box of top) {
      if (box.type !== 'moof') continue;
      const frag = await loadBox(reader, box);
      const moof = boxAt(frag.dv, frag.bytes, 0, frag.bytes.length);
      if (moof) decodeTime = fragmentSamples(frag, moof, header.id, defaults, decodeTime, raw);
    }
  }
  if (!raw.length) return null;

  // Edit list: an initial empty edit delays the track; the first real edit says where media starts.
  let delay = 0;
  let mediaStart = 0;
  let edited = 0;
  const edits = editList(ctx, trak);
  if (edits && movie.timescale) {
    let started = false;
    for (const e of edits) {
      if (e.mediaTime === -1) {
        if (!started) delay += e.duration / movie.timescale;
      } else if (!started) {
        mediaStart = e.mediaTime;
        started = true;
      }
      edited += e.duration / movie.timescale;
    }
  }
  const sec = (t) => (t - mediaStart) / timescale + delay;
  const samples = raw.map((s) => ({ offset: s.offset, size: s.size, dts: sec(s.dts), cts: sec(s.cts), duration: s.duration / timescale, key: s.key }));

  let end = 0;
  for (const s of samples) end = Math.max(end, s.cts + s.duration);
  const duration = edited > 0 ? edited : (media.duration ? media.duration / timescale + delay : end);

  return {
    container: 'mp4',
    codec: setup.codec,
    description: setup.description,
    codedWidth: setup.codedWidth,
    codedHeight: setup.codedHeight,
    width: header.width || setup.codedWidth,
    height: header.height || setup.codedHeight,
    timescale,
    precision: 1 / timescale,
    duration,
    samples,
  };
}
