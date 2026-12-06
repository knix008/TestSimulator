// Documentation checks: the generated HTML pages (scripts/build-docs.mjs), the
// links and pictures inside them, the README build commands, the Korean and
// English guides having the same chapters, and the shortcut table in the
// guides covering every shortcut the Settings › Shortcuts tab lists.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const docs = path.join(root, 'docs');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const PAGES = ['UsersGuide.html', 'UsersGuide.en.html', 'Tutorial.html', 'Tutorial.en.html'];

test('the four HTML documents exist and are complete pages', () => {
  for (const name of PAGES) {
    const file = path.join(docs, name);
    assert.ok(fs.existsSync(file), `${name} is missing — run npm run build:docs`);
    const html = fs.readFileSync(file, 'utf8');
    assert.ok(html.length > 2000, `${name} is too small (${html.length} bytes)`);
    assert.match(html, /^<!doctype html>/i, `${name} starts with a doctype`);
    assert.match(html, /<title>[^<]+<\/title>/, `${name} has a title`);
    assert.match(html, /<main>[\s\S]*<h1[^>]*>/, `${name} has a heading`);
    assert.match(html, /prefers-color-scheme: dark/, `${name} has dark colours`);
  }
  for (const name of ['UsersGuide.html', 'UsersGuide.en.html']) {
    const html = fs.readFileSync(path.join(docs, name), 'utf8');
    assert.ok(html.length > 30000, `${name} holds the whole guide`);
    assert.match(html, /<nav class="toc"[^>]*>[\s\S]*<li class="h2">/, `${name} has a table of contents`);
  }
});

