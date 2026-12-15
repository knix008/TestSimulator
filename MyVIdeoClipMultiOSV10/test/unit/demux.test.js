import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demuxMp4, avcCodec, hevcCodec, av1Codec, vp9Codec } from '../../src/media/demux-mp4.js';
import { demuxWebm, readVint, vp9FrameInfo } from '../../src/media/demux-webm.js';
import { demux, detectContainer, memoryReader, pickFrame, ReorderBuffer } from '../../src/media/frames.js';

// The sample files are read through node:fs under Node; the browser page that also runs these tests
// fetches the whole file and reads it from memory (the samples are a few MB at most).
const NODE = Boolean(globalThis.process?.versions?.node);
const MEDIA = new URL('../../samples/media/', import.meta.url);

async function withFile(name, fn) {
  if (!NODE) {
    const all = new Uint8Array(await (await fetch(new URL(name, MEDIA))).arrayBuffer());
    const reader = {
      size: all.length,
      reads: 0,
      async read(offset, length) { this.reads++; return all.slice(offset, Math.min(all.length, offset + length)); },
    };
    return fn(reader);
  }
  const { open } = await import('node:fs/promises');
  const handle = await open(new URL(name, MEDIA));
  try {
    const size = (await handle.stat()).size;
    const reader = {
      size,
      reads: 0,
      async read(offset, length) {
        this.reads++;
        const bytes = new Uint8Array(Math.max(0, Math.min(length, size - offset)));
        const { bytesRead } = await handle.read(bytes, 0, bytes.length, offset);
        return bytes.subarray(0, bytesRead);
      },
    };
    return await fn(reader);
  } finally {
    await handle.close();
  }
}

// What the files hold (the first video stream), as a media prober reports it.
const FILES = [
  { name: 'h264-aac-720p30.mp4', codec: 'avc1.64001f', width: 1280, height: 720, frames: 240, keys: 1, last: 7.966667, duration: 8 },
  { name: 'h264-aac-1080p60.mp4', codec: 'avc1.64002a', width: 1920, height: 1080, frames: 300, keys: 2, last: 4.983333, duration: 5 },
  { name: 'h264-vertical-9x16.mp4', codec: 'avc1.64001f', width: 720, height: 1280, frames: 180, keys: 2, last: 5.966667, duration: 6 },
  { name: 'hevc-aac-720p25.mp4', codec: 'hvc1.1.6.L93', width: 1280, height: 720, frames: 150, keys: 1, last: 5.96, duration: 6 },
  { name: 'vp9-opus-720p30.webm', codec: 'vp09.01.', width: 1280, height: 720, frames: 180, keys: 2, last: 5.967 },
  { name: 'vp8-vorbis-360p30.webm', codec: 'vp8', width: 640, height: 360, frames: 180, keys: 2, last: 5.967 },
  { name: 'av1-opus-360p24.webm', codec: 'av01.0.', width: 640, height: 360, frames: 96, keys: 1, last: 3.958 },
  { name: 'av1-silent-360p24.mp4', codec: 'av01.0.01M.08', width: 640, height: 360, frames: 96, keys: 1, last: 3.958333, duration: 4 },
  { name: 'greenscreen-h264.mp4', codec: 'avc1.64001f', width: 1280, height: 720, frames: 180, keys: 1, last: 5.966667, duration: 6 },
  { name: 'vp9-alpha-overlay.webm', codec: 'vp09.00.', width: 640, height: 360, frames: 120, keys: 1, last: 3.967 },
  { name: 'h264-aac.mov', codec: 'avc1.64001f', width: 1280, height: 720, frames: 150, keys: 1, last: 4.966667, duration: 5 },
];

