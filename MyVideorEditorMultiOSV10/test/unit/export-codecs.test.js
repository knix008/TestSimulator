import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Mp4Muxer } from '../../src/export/mp4.js';
import { WebmMuxer } from '../../src/export/webm.js';
import { GifEncoder, quantize, lzwEncode } from '../../src/export/gif.js';
import { encodeWav, audioBufferToWav } from '../../src/export/wav.js';

// ---------- helpers ----------

const ascii = (bytes, at, n) => String.fromCharCode(...bytes.subarray(at, at + n));
const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'dinf', 'edts']);

/** Walks ISO-BMFF boxes; containers get `children`. */
function walkBoxes(bytes, start = 0, end = bytes.length) {
  const dv = view(bytes);
  const boxes = [];
  let at = start;
  while (at < end) {
    let size = dv.getUint32(at);
    const type = ascii(bytes, at + 4, 4);
    let header = 8;
    if (size === 1) {
      size = Number(dv.getBigUint64(at + 8));
      header = 16;
    }
    assert.ok(size >= header && at + size <= end, `bad box ${type} size ${size}`);
    const node = { type, start: at, body: at + header, end: at + size };
    if (CONTAINERS.has(type)) node.children = walkBoxes(bytes, node.body, node.end);
    boxes.push(node);
    at += size;
  }
  return boxes;
}

const child = (node, type) => node.children.find((c) => c.type === type);
const path = (node, ...types) => types.reduce((n, t) => child(n, t), node);

function fullBoxTable(bytes, node, width) {
  const dv = view(bytes);
  const count = dv.getUint32(node.body + 4);
  const values = [];
  for (let i = 0; i < count * width; i++) values.push(dv.getUint32(node.body + 8 + i * 4));
  return values;
}

function sampleOffsets(bytes, stbl) {
  const dv = view(bytes);
  const stsz = child(stbl, 'stsz');
  const count = dv.getUint32(stsz.body + 8);
  const sizes = [];
  for (let i = 0; i < count; i++) sizes.push(dv.getUint32(stsz.body + 12 + i * 4));
  const stco = child(stbl, 'stco') ?? child(stbl, 'co64');
  const chunkCount = dv.getUint32(stco.body + 4);
  const chunkOffsets = [];
  for (let i = 0; i < chunkCount; i++) {
    chunkOffsets.push(stco.type === 'co64'
      ? Number(dv.getBigUint64(stco.body + 8 + i * 8))
      : dv.getUint32(stco.body + 8 + i * 4));
  }
  const stsc = fullBoxTable(bytes, child(stbl, 'stsc'), 3);
  const offsets = [];
  let sample = 0;
  for (let c = 0; c < chunkCount; c++) {
    let perChunk = 0;
    for (let e = 0; e < stsc.length; e += 3) if (stsc[e] <= c + 1) perChunk = stsc[e + 1];
    let at = chunkOffsets[c];
    for (let i = 0; i < perChunk; i++) {
      offsets.push(at);
      at += sizes[sample++];
    }
  }
  return { sizes, offsets };
}

function fakeChunk(type, timestamp, duration, length, seed) {
  const data = new Uint8Array(length);
  for (let i = 0; i < length; i++) data[i] = (seed * 31 + i * 7) & 0xff;
  return { type, timestamp, duration, byteLength: length, copyTo: (out) => out.set(data), data };
}

function makeMp4(fastStart = true) {
  const mux = new Mp4Muxer({
    video: { width: 320, height: 180, codec: 'avc' },
    audio: { sampleRate: 48000, channels: 2, codec: 'aac' },
    fastStart,
  });
  const avcC = new Uint8Array([1, 0x42, 0, 0x1f, 0xff, 0xe1, 0, 4, 0x67, 0x42, 0, 0x1f, 1, 0, 2, 0x68, 0xce]);
  const video = [];
  const audio = [];
  for (let i = 0; i < 60; i++) {
    const key = i % 30 === 0;
    const { data, ...chunk } = fakeChunk(key ? 'key' : 'delta', 1000 + i * 33333, 33333, 50 + (i % 7) * 13, i);
    video.push(data);
    mux.addVideoChunk(chunk, i === 0 ? { decoderConfig: { description: avcC.buffer } } : undefined);
  }
  for (let i = 0; i < 94; i++) {
    const chunk = fakeChunk('key', 1000 + Math.round((i * 1024 * 1e6) / 48000), 21333, 20 + (i % 5), 100 + i);
    audio.push(chunk.data);
    mux.addAudioChunk({ type: chunk.type, timestamp: chunk.timestamp, duration: chunk.duration, data: chunk.data },
      i === 0 ? { decoderConfig: {} } : undefined);
  }
  return { file: mux.finalize(), video, audio };
}

