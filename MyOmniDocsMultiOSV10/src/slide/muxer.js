// Encoded pictures and sound put into a file: WebM and MP4, and moving pictures (GIF). Nothing here touches
// the page; the encoders' output comes in, bytes go out.

const join = (parts) => { const n = parts.reduce((s, p) => s + p.length, 0); const out = new Uint8Array(n); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const ascii = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const be = (v, n) => { const b = new Uint8Array(n); for (let i = n - 1, x = v; i >= 0; i -= 1) { b[i] = x % 256; x = Math.floor(x / 256); } return b; };

// ───────────────────────── WebM

const idBytes = (id) => be(id, id > 0xffffff ? 4 : id > 0xffff ? 3 : id > 0xff ? 2 : 1);
const size8 = (n) => { const b = be(n, 8); b[0] = 1; return b; };
const el = (id, ...body) => { const data = join(body.map((x) => (typeof x === 'number' ? uint(x) : typeof x === 'string' ? ascii(x) : x))); return join([idBytes(id), size8(data.length), data]); };
const uint = (v) => { let n = 1; while (v >= 256 ** n) n += 1; return be(v, n); };
const float = (v) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v); return b; };

/**
 * video: { codec: 'vp9'|'vp8'|'av1', width, height, chunks }, audio: { rate, channels, head, chunks } or null;
 * a chunk: { data, time (µs), duration (µs), key }. `seconds`: the whole length.
 */
export function webm(video, audio, seconds) {
  const blocks = [...video.chunks.map((c) => ({ ...c, track: 1 })), ...(audio?.chunks ?? []).map((c) => ({ ...c, track: 2, key: true }))].sort((a, b) => a.time - b.time || a.track - b.track);
  const clusters = []; let now = null;
  for (const b of blocks) {
    const ms = Math.round(b.time / 1000);
    if (!now || (b.track === 1 && b.key) || ms - now.start > 8000) { now = { start: ms, blocks: [], cue: b.track === 1 && b.key }; clusters.push(now); }
    now.blocks.push(el(0xa3, Uint8Array.of(0x80 | b.track), be((ms - now.start) & 0xffff, 2), Uint8Array.of(b.key ? 0x80 : 0), b.data));
  }
  const info = el(0x1549a966, el(0x2ad7b1, 1000000), el(0x4d80, 'MyOmniDocs'), el(0x5741, 'MyOmniDocs'), el(0x4489, float(seconds * 1000)));
  const tracks = el(0x1654ae6b,
    el(0xae, el(0xd7, 1), el(0x73c5, 1), el(0x9c, 0), el(0x86, { vp9: 'V_VP9', vp8: 'V_VP8', av1: 'V_AV1' }[video.codec]), el(0x83, 1), el(0xe0, el(0xb0, video.width), el(0xba, video.height))),
    ...(audio ? [el(0xae, el(0xd7, 2), el(0x73c5, 2), el(0x9c, 0), el(0x86, 'A_OPUS'), el(0x56aa, 6500000), el(0x56bb, 80000000), el(0x83, 2), el(0xe1, el(0xb5, float(audio.rate)), el(0x9f, audio.channels)), el(0x63a2, audio.head))] : []));
  const bodies = clusters.map((c) => el(0x1f43b675, el(0xe7, c.start), ...c.blocks));
  let at = info.length + tracks.length; const cues = [];
  clusters.forEach((c, i) => { if (c.cue) cues.push(el(0xbb, el(0xb3, c.start), el(0xb7, el(0xf7, 1), el(0xf1, at)))); at += bodies[i].length; });
  return join([el(0x1a45dfa3, el(0x4286, 1), el(0x42f7, 1), el(0x42f2, 4), el(0x42f3, 8), el(0x4282, 'webm'), el(0x4287, 4), el(0x4285, 2)), el(0x18538067, info, tracks, ...bodies, el(0x1c53bb6b, ...cues))]);
}
/** The head an Opus track carries when the encoder gives none. */
export const opusHead = (rate, channels, skip = 312) => join([ascii('OpusHead'), Uint8Array.of(1, channels), Uint8Array.of(skip & 255, skip >> 8), Uint8Array.of(rate & 255, (rate >> 8) & 255, (rate >> 16) & 255, 0), Uint8Array.of(0, 0, 0)]);

