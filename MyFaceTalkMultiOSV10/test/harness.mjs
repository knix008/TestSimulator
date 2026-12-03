// Test harness shared by every JS suite: ordered tests with live progress, one aligned row per test
// ([ n/total]  PASS/FAIL  name  time), colour, English only. Results go back to the runner.

export const color = {
  green: (s) => `\x1b[32m${s}\x1b[0m`,
  red: (s) => `\x1b[31m${s}\x1b[0m`,
  gray: (s) => `\x1b[90m${s}\x1b[0m`,
  cyan: (s) => `\x1b[36m${s}\x1b[0m`,
  bold: (s) => `\x1b[1m${s}\x1b[0m`,
  yellow: (s) => `\x1b[33m${s}\x1b[0m`,
};

export const NAME_WIDTH = 84;

export function fmt(ms) {
  if (ms == null) return "";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

const fit = (text, width) => (text.length > width ? `${text.slice(0, width - 1)}…` : text.padEnd(width));

/** One aligned result row. `index`/`total` show progress; `ms` the test's own time. */
export function row(index, total, ok, name, ms, skipped = false) {
  const digits = String(total).length;
  const progress = color.gray(`[${String(index).padStart(digits)}/${total}]`);
  const status = skipped ? color.gray("○ SKIP") : ok ? color.green("✔ PASS") : color.red("✘ FAIL");
  const time = color.gray(fmt(ms).padStart(9));
  return `  ${progress}  ${status}  ${fit(name, NAME_WIDTH)}${time}`;
}

/** Shows "[n/total] RUN name" while a test runs, replaced by its result row (on a terminal). */
function running(index, total, name) {
  if (!process.stdout.isTTY) return () => {};
  const digits = String(total).length;
  process.stdout.write(`  ${color.gray(`[${String(index).padStart(digits)}/${total}]`)}  ${color.cyan("… RUN ")}  ${fit(name, NAME_WIDTH)}`);
  return () => process.stdout.write("\r\x1b[2K");
}

/**
 * Runs `tests` ([name, fn, features?]) in order. Later tests still run after a failure unless `stopOnFail`;
 * then the rest are reported as not run.
 */
export async function runTests(suite, tests, { stopOnFail = false } = {}) {
  const results = [];
  let stopped = false;
  for (const [i, [name, fn, features = []]] of tests.entries()) {
    if (stopped) {
      results.push({ suite, name, ok: false, ms: 0, reason: "not run (an earlier step failed)", features });
      console.log(row(i + 1, tests.length, false, name, 0));
      continue;
    }
    const clear = running(i + 1, tests.length, name);
    const start = performance.now();
    try {
      await fn();
      const ms = performance.now() - start;
      clear();
      results.push({ suite, name, ok: true, ms, features });
      console.log(row(i + 1, tests.length, true, name, ms));
    } catch (error) {
      const ms = performance.now() - start;
      clear();
      const reason = String(error?.message ?? error).split("\n")[0];
      results.push({ suite, name, ok: false, ms, reason, features });
      console.log(row(i + 1, tests.length, false, name, ms));
      console.log(`  ${" ".repeat(String(tests.length).length * 2 + 3)}  ${color.red(`↳ ${reason}`)}`);
      if (stopOnFail) stopped = true;
    }
  }
  return results;
}

export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export function equal(actual, expected, what = "value") {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

/** Prints a total when a suite file is run by itself and exits with the failure count. */
export function standalone(results) {
  const failed = results.filter((r) => !r.ok).length;
  const ms = results.reduce((s, r) => s + (r.ms ?? 0), 0);
  console.log(failed ? color.red(`\n${failed} of ${results.length} failed (${fmt(ms)})`) : color.green(`\nall ${results.length} passed (${fmt(ms)})`));
  process.exit(failed ? 1 : 0);
}
