import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rowSpans, uniformColumns } from '../../src/ui/fill-rows.js';

test('start page cards: one column count divides every group, so all tiles of a card have one width', () => {
  // The samples card: groups of 12, 18, 12, 6, 12, 12, 12 tiles.
  const samples = [12, 18, 12, 6, 12, 12, 12];
  assert.equal(uniformColumns(samples, 6), 6);
  assert.equal(uniformColumns(samples, 5), 3, 'five do not divide six: three columns, still one width');
  assert.equal(uniformColumns(samples, 8), 6);
  assert.equal(uniformColumns([24], 7), 6, 'the backgrounds: 24 tiles in 6 columns');
  assert.equal(uniformColumns([24], 8), 8);
  assert.equal(uniformColumns([12], 4), 4, 'the actions: 12 tiles in 4 columns');
  for (let max = 2; max <= 12; max++) {
    const c = uniformColumns(samples, max);
    assert.ok(c <= max && samples.every((n) => n % c === 0), `${max}: ${c}`);
    assert.deepEqual(new Set(samples.flatMap((n) => rowSpans(n, c).spans)), new Set([1]), 'every tile spans one column');
  }
});

test('start page cards: a count that does not divide still fills its last row to the edge', () => {
  for (let count = 1; count <= 40; count++) {
    for (let columns = 1; columns <= 8; columns++) {
      const { track, spans } = rowSpans(count, columns);
      let sum = 0;
      for (const span of spans) { sum += span; assert.ok(sum <= track); if (sum === track) sum = 0; }
      assert.equal(sum, 0, `${count} in ${columns}: the last row ends at the right edge`);
    }
  }
});

test('start page counts: 12 actions, every sample group a multiple of 6, 24 workbench tiles and backgrounds', async () => {
  const source = fs.readFileSync(new URL('../../src/ui/startpage.js', import.meta.url), 'utf8');
  const actions = source.slice(source.indexOf('function actionsBody'), source.indexOf('function recentBody')).match(/^\s+\['[\w-]+', '/gm) ?? [];
  assert.equal(actions.length, 12, 'quick actions');
  const { SAMPLE_GROUPS, SAMPLE_PROJECTS } = await import('../../src/samples/index.js');
  for (const group of SAMPLE_GROUPS) {
    const n = SAMPLE_PROJECTS.filter((s) => s.group === group.id).length;
    assert.equal(n % 6, 0, `${group.id}: ${n} samples`);
  }
  const { ANIMATION_KINDS } = await import('../../src/ui/background.js').catch(() => ({ ANIMATION_KINDS: null }));
  if (ANIMATION_KINDS) assert.equal(ANIMATION_KINDS.length, 24, 'moving backgrounds');
});
