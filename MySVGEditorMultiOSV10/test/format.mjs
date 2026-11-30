// How test results look, everywhere (scripts/test.mjs, test/gui.mjs, test/desktop.mjs): coloured,
// in columns that line up vertically, in English. Test names are never cut: a long one wraps inside
// its own column and the columns after it stay on its first line.
//
//   live line   Elapsed · # · Result · Time · Group · Test          (as each test finishes)
//   results     Result · Group · Test · Time · Bar                    (per category: failures first, then slowest)
//   summary     Category · Pass · Fail · Skip · Total · Rate · Pass bar · Time   (a box)

const color = (process.stdout.isTTY || Boolean(process.env.FORCE_COLOR)) && !process.env.NO_COLOR;
const paint = (code) => (text) => (color ? `\x1b[${code}m${text}\x1b[0m` : String(text));
export const c = {
  bold: paint('1'), dim: paint('2'), red: paint('31'), green: paint('32'), yellow: paint('33'), blue: paint('34'), magenta: paint('35'),
  cyan: paint('36'), gray: paint('90'), inverseGreen: paint('30;42'), inverseRed: paint('97;41'), inverseBlue: paint('97;44'), inverseYellow: paint('30;43'),
  orange: paint('38;5;208'), purple: paint('38;5;141'), teal: paint('38;5;44'),
};

/** Terminal cell width: Hangul and other wide characters take two cells. */
export const cells = (text) => [...String(text)].reduce((width, ch) => width + (/[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{1f300}-\u{1faff}]/u.test(ch) ? 2 : 1), 0);

/** Padded (or, for headers only, shortened with …) to `width` cells. */
export function fit(text, width) {
  let out = '';
  for (const ch of String(text)) {
    if (cells(out + ch) > width - (cells(text) > width ? 1 : 0)) return `${out}…${' '.repeat(Math.max(0, width - cells(out) - 1))}`;
    out += ch;
  }
  return out + ' '.repeat(Math.max(0, width - cells(out)));
}

/** Wraps text to `width` cells (at spaces where it can); every line padded to the width. */
export function wrap(text, width) {
  const lines = [];
  let current = '';
  const push = () => { lines.push(current); current = ''; };
  for (const word of String(text).split(/(\s+)/).filter((part) => part !== '')) {
    if (/^\s+$/.test(word)) { if (current) current += ' '; continue; }
    if (current && cells(current + word) > width) { current = current.trimEnd(); push(); }
    for (const ch of word) {
      if (cells(current + ch) > width) push();
      current += ch;
    }
  }
  current = current.trimEnd();
  if (current || !lines.length) push();
  return lines.map((part) => part + ' '.repeat(Math.max(0, width - cells(part))));
}

/** Everything printed, without colours (for test-results/report.txt). */
export const transcript = [];
let beforeLine = () => {};
let afterLine = () => {};
/** Hooks around each printed line (the spinner hides itself and comes back). */
export function onLine(before, after) { beforeLine = before; afterLine = after; }

