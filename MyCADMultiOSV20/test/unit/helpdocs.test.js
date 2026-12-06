// The help document windows: which page, text size steps, chapters.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chapterEntries, currentChapter, DOC_KINDS, docFile, isDocKind, stepZoom } from '../../src/domain/helpdocs.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('help docs: every kind has a page in both languages, and the pages exist', () => {
  assert.ok(isDocKind('guide') && isDocKind('tutorial') && !isDocKind('toString'));
  for (const kind of Object.keys(DOC_KINDS)) {
    for (const lang of ['ko', 'en']) {
      const file = docFile(kind, lang);
      assert.ok(fs.existsSync(path.join(root, 'doc', file)), `doc/${file}`);
      const html = fs.readFileSync(path.join(root, 'doc', file), 'utf8');
      assert.match(html, /<nav[\s>]/, `${file}: an outline for the left side`);
      assert.match(html, /<img /, `${file}: pictures`);
    }
  }
  assert.equal(docFile('guide', 'fr'), 'UsersGuide.html', 'other languages read Korean');
  assert.equal(docFile('nope', 'ko'), null);
});

test('help docs: text size steps stay in range', () => {
  assert.equal(stepZoom(100, 1), 110);
  assert.equal(stepZoom(100, -1), 90);
  assert.equal(stepZoom(200, 1), 200);
  assert.equal(stepZoom(70, -1), 70);
  assert.equal(stepZoom(133, 1), 110, 'an odd size starts from 100');
});

test('help docs: chapters and the one being read', () => {
  const h = (tagName, id, text) => ({ tagName, id, textContent: ` ${text} ` });
  const chapters = chapterEntries([h('H2', 'a', 'One'), h('H3', '', 'skip'), h('H3', 'b', 'Two'), h('H2', 'c', 'Three')]);
  assert.deepEqual(chapters, [{ id: 'a', level: 2, text: 'One' }, { id: 'b', level: 3, text: 'Two' }, { id: 'c', level: 2, text: 'Three' }]);
  assert.equal(currentChapter(chapters, [-300, 20, 500]), 'b');
  assert.equal(currentChapter(chapters, [100, 200, 300]), 'a', 'before the first heading: the first chapter');
  assert.equal(currentChapter([], []), null);
});
