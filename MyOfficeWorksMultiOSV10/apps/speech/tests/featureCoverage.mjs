// Feature coverage: collects the names of every test (unit, static, e2e, Rust) and resolves the
// feature → test map of tests/features.mjs against them.
//   collectTests({ cargo })  → [{ cat, group, name, key, file, body? }]
//   resolveCoverage(tests)   → { rows: [{ feature, tests: [key] , patterns: [{ pattern, hits }] }], uncovered, deadPatterns }
// Pattern syntax (COVERAGE values): '<cat>:<text>' — cat is js | static | rust | web; text is matched
// case-insensitively as a substring of '<group> <name>' (web groups carry the suite prefix, e.g.
// 'text:paragraph', the main web suite has none; rust groups are 'core' / 'desktop' and the name is the
// cargo path, e.g. 'core pptx::export::tests::objects_round_trip').
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

async function unitTests() {
  const dir = path.join(root, 'tests', 'unit');
  const out = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.test.mjs')).sort()) {
    const group = f.replace('.test.mjs', '');
    const mod = await import(pathToFileURL(path.join(dir, f)).href);
    for (const t of mod.tests || []) out.push({ cat: 'js', group, name: t.name, file: `tests/unit/${f}`, body: String(t.run) });
  }
  return out;
}

async function staticTests() {
  const mod = await import(pathToFileURL(path.join(root, 'tests', 'static', 'checks.mjs')).href);
  return mod.tests.map((t) => ({ cat: 'static', group: t.group || 'static', name: t.name, file: 'tests/static/checks.mjs', body: String(t.run) }));
}

/** Static scan of the e2e suites for `test('group', 'name', …)` calls (body = the text up to the next call). */
export function e2eTests() {
  const dir = path.join(root, 'tests', 'e2e');
  const out = [];
  const re = /\btest\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1\s*,\s*(['"`])((?:\\.|(?!\3)[^\\])*)\3\s*,/g;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.suite.mjs')).sort()) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    const prefix = f === 'web.suite.mjs' ? '' : `${f.replace('.suite.mjs', '')}:`;
    const hits = [...src.matchAll(re)];
    hits.forEach((m, i) => {
      const end = i + 1 < hits.length ? hits[i + 1].index : src.length;
      out.push({ cat: 'web', group: `${prefix}${m[2]}`, name: m[4].replace(/\\(.)/g, '$1'), file: `tests/e2e/${f}`, body: src.slice(m.index, end) });
    });
    // coverage.suite.mjs names its cases "[F:ID] …" at run time: T('group', 'ID', 'name', fn), helpers
    // whose first argument is the id (fmtCase('FMT-002', …)) and for-of tables of ['ID', …] tuples
    if (f === 'coverage.suite.mjs') {
      const seen = new Set();
      const add = (id, group, name) => { if (seen.has(id)) return; seen.add(id); out.push({ cat: 'web', group: `${prefix}${group || 'case'}`, name: `[F:${id}] ${name || ''}`.trim(), file: `tests/e2e/${f}` }); };
      for (const m of src.matchAll(/\bT\(\s*'([a-z]+)',\s*'([A-Z]+-\d{3})',\s*(['"`])((?:\\.|(?!\3)[^\\])*)\3/g)) add(m[2], m[1], m[4].replace(/\\(.)/g, '$1'));
      for (const m of src.matchAll(/\b\w+\(\s*(?:'([a-z]+)',\s*)?'([A-Z]+-\d{3})',\s*'([^']*)'/g)) add(m[2], m[1], m[3]);
      for (const m of src.matchAll(/\[\s*'([A-Z]+-\d{3})',\s*'([^']*)'/g)) add(m[1], null, m[2]);
    }
  }
  return out;
}

/** Rust test names: `cargo test -- --list` (cargo: true), else the #[test] functions in the sources. */
function rustTests({ cargo = false } = {}) {
  const out = [];
  for (const [group, dir] of [['core', 'core'], ['desktop', 'src-tauri']]) {
    const cwd = path.join(root, dir);
    let names = null;
    if (cargo) {
      const r = spawnSync('cargo', ['test', '--', '--list', '--format', 'terse'], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, shell: process.platform === 'win32' });
      if (r.status === 0) names = [...new Set([...String(r.stdout).matchAll(/^(\S+): test$/gm)].map((m) => m[1]))];
    }
    if (!names) {
      names = [];
      const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'target' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]));
      for (const f of walk(cwd).filter((x) => x.endsWith('.rs'))) {
        const src = fs.readFileSync(f, 'utf8');
        for (const m of src.matchAll(/#\[test\][\s\S]{0,200}?fn (\w+)/g)) names.push(m[1]);
      }
    }
    for (const n of names) out.push({ cat: 'rust', group, name: n, file: dir });
  }
  return out;
}

export async function collectTests({ cargo = false } = {}) {
  const all = [...(await unitTests()), ...(await staticTests()), ...e2eTests(), ...rustTests({ cargo })];
  for (const t of all) t.key = `${t.cat}:${t.group} ${t.name}`;
  return all;
}

/** Rust names are matched on the last path part when the pattern has no '::' (source scan and cargo agree). */
function matches(t, cat, text) {
  if (t.cat !== cat) return false;
  const hay = `${t.group} ${t.name}`.toLowerCase();
  if (hay.includes(text)) return true;
  if (cat === 'rust' && !text.includes('::')) return `${t.group} ${t.name.split('::').at(-1)}`.toLowerCase().includes(text);
  return false;
}

/** Feature ids tagged in a test name: "[F:FILE-002] …", "[F:A-001][F:B-002] …". */
export const tagsOf = (name) => [...String(name).matchAll(/\[F:([A-Z]+-\d{3})\]/g)].map((m) => m[1]);

export function resolveCoverage(features, coverage, tests) {
  const rows = [];
  const deadPatterns = [];
  const tagged = new Map();
  for (const t of tests) for (const id of tagsOf(t.name)) { if (!tagged.has(id)) tagged.set(id, []); tagged.get(id).push(t.key); }
  for (const f of features) {
    const patterns = (coverage[f.id] || []).map((p) => {
      const i = p.indexOf(':');
      const cat = p.slice(0, i), text = p.slice(i + 1).toLowerCase();
      const hits = tests.filter((t) => matches(t, cat, text)).map((t) => t.key);
      if (!hits.length) deadPatterns.push(`${f.id}: ${p}`);
      return { pattern: p, hits };
    });
    const tags = tagged.get(f.id) || [];
    rows.push({ feature: f, patterns, tagged: tags, tests: [...new Set([...tags, ...patterns.flatMap((p) => p.hits)])] });
  }
  const ids = new Set(features.map((f) => f.id));
  const unknownIds = [...Object.keys(coverage), ...tagged.keys()].filter((k) => !ids.has(k));
  return { rows, uncovered: rows.filter((r) => !r.tests.length).map((r) => r.feature), deadPatterns, unknownIds: [...new Set(unknownIds)] };
}
