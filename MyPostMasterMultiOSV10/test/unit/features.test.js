// The feature checklist (test/features.mjs): every feature is implemented (its commands, host operations, Tauri
// commands, files, exports and tool windows exist) and proved by tests that exist (unit, web, desktop, Rust, the
// command run of the web suite). Also: the help pages are in both languages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { FEATURES } from '../features.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const walk = (dir, re, out = []) => { for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { if (!['node_modules', 'target', 'dist'].includes(e.name)) walk(p, re, out); } else if (re.test(e.name)) out.push(p); } return out; };
const plain = (s) => s.replace(/\\'/g, "'").replace(/\\"/g, '"');

const app = read('src', 'app.js');
const commandsText = app.slice(app.indexOf('const commands = {'), app.indexOf('\n};', app.indexOf('const commands = {')));
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasCommand = (id) => new RegExp(`(^|[\\s,{])'?${esc(id)}'?: \\{`, 'm').test(commandsText) || (id.includes(':') && commandsText.includes(`\`${id.split(':')[0]}:\${`));
const host = read('src', 'tools', 'host.js');
const toolwin = read('src', 'tools', 'toolwin.js');
const rustSources = walk('src-tauri/src', /\.rs$/).map((f) => read(f)).join('\n');
const handlerList = read('src-tauri', 'src', 'lib.rs');
const unitText = plain(walk('test/unit', /\.test\.js$/).map((f) => read(f)).join('\n'));
const webText = plain(read('test', 'e2e', 'web.suite.mjs'));
const desktopText = plain(read('test', 'e2e', 'desktop.suite.mjs'));
const skipped = new Set([...webText.match(/const SKIP = new Set\(\[([^\]]*)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));
const rustTests = new Set([...rustSources.matchAll(/#\[(?:tokio::)?test[^\]]*\]\s*(?:async\s+)?fn\s+([a-z0-9_]+)/g)].map((m) => m[1]));

async function implExists(ref) {
  const [kind, ...rest] = ref.split(':');
  const value = rest.join(':');
  if (kind === 'cmd') return hasCommand(value);
  if (kind === 'host') return new RegExp(`\\b(async\\s+)?${esc(value)}[(:]`).test(host);
  if (kind === 'tool') return new RegExp(`^\\s+${esc(value)}: \\{ width`, 'm').test(toolwin) && new RegExp(`\\b${esc(value)}: ${esc(value)}Body\\b`).test(toolwin);
  if (kind === 'tauri') return new RegExp(`fn\\s+${esc(value)}\\b`).test(rustSources) && new RegExp(`::${esc(value)}\\b|\\b${esc(value)},`).test(handlerList);
  if (kind === 'file') return fs.existsSync(path.join(root, value));
  if (kind === 'export') { const [file, name] = value.split('#'); const mod = await import(pathToFileURL(path.join(root, file)).href); return name in mod; }
  throw new Error(`unknown impl kind ${kind}`);
}

function testExists(ref) {
  const [kind, ...rest] = ref.split(':');
  const value = rest.join(':');
  if (kind === 'unit') return unitText.includes(value);
  if (kind === 'web') return /name: '[^']*/.test(webText) && [...webText.matchAll(/name: '([^']*)'/g)].some((m) => m[1].includes(value));
  if (kind === 'desktop') return [...desktopText.matchAll(/name: '([^']*)'/g)].some((m) => m[1].includes(value));
  if (kind === 'rust') return rustTests.has(value);
  if (kind === 'cmd') return hasCommand(value) && !skipped.has(value);
  throw new Error(`unknown test kind ${kind}`);
}

test('the checklist: ids are unique, every feature has implementation and tests', () => {
  const ids = FEATURES.map((f) => f.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const f of FEATURES) { assert.ok(f.impl.length, `${f.id}: no impl`); assert.ok(f.tests.length, `${f.id}: no tests`); }
  assert.ok(FEATURES.length >= 50, `${FEATURES.length} features`);
});

test('every implementation reference exists (commands, host ops, Tauri commands, files, exports, tool windows)', async () => {
  const missing = [];
  for (const f of FEATURES) for (const ref of f.impl) if (!(await implExists(ref))) missing.push(`${f.id}: ${ref}`);
  assert.deepEqual(missing, []);
});

test('every test reference exists (unit, web, desktop, Rust, commands of the command run)', () => {
  const missing = [];
  for (const f of FEATURES) for (const ref of f.tests) if (!testExists(ref)) missing.push(`${f.id}: ${ref}`);
  assert.deepEqual(missing, []);
});

test('every feature is proved by at least one end-to-end or Rust test, not only unit tests', () => {
  const weak = FEATURES.filter((f) => !f.tests.some((ref) => /^(web|desktop|rust|cmd):/.test(ref))).map((f) => f.id);
  assert.deepEqual(weak, []);
});

test('every command is in a menu or on the toolbar, and every tool window has a toolbar or menu command', () => {
  const menus = app.slice(app.indexOf('const SUBMENUS = {'), app.indexOf('const MENU_ICONS'));
  const toolbar = app.slice(app.indexOf('const TOOLBAR = ['), app.indexOf('const TOOLBAR_MAIN'));
  const ids = [...commandsText.matchAll(/^ {2}([a-zA-Z]+): \{/gm)].map((m) => m[1]);
  const hidden = new Set(['nextTab', 'prevTab', 'newMenu', 'themeMenu', 'cut', 'copy', 'paste', 'selectAll']);
  const orphan = ids.filter((id) => !hidden.has(id) && !menus.includes(`'${id}'`) && !toolbar.includes(`'${id}'`));
  assert.deepEqual(orphan, []);
  for (const kind of ['import', 'export', 'code', 'environments', 'cookies', 'vault', 'certificates', 'proxy', 'tokens', 'workspaces', 'capture', 'jwt', 'encoder', 'hash', 'timestamp', 'jsonpath', 'compare', 'dynamic']) {
    assert.ok(new RegExp(`tool\\('${kind}'|openTool\\('${kind}'`).test(app), `tool window ${kind} has no command`);
  }
});

test('the user guide and the tutorial exist in Korean and English', () => {
  for (const f of ['UsersGuide.md', 'UsersGuide.en.md', 'Tutorial.md', 'Tutorial.en.md']) {
    const text = read('doc', f);
    assert.ok(text.length > 4000, `${f} is short`);
    assert.ok(/MyPostMaster/.test(text), `${f} is not about MyPostMaster`);
    for (const word of f.endsWith('.en.md') ? ['collection', 'environment', 'Runner', 'mock'] : ['컬렉션', '환경', '실행기', '모의 서버']) assert.ok(text.includes(word), `${f} does not explain: ${word}`);
    assert.ok(!/Source Insight|UltraEdit|심볼 데이터베이스/.test(text), `${f} still describes the source editor`);
  }
});
