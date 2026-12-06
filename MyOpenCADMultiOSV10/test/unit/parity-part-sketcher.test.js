// Feature parity of the Part, Part Design and Sketcher workbenches with the reference open-source parametric CAD
// program's 1.0 release: one entry per command, mode or option of its lists. Each entry checks that the item exists
// (a command with Korean and English names and its own icon, an object type, a mode) and runs a short check of what
// it does (a volume, an area, a solver result). Defeaturing and projection on a surface need the full kernel: their
// working is checked in parity-defeature.test.js. The entries are in parity-checklist.js; the Part Design ones run in
// parity-partdesign.test.js and parity-hole.test.js.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel } from '../../src/cad/kernel.js';
import { ITEMS } from './parity-checklist.js';

before(async () => { await loadKernel(); });

test('the checklist covers Part, Part Design and Sketcher', () => {
  const by = (wb) => ITEMS.filter((x) => x.wb === wb).length;
  assert.ok(by('Part') >= 60 && by('Part Design') >= 60 && by('Sketcher') >= 80, `${by('Part')} / ${by('Part Design')} / ${by('Sketcher')}`);
});
for (const it of ITEMS.filter((x) => x.wb !== 'Part Design')) test(`${it.wb}: ${it.name}`, it.fn);
