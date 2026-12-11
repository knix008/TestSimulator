// Documentation checks: the Markdown in doc/ (user's guide and tutorial, Korean and English, with
// pictures in doc/images/ko and doc/images/en), the HTML pages made from it (cargo xtask docs → docs/),
// every link and picture inside them, the two languages matching chapter for chapter and picture for
// picture, the names of menus and buttons the documents quote existing in the program, the shortcut
// table, and the README's commands.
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

/** Lines outside fenced code. */
const prose = (markdown) => { let fenced = false; return markdown.split(/\r?\n/).filter((line) => { if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; return false; } return !fenced; }); };
const chapters = (markdown) => prose(markdown).filter((l) => /^##\s+\S/.test(l)).map((l) => l.replace(/^##\s+/, '').trim());
const pictures = (markdown) => [...markdown.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => m[1]);

test('doc/ holds the user\'s guide and the tutorial in Korean and English, with pictures', () => {
  for (const [file, language] of SOURCES) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} exists`);
    const md = read(file);
    // Korean says as much in fewer characters than English: the tutorial is also measured in steps.
    assert.ok(md.length > (file.includes('Guide') ? 10000 : 3000), `${file} is a whole document (${md.length} characters)`);
    if (!file.includes('Guide')) assert.ok((md.match(/^## /gm) ?? []).length >= 8, `${file} has at least eight steps`);
    const pics = pictures(md);
    assert.ok(pics.length >= (file.includes('Guide') ? 10 : 8), `${file} has pictures (${pics.length})`);
    for (const pic of pics) {
      assert.ok(pic.startsWith(`images/${language}/`), `${file}: ${pic} is a ${language} picture (doc/images/${language}/)`);
      assert.ok(fs.existsSync(path.join(root, 'doc', pic)), `${file}: doc/${pic} exists`);
    }
  }
  for (const file of ['UsersGuide.md', 'UsersGuide.en.md']) assert.ok(!fs.existsSync(path.join(root, file)), `${file} moved into doc/`);
});

test('Korean and English match: the same chapters and the same pictures', () => {
  for (const [ko, en] of [['doc/UsersGuide.md', 'doc/UsersGuide.en.md'], ['doc/Tutorial.md', 'doc/Tutorial.en.md']]) {
    const a = chapters(read(ko));
    const b = chapters(read(en));
    assert.ok(a.length >= 5, `${ko}: chapters (${a.length})`);
    assert.equal(b.length, a.length, `${ko} ${a.length} chapters (${a.join(' | ')}) vs ${en} ${b.length} (${b.join(' | ')})`);
    assert.deepEqual(pictures(read(en)).map((p) => p.replace('images/en/', '')), pictures(read(ko)).map((p) => p.replace('images/ko/', '')), `${ko} / ${en}: the same pictures in the same places`);
  }
});

test('the documents name no other program and no leftover of the program this one was made from', () => {
  for (const [file] of SOURCES) {
    const text = read(file);
    assert.doesNotMatch(text, /\bUML\b|StarUML|PlantUML|Mermaid|다이어그램|diagram|\.myuml/i, file);
  }
});

/** A UI string from src/i18n/<language>.js, read as text (the files are browser modules). */
function uiStrings(language) {
  const source = read(`src/i18n/${language}.js`);
  return new Set([...source.matchAll(/^\s*'[^']+'\s*:\s*(['"])((?:\\.|(?!\1).)*)\1/gm)].map((m) => m[2].replace(/\\(.)/g, '$1').replace(/…$/, '')));
}

test('the menu, tab and button names the documents put in bold › paths exist in the program', () => {
  for (const [file, language] of SOURCES) {
    const strings = uiStrings(language);
    const missing = [];
    // Bold spans in order (so the end of one is never taken for the start of the next), then the › paths.
    for (const [, path_] of [...read(file).matchAll(/\*\*([^*\n]+)\*\*/g)].filter((m) => m[1].includes(' › '))) {
      for (const part of path_.split(' › ')) {
        const name = part.replace(/…$/, '').trim();
        if (!strings.has(name)) missing.push(`${name} (in "${path_}")`);
      }
    }
    assert.deepEqual([...new Set(missing)], [], `${file}: names not in src/i18n/${language}.js`);
  }
});

test('the four HTML documents exist and are complete pages', () => {
  for (const name of PAGES) {
    const file = path.join(docs, name);
    assert.ok(fs.existsSync(file), `${name} is missing — run cargo xtask docs`);
    const html = fs.readFileSync(file, 'utf8');
    assert.match(html, /^<!doctype html>/i, `${name} starts with a doctype`);
    assert.match(html, /<main>[\s\S]*<h1[^>]*>/, `${name} has a heading`);
    assert.match(html, /<nav class="toc"[^>]*>[\s\S]*<li class="h2">/, `${name} has a table of contents`);
    assert.match(html, /prefers-color-scheme: dark/, `${name} has dark colours`);
    assert.doesNotMatch(html, /does not exist yet|아직 없습니다/, `${name} is made from its document, not the placeholder`);
  }
  for (const [file] of SOURCES) {
    const page = path.join(docs, `${path.basename(file, '.md')}.html`);
    assert.ok(fs.statSync(page).mtimeMs >= fs.statSync(path.join(root, file)).mtimeMs - 2000, `${path.basename(page)} is newer than ${file} — run cargo xtask docs`);
  }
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

test('every relative link and picture in the HTML pages resolves inside docs/', () => {
  for (const name of PAGES) {
    const html = fs.readFileSync(path.join(docs, name), 'utf8');
    const missing = relativeTargets(html).filter((t) => !fs.existsSync(path.join(docs, t.value)) || path.relative(docs, path.join(docs, t.value)).startsWith('..'));
    assert.deepEqual(missing.map((t) => `${t.kind}="${t.value}"`), [], name);
    assert.ok(relativeTargets(html).some((t) => t.value.startsWith('images/')), `${name} shows its pictures from docs/images/`);
  }
});

test('the web build copies the documents and their pictures from docs/', () => {
  assert.ok(!fs.existsSync(path.join(root, 'public', 'docs')), 'no second copy in public/');
  const web = read('xtask/src/web.rs');
  for (const name of PAGES) assert.ok(web.includes(`"${name}"`), `xtask/src/web.rs copies ${name}`);
  assert.match(web, /copy_dir\(&docs\.join\("images"\)/, 'and the pictures');
  assert.match(read('xtask/src/docs.rs'), /root\.join\("doc"\)\.join\("images"\)/, 'cargo xtask docs copies doc/images/ to docs/images/');
});

test('the shortcut table of each guide lists every shortcut of Settings › Shortcuts', () => {
  const app = read('src/app.js');
  const block = /const SHORTCUTS = \[([\s\S]*?)\n\];/.exec(app)[1];
  const ids = [...new Set([...block.matchAll(/'(\w+)'\]/g)].map((m) => m[1]))];
  for (const [file, language] of [['doc/UsersGuide.md', 'ko'], ['doc/UsersGuide.en.md', 'en']]) {
    const source = read(`src/i18n/${language}.js`);
    const rows = read(file).split(/\r?\n/).filter((line) => line.trim().startsWith('|')).join('\n');
    const missing = [];
    for (const id of [...ids, 'run', 'userGuide']) {
      const labelKey = new RegExp(`\\b${id}: \\{[^}]*label: '([^']+)'`).exec(app)?.[1];
      const label = labelKey && new RegExp(`'${labelKey.replace(/\./g, '\\.')}'\\s*:\\s*"([^"]+)"`).exec(source)?.[1]?.replace(/…$/, '');
      if (label && !rows.includes(label)) missing.push(label);
    }
    assert.deepEqual(missing, [], `${file}: shortcut rows missing`);
  }
});