export function line(text = '') {
  beforeLine();
  process.stdout.write(`${text}\n`);
  // eslint-disable-next-line no-control-regex
  transcript.push(String(text).replace(/\x1b\[[0-9;]*m/g, ''));
  afterLine();
}

/** A row whose wrapping columns continue on the next lines under their own column. */
export function rows(columns) {
  const wrapped = columns.map((col) => (col.wrap ? wrap(col.text, col.wrap) : [col.text]));
  const height = Math.max(...wrapped.map((w) => w.length));
  for (let i = 0; i < height; i += 1) {
    line(columns.map((col, k) => {
      const part = wrapped[k][i];
      if (part == null) return ' '.repeat(col.wrap ?? col.blank ?? 0);
      return col.color ? col.color(part) : part;
    }).join('').trimEnd());
  }
}

export const formatMs = (ms) => (ms >= 60000 ? `${Math.floor(ms / 60000)}m ${((ms % 60000) / 1000).toFixed(0)}s` : ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`);
export const timeColor = (ms) => (ms >= 5000 ? c.red : ms >= 1000 ? c.yellow : ms >= 200 ? c.cyan : c.gray);
export const badge = (result) => (result.skipped ? c.inverseYellow(' SKIP ') : result.ok ? c.inverseGreen(' PASS ') : c.inverseRed(' FAIL '));

/** "draw: a rectangle drag …" → group "draw", name "a rectangle drag …" (names without a prefix keep theirs). */
export function splitName(name, fallbackGroup = '') {
  const m = /^([a-z][\w -]{0,24}): (.+)$/i.exec(String(name));
  return m ? { group: m[1], name: m[2] } : { group: fallbackGroup, name: String(name) };
}

// ───────────────────────── live lines

export const GROUP_WIDTH = 18;
const LIVE_FIXED = 2 + 9 + 2 + 4 + 2 + 6 + 2 + 9 + 2 + 2;
const columns = () => process.stdout.columns || 160;

export function liveHeader() {
  line(c.gray(`  ${'Elapsed'.padStart(9)}  ${'#'.padStart(4)}  ${'Result'.padEnd(6)}  ${'Time'.padStart(9)}  ${fit('Group', GROUP_WIDTH)}  Test`));
}

/** One finished test, as it finishes. */
export function liveRow(result, count, elapsedMs, tint = c.cyan) {
  const nameWidth = Math.max(30, columns() - LIVE_FIXED - GROUP_WIDTH);
  rows([
    { text: '  ', blank: 2 },
    { text: c.gray(formatMs(elapsedMs).padStart(9)), blank: 9 },
    { text: '  ', blank: 2 },
    { text: tint(String(count).padStart(4)), blank: 4 },
    { text: '  ', blank: 2 },
    { text: badge(result), blank: 6 },
    { text: '  ', blank: 2 },
    { text: timeColor(result.ms ?? 0)(formatMs(result.ms ?? 0).padStart(9)), blank: 9 },
    { text: '  ', blank: 2 },
    { text: result.group ?? '', wrap: GROUP_WIDTH, color: c.cyan },
    { text: '  ', blank: 2 },
    { text: `${result.name}${typeof result.skipped === 'string' ? ` — ${result.skipped}` : ''}`, wrap: nameWidth, color: result.skipped ? c.gray : result.ok ? (x) => x : c.red },
  ]);
  if (!result.ok && result.reason) for (const part of wrap(String(result.reason).split('\n').slice(0, 8).join(' | '), Math.max(40, columns() - 10))) line(`        ${c.red(part.trimEnd())}`);
}

/** The line under a category's live lines. */
export function categoryFooter(results, ms) {
  const passed = results.filter((r) => r.ok && !r.skipped).length;
  const failed = results.filter((r) => !r.ok).length;
  const skipped = results.filter((r) => r.skipped).length;
  line(`  ${c.gray('└')} ${c.green(`✔ ${String(passed).padStart(4)} passed`)}   ${(failed ? c.red : c.gray)(`✖ ${String(failed).padStart(4)} failed`)}   ${c.yellow(`○ ${String(skipped).padStart(4)} skipped`)}   ${c.gray(`⏱ ${formatMs(ms).padStart(9)}`)}`);
}

// ───────────────────────── results tables and the summary

/** Every test of a category in columns: failures first, then slowest first, with a time bar. */
export function resultsTable(title, results, ms, tint = c.cyan) {
  const width = Math.min(70, Math.max(30, ...results.map((r) => cells(r.name))));
  const failed = results.filter((r) => !r.ok);
  line();
  line(`${failed.length ? c.inverseRed(' FAIL ') : c.inverseGreen(' PASS ')} ${c.bold(tint(title))} ${c.gray(`(${results.length} tests · ${formatMs(ms)})`)}`);
  line(c.gray(`   ${'Result'.padEnd(6)}  ${fit('Group', GROUP_WIDTH)}  ${fit('Test', width)}  ${'Time'.padStart(9)}  Bar`));
  const sorted = [...results].sort((a, b) => Number(a.ok) - Number(b.ok) || Number(Boolean(a.skipped)) - Number(Boolean(b.skipped)) || (b.ms ?? 0) - (a.ms ?? 0));
  const slowest = Math.max(1, ...sorted.map((r) => r.ms ?? 0));
  for (const r of sorted) {
    const ms1 = r.ms ?? 0;
    rows([
      { text: '   ', blank: 3 },
      { text: badge(r), blank: 6 },
      { text: '  ', blank: 2 },
      { text: r.group ?? '', wrap: GROUP_WIDTH, color: c.cyan },
      { text: '  ', blank: 2 },
      { text: r.name, wrap: width, color: r.skipped ? c.gray : r.ok ? (x) => x : c.red },
      { text: '  ', blank: 2 },
      { text: timeColor(ms1)(formatMs(ms1).padStart(9)), blank: 9 },
      { text: '  ', blank: 2 },
      { text: timeColor(ms1)('█'.repeat(Math.max(1, Math.round((ms1 / slowest) * 16)))), blank: 0 },
    ]);
  }
}

const passBar = (ok, all) => {
  const n = all ? Math.min(ok < all ? 19 : 20, Math.round((ok / all) * 20)) : 0;
  const red = all && ok < all ? 20 - n : 0;
  return c.green('█'.repeat(n)) + c.red('█'.repeat(red)) + ' '.repeat(20 - n - red);
};

/** The summary box: [{ title, tint, results, ms }] and the whole run's time. Returns the totals. */
export function summaryTable(categories, totalMs) {
  const B = (text) => c.bold(c.blue(text));
  line();
  line(B('┌──────────────────────────────┬────────┬────────┬────────┬────────┬─────────┬──────────────────────┬────────────┐'));
  line(B('│') + c.bold(' Category                     ') + B('│') + c.bold('  Pass  ') + B('│') + c.bold('  Fail  ') + B('│') + c.bold('  Skip  ') + B('│') + c.bold('  Total ') + B('│') + c.bold('  Rate   ') + B('│') + c.bold(' Pass bar             ') + B('│') + c.bold('    Time    ') + B('│'));
  line(B('├──────────────────────────────┼────────┼────────┼────────┼────────┼─────────┼──────────────────────┼────────────┤'));
  const t = { passed: 0, failed: 0, skipped: 0, total: 0 };
  for (const { title, tint = c.cyan, results, ms } of categories) {
    const skipped = results.filter((r) => r.skipped).length;
    const ok = results.filter((r) => r.ok && !r.skipped).length;
    const bad = results.filter((r) => !r.ok).length;
    t.passed += ok; t.failed += bad; t.skipped += skipped; t.total += results.length;
    const rate = ok + bad ? `${((ok / (ok + bad)) * 100).toFixed(1)}%` : '—';
    line(`${B('│')} ${tint(fit(title, 28))} ${B('│')} ${c.green(String(ok).padStart(6))} ${B('│')} ${(bad ? c.red : c.gray)(String(bad).padStart(6))} ${B('│')} ${c.yellow(String(skipped).padStart(6))} ${B('│')} ${String(results.length).padStart(6)} ${B('│')} ${(bad ? c.red : c.green)(rate.padStart(7))} ${B('│')} ${passBar(ok, ok + bad)} ${B('│')} ${timeColor(ms / Math.max(1, results.length))(formatMs(ms).padStart(10))} ${B('│')}`);
  }
  line(B('├──────────────────────────────┼────────┼────────┼────────┼────────┼─────────┼──────────────────────┼────────────┤'));
  const rate = t.passed + t.failed ? `${((t.passed / (t.passed + t.failed)) * 100).toFixed(1)}%` : '—';
  line(`${B('│')} ${c.bold(fit('Total', 28))} ${B('│')} ${c.green(c.bold(String(t.passed).padStart(6)))} ${B('│')} ${(t.failed ? c.red : c.gray)(c.bold(String(t.failed).padStart(6)))} ${B('│')} ${c.yellow(c.bold(String(t.skipped).padStart(6)))} ${B('│')} ${c.bold(String(t.total).padStart(6))} ${B('│')} ${(t.failed ? c.red : c.green)(c.bold(rate.padStart(7)))} ${B('│')} ${passBar(t.passed, t.passed + t.failed)} ${B('│')} ${c.bold(formatMs(totalMs).padStart(10))} ${B('│')}`);
  line(B('└──────────────────────────────┴────────┴────────┴────────┴────────┴─────────┴──────────────────────┴────────────┘'));
  line();
  if (t.failed) {
    line(`${c.inverseRed(c.bold(` ✖ ${t.failed} failed `))} ${c.red('Failed tests (first line of the reason):')}`);
    for (const { id, title, results } of categories) {
      for (const r of results.filter((x) => !x.ok)) {
        line(c.red(`   • [${id ?? title}] ${r.group ? `${r.group} › ` : ''}${r.name}`));
        const reason = String(r.reason ?? '').split('\n').map((x) => x.trim()).find(Boolean);
        if (reason) for (const part of wrap(reason, Math.max(60, columns() - 8))) line(c.gray(`       ${part.trimEnd()}`));
      }
    }
  } else {
    line(c.inverseGreen(c.bold(` ✔ All tests passed (${t.passed}${t.skipped ? `, ${t.skipped} skipped` : ''}) `)));
  }
  return t;
}
