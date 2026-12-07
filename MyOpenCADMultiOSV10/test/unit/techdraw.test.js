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
import TD_ICONS_BASE from '../../src/icons-wb/techdraw.js';
import GAPS_ICONS from '../../src/icons-wb/gaps.js';
const TD_ICONS = { ...TD_ICONS_BASE, ...Object.fromEntries(Object.entries(GAPS_ICONS).filter(([k]) => k.startsWith('td'))) };
import fs from 'node:fs';
import { planAutoDimensions, dimensionTextBoxes, framePageBox } from '../../src/wb/techdraw-autodim.js';
import { leaderPropsFromPage, centerPropsFromPage, subOffset, frameOf } from '../../src/wb/techdraw-compose.js';
import { detailBoundary, clipSegmentConvex, insideConvex, alignSnap, axisOf, boxesOverlap } from '../../src/wb/techdraw-geom.js';
import { loadOutlineFont, outlineText, outlineWith, covers, isCollection, fontCount, splitFontReply } from '../../src/cad/font-outline.js';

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

// ───────────────────────── automatic dimensions, alignment, detail boundaries, editable points, section refs, PDF text

/** A plate (60 × 40 × 10) with four ⌀8 holes, a ⌀16 hole in the middle and a R5 notch at one corner. */
async function holePlateDoc() {
  const doc = new CadDocument({ name: 'td' });
  doc.kernel = rep; doc.language = 'en';
  const box = doc.addObject('part.box', { props: { Length: 60, Width: 40, Height: 10 } });
  const cyl = (x, y, r) => doc.addObject('part.cylinder', { props: { Radius: r, Height: 30, Placement: { base: [x, y, -10], axis: [0, 0, 1], angle: 0 } } }).name;
  const tools = doc.addObject('part.fuse', { props: { Shapes: [cyl(15, 10, 4), cyl(45, 10, 4), cyl(15, 30, 4), cyl(45, 30, 4), cyl(30, 20, 8), cyl(60, 40, 5)] } });
  const cut = doc.addObject('part.cut', { props: { Base: box.name, Tool: tools.name } });
  const page = newPage(doc, { paper: 'A3' });
  const g = doc.transact('g', () => addToPage(doc, page, 'td.projGroup', { Source: [cut.name], Projections: ['Front', 'Top', 'Right', 'Isometric'], X: 150, Y: 150, ScaleType: 'Page' }));
  await doc.recompute();
  return { doc, page, part: cut.name, box: box.name, group: g.name };
}

const dimTexts = (doc, model) => model.prims.filter((x) => x.t === 'text' && doc.get(x.owner)?.type === 'td.dimension').map((x) => x.text);

test('automatic dimensions: overall size once per direction, holes, radii and positions, without overlaps', async () => {
  const { doc, page, group, box } = await holePlateDoc();
  let model = composePage(doc, page.name);
  const targets = [...model.frames.values()].filter((f) => f.name === group);
  const plan = planAutoDimensions(model, targets, { style: 'Baseline' });
  const names = doc.transact('auto', () => plan.map((p) => addToPage(doc, page, 'td.dimension', p.props).name));
  await doc.recompute();
  assert.deepEqual(errorsOf(doc), []);
  model = composePage(doc, page.name);
  const toHole = (n) => doc.get(n).props.References.some((r) => r.subs.some((x) => /^Edge/.test(x)));
  const values = (type) => names.filter((n) => doc.get(n).props.DimType === type && toHole(n)).map((n) => Math.round(doc.results.get(n).value * 1000) / 1000).sort((a, b) => a - b);
  // Overall: X 60 and Z 10 in the front view, Y 40 in the top view; nothing twice.
  const overall = names.filter((n) => [60, 40, 10].includes(doc.results.get(n).value) && /^Distance[XY]$/.test(doc.get(n).props.DimType) && !doc.get(n).props.References[0].subs.some((s) => /^Edge/.test(s)));
  assert.deepEqual(overall.map((n) => doc.results.get(n).value).sort((a, b) => a - b), [10, 40, 60], 'one overall dimension per direction');
  assert.ok(names.every((n) => doc.get(n).props.References?.length), 'every dimension is attached to the model');
  const texts = dimTexts(doc, model);
  assert.ok(texts.includes('⌀16') && texts.includes('4×⌀8') && texts.includes('R5'), texts.join(' | '));
  assert.equal(texts.filter((t) => /⌀8$/.test(t)).length, 1, 'each hole size once');
  assert.deepEqual(values('DistanceX'), [15, 30, 45], 'baseline hole positions from the left edge');
  assert.deepEqual(values('DistanceY'), [10, 20, 30], 'and from the bottom edge');
  // No two dimension texts overlap; no text sits on a view.
  const boxes = [...dimensionTextBoxes(model, doc).values()].flat();
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.ok(!boxesOverlap(boxes[i], boxes[j]), `texts ${i} and ${j} overlap`);
  const views = [...model.frames.values()].map(framePageBox);
  for (const b of boxes) for (const v of views) assert.ok(!boxesOverlap(b, v), 'a dimension text on a view');
  // They follow the model like hand-placed ones.
  doc.setProp(box, 'Height', 12);
  await doc.recompute();
  assert.deepEqual(errorsOf(doc), []);
  assert.ok(names.some((n) => doc.results.get(n).value === 12) && !names.some((n) => doc.results.get(n).value === 10 && doc.get(n).props.DimType === 'DistanceY' && !toHole(n)), 'the overall height follows the model');
  // Running it again adds nothing.
  const again = planAutoDimensions(composePage(doc, page.name), targets, { existing: names.map((n) => ({ ...doc.get(n).props, value: doc.results.get(n).value })) });
  assert.deepEqual(again.map((p) => p.props.DimType), [], 'no duplicates');
});

