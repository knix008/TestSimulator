// Static checks over the page sources: every string key, icon, element id and referenced file exists.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = path.join(root, 'src');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));
const jsFiles = walk(path.join(src, 'js')).filter((f) => f.endsWith('.js') && !f.includes(`${path.sep}shared${path.sep}`));
const read = (f) => fs.readFileSync(f, 'utf8');
const imp = (rel) => import(pathToFileURL(path.join(src, rel)).href);

function fail(list, what) { if (list.length) throw new Error(`${list.length} ${what}:\n${list.slice(0, 20).join('\n')}`); }

export const tests = [
  { group: 'i18n', name: 'every t("key") used in the page exists in strings.js', run: async () => {
    const { STRINGS } = await imp('js/core/strings.js');
    const missing = [];
    for (const f of jsFiles) {
      for (const m of read(f).matchAll(/\bt\(\s*'([a-zA-Z0-9_.]+)'/g)) if (!STRINGS[m[1]]) missing.push(`${path.relative(src, f)}: ${m[1]}`);
    }
    fail([...new Set(missing)], 'missing string keys');
  } },
  { group: 'i18n', name: 'no string key is defined twice (a later copy silently replaces the earlier text)', run: async () => {
    // inside one file a repeated key overwrites the first one; across files only the deliberate overrides below may repeat
    const OVERRIDES = new Set(['cmd.exportMovie', 'panel.slides', 'panel.inspector', 'cmd.panelLeft', 'cmd.panelRight']);
    const dir = path.join(src, 'js', 'core', 'strings');
    const files = [path.join(src, 'js', 'core', 'strings.js'), ...fs.readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => path.join(dir, f))];
    const where = new Map();
    const dups = [];
    for (const f of files) {
      const seen = new Set();
      for (const m of read(f).matchAll(/'([A-Za-z0-9_.\-]+)':\s*\[/g)) {
        const k = m[1];
        if (seen.has(k)) dups.push(`${path.basename(f)}: ${k} (twice in the same file)`);
        else if (where.has(k) && !OVERRIDES.has(k)) dups.push(`${k} (${where.get(k)} and ${path.basename(f)})`);
        seen.add(k);
        if (!where.has(k)) where.set(k, path.basename(f));
      }
    }
    fail(dups, 'duplicate string keys');
  } },
  { group: 'i18n', name: 'every string has a Korean and an English text', run: async () => {
    const { STRINGS } = await imp('js/core/strings.js');
    fail(Object.entries(STRINGS).filter(([, v]) => !Array.isArray(v) || v.length !== 2 || !v[0] || !v[1]).map(([k]) => k), 'incomplete strings');
  } },
  { group: 'i18n', name: 'data-i18n keys in the HTML pages exist', run: async () => {
    const { STRINGS } = await imp('js/core/strings.js');
    const missing = [];
    for (const f of ['index.html']) for (const m of read(path.join(src, f)).matchAll(/data-i18n(?:-title|-ph)?="([^"]+)"/g)) if (!STRINGS[m[1]]) missing.push(`${f}: ${m[1]}`);
    fail(missing, 'missing keys');
  } },
  { group: 'i18n', name: 'every effect and transition has a name', run: async () => {
    const { STRINGS } = await imp('js/core/strings.js');
    const { ANIM_EFFECTS, TRANSITIONS } = await imp('js/show/effects.js');
    const all = [...Object.values(ANIM_EFFECTS).flat(), ...TRANSITIONS];
    fail(all.filter((x) => !STRINGS[`fx.${x}`]).map((x) => `fx.${x}`), 'missing effect names');
  } },
  { group: 'icons', name: 'every icon("name") used exists in the UI icon set', run: async () => {
    const { ICONS } = await imp('js/editor/uiIcons.js');
    const missing = [];
    // (content/ uses the slide icon library, not the UI icons)
    for (const f of jsFiles.filter((x) => !x.includes(`${path.sep}content${path.sep}`))) {
      const s = read(f);
      for (const m of s.matchAll(/\bicon\(\s*'([a-zA-Z0-9]+)'/g)) if (!ICONS[m[1]]) missing.push(`${path.relative(src, f)}: ${m[1]}`);
      for (const m of s.matchAll(/\bibtn\(\s*'([a-zA-Z0-9]+)'/g)) if (!ICONS[m[1]]) missing.push(`${path.relative(src, f)}: ibtn ${m[1]}`);
    }
    for (const m of read(path.join(src, 'index.html')).matchAll(/data-icon="([^"]+)"/g)) if (!ICONS[m[1]]) missing.push(`index.html: ${m[1]}`);
    fail([...new Set(missing)], 'missing icons');
  } },
  { group: 'icons', name: 'every command has a label, an icon and a unique shortcut', run: async () => {
    const src2 = read(path.join(src, 'js', 'editor', 'commands.js'));
    const { ICONS } = await imp('js/editor/uiIcons.js');
    const { STRINGS } = await imp('js/core/strings.js');
    const entries = [...src2.matchAll(/^ {2}(\w+): \{ label: '([^']+)', icon: '([^']+)'(?:, key: '([^']+)')?/gm)];
    if (entries.length < 150) throw new Error(`only ${entries.length} commands parsed`);
    const bad = entries.filter(([, , l, i]) => !STRINGS[l] || !ICONS[i]).map(([, id]) => id);
    const keys = entries.map((e) => e[4]).filter(Boolean).map((k) => k.toUpperCase());
    const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
    fail([...bad, ...dup.map((d) => `duplicate key ${d}`)], 'bad commands');
  } },
  { group: 'dom', name: 'ids looked up with $("id") / getElementById exist in index.html', run: async () => {
    const html = read(path.join(src, 'index.html'));
    const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    const dynamic = new Set(['inline-show', 'print-overlay', 'settings-overlay', 'toast-host', 'dialog-root', 'menubar-advanced']);   // menubar-advanced: built by menus.js buildMenubar
    const missing = [];
    // (show/ pages have their own HTML; the HTML export writes a player page with its own ids)
    for (const f of jsFiles.filter((x) => /[\\/](editor|io|ai|db)[\\/]/.test(x) && !/exporters\.js$/.test(x))) {
      for (const m of read(f).matchAll(/(?:\$|getElementById)\(\s*'([a-zA-Z0-9_-]+)'\s*\)/g)) if (!ids.has(m[1]) && !dynamic.has(m[1]) && !m[1].startsWith('pv-')) missing.push(`${path.relative(src, f)}: #${m[1]}`);
    }
    fail([...new Set(missing)], 'missing element ids');
  } },
  { group: 'files', name: 'scripts, styles and assets referenced by the HTML pages exist', run: async () => {
    const missing = [];
    for (const f of ['index.html', 'popup.html', 'show.html', 'presenter.html']) {
      for (const m of read(path.join(src, f)).matchAll(/(?:src|href)="\.\/([^"#?]+)"/g)) if (!fs.existsSync(m[1].startsWith('assets/') ? path.join(src, '..', m[1]) : path.join(src, m[1]))) missing.push(`${f}: ${m[1]}`);   // assets/ lives at the project root
    }
    fail(missing, 'missing files');
  } },
  { group: 'files', name: 'every relative ES module import resolves', run: async () => {
    const missing = [];
    for (const f of walk(path.join(src, 'js')).filter((x) => x.endsWith('.js'))) {
      for (const m of read(f).matchAll(/(?:import\s[^'"]*?from\s*|import\()\s*'(\.{1,2}\/[^']+)'/g)) if (!fs.existsSync(path.resolve(path.dirname(f), m[1]))) missing.push(`${path.relative(src, f)}: ${m[1]}`);
    }
    fail(missing, 'unresolved imports');
  } },
  { group: 'files', name: 'the wasm core is built', run: async () => {
    const f = path.join(src, 'wasm', 'myspeech_core.wasm');
    if (!fs.existsSync(f) || fs.statSync(f).size < 10000) throw new Error('src/wasm/myspeech_core.wasm is missing (npm run build:wasm)');
  } },
  // package samplesdir: the samples are files in /samples (npm run samples), read by the app at runtime
  { group: 'files', name: 'every sample in samples/index.json exists (ko / en .spch and thumbnails)', run: async () => {
    const dir = path.join(root, 'samples');
    if (!fs.existsSync(path.join(dir, 'index.json'))) throw new Error('samples/index.json is missing (npm run samples)');
    const ix = JSON.parse(read(path.join(dir, 'index.json')));
    if (!Array.isArray(ix.samples) || ix.samples.length < 40) throw new Error(`samples/index.json lists ${ix.samples?.length} samples`);
    const missing = [];
    for (const s of ix.samples) for (const lang of ['ko', 'en']) for (const rel of [s.files?.[lang], s.thumbs?.[lang]]) {
      if (!rel || !fs.existsSync(path.join(dir, rel)) || !fs.statSync(path.join(dir, rel)).size) missing.push(`${s.id} ${lang}: ${rel}`);
    }
    fail(missing, 'missing sample files (npm run samples)');
  } },
  { group: 'docs', name: 'doc/ has the user guide and tutorial in Korean and English with pictures', run: async () => {
    const need = ['UsersGuide.md', 'UsersGuide.en.md', 'Tutorial.md', 'Tutorial.en.md'];
    const missing = need.filter((n) => !fs.existsSync(path.join(root, 'doc', n)));
    fail(missing, 'missing documents');
    const pics = [];
    for (const n of need) for (const m of read(path.join(root, 'doc', n)).matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) if (!fs.existsSync(path.join(root, 'doc', m[1]))) pics.push(`${n}: ${m[1]}`);
    fail(pics, 'missing pictures');
    for (const n of need) if ((read(path.join(root, 'doc', n)).match(/!\[/g) || []).length < 5) throw new Error(`${n} has fewer than 5 pictures`);
  } },
  { group: 'docs', name: 'every picture referenced by doc/*.md exists', run: async () => {
    // all Markdown under doc/ (guide, tutorial, notes) and the README; Markdown images and <img src>
    const mdFiles = [...walk(path.join(root, 'doc')).filter((f) => f.endsWith('.md')), path.join(root, 'README.md')];
    const missing = [];
    let n = 0;
    for (const f of mdFiles) {
      const text = read(f);
      const refs = [...text.matchAll(/!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g), ...text.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
      for (const ref of refs) {
        if (/^(https?:|data:)/.test(ref)) continue;
        n++;
        const target = path.resolve(path.dirname(f), decodeURI(ref.split('#')[0]));
        if (!fs.existsSync(target)) missing.push(`${path.relative(root, f)}: ${ref}`);
      }
    }
    fail(missing, 'missing pictures');
    if (n < 100) throw new Error(`only ${n} picture references found in doc/*.md`);
    // the Korean and English documents use the same pictures, each from its own language folder
    for (const [ko, en] of [['UsersGuide.md', 'UsersGuide.en.md'], ['Tutorial.md', 'Tutorial.en.md']]) {
      const pics = (name, lang) => [...read(path.join(root, 'doc', name)).matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => m[1]).map((p) => p.replace(`images/${lang}/`, 'images/*/'));
      const a = pics(ko, 'ko'), b = pics(en, 'en');
      const wrongLang = [...read(path.join(root, 'doc', ko)).matchAll(/\(images\/en\//g), ...read(path.join(root, 'doc', en)).matchAll(/\(images\/ko\//g)];
      if (wrongLang.length) throw new Error(`${ko} / ${en}: a picture from the other language's folder`);
      const onlyKo = a.filter((x) => !b.includes(x)), onlyEn = b.filter((x) => !a.includes(x));
      fail([...onlyKo.map((x) => `${ko} only: ${x}`), ...onlyEn.map((x) => `${en} only: ${x}`)], 'pictures used in one language only');
    }
  } },
  { group: 'version', name: 'the version is 1.0.1 everywhere', run: async () => {
    const pkg = JSON.parse(read(path.join(root, 'package.json')));
    const conf = JSON.parse(read(path.join(root, 'src-tauri', 'tauri.conf.json')));
    const cargo = read(path.join(root, 'src-tauri', 'Cargo.toml'));
    const bad = [];
    if (pkg.version !== '1.0.1') bad.push(`package.json ${pkg.version}`);
    if (conf.version !== '1.0.1') bad.push(`tauri.conf.json ${conf.version}`);
    if (!/^version = "1\.0\.1"/m.test(cargo)) bad.push('src-tauri/Cargo.toml');
    if (!/^version = "1\.0\.1"/m.test(read(path.join(root, 'core', 'Cargo.toml')))) bad.push('core/Cargo.toml');
    if (conf.productName !== 'MySpeechMaster') bad.push(`productName ${conf.productName}`);
    if (!read(path.join(src, 'index.html')).includes('V1.0.1')) bad.push('index.html brand');
    fail(bad, 'version mismatches');
  } },
  { group: 'features', name: 'every feature in tests/features.mjs is covered by at least one existing test', run: async () => {
    const { FEATURES, COVERAGE } = await import(pathToFileURL(path.join(root, 'tests', 'features.mjs')).href);
    const { collectTests, resolveCoverage } = await import(pathToFileURL(path.join(root, 'tests', 'featureCoverage.mjs')).href);
    const r = resolveCoverage(FEATURES, COVERAGE, await collectTests());   // Rust names from the sources here; `test.mjs features` asks cargo
    fail(r.uncovered.map((f) => `${f.id} ${f.en}${f.cmd ? ` (command ${[].concat(f.cmd).join(', ')})` : ''}`), 'features without a test');
    fail(r.deadPatterns, 'coverage patterns that match no test (renamed or removed tests?)');
    fail(r.unknownIds, 'feature ids in COVERAGE or [F:…] tags that are not in FEATURES');
  } },
  { group: 'features', name: 'the feature list has unique ids and names in both languages, and every command of commands.js is a feature', run: async () => {
    const { FEATURES, AREAS } = await import(pathToFileURL(path.join(root, 'tests', 'features.mjs')).href);
    const ids = FEATURES.map((f) => f.id);
    fail(ids.filter((x, i) => ids.indexOf(x) !== i), 'duplicate feature ids');
    fail(FEATURES.filter((f) => !/^[A-Z]+-\d{3}$/.test(f.id) || !f.ko || !f.en || !AREAS.includes(f.area)).map((f) => f.id), 'malformed features');
    const cmds = [...read(path.join(src, 'js', 'editor', 'commands.js')).matchAll(/^ {2}(\w+): \{ label: '/gm)].map((m) => m[1]);
    const listed = new Set(FEATURES.flatMap((f) => [].concat(f.cmd || [])));
    fail(cmds.filter((c) => !listed.has(c)), 'commands missing from tests/features.mjs');
    fail([...listed].filter((c) => !cmds.includes(c)), 'features naming a command that does not exist');
    if (FEATURES.length < 300) throw new Error(`only ${FEATURES.length} features`);
  } },
  { group: 'version', name: 'the old name "MySpeach" appears nowhere', run: async () => {
    const files = [...walk(src).filter((f) => /\.(js|html|css|md)$/.test(f)), ...walk(path.join(root, 'src-tauri', 'src')), path.join(root, 'src-tauri', 'tauri.conf.json'), path.join(root, 'Architecture.md')];
    fail(files.filter((f) => /myspeach/i.test(read(f))).map((f) => path.relative(root, f)), 'files with the old name');
  } },
];