// ───────────────────────── MP4

const box = (name, ...body) => { const data = join(body); return join([be(data.length + 8, 4), ascii(name), data]); };
const full = (name, version, flags, ...body) => box(name, Uint8Array.of(version), be(flags, 3), ...body);
const zeros = (n) => new Uint8Array(n);
const MATRIX = join([be(0x10000, 4), zeros(12), be(0x10000, 4), zeros(12), be(0x40000000, 4)]);
const described = (tag, ...body) => { const d = join(body); return join([Uint8Array.of(tag, 0x80 | (d.length >> 21), 0x80 | ((d.length >> 14) & 127), 0x80 | ((d.length >> 7) & 127), d.length & 127), d]); };

/** video: { width, height, avcC, chunks }, audio: { kind: 'aac'|'opus', rate, channels, config, chunks } or null (chunks as above). */
export function mp4(video, audio, seconds) {
  const SCALE = 90000; const tracks = [];
  const deltas = (chunks, scale) => { const at = chunks.map((c) => Math.round((c.time / 1e6) * scale)); const end = Math.max((at.at(-1) ?? 0) + 1, Math.round(seconds * scale)); return at.map((v, i) => Math.max(1, (at[i + 1] ?? end) - v)); };
  tracks.push({ id: 1, scale: SCALE, chunks: video.chunks, delta: deltas(video.chunks, SCALE), handler: 'vide',
    entry: box('avc1', zeros(6), be(1, 2), zeros(16), be(video.width, 2), be(video.height, 2), be(0x480000, 4), be(0x480000, 4), zeros(4), be(1, 2), zeros(32), be(24, 2), be(0xffff, 2), box('avcC', video.avcC), box('colr', ascii('nclx'), be(1, 2), be(1, 2), be(1, 2), zeros(1))) });
  if (audio?.chunks.length) {
    const more = audio.kind === 'aac'
      ? full('esds', 0, 0, described(3, be(2, 2), zeros(1), described(4, Uint8Array.of(0x40, 0x15), zeros(3), be(192000, 4), be(160000, 4), described(5, audio.config)), described(6, Uint8Array.of(2))))
      : box('dOps', Uint8Array.of(0, audio.channels), be(312, 2), be(audio.rate, 4), zeros(3));
    const step = audio.kind === 'aac' ? 1024 : 960;
    tracks.push({ id: 2, scale: audio.rate, chunks: audio.chunks, delta: audio.chunks.map(() => step), handler: 'soun',
      entry: box(audio.kind === 'aac' ? 'mp4a' : 'Opus', zeros(6), be(1, 2), zeros(8), be(audio.channels, 2), be(16, 2), zeros(4), be(audio.rate * 65536, 4), more) });
  }
  // About a second of each track in turn.
  const runs = []; const at = tracks.map(() => 0);
  for (let t = 1; at.some((i, k) => i < tracks[k].chunks.length); t += 1) tracks.forEach((tr, k) => { const from = at[k]; while (at[k] < tr.chunks.length && tr.chunks[at[k]].time < t * 1e6) at[k] += 1; if (at[k] > from) runs.push({ k, from, to: at[k] }); });
  const head = box('ftyp', ascii('isom'), be(0x200, 4), ascii('isomiso2avc1mp41'));
  const long = seconds * 1000;
  const moov = (start) => {
    let pos = start; for (const r of runs) { r.pos = pos; for (let i = r.from; i < r.to; i += 1) pos += tracks[r.k].chunks[i].data.length; }
    return box('moov', full('mvhd', 0, 0, zeros(8), be(1000, 4), be(Math.round(long), 4), be(0x10000, 4), be(0x100, 2), zeros(10), MATRIX, zeros(24), be(tracks.length + 1, 4)), ...tracks.map((tr, k) => {
      const mine = runs.filter((r) => r.k === k);
      const times = []; for (const d of tr.delta) { const last = times[times.length - 1]; if (last?.[1] === d) last[0] += 1; else times.push([1, d]); }
      const groups = []; mine.forEach((r, i) => { const n = r.to - r.from; if (groups.at(-1)?.[1] !== n) groups.push([i + 1, n]); });
      const length = tr.delta.reduce((a, d) => a + d, 0); const keys = tr.chunks.map((c, i) => (c.key ? i + 1 : 0)).filter(Boolean);
      const table = box('stbl', full('stsd', 0, 0, be(1, 4), tr.entry),
        full('stts', 0, 0, be(times.length, 4), ...times.map(([n, d]) => join([be(n, 4), be(d, 4)]))),
        ...(tr.handler === 'vide' ? [full('stss', 0, 0, be(keys.length, 4), ...keys.map((i) => be(i, 4)))] : []),
        full('stsc', 0, 0, be(groups.length, 4), ...groups.map(([i, n]) => join([be(i, 4), be(n, 4), be(1, 4)]))),
        full('stsz', 0, 0, zeros(4), be(tr.chunks.length, 4), ...tr.chunks.map((c) => be(c.data.length, 4))),
        full('co64', 0, 0, be(mine.length, 4), ...mine.map((r) => be(r.pos, 8))));
      const video0 = tr.handler === 'vide';
      return box('trak',
        full('tkhd', 0, 3, zeros(8), be(tr.id, 4), zeros(4), be(Math.round((length / tr.scale) * 1000), 4), zeros(8), zeros(4), be(video0 ? 0 : 0x100, 2), zeros(2), MATRIX, be(video0 ? video.width * 65536 : 0, 4), be(video0 ? video.height * 65536 : 0, 4)),
        box('mdia', full('mdhd', 0, 0, zeros(8), be(tr.scale, 4), be(length, 4), be(0x55c4, 2), zeros(2)), full('hdlr', 0, 0, zeros(4), ascii(tr.handler), zeros(12), zeros(1)),
          box('minf', video0 ? full('vmhd', 0, 1, zeros(8)) : full('smhd', 0, 0, zeros(4)), box('dinf', full('dref', 0, 0, be(1, 4), full('url ', 0, 1))), table)));
    }));
  };
  const size = moov(0).length;
  const data = runs.flatMap((r) => tracks[r.k].chunks.slice(r.from, r.to).map((c) => c.data));
  const body = data.reduce((n, d) => n + d.length, 0);
  return join([head, moov(head.length + size + 16), join([be(1, 4), ascii('mdat'), be(body + 16, 8)]), ...data]);
}

