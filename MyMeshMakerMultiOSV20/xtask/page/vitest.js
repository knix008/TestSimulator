// The test functions the unit tests import from "vitest": describe / it / expect / vi, as far as they
// use them, run in a real browser page (runner.js). No test package is involved.
const tests = [];
const before = [];
const after = [];
const path = [];

export function describe(name, define) {
  path.push(name);
  define();
  path.pop();
}

export function it(name, run) { tests.push({ group: path.join(' › '), name, run }); }
it.skip = (name) => { tests.push({ group: path.join(' › '), name, run: null }); };
export const test = it;
export const beforeEach = (fn) => { before.push(fn); };
export const afterEach = (fn) => { after.push(fn); };

const show = (v) => {
  if (typeof v === 'function') return `[function ${v.name}]`;
  if (v instanceof Error) return String(v);
  try { return JSON.stringify(v)?.slice(0, 600) ?? String(v); } catch { return String(v); }
};

const plain = (v) => v && typeof v === 'object';

// `part`: what `want` does not name may be there in `got` (toMatchObject).
// As Vitest's toEqual: a key that holds undefined counts as not there.
function same(got, want, part = false) {
  if (Object.is(got, want)) return true;
  if (!plain(got) || !plain(want)) return false;
  if (Array.isArray(want) !== Array.isArray(got)) return false;
  if (want instanceof Date) return got instanceof Date && got.getTime() === want.getTime();
  if (want instanceof Set) return got instanceof Set && got.size === want.size && same([...got], [...want]);
  if (want instanceof Map) return got instanceof Map && got.size === want.size && same([...got], [...want]);
  if (Array.isArray(want) || ArrayBuffer.isView(want)) {
    return got.length === want.length && Array.from(want).every((v, i) => same(got[i], v, part));
  }
  const keys = new Set(part ? Object.keys(want) : [...Object.keys(want), ...Object.keys(got)]);
  return [...keys].every((k) => same(got[k], want[k], part));
}

const number = (fn) => (got, want) => typeof got === 'number' && fn(got, want);
const matchers = {
  toBe: Object.is,
  toEqual: (got, want) => same(got, want),
  toMatchObject: (got, want) => same(got, want, true),
  toBeCloseTo: (got, want, digits = 2) => Math.abs(got - want) < 10 ** -digits / 2,
  toBeGreaterThan: number((a, b) => a > b),
  toBeGreaterThanOrEqual: number((a, b) => a >= b),
  toBeLessThan: number((a, b) => a < b),
  toBeLessThanOrEqual: number((a, b) => a <= b),
  toBeInstanceOf: (got, want) => got instanceof want,
  toBeNull: (got) => got === null,
  toBeUndefined: (got) => got === undefined,
  toBeDefined: (got) => got !== undefined,
  toBeTruthy: (got) => !!got,
  toBeFalsy: (got) => !got,
  toContain: (got, want) => (typeof got === 'string' ? got.includes(want) : [...got].includes(want)),
  toHaveLength: (got, want) => got?.length === want,
  toMatch: (got, want) => typeof got === 'string' && (want instanceof RegExp ? got.search(want) >= 0 : got.includes(want)),
  toHaveBeenCalled: (got) => got.mock.calls.length > 0,
  toHaveBeenCalledTimes: (got, want) => got.mock.calls.length === want,
  toHaveBeenCalledWith: (got, ...want) => got.mock.calls.some((args) => same(args, want)),
};

const fits = (error, want) => {
  if (want === undefined) return true;
  if (typeof want === 'function') return error instanceof want;
  const text = String(error?.message ?? error);
  return want instanceof RegExp ? want.test(text) : text.includes(want);
};

function check(ok, not, name, got, want, note) {
  if (ok !== not) return;
  const error = new Error(`${note ? `${note}: ` : ''}expected ${show(got)} ${not ? 'not ' : ''}${name} ${want.map(show).join(', ')}`);
  error.name = 'AssertionError';
  throw error;
}