for (const f of FILES) {
  test(`demux ${f.name}`, async () => {
    await withFile(f.name, async (reader) => {
      const track = await demux(reader);
      assert.ok(track, 'demuxed');
      assert.ok(track.codec.startsWith(f.codec), `codec ${track.codec} starts with ${f.codec}`);
      assert.equal(track.codedWidth, f.width);
      assert.equal(track.codedHeight, f.height);
      assert.equal(track.width, f.width);
      assert.equal(track.height, f.height);
      const s = track.samples;
      assert.equal(s.length, f.frames, 'one sample per video frame');
      assert.equal(s[0].key, true, 'starts with a key frame');
      assert.equal(s.filter((x) => x.key).length, f.keys, 'key frames');
      let bytes = 0;
      for (let i = 0; i < s.length; i++) {
        if (i > 0) assert.ok(s[i].dts > s[i - 1].dts, `dts rises at ${i}`);
        assert.ok(s[i].size > 0 && s[i].offset >= 0 && s[i].offset + s[i].size <= reader.size, `sample ${i} inside the file`);
        assert.ok(s[i].duration > 0, `sample ${i} has a duration`);
        bytes += s[i].size;
      }
      assert.ok(bytes <= reader.size, 'samples fit in the file');
      const cts = s.map((x) => x.cts).sort((a, b) => a - b);
      assert.ok(Math.abs(cts[0]) < 1e-6, 'first frame shows at 0');
      assert.ok(Math.abs(cts[cts.length - 1] - f.last) < 1e-3, `last frame at ${f.last}`);
      for (let i = 1; i < cts.length; i++) assert.ok(cts[i] > cts[i - 1], 'presentation times are distinct');
      if (f.duration) assert.ok(Math.abs(track.duration - f.duration) < 0.01, `duration ${track.duration}`);
      else assert.ok(track.duration > f.last, `duration ${track.duration}`);
      if (track.codec.startsWith('avc1') || track.codec.startsWith('hvc1')) assert.ok(track.description?.length > 4, 'has a description');
    });
  });
}

test('demux: the H.264 codec string follows the profile and level of the stream', async () => {
  // High profile is profile_idc 100; levels 3.1 and 4.2 are 31 and 42.
  for (const [name, level] of [['h264-aac-720p30.mp4', 31], ['h264-aac-1080p60.mp4', 42]]) {
    await withFile(name, async (reader) => {
      const track = await demuxMp4(reader);
      assert.equal(track.description[1], 100);
      assert.equal(track.codec, `avc1.64${track.description[2].toString(16).padStart(2, '0')}${level.toString(16)}`);
    });
  }
});

test('demux: the B-frame stream is reordered and starts at 0 after the edit list', async () => {
  await withFile('h264-aac-720p30.mp4', async (reader) => {
    const { samples } = await demuxMp4(reader);
    // Decode order I P B B …: the second sample is shown after the third and fourth.
    assert.deepEqual(samples.slice(0, 4).map((s) => Math.round(s.cts * 30)), [0, 3, 1, 2]);
    assert.ok(samples[0].dts < 0, 'decoding starts before presentation');
    assert.equal(samples[0].offset, 9920);
    assert.equal(samples[0].size, 20093);
  });
});

test('demux: the moov is found and only headers are read', async () => {
  await withFile('h264-aac-1080p60.mp4', async (reader) => {
    await demuxMp4(reader);
    assert.ok(reader.reads < 12, `${reader.reads} reads`);
  });
});

test('demux: VP9 profile 1 is read from the key frame', async () => {
  await withFile('vp9-opus-720p30.webm', async (reader) => {
    const track = await demuxWebm(reader);
    assert.equal(track.codec, 'vp09.01.31.08');
  });
});

test('demux: unsupported files give null', async () => {
  await withFile('prores-proxy.mov', async (reader) => assert.equal(await demux(reader), null));
  await withFile('mpeg4-mp3.avi', async (reader) => {
    assert.equal(detectContainer(await reader.read(0, 16)), null);
    assert.equal(await demux(reader), null);
    assert.equal(await demuxMp4(reader), null);
    assert.equal(await demuxWebm(reader), null);
  });
  await withFile('still-1080p.png', async (reader) => assert.equal(await demux(reader), null));
});

// ---------- pure parts ----------

test('detectContainer', () => {
  assert.equal(detectContainer(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f])), 'webm');
  assert.equal(detectContainer(new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70])), 'mp4');
  assert.equal(detectContainer(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x41, 0x56, 0x49, 0x20])), null);
  assert.equal(detectContainer(new Uint8Array(2)), null);
});