// ---------- MP4 ----------

test('MP4 box tree parses back with all required boxes', () => {
  const { file } = makeMp4();
  const top = walkBoxes(file);
  assert.deepEqual(top.map((b) => b.type), ['ftyp', 'moov', 'mdat']);
  assert.equal(ascii(file, 8, 4), 'isom');
  assert.equal(ascii(file, 16, 16), 'isomiso2avc1mp41');
  const moov = top[1];
  const traks = moov.children.filter((c) => c.type === 'trak');
  assert.equal(traks.length, 2);
  for (const trak of traks) {
    const stbl = path(trak, 'mdia', 'minf', 'stbl');
    for (const type of ['stsd', 'stts', 'stsc', 'stsz', 'stco']) assert.ok(child(stbl, type), `missing ${type}`);
    assert.ok(path(trak, 'mdia', 'minf', 'dinf'));
  }
  const handler = (trak) => ascii(file, child(trak.children.find((c) => c.type === 'mdia'), 'hdlr').body + 8, 4);
  assert.deepEqual(traks.map(handler), ['vide', 'soun']);
  const stsd = child(path(traks[0], 'mdia', 'minf', 'stbl'), 'stsd');
  assert.equal(ascii(file, stsd.body + 12, 4), 'avc1');
  assert.ok(ascii(file, 0, file.length).includes('avcC'));
  const audioStsd = child(path(traks[1], 'mdia', 'minf', 'stbl'), 'stsd');
  assert.equal(ascii(file, audioStsd.body + 12, 4), 'mp4a');
  assert.ok(ascii(file, audioStsd.start, audioStsd.end - audioStsd.start).includes('esds'));
});

test('MP4 sample tables match the added chunks', () => {
  const { file, video, audio } = makeMp4();
  const traks = walkBoxes(file)[1].children.filter((c) => c.type === 'trak');
  const vstbl = path(traks[0], 'mdia', 'minf', 'stbl');
  const astbl = path(traks[1], 'mdia', 'minf', 'stbl');
  const v = sampleOffsets(file, vstbl);
  const a = sampleOffsets(file, astbl);
  assert.equal(v.sizes.length, video.length);
  assert.equal(a.sizes.length, audio.length);
  assert.deepEqual(fullBoxTable(file, child(vstbl, 'stss'), 1), [1, 31]);
  video.forEach((data, i) => assert.deepEqual(file.subarray(v.offsets[i], v.offsets[i] + v.sizes[i]), data));
  audio.forEach((data, i) => assert.deepEqual(file.subarray(a.offsets[i], a.offsets[i] + a.sizes[i]), data));
  // stts total equals the media duration in mdhd.
  const stts = fullBoxTable(file, child(vstbl, 'stts'), 2);
  let total = 0;
  for (let i = 0; i < stts.length; i += 2) total += stts[i] * stts[i + 1];
  const mdhd = child(traks[0].children.find((c) => c.type === 'mdia'), 'mdhd');
  assert.equal(view(file).getUint32(mdhd.body + 12), 90000);
  assert.equal(view(file).getUint32(mdhd.body + 16), total);
  assert.ok(Math.abs(total - 60 * 3000) <= 2);
});

test('MP4 movie duration is consistent with the tracks', () => {
  const { file } = makeMp4();
  const moov = walkBoxes(file)[1];
  const mvhd = child(moov, 'mvhd');
  const dv = view(file);
  assert.equal(dv.getUint32(mvhd.body + 12), 1000);
  const duration = dv.getUint32(mvhd.body + 16);
  assert.ok(Math.abs(duration - 2000) <= 10, `mvhd duration ${duration}`);
  for (const trak of moov.children.filter((c) => c.type === 'trak')) {
    const tkhd = child(trak, 'tkhd');
    assert.ok(dv.getUint32(tkhd.body + 20) <= duration);
  }
});

test('MP4 without fastStart puts moov after mdat and offsets still match', () => {
  const { file, video } = makeMp4(false);
  const top = walkBoxes(file);
  assert.deepEqual(top.map((b) => b.type), ['ftyp', 'mdat', 'moov']);
  const vstbl = path(top[2].children.find((c) => c.type === 'trak'), 'mdia', 'minf', 'stbl');
  const v = sampleOffsets(file, vstbl);
  video.forEach((data, i) => assert.deepEqual(file.subarray(v.offsets[i], v.offsets[i] + v.sizes[i]), data));
});

