// Every start-page sample builds into an empty document and recomputes without an error, and its
// visible objects have a shape (or lines / a mesh).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/index.js';
import { typeOf } from '../../src/core/types.js';
import { SAMPLES, SAMPLE_GROUPS, buildSample } from '../../src/samples/index.js';
import { hasIcon } from '../../src/icons.js';
import { SHOWCASE_SAMPLES } from '../../src/samples/showcase.js';

before(async () => { await loadKernel(); });

test('sample ids are unique and every sample is in a known group', () => {
  const ids = SAMPLES.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const s of SAMPLES) assert.ok(SAMPLE_GROUPS.some((g) => g.id === s.group), `${s.id}: group ${s.group}`);
  for (const s of SAMPLES) assert.ok(s.ko?.[0] && s.en?.[0] && s.ko?.[1] && s.en?.[1], `${s.id}: names`);
});

test('84 samples in seven groups, each a whole number of rows of six', () => {
  const size = (group) => SAMPLES.filter((s) => s.group === group).length;
  assert.equal(SAMPLES.length, 84);
  assert.equal(size('part'), 12);
  assert.equal(size('partdesign'), 18);
  assert.equal(size('scad'), 12);
  assert.equal(size('other'), 12, 'meshes, points, spreadsheets, render scenes and charts');
  assert.equal(size('draft'), 6, '2D drafting and the traced picture');
  assert.equal(SAMPLE_GROUPS.length, 7);
  for (const g of SAMPLE_GROUPS) assert.ok(size(g.id) > 0 && size(g.id) % 6 === 0, `${g.id}: ${size(g.id)} samples, not whole rows of six`);
  assert.equal(size('engineering'), 12);
  assert.equal(size('drawing'), 12, 'drawings, buildings, surfaces, reverse engineering and sheet metal');
  for (const s of SAMPLES) assert.ok(hasIcon(s.icon), `${s.id}: icon ${s.icon}`);
  for (const g of SAMPLE_GROUPS) assert.ok(/[가-힣]/.test(g.ko) && g.en && !/[가-힣]/.test(g.en), `${g.id}: names`);
  const wbs = (group) => new Set(SAMPLES.filter((s) => s.group === group).map((s) => s.workbench));
  assert.deepEqual([...wbs('engineering')].sort(), ['assembly', 'cam', 'fem', 'inspection', 'material', 'robot']);
  assert.deepEqual([...wbs('drawing')].sort(), ['arch', 'reverse', 'sheetmetal', 'surface', 'techdraw']);
});

for (const language of ['ko', 'en']) {
  test(`every sample of the new groups and the showcase row builds with no object errors or warnings (${language})`, async () => {
    const showcase = new Set(SHOWCASE_SAMPLES.map((s) => s.id));
    for (const sample of SAMPLES.filter((s) => s.group === 'engineering' || s.group === 'drawing' || showcase.has(s.id))) {
      const doc = new CadDocument({ name: sample.id });
      doc.language = language;
      // Built the way the start page does: no kernel on the document until it is attached.
      await buildSample(sample, doc, { R: rep(), language });
      doc.kernel = rep;
      const r = await doc.recompute({ force: true });
      assert.deepEqual(r.errors, [], `${sample.id}: ${JSON.stringify(r.errors)}`);
      const errors = doc.list().map((o) => [o.name, doc.results.get(o.name)?.error]).filter(([, e]) => e);
      assert.deepEqual(errors, [], `${sample.id}: ${JSON.stringify(errors)}`);
      const warned = doc.list().filter((o) => doc.results.get(o.name)?.warnings?.length).map((o) => `${o.name}: ${doc.results.get(o.name).warnings}`);
      assert.deepEqual(warned, [], `${sample.id}: warnings`);
    }
  });
}

for (const sample of SAMPLES) {
  test(`sample ${sample.id} builds and recomputes`, async () => {
    const doc = new CadDocument({ name: sample.id });
    doc.kernel = rep; doc.language = 'en';
    await buildSample(sample, doc, { R: rep(), language: 'en' });
    await doc.recompute();
    const errors = doc.list().map((o) => [o.name, o.type, doc.results.get(o.name)?.error]).filter(([, , e]) => e);
    assert.deepEqual(errors, [], `errors: ${JSON.stringify(errors)}`);
    // Containers, tables, tool and material records and drawing pages are not drawn in the 3D view.
    const drawn = (o) => !['group', 'data', 'page', 'sheet'].includes(typeOf(o.type)?.kind) && !typeOf(o.type)?.group;
    const visible = doc.list().filter((o) => o.view?.Visibility !== false);
    assert.ok(visible.length > 0, 'something is visible');
    for (const o of visible.filter(drawn)) {
      const r = doc.results.get(o.name);
      assert.ok(r && (r.shape || r.lines || r.mesh || r.points || r.cloud || r.labels || r.sheet !== undefined || o.type.startsWith('spreadsheet') || o.type === 'draft.layer' || o.type === 'pd.body' || r.value !== undefined), `${o.name} (${o.type}) shows nothing`);
    }
  });
}