test('automatic dimensions: chain style puts hole positions one after the other', async () => {
  const { doc, page, group } = await holePlateDoc();
  const model = composePage(doc, page.name);
  const top = [...model.frames.values()].filter((f) => f.name === group && f.sub === 'Top');
  const plan = planAutoDimensions(model, top, { style: 'Chain', overall: false, radii: false });
  const names = doc.transact('auto', () => plan.map((p) => addToPage(doc, page, 'td.dimension', p.props).name));
  await doc.recompute();
  const xs = names.filter((n) => doc.get(n).props.DimType === 'DistanceX').map((n) => doc.results.get(n).value);
  assert.deepEqual(xs, [15, 15, 15]);
  const offsets = new Set(names.filter((n) => doc.get(n).props.DimType === 'DistanceX').map((n) => { const d = doc.get(n); const f = frameOf(model.frames, group, 'Top'); return Math.round((Math.min(...doc.results.get(n).td.points.map((q) => f.T.toPage(q)[1])) - d.props.Offset) * 1000); }));
  assert.equal(offsets.size, 1, 'a chain is on one line');
});

test('geometry: detail boundaries, convex clipping, alignment snapping and axes', () => {
  const rect = detailBoundary('Rectangle', [0, 0], { width: 10, height: 4 });
  assert.equal(rect.poly.length, 4);
  assert.deepEqual(clipSegmentConvex([-20, 0], [20, 0], rect.poly), [[-5, 0], [5, 0]]);
  assert.equal(clipSegmentConvex([-20, 5], [20, 5], rect.poly), null);
  const round = detailBoundary('Rounded rectangle', [0, 0], { width: 10, height: 10, corner: 2 });
  assert.ok(round.poly.length > 8 && round.poly.every((p) => Math.abs(p[0]) <= 5 + 1e-9 && Math.abs(p[1]) <= 5 + 1e-9));
  assert.ok(!insideConvex([4.9, 4.9], round.poly), 'the rounded corner is cut off');
  assert.ok(insideConvex([4.9, 0], round.poly));
  assert.equal(detailBoundary('Circle', [1, 1], { radius: 3 }).r, 3);
  const snap = alignSnap([100, 50], [[101.5, 200], [300, 49]], 2);
  assert.deepEqual([snap.dx, snap.dy], [1.5, -1]);
  assert.deepEqual(snap.guides, [{ x: 101.5 }, { y: 49 }]);
  assert.deepEqual(alignSnap([0, 0], [[10, 10]], 2), { dx: 0, dy: 0, guides: [] });
  assert.equal(axisOf([0, 0, -1]), 2); assert.equal(axisOf([0.7, 0.7, 0]), null);
});