// ───────────────────────── GIF

/** 255 colours for a picture's pixels (RGBA), by halving the box that spreads most. */
function palette(px) {
  const count = new Map();
  for (let i = 0; i < px.length; i += 4) { const k = ((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3); const c = count.get(k); if (c) { c[3] += 1; c[4] += px[i]; c[5] += px[i + 1]; c[6] += px[i + 2]; } else count.set(k, [px[i], px[i + 1], px[i + 2], 1, px[i], px[i + 1], px[i + 2]]); }
  const spread = (list) => { let best = [0, 0]; for (let c = 0; c < 3; c += 1) { let lo = 255; let hi = 0; for (const x of list) { if (x[c] < lo) lo = x[c]; if (x[c] > hi) hi = x[c]; } if (hi - lo > best[0]) best = [hi - lo, c]; } return best; };
  const boxes = [{ list: [...count.values()] }]; boxes[0].by = spread(boxes[0].list);
  while (boxes.length < 255) {
    let pick = null; for (const b of boxes) if (b.list.length > 1 && b.by[0] > 0 && (!pick || b.by[0] * Math.log2(b.list.length + 1) > pick.by[0] * Math.log2(pick.list.length + 1))) pick = b;
    if (!pick) break;
    const c = pick.by[1]; pick.list.sort((p, q) => p[c] - q[c]);
    const half = pick.list.reduce((s, x) => s + x[3], 0) / 2; let s = 0; let i = 0; while (i < pick.list.length - 1 && s < half) { s += pick.list[i][3]; i += 1; }
    const other = { list: pick.list.splice(Math.max(1, i)) }; pick.by = spread(pick.list); other.by = spread(other.list); boxes.push(other);
  }
  return boxes.map(({ list }) => { let [n, r, g, b] = [0, 0, 0, 0]; for (const x of list) { n += x[3]; r += x[4]; g += x[5]; b += x[6]; } return [Math.round(r / n), Math.round(g / n), Math.round(b / n)]; });
}
function lzw(pixels, bits) {
  const out = []; let cur = 0; let have = 0; const clear = 1 << bits; let size = bits + 1; let next = clear + 2; let table = new Map();
  const put = (code) => { cur |= code << have; have += size; while (have >= 8) { out.push(cur & 255); cur >>>= 8; have -= 8; } };
  put(clear); let w = pixels[0];
  for (let i = 1; i < pixels.length; i += 1) {
    const k = pixels[i]; const key = (w << 8) | k; const hit = table.get(key);
    if (hit !== undefined) { w = hit; continue; }
    put(w); w = k;
    if (next < 4096) { table.set(key, next); if (next === 1 << size) size += 1; next += 1; } else { put(clear); table = new Map(); size = bits + 1; next = clear + 2; }
  }
  put(w); put(clear + 1); if (have) out.push(cur & 255);
  const blocks = []; for (let i = 0; i < out.length; i += 255) { const part = out.slice(i, i + 255); blocks.push(Uint8Array.of(part.length, ...part)); }
  return join([Uint8Array.of(bits), ...blocks, zeros(1)]);
}

/** Moving pictures: add(RGBA pixels, seconds) for each, then end() → bytes. Unchanged pixels are left out. */
export class GifMaker {
  constructor(width, height, loop = true) {
    const le = (v) => Uint8Array.of(v & 255, v >> 8);
    Object.assign(this, { width, height, le, last: null, parts: [ascii('GIF89a'), le(width), le(height), Uint8Array.of(0x70, 0, 0)] });
    if (loop) this.parts.push(Uint8Array.of(0x21, 0xff, 11), ascii('NETSCAPE2.0'), Uint8Array.of(3, 1, 0, 0, 0));
    this.debt = 0;
  }
  add(px, seconds) {
    const { width: w, height: h, le } = this;
    // Times are whole hundredths; what is cut off is added to the next picture.
    const want = seconds * 100 + this.debt; const delay = Math.max(2, Math.round(want)); this.debt = want - delay;
    let [x0, y0, x1, y1] = [0, 0, w - 1, h - 1]; const was = this.last;
    if (was) {
      [x0, y0, x1, y1] = [w, h, -1, -1];
      for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 4) if (px[i] !== was[i] || px[i + 1] !== was[i + 1] || px[i + 2] !== was[i + 2]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x1 < 0) [x0, y0, x1, y1] = [0, 0, 0, 0];
    }
    const bw = x1 - x0 + 1; const bh = y1 - y0 + 1; const part = new Uint8ClampedArray(bw * bh * 4);
    for (let y = 0; y < bh; y += 1) part.set(px.subarray(((y + y0) * w + x0) * 4, ((y + y0) * w + x0 + bw) * 4), y * bw * 4);
    const colors = palette(part); const near = new Map(); const index = new Uint8Array(bw * bh);
    for (let i = 0, p = 0; i < index.length; i += 1, p += 4) {
      if (was) { const q = ((Math.floor(i / bw) + y0) * w + x0 + (i % bw)) * 4; if (part[p] === was[q] && part[p + 1] === was[q + 1] && part[p + 2] === was[q + 2]) { index[i] = 255; continue; } }
      const key = (part[p] << 16) | (part[p + 1] << 8) | part[p + 2]; let c = near.get(key);
      if (c === undefined) { let d0 = 1e9; c = 0; for (let j = 0; j < colors.length; j += 1) { const q = colors[j]; const d = (part[p] - q[0]) ** 2 * 3 + (part[p + 1] - q[1]) ** 2 * 6 + (part[p + 2] - q[2]) ** 2; if (d < d0) { d0 = d; c = j; } } near.set(key, c); }
      index[i] = c;
    }
    const table = zeros(768); colors.forEach((c, i) => table.set(c, i * 3));
    this.parts.push(Uint8Array.of(0x21, 0xf9, 4, was ? 5 : 4), le(delay), Uint8Array.of(255, 0), Uint8Array.of(0x2c), le(x0), le(y0), le(bw), le(bh), Uint8Array.of(0x87), table, lzw(index, 8));
    this.last = px.slice();
  }
  end() { return join([...this.parts, Uint8Array.of(0x3b)]); }
}
