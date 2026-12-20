// Files of geometry node trees on the desktop: the paths and bytes that go to the system, which is a map here.
import assert from 'node:assert/strict';
import { test } from 'node:test';

test('bakes are written beside the project and read back from there', async () => {
  const disk = new Map();
  globalThis.window = globalThis;
  globalThis.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
    if (command === 'write_base64_file') { assert.equal(args.op, 'save'); disk.set(args.path, args.data); return null; }
    if (command === 'read_base64_file') { if (!disk.has(args.path)) throw new Error('no such file'); return disk.get(args.path); }
    throw new Error(command);
  } };
  const { loadTreeFile, realPath, watchTreeFiles, writeTreeFiles } = await import('../../src/platform/treefiles.js');
  const { fileOf } = await import('../../src/core/gn/files.js');
  assert.throws(() => realPath('//bake/a.gnbake'), /Save the project first/);
  let came = 0; watchTreeFiles(() => 'C:\\work\\scene.my3d', () => { came++; });
  await writeTreeFiles([['//bake/a.gnbake', Uint8Array.of(1, 2, 250)]]);
  assert.deepEqual([...disk.keys()], ['C:\\work\\bake/a.gnbake']);
  assert.equal(fileOf('//bake/a.gnbake'), null); // asked for now, here a little later
  await new Promise((resolve) => { setTimeout(resolve, 30); });
  assert.equal(came, 1); assert.deepEqual([...fileOf('//bake/a.gnbake').bytes], [1, 2, 250]);
  await loadTreeFile('//bake/b.gnbake'); assert.match(fileOf('//bake/b.gnbake').error, /no such file/);
});
