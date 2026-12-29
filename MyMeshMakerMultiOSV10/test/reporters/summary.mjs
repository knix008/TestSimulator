// Vitest reporter: no live "..." progress. After the run, print every test
// under its file in fixed columns, with a coloured badge.

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  brightRed: '\x1b[91m',
  brightGreen: '\x1b[92m',
  brightYellow: '\x1b[93m',
  brightCyan: '\x1b[96m',
  badgeGreen: '\x1b[30;42m',
  badgeRed: '\x1b[97;41m',
  badgeYellow: '\x1b[30;43m',
};

export const MARK = { pass: '✓', fail: '✗', skip: '○' };

export function collectTests(tasks, out = [], suite = null) {
  for (const task of tasks || []) {
    if (suite && !task.suite) task.suite = suite;
    if (task.type === 'test') out.push(task);
    if (task.tasks?.length) {
      collectTests(task.tasks, out, task.type === 'suite' ? task : suite);
    }
  }
  return out;
}

export function taskName(task) {
  const parts = [];
  let cur = task;
  while (cur) {
    if (cur.name) parts.unshift(cur.name);
    cur = cur.suite || cur.file || null;
    if (cur?.filepath) break;
  }
  return parts.join(' › ');
}

export function testState(task) {
  const state = task?.result?.state;
  if (state === 'pass' || state === 'fail') return state;
  if (state === 'skip' || state === 'todo') return 'skip';
  if (task?.mode === 'skip' || task?.mode === 'todo') return 'skip';
  return state || '';
}

function firstError(task) {
  const err = task?.result?.errors?.[0];
  if (!err) return '';
  const raw = err.message || err.toString?.() || '';
  return String(raw).split('\n')[0].trim();
}

export function fileStats(file) {
  const tests = collectTests(file.tasks);
  const items = tests.map((t) => ({
    name: taskName(t),
    state: testState(t),
    ms: Number(t.result?.duration) || 0,
    error: firstError(t),
  }));
  let pass = 0;
  let fail = 0;
  let skip = 0;
  const failed = [];
  for (const t of items) {
    if (t.state === 'pass') pass += 1;
    else if (t.state === 'fail') {
      fail += 1;
      failed.push(t.name);
    } else if (t.state === 'skip') skip += 1;
  }
  // A file that failed to load (a syntax error, a bad import) has no tests at
  // all; without this it read as "0건" in a run that still exits with failure.
  if (file.result?.state === 'fail' && !items.some((t) => t.state === 'fail')) {
    const error = firstError(file) || 'the test file could not be loaded';
    items.push({ name: '(file failed to load)', state: 'fail', ms: 0, error });
    fail += 1;
    failed.push('(file failed to load)');
  }
  const name = String(file.name || file.filepath || '')
    .replace(/\\/g, '/')
    .split('/')
    .pop();
  return {
    name: name || 'unknown',
    pass,
    fail,
    skip,
    total: tests.length,
    ms: Number(file.result?.duration) || 0,
    failed,
    items,
  };
}

export function formatDuration(ms) {
  const n = Number(ms) || 0;
  if (n < 1000) return `${Math.round(n)}ms`;
  return `${(n / 1000).toFixed(1)}s`;
}

export function useColor({ env = process.env, tty = process.stdout?.isTTY } = {}) {
  if (env?.NO_COLOR) return false;
  if (env?.FORCE_COLOR && env.FORCE_COLOR !== '0') return true;
  return !!tty;
}

export function paint(style, text, enabled = true) {
  if (!enabled || !style || !ANSI[style]) return String(text);
  return `${ANSI[style]}${text}${ANSI.reset}`;
}

export function stripAnsi(text) {
  return String(text).replace(/\x1b\[[0-9;]*m/g, '');
}

export function splitItemName(name) {
  const text = String(name || '');
  const i = text.lastIndexOf(' › ');
  if (i < 0) return { group: '', title: text };
  return { group: text.slice(0, i), title: text.slice(i + 3) };
}

// Fixed columns: badge, time, name. A name too long for its column goes on,
// under itself, on the next line.
const NAME_WIDTH = 92;
export const BADGE = { pass: ' PASS ', fail: ' FAIL ', skip: ' SKIP ' };
const BADGE_STYLE = { pass: 'badgeGreen', fail: 'badgeRed', skip: 'badgeYellow' };
export const badge = (state, color) => paint(BADGE_STYLE[state] || 'dim', BADGE[state] || ' ???? ', color);

export function wrapName(text, width = NAME_WIDTH) {
  const lines = [''];
  for (const word of String(text).split(' ')) {
    const last = lines[lines.length - 1];
    if (last && last.length + 1 + word.length > width) lines.push(word);
    else lines[lines.length - 1] = last ? `${last} ${word}` : word;
  }
  return lines;
}

export function formatFileBlock(row, { color = false } = {}) {
  const state = row.fail ? 'fail' : row.pass ? 'pass' : 'skip';
  const lines = [`${badge(state, color)} ${formatDuration(row.ms).padStart(7)}  ${paint('bold', paint('cyan', row.name, color), color)}`];
  for (const item of row.items || []) {
    const { group, title } = splitItemName(item.name);
    const [first, ...rest] = wrapName(group ? `${group} › ${title}` : title);
    lines.push(`${badge(item.state, color)} ${paint('dim', formatDuration(item.ms).padStart(7), color)}    ${first}`);
    for (const more of rest) lines.push(`${' '.repeat(20)}${more}`);
    if (item.state === 'fail' && item.error) for (const more of wrapName(item.error)) lines.push(`${' '.repeat(20)}${paint('red', more, color)}`);
  }
  return lines.join('\n');
}

export function formatSummary(rows, { duration = 0, color = false } = {}) {
  const sum = (k) => rows.reduce((n, r) => n + r[k], 0);
  const fail = sum('fail');
  const cell = (label, value, style) => `${label.padEnd(9)}${paint(style, String(value).padStart(7), color)}`;
  return [
    ...rows.map((row) => formatFileBlock(row, { color })), paint('dim', '─'.repeat(72), color),
    cell('Files', rows.length, 'cyan'), cell('Passed', sum('pass'), 'brightGreen'), cell('Failed', fail, fail ? 'brightRed' : 'dim'),
    cell('Skipped', sum('skip'), sum('skip') ? 'brightYellow' : 'dim'), cell('Time', formatDuration(duration), 'dim'),
  ].join('\n');
}

export default class SummaryReporter {
  onFinished(files = [], errors = []) {
    const rows = (files || []).map(fileStats);
    const duration = rows.reduce((n, r) => n + r.ms, 0);
    const text = formatSummary(rows, { duration, color: useColor() });
    console.log(`\n${text}\n`);
    if (errors?.length) {
      console.log(paint('brightRed', `${errors.length} error(s) outside the tests`, useColor()) + '\n');
    }
  }
}
