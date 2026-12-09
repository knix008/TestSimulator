// Files in and out: .fig design files (bare canvas and ZIP archive, written by test/unit/figfile.js
// the way the design tool writes them), SVG import, versions, comments, find and replace.
import assert from 'node:assert/strict';
import test from 'node:test';
import { exampleNodes, figCanvas, node, sampleNodes, solidPaint, zipArchive } from './figfile.js';
import { importDesignFile, isDesignArchive, placement } from '../../src/design/import-fig.js';
import { canvasKind } from '../../src/design/kiwi.js';
import * as M from '../../src/design/model.js';
import * as F from '../../src/design/format.js';
import { importSvg } from '../../src/design/svgimport.js';
import { resolvePage, indexResolved } from '../../src/design/resolve.js';
import { nodeMatrix } from '../../src/design/geometry.js';
import { layoutAll } from '../../src/design/layout.js';
import { isFigFileName, isOpenableFileName } from '../../src/domain/paths.js';

const byName = (doc, name) => { let found = null; M.walk(doc, (n) => { if (!found && n.name === name) found = n; }); return found; };

test('.fig files are recognised by name and by their bytes', async () => {
  assert.ok(isFigFileName('Home screen.fig') && isFigFileName('X.FIG'));
  assert.ok(isOpenableFileName('a.fig') && isOpenableFileName('a.mapd') && isOpenableFileName('a.mapdt'));
  assert.ok(!isOpenableFileName('a.fig.txt'));
  const bytes = await figCanvas(sampleNodes());
  assert.equal(canvasKind(bytes), 'design');
  assert.ok(isDesignArchive(bytes));
  assert.ok(isDesignArchive(zipArchive({ 'canvas.fig': bytes })));
  assert.ok(!isDesignArchive(new TextEncoder().encode('{"format":"myappdesigner"}')));
});

test('.fig import: pages, frames, shapes, text, paints and the flow', async () => {
  const { doc, warnings, stats } = await importDesignFile(await figCanvas(sampleNodes()), { name: 'Imported' });
  assert.deepEqual(warnings, []);
  assert.deepEqual(doc.pages.map((p) => p.name), ['Screens', 'Parts']);
  assert.equal(stats.pages, 2);
  const home = doc.pages[0].children[0];
  assert.deepEqual([home.type, home.name, home.width, home.height, home.fills[0].color], ['FRAME', 'Home', 390, 844, '#FFFFFF']);
  assert.equal(doc.pages[0].flows[0].name, 'Main flow');
  assert.equal(doc.pages[0].flows[0].startId, home.id);
  const title = byName(doc, 'Title');
  assert.deepEqual([title.type, title.characters, title.fontSize, title.fontWeight, title.x, title.y], ['TEXT', 'Hello', 28, 700, 24, 64]);
  const card = byName(doc, 'Card');
  assert.deepEqual([card.type, card.cornerRadius, card.fills[0].type, card.fills[0].stops.length], ['RECTANGLE', 16, 'linear', 2]);
  const dot = byName(doc, 'Dot');
  assert.deepEqual([dot.type, dot.strokes[0].color, dot.strokeWeight], ['ELLIPSE', '#000000', 2]);
  const star = byName(doc, 'Star');
  assert.deepEqual([star.type, star.pointCount], ['STAR', 5]);
});

test('.fig import: auto layout, components, instances with overrides, variables', async () => {
  const { doc } = await importDesignFile(await figCanvas(sampleNodes()));
  for (const page of doc.pages) layoutAll(page);
  const row = byName(doc, 'Row');
  assert.deepEqual([row.layoutMode, row.itemSpacing, row.padding.l], ['horizontal', 12, 8]);
  assert.deepEqual(row.children.map((c) => c.x), [8, 60], 'laid out like in the source');
  const main = byName(doc, 'Button');
  const parts = doc.pages[1].children[0];
  assert.equal(parts.type, 'COMPONENT');
  const instances = M.instancesOf(doc, parts.id);
  assert.equal(instances.length, 2);
  assert.ok(main);
  const r = indexResolved(resolvePage(doc, doc.pages[0]));
  const labels = instances.map((inst) => r.get(`${inst.id}/${parts.children[0].id}`).characters);
  assert.deepEqual(labels, ['Go', 'Stop'], 'the second instance keeps its text override');
  const [collection] = doc.variables.collections;
  assert.deepEqual([collection.name, collection.modes.map((m) => m.name)], ['Theme', ['Light', 'Dark']]);
  const variable = Object.values(doc.variables.vars)[0];
  assert.deepEqual([variable.name, variable.type, Object.values(variable.values)], ['color/bg', 'color', ['#FFFFFF', '#121212']]);
});

