// Technical drawing: pages, views (hidden-line projection), projection groups, sections, details, dimensions attached to
// the model, annotations and the bill of materials compose into a page, and the page writes SVG, DXF and PDF.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument } from '../../src/core/document.js';
import '../../src/wb/index.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';
import { TYPES } from '../../src/core/types.js';
import { newPage, addToPage, measure, TD_TYPES } from '../../src/wb/techdraw.js';
import { composePage, pageSvg, pageDxf, pagePdf, pdfTextOk, groupLayout, dimOffsetFor, ownerAt, bomRows, pageFrames } from '../../src/wb/techdraw-compose.js';
import { pathToPolylines, arcPoints, viewTransform, circleThrough, clipPolylineCircle, pageSize, formatValue, polylineCircle } from '../../src/wb/techdraw-geom.js';
import TD_ICONS from '../../src/icons-wb/techdraw.js';

before(async () => { await loadKernel(); });

/** A document with a plate (60 × 40 × 10) with a hole (radius 8) and a page. */
async function plateDoc() {
  const doc = new CadDocument({ name: 'td' });
  doc.kernel = rep; doc.language = 'en';
  const box = doc.addObject('part.box', { props: { Length: 60, Width: 40, Height: 10 } });
  const hole = doc.addObject('part.cylinder', { props: { Radius: 8, Height: 30, Placement: { base: [30, 20, -10], axis: [0, 0, 1], angle: 0 } } });
  const cut = doc.addObject('part.cut', { props: { Base: box.name, Tool: hole.name } });
  const page = newPage(doc, { paper: 'A3' });
  await doc.recompute();
  return { doc, page, part: cut.name };
}

const errorsOf = (doc) => doc.list().map((o) => [o.name, doc.results.get(o.name)?.error]).filter(([, e]) => e);

test('geometry: arcs, paths, transforms and circles', () => {
  const pl = pathToPolylines('M 5 0 A 5 5 0 0 0 -5 0 A 5 5 0 0 0 5 0 Z');
  assert.equal(pl.length, 1);
  for (const p of pl[0]) assert.ok(Math.abs(Math.hypot(p[0], p[1]) - 5) < 1e-6, 'points stay on the circle');
  const arc = arcPoints([10, 0], 10, 10, 0, 0, 1, [0, 10]);
  assert.deepEqual(arc[arc.length - 1], [0, 10]);
  assert.ok(Math.abs(Math.hypot(...arc[3]) - 10) < 1e-6);
  const rel = pathToPolylines('m 1 1 l 2 0 l 0 2 z');
  assert.deepEqual(rel[0], [[1, 1], [3, 1], [3, 3], [1, 1]]);
  const T = viewTransform({ anchor: [100, 100], center: [10, 10], scale: 2, rotation: 90 });
  const p = T.toPage([12, 10]);
  assert.ok(Math.abs(p[0] - 100) < 1e-9 && Math.abs(p[1] - 96) < 1e-9, `rotated (${p})`);
  const back = T.toUV(p);
  assert.ok(Math.abs(back[0] - 12) < 1e-9 && Math.abs(back[1] - 10) < 1e-9);
  const c = circleThrough([1, 0], [0, 1], [-1, 0]);
  assert.ok(Math.abs(c.r - 1) < 1e-12 && Math.abs(c.c[0]) < 1e-12);
  assert.equal(circleThrough([0, 0], [1, 1], [2, 2]), null);
  const clipped = clipPolylineCircle([[-10, 0], [10, 0]], [0, 0], 3);
  assert.deepEqual(clipped[0].map((q) => q.map((v) => Math.round(v * 1e9) / 1e9)), [[-3, 0], [3, 0]]);
  assert.ok(polylineCircle(pl[0]));
  assert.deepEqual(pageSize('A4', 'Portrait'), [210, 297]);
  assert.equal(formatValue(12.5, 2), '12.5');
  assert.equal(formatValue(3, 2), '3');
});

