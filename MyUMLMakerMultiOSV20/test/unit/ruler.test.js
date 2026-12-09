// The rulers' numbers: never crowded, on a major grid line, and spread out as the zoom changes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { RULER_LABEL_MIN_PX, rulerLabelEvery } from '../../src/views/diagram.js';

test('ruler numbers stand at least 100 px apart on the screen at every zoom and grid size', () => {
  assert.equal(RULER_LABEL_MIN_PX, 100);
  for (const minor of [2, 5, 10, 15, 20, 25, 40, 50]) {
    for (let z = 0.1; z <= 4; z += 0.05) {
      const every = rulerLabelEvery(minor, z);
      assert.ok(every * minor * z >= RULER_LABEL_MIN_PX - 1e-9, `grid ${minor}, zoom ${z.toFixed(2)}: ${every * minor * z} px`);
      assert.equal(every % 5, 0, 'numbers only on major grid lines (every 5 steps)');
      // Not wider than needed: half the spacing would already crowd (or it is the first major line).
      assert.ok(every === 5 || (every / 2) * minor * z < RULER_LABEL_MIN_PX, `grid ${minor}, zoom ${z.toFixed(2)}: no wider than needed`);
    }
  }
});

test('with a 10 px grid: every 200 at 50 %, every 100 at 100 %, every 50 at 200 % (as the guides say)', () => {
  assert.deepEqual([0.5, 1, 2].map((z) => rulerLabelEvery(10, z) * 10), [200, 100, 50]);
});