test('.fig import: a ZIP archive with meta.json and pictures', async () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 4, 0, 0, 0, 3, 8, 6, 0, 0, 0]);
  const hash = Array.from({ length: 20 }, (_, i) => i + 1);
  const hex = hash.map((v) => v.toString(16).padStart(2, '0')).join('');
  const nodes = [
    node(0, null, '', 'DOCUMENT'), node(1, 0, 'a', 'CANVAS', { name: 'Photos' }),
    node(2, 1, 'a', 'RECTANGLE', { name: 'Photo', w: 40, h: 30, fillPaints: [{ type: 'IMAGE', opacity: 1, visible: true, image: { hash, name: 'p' }, originalImageWidth: 4, originalImageHeight: 3 }] }),
    node(3, 1, 'b', 'RECTANGLE', { name: 'Missing', w: 10, h: 10, fillPaints: [{ type: 'IMAGE', opacity: 1, visible: true, image: { hash: hash.map((v) => v + 1), name: 'q' } }] }),
  ];
  const archive = zipArchive({ 'canvas.fig': await figCanvas(nodes), 'meta.json': JSON.stringify({ file_name: 'Album' }), [`images/${hex}`]: png });
  const { doc, warnings } = await importDesignFile(archive);
  assert.equal(doc.name, 'Album', 'the archive names the document');
  const picture = doc.images[`img${hex}`];
  assert.ok(picture.src.startsWith('data:image/png;base64,'));
  assert.deepEqual([picture.width, picture.height], [4, 3]);
  assert.equal(byName(doc, 'Photo').fills[0].type, 'image');
  assert.equal(warnings.length, 1, 'a picture the archive lacks is reported');
});

test('.fig import: rotation and flips from the transform, damaged files fail cleanly', async () => {
  // The layer's own matrix rebuilt from x, y, rotation and flips is the file's transform.
  for (const m of [{ m00: 0, m01: -1, m02: 100, m10: 1, m11: 0, m12: 0 }, { m00: -1, m01: 0, m02: 80, m10: 0, m11: 1, m12: 10 }, { m00: 0.866, m01: -0.5, m02: 5, m10: 0.5, m11: 0.866, m12: 7 }]) {
    const p = placement(m, 50, 20);
    const back = nodeMatrix({ x: p.x, y: p.y, width: 50, height: 20, rotation: p.rotation ?? 0, flipX: p.flipX, flipY: p.flipY });
    const want = [m.m00, m.m10, m.m01, m.m11, m.m02, m.m12];
    const got = Array.isArray(back) ? back : [back.a, back.b, back.c, back.d, back.e, back.f];
    got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 0.01, `${JSON.stringify(m)}: ${got} ≈ ${want}`));
  }
  await assert.rejects(importDesignFile(new TextEncoder().encode('fig-kiwi\x00\x00\x00\x00')));
  await assert.rejects(importDesignFile(new TextEncoder().encode('not a design')));
  const truncated = (await figCanvas(sampleNodes())).slice(0, 40);
  await assert.rejects(importDesignFile(truncated));
});