test('measure: distances, radii and angles from points, lines and circles', () => {
  assert.equal(measure('Distance', [{ kind: 'point', p: [0, 0] }, { kind: 'point', p: [3, 4] }]).value, 5);
  assert.equal(measure('DistanceX', [{ kind: 'line', a: [0, 0], b: [3, 4] }]).value, 3);
  assert.equal(measure('DistanceY', [{ kind: 'line', a: [0, 0], b: [3, 4] }]).value, 4);
  assert.equal(measure('Radius', [{ kind: 'circle', c: [1, 1], r: 2 }]).value, 2);
  assert.equal(measure('Diameter', [{ kind: 'circle', c: [1, 1], r: 2 }]).value, 4);
  assert.ok(Math.abs(measure('Angle', [{ kind: 'line', a: [0, 0], b: [1, 0] }, { kind: 'line', a: [0, 0], b: [1, 1] }]).value - 45) < 1e-9);
  const pl = measure('Distance', [{ kind: 'point', p: [0, 5] }, { kind: 'line', a: [-1, 0], b: [4, 0] }]);
  assert.equal(pl.value, 5, 'point to line');
  assert.throws(() => measure('Angle', [{ kind: 'point', p: [0, 0] }]));
});

test('workbench: commands start with td., each with its own icon, in Korean and English', () => {
  const wb = WORKBENCHES.get('techdraw');
  assert.ok(wb, 'the workbench is registered');
  assert.equal(wb.order, 70); assert.equal(wb.icon, 'tdWorkbench');
  const ids = [...COMMANDS.keys()].filter((id) => id.startsWith('td.'));
  assert.ok(ids.length >= 25, `${ids.length} commands`);
  const icons = new Set();
  for (const id of ids) {
    const c = COMMANDS.get(id);
    assert.ok(c.icon.startsWith('td') && TD_ICONS[c.icon], `${id}: own icon ${c.icon}`);
    assert.ok(!icons.has(c.icon), `${id}: icon ${c.icon} used twice`); icons.add(c.icon);
    assert.ok(/[가-힣]/.test(c.ko) && c.en && !/[가-힣]/.test(c.en), `${id}: names`);
    assert.ok(c.tipKo && c.tipEn, `${id}: tips`);
  }
  for (const t of TD_TYPES) assert.ok(TYPES.has(t) && t.startsWith('td.'), t);
});

test('a view projects the part with visible and hidden lines and references', async () => {
  const { doc, page, part } = await plateDoc();
  const view = doc.transact('v', () => addToPage(doc, page, 'td.view', { Source: [part], Orientation: 'Top', X: 120, Y: 150, HardHidden: true }));
  await doc.recompute();
  assert.deepEqual(errorsOf(doc), []);
  const p = doc.results.get(view.name).td.views.Main;
  assert.ok(p.visible.length >= 2, 'outline and hole');
  assert.ok(Math.abs(p.box.x1 - p.box.x0 - 60) < 0.01 && Math.abs(p.box.y1 - p.box.y0 - 40) < 0.01, `box ${JSON.stringify(p.box)}`);
  assert.ok(p.circles.some((c) => Math.abs(c.r - 8) < 1e-6), 'the hole is a circle seen as a circle');
  assert.ok(p.lines.length >= 4 && p.verts.length >= 8);
  const front = doc.transact('v2', () => addToPage(doc, page, 'td.view', { Source: [part], Orientation: 'Front', X: 120, Y: 80, HardHidden: true }));
  await doc.recompute();
  assert.ok(doc.results.get(front.name).td.views.Main.hidden.length >= 2, 'the hole shows as hidden lines from the front');
  const model = composePage(doc, page.name);
  assert.equal(model.width, 420); assert.equal(model.height, 297);
  assert.ok(model.prims.some((x) => x.owner === front.name && x.dash === 'hidden'), 'hidden lines drawn dashed');
  doc.setProp(front.name, 'HardHidden', false);
  await doc.recompute();
  assert.ok(!composePage(doc, page.name).prims.some((x) => x.owner === front.name && x.dash === 'hidden'), 'and left out when off');
  assert.ok(model.prims.some((x) => x.owner === view.name && x.dash === 'center'), 'centre mark on the hole');
  // The view sits at its X / Y (page y down: 297 - 150).
  const b = model.boxes.get(view.name);
  assert.ok(Math.abs((b.x0 + b.x1) / 2 - 120) < 1 && Math.abs((b.y0 + b.y1) / 2 - 147) < 1, JSON.stringify(b));
  assert.equal(ownerAt(model, [120, 147], { skip: [page.name] }), view.name);
});

