/**
 * Test output. Every line has the same columns: number, state, name, time.
 *
 *   [ 12/112]  PASS  a headline opens in the browser                      158 ms
 *
 * On a terminal the running test shows at the bottom with a progress bar and is replaced by
 * its result. Into a file or a pipe only the results go, without colours. The summary is a
 * table with the same care, and names every failure once more with its reason.
 */

const FORCED = process.env.FORCE_COLOR;
const LIVE = Boolean(process.stdout.isTTY);
const COLOR = FORCED === "0" || process.env.NO_COLOR !== undefined ? false : Boolean(FORCED) || LIVE;
const CODES = { bold: 1, red: 31, green: 32, yellow: 33, blue: 34, magenta: 35, cyan: 36, grey: 90, onRed: "1;97;41", onGreen: "1;97;42", onBlue: "1;97;44" };
const c = Object.fromEntries(Object.entries(CODES).map(([name, code]) => [name, (text) => (COLOR ? `\u001b[${code}m${text}\u001b[0m` : String(text))]));

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
const TIME = 9;

function duration(ms) {
  if (ms >= 60_000) return `${Math.floor(ms / 60_000)} m ${String(Math.round((ms % 60_000) / 1000)).padStart(2, "0")} s`;
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`;
}

/** Slow tests stand out: yellow from one second, red from ten. */
function timed(ms) {
  const text = duration(ms).padStart(TIME);
  return ms >= 10_000 ? c.red(text) : ms >= 1000 ? c.yellow(text) : c.grey(text);
}

function fit(text, size) {
  const line = String(text).replace(/\s+/g, " ");
  return line.length > size ? `${line.slice(0, size - 1)}…` : line.padEnd(size);
}

function bar(part, whole, size, color) {
  const full = whole ? Math.round((part / whole) * size) : 0;
  return color("█".repeat(full)) + c.grey("░".repeat(size - full));
}

/** The first line that says what went wrong; the rest is where. */
function reason(error) {
  const lines = String(error?.message || error).split("\n").map((line) => line.trim()).filter(Boolean);
  return lines[0] || "failed";
}

export function createReporter(total) {
  const room = Math.max(72, Math.min(120, process.stdout.columns || 110));
  const digits = String(total).length;
  // [ n/n ] + two spaces + state + two spaces + name + time
  const nameWidth = room - (2 * digits + 3) - 2 - 6 - 2 - TIME - 1;
  const started = Date.now();
  const failures = [];
  let done = 0;
  let failed = 0;
  let running = null;
  let timer = null;
  let frame = 0;

  const counter = (n) => c.grey(`[${String(n).padStart(digits)}/${total}]`);
  const clear = () => LIVE && process.stdout.write("\r\u001b[K");
  const draw = () => {
    if (!running) return;
    frame += 1;
    const width = 16;
    const line = `${counter(done + 1)}  ${c.cyan(SPINNER[frame % SPINNER.length])} ${bar(done, total, width, failed ? c.red : c.green)} ${c.cyan(fit(running.name, nameWidth - width + 3))} ${c.cyan(duration(Date.now() - running.at).padStart(TIME))}`;
    process.stdout.write(`\r${line}\u001b[K`);
  };
  const say = (text = "") => {
    clear();
    console.log(text);
  };
  const result = (state, name, ms) => {
    clearInterval(timer);
    running = null;
    done += 1;
    say(`${counter(done)}  ${state}  ${fit(name, nameWidth)} ${timed(ms)}`);
  };

  return {
    note(text) {
      say(`${c.blue("•")} ${c.grey(text)}`);
    },
    category(name, count) {
      say();
      const title = ` ${name} `;
      const tests = ` ${count} test${count === 1 ? "" : "s"}`;
      say(`${c.onBlue(title)}${c.grey(`${"─".repeat(Math.max(2, room - title.length - tests.length))}${tests}`)}`);
    },
    start(name) {
      running = { name, at: Date.now() };
      if (!LIVE) return;
      draw();
      timer = setInterval(draw, 100);
      timer.unref();
    },
    pass(name, ms) {
      result(c.onGreen(" PASS "), name, ms);
    },
    fail(category, name, ms, error) {
      failed += 1;
      failures.push({ category, name, why: reason(error) });
      result(c.onRed(" FAIL "), name, ms);
      const text = String(error?.stack || error?.message || error);
      for (const line of text.split("\n").slice(0, 24)) say(`${" ".repeat(2 * digits + 5)}${c.red("│")} ${c.grey(line)}`);
    },
    /** @param {{name: string, passed: number, failed: number, ms: number}[]} rows */
    summary(rows) {
      const passed = rows.reduce((sum, row) => sum + row.passed, 0);
      const names = Math.max(8, ...rows.map((row) => row.name.length));
      const columns = (state, name, tests, pass, fail, time, chart) => `${state}  ${name}  ${tests}  ${pass}  ${fail}  ${time}  ${chart}`;
      const rule = c.grey("─".repeat(names + 58));
      const line = (row, tint = (text) => text) =>
        columns(
          row.failed ? c.onRed(" FAIL ") : c.onGreen(" PASS "),
          tint(row.name.padEnd(names)),
          tint(String(row.passed + row.failed).padStart(5)),
          row.passed ? c.green(String(row.passed).padStart(6)) : c.grey("0".padStart(6)),
          row.failed ? c.red(String(row.failed).padStart(6)) : c.grey("0".padStart(6)),
          timed(row.ms),
          bar(row.passed, row.passed + row.failed, 12, row.failed ? c.yellow : c.green),
        );
      say();
      say(c.bold(c.yellow("SUMMARY")));
      say(rule);
      say(c.bold(columns("Result", "Category".padEnd(names), "Tests", "Passed", "Failed", "Time".padStart(TIME), "Progress")));
      say(rule);
      for (const row of rows) say(line(row));
      say(rule);
      say(line({ name: "TOTAL", passed, failed, ms: Date.now() - started }, c.bold));
      say(rule);
      if (failures.length) {
        say();
        say(c.bold(c.red(`FAILED TESTS (${failures.length})`)));
        const wide = Math.max(...failures.map((failure) => failure.category.length));
        failures.forEach((failure, index) => {
          say(`${c.red(String(index + 1).padStart(3))}  ${c.magenta(failure.category.padEnd(wide))}  ${failure.name}`);
          say(`${" ".repeat(5)}${" ".repeat(wide)}  ${c.grey(failure.why)}`);
        });
      }
      say();
      say(failed ? c.bold(c.red(`✘ ${failed} of ${passed + failed} tests failed`)) : `${c.bold(c.green(`✔ All ${passed} tests passed`))} ${c.grey(`in ${duration(Date.now() - started)}`)}`);
    },
  };
}
