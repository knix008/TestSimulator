// Documentation checks. The sources are in doc/ (UsersGuide and Tutorial, Korean and English, with
// their pictures in doc/images/<ko|en>/); cargo xtask docs makes the HTML pages in docs/ that the
// program shows and installs. Checked here: the pages, the links and pictures in them, a picture in
// every chapter, the tutorial pictures by step order, the README build commands, the same chapters
// in both languages, a shortcut table with every default shortcut, the real number of tutorial
// steps, no third-party product names, and no tutorial video in the program.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const docs = path.join(root, 'docs');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const PAGES = ['UsersGuide.html', 'UsersGuide.en.html', 'Tutorial.html', 'Tutorial.en.html'];
const SOURCES = [['doc/UsersGuide.md', 'ko'], ['doc/UsersGuide.en.md', 'en'], ['doc/Tutorial.md', 'ko'], ['doc/Tutorial.en.md', 'en']];
const GUIDES = SOURCES.slice(0, 2);

/** The tutorial step ids in order (src/ui/tutorial.js STEPS). */
function stepIds() {
  const source = read('src/ui/tutorial.js');
  const ids = [...source.slice(source.indexOf('export const STEPS')).matchAll(/^\s*\{\s*id:\s*'([A-Za-z0-9_]+)'/gm)].map((m) => m[1]);
  assert.ok(ids.length > 20, 'STEPS found in src/ui/tutorial.js');
  return ids;
}

/** Markdown split at its h2 headings (outside fenced code): [{ title, body }]. */
function chapters(markdown) {
  let fenced = false;
  const out = [];
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (!fenced && /^##\s+\S/.test(line)) out.push({ title: line.replace(/^##\s+/, '').trim(), body: '' });
    else if (out.length) out[out.length - 1].body += `${line}\n`;
  }
  return out;
}

test('the documents are in doc/: user\'s guide and tutorial, Korean and English', () => {
  for (const [file] of SOURCES) assert.ok(fs.existsSync(path.join(root, file)), `${file} exists`);
  for (const old of ['UsersGuide.md', 'UsersGuide.en.md', 'docs/tutorial']) assert.ok(!fs.existsSync(path.join(root, old)), `${old} is gone (the documents are in doc/)`);
});

test('the four HTML documents exist and are complete pages', () => {
  for (const name of PAGES) {
    const file = path.join(docs, name);
    assert.ok(fs.existsSync(file), `${name} is missing — run cargo xtask docs`);
    const html = fs.readFileSync(file, 'utf8');
    assert.ok(html.length > 2000, `${name} is too small (${html.length} bytes)`);
    assert.match(html, /^<!doctype html>/i, `${name} starts with a doctype`);
    assert.match(html, /<title>[^<]+<\/title>/, `${name} has a title`);
    assert.match(html, /<main>[\s\S]*<h1[^>]*>/, `${name} has a heading`);
    assert.match(html, /prefers-color-scheme: dark/, `${name} has dark colours`);
    assert.match(html, /<nav class="toc"[^>]*>[\s\S]*<li class="h2">/, `${name} has a table of contents`);
  }
  for (const name of ['UsersGuide.html', 'UsersGuide.en.html']) assert.ok(fs.readFileSync(path.join(docs, name), 'utf8').length > 30000, `${name} holds the whole guide`);
  // The pages are made from the sources: a page older than its source was not rebuilt.
  for (const [source, page] of [['doc/UsersGuide.md', 'UsersGuide.html'], ['doc/Tutorial.md', 'Tutorial.html']]) {
    const text = read(source);
    const firstHeading = /^#\s+(.+)$/m.exec(text)?.[1].trim();
    assert.ok(fs.readFileSync(path.join(docs, page), 'utf8').includes(firstHeading), `docs/${page} is made from ${source} (cargo xtask docs)`);
  }
});

test('the web build copies docs/ (the pages and their pictures), and nothing of a video', () => {
  assert.ok(!fs.existsSync(path.join(root, 'public', 'docs')), 'no second copy in public/');
  const web = read('xtask/src/web.rs');
  for (const name of PAGES) assert.ok(web.includes(`"${name}"`), `xtask/src/web.rs copies ${name}`);
  assert.match(web, /copy_dir\(&docs\.join\("images"\)/, 'and the pictures');
  assert.match(web, /crate::docs::build_with\(false\)/, 'made again from doc/ every time');
  assert.doesNotMatch(web, /video/i);
});

/** Relative href / src values of a page (no web addresses, mail links or anchors). */
function relativeTargets(html) {
  const out = [];
  for (const match of html.matchAll(/\s(href|src)="([^"]*)"/g)) {
    const value = match[2].replace(/&amp;/g, '&');
    if (!value || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(value)) continue;
    out.push({ kind: match[1], value: decodeURI(value.split('#')[0]) });
  }
  return out;
}

test('every relative link and picture in the pages resolves inside docs/', () => {
  for (const name of PAGES) {
    const html = fs.readFileSync(path.join(docs, name), 'utf8');
    for (const target of relativeTargets(html)) {
      assert.ok(!target.value.startsWith('..'), `${name}: ${target.kind}="${target.value}" leaves docs/ (not installed)`);
      assert.ok(fs.existsSync(path.join(docs, target.value)), `${name}: ${target.kind}="${target.value}" does not exist`);
    }
  }
});

test('every chapter of the documents has a picture, in the document\'s own language', () => {
  for (const [file, language] of SOURCES) {
    const list = chapters(read(file));
    assert.ok(list.length >= 5, `${file}: chapters found (${list.length})`);
    const without = list.filter((c) => !/!\[[^\]]*\]\(images\//.test(c.body) && !/^(차례|Contents|준비|Before you start)$/.test(c.title)).map((c) => c.title);
    assert.deepEqual(without, [], `${file}: chapters without a picture`);
    // (Markdown shown as an example, in `code`, is not a picture.)
    for (const [, image] of read(file).replace(/`[^`\n]*`/g, '').matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)) {
      assert.ok(image.startsWith(`images/${language}/`), `${file}: ${image} is a picture of the ${language} interface`);
      assert.ok(fs.existsSync(path.join(root, 'doc', decodeURI(image))), `${file}: doc/${image} exists`);
    }
  }
});

test('the documents refer to tutorial pictures by the current step order', () => {
  const ids = stepIds();
  for (const [file] of SOURCES) {
    for (const match of read(file).matchAll(/images\/(?:ko|en)\/tutorial\/(\d\d)-([A-Za-z0-9_]+)\.jpg/g)) {
      const index = ids.indexOf(match[2]);
      assert.ok(index >= 0, `${file}: no tutorial step "${match[2]}"`);
      assert.equal(match[1], String(index + 1).padStart(2, '0'), `${file}: ${match[0]} should be numbered ${String(index + 1).padStart(2, '0')}`);
    }
  }
  // Every step has its picture in both languages (cargo xtask tutorial docs).
  for (const language of ['ko', 'en']) {
    const dir = path.join(root, 'doc', 'images', language, 'tutorial');
    const missing = ids.map((id, i) => `${String(i + 1).padStart(2, '0')}-${id}.jpg`).filter((name) => !fs.existsSync(path.join(dir, name)));
    assert.deepEqual(missing, [], `doc/images/${language}/tutorial: pictures missing — run cargo xtask tutorial docs`);
  }
});

test('README names the build commands, and xtask has them', () => {
  const readme = read('README.md');
  const main = read('xtask/src/main.rs');
  for (const command of ['build win', 'build mac', 'build linux', 'build web', 'build all', 'test', 'start', 'docs', 'samples', 'icons', 'tutorial docs', 'tutorial video', 'clean']) {
    assert.ok(readme.includes(`cargo xtask ${command}`), `README.md mentions cargo xtask ${command}`);
  }
  for (const command of ['start', 'serve', 'web', 'build', 'test', 'samples', 'docs', 'icons', 'tutorial', 'clean']) assert.ok(main.includes(`Some("${command}")`), `cargo xtask ${command} exists`);
  assert.match(read('.cargo/config.toml'), /xtask = "run --quiet --release --manifest-path xtask\/Cargo.toml --"/, 'the cargo xtask alias');
});

test('no Node.js: no package.json, no npm scripts, no bundler', () => {
  for (const file of ['package.json', 'package-lock.json', 'vite.config.js', 'node_modules', 'scripts']) assert.ok(!fs.existsSync(path.join(root, file)), `${file} is gone`);
  const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
  assert.equal(conf.build.beforeBuildCommand, 'cargo xtask web');
  assert.equal(conf.build.beforeDevCommand, '');
  assert.equal(conf.app.withGlobalTauri, true, 'the Tauri API comes from window.__TAURI__, not an npm package');
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));
  for (const file of walk(path.join(root, 'src'))) {
    const text = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /^\s*import[^'"\n]*from\s+'(?![./])[^']+'/m, `${path.relative(root, file)} imports a package`);
    assert.doesNotMatch(text, /__APP_VERSION__|import\.meta\.env|from '[^']+\.(png|css|svg)'/, `${path.relative(root, file)} uses a bundler feature`);
  }
});

test('the Korean and English documents have the same chapters', () => {
  for (const [ko, en] of [['doc/UsersGuide.md', 'doc/UsersGuide.en.md'], ['doc/Tutorial.md', 'doc/Tutorial.en.md']]) {
    const a = chapters(read(ko)).map((c) => c.title);
    const b = chapters(read(en)).map((c) => c.title);
    assert.ok(a.length >= 10, `${ko} has its chapters (${a.length})`);
    assert.equal(b.length, a.length, `chapters: ${ko} ${a.length} (${a.join(' | ')}) vs ${en} ${b.length} (${b.join(' | ')})`);
  }
});

/** A UI string from src/i18n/<language>.js, read as text (the files are browser modules). */
function uiString(language, key) {
  const source = read(`src/i18n/${language}.js`);
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`'${escaped}'\\s*:\\s*(['"])((?:\\\\.|(?!\\1).)*)\\1`).exec(source);
  assert.ok(match, `${language}.js has ${key}`);
  return match[2].replace(/\\(.)/g, '$1');
}

/** The default shortcuts of the commands (src/app.js), as Settings › Shortcuts lists them: { key, label }. */
function defaultShortcuts() {
  const pairs = [...read('src/app.js').matchAll(/^ {2}\w+: \{ icon: '[^']*', label: '([^']+)', key: '([^']+)'/gm)].map((m) => ({ label: m[1], key: m[2] }));
  assert.ok(pairs.length > 30, `default shortcuts found (${pairs.length})`);
  return pairs;
}

test('the shortcut table of each guide lists every default shortcut', () => {
  const list = defaultShortcuts();
  for (const [file, language] of GUIDES) {
    const rows = read(file).split(/\r?\n/).filter((line) => line.trim().startsWith('|'));
    const missing = [];
    for (const { key, label } of list) {
      const labelText = uiString(language, label).replace(/…$/, '');
      if (!rows.some((row) => row.includes(`\`${key}\``) && row.includes(labelText))) missing.push(`${key} → ${labelText}`);
    }
    assert.deepEqual(missing, [], `${file}: shortcut rows missing`);
  }
});

test('the guides give the tutorial its real number of steps', () => {
  const steps = stepIds().length;
  for (const [file, pattern] of [['doc/UsersGuide.md', /(\d+)단계/g], ['doc/UsersGuide.en.md', /(\d+) steps/g], ['doc/Tutorial.md', /(\d+)단계/g], ['doc/Tutorial.en.md', /(\d+) steps/g]]) {
    const counts = [...read(file).matchAll(pattern)].map((m) => Number(m[1])).filter((n) => n > 20);
    assert.ok(counts.length, `${file} says how many steps`);
    assert.deepEqual([...new Set(counts)], [steps], `${file}: the tutorial has ${steps} steps`);
  }
});

test('no third-party product names in the documents', () => {
  const names = /\b(obsidian|notion|evernote|onenote|logseq|roam research|staruml|plantuml|enterprise architect|uml)\b/i;
  for (const file of [...SOURCES.map(([f]) => f), 'README.md', 'ARCHITECTURE.md']) {
    const hits = read(file).split(/\r?\n/).map((line, i) => [i + 1, line]).filter(([, line]) => names.test(line)).map(([n, line]) => `${n}: ${line.slice(0, 100)}`);
    assert.deepEqual(hits, [], `${file}`);
  }
});

test('the tutorial video is not part of the program: no player, no menu entry, not installed', () => {
  const helpdocs = read('src/domain/helpdocs.js');
  assert.doesNotMatch(helpdocs, /video/i, 'no video document kind');
  assert.doesNotMatch(read('src/viewer.js'), /<video|video/i, 'no player in the document window');
  assert.doesNotMatch(read('src/app.js'), /tutorialVideo/, 'no command or menu entry');
  const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
  assert.ok(!Object.values(conf.bundle.resources).some((dst) => /video/i.test(dst)), 'nothing of a video installed');
  assert.ok(!conf.app.security.assetProtocol.scope.some((scope) => /video/i.test(scope)));
  assert.doesNotMatch(read('src-tauri/src/lib.rs'), /tutorial_video|"video"/);
  // cargo xtask tutorial video writes it in the project root only.
  const capture = read('xtask/page/jobs/tutorial.js');
  assert.match(capture, /path\.join\(root, 'MyMDShare-Tutorial\.mp4'\)/);
  assert.match(capture, /'-pix_fmt', 'yuv420p', '-movflags', '\+faststart'/);
});
