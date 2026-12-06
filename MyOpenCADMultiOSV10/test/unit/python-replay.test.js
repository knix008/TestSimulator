// Python without stack switching (the macOS / Linux desktop versions, src/py/inline.js): the real Python
// (Pyodide from node_modules) in replay mode. A call the program answers later ends the attempt; the script
// runs again with the earlier answers replayed. These tests need no WebAssembly stack switching.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { headlessEnv, pythonSources, root } from './python-helpers.mjs';
import { createPyHost } from '../../src/py/host.js';
import { startPython, replayHostCall } from '../../src/py/runtime.js';

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`);

let py = null;
async function session() {
  if (py) return py;
  const { loadPyodide } = await import(pathToFileURL(path.join(root, 'node_modules', 'pyodide', 'pyodide.mjs')).href);
  const env = headlessEnv();
  const host = createPyHost(env);
  // Count what the program really did (a replayed answer must not run the call again).
  const counts = new Map();
  const counted = { callNow: (op, args) => { counts.set(op, (counts.get(op) ?? 0) + 1); return host.callNow(op, args); } };
  const bridge = replayHostCall(counted);
  const out = [];
  const s = await startPython(loadPyodide, {
    indexURL: `${path.join(root, 'node_modules', 'pyodide')}${path.sep}`,
    sources: pythonSources(),
    hostCall: bridge.call,
    out: (text, stream) => out.push({ text, stream }),
  });
  s.replay(bridge.take);
  py = { session: s, env, host, out, counts };
  return py;
}
const printed = async () => { const { out } = await session(); const text = out.map((o) => o.text).join('\n'); out.length = 0; return text; };
const run = async (code, options = {}) => {
  const { session: s } = await session();
  const r = await s.run(code, { filename: '<test>', ...options });
  if (!r.ok && !options.allowError) assert.fail(r.error);
  return r;
};

test('replay mode: a console script with waits (recompute, shapes) gives the right result and prints once', { timeout: 180000 }, async () => {
  const { counts } = await session();
  await run("doc = App.newDocument('Replay')", { mode: 'console' });
  await run("box = doc.addObject('Part::Box', 'ScriptBox')", { mode: 'console' });
  counts.clear();
  await run("print('before'); box.Length = 25; doc.recompute(); print('after', round(box.Shape.Volume, 6))", { mode: 'console' });
  assert.equal(await printed(), 'before\nafter 2500.0');
  // Each call reached the program once, however often the line ran again.
  assert.equal(counts.get('obj.set'), 1, 'the property was set once');
  assert.equal(counts.get('document.recompute'), 1, 'the document was recomputed once');
});

test('replay mode: the console keeps names, and a line that waits changes them once', { timeout: 180000 }, async () => {
  await run('n = 1', { mode: 'console' });
  await run('n += 1\nApp.ActiveDocument.recompute()\nn', { mode: 'console' });
  assert.equal((await printed()).trim(), '2');
});

test('replay mode: a macro with Part shapes, a loop and an error after a wait', { timeout: 180000 }, async () => {
  const { env } = await session();
  await run(`
import Part
doc = App.newDocument('Loop')
total = 0
for i in range(4):
    s = Part.makeBox(1 + i, 2, 3)
    total += s.Volume
    print('step', i)
Part.show(Part.makeCylinder(2, 5), 'Cyl')
doc.recompute()
print('total', round(total, 6))
`, { filename: 'loop.py', fresh: true });
  assert.match(await printed(), /^step 0\nstep 1\nstep 2\nstep 3\ntotal 60(\.0)?$/);
  assert.ok(env.state.active.get('Cyl'), 'Part.show made one object');
  assert.equal(env.state.active.order.length, 1, 'and only one');
  const r = await run("doc = App.ActiveDocument\ndoc.recompute()\ndoc.getObject('Nope').Length = 3\n", { filename: 'bad.py', fresh: true, allowError: true });
  assert.equal(r.ok, false);
  assert.match(r.error, /bad\.py", line 3/);
  assert.doesNotMatch(r.error, /Pending/);
});

test('replay mode: completion and an add-on command that waits', { timeout: 180000 }, async () => {
  const { session: s, env } = await session();
  await run(`
class Make:
    def Activated(self):
        d = App.ActiveDocument
        b = d.addObject('Part::Box', 'FromAddon')
        d.recompute()
        print('made', round(b.Shape.Volume, 3))
Gui.addCommand('Replay_Make', Make())
`, { fresh: true });
  const r = await s.invoke('Replay_Make');
  assert.equal(r.ok, true, r.error);
  assert.match(await printed(), /^made 1000\.0$/m);
  assert.ok(env.state.active.get('FromAddon'));
  const list = await s.complete('App.ActiveDocument.getOb');
  assert.ok(list.includes('App.ActiveDocument.getObject'), JSON.stringify(list));
});

test('replay mode: Stop during a wait ends the script; the next one runs', { timeout: 180000 }, async () => {
  const { session: s } = await session();
  const job = s.run("doc = App.ActiveDocument\nfor i in range(50):\n    doc.recompute()\n    Part.makeBox(1, 1, 1).Volume\nprint('not here')", { filename: 'long.py', fresh: true });
  // The first attempt has run up to its first wait: Stop now.
  s.stopRequested = true;
  const r = await job;
  assert.equal(r.stopped, true);
  assert.doesNotMatch(await printed(), /not here/);
  await run("print('next', 1 + 1)");
  assert.equal(await printed(), 'next 2');
});
