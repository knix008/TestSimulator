// Packaging, names, documents, icons and texts: checks that need no build and no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const json = (p) => JSON.parse(read(p));

test('package and scripts', () => {
  const pkg = json('package.json');
  assert.equal(pkg.productName, 'MySolidAnalyzer');
  for (const s of ['start', 'dev', 'build:wasm', 'build:web', 'build:win', 'build:mac', 'build:linux', 'test', 'clean', 'clean:all', 'build:docs', 'guide:images']) assert.ok(pkg.scripts[s], `script ${s}`);
  assert.match(pkg.scripts['clean:all'], /--all/);
  for (const f of ['scripts/clean.mjs', 'scripts/build-wasm.mjs', 'scripts/start.mjs', 'scripts/build.mjs', 'scripts/build-docs.mjs']) assert.ok(fs.existsSync(path.join(root, f)), f);
});

test('Tauri configuration and backend', () => {
  const conf = json('src-tauri/tauri.conf.json');
  assert.equal(conf.productName, 'MySolidAnalyzer');
  assert.equal(conf.identifier, 'com.shkwon.mysolidanalyzer');
  assert.deepEqual(conf.bundle.fileAssociations[0].ext, ['my3d']);
  for (const icon of conf.bundle.icon) assert.ok(fs.existsSync(path.join(root, 'src-tauri', icon)), icon);
  const cargo = read('src-tauri/Cargo.toml');
  assert.match(cargo, /sim-core = \{ path = "\.\.\/crates\/sim-core" \}/);
  const lib = read('src-tauri/src/lib.rs');
  for (const cmd of ['sim::run_simulation', 'sim::cancel_simulation', 'sim::solver_info']) assert.ok(lib.includes(cmd), cmd);
});

test('documents in both languages, with their pictures', () => {
  for (const f of ['README.md', 'ARCHITECTURE.md', 'doc/UsersGuide.md', 'doc/UsersGuide.en.md', 'doc/Tutorial.md', 'doc/Tutorial.en.md']) {
    const text = read(f);
    assert.ok(text.length > 1500, `${f} has content`);
    for (const m of text.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) assert.ok(fs.existsSync(path.join(root, path.dirname(f), m[1])), `${f}: ${m[1]}`);
  }
});

const SKIP_DIRS = new Set(['node_modules', 'target', 'test-results', 'dist', 'pkg', '.git', 'gen', 'release']);
function* textFiles(dir) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && rel !== path.join('public', 'doc')) yield* textFiles(rel); }
    else if (/\.(js|mjs|rs|md|css|json|html|toml|nsh|xml|sh|txt)$/.test(e.name) && !/LICENSE|NOTICES|OFL/.test(e.name)) yield rel;
  }
}

test('no other simulation product is named anywhere', () => {
  // The names are kept encoded, so this file does not name them either.
  const names = ['YW5zeXM=', 'Zmx1ZW50', 'aGZzcw==', 'bHMtZHluYQ==', 'c3BhY2VjbGFpbQ==', 'd29ya2JlbmNo', 'aWNlcGFr', 'YXBkbA==', 'ZGVzaWdubW9kZWxlcg=='].map((w) => Buffer.from(w, 'base64').toString());
  const banned = new RegExp(`\\b(?:${names.join('|')})\\b`, 'i');
  const hits = [];
  for (const f of textFiles('.')) {
    const lines = fs.readFileSync(path.join(root, f), 'utf8').split('\n');
    lines.forEach((l, i) => { if (banned.test(l)) hits.push(`${f}:${i + 1}`); });
  }
  assert.deepEqual(hits, []);
});

test('icons used by the catalog, shapes and examples exist', async () => {
  const { hasIcon } = await import('../../src/icons.js');
  const { SYSTEMS, BCS, GROUPS } = await import('../../src/sim/catalog.js');
  const { TEMPLATES } = await import('../../src/sim/shapes.js');
  const { SAMPLES, SAMPLE_GROUPS } = await import('../../src/sim/samples.js');
  const names = [...Object.values(SYSTEMS).map((s) => s.icon), ...Object.values(BCS).map((b) => b.icon), ...GROUPS.map((g) => g.icon), ...Object.values(TEMPLATES).map((t) => t.icon), ...SAMPLES.map((s) => s.icon), ...SAMPLE_GROUPS.map((g) => g.icon)];
  const missing = [...new Set(names)].filter((n) => !hasIcon(n));
  assert.deepEqual(missing, []);
});

