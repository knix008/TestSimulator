// node:assert/strict as the tests use it: assert(value), ok, equal / strictEqual (Object.is),
// notEqual, deepEqual / deepStrictEqual (prototypes, Map, Set, Date, RegExp, typed arrays), notDeepEqual,
// match, doesNotMatch, throws, doesNotThrow, rejects, doesNotReject, fail.

export class AssertionError extends Error {
  constructor({ message, actual, expected, operator }) {
    super(message);
    this.name = 'AssertionError';
    this.code = 'ERR_ASSERTION';
    Object.assign(this, { actual, expected, operator });
  }
}

function show(value) {
  if (typeof value === 'string') return JSON.stringify(value.length > 400 ? `${value.slice(0, 400)}…` : value);
  if (typeof value === 'bigint') return `${value}n`;
  if (typeof value === 'function') return `[Function ${value.name || 'anonymous'}]`;
  if (value instanceof Map) return `Map(${show([...value])})`;
  if (value instanceof Set) return `Set(${show([...value])})`;
  if (value instanceof RegExp || value instanceof Date || typeof value === 'symbol') return String(value);
  if (ArrayBuffer.isView(value)) return `${value.constructor.name}(${value.length}) [${Array.from(value.slice(0, 32)).join(', ')}${value.length > 32 ? ', …' : ''}]`;
  try {
    const text = JSON.stringify(value, (k, v) => (typeof v === 'bigint' ? `${v}n` : v === undefined ? '<undefined>' : v));
    return text === undefined ? String(value) : text.length > 800 ? `${text.slice(0, 800)}…` : text;
  } catch {
    return String(value);
  }
}

function fail(message, fallback, details) {
  if (message instanceof Error) throw message;
  throw new AssertionError({ message: message ?? fallback, ...details });
}

function isDeepEqual(a, b, seen = new Map()) {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (seen.get(a) === b) return true;
  seen.set(a, b);
  if (a instanceof Date) return Object.is(a.getTime(), b.getTime());
  if (a instanceof RegExp) return String(a) === String(b) && a.lastIndex === b.lastIndex;
  if (a instanceof Error && (a.message !== b.message || a.name !== b.name)) return false;
  if (ArrayBuffer.isView(a)) {
    if (a.byteLength !== b.byteLength) return false;
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
    return true;
  }
  if (a instanceof Map) {
    if (a.size !== b.size) return false;
    for (const [k, v] of a) if (!b.has(k) || !isDeepEqual(v, b.get(k), seen)) return false;
    return true;
  }
  if (a instanceof Set) {
    if (a.size !== b.size) return false;
    outer: for (const v of a) {
      if (b.has(v)) continue;
      if (typeof v === 'object' && v !== null) for (const w of b) if (isDeepEqual(v, w, seen)) continue outer;
      return false;
    }
    return true;
  }
  if (Array.isArray(a) && a.length !== b.length) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!Object.prototype.hasOwnProperty.call(b, k) || !isDeepEqual(a[k], b[k], seen)) return false;
  const sa = Object.getOwnPropertySymbols(a).filter((s) => Object.prototype.propertyIsEnumerable.call(a, s));
  const sb = Object.getOwnPropertySymbols(b).filter((s) => Object.prototype.propertyIsEnumerable.call(b, s));
  if (sa.length !== sb.length) return false;
  return sa.every((s) => isDeepEqual(a[s], b[s], seen));
}

/** Where two values first differ (for the failure message). */
function firstDifference(a, b, at = '') {
  if (isDeepEqual(a, b)) return null;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return `${at || '(value)'}: ${show(a)} !== ${show(b)}`;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const d = firstDifference(a[k], b[k], `${at}${Array.isArray(a) ? `[${k}]` : `.${k}`}`);
    if (d) return d;
  }
  return `${at || '(value)'}: ${show(a)} !== ${show(b)}`;
}

function matches(error, expected) {
  if (expected === undefined) return true;
  if (expected instanceof RegExp) return expected.test(String(error)) || expected.test(error?.message ?? '');
  if (typeof expected === 'function') {
    if (expected.prototype !== undefined && error instanceof expected) return true;
    if (Error.isPrototypeOf(expected) || expected === Error) return false;
    return expected.call({}, error) === true;
  }
  if (typeof expected === 'object' && expected !== null) {
    return Object.keys(expected).every((k) => (expected[k] instanceof RegExp && typeof error?.[k] === 'string' ? expected[k].test(error[k]) : isDeepEqual(error?.[k], expected[k])));
  }
  return false;
}

