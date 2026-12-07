// The last TechDraw commands (src/wb/techdraw-gaps.js): the geometry they make (aligning rotation, edge
// intersections, circles by three points or fitted, parallel and perpendicular lines, extended lines, the face
// centre line), dimension lines lined up and cascaded on a composed page, prefixes, chamfer and true-length
// dimensions, decorated view edges, moving and sharing views between pages, SVG templates, and where it all is.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { loadKernel, rep } from '../../src/cad/kernel.js';
import { CadDocument, subElement } from '../../src/core/document.js';
import '../../src/wb/index.js';
import { COMMANDS, WORKBENCHES } from '../../src/wb/registry.js';
import { newPage, addToPage } from '../../src/wb/techdraw.js';
import { composePage } from '../../src/wb/techdraw-compose.js';
import {
  alignRotation, edgeIntersections, circleThrough3, fitCircle, lineThrough, extendSegment, principalSegment, chamferAngle, chainOffsets, cascadeOffsets,
  withPrefix, svgTemplate, parseFields, fieldsText, moveViewTo, itemsOfView, parseEdgeStyles, edgeStylesText, titleDefaults,
} from '../../src/wb/techdraw-gaps.js';

before(async () => { await loadKernel(); });
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);
const nearPt = (p, q, tol = 1e-6) => { near(p[0], q[0], tol); near(p[1], q[1], tol); };

async function boxPage({ orientation = 'Front' } = {}) {
  const doc = new CadDocument({ name: 'tdg' });
  doc.kernel = rep; doc.language = 'en';
  const box = doc.addObject('part.box', { props: { Length: 60, Width: 40, Height: 10 } });
  const page = newPage(doc, { paper: 'A3' });
  const view = addToPage(doc, page, 'td.view', { Source: [box.name], Orientation: orientation, X: 200, Y: 150 });
  await doc.recompute();
  return { doc, page, box: box.name, view: view.name };
}

test('geometry: align rotation, intersections, circles, parallel / perpendicular, extend, principal axis, chamfer angle', () => {
  near(alignRotation([0, 0], [10, 10], 0, 'horizontal'), -45);
  near(alignRotation([0, 0], [10, 10], 0, 'vertical'), 45);
  near(alignRotation([0, 0], [10, 10], 120, 'horizontal'), 135, 1e-6);
  const line = (a, b) => ({ kind: 'line', points: [a, b] });
  const circle = (c, r) => ({ kind: 'circle', uv: c, r });
  nearPt(edgeIntersections(line([0, 0], [10, 0]), line([5, -5], [5, 5]))[0], [5, 0]);
  assert.equal(edgeIntersections(line([0, 0], [10, 0]), line([0, 1], [10, 1])).length, 0, 'parallel lines');
  const lc = edgeIntersections(line([-10, 0], [10, 0]), circle([0, 0], 5)).sort((a, b) => a[0] - b[0]);
  nearPt(lc[0], [-5, 0]); nearPt(lc[1], [5, 0]);
  assert.equal(edgeIntersections(circle([0, 0], 5), circle([8, 0], 5)).length, 2);
  const c3 = circleThrough3([0, 5], [5, 0], [-5, 0]);
  nearPt(c3.c, [0, 0]); near(c3.r, 5);
  assert.equal(circleThrough3([0, 0], [1, 1], [2, 2]), null);
  const pts = Array.from({ length: 6 }, (_, i) => [3 + 10 * Math.cos(i), -2 + 10 * Math.sin(i)]);
  const fit = fitCircle(pts);
  nearPt(fit.c, [3, -2], 1e-6); near(fit.r, 10, 1e-6);
  const par = lineThrough([0, 0], [10, 0], [5, 3]);
  nearPt(par[0], [0, 3]); nearPt(par[1], [10, 3]);
  const perp = lineThrough([0, 0], [10, 0], [5, 3], true);
  near(perp[0][0], 5); near(Math.abs(perp[1][1] - perp[0][1]), 10);
  const ext = extendSegment([0, 0], [10, 0], 2);
  nearPt(ext[0], [-2, 0]); nearPt(ext[1], [12, 0]);
  const short = extendSegment([0, 0], [10, 0], -20);
  assert.ok(short[1][0] - short[0][0] > 0, 'never shorter than nothing');
  const seg = principalSegment([[-5, 0], [5, 0], [-5, 30], [5, 30], [0, 15]]);
  near(Math.abs(seg[1][1] - seg[0][1]), 30, 1e-6); near(seg[0][0], 0, 1e-6);
  near(chamferAngle([0, 0], [2, 2], 'x'), 45); near(chamferAngle([0, 0], [4, 2], 'x'), 26.5651); near(chamferAngle([0, 0], [4, 2], 'y'), 63.4349);
});