test('detail views: rectangle and rounded rectangle boundaries clip and draw', async () => {
  const { doc, page, part } = await plateDoc();
  const view = doc.transact('v', () => addToPage(doc, page, 'td.view', { Source: [part], Orientation: 'Top', X: 100, Y: 150 }));
  const [rect, rounded] = doc.transact('d', () => [
    addToPage(doc, page, 'td.detail', { BaseView: view.name, Boundary: 'Rectangle', AnchorU: 38, AnchorV: 20, Width: 12, Height: 8, ScaleFactor: 3, Reference: 'B', X: 300, Y: 100 }),
    addToPage(doc, page, 'td.detail', { BaseView: view.name, Boundary: 'Rounded rectangle', AnchorU: 0, AnchorV: 0, Radius: 6, ScaleFactor: 2, Reference: 'C', X: 300, Y: 200 }),
  ]);
  await doc.recompute();
  assert.deepEqual(errorsOf(doc), []);
  const d = doc.results.get(rect.name).td.views.Main;
  assert.ok(d.visible.length > 0 && d.visible.flat().every((q) => Math.abs(q[0] - 38) <= 6 + 1e-6 && Math.abs(q[1] - 20) <= 4 + 1e-6), 'clipped to the rectangle');
  assert.deepEqual(d.box, { x0: 32, y0: 16, x1: 44, y1: 24 });
  assert.equal(d.circle, undefined);
  const model = composePage(doc, page.name);
  for (const o of [rect, rounded]) {
    const outlines = model.prims.filter((x) => x.owner === o.name && x.t === 'line' && x.closed);
    assert.ok(outlines.some((x) => x.dash === 'phantom'), `${o.props.Boundary}: boundary on the base view`);
    assert.ok(outlines.some((x) => !x.dash), `${o.props.Boundary}: boundary around the enlarged view`);
    assert.ok(!model.prims.some((x) => x.owner === o.name && x.t === 'circle'), 'no circle');
  }
  assert.ok(model.prims.some((x) => x.owner === rect.name && x.t === 'text' && /DETAIL B \(3:1\)/.test(x.text)));
});

test('view alignment: locked views follow their base, group views move along their projection line', async () => {
  const { doc, page, part } = await plateDoc();
  const [a, b] = doc.transact('v', () => [
    addToPage(doc, page, 'td.view', { Source: [part], Orientation: 'Front', X: 100, Y: 150 }),
    addToPage(doc, page, 'td.view', { Source: [part], Orientation: 'Right', X: 250, Y: 120, AlignTo: null }),
  ]);
  doc.setProp(b.name, 'AlignTo', a.name); doc.setProp(b.name, 'AlignMode', 'Horizontal');
  await doc.recompute();
  let frames = pageFrames(doc, page);
  assert.equal(frames.get(`${b.name}|Main`).T.anchor[1], frames.get(`${a.name}|Main`).T.anchor[1], 'same height');
  assert.equal(frames.get(`${b.name}|Main`).T.anchor[0], 250, 'its own column');
  doc.setProp(a.name, 'Y', 100);
  await doc.recompute();
  frames = pageFrames(doc, page);
  assert.equal(frames.get(`${b.name}|Main`).T.anchor[1], 297 - 100, 'it follows the base');
  doc.setProp(b.name, 'AlignMode', 'Vertical');
  await doc.recompute();
  frames = pageFrames(doc, page);
  assert.equal(frames.get(`${b.name}|Main`).T.anchor[0], 100);
  // Projection group: the top view moves only up and down, the right view only across.
  const g = doc.transact('g', () => addToPage(doc, page, 'td.projGroup', { Source: [part], Projections: ['Front', 'Top', 'Right'], X: 150, Y: 150, ScaleType: 'Page' }));
  await doc.recompute();
  const before = pageFrames(doc, page);
  doc.setProp(g.name, 'SubOffsets', { Top: [7, -10], Right: [5, 9] });
  await doc.recompute();
  const after = pageFrames(doc, page);
  const moved = (sub) => [0, 1].map((k) => Math.round((after.get(`${g.name}|${sub}`).T.anchor[k] - before.get(`${g.name}|${sub}`).T.anchor[k]) * 1000) / 1000);
  assert.deepEqual(moved('Top'), [0, -10]);
  assert.deepEqual(moved('Right'), [5, 0]);
  assert.deepEqual(moved('Front'), [0, 0]);
  assert.deepEqual(subOffset({ Isometric: [1, 2] }, 'Isometric', [1, 1]), [1, 2]);
});