function checks(got, note, not) {
  const all = Object.fromEntries(Object.entries(matchers).map(([name, fn]) => [name, (...want) => check(!!fn(got, ...want), not, name, got, want, note)]));
  all.toThrow = (want) => {
    let threw = false;
    let error;
    try { got(); } catch (e) { threw = true; error = e; }
    check(threw && fits(error, want), not, 'toThrow', threw ? error : 'no error', [want], note);
  };
  return all;
}

// expect(promise).rejects.toThrow(…) and .resolves / .rejects with the other checks.
function settled(promise, note, rejects) {
  return new Proxy({}, {
    get: (_, name) => async (...want) => {
      let value;
      let failed = false;
      try { value = await promise; } catch (e) { failed = true; value = e; }
      if (failed !== rejects) throw new Error(`${note ? `${note}: ` : ''}the promise was ${failed ? 'rejected' : 'resolved'} with ${show(value)}`);
      if (name === 'toThrow') check(fits(value, want[0]), false, name, value, want, note);
      else checks(value, note, false)[name](...want);
    },
  });
}

export function expect(got, note) {
  return Object.assign(checks(got, note, false), { not: checks(got, note, true), rejects: settled(got, note, true), resolves: settled(got, note, false) });
}

// ── vi ──
const real = { setTimeout: window.setTimeout, clearTimeout: window.clearTimeout, setInterval: window.setInterval, clearInterval: window.clearInterval, now: Date.now };
let clock = null;

export const vi = {
  fn(work = () => undefined) {
    let does = work;
    const mock = (...args) => { mock.mock.calls.push(args); return does(...args); };
    mock.mock = { calls: [] };
    mock.mockImplementation = (fn) => { does = fn; return mock; };
    mock.mockReturnValue = (v) => mock.mockImplementation(() => v);
    mock.mockResolvedValue = (v) => mock.mockImplementation(async () => v);
    return mock;
  },
  // Timers and Date.now() stand still until the test moves them on.
  useFakeTimers() {
    clock = { now: real.now(), next: 1, timers: new Map() };
    const add = (fn, ms, args, every) => { const id = clock.next++; clock.timers.set(id, { at: clock.now + (Number(ms) || 0), fn: () => fn(...args), every }); return id; };
    window.setTimeout = (fn, ms, ...args) => add(fn, ms, args, 0);
    window.setInterval = (fn, ms, ...args) => add(fn, ms, args, Math.max(1, Number(ms) || 0));
    window.clearTimeout = window.clearInterval = (id) => { clock?.timers.delete(id); };
    Date.now = () => clock.now;
  },
  useRealTimers() {
    clock = null;
    Object.assign(window, { setTimeout: real.setTimeout, clearTimeout: real.clearTimeout, setInterval: real.setInterval, clearInterval: real.clearInterval });
    Date.now = real.now;
  },
  async advanceTimersByTimeAsync(ms) {
    const end = clock.now + ms;
    // Promises that are ready go on before and between the timers.
    const settle = () => new Promise((r) => { real.setTimeout.call(window, r, 0); });
    await settle();
    for (;;) {
      const due = [...clock.timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, timer] = due;
      clock.now = Math.max(clock.now, timer.at);
      if (timer.every) timer.at += timer.every; else clock.timers.delete(id);
      timer.fn();
      await settle();
    }
    clock.now = end;
  },
};

export async function run(report, filter) {
  for (const t of tests) {
    if (filter && !filter.test(`${t.group} ${t.name}`)) continue;
    if (!t.run) { report({ ...t, run: undefined, ok: true, skipped: true, ms: 0 }); continue; }
    const start = performance.now();
    let error = null;
    try {
      for (const fn of before) await fn();
      await Promise.race([t.run(), new Promise((_, no) => { real.setTimeout.call(window, () => no(new Error('not done after 60 s')), 60000); })]);
    } catch (e) { error = e; }
    for (const fn of after) try { await fn(); } catch (e) { error ||= e; }
    report({ group: t.group, name: t.name, ok: !error, skipped: false, ms: performance.now() - start, error: error && String(error.stack || error) });
  }
}