test('prefixes: diameter, square, count and remove keep the rest', () => {
  assert.equal(withPrefix('', 'diameter'), '⌀');
  assert.equal(withPrefix('⌀', 'square'), '□');
  assert.equal(withPrefix('⌀', 'repeat', 4), '4× ⌀');
  assert.equal(withPrefix('4× ⌀', 'square'), '4× □');
  assert.equal(withPrefix('4× ⌀', 'repeat', 6), '6× ⌀');
  assert.equal(withPrefix('4× ⌀M', 'remove'), 'M');
});

test('dimension lines: line up on the first one, then cascade evenly from the nearest', async () => {
  const { doc, page, box, view } = await boxPage();
  const pts = [[[-30, 0, 0], [0, 0, 0]], [[0, 0, 0], [30, 0, 0]], [[-30, 5, 0], [30, 5, 0]]];
  const ds = pts.map((p, i) => addToPage(doc, page, 'td.dimension', { DimType: 'DistanceX', View: view, Points: p, Offset: 6 + i * 3 }));
  await doc.recompute();
  void box;
  const handles = () => { const m = composePage(doc, page.name); return ds.map((d) => ({ name: d.name, offset: Number(doc.get(d.name).props.Offset), handle: m.handles.get(d.name) })); };
  const lineY = (h) => h.handle.ref - h.offset;
  let hs = handles();
  assert.ok(hs.every((h) => h.handle?.kind === 'x'));
  for (const [n, off] of Object.entries(chainOffsets(hs))) doc.setProp(n, 'Offset', off);
  await doc.recompute();
  hs = handles();
  near(lineY(hs[1]), lineY(hs[0]), 1e-6); near(lineY(hs[2]), lineY(hs[0]), 1e-6);
  for (const [n, off] of Object.entries(cascadeOffsets(hs, 7))) doc.setProp(n, 'Offset', off);
  await doc.recompute();
  const ys = handles().map(lineY).sort((a, b) => b - a);
  near(ys[0] - ys[1], 7, 1e-6); near(ys[1] - ys[2], 7, 1e-6);
});

test('chamfer and true-length dimensions; decorated edges restyled or hidden', async () => {
  const { doc, page, box, view } = await boxPage({ orientation: 'Isometric' });
  const ch = addToPage(doc, page, 'td.dimension', { DimType: 'DistanceX', View: view, Points: [[0, 0, 0], [2, 2, 0]], Chamfer: true });
  const tl = addToPage(doc, page, 'td.dimension', { DimType: 'Distance', View: view, TrueLength: true, References: [{ obj: box, subs: ['Vertex1'] }, { obj: box, subs: ['Vertex2'] }] });
  await doc.recompute();
  const shape = doc.results.get(box).shape; const oc = rep().getOC();
  const P = (s) => { const p = oc.BRep_Tool.Pnt(subElement(shape, s).wrapped); return [p.X(), p.Y(), p.Z()]; };
  const [a, b] = [P('Vertex1'), P('Vertex2')];
  near(doc.results.get(tl.name).value, Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), 1e-6);
  let model = composePage(doc, page.name);
  const texts = (owner) => model.prims.filter((p) => p.owner === owner && p.t === 'text').map((p) => p.text);
  assert.ok(texts(ch.name).some((t) => /^2\.00? × 45°$/.test(t) || t === '2 × 45°'), `chamfer text (${texts(ch.name)})`);
  // Decorate one edge red, then hide it.
  const line = doc.results.get(view).td.views.Main.lines[0];
  const key = `${line.obj}.${line.sub}`;
  const segs = () => model.prims.filter((p) => p.owner === view && p.layer === 'VISIBLE').reduce((n, p) => n + p.pts.length - (p.closed ? 0 : 1), 0);
  const before = segs();
  doc.setProp(view, 'EdgeStyles', edgeStylesText({ [key]: { style: 'Dashed', color: '#ff0000', weight: 0.7, hidden: false } }));
  model = composePage(doc, page.name);
  const red = model.prims.filter((p) => p.owner === view && p.color === '#ff0000');
  assert.ok(red.length >= 1 && red.every((p) => p.dash === 'hidden' && p.w === 0.7), 'restyled');
  assert.equal(segs(), before, 'the same segments, the decorated one restyled');
  assert.equal(red.reduce((n, p) => n + p.pts.length - 1, 0), 1, 'only that edge');
  doc.setProp(view, 'EdgeStyles', `${key}=Solid,#000000,0.5,hidden`);
  model = composePage(doc, page.name);
  assert.equal(segs(), before - 1, 'hidden');
  assert.deepEqual(parseEdgeStyles(`${key}=Center,#00ff00,0.3,shown`)[key], { style: 'Center', color: '#00ff00', weight: 0.3, hidden: false });
});