test('leaders and centre lines: edited points go back into their properties', async () => {
  const { doc, page, part } = await plateDoc();
  const view = doc.transact('v', () => addToPage(doc, page, 'td.view', { Source: [part], Orientation: 'Top', X: 100, Y: 150 }));
  const [leader, free, centre] = doc.transact('a', () => [
    addToPage(doc, page, 'td.leader', { Text: 'M8', View: view.name, Target: [30, 20, 0], Points: [[0, 0, 0], [15, 10, 0], [30, 10, 0]] }),
    addToPage(doc, page, 'td.leader', { Text: 'NOTE', X: 40, Y: 40, Points: [[0, 0, 0], [10, 10, 0]] }),
    addToPage(doc, page, 'td.centerLine', { Mode: 'Points', View: view.name, Points: [[0, 20, 0], [60, 20, 0]] }),
  ]);
  await doc.recompute();
  let model = composePage(doc, page.name);
  const lp = model.editPoints.get(leader.name);
  assert.equal(lp.kind, 'leader'); assert.equal(lp.pts.length, 3);
  // Insert a point in the first segment and move the start.
  const mid = [(lp.pts[0][0] + lp.pts[1][0]) / 2, (lp.pts[0][1] + lp.pts[1][1]) / 2 - 3];
  const start = [lp.pts[0][0] + 6, lp.pts[0][1]];
  const pts = [start, mid, lp.pts[1], lp.pts[2]];
  for (const [k, v] of Object.entries(leaderPropsFromPage(doc.get(leader.name), pts, model.frames, model.height))) doc.setProp(leader.name, k, v);
  assert.ok(Math.abs(doc.get(leader.name).props.Target[0] - 36) < 1e-9, 'the start points 6 mm further along the view');
  const fp = model.editPoints.get(free.name).pts;
  for (const [k, v] of Object.entries(leaderPropsFromPage(doc.get(free.name), [fp[0], [fp[1][0] + 5, fp[1][1]]], model.frames, model.height))) doc.setProp(free.name, k, v);
  const cp = model.editPoints.get(centre.name).pts;
  for (const [k, v] of Object.entries(centerPropsFromPage(doc.get(centre.name), [cp[0], [cp[1][0], cp[1][1] - 10]], model.frames))) doc.setProp(centre.name, k, v);
  await doc.recompute();
  model = composePage(doc, page.name);
  const back = model.editPoints.get(leader.name).pts;
  assert.equal(back.length, 4);
  back.forEach((q, i) => assert.ok(dist(q, pts[i]) < 1e-6, `point ${i}`));
  assert.ok(Math.abs(model.editPoints.get(free.name).pts[1][0] - fp[1][0] - 5) < 1e-9);
  assert.ok(Math.abs(doc.get(centre.name).props.Points[1][1] - 30) < 1e-9, 'the centre line end moved 10 mm up on the view');
});

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

test('dimensions on a section cut outline follow the model, and warn when the edge is gone', async () => {
  const { doc, page, part } = await plateDoc();
  const box = doc.list().find((o) => o.type === 'part.box');
  const view = doc.transact('v', () => addToPage(doc, page, 'td.view', { Source: [part], Orientation: 'Top', X: 100, Y: 180 }));
  const sec = doc.transact('s', () => addToPage(doc, page, 'td.section', { BaseView: view.name, Direction: 'Up', SectionLabel: 'A', X: 100, Y: 80 }));
  await doc.recompute();
  assert.deepEqual(errorsOf(doc), []);
  const s = doc.results.get(sec.name).td.views.Main;
  const cut = s.lines.filter((l) => l.obj === sec.name && /^CutEdge\d+$/.test(l.sub));
  assert.ok(cut.length >= 4, `the cut outline's edges are references (${cut.length})`);
  assert.ok(s.verts.some((v) => v.obj === sec.name && /^CutVertex\d+$/.test(v.sub)));
  const thick = cut.find((l) => Math.abs(dist(l.a, l.b) - 10) < 1e-6);
  assert.ok(thick, 'a 10 mm edge of the cut');
  const dim = doc.transact('d', () => addToPage(doc, page, 'td.dimension', { DimType: 'Distance', View: sec.name, References: [{ obj: sec.name, subs: [thick.sub] }], Points: [[...thick.a, 0], [...thick.b, 0]] }));
  await doc.recompute();
  assert.equal(doc.results.get(dim.name).value, 10);
  doc.setProp(box.name, 'Height', 14);
  await doc.recompute();
  assert.deepEqual(errorsOf(doc), []);
  assert.ok(Math.abs(doc.results.get(dim.name).value - 14) < 1e-6, `it follows the thicker plate (${doc.results.get(dim.name).value})`);
  assert.ok(!doc.results.get(dim.name).td.warning);
  // The edge disappears: the dimension keeps its picked points and shows a warning (on screen only).
  doc.setProp(dim.name, 'References', [{ obj: sec.name, subs: ['CutEdge999'] }]);
  await doc.recompute();
  const r = doc.results.get(dim.name);
  assert.ok(!r.error, 'no error');
  assert.equal(r.value, 10, 'the last picked points');
  assert.ok(r.td.warning && r.warnings?.length, 'a warning');
  const model = composePage(doc, page.name);
  assert.ok(model.prims.some((x) => x.owner === dim.name && x.screen && x.text === '!'), 'a warning mark in the editor');
  assert.ok(!pageSvg(model).includes('>!</text>'), 'not in the exported page');
});