test('MP4 video-only file with optional real encoder', async () => {
  if (!globalThis.VideoEncoder || !globalThis.OffscreenCanvas) return;
  const support = await VideoEncoder.isConfigSupported({ codec: 'avc1.42001f', width: 64, height: 64 }).catch(() => null);
  if (!support?.supported) return;
  const mux = new Mp4Muxer({ video: { width: 64, height: 64, codec: 'avc' }, audio: null });
  const encoder = new VideoEncoder({ output: (chunk, meta) => mux.addVideoChunk(chunk, meta), error: (e) => { throw e; } });
  encoder.configure({ codec: 'avc1.42001f', width: 64, height: 64, avc: { format: 'avc' }, bitrate: 200000 });
  const canvas = new OffscreenCanvas(64, 64);
  const ctx = canvas.getContext('2d');
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = `rgb(${i * 80}, 40, 90)`;
    ctx.fillRect(0, 0, 64, 64);
    const frame = new VideoFrame(canvas, { timestamp: i * 33333, duration: 33333 });
    encoder.encode(frame, { keyFrame: i === 0 });
    frame.close();
  }
  await encoder.flush();
  encoder.close();
  const top = walkBoxes(mux.finalize());
  assert.deepEqual(top.map((b) => b.type), ['ftyp', 'moov', 'mdat']);
});

// ---------- WebM ----------

function readVint(bytes, at, keepMarker) {
  const first = bytes[at];
  let length = 1;
  while (length <= 8 && !(first & (0x80 >> (length - 1)))) length++;
  let value = keepMarker ? first : first & (0xff >> length);
  for (let i = 1; i < length; i++) value = value * 256 + bytes[at + i];
  return { value, length };
}

const MASTER = new Set([0x1a45dfa3, 0xb7, 0x18538067, 0x1f43b675, 0x1654ae6b, 0xae, 0x1c53bb6b, 0xbb, 0x114d9b74]);

function walkEbml(bytes, start, end, out = []) {
  let at = start;
  while (at < end) {
    const id = readVint(bytes, at, true);
    const size = readVint(bytes, at + id.length, false);
    const body = at + id.length + size.length;
    const node = { id: id.value, body, end: body + size.value };
    out.push(node);
    if (MASTER.has(id.value)) walkEbml(bytes, body, node.end, out);
    at = node.end;
  }
  return out;
}

test('WebM header, tracks, clusters and blocks', () => {
  const mux = new WebmMuxer({
    video: { width: 320, height: 180, codec: 'V_VP9', frameRate: 30 },
    audio: { sampleRate: 48000, channels: 2, codec: 'A_OPUS' },
  });
  let keys = 0;
  for (let i = 0; i < 200; i++) {
    const key = i % 60 === 0;
    if (key) keys++;
    const { data, type, timestamp, duration } = fakeChunk(key ? 'key' : 'delta', 5000 + i * 33333, 33333, 40, i);
    mux.addVideoChunk({ data, type, timestamp, duration });
  }
  for (let i = 0; i < 330; i++) mux.addAudioChunk(fakeChunk('key', 5000 + i * 20000, 20000, 12, i));
  const file = mux.finalize();
  assert.deepEqual([...file.subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3]);
  const nodes = walkEbml(file, 0, file.length);
  const docType = nodes.find((n) => n.id === 0x4282);
  assert.equal(ascii(file, docType.body, docType.end - docType.body), 'webm');
  const segment = nodes.find((n) => n.id === 0x18538067);
  assert.equal(segment.end, file.length);
  const blocks = nodes.filter((n) => n.id === 0xa3);
  assert.equal(blocks.length, 530);
  const videoBlocks = blocks.filter((n) => file[n.body] === 0x81);
  assert.equal(videoBlocks.length, 200);
  assert.equal(videoBlocks.filter((n) => file[n.body + 3] & 0x80).length, keys);
  const clusters = nodes.filter((n) => n.id === 0x1f43b675);
  assert.ok(clusters.length >= keys, `clusters ${clusters.length}`);
  assert.equal(nodes.filter((n) => n.id === 0xbb).length, keys);
  // Every cue points at a cluster.
  for (const cue of nodes.filter((n) => n.id === 0xf1)) {
    let pos = 0;
    for (let i = cue.body; i < cue.end; i++) pos = pos * 256 + file[i];
    assert.deepEqual([...file.subarray(segment.body + pos, segment.body + pos + 4)], [0x1f, 0x43, 0xb6, 0x75]);
  }
  // Relative timecodes stay within a cluster and are non-negative.
  for (const block of blocks) {
    const rel = view(file).getInt16(block.body + 1);
    assert.ok(rel >= 0 && rel < 5000);
  }
  assert.ok(ascii(file, 0, file.length).includes('OpusHead'));
});

