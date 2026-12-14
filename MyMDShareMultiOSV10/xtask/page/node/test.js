// node:test's names for the tests: test / it, describe / suite, before / after (each), with the
// options skip, todo, only and timeout, and a context (t.skip, t.todo, t.test for subtests, t.name).
// Tests are collected while a file is imported; run() runs them one after another and reports each
// (a test inside describe() is "suite › test").

const tests = [];
const suites = [];
const hooks = { before: [], after: [], beforeEach: [], afterEach: [] };

class Skip extends Error {}

const parse = (name, options, fn) => {
  if (typeof name === 'function') return { name: name.name || '<anonymous>', options: {}, fn: name };
  if (typeof options === 'function') return { name: String(name), options: {}, fn: options };
  return { name: String(name), options: options ?? {}, fn: fn ?? (() => {}) };
};

const fullName = (name) => [...suites, name].join(' › ');

export function test(name, options, fn) {
  const t = parse(name, options, fn);
  tests.push({ ...t, name: fullName(t.name), hooks: { beforeEach: [...hooks.beforeEach], afterEach: [...hooks.afterEach] } });
  return Promise.resolve();
}

export function describe(name, options, fn) {
  const t = parse(name, options, fn);
  suites.push(t.name);
  try {
    if (t.options.skip || t.options.todo) {
      const before = tests.length;
      t.fn();
      for (const item of tests.slice(before)) item.options = { ...item.options, skip: t.options.skip ?? t.options.todo };
    } else t.fn();
  } finally {
    suites.pop();
  }
  return Promise.resolve();
}

export const it = test;
export const suite = describe;
export const before = (fn) => { hooks.before.push(fn); };
export const after = (fn) => { hooks.after.push(fn); };
export const beforeEach = (fn) => { hooks.beforeEach.push(fn); };
export const afterEach = (fn) => { hooks.afterEach.push(fn); };
test.skip = (name, options, fn) => test(name, { ...(typeof options === 'object' ? options : {}), skip: true }, typeof options === 'function' ? options : fn);
test.todo = (name, options, fn) => test(name, { ...(typeof options === 'object' ? options : {}), todo: true }, typeof options === 'function' ? options : fn);
test.only = test;
test.describe = describe;
test.it = it;
test.test = test;
test.before = before;
test.after = after;
test.beforeEach = beforeEach;
test.afterEach = afterEach;
describe.skip = (name, options, fn) => describe(name, { ...(typeof options === 'object' ? options : {}), skip: true }, typeof options === 'function' ? options : fn);

/** The context a test function gets. */
class Context {
  #failures = [];
  skipped = null;
  todoNote = null;

  constructor(name) {
    this.name = name;
    this.signal = new AbortController().signal;
  }

  skip(message = '') {
    this.skipped = message || 'skipped';
  }

  todo(message = '') {
    this.todoNote = `TODO${message ? `: ${message}` : ''}`;
  }

  diagnostic() {}

  plan() {}

  /** A subtest: run now; its failure fails this test (after it ends). */
  async test(name, options, fn) {
    const sub = parse(name, options, fn);
    if (sub.options.skip) return;
    const context = new Context(sub.name);
    try {
      await sub.fn(context);
    } catch (error) {
      this.#failures.push(`${sub.name}: ${error?.message ?? error}`);
    }
  }

  get failures() {
    return this.#failures;
  }
}

const withTimeout = (promise, ms, name) => (ms && Number.isFinite(ms)
  ? Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`test timed out after ${ms} ms: ${name}`)), ms))])
  : promise);

/** Runs every collected test; `report(result)` gets { name, ok, skipped, ms, error } for each. */
export async function run(report, filter = null) {
  for (const hook of hooks.before) await hook();
  for (const t of tests) {
    if (filter && !filter.test(t.name)) continue;
    const skip = t.options.skip ?? false;
    const todo = t.options.todo ?? false;
    if (skip) {
      report({ name: t.name, ok: true, skipped: typeof skip === 'string' ? skip : 'skipped', ms: 0 });
      continue;
    }
    const start = performance.now();
    const context = new Context(t.name);
    let error = null;
    try {
      for (const hook of t.hooks.beforeEach) await hook(context);
      await withTimeout(Promise.resolve().then(() => t.fn(context)), t.options.timeout, t.name);
      for (const hook of t.hooks.afterEach) await hook(context);
      if (context.failures.length) error = new Error(context.failures.join('\n'));
    } catch (thrown) {
      error = thrown instanceof Error ? thrown : new Error(String(thrown));
    }
    const ms = performance.now() - start;
    // A { todo } test is a feature not done yet: listed with its reason, never a failure.
    const todoNote = todo ? `TODO${typeof todo === 'string' ? `: ${todo}` : ''}` : context.todoNote;
    if (todoNote) report({ name: t.name, ok: true, skipped: todoNote, ms });
    else if (context.skipped && !error) report({ name: t.name, ok: true, skipped: context.skipped, ms });
    else report({ name: t.name, ok: !error, skipped: false, ms, error: error ? describeError(error) : null });
  }
  for (const hook of hooks.after) await hook();
}

/** The message of a failure and where it happened (the first stack lines in the project). */
export function describeError(error) {
  const message = String(error?.message ?? error);
  const at = String(error?.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line) && !/\/__xtask\//.test(line)).slice(0, 2).map((line) => line.trim().replace(/https?:\/\/127\.0\.0\.1:\d+\//, ''));
  return [message, ...at].join('\n');
}

export const mock = { fn: (impl = () => {}) => { const calls = []; const f = (...args) => { calls.push({ arguments: args }); return impl(...args); }; f.mock = { calls, callCount: () => calls.length }; return f; } };

export default test;