test('dimensions follow the model: references, free points and dragging', async () => {
  const { doc, page, part } = await plateDoc();
  const view = doc.transact('v', () => addToPage(doc, page, 'td.view', { Source: [part], Orientation: 'Top', X: 150, Y: 150 }));
  await doc.recompute();
  const p = doc.results.get(view.name).td.views.Main;
  const long = p.lines.find((l) => Math.abs(Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]) - 60) < 1e-6);
  const hole = p.circles.find((c) => Math.abs(c.r - 8) < 1e-6);
  const dims = doc.transact('d', () => [
    addToPage(doc, page, 'td.dimension', { DimType: 'Distance', View: view.name, References: [{ obj: long.obj, subs: [long.sub] }] }),
    addToPage(doc, page, 'td.dimension', { DimType: 'Diameter', View: view.name, References: [{ obj: hole.obj, subs: [hole.sub] }] }),
    addToPage(doc, page, 'td.dimension', { DimType: 'DistanceY', View: view.name, Points: [[0, 0, 0], [0, 40, 0]] }),
    addToPage(doc, page, 'td.dimension', { DimType: 'Distance', Points: [[20, 20, 0], [50, 20, 0]] }),
  ]);
  await doc.recompute();
  assert.deepEqual(errorsOf(doc), []);
  assert.equal(doc.results.get(dims[0].name).value, 60);
  assert.equal(doc.results.get(dims[1].name).value, 16);
  assert.equal(doc.results.get(dims[2].name).value, 40);
  let model = composePage(doc, page.name);
  const texts = (n) => model.prims.filter((x) => x.owner === n && x.t === 'text').map((x) => x.text);
  assert.deepEqual(texts(dims[0].name), ['60']);
  assert.deepEqual(texts(dims[1].name), ['⌀16']);
  assert.deepEqual(texts(dims[3].name), ['30'], 'a free dimension measures the page at the page scale');
  // The model changes: the attached dimension follows.
  const box = doc.list().find((o) => o.type === 'part.box');
  doc.setProp(box.name, 'Length', 80);
  await doc.recompute();
  assert.equal(doc.results.get(dims[0].name).value, 80, 'the edge is longer now');
  // Dragging the dimension line changes its offset.
  model = composePage(doc, page.name);
  const h = model.handles.get(dims[0].name);
  const moved = dimOffsetFor(h, [h.a[0] + h.n[0] * 20, h.a[1] + h.n[1] * 20]);
  assert.ok(Math.abs(moved.Offset - 20) < 1e-9);
  // Tolerances and override.
  doc.setProp(dims[0].name, 'TolerancePlus', 0.1); doc.setProp(dims[0].name, 'ToleranceMinus', -0.1);
  await doc.recompute();
  model = composePage(doc, page.name);
  assert.deepEqual(model.prims.filter((x) => x.owner === dims[0].name && x.t === 'text').map((x) => x.text), ['80 ±0.1']);
});

