// The hex editor's view of a big file (src/domain/pagedbytes.js) against a plain array.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PAGE, PagedBytes } from '../src/domain/pagedbytes.js';

function file(size) {
  let bytes = Uint8Array.from({ length: size }, (_, i) => i % 251);
  const calls = [];
  const status = () => ({ size: bytes.length, dirty: true });
  const call = async (command, args) => {
    calls.push(command);
    await null;
    if (command === 'large_bytes') return bytes.slice(args.at, args.at + args.len).buffer;
    if (command === 'large_edit_bytes') { bytes = Uint8Array.from([...bytes.slice(0, args.at), ...args.data, ...bytes.slice(args.at + args.len)]); return { status: status() }; }
    throw new Error(command);
  };
  let loads = 0;
  const paged = new PagedBytes({ id: 1, status: { size, dirty: false }, call, encode: (b) => [...b], onLoad: () => { loads += 1; } });
  return { paged, calls, real: () => bytes, loads: () => loads };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

test('bytes come page by page, only when asked for', async () => {
  const f = file(PAGE * 5 + 10);
  assert.equal(f.paged.get(PAGE * 3 + 7), undefined);
  f.paged.get(PAGE * 3 + 8);
  await settle();
  assert.equal(f.calls.length, 1);
  assert.equal(f.paged.get(PAGE * 3 + 7), (PAGE * 3 + 7) % 251);
  assert.deepEqual(await f.paged.slice(PAGE - 3, PAGE + 3), f.real().slice(PAGE - 3, PAGE + 3));
});

test('edits show at once or after the page came again, and a read on its way never brings old bytes back', async () => {
  const f = file(PAGE * 3);
  f.paged.get(5);
  await settle();
  f.paged.get(PAGE + 1); // on its way …
  f.paged.edit(PAGE + 1, PAGE + 2, Uint8Array.of(255), 1); // … while this is typed
  f.paged.edit(5, 6, Uint8Array.of(254), 2);
  assert.equal(f.paged.get(5), 254);
  await settle();
  f.paged.get(PAGE + 1);
  await settle();
  assert.equal(f.paged.get(PAGE + 1), 255);
  f.paged.edit(0, 2, new Uint8Array(0), 3);
  assert.equal(f.paged.length, PAGE * 3 - 2);
  f.paged.get(3);
  await settle();
  assert.equal(f.paged.get(3), 254);
  assert.ok(f.paged.dirty);
});