test('SVG import: shapes, paths, text and colours become layers', () => {
  const { node: frame } = importSvg('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><rect x="1" y="2" width="30" height="20" rx="4" fill="#ff0000"/><circle cx="70" cy="25" r="10" fill="blue"/><path d="M0 0L10 10" stroke="#000000" fill="none"/><text x="5" y="40" font-size="12">Hi</text></svg>', { name: 'Logo' });
  assert.equal(frame.name, 'Logo');
  assert.deepEqual([frame.width, frame.height], [100, 50]);
  const kinds = frame.children.map((c) => c.type);
  assert.deepEqual(kinds, ['RECTANGLE', 'ELLIPSE', 'VECTOR', 'TEXT']);
  assert.deepEqual([frame.children[0].fills[0].color, frame.children[0].cornerRadius], ['#FF0000', 4]);
  assert.equal(frame.children[1].fills[0].color, '#0000FF');
  assert.equal(frame.children[3].characters, 'Hi');
  assert.throws(() => importSvg('<html></html>'));
});

test('versions: save, look at and restore; the current state is kept as a version first', () => {
  const doc = M.createDocument('V');
  doc.pages[0].children.push(M.createNode('RECTANGLE', { name: 'one' }));
  const v1 = F.saveVersion(doc, 'First', 'one layer', 'Kim');
  doc.pages[0].children.push(M.createNode('RECTANGLE', { name: 'two' }));
  assert.equal(F.versionDocument(doc, v1.id).pages[0].children.length, 1, 'the version shows the old state');
  F.restoreVersion(doc, v1.id);
  assert.equal(doc.pages[0].children.length, 1);
  assert.equal(doc.versions.length, 2, 'the state before restoring became a version');
});

test('comments: pins, replies, reactions, resolve, search', () => {
  const doc = M.createDocument('C');
  const pageId = doc.pages[0].id;
  const c = F.addComment(doc, { pageId, x: 10, y: 20, author: 'Kim', text: 'Bigger title?' });
  F.replyComment(doc, c.id, 'Lee', 'Done');
  F.reactComment(doc, c.id, '👍', 'Lee');
  assert.equal(doc.comments[0].replies[0].text, 'Done');
  assert.deepEqual(doc.comments[0].reactions['👍'], ['Lee']);
  assert.equal(F.findComments(doc, { query: 'title' }).length, 1);
  F.resolveComment(doc, c.id);
  assert.equal(F.findComments(doc, {}).length, 0, 'resolved comments are hidden');
  assert.equal(F.findComments(doc, { showResolved: true }).length, 1);
  F.deleteComment(doc, c.id);
  assert.equal(doc.comments.length, 0);
});

test('find and replace in layer names and text', () => {
  const doc = M.createDocument('F');
  doc.pages[0].children.push(M.createNode('TEXT', { name: 'Headline', characters: 'Book a trip' }), M.createNode('RECTANGLE', { name: 'Trip card' }));
  assert.equal(F.findLayers(doc, 'trip').length, 2);
  assert.equal(F.findLayers(doc, 'trip', { inNames: false }).length, 1);
  assert.equal(F.findLayers(doc, 'Trip', { caseSensitive: true }).length, 1);
  assert.equal(F.replaceText(doc, 'trip', 'journey'), 1);
  assert.equal(doc.pages[0].children[0].characters, 'Book a journey');
});

test('the example design files of samples/ (example.ko.fig, example.en.fig) import whole, in their language', async () => {
  for (const [language, pages, title, button] of [['ko', ['화면', '부품'], '다시 오신 걸 환영해요', '로그인'], ['en', ['Screens', 'Parts'], 'Welcome back', 'Sign in']]) {
    const { doc } = await importDesignFile(await figCanvas(exampleNodes(language)));
    assert.deepEqual(doc.pages.map((p) => p.name), pages);
    const index = indexResolved(resolvePage(doc, doc.pages[0], {}));
    const texts = [...index.values()].filter((n) => n.type === 'TEXT').map((n) => n.characters);
    assert.ok(texts.includes(title), texts.join(' | '));
    const instances = [...index.values()].filter((n) => n.type === 'INSTANCE');
    assert.equal(instances.length, 4);
    assert.equal(instances[0].children?.[0]?.characters, button, 'the instance keeps its text override');
    assert.equal(doc.variables?.collections?.[0]?.modes?.length, 2);
  }
});
