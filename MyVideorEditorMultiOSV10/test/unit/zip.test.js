import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, unzip, zipStore } from '../../src/domain/zip.js';

const enc = new TextEncoder();

test('crc32 matches the standard check value', () => {
  assert.equal(crc32(enc.encode('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array(0)), 0);
});

test('a stored zip reads back byte for byte, with UTF-8 names', async () => {
  const big = new Uint8Array(300000).map((_, i) => (i * 31) & 0xff);
  const files = [
    { name: 'project.myvideo', bytes: enc.encode('{"format":"myvideoeditor"}') },
    { name: 'media/m1-영상.mp4', bytes: big },
    { name: 'media/empty.txt', bytes: new Uint8Array(0) },
  ];
  const zip = zipStore(files, { date: new Date(2026, 11, 15, 10, 30, 0) });
  assert.equal(new DataView(zip.buffer).getUint32(0, true), 0x04034b50);
  const back = await unzip(zip);
  assert.deepEqual([...back.keys()], files.map((f) => f.name));
  for (const f of files) assert.deepEqual(back.get(f.name), f.bytes);
});

test('a damaged zip is refused', async () => {
  const zip = zipStore([{ name: 'a.txt', bytes: enc.encode('hello') }]);
  zip[30 + 5] ^= 0xff; // a byte of the data
  await assert.rejects(unzip(zip), /checksum/);
  await assert.rejects(unzip(enc.encode('not a zip at all, just text')), /not a package/);
});

test('deflated entries (made by other zip tools) are read', async () => {
  const text = 'MyVideoEditor '.repeat(200);
  const raw = new Uint8Array(await new Response(new Blob([enc.encode(text)]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  // A one-entry zip by hand: the stored one, then the data and method swapped for the deflated data.
  const stored = zipStore([{ name: 't.txt', bytes: enc.encode(text) }]);
  const name = enc.encode('t.txt');
  const local = new Uint8Array(30 + name.length + raw.length);
  local.set(stored.subarray(0, 30 + name.length));
  const lv = new DataView(local.buffer);
  lv.setUint16(8, 8, true);
  lv.setUint32(18, raw.length, true);
  local.set(raw, 30 + name.length);
  const central = new Uint8Array(46 + name.length);
  central.set(stored.subarray(30 + name.length + text.length, 30 + name.length + text.length + 46 + name.length));
  const cv = new DataView(central.buffer);
  cv.setUint16(10, 8, true);
  cv.setUint32(20, raw.length, true);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, 1, true); ev.setUint16(10, 1, true);
  ev.setUint32(12, central.length, true); ev.setUint32(16, local.length, true);
  const zip = new Uint8Array([...local, ...central, ...end]);
  const back = await unzip(zip);
  assert.equal(new TextDecoder().decode(back.get('t.txt')), text);
});