test('font outlines: TrueType glyphs, collections, and vector PDF text for Korean', async () => {
  const liberation = fs.readFileSync(new URL('../../public/fonts/liberation/LiberationSans-Regular.ttf', import.meta.url));
  const font = loadOutlineFont(liberation);
  const o = outlineText(font, 'Hg', 10);
  assert.ok(o.commands.length > 10 && o.commands.some((c) => c.type === 'Q'), 'quadratic TrueType outlines');
  assert.ok(o.advance > 5 && o.advance < 20, `advance ${o.advance}`);
  assert.ok(covers(font, 'Plate') && !covers(font, '판'));
  // The same font inside a collection (table offsets moved by the collection header).
  const ttc = wrapAsCollection(new Uint8Array(liberation));
  assert.ok(isCollection(ttc)); assert.equal(fontCount(ttc), 1);
  const again = outlineText(loadOutlineFont(ttc, { index: 0 }), 'Hg', 10);
  assert.equal(again.commands.length, o.commands.length);
  assert.throws(() => loadOutlineFont(ttc, { index: 3 }));
  const reply = new Uint8Array(4 + ttc.length); reply.set([2, 0, 0, 0]); reply.set(ttc, 4);
  assert.equal(splitFontReply(reply.buffer).index, 2);
  // A page with Korean text written with a system Hangul font: paths, no picture.
  const hangul = ['C:/Windows/Fonts/malgun.ttf', '/usr/share/fonts/truetype/noto/NotoSansKR-Regular.ttf', '/usr/share/fonts/opentype/noto/NotoSansKR-Regular.otf', '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', '/System/Library/Fonts/AppleSDGothicNeo.ttc'].find((p) => fs.existsSync(p));
  if (!hangul) return;
  const kfont = loadOutlineFont(fs.readFileSync(hangul));
  assert.ok(covers(kfont, '판도면'));
  const { doc, page, part } = await plateDoc();
  doc.transact('v', () => { addToPage(doc, page, 'td.view', { Source: [part], Orientation: 'Top', X: 150, Y: 150 }); addToPage(doc, page, 'td.text', { Text: '판 도면 (한글)', X: 30, Y: 40 }); });
  doc.setProp(page.name, 'Title', '판');
  await doc.recompute();
  const model = composePage(doc, page.name, { lang: 'ko' });
  assert.equal(pdfTextOk(model), false);
  const pdf = new TextDecoder('latin1').decode(pagePdf(model, { title: 'Plate', outline: outlineWith(kfont) }));
  assert.match(pdf, /^%PDF-1\.4/);
  assert.match(pdf, /( c ){1}.* f\n/, 'filled glyph paths');
  assert.ok(!/\/Image|\/XObject|DCTDecode/.test(pdf), 'no embedded picture');
  assert.ok(!/\?+\) Tj/.test(pdf), 'no Korean text written as question marks');
  assert.ok(pdf.includes('/Helvetica'), 'Latin text stays text');
});

/** A one-font collection around a TrueType file (for testing the collection reader). */
function wrapAsCollection(ttf) {
  const out = new Uint8Array(16 + ttf.length);
  const v = new DataView(out.buffer);
  out.set([0x74, 0x74, 0x63, 0x66]); v.setUint32(4, 0x00010000); v.setUint32(8, 1); v.setUint32(12, 16);
  out.set(ttf, 16);
  const tables = v.getUint16(16 + 4);
  for (let i = 0; i < tables; i++) { const at = 16 + 12 + 16 * i + 8; v.setUint32(at, v.getUint32(at) + 16); }
  return out;
}
