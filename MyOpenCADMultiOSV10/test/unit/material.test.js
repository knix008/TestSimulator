// Material workbench: the library, material objects (values, look, assignment), the editor and assign commands,
// mass from material, the library CSV, names and icons.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import { TYPES } from '../../src/core/types.js';
import { hasIcon } from '../../src/icons.js';
import '../../src/wb/index.js';
import { COMMANDS, command, workbench } from '../../src/wb/registry.js';
import { LIBRARY, libraryOf, libraryGroups, materialObjectOf, solverMaterialOf, valuesOf } from '../../src/wb/material-lib.js';
import { addMaterial, assignMaterial, unassignMaterial, massReport, libraryCsv, propsFromLibrary } from '../../src/wb/material.js';

before(async () => { await loadKernel(); });

async function docWithBoxes() {
  const doc = new CadDocument({ name: 'M' }); doc.kernel = rep; doc.language = 'en';
  const a = doc.addObject('part.box', { props: { Length: 100, Width: 10, Height: 10 } }).name;
  const b = doc.addObject('part.cylinder', { props: { Radius: 5, Height: 20 } }).name;
  await doc.recompute();
  return { doc, a, b };
}

test('the library has the common engineering materials with sane values', () => {
  assert.ok(LIBRARY.length >= 100, `${LIBRARY.length} materials`);
  for (const id of ['steel-1020', 'stainless-304', 'al-6061', 'al-7075', 'titanium', 'copper', 'brass', 'abs', 'pla', 'nylon', 'glass', 'oak', 'wood-pine', 'concrete']) assert.ok(libraryOf(id), id);
  for (const m of LIBRARY) {
    assert.ok(m.ko && m.en, `${m.id} names`);
    assert.ok(m.Density > 0 && m.YoungsModulus > 0 && m.PoissonRatio >= 0 && m.PoissonRatio < 0.5, `${m.id} values`);
    assert.match(m.Color, /^#[0-9a-f]{6}$/i, `${m.id} colour`);
  }
  // Units: steel E in MPa, aluminium density in kg/m³.
  assert.equal(libraryOf('steel-1020').YoungsModulus, 200000);
  assert.equal(libraryOf('al-6061').Density, 2700);
  const groups = libraryGroups();
  assert.equal(groups.reduce((s, g) => s + g.items.length, 0), LIBRARY.length, 'every material in one group');
  for (const g of groups) assert.ok(/[가-힣]/.test(g.ko) && g.en, g.family);
  const sm = solverMaterialOf(valuesOf(libraryOf('al-6061')));
  assert.deepEqual([sm.E, sm.nu, sm.density, sm.yield], [69000, 0.33, 2700, 276]);
});

test('a material object: assigned objects take its colour; reassigning moves them; unassigning keeps the colour', async () => {
  const { doc, a, b } = await docWithBoxes();
  const al = addMaterial(doc, { libraryId: 'al-6061', objects: [a] });
  const cu = addMaterial(doc, { libraryId: 'copper', objects: [b] });
  await doc.recompute();
  assert.equal(doc.get(a).view.ShapeColor, libraryOf('al-6061').Color);
  assert.equal(doc.get(b).view.ShapeColor, libraryOf('copper').Color);
  assert.equal(materialObjectOf(doc, a).name, al);
  assert.equal(doc.results.get(al).material.Density, 2700);
  assignMaterial(doc, cu, [a]);
  assert.deepEqual(doc.get(al).props.Objects, []);
  assert.deepEqual(doc.get(cu).props.Objects, [b, a]);
  await doc.recompute();
  assert.equal(doc.get(a).view.ShapeColor, libraryOf('copper').Color);
  unassignMaterial(doc, [a]);
  assert.equal(materialObjectOf(doc, a), null);
  // The material object stays out of the tree path of its objects.
  assert.ok(doc.roots().some((o) => o.name === a));
  // Korean names when the document is Korean.
  doc.language = 'ko';
  const ti = addMaterial(doc, { libraryId: 'titanium', objects: [] });
  assert.equal(doc.get(ti).props.MaterialName, libraryOf('titanium').ko);
});

test('mass from material: volume × density, with the centre of mass', async () => {
  const { doc, a, b } = await docWithBoxes();
  addMaterial(doc, { libraryId: 'steel-1020', objects: [a] });
  await doc.recompute();
  const rows = massReport(doc, [a, b]);
  const steel = rows.find((r) => r.name === a);
  assert.ok(Math.abs(steel.mass - 10000e-9 * 7900) < 1e-9, `${steel.mass} kg`);
  assert.deepEqual(steel.centerOfMass.map((x) => Math.round(x * 1000) / 1000), [50, 5, 5]);
  assert.equal(rows.find((r) => r.name === b).mass, null, 'no material: no mass');
});

/** A stand-in for the app. */
function fakeApp(doc, { selection = [], form = null } = {}) {
  const app = {
    sel: selection, notes: [], reports: [], saved: [], tasks: [],
    hasDoc: () => true, doc: () => doc, lang: () => 'en',
    selectedObjects: () => [...new Set(app.sel.map((s) => s.obj))],
    selection: () => app.sel,
    hasShape: (n) => Boolean(doc.results.get(n)?.shape),
    transact: (label, fn) => doc.transact(label, fn),
    recompute: () => doc.recompute(),
    notify: (kind, text) => app.notes.push([kind, text]),
    report: (text, kind) => app.reports.push([text, kind]),
    select: (list) => { app.sel = list.map((obj) => ({ obj, sub: '' })); },
    form: async (spec) => (form ? { ...Object.fromEntries(spec.fields.filter((f) => f.key).map((f) => [f.key, f.value])), ...form } : null),
    openTask: (n) => app.tasks.push(n),
    saveFile: async (name, data) => { app.saved.push([name, data]); return name; },
  };
  return app;
}

test('commands: library, assign, editor, mass, list, export', async () => {
  const { doc, a, b } = await docWithBoxes();
  let app = fakeApp(doc, { selection: [{ obj: a, sub: '' }], form: { id: 'brass' } });
  const brass = await command('mat.library').run(app);
  assert.equal(doc.get(brass).props.LibraryId, 'brass');
  assert.deepEqual(doc.get(brass).props.Objects, [a]);
  // Assign from the library to the cylinder: a new material object.
  app = fakeApp(doc, { selection: [{ obj: b, sub: '' }], form: { pick: 'pla' } });
  const pla = await command('mat.assign').run(app);
  assert.equal(doc.get(pla).props.LibraryId, 'pla');
  assert.equal(materialObjectOf(doc, b).name, pla);
  // Assign an existing document material.
  app = fakeApp(doc, { selection: [{ obj: b, sub: '' }], form: { pick: `doc:${brass}` } });
  await command('mat.assign').run(app);
  assert.equal(materialObjectOf(doc, b).name, brass);
  // Editor: own values make it custom; loading a library entry replaces them.
  app = fakeApp(doc, { selection: [{ obj: brass, sub: '' }], form: { Density: 8000, library: '(keep)' } });
  assert.ok(command('mat.editor').enabled(app));
  await command('mat.editor').run(app);
  assert.equal(doc.get(brass).props.Density, 8000);
  assert.equal(doc.get(brass).props.LibraryId, 'custom');
  app = fakeApp(doc, { selection: [{ obj: brass, sub: '' }], form: { library: 'al-7075' } });
  await command('mat.editor').run(app);
  assert.equal(doc.get(brass).props.LibraryId, 'al-7075');
  assert.equal(doc.get(brass).props.Density, libraryOf('al-7075').Density);
  // Mass of everything with a material; list; export.
  app = fakeApp(doc);
  const rows = command('mat.massProperties').run(app);
  assert.equal(rows.length, 2);
  assert.ok(app.reports.some(([t]) => t.startsWith('Total')));
  const listed = command('mat.report').run(app);
  assert.equal(listed.length, 2);
  await command('mat.exportLibrary').run(app);
  const csv = app.saved[0][1].split('\r\n');
  assert.equal(csv.length, LIBRARY.length + 1);
  assert.ok(csv[0].startsWith('id,name_en,name_ko,family,Density'));
  assert.equal(libraryCsv(), app.saved[0][1]);
  // Unassign.
  app = fakeApp(doc, { selection: [{ obj: a, sub: '' }] });
  assert.ok(command('mat.unassign').enabled(app));
  await command('mat.unassign').run(app);
  assert.equal(materialObjectOf(doc, a), null);
  // New custom material opens its task.
  app = fakeApp(doc, { selection: [{ obj: a, sub: '' }] });
  const custom = await command('mat.new').run(app);
  assert.equal(doc.get(custom).props.LibraryId, 'custom');
  assert.deepEqual(app.tasks, [custom]);
});

test('types, commands, icons and the workbench', () => {
  const t = TYPES.get('mat.material');
  assert.ok(t.ko && t.en && hasIcon(t.icon));
  for (const p of t.props) assert.ok(p.ko && p.en, p.key);
  const cmds = [...COMMANDS.values()].filter((c) => c.id.startsWith('mat.'));
  assert.ok(cmds.length >= 8);
  for (const c of cmds) assert.ok(c.ko && c.en && c.tipKo && c.tipEn && /[가-힣]/.test(c.ko) && c.icon.startsWith('mat') && hasIcon(c.icon), c.id);
  assert.equal(new Set(cmds.map((c) => c.icon)).size, cmds.length);
  const wb = workbench('material');
  assert.equal(wb.order, 85); assert.equal(wb.icon, 'matWorkbench');
  assert.ok(/워크벤치/.test(wb.tipKo));
  assert.deepEqual(Object.keys(propsFromLibrary('abs')).sort(), ['Color', 'Density', 'LibraryId', 'MaterialName', 'Metallic', 'PoissonRatio', 'Roughness', 'SpecificHeat', 'ThermalConductivity', 'ThermalExpansion', 'UltimateStrength', 'YieldStrength', 'YoungsModulus'].sort());
});
