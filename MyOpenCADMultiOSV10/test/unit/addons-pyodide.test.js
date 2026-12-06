// The Python add-ons of the catalogue and the Plot module, run in the real Python (Pyodide from node_modules) on a
// headless program. Node versions that keep WebAssembly stack switching behind a flag run these again in a child.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { nodeHasJspi, startNodePython } from './python-helpers.mjs';
import { CATALOGUE } from '../../src/addons/catalogue.js';
import { chartSvgOf } from '../../src/wb/plot-lib.js';

if (!nodeHasJspi() && !process.env.MYOPENCAD_PY_CHILD) {
  test('Python add-ons under Node (run again with WebAssembly stack switching)', { timeout: 600000 }, () => {
    const r = spawnSync(process.execPath, ['--experimental-wasm-jspi', '--test-reporter=tap', fileURLToPath(import.meta.url)], { encoding: 'utf8', timeout: 590000, env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT')), MYOPENCAD_PY_CHILD: '1' } });
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    const failed = out.split('\n').filter((l) => /^\s*not ok /.test(l));
    assert.equal(r.status, 0, `the Python add-on tests failed:\n${failed.join('\n')}\n${out.slice(-4000)}`);
    assert.match(out, /# pass [1-9]/);
  });
} else {
  let py = null;
  const session = async () => { py ??= await startNodePython(); return py; };
  const run = async (code, filename = '<test>') => {
    const { session: s } = await session();
    const r = await s.run(code, { filename, mode: 'exec' });
    if (!r.ok) assert.fail(r.error);
    return r;
  };
  const fresh = (name) => run(`import App\nfor d in list(App.listDocuments().values()):\n    App.closeDocument(d.Name)\nApp.newDocument('${name}')`);
  const objects = async () => { const { env } = await session(); return env.state.active.list(); };
  const solid = async (name) => {
    const { env } = await session();
    const d = env.state.active; await d.recompute();
    const o = d.list().find((x) => x.name === name || x.label === name);
    assert.ok(o, `${name} is there`);
    const r = d.results.get(o.name);
    assert.equal(r?.error ?? null, null, `${name}: ${r?.error}`);
    assert.ok(r?.shape, `${name} has a shape`);
    return o;
  };

  const macros = CATALOGUE.filter((a) => a.language === 'python' && a.kind === 'macro');
  const made = { 'spur-gear': 'Gear', 'box-with-lid': 'Lid', honeycomb: 'Honeycomb', 'involute-spline': 'SplineShaft' };

  test('Python starts for the add-ons', { timeout: 180000 }, async () => {
    await run('import App, Part, Gui, Plot\nprint(Plot.current())');
  });

  for (const a of macros.filter((x) => made[x.id])) {
    test(`add-on ${a.id} runs and makes its solid`, { timeout: 180000 }, async () => {
      await fresh(a.id.replace(/-/g, '_'));
      await run(a.files[a.main], `<addon ${a.id}/${a.main}>`);
      await solid(made[a.id]);
    });
  }

  test('add-on bom-sheet lists the solids of the document in a spreadsheet', { timeout: 180000 }, async () => {
    await fresh('bom');
    await run("import App\ndoc = App.ActiveDocument\nb = doc.addObject('Part::Box', 'Box')\nc = doc.addObject('Part::Cylinder', 'Cyl')\ndoc.recompute()");
    const bom = CATALOGUE.find((x) => x.id === 'bom-sheet');
    await run(bom.files[bom.main], '<addon bom-sheet>');
    await run("import App\ns = App.ActiveDocument.getObject('BOM')\nassert s.get('B2') in ('Box', 'Cyl'), s.get('B2')\nassert s.get('C4') == 'Total'\nassert abs(float(s.get('D4')) - (1000 + 3.141592653589793 * 4 * 10)) < 1, s.get('D4')");
  });

  test('add-on fasteners adds a workbench whose commands make bolts, nuts and washers', { timeout: 180000 }, async () => {
    const { env } = await session();
    await fresh('fasteners');
    const fasteners = CATALOGUE.find((x) => x.id === 'fasteners');
    await run(fasteners.files[fasteners.main], '<addon fasteners>');
    const names = env.state.defined.map((c) => c.name);
    for (const c of ['Fastener_HexBolt', 'Fastener_HexNut', 'Fastener_Washer', 'Fastener_NextSize']) assert.ok(names.includes(c), c);
    assert.ok(env.state.workbenches.length >= 1, 'a workbench');
    await run("import Gui\nGui.runCommand('Fastener_HexBolt')\nGui.runCommand('Fastener_HexNut')\nGui.runCommand('Fastener_NextSize')\nGui.runCommand('Fastener_Washer')");
    const list = await objects();
    const bolt = list.find((o) => /^Bolt_/.test(o.label) || /^Bolt_/.test(o.name));
    const nut = list.find((o) => /^Nut_/.test(o.label) || /^Nut_/.test(o.name));
    const washer = list.find((o) => /^Washer_/.test(o.label) || /^Washer_/.test(o.name));
    assert.ok(bolt && nut && washer, list.map((o) => o.label).join(', '));
    await solid(bolt.name); await solid(nut.name); await solid(washer.name);
  });

  test('the Plot module makes a chart with series, labels and a log scale, and saves it', { timeout: 180000 }, async () => {
    const { env } = await session();
    await fresh('plots');
    await run(`
import Plot, math
c = Plot.figure('Decay')
Plot.plot([0, 1, 2, 3, 4], [1000, 100, 10, 1, 0.1], name='measured', marker='circle')
Plot.plot([0, 1, 2, 3, 4], [math.exp(6.9 - 2.3 * x) for x in range(5)], name='model', style='dashed')
Plot.hist([1, 2, 2, 3, 3, 3], bins=3, name='spread')
Plot.xlabel('time (s)'); Plot.ylabel('count'); Plot.grid(True); Plot.legend(True)
Plot.yscale('log')
assert Plot.current() == c
assert Plot.charts() == [c]
svg = Plot.svg()
assert svg.count('class="plot-series"') == 2, svg.count('class="plot-series"')
Plot.save('decay.svg')
try:
    Plot.save('decay.png')
    raise AssertionError('a PNG without a window')
except RuntimeError as e:
    assert 'svg' in str(e)
Plot.show()
`);
    const doc = env.state.active;
    await doc.recompute();
    const chart = doc.list().find((o) => o.type === 'plot.chart');
    assert.equal(doc.get(chart.name).props.YLog, true);
    assert.equal(doc.list().filter((o) => o.type === 'plot.series').length, 3);
    const svg = chartSvgOf(doc, chart.name);
    assert.match(svg, /class="plot-xlabel"[^>]*>time \(s\)</);
    assert.match(String(env.state.files.get('decay.svg')), /^<svg/);
    assert.ok(env.state.commands.includes('plot.show'), 'the chart tab opens');
  });
}