const assert = (value, message) => assert.ok(value, message);

Object.assign(assert, {
  AssertionError,
  ok(value, message) {
    if (!value) fail(message, `The expression evaluated to a falsy value: ${show(value)}`, { actual: value, expected: true, operator: '==' });
  },
  equal(actual, expected, message) {
    if (!Object.is(actual, expected)) fail(message, `Expected values to be strictly equal:\n  actual:   ${show(actual)}\n  expected: ${show(expected)}`, { actual, expected, operator: 'strictEqual' });
  },
  notEqual(actual, expected, message) {
    if (Object.is(actual, expected)) fail(message, `Expected "actual" to be strictly unequal to: ${show(expected)}`, { actual, expected, operator: 'notStrictEqual' });
  },
  deepEqual(actual, expected, message) {
    if (!isDeepEqual(actual, expected)) fail(message, `Expected values to be strictly deep-equal:\n  ${firstDifference(actual, expected)}\n  actual:   ${show(actual)}\n  expected: ${show(expected)}`, { actual, expected, operator: 'deepStrictEqual' });
  },
  notDeepEqual(actual, expected, message) {
    if (isDeepEqual(actual, expected)) fail(message, `Expected "actual" not to be strictly deep-equal to: ${show(expected)}`, { actual, expected, operator: 'notDeepStrictEqual' });
  },
  match(text, pattern, message) {
    if (typeof text !== 'string' || !pattern.test(text)) fail(message, `The input did not match the regular expression ${pattern}. Input:\n  ${show(text)}`, { actual: text, expected: pattern, operator: 'match' });
  },
  doesNotMatch(text, pattern, message) {
    if (typeof text !== 'string' || pattern.test(text)) fail(message, `The input was expected to not match the regular expression ${pattern}. Input:\n  ${show(text)}`, { actual: text, expected: pattern, operator: 'doesNotMatch' });
  },
  throws(fn, expected, message) {
    if (typeof expected === 'string') [expected, message] = [undefined, expected];
    try {
      fn();
    } catch (error) {
      if (!matches(error, expected)) fail(message, `The error is not the expected one: ${show(String(error?.message ?? error))} (expected ${show(expected)})`, { actual: error, expected, operator: 'throws' });
      return;
    }
    fail(message, 'Missing expected exception.', { operator: 'throws' });
  },
  doesNotThrow(fn, message) {
    try {
      fn();
    } catch (error) {
      fail(typeof message === 'string' ? message : undefined, `Got unwanted exception: ${error?.message ?? error}`, { actual: error, operator: 'doesNotThrow' });
    }
  },
  async rejects(promiseOrFn, expected, message) {
    if (typeof expected === 'string') [expected, message] = [undefined, expected];
    try {
      await (typeof promiseOrFn === 'function' ? promiseOrFn() : promiseOrFn);
    } catch (error) {
      if (!matches(error, expected)) fail(message, `The rejection is not the expected one: ${show(String(error?.message ?? error))}`, { actual: error, expected, operator: 'rejects' });
      return;
    }
    fail(message, 'Missing expected rejection.', { operator: 'rejects' });
  },
  async doesNotReject(promiseOrFn, message) {
    try {
      await (typeof promiseOrFn === 'function' ? promiseOrFn() : promiseOrFn);
    } catch (error) {
      fail(typeof message === 'string' ? message : undefined, `Got unwanted rejection: ${error?.message ?? error}`, { actual: error, operator: 'doesNotReject' });
    }
  },
  fail(message = 'Failed') {
    fail(message, 'Failed', { operator: 'fail' });
  },
});
assert.strictEqual = assert.equal;
assert.notStrictEqual = assert.notEqual;
assert.deepStrictEqual = assert.deepEqual;
assert.notDeepStrictEqual = assert.notDeepEqual;
assert.strict = assert;

export default assert;
export const { ok, equal, notEqual, deepEqual, notDeepEqual, match, doesNotMatch, throws, doesNotThrow, rejects, doesNotReject, strictEqual, notStrictEqual, deepStrictEqual, notDeepStrictEqual, strict } = assert;
