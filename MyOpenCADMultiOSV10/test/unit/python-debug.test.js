// The macro debugger (src/py/python/_runner.py): breakpoints, step into / over / out and stop, with the real
// Python (Pyodide from node_modules). Each stop is a debug.pause call the test answers from a script of
// actions. Run both ways Python waits for the program: stack switching (the worker) and replay (no switching).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { headlessEnv, pythonSources, root, startNodePython, nodeHasJspi } from './python-helpers.mjs';
import { createPyHost } from '../../src/py/host.js';
import { startPython, replayHostCall } from '../../src/py/runtime.js';

const SRC = ['def f(a):', '    b = a * 2', '    return b', 'x = 1', 'y = f(x)', 'z = y + 1', "print('done', z)"].join('\n');

/** An env whose debug.pause answers with the next action and records the stop. */
function debugEnv() {
  const env = headlessEnv();
  env.stops = [];
  env.actions = [];
  env.debugPause = (info) => { env.stops.push({ line: info.line, where: info.where, vars: info.vars, depth: info.depth }); return { action: env.actions.shift() ?? 'continue' }; };
  return env;
}

async function cases(run, env, out) {
  // A breakpoint, into the function, out of it, then on to the end.
  env.stops.length = 0; env.actions = ['into', 'out', 'continue'];
  let r = await run(SRC, { breakpoints: [5] });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(env.stops.map((s) => s.line), [5, 2, 6]);
  assert.equal(env.stops[0].vars.x, '1');
  assert.equal(env.stops[1].where, 'f');
  assert.equal(env.stops[1].vars.a, '1');
  assert.equal(env.stops[1].depth, 2);
  assert.equal(env.stops[2].vars.y, '2');
  assert.ok(!('App' in env.stops[0].vars) && !('f' in env.stops[0].vars), 'modules and functions are left out');
  assert.match(out(), /done 3/);
  // Step over from the first line: the function's body is not entered.
  env.stops.length = 0; env.actions = ['over', 'over', 'over', 'over', 'over'];
  r = await run(SRC, { breakpoints: [], step: true });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(env.stops.map((s) => s.line), [1, 4, 5, 6, 7]);
  out();
  // Stop at a breakpoint ends the run without the rest.
  env.stops.length = 0; env.actions = ['stop'];
  r = await run(SRC, { breakpoints: [6] });
  assert.equal(r.ok, false);
  assert.equal(r.stopped, true);
  assert.doesNotMatch(out(), /done/);
  // Without debug the same source runs straight through.
  env.stops.length = 0;
  r = await run(SRC, null);
  assert.equal(r.ok, true);
  assert.equal(env.stops.length, 0);
}

test('debugger with stack switching: breakpoints, into, out, over, stop', { timeout: 180000, skip: !nodeHasJspi() && 'needs WebAssembly stack switching' }, async () => {
  const env = debugEnv();
  const { session, out } = await startNodePython(env);
  const text = () => { const t = out.map((o) => o.text).join('\n'); out.length = 0; return t; };
  await cases((code, debug) => session.run(code, { filename: 'macro.py', mode: 'exec', fresh: true, debug }), env, text);
});

test('debugger in replay mode (no stack switching): the same stops', { timeout: 180000 }, async () => {
  const { loadPyodide } = await import(pathToFileURL(path.join(root, 'node_modules', 'pyodide', 'pyodide.mjs')).href);
  const env = debugEnv();
  const host = createPyHost(env);
  const bridge = replayHostCall(host);
  const out = [];
  const s = await startPython(loadPyodide, { indexURL: `${path.join(root, 'node_modules', 'pyodide')}${path.sep}`, sources: pythonSources(), hostCall: bridge.call, out: (t) => out.push(t) });
  s.replay(bridge.take);
  // The window answers a stop later (a promise): the attempt ends and Python runs again with the answer.
  const now = env.debugPause;
  env.debugPause = (info) => Promise.resolve(now(info));
  const text = () => { const t = out.join('\n'); out.length = 0; return t; };
  await cases((code, debug) => s.run(code, { filename: 'macro.py', mode: 'exec', fresh: true, debug }), env, text);
});