test('projection groups lay out first and third angle views', async () => {
  const { doc, page, part } = await plateDoc();
  const g = doc.transact('g', () => addToPage(doc, page, 'td.projGroup', { Source: [part], Projections: ['Front', 'Top', 'Right', 'Isometric'], X: 150, Y: 150, ScaleType: 'Page' }));
  await doc.recompute();
  assert.deepEqual(errorsOf(doc), []);
  const views = doc.results.get(g.name).td.views;
  assert.deepEqual(Object.keys(views).sort(), ['Front', 'Isometric', 'Right', 'Top']);
  let frames = pageFrames(doc, page);
  const at = (sub) => frames.get(`${g.name}|${sub}`).T.anchor;
  assert.ok(at('Top')[1] < at('Front')[1], 'third angle: top above front');
  assert.ok(at('Right')[0] > at('Front')[0], 'third angle: right view to the right');
  doc.setProp(page.name, 'ProjectionType', 'First angle');
  await doc.recompute();
  frames = pageFrames(doc, page);
  assert.ok(at('Top')[1] > at('Front')[1], 'first angle: top below front');
  assert.ok(at('Right')[0] < at('Front')[0], 'first angle: right view to the left');
  const lay = groupLayout({ Front: { box: { x0: 0, y0: 0, x1: 10, y1: 10 } }, Right: { box: { x0: 0, y0: 0, x1: 20, y1: 10 } } }, { Front: [0, 0], Right: [1, 0] }, 1, 5);
  assert.deepEqual(lay.Right, [20, -0]);
});

test('section and detail views', async () => {
  const { doc, page, part } = await plateDoc();
  const view = doc.transact('v', () => addToPage(doc, page, 'td.view', { Source: [part], Orientation: 'Top', X: 100, Y: 150 }));
  const sec = doc.transact('s', () => addToPage(doc, page, 'td.section', { BaseView: view.name, Direction: 'Up', SectionLabel: 'A', X: 100, Y: 60 }));
  const det = doc.transact('d', () => addToPage(doc, page, 'td.detail', { BaseView: view.name, AnchorU: 38, AnchorV: 20, Radius: 6, ScaleFactor: 3, Reference: 'B', X: 300, Y: 100 }));
  await doc.recompute();
  assert.deepEqual(errorsOf(doc), []);
  const s = doc.results.get(sec.name).td.views.Main;
  assert.ok(s.cut.length > 0, 'the cut faces are there for the hatching');
  const d = doc.results.get(det.name).td.views.Main;
  assert.ok(d.visible.length > 0 && d.visible.flat().every((q) => Math.hypot(q[0] - 38, q[1] - 20) <= 6 + 1e-6), 'clipped to the circle');
  const model = composePage(doc, page.name, { lang: 'en' });
  assert.ok(model.prims.some((x) => x.owner === sec.name && x.layer === 'HATCH'), 'hatched');
  assert.ok(model.prims.some((x) => x.owner === sec.name && x.t === 'text' && x.text === 'SECTION A-A'));
  assert.ok(model.prims.some((x) => x.owner === det.name && x.t === 'text' && /DETAIL B \(3:1\)/.test(x.text)));
  assert.ok(model.prims.some((x) => x.owner === det.name && x.t === 'circle' && x.dash === 'phantom'), 'detail circle on the base view');
  const ko = composePage(doc, page.name, { lang: 'ko' });
  assert.ok(ko.prims.some((x) => x.t === 'text' && x.text === '단면 A-A'));
});

test('annotations, symbols and the bill of materials', async () => {
  const { doc, page, part } = await plateDoc();
  const view = doc.transact('v', () => addToPage(doc, page, 'td.view', { Source: [part], Orientation: 'Top', X: 100, Y: 150 }));
  const items = doc.transact('a', () => [
    addToPage(doc, page, 'td.text', { Text: 'NOTE\nLINE 2', X: 30, Y: 60, Frame: true }),
    addToPage(doc, page, 'td.balloon', { Text: '1', View: view.name, Target: [10, 10, 0], X: 60, Y: 200 }),
    addToPage(doc, page, 'td.leader', { Text: 'M8', View: view.name, Target: [30, 20, 0], X: 0, Y: 0 }),
    addToPage(doc, page, 'td.symbol', { SymbolType: 'SurfaceMachined', Text: 'Ra 1.6', X: 200, Y: 200 }),
    addToPage(doc, page, 'td.symbol', { SymbolType: 'WeldFillet', Text: 'a5', View: view.name, Target: [0, 0, 0], X: 220, Y: 220, AllAround: true }),
    addToPage(doc, page, 'td.symbol', { SymbolType: 'Datum', Text: 'A', X: 240, Y: 180 }),
    addToPage(doc, page, 'td.centerLine', { Mode: 'Points', View: view.name, Points: [[0, 20, 0], [60, 20, 0]] }),
    addToPage(doc, page, 'td.hatch', { View: view.name, Points: [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0]] }),
    addToPage(doc, page, 'td.bom', { X: 20, Y: 280 }),
  ]);
  await doc.recompute();
  assert.deepEqual(errorsOf(doc), []);
  const model = composePage(doc, page.name);
  assert.deepEqual(model.errors, []);
  for (const o of items) assert.ok(model.prims.some((x) => x.owner === o.name), `${o.type} draws something`);
  assert.deepEqual(model.prims.filter((x) => x.owner === items[0].name && x.t === 'text').map((x) => x.text), ['NOTE', 'LINE 2']);
  assert.ok(model.prims.filter((x) => x.owner === items[7].name).length > 3, 'hatch lines');
  const rows = bomRows(doc, page);
  assert.equal(rows.length, 1); assert.equal(rows[0].qty, 1);
  // The title block shows the page's fields.
  doc.setProp(page.name, 'Title', 'PLATE'); doc.setProp(page.name, 'Scale', 0.5);
  await doc.recompute();
  const m2 = composePage(doc, page.name);
  assert.ok(m2.prims.some((x) => x.owner === page.name && x.text === 'PLATE'));
  assert.ok(m2.prims.some((x) => x.owner === page.name && x.text === '1:2'));
});

