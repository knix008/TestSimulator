// Feature parity of the Part Design hole: the hole entries of the checklist in parity-checklist.js (thread
// standards, fits, head cuts and screw presets, drill point, taper, thread depth and hand, modelled thread).
import { test, before } from 'node:test';
import { loadKernel } from '../../src/cad/kernel.js';
import { ITEMS } from './parity-checklist.js';

before(async () => { await loadKernel(); });

for (const it of ITEMS.filter((x) => x.wb === 'Part Design' && x.name.startsWith('hole'))) test(`${it.wb}: ${it.name}`, it.fn);
