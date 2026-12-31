// Test output: English, in colour, in columns. The same column widths are used for every
// group and for the summary, long names wrap inside their column, and nothing is cut off.

const plain = process.env.NO_COLOR !== undefined || process.env.FORCE_COLOR === "0";
const paint = (code) => (text) => (plain ? String(text) : `\x1b[${code}m${text}\x1b[0m`);
const c = {
  bold: paint("1"),
  grey: paint("90"),
  green: paint("32"),
  red: paint("31"),
  yellow: paint("33"),
  cyan: paint("1;36"),
  title: paint("1;97;44"),
  ok: paint("1;30;42"),
  bad: paint("1;97;41"),
  skip: paint("1;30;43"),
};

const NAME = 66;
const TIME = 9;
const LINE = 2 + 6 + 2 + NAME + 2 + TIME;
const BAR = 16;

const left = (text, width) => String(text).padEnd(width);
const right = (text, width) => String(text).padStart(width);
const middle = (text, width) => {
  const before = Math.floor((width - text.length) / 2);
  return " ".repeat(before) + text + " ".repeat(width - text.length - before);
};
const time = (ms) => (ms === null || ms === undefined ? "-" : ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);

function wrap(text, width) {
  const lines = [""];
  for (const word of text.split(/\s+/)) {
    if (lines.at(-1) && lines.at(-1).length + 1 + word.length > width) lines.push("");
    lines[lines.length - 1] += (lines.at(-1) ? " " : "") + word;
  }
  return lines;
}

const BADGE = { pass: c.ok(" PASS "), fail: c.bad(" FAIL "), skip: c.skip(" SKIP ") };
const rule = (mark = "─") => c.grey(mark.repeat(LINE));

export function printGroup({ name, about, tests }) {
  const passed = tests.filter((test) => test.state === "pass").length;
  console.log(`\n${c.cyan(left(name.toUpperCase(), 10))}${c.grey(left(about, LINE - 10 - 14))}${right(`${passed} / ${tests.length}`, 14)}`);
  console.log(rule());
  for (const test of tests) {
    const [first, ...rest] = wrap(test.name, NAME);
    const word = test.state === "fail" ? c.red : (text) => text;
    console.log(`  ${BADGE[test.state]}  ${word(left(first, NAME))}  ${c.grey(right(time(test.ms), TIME))}`);
    for (const line of rest) console.log(`${" ".repeat(10)}${word(line)}`);
    if (test.note) for (const line of wrap(test.note, NAME)) console.log(`${" ".repeat(10)}${c.yellow(line)}`);
    if (test.error) for (const line of String(test.error).split("\n")) console.log(`${" ".repeat(10)}${c.red("│")} ${line}`);
  }
}

export function printSummary(groups, ms) {
  const columns = [
    ["Suite", 12, left],
    ["Tests", 7, right],
    ["Passed", 8, right],
    ["Failed", 8, right],
    ["Skipped", 9, right],
    ["Time", 11, right],
    ["", 2, left],
    ["Passed share", BAR + 6, left],
    ["Result", 8, middle],
  ];
  const width = columns.reduce((sum, [, size]) => sum + size, 0);
  const count = (tests, state) => tests.filter((test) => test.state === state).length;
  const rowOf = (name, tests, took) => {
    const [passed, failed, skipped] = ["pass", "fail", "skip"].map((state) => count(tests, state));
    const share = tests.length ? passed / tests.length : 0;
    const full = failed ? Math.min(BAR - 1, Math.floor(share * BAR)) : Math.round(share * BAR);
    return {
      cells: [name, tests.length, passed, failed, skipped, time(took), "", null, null],
      paints: [c.bold, String, passed ? c.green : c.grey, failed ? c.red : c.grey, skipped ? c.yellow : c.grey, c.grey, String],
      bar: `${c.green("█".repeat(full))}${(failed ? c.red : c.grey)("░".repeat(BAR - full))}${right(`${Math.floor(share * 100)}%`, 5)} `,
      badge: failed ? c.bad(middle("FAIL", 8)) : c.ok(middle("PASS", 8)),
    };
  };
  const draw = (row) => columns.map(([, size, align], i) => (i === 7 ? row.bar : i === 8 ? row.badge : row.paints[i](align(row.cells[i], size)))).join("");
  const edge = (mark) => console.log(c.grey(mark.repeat(width)));

  console.log(`\n${c.title(left("  TEST SUMMARY", width))}`);
  console.log(c.bold(columns.map(([word, size, align]) => align(word, size)).join("")));
  edge("─");
  for (const group of groups) console.log(draw(rowOf(group.name, group.tests, group.ms)));
  edge("─");
  const all = groups.flatMap((group) => group.tests);
  console.log(draw(rowOf("Total", all, ms)));
  edge("═");
  const failed = count(all, "fail");
  console.log(failed ? c.red(`${failed} of ${all.length} tests failed.`) : c.green(`All ${all.length - count(all, "skip")} tests passed.`));
  if (failed) {
    for (const group of groups) for (const test of group.tests) if (test.state === "fail") console.log(`  ${BADGE.fail}  ${left(group.name, 9)} ${test.name}`);
  }
  return failed;
}