test('a page writes SVG, DXF and a vector PDF', async () => {
  const { doc, page, part } = await plateDoc();
  doc.transact('v', () => {
    const v = addToPage(doc, page, 'td.view', { Source: [part], Orientation: 'Front', X: 150, Y: 150, HardHidden: true });
    addToPage(doc, page, 'td.dimension', { DimType: 'DistanceX', View: v.name, Points: [[0, 0, 0], [60, 0, 0]] });
    addToPage(doc, page, 'td.text', { Text: 'Plate (x2)', X: 30, Y: 40 });
  });
  await doc.recompute();
  const model = composePage(doc, page.name);
  const svg = pageSvg(model);
  assert.match(svg, /^<\?xml/);
  assert.match(svg, /width="420mm" height="297mm" viewBox="0 0 420 297"/);
  assert.match(svg, /stroke-dasharray/);
  assert.ok(svg.includes('Plate (x2)'));
  const grouped = pageSvg(model, { groups: true, standalone: false });
  assert.ok(grouped.includes(`data-owner="${page.name}"`));
  const dxf = pageDxf(model);
  assert.match(dxf, /\nENTITIES\n/); assert.match(dxf, /\nHIDDEN\n/); assert.match(dxf, /\nDIMENSIONS\n/);
  assert.ok(dxf.includes('Plate (x2)'));
  assert.ok(dxf.trim().endsWith('EOF'));
  assert.ok(pdfTextOk(model));
  const pdf = pagePdf(model, { title: 'Plate' });
  const text = new TextDecoder('latin1').decode(pdf);
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.match(text, /\/MediaBox \[0 0 1190\.55 841\.89\]/);
  assert.ok(text.includes('(Plate \\(x2\\)) Tj'));
  const xref = Number(/startxref\n(\d+)/.exec(text)[1]);
  assert.ok(text.slice(xref).startsWith('xref'), 'the cross-reference offset is right');
  doc.setProp(page.name, 'Title', '판');
  await doc.recompute();
  assert.equal(pdfTextOk(composePage(doc, page.name)), false, 'Korean text needs the picture PDF');
});

test('removing a view leaves the page and its other items working', async () => {
  const { doc, page, part } = await plateDoc();
  const [v] = doc.transact('v', () => [
    addToPage(doc, page, 'td.view', { Source: [part], X: 100, Y: 100 }),
    addToPage(doc, page, 'td.text', { Text: 'A', X: 10, Y: 10 }),
  ]);
  await doc.recompute();
  doc.removeObjects([v.name]);
  await doc.recompute();
  const model = composePage(doc, page.name);
  assert.equal(doc.get(page.name).props.Items.length, 1);
  assert.ok(model.prims.some((x) => x.t === 'text' && x.text === 'A'));
});