// ---------- GIF ----------

function lzwDecode(data, minCodeSize, pixelCount) {
  const clear = 1 << minCodeSize;
  const end = clear + 1;
  let size = minCodeSize + 1;
  let dict = [];
  const resetDict = () => {
    dict = [];
    for (let i = 0; i < clear; i++) dict.push([i]);
    dict.push(null, null);
    size = minCodeSize + 1;
  };
  resetDict();
  const out = [];
  let bit = 0;
  let prev = null;
  const read = () => {
    let code = 0;
    for (let i = 0; i < size; i++, bit++) code |= ((data[bit >> 3] >> (bit & 7)) & 1) << i;
    return code;
  };
  while (bit + size <= data.length * 8) {
    const code = read();
    if (code === clear) { resetDict(); prev = null; continue; }
    if (code === end) break;
    let entry;
    if (code < dict.length && dict[code]) entry = dict[code];
    else if (code === dict.length && prev) entry = [...prev, prev[0]];
    else throw new Error(`bad code ${code}`);
    out.push(...entry);
    if (prev && dict.length < 4096) dict.push([...prev, entry[0]]);
    if (dict.length === 1 << size && size < 12) size++;
    prev = entry;
  }
  assert.equal(out.length, pixelCount);
  return out;
}

function unblock(bytes, at) {
  const parts = [];
  while (bytes[at] !== 0) {
    parts.push(...bytes.subarray(at + 1, at + 1 + bytes[at]));
    at += bytes[at] + 1;
  }
  return { data: Uint8Array.from(parts), next: at + 1 };
}

function randomFrame(width, height, seed, palette) {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 2 ** 32);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const c = palette ? palette[Math.floor(rnd() * palette.length)] : [rnd() * 256, rnd() * 256, rnd() * 256];
    rgba.set([c[0], c[1], c[2], 255], i * 4);
  }
  return rgba;
}

test('GIF LZW round-trips random index streams', () => {
  for (const [seed, bits, count] of [[1, 2, 1000], [2, 8, 50000], [3, 4, 20000], [4, 8, 1]]) {
    let s = seed;
    const indices = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      s = (s * 1103515245 + 12345) >>> 0;
      indices[i] = (s >>> 16) % (1 << bits);
      if (i % 3 === 1) indices[i] = indices[i - 1];
    }
    const decoded = lzwDecode(lzwEncode(indices, Math.max(2, bits)), Math.max(2, bits), count);
    assert.deepEqual(Uint8Array.from(decoded), indices);
  }
});

test('GIF file structure and frame data decode back', () => {
  const width = 40;
  const height = 30;
  const enc = new GifEncoder({ width, height, loop: 0 });
  const colors = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [9, 9, 9], [200, 100, 50]];
  const frames = [randomFrame(width, height, 7, colors), randomFrame(width, height, 8, colors), randomFrame(width, height, 9)];
  frames.forEach((f) => enc.addFrame(f, 40));
  const gif = enc.finish();
  assert.equal(ascii(gif, 0, 6), 'GIF89a');
  assert.equal(view(gif).getUint16(6, true), width);
  assert.equal(view(gif).getUint16(8, true), height);
  assert.equal(gif[gif.length - 1], 0x3b);
  assert.equal(ascii(gif, 16, 11), 'NETSCAPE2.0');
  let at = 13 + 19;
  for (let f = 0; f < frames.length; f++) {
    assert.deepEqual([gif[at], gif[at + 1]], [0x21, 0xf9]);
    assert.equal(view(gif).getUint16(at + 4, true), 4);
    assert.equal((gif[at + 3] >> 2) & 7, 1);
    at += 8;
    assert.equal(gif[at], 0x2c);
    const packed = gif[at + 9];
    const tableSize = 1 << ((packed & 7) + 1);
    const palette = gif.subarray(at + 10, at + 10 + tableSize * 3);
    at += 10 + tableSize * 3;
    const minCodeSize = gif[at];
    const { data, next } = unblock(gif, at + 1);
    at = next;
    const indices = lzwDecode(data, minCodeSize, width * height);
    if (f < 2) {
      // Few colors: the palette is exact.
      for (let i = 0; i < width * height; i++) {
        const k = indices[i] * 3;
        assert.deepEqual([palette[k], palette[k + 1], palette[k + 2]], [...frames[f].subarray(i * 4, i * 4 + 3)]);
      }
    }
  }
  assert.equal(at, gif.length - 1);
});

