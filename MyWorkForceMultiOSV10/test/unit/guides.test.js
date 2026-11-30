import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';
import { renderMarkdown } from '../../src/domain/markdown.js';
import { htmlToMarkdown } from '../../src/domain/htmlmd.js';
import { extractFigures, illustrate, placeFigures } from '../../src/ui/figures.js';

const root = new URL('../../', import.meta.url);
const read = (file) => fs.readFileSync(new URL(file, root), 'utf8');
const DOCS = [['UsersGuide.md', 'ko'], ['UsersGuide.en.md', 'en'], ['docs/Tutorial.md', 'ko'], ['docs/Tutorial.en.md', 'en'], ['docs/WQL.md', 'ko'], ['docs/WQL.en.md', 'en']];
const PICTURE = /^!\[[^\]]*\]\((?:\.\.\/)*src\/assets\/guide\/([\w-]+)\.(ko|en)\.jpg\)\s*$/;

describe('Guides', () => {
  test('pictures sit in the text where each guide puts them, and every picture exists in its language', () => {
    for (const [file, lang] of DOCS) {
      const source = read(file);
      const lines = source.split(/\r?\n/).filter((line) => PICTURE.test(line));
      assert.ok(lines.length >= 5, `${file} has pictures`);
      for (const line of lines) {
        const [, id, pictureLang] = PICTURE.exec(line);
        assert.equal(pictureLang, lang, `${file}: ${id} is in the guide's language`);
        assert.ok(fs.existsSync(new URL(`src/assets/guide/${id}.${lang}.jpg`, root)), `${file}: ${id}.${lang}.jpg exists`);
      }
      const { text, figures } = extractFigures(source);
      assert.equal(figures.length, lines.length, file);
      const html = illustrate(placeFigures(renderMarkdown(text), figures));
      assert.equal((html.match(/<figure /g) || []).length, figures.length, file);
      assert.doesNotMatch(html, /MWFFIGURE/);
      // Between paragraphs, lists or tables — not one picture beside each chapter.
      assert.match(html, /<\/(p|ol|ul|table|pre)><figure /);
    }
  });

  test('every tutorial chapter with steps shows what to look for', () => {
    for (const file of ['docs/Tutorial.md', 'docs/Tutorial.en.md']) {
      const chapters = read(file).replace(/\r\n/g, '\n').split(/\n(?=## )/).slice(1).filter((chunk) => /^## \d+\./.test(chunk) && /\n1\. /.test(chunk));
      assert.ok(chapters.length >= 15, `${file} has ${chapters.length} chapters`);
      for (const chapter of chapters) {
        assert.match(chapter, /\n!\[/, `${file}: ${chapter.split('\n')[0]} has a picture`);
        assert.match(chapter, /\*\*(확인|Check)\*\*/, `${file}: ${chapter.split('\n')[0]} has a check`);
      }
    }
  });

  test('a numbered list that goes on after a picture keeps its numbers, both ways', () => {
    const html = renderMarkdown('1. a\n\nPICTURE\n\n2. b\n3. c');
    assert.match(html, /<ol start="2"><li>b<\/li><li>c<\/li><\/ol>/);
    assert.equal(htmlToMarkdown(html), '1. a\n\nPICTURE\n\n2. b\n3. c');
  });
});
