// Disc images and the menu of a DVD.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { cdSectors, cueText, jobText } from '../../src/convert/disc-image.js';
import { chapterTimes, discButtons, menuEntries, menuPages, menuSize } from '../../src/convert/disc-menu.js';
import { sourceMark } from '../../scripts/wasm.mjs';

test('menu: several videos get a title each, a single one a button for each chapter', () => {
  const many = menuEntries([{ name: 'a', seconds: 60 }, { name: 'b', seconds: 400 }]);
  assert.deepEqual(many.map((m) => [m.title, m.chapter, m.at]), [[2, 1, 9], [3, 1, 20]]);
  const scenes = menuEntries([{ name: 'film', seconds: 901 }], { minutes: 5, pal: true, sceneName: (n) => `s${n}` });
  assert.deepEqual(scenes.map((m) => [m.title, m.chapter, m.name]), [[1, 1, 's1'], [1, 2, 's2'], [1, 3, 's3']]);
  assert.equal(menuEntries([{ name: 'short', seconds: 20 }], { minutes: 5 }).length, 1);
  // NTSC units are 15 pictures of 1001/30000 s: the chapters drift a little.
  assert.ok(Math.abs(chapterTimes(1000, 5, false)[2] - 600.6) < 0.01);
});

test('menu: buttons lie on the page, apart from each other, on even places of the disc', () => {
  for (const pal of [true, false]) for (const wide of [true, false]) for (const count of [1, 2, 5, 6, 7, 20]) {
    const size = menuSize(pal, wide);
    const entries = menuEntries(Array.from({ length: count }, (_, i) => ({ name: `v${i}`, seconds: 60 })));
    const pages = menuPages(entries, size);
    assert.equal(pages.flatMap((p) => p.entries).length, count);
    for (const page of pages) {
      const list = discButtons(page, size);
      for (const [x, y, w, h] of list) {
        assert.ok(x >= 0 && y >= 0 && x + w <= 720 && y + h <= size.height, `${[x, y, w, h]}`);
        assert.ok([x, y, w, h].every((n) => n % 2 === 0));
      }
      for (const [i, a] of list.entries()) for (const b of list.slice(i + 1)) assert.ok(a[0] + a[2] <= b[0] || b[0] + b[2] <= a[0] || a[1] + a[3] <= b[1] || b[1] + b[3] <= a[1], `${pal} ${wide} ${count}: ${a} meets ${b}`);
    }
    const turns = pages.flatMap((p) => p.buttons.filter((b) => b.to[2]).map((b) => b.to[2]));
    assert.equal(turns.length, (pages.length - 1) * 2);
    assert.ok(turns.every((n) => n >= 1 && n <= pages.length));
  }
});

test('disc images: the list of an audio CD and the job for the module', () => {
  assert.equal(cdSectors(2353 * 1000), 1001);
  assert.equal(cdSectors(10), 300);
  const cue = cueText('a "b".bin', [{ name: 'one', sectors: 4575 }, { name: 'two', sectors: 300 }]);
  assert.match(cue, /^FILE "a 'b'.bin" BINARY\r\n  TRACK 01 AUDIO\r\n    TITLE "one"\r\n    INDEX 01 00:00:00\r\n  TRACK 02 AUDIO\r\n    TITLE "two"\r\n    INDEX 01 01:01:00/);
  const job = jobText({ video: true, label: 'A\nB', clock: 5.5, pal: true, vobs: [{ size: 9 }], pages: [{ blob: { size: 4 }, buttons: [[1, 2, 3, 4, 5, 6, 7]] }] });
  assert.equal(job, 'video 1\nlabel A B\nclock 5\npal 1\nvob 9\npage 4\nbutton 1 2 3 4 5 6 7\n');
});

test('disc.wasm is as new as the crate (npm run wasm)', () => {
  assert.equal(JSON.parse(fs.readFileSync(new URL('../../src/convert/disc.wasm.json', import.meta.url), 'utf8')).source, sourceMark());
});
