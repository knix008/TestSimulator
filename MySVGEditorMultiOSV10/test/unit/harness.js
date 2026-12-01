// The unit tests' harness in the page (no Node): test(name, fn) collects, run() runs them in order,
// and assert has what the tests use (node:assert/strict's names and meanings).

const tests = [];
let file = '';

/** Tests registered while a file is imported belong to that file. */
export function setFile(name) { file = name; }

export function test(name, fn) { tests.push({ file, name, fn }); }

class AssertionError extends Error {}

const show = (v) => { try { return JSON.stringify(v); } catch { return String(v); } };

function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
}

const fail = (message, fallback) => { throw new AssertionError(message ?? fallback); };

export const assert = {
  ok(value, message) { if (!value) fail(message, `expected a true value, got ${show(value)}`); },
  equal(actual, expected, message) { if (!Object.is(actual, expected)) fail(message, `expected ${show(expected)}, got ${show(actual)}`); },
  notEqual(actual, expected, message) { if (Object.is(actual, expected)) fail(message, `expected anything but ${show(expected)}`); },
  deepEqual(actual, expected, message) { if (!deepEqual(actual, expected)) fail(message, `expected ${show(expected)}, got ${show(actual)}`); },
  match(text, pattern, message) { if (!pattern.test(text)) fail(message, `${show(text)} does not match ${pattern}`); },
  doesNotMatch(text, pattern, message) { if (pattern.test(text)) fail(message, `${show(text)} matches ${pattern}`); },
  throws(fn, message) { try { fn(); } catch { return; } fail(message, 'expected an exception'); },
};

/** Runs every test; [{ file, name, ok, ms, reason }]. */
export async function run() {
  const results = [];
  for (const t of tests) {
    const start = performance.now();
    try {
      await t.fn();
      results.push({ file: t.file, name: t.name, ok: true, ms: performance.now() - start });
    } catch (error) {
      results.push({ file: t.file, name: t.name, ok: false, ms: performance.now() - start, reason: String(error?.message ?? error) });
    }
  }
  return results;
}
