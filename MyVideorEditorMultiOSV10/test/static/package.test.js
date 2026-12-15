// Packaging and content checks without building: identity and file types, the size-saving build
// settings, icons, the translations, the documents and their pictures, the samples, and that no
// third-party product name appears anywhere the user can see.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const exists = (file) => fs.existsSync(path.join(root, file));
const list = (dir) => (exists(dir) ? fs.readdirSync(path.join(root, dir)) : []);
const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
const cargo = read('src-tauri/Cargo.toml');

test('identity, version and file types', () => {
  assert.equal(conf.productName, 'MyVideoEditor');
  assert.match(/^version = "([^"]+)"/m.exec(cargo)?.[1] ?? '', /^\d+\.\d+\.\d+$/);
  const extensions = (conf.bundle.fileAssociations ?? []).flatMap((a) => a.ext);
  for (const ext of ['myvideo', 'myvideot', 'myvideoz']) assert.ok(extensions.includes(ext), `file type .${ext}`);
  const resources = JSON.stringify(conf.bundle.resources);
  assert.ok(resources.includes('samples/media'), 'the sample media are installed');
  for (const page of ['UsersGuide.html', 'UsersGuide.en.html', 'Tutorial.html', 'Tutorial.en.html']) assert.ok(resources.includes(page), `installer carries ${page}`);
});

test('the release build is made small', () => {
  const profile = cargo.split('[profile.release]')[1]?.split(/\n\[/)[0] ?? '';
  for (const line of ['opt-level = "s"', 'lto = true', 'codegen-units = 1', 'panic = "abort"', 'strip = true']) assert.ok(profile.includes(line), `release profile: ${line}`);
  for (const heavy of ['sqlx', 'tiberius', 'tokio', 'arboard', 'fontdb']) assert.ok(!new RegExp(`^${heavy}\\s*=`, 'm').test(cargo), `no ${heavy} dependency`);
  // One set of browser switches for every webview (src-tauri/src/lib.rs BROWSER_ARGS).
  const args = fs.readFileSync(path.join(root, 'src-tauri', 'src', 'lib.rs'), 'utf8');
  for (const arg of ['--renderer-process-limit=1', '--process-per-site', '--in-process-gpu']) assert.ok(args.includes(arg), `WebView2 ${arg}`);
});

test('icons exist for the app, projects and templates', () => {
  for (const file of ['assets/icon.svg', 'assets/icon.png', 'assets/icon-256.png', 'assets/project.svg', 'assets/template.svg', 'src-tauri/icons/icon.ico', 'src-tauri/icons/icon.icns', 'src-tauri/icons/project.ico', 'src-tauri/icons/template.ico']) {
    assert.ok(exists(file), file);
  }
  assert.match(read('assets/icon.svg'), /<svg/);
});

test('Korean and English have the same strings, none empty', async () => {
  const { default: ko } = await import('../../src/i18n/ko.js');
  const { default: en } = await import('../../src/i18n/en.js');
  assert.deepEqual(Object.keys(ko).sort(), Object.keys(en).sort());
  for (const [key, value] of Object.entries(ko)) {
    assert.ok(String(value).trim() && String(en[key]).trim(), `empty: ${key}`);
    const params = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
    assert.equal(params(value), params(en[key]), `placeholders of ${key}`);
  }
});

/** Every file under a folder (recursively) with one of the extensions. */
function walk(dir, exts, out = []) {
  for (const name of list(dir)) {
    const rel = `${dir}/${name}`;
    if (fs.statSync(path.join(root, rel)).isDirectory()) walk(rel, exts, out);
    else if (exts.some((e) => name.endsWith(e))) out.push(rel);
  }
  return out;
}

// Services a video is sent to have to be named (YouTube, TikTok, Facebook live); other programs are not.
test('no third-party product name appears in the app, its documents or its samples', () => {
  const names = /\b(clipchamp|instagram|capcut|premiere pro|final cut|imovie|davinci|staruml|plantuml|mermaid|enterprise architect)\b/i;
  const files = [...walk('src', ['.js', '.css']), ...walk('doc', ['.md']), ...walk('samples', ['.md', '.myvideo']), 'README.md', 'ARCHITECTURE.md', 'index.html'];
  const hits = [];
  for (const file of files) {
    read(file).split('\n').forEach((line, i) => { if (names.test(line)) hits.push(`${file}:${i + 1}: ${line.trim().slice(0, 100)}`); });
  }
  assert.deepEqual(hits, []);
});

test('the names that must never be used are in no file and no file name', () => {
  // Put together here, so that this file does not hold them either.
  const names = new RegExp([['mov', 'avi'], ['gec', 'ata'], ['chili', 'burner'], ['pdf', 'chef'], ['photo', ' ?denoise', ' ?pro'], ['무', '바비']].map((x) => x.join('')).join('|'), 'i');
  const skip = new Set(['node_modules', 'target', 'dist', 'gen', '.git', 'out', 'vendor']);
  const text = /\.(m?js|css|html|md|json|toml|rs|nsh|txt|myvideo|svg|yml|lock|plist|desktop|ps1|sh)$/;
  const hits = [];
  const look = (dir) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (names.test(entry.name)) hits.push(rel);
      if (entry.isDirectory()) { if (!skip.has(entry.name)) look(rel); } else if (text.test(entry.name) && names.test(read(rel))) hits.push(rel);
    }
  };
  look('');
  assert.deepEqual(hits, []);
});

test('the guide and the tutorial exist in both languages, with every picture they show', () => {
  for (const doc of ['UsersGuide', 'Tutorial']) {
    for (const lang of ['', '.en']) {
      const file = `doc/${doc}${lang}.md`;
      assert.ok(exists(file), file);
      const text = read(file);
      const pictures = [...text.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map((m) => m[1]);
      assert.ok(pictures.length >= 5, `${file} has pictures (${pictures.length})`);
      for (const picture of pictures) assert.ok(exists(`doc/${picture}`), `${file}: missing picture ${picture}`);
    }
  }
});

test('the sample projects open and use only the sample media', async () => {
  const { parseProjectText } = await import('../../src/domain/project.js');
  const { SAMPLE_PROJECTS } = await import('../../src/domain/samples.js');
  const media = new Set(list('samples/media'));
  for (const lang of ['ko', 'en']) {
    const files = list(`samples/${lang}`).filter((f) => f.endsWith('.myvideo'));
    assert.equal(files.length, SAMPLE_PROJECTS.length, `samples/${lang}`);
    for (const file of files) {
      const { project } = parseProjectText(read(`samples/${lang}/${file}`));
      assert.ok(project.clips.length > 0, file);
      for (const m of project.media) if (m.path) assert.ok(media.has(m.path.replace(/^sample:/, '')), `${file}: ${m.path}`);
    }
  }
});