test('every text key used by the panels exists in Korean and English', async () => {
  const { DICTIONARIES } = await import('../../src/i18n.js');
  const files = ['src/app.js', 'src/app-model.js', 'src/ui/simpanels.js', 'src/ui/startpage.js', 'src/popups-cad.js', 'src/sim/report.js', 'src/sim/results.js'];
  const keys = new Set();
  for (const f of files) for (const m of read(f).matchAll(/\bt\('([a-zA-Z0-9]+\.[a-zA-Z0-9.]+)'/g)) keys.add(m[1]);
  const missing = [...keys].filter((k) => !(k in DICTIONARIES.ko) || !(k in DICTIONARIES.en));
  assert.deepEqual(missing, []);
});

test('every catalog key (settings, conditions, options, templates) has its text', async () => {
  const { DICTIONARIES } = await import('../../src/i18n.js');
  const { SYSTEMS, BCS } = await import('../../src/sim/catalog.js');
  const { TEMPLATES } = await import('../../src/sim/shapes.js');
  const keys = new Set();
  for (const [id, sys] of Object.entries(SYSTEMS)) {
    keys.add(`sys.${id}`); keys.add(`sysDesc.${id}`);
    for (const f of sys.settings) { keys.add(`set.${f.key}`); if (Array.isArray(f.options)) for (const o of f.options) keys.add(`opt.${o}`); }
    for (const r of sys.results) keys.add(`res.${r}`);
  }
  for (const [id, bc] of Object.entries(BCS)) {
    keys.add(`bc.${id}`); keys.add(`bcDesc.${id}`);
    for (const f of bc.fields) { keys.add(`bcf.${f.key}`); if (Array.isArray(f.options)) for (const o of f.options) keys.add(`opt.${o}`); }
  }
  for (const [id, tpl] of Object.entries(TEMPLATES)) { keys.add(`tpl.${id}`); for (const q of tpl.params) keys.add(`param.${q.key}`); }
  const missing = [...keys].filter((k) => !(k in DICTIONARIES.ko) || !(k in DICTIONARIES.en));
  assert.deepEqual(missing, []);
});

test('every solver error and note has its text (no raw keys on screen)', async () => {
  const { DICTIONARIES } = await import('../../src/i18n.js');
  const keys = new Set();
  const scan = (dir, re, prefix) => {
    for (const f of fs.readdirSync(path.join(root, dir))) {
      if (!/\.(rs|js)$/.test(f)) continue;
      for (const m of read(`${dir}/${f}`).matchAll(re)) keys.add(`${prefix}.${m[1]}`);
    }
  };
  // Errors: Err("a.b"), Err(format!("a.b:…")), .ok_or("a.b"); notes: note("a.b"), note(&format!("a.b:…")).
  scan('crates/sim-core/src', /(?:Err\((?:format!\()?|\.ok_or\()"([a-zA-Z]+\.[a-zA-Z.]+)/g, 'err');
  scan('crates/sim-core/src', /\.note\((?:&format!\()?"([a-zA-Z]+\.[a-zA-Z.]+)/g, 'note');
  // Errors thrown by the result decoder and the CAD importers: new Error('a.b') / new XError(`a.b:…`).
  for (const dir of ['src/sim', 'src/sim/cad']) scan(dir, /new [A-Za-z]*Error\(['`]([a-zA-Z]+\.[a-zA-Z.]+)/g, 'err');
  assert.ok(keys.size > 50, `found ${keys.size} keys`);
  const missing = [...keys].filter((k) => !(k in DICTIONARIES.ko) || !(k in DICTIONARIES.en));
  assert.deepEqual(missing, []);
});

// A name a module uses but neither declares nor imports throws only when that line runs (a removed import left behind):
// every module of src/ is parsed, and each name it reads must be declared in it, imported, a global or a build constant.
test('every name a module uses is declared, imported or a global', async () => {
  const { parseAst } = await import('rollup/parseAst');
  const GLOBALS = new Set(('window document navigator location localStorage sessionStorage HTMLElement HTMLCanvasElement HTMLInputElement HTMLImageElement HTMLSelectElement HTMLTextAreaElement HTMLButtonElement Image ImageData Blob File FileReader requestAnimationFrame cancelAnimationFrame getComputedStyle matchMedia ResizeObserver MutationObserver IntersectionObserver KeyboardEvent MouseEvent PointerEvent DragEvent DataTransfer Worker OffscreenCanvas createImageBitmap Node NodeFilter Element DOMParser XMLSerializer alert confirm prompt indexedDB self postMessage close FontFace showOpenFilePicker showSaveFilePicker showDirectoryPicker CSS Path2D DOMMatrix SVGElement ClipboardItem print open innerWidth innerHeight screenX screenY devicePixelRatio arguments __BUILD_COMMIT__ __BUILD_DATE__ __APP_VERSION__').split(' '));
  const files = [];
  const list = (d) => { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.isDirectory()) { if (e.name !== 'pkg') list(p); } else if (/\.m?js$/.test(e.name)) files.push(p); } };
  list('src');
  const problems = [];
  for (const file of files) {
    const declared = new Set();
    const used = new Set();
    const decl = (p) => { if (!p) return; if (p.type === 'Identifier') declared.add(p.name); else if (p.type === 'ObjectPattern') p.properties.forEach((q) => decl(q.type === 'RestElement' ? q.argument : q.value)); else if (p.type === 'ArrayPattern') p.elements.forEach(decl); else if (p.type === 'RestElement') decl(p.argument); else if (p.type === 'AssignmentPattern') decl(p.left); };
    const walk = (n, parent, key) => {
      if (!n || typeof n.type !== 'string' || n.type === 'MetaProperty') return;
      if (n.type === 'VariableDeclarator') decl(n.id);
      if (/^(Function|Class)(Declaration|Expression)$/.test(n.type) && n.id) declared.add(n.id.name);
      if (/Function/.test(n.type)) n.params.forEach(decl);
      if (n.type === 'CatchClause') decl(n.param);
      if (/^Import(Default|Namespace)?Specifier$/.test(n.type)) declared.add(n.local.name);
      if (n.type === 'Identifier') {
        const member = parent?.type === 'MemberExpression' && key === 'property' && !parent.computed;
        const keyName = /^(Property|MethodDefinition|PropertyDefinition)$/.test(parent?.type ?? '') && key === 'key' && !parent.computed && !parent.shorthand;
        const label = /^(ExportSpecifier|ImportSpecifier|BreakStatement|ContinueStatement|LabeledStatement)$/.test(parent?.type ?? '');
        if (!member && !keyName && !label) used.add(n.name);
      }
      for (const [k, v] of Object.entries(n)) if (k !== 'type') (Array.isArray(v) ? v : [v]).forEach((c) => c && typeof c === 'object' && walk(c, n, k));
    };
    walk(parseAst(read(file)));
    for (const name of used) if (!declared.has(name) && !GLOBALS.has(name) && !(name in globalThis)) problems.push(`${file}: ${name}`);
  }
  assert.ok(files.length > 40, `found ${files.length} modules`);
  assert.deepEqual(problems, []);
});

test('the WebAssembly solver package is built and current', () => {
  const wasm = path.join(root, 'src/sim/pkg/sim_wasm_bg.wasm');
  assert.ok(fs.existsSync(wasm), 'run npm run build:wasm');
  const newest = (dir) => fs.readdirSync(dir, { withFileTypes: true }).reduce((t, e) => (e.name === 'target' ? t : Math.max(t, e.isDirectory() ? newest(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).mtimeMs)), 0);
  assert.ok(fs.statSync(wasm).mtimeMs >= newest(path.join(root, 'crates')), 'the solver changed since the last npm run build:wasm');
});
