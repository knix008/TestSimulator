// Feature parity of the Part Design workbench: the Part Design entries of the checklist in parity-checklist.js
// (the hole entries run in parity-hole.test.js).
import { test, before } from 'node:test';
import { loadKernel } from '../../src/cad/kernel.js';
import { ITEMS } from './parity-checklist.js';

before(async () => { await loadKernel(); });

for (const it of ITEMS.filter((x) => x.wb === 'Part Design' && !x.name.startsWith('hole'))) test(`${it.wb}: ${it.name}`, it.fn);