test('the face centre line of a cylinder seen from the side runs along its axis', async () => {
  const doc = new CadDocument({ name: 'fc' }); doc.kernel = rep; doc.language = 'en';
  const cyl = doc.addObject('part.cylinder', { props: { Radius: 5, Height: 30 } });
  const page = newPage(doc, { paper: 'A3' });
  const view = addToPage(doc, page, 'td.view', { Source: [cyl.name], Orientation: 'Front', X: 200, Y: 150 });
  const cl = addToPage(doc, page, 'td.centerLine', { Mode: 'Face', View: view.name, References: [{ obj: cyl.name, subs: ['Face1'] }] });
  const r = await doc.recompute();
  assert.deepEqual(r.errors, []);
  const [p, q] = doc.results.get(cl.name).td.segment;
  near(Math.abs(q[1] - p[1]), 30, 1e-3); near(p[0], q[0], 1e-3);
});

test('move and share a view between pages; the title block from the document; SVG templates with fields', async () => {
  const { doc, page, view } = await boxPage();
  const dim = addToPage(doc, page, 'td.dimension', { DimType: 'ExtentX', View: view });
  const other = newPage(doc, { paper: 'A4' });
  assert.deepEqual(itemsOfView(doc, view), [dim.name]);
  moveViewTo(doc, view, other.name, { share: true });
  assert.ok(doc.get(page.name).props.Items.includes(view) && doc.get(other.name).props.Items.includes(view), 'shared: on both');
  doc.setProp(other.name, 'Items', []);
  moveViewTo(doc, view, other.name);
  assert.ok(!doc.get(page.name).props.Items.includes(view) && !doc.get(page.name).props.Items.includes(dim.name), 'moved away');
  assert.deepEqual(doc.get(other.name).props.Items, [view, dim.name], 'with its dimension');
  const t = titleDefaults(doc, doc.get(other.name), new Date('2026-12-06T00:00:00Z'));
  assert.equal(t.Date, '2026-12-06'); assert.equal(t.SheetNumber, '2/2');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="420mm" height="297mm" viewBox="0 0 420 297"><rect x="10" y="10" width="400" height="277"/><text x="300" y="280" font-size="5" data-field="Title">x</text><text x="20" y="20">Fixed</text></svg>';
  const tpl = svgTemplate(svg, { Title: 'Bracket' }, 420, 297);
  assert.deepEqual(tpl.fields, ['Title']);
  assert.equal(tpl.texts.find((x) => x.field === 'Title').text, 'Bracket');
  assert.equal(tpl.texts.find((x) => !x.field).text, 'Fixed');
  assert.equal(tpl.polylines.length, 1);
  assert.deepEqual(parseFields(fieldsText({ Title: 'A=B', Date: '' })), { Title: 'A=B', Date: '' });
  // A page drawn from it: the template's text, no built-in frame.
  doc.setProp(other.name, 'Template', 'Custom'); doc.setProp(other.name, 'TemplateSvg', svg); doc.setProp(other.name, 'TemplateFields', 'Title=Bracket');
  await doc.recompute();
  const m = composePage(doc, other.name);
  assert.ok(m.prims.some((p) => p.t === 'text' && p.text === 'Bracket' && p.field === 'Title'));
  assert.ok(!m.prims.some((p) => p.layer === 'FRAME' && p.w === 0.7), 'no built-in frame');
});

test('the commands are in the drawing menus and toolbar drop-downs, labelled, with their own icons', () => {
  const wb = WORKBENCHES.get('techdraw');
  const inMenus = new Set();
  const walk = (items) => { for (const it of items ?? []) { if (typeof it === 'string') inMenus.add(it); else if (it?.sub) walk(it.sub.items); } };
  for (const m of wb.menus) walk(m.items);
  const inBars = new Set(wb.toolbars.flatMap((b) => b.items).flatMap((it) => (typeof it === 'string' ? [it] : it?.flyout ?? [])));
  const ids = [...COMMANDS.keys()].filter((k) => /^td\.(alignVerts|lockView|moveView|shareView|clip(Add|Remove)|fillTemplate|pageFromTemplate|cosVertexOffset|vertexAt|line[A-Z]|cosCircle[23]|holeCircle|decorateLine|dimChamfer|dimAxo|dimRepair|posChain|cascade|dimChainObl|dimCoordObl|decimals|prefix|faceCenter)/.test(k));
  assert.equal(ids.length, 40);
  const icons = new Set();
  for (const id of ids) {
    const c = COMMANDS.get(id);
    assert.ok(c.ko && c.en && c.tipKo && c.tipEn, `${id} labelled`);
    assert.ok(inMenus.has(id), `${id} in a menu`);
    assert.ok(inBars.has(id), `${id} in a toolbar`);
    assert.ok(!icons.has(c.icon), `${id} has its own icon`); icons.add(c.icon);
  }
});
