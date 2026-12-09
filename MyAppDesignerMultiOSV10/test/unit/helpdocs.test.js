// Help document windows (src/domain/helpdocs.js): document addresses, the chapter
// list from the page headings and find in page. The tutorial video is not part of
// the program: cargo xtask tutorial video writes it to the project folder only.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  chapterEntries, currentChapter, DOC_KINDS, docFile, docLabel, docUrl, docWindowTitle, findOffsets, headingText, isDocKind, stepMatch,
} from '../../src/domain/helpdocs.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('document kinds, window labels and page addresses', () => {
  assert.deepEqual(Object.keys(DOC_KINDS), ['guide', 'tutorial']);
  assert.ok(isDocKind('guide') && isDocKind('tutorial') && !isDocKind('video') && !isDocKind('settings') && !isDocKind('toString'));
  assert.equal(docLabel('guide'), 'doc-guide');
  assert.equal(docUrl('guide', 'ko'), 'docs/UsersGuide.html');
  assert.equal(docUrl('guide', 'en'), 'docs/UsersGuide.en.html');
  assert.equal(docUrl('tutorial', 'en'), 'docs/Tutorial.en.html');
  assert.equal(docUrl('video', 'ko'), null);
  assert.equal(docFile('tutorial', 'ko'), 'Tutorial.html');
  assert.equal(docWindowTitle('사용 설명서'), 'MyAppDesigner — 사용 설명서');
  for (const kind of ['guide', 'tutorial']) for (const lang of ['ko', 'en']) assert.ok(fs.existsSync(path.join(root, docUrl(kind, lang))), `${docUrl(kind, lang)} exists`);
});

test('chapter list from the h2/h3 headings (anchor marks dropped, headings without id skipped)', () => {
  const nodes = [
    { tagName: 'H1', id: 'title', textContent: 'Guide' },
    { tagName: 'H2', id: 'start', textContent: 'Getting started #' },
    { tagName: 'H3', id: 'first', textContent: '  First   run  #' },
    { tagName: 'H3', id: '', textContent: 'No anchor' },
    { tagName: 'H4', id: 'deep', textContent: 'Too deep' },
    { tagName: 'h2', id: 'menus', textContent: 'Menus' },
  ];
  assert.deepEqual(chapterEntries(nodes), [
    { id: 'start', level: 2, text: 'Getting started' },
    { id: 'first', level: 3, text: 'First run' },
    { id: 'menus', level: 2, text: 'Menus' },
  ]);
  assert.deepEqual(chapterEntries(null), []);
  assert.equal(headingText('시작하기 #'), '시작하기');
  // The chapter being read: the last heading at or above the top of the view.
  const entries = chapterEntries(nodes);
  assert.equal(currentChapter(entries, [-500, -20, 300], 40), 'first');
  assert.equal(currentChapter(entries, [100, 300, 900], 40), null);
  assert.equal(currentChapter(entries, [-900, -800, 10], 40), 'menus');
});

test('the chapter list of the real guide pages', () => {
  const html = fs.readFileSync(path.join(root, 'docs', 'UsersGuide.html'), 'utf8');
  const nodes = [...html.matchAll(/<(h[23]) id="([^"]+)"[^>]*>([\s\S]*?)<\/\1>/g)].map((m) => ({ tagName: m[1], id: m[2], textContent: m[3].replace(/<[^>]+>/g, '') }));
  const entries = chapterEntries(nodes);
  assert.ok(entries.filter((e) => e.level === 2).length >= 8, 'chapters');
  assert.ok(entries.every((e) => !e.text.endsWith('#')));
});

test('find in page: every match, ignoring case; next/previous wrap around', () => {
  assert.deepEqual(findOffsets('Class class CLASS', 'class'), [0, 6, 12]);
  assert.deepEqual(findOffsets('aaaa', 'aa'), [0, 2], 'matches do not overlap');
  assert.deepEqual(findOffsets('다이어그램 다이어그램', '그램'), [3, 9]);
  assert.deepEqual(findOffsets('text', ''), []);
  assert.deepEqual(findOffsets(null, 'x'), []);
  assert.equal(stepMatch(3, -1), 0);
  assert.equal(stepMatch(3, 2), 0);
  assert.equal(stepMatch(3, 0, true), 2);
  assert.equal(stepMatch(3, -1, true), 2);
  assert.equal(stepMatch(0, 0), -1);
});