test('the web build gets the same documents (public/docs)', () => {
  for (const name of PAGES) {
    const copy = path.join(root, 'public', 'docs', name);
    assert.ok(fs.existsSync(copy), `public/docs/${name} is missing — run npm run build:docs`);
    assert.equal(fs.readFileSync(copy, 'utf8'), fs.readFileSync(path.join(docs, name), 'utf8'), `public/docs/${name} is out of date`);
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

test('every relative link and picture in the documents resolves', async (t) => {
  for (const name of PAGES) {
    const html = fs.readFileSync(path.join(docs, name), 'utf8');
    const targets = relativeTargets(html);
    await t.test(`${name}: links and pictures`, () => {
      const missing = targets.filter((target) => !fs.existsSync(path.join(docs, target.value))).map((target) => `${target.kind}="${target.value}"`);
      assert.deepEqual(missing, [], `${name}: these do not exist (pictures: npm run doc:images, then npm run build:docs)`);
    });
  }
});

/** Picture names a Markdown document shows: images/<language>/<name>.webp, in order. */
const pictures = (markdown, language) => [...markdown.matchAll(new RegExp(`\\]\\(images/${language}/([a-z0-9-]+)\\.webp\\)`, 'g'))].map((m) => m[1]);

test('the tutorial documents show the tutorial pictures of npm run doc:images, in the same order in both languages', () => {
  const source = read('scripts/make-doc-images.mjs');
  const shots = [...source.slice(source.indexOf('const SHOTS')).matchAll(/^\s*'([a-z0-9-]+)'\s*:/gm)].map((m) => m[1]);
  const tutorialShots = shots.filter((name) => name.startsWith('t-'));
  assert.ok(tutorialShots.length >= 5, 'tutorial scenes (t-*) found in scripts/make-doc-images.mjs');
  const ko = pictures(read('doc/Tutorial.md'), 'ko');
  const en = pictures(read('doc/Tutorial.en.md'), 'en');
  assert.ok(ko.length >= 5, 'doc/Tutorial.md shows pictures');
  assert.deepEqual(en, ko, 'doc/Tutorial.en.md shows the same pictures as doc/Tutorial.md, in the same order');
  for (const name of ko) {
    assert.ok(name.startsWith('t-'), `doc/Tutorial.md: ${name}.webp is not a tutorial picture (t-*)`);
    assert.ok(tutorialShots.includes(name), `doc/Tutorial.md: ${name}.webp is not a scene of scripts/make-doc-images.mjs`);
  }
  const order = ko.map((name) => tutorialShots.indexOf(name));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'the tutorial pictures appear in the order of the tutorial scenes');
  for (const [file, language] of [['doc/UsersGuide.md', 'ko'], ['doc/UsersGuide.en.md', 'en']]) {
    for (const name of pictures(read(file), language)) assert.ok(!name.startsWith('t-') || tutorialShots.includes(name), `${file}: ${name}.webp is not a tutorial scene`);
  }
});

test('README names the build commands', () => {
  const readme = read('README.md');
  for (const command of ['build:win', 'build:mac', 'build:linux', 'build:all']) {
    assert.ok(readme.includes(`npm run ${command}`), `README.md mentions npm run ${command}`);
  }
  const scripts = JSON.parse(read('package.json')).scripts;
  for (const command of ['build:win', 'build:mac', 'build:linux', 'build:all']) assert.ok(scripts[command], `package.json has ${command}`);
});

/** h2 headings outside fenced code. */
function chapters(markdown) {
  let fenced = false;
  const out = [];
  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    else if (!fenced && /^##\s+\S/.test(line)) out.push(line.replace(/^##\s+/, '').trim());
  }
  return out;
}

test('the Korean and English guides have the same chapters', () => {
  const ko = chapters(read('doc/UsersGuide.md'));
  const en = chapters(read('doc/UsersGuide.en.md'));
  assert.ok(ko.length >= 10, `doc/UsersGuide.md has its chapters (${ko.length})`);
  assert.equal(en.length, ko.length, `chapters: ko ${ko.length} (${ko.join(' | ')}) vs en ${en.length} (${en.join(' | ')})`);
});

/** SHORTCUT_LIST of src/popup.js — [key, Korean, English] — parsed from the text (popup.js only runs in a browser). */
function shortcutList() {
  const source = read('src/popup.js');
  const block = /export const SHORTCUT_LIST\s*=\s*\[([\s\S]*?)\r?\n\];/.exec(source);
  assert.ok(block, 'SHORTCUT_LIST found in src/popup.js');
  const entries = [...block[1].matchAll(/\[\s*'([^']+)'\s*,\s*'([^']+)'\s*,\s*(['"])((?:(?!\3).)+)\3\s*\]/g)].map((m) => ({ key: m[1], ko: m[2], en: m[4] }));
  assert.ok(entries.length > 20, `SHORTCUT_LIST parsed (${entries.length} entries)`);
  return entries;
}

/** Cells of a Markdown table row (\| is a pipe inside a cell, \` a backtick; code-span ticks dropped). */
function tableCells(line) {
  let row = line.trim().replace(/^\|/, '');
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  return row.split(/(?<!\\)\|/).map((cell) => {
    const text = cell.trim();
    const code = /^(`+) ?(.*?) ?\1$/.exec(text);
    return code ? code[2] : text.replace(/\\([|`])/g, '$1');
  });
}

test('the shortcut table of each guide lists every shortcut of Settings › Shortcuts', () => {
  const list = shortcutList();
  for (const [file, language] of [['doc/UsersGuide.md', 'ko'], ['doc/UsersGuide.en.md', 'en']]) {
    // Key / command pairs of the tables: | key | command | key | command |
    const pairs = new Set();
    for (const line of read(file).split(/\r?\n/).filter((text) => text.trim().startsWith('|'))) {
      const cells = tableCells(line);
      for (let i = 0; i + 1 < cells.length; i += 2) pairs.add(`${cells[i]} => ${cells[i + 1].replace(/…$/, '')}`);
    }
    const missing = list.map((entry) => `${entry.key} => ${entry[language].replace(/…$/, '')}`).filter((pair) => !pairs.has(pair));
    assert.deepEqual(missing, [], `${file}: shortcut rows missing`);
  }
});

test('any number of tutorial steps the documents give is the real one', () => {
  const src = read('src/ui/tutorial.js');
  const steps = [...src.slice(src.indexOf('export const STEPS')).matchAll(/^\s*\{\s*id:\s*'[A-Za-z0-9_]+'/gm)].length;
  assert.ok(steps > 10, `STEPS found in src/ui/tutorial.js (${steps})`);
  for (const [file, pattern] of [['doc/UsersGuide.md', /(\d+)\s*단계/g], ['doc/UsersGuide.en.md', /(\d+) steps/g], ['doc/Tutorial.md', /(\d+)\s*단계/g], ['doc/Tutorial.en.md', /(\d+) steps/g]]) {
    const counts = [...read(file).matchAll(pattern)].map((m) => Number(m[1])).filter((n) => n > 20);
    for (const count of counts) assert.equal(count, steps, `${file}: the guided tour has ${steps} steps, not ${count}`);
  }
});