test('quantize limits the palette and keeps exact colors', () => {
  const noisy = randomFrame(64, 64, 11);
  for (const max of [256, 16, 2]) {
    const { palette, indices } = quantize(noisy, max);
    const size = palette.length / 3;
    assert.ok(size <= Math.max(2, max) && (size & (size - 1)) === 0);
    assert.ok(indices.every((i) => i < size));
  }
  const dithered = quantize(noisy, 8, { dither: true, width: 64 });
  assert.ok(dithered.palette.length / 3 <= 8);

  const colors = Array.from({ length: 200 }, (_, i) => [i, 255 - i, (i * 7) & 255]);
  const exact = randomFrame(50, 50, 12, colors);
  const { palette, indices } = quantize(exact, 256);
  assert.equal(palette.length, 256 * 3);
  for (let i = 0; i < 2500; i++) {
    const k = indices[i] * 3;
    assert.deepEqual([palette[k], palette[k + 1], palette[k + 2]], [...exact.subarray(i * 4, i * 4 + 3)]);
  }
});

test('GIF encodes 300 frames of 480x270 quickly', () => {
  const frame = randomFrame(480, 270, 5);
  const enc = new GifEncoder({ width: 480, height: 270, loop: -1 });
  const t0 = Date.now();
  for (let i = 0; i < 20; i++) enc.addFrame(frame, 33);
  const perFrame = (Date.now() - t0) / 20;
  assert.ok(perFrame * 300 < 60000, `${perFrame} ms per frame`);
  assert.ok(!ascii(enc.finish(), 0, 200).includes('NETSCAPE'));
});

// ---------- WAV ----------

test('WAV header fields, data size and clamping', () => {
  const left = new Float32Array([0, 1.5, -1.5, 0.5]);
  const right = new Float32Array([1, -1, 0, -0.5]);
  const wav = encodeWav([left, right], 44100);
  const dv = view(wav);
  assert.equal(ascii(wav, 0, 4), 'RIFF');
  assert.equal(dv.getUint32(4, true), wav.length - 8);
  assert.equal(ascii(wav, 8, 8), 'WAVEfmt ');
  assert.equal(dv.getUint32(16, true), 16);
  assert.equal(dv.getUint16(20, true), 1);
  assert.equal(dv.getUint16(22, true), 2);
  assert.equal(dv.getUint32(24, true), 44100);
  assert.equal(dv.getUint32(28, true), 44100 * 4);
  assert.equal(dv.getUint16(32, true), 4);
  assert.equal(dv.getUint16(34, true), 16);
  assert.equal(ascii(wav, 36, 4), 'data');
  assert.equal(dv.getUint32(40, true), 16);
  assert.equal(wav.length, 44 + 16);
  const samples = [];
  for (let i = 0; i < 8; i++) samples.push(dv.getInt16(44 + i * 2, true));
  assert.deepEqual(samples, [0, 32767, 32767, -32768, -32768, 0, 16384, -16384]);
});

test('WAV 24-bit and 32-bit float variants', () => {
  const data = new Float32Array([0.25, -2, 1]);
  const w24 = encodeWav([data], 8000, { bits: 24 });
  assert.equal(view(w24).getUint32(40, true), 9);
  assert.deepEqual([...w24.subarray(47, 50)], [0x00, 0x00, 0x80]);
  const w32 = encodeWav([data], 8000, { bits: 32 });
  const dv = view(w32);
  assert.equal(dv.getUint16(20, true), 3);
  assert.equal(dv.getUint32(dv.getUint32(16, true) + 20 + 12 + 4, true), 12);
  assert.equal(dv.getFloat32(w32.length - 12, true), 0.25);
  const viaBuffer = audioBufferToWav({ numberOfChannels: 1, sampleRate: 8000, getChannelData: () => data }, { bits: 24 });
  assert.deepEqual(viaBuffer, w24);
});
