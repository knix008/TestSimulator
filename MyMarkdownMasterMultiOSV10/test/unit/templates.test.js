// Built-in templates (start page › Templates): every one has a picture — a sample photo that exists in
// public/sample-images or its own SVG banner — and the picture goes under the note's title.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { TEMPLATE_LIBRARY, templatePicture, templateText, withPicture } from '../../src/domain/template-library.js';

test('templates: 50, each with a picture (an existing sample photo or an SVG banner)', () => {
  assert.equal(TEMPLATE_LIBRARY.length, 50);
  for (const entry of TEMPLATE_LIBRARY) {
    for (const lang of ['ko', 'en']) {
      const picture = templatePicture(entry, lang, '<svg viewBox="0 0 24 24"><path d="M4 4h16"/></svg>');
      if (picture.photo) assert.ok(existsSync(new URL(`../../public/sample-images/${picture.file}`, import.meta.url)), `${entry.id}: ${picture.file} (npm run samples)`);
      else {
        assert.match(picture.file, /^template-[a-z0-9-]+\.svg$/, entry.id);
        assert.match(picture.svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"[\s\S]*<\/svg>\n$/, entry.id);
        assert.ok(picture.svg.includes(entry.name[lang].replace(/&/g, '&amp;')), `${entry.id}: banner shows the name`);
      }
    }
  }
});

test('templates: the picture goes right under the title, keeping the template’s own blank lines', () => {
  for (const entry of TEMPLATE_LIBRARY) {
    const text = templateText(entry.id, 'ko');
    const out = withPicture(text, 'pic.png');
    const lines = out.split('\n');
    const at = lines.indexOf('![[pic.png]]');
    assert.ok(at > 0, entry.id);
    const before = lines.slice(0, at).filter((l) => l.trim());
    const last = before[before.length - 1];
    assert.ok(/^# /.test(last) || last === '---', `${entry.id}: after "${last}"`);
    assert.equal(out.replace('![[pic.png]]\n', '').replace(/\n+/g, '\n'), text.replace(/\n+/g, '\n'), `${entry.id}: nothing else changed`);
  }
});