test('README names the commands, and xtask has them', () => {
  const readme = read('README.md');
  const main = read('xtask/src/main.rs');
  for (const command of ['build win', 'build mac', 'build linux', 'build web', 'build all', 'test', 'start', 'serve', 'docs', 'icons', 'tutorial docs', 'clean']) {
    assert.ok(readme.includes(`cargo xtask ${command}`), `README.md mentions cargo xtask ${command}`);
  }
  for (const command of ['start', 'serve', 'web', 'build', 'test', 'docs', 'icons', 'tutorial', 'clean']) assert.ok(main.includes(`Some("${command}")`), `cargo xtask ${command} exists`);
  assert.match(read('.cargo/config.toml'), /xtask = "run --quiet --release --manifest-path xtask\/Cargo.toml --"/, 'the cargo xtask alias');
  assert.doesNotMatch(readme, /\bUML\b|StarUML|다이어그램|\.myuml/, 'README describes this program');
  assert.doesNotMatch(read('ARCHITECTURE.md'), /\bUML\b|StarUML|다이어그램|\.myuml/, 'ARCHITECTURE describes this program');
});

test('no Node.js: no package.json, no npm scripts, no bundler', () => {
  for (const file of ['package.json', 'package-lock.json', 'vite.config.js', 'node_modules', 'scripts']) assert.ok(!fs.existsSync(path.join(root, file)), `${file} is gone`);
  const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
  assert.equal(conf.build.beforeBuildCommand, 'cargo xtask web --desktop');
  assert.equal(conf.build.beforeDevCommand, '');
  assert.equal(conf.app.withGlobalTauri, true, 'the Tauri API comes from window.__TAURI__, not an npm package');
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []));
  for (const file of walk(path.join(root, 'src'))) {
    const text = fs.readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /^\s*import[^'"\n]*from\s+'(?![./])[^']+'/m, `${path.relative(root, file)} imports a package`);
    assert.doesNotMatch(text, /__APP_VERSION__|import\.meta\.env|from '[^']+\.(png|css|svg)'/, `${path.relative(root, file)} uses a bundler feature`);
  }
});