test('codec strings from configuration records', () => {
  assert.equal(avcCodec(new Uint8Array([1, 0x42, 0xc0, 0x1e])), 'avc1.42c01e');
  // Main profile, compatibility flags 0x60000000 (reversed: 6), level 93, progressive + frame-only.
  assert.equal(hevcCodec(new Uint8Array([1, 0x01, 0x60, 0, 0, 0, 0x90, 0, 0, 0, 0, 0, 93])), 'hvc1.1.6.L93.90');
  assert.equal(hevcCodec(new Uint8Array([1, 0x22, 0x20, 0, 0, 0, 0xb0, 0, 0, 0, 0, 0, 120]), 'hev1'), 'hev1.2.4.H120.B0');
  assert.equal(av1Codec(new Uint8Array([0x81, 0x08, 0x0c, 0])), 'av01.0.08M.08');
  assert.equal(av1Codec(new Uint8Array([0x81, 0x2d, 0xc0, 0])), 'av01.1.13H.10');
  assert.equal(vp9Codec(2, 41, 10), 'vp09.02.41.10');
});

test('EBML variable-length integers', () => {
  assert.deepEqual(readVint(new Uint8Array([0x81]), 0), { value: 1, length: 1, unknown: false });
  assert.deepEqual(readVint(new Uint8Array([0x40, 0x02]), 0), { value: 2, length: 2, unknown: false });
  assert.equal(readVint(new Uint8Array([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), 0).unknown, true);
  assert.equal(readVint(new Uint8Array([0x1f, 0x43, 0xb6, 0x75]), 0, true).value, 0x1f43b675);
  assert.equal(readVint(new Uint8Array([0]), 0), null);
});

test('VP9 key frame header', () => {
  // frame marker 10, profile 0 (low 0, high 0), show_existing 0, key frame, show, no error resilience, sync code.
  assert.deepEqual(vp9FrameInfo(new Uint8Array([0b10000010, 0x49, 0x83, 0x42, 0, 0, 0, 0])), { profile: 0, depth: 8 });
  // Profile 2 (low 0, high 1), then sync code and ten_or_twelve_bit = 0 → 10 bits.
  const p2 = [0b10010001, 0x49, 0x83, 0x42, 0b00000000, 0, 0, 0];
  assert.deepEqual(vp9FrameInfo(new Uint8Array(p2)), { profile: 2, depth: 10 });
});

test('pickFrame: the last time at or before the target', () => {
  const t = [0, 33, 67, 100];
  assert.equal(pickFrame(t, -5), 0);
  assert.equal(pickFrame(t, 0), 0);
  assert.equal(pickFrame(t, 50), 1);
  assert.equal(pickFrame(t, 67), 2);
  assert.equal(pickFrame(t, 1000), 3);
  assert.equal(pickFrame([], 1), -1);
});

const fake = (timestamp, closed) => ({ timestamp, close() { closed.push(timestamp); } });

test('ReorderBuffer: frames in any order, exact and certain answers, nothing leaks', () => {
  const closed = [];
  const buf = new ReorderBuffer();
  for (const ts of [0, 100, 33, 67]) buf.add(fake(ts, closed));
  assert.deepEqual(buf.timestamps, [0, 33, 67, 100]);
  assert.equal(buf.take(33).timestamp, 33);
  assert.deepEqual(closed, [0], 'the earlier frame is closed');
  // 50 never came out, but 67 did: 33 is gone, so nothing at or before 50 is left.
  assert.equal(buf.take(50), null);
  assert.equal(buf.take(67).timestamp, 67);
  // Not certain yet: 120 may still come.
  assert.equal(buf.take(120), null);
  assert.equal(buf.take(120, true).timestamp, 100, 'after a flush the last frame before is final');
  assert.equal(buf.size, 0);
  buf.add(fake(5, closed));
  buf.add(fake(5, closed));
  assert.equal(buf.size, 1, 'a repeated time replaces the old frame');
  buf.clear();
  assert.deepEqual(closed, [0, 5, 5]);
});

test('ReorderBuffer: prune keeps one stand-in before the target', () => {
  const closed = [];
  const buf = new ReorderBuffer();
  for (const ts of [0, 10, 20, 30, 40]) buf.add(fake(ts, closed));
  buf.prune(25);
  assert.deepEqual(buf.timestamps, [20, 30, 40]);
  assert.deepEqual(closed, [0, 10]);
  // 25 is skipped by the decoder; 30 shows it is not coming, so 20 stands in.
  assert.equal(buf.take(25).timestamp, 20);
});

test('memoryReader slices', async () => {
  const r = memoryReader(new Uint8Array([1, 2, 3, 4, 5]));
  assert.equal(r.size, 5);
  assert.deepEqual([...await r.read(1, 2)], [2, 3]);
  assert.deepEqual([...await r.read(3, 10)], [4, 5]);
});
