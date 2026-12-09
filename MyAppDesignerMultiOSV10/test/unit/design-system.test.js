// Auto layout and constraints, components (instances, overrides, variants, properties, libraries),
// shared styles and variables (modes, aliases, bindings, tokens), and the sample files that use them.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as M from '../../src/design/model.js';
import * as L from '../../src/design/layout.js';
import * as C from '../../src/design/components.js';
import * as S from '../../src/design/styles.js';
import * as V from '../../src/design/variables.js';
import { resolvePage, indexResolved } from '../../src/design/resolve.js';
import { SAMPLE_GROUPS, SAMPLE_PROJECTS, buildSample, isDarkSample } from '../../src/domain/samples.js';
import { TEMPLATES, buildTemplate } from '../../src/domain/templates.js';
import { parse, serialize } from '../../src/design/format.js';

const rect = (name, x, y, w, h, props = {}) => M.createNode('RECTANGLE', { name, x, y, width: w, height: h, ...props });
const frameWith = (props, ...children) => { const f = M.createNode('FRAME', { name: 'F', x: 0, y: 0, width: 300, height: 200, ...props }); f.children.push(...children); return f; };
const docWith = (...nodes) => { const doc = M.createDocument('T'); doc.pages[0].children.push(...nodes); return doc; };

test('auto layout: direction, spacing, padding, alignment and hug', () => {
  const f = frameWith({ layoutMode: 'horizontal', itemSpacing: 10, padding: { t: 5, r: 5, b: 5, l: 5 }, layoutSizingH: 'hug', layoutSizingV: 'hug' }, rect('a', 0, 0, 40, 20), rect('b', 0, 0, 60, 30));
  L.layoutFrame(f);
  assert.deepEqual(f.children.map((c) => [c.x, c.y]), [[5, 5], [55, 5]]);
  assert.deepEqual([f.width, f.height], [5 + 40 + 10 + 60 + 5, 40]);
  f.layoutMode = 'vertical';
  f.counterAxisAlign = 'center';
  L.layoutFrame(f);
  assert.deepEqual(f.children.map((c) => c.y), [5, 35]);
  assert.equal(f.children[0].x, 5 + (60 - 40) / 2, 'centred across');
});

test('auto layout: space between, fill container, wrap, absolute position', () => {
  const f = frameWith({ layoutMode: 'horizontal', width: 300, primaryAxisAlign: 'spaceBetween', padding: { t: 0, r: 0, b: 0, l: 0 } }, rect('a', 0, 0, 50, 20), rect('b', 0, 0, 50, 20), rect('c', 0, 0, 50, 20));
  L.layoutFrame(f);
  assert.deepEqual(f.children.map((c) => c.x), [0, 125, 250]);
  f.primaryAxisAlign = 'min';
  f.itemSpacing = 0;
  f.children[1].layoutSizingH = 'fill';
  L.layoutFrame(f);
  assert.equal(f.children[1].width, 200, 'fills what is left');
  const free = rect('free', 7, 9, 10, 10, { layoutPositioning: 'absolute' });
  f.children.push(free);
  L.layoutFrame(f);
  assert.deepEqual([free.x, free.y], [7, 9], 'an absolutely placed layer keeps its place');
  const w = frameWith({ layoutMode: 'horizontal', width: 120, layoutWrap: true, itemSpacing: 10, counterAxisSpacing: 4, padding: { t: 0, r: 0, b: 0, l: 0 }, layoutSizingV: 'hug' }, rect('1', 0, 0, 50, 20), rect('2', 0, 0, 50, 20), rect('3', 0, 0, 50, 20));
  L.layoutFrame(w);
  assert.deepEqual(w.children.map((c) => [c.x, c.y]), [[0, 0], [60, 0], [0, 24]], 'the third one wraps to a new row');
  assert.equal(w.height, 44);
});

test('add auto layout keeps the order on screen and guesses the gap', () => {
  const f = frameWith({}, rect('b', 100, 10, 50, 50), rect('a', 10, 10, 50, 50));
  L.addAutoLayout(f);
  assert.equal(f.layoutMode, 'horizontal');
  assert.deepEqual(f.children.map((c) => c.name), ['a', 'b'], 'left to right');
  assert.equal(f.itemSpacing, 40);
});

test('constraints follow a resized frame; scale resizes the content', () => {
  const left = rect('left', 10, 10, 20, 20, { constraints: { h: 'left', v: 'top' } });
  const right = rect('right', 270, 10, 20, 20, { constraints: { h: 'right', v: 'top' } });
  const both = rect('both', 10, 100, 280, 20, { constraints: { h: 'leftRight', v: 'top' } });
  const centre = rect('centre', 140, 90, 20, 20, { constraints: { h: 'center', v: 'center' } });
  const f = frameWith({}, left, right, both, centre);
  L.resizeNode(f, 400, 300);
  assert.deepEqual([left.x, left.width], [10, 20]);
  assert.equal(right.x, 370);
  assert.deepEqual([both.x, both.width], [10, 380]);
  assert.deepEqual([centre.x, centre.y], [190, 140]);
  const g = frameWith({}, rect('s', 10, 10, 100, 50));
  L.resizeNode(g, 600, 400, { scaleContent: true });
  assert.deepEqual([g.children[0].x, g.children[0].width, g.children[0].height], [20, 200, 100]);
});

test('components: create, place instances, overrides by layer, detach', () => {
  const label = M.createNode('TEXT', { name: 'Label', characters: 'Go', x: 10, y: 10 });
  const button = frameWith({ name: 'Button', width: 100, height: 40 }, label);
  const doc = docWith(button);
  const main = C.createComponent(doc, [button.id]);
  assert.equal(main.type, 'COMPONENT');
  assert.equal(main.id, button.id, 'the layer becomes the component (links stay)');
  const inst = C.createInstance(doc, main.id, { x: 200, y: 0 });
  inst.overrides = { [label.id]: { characters: 'Stop' } };
  doc.pages[0].children.push(inst);
  assert.equal(M.instancesOf(doc, main.id).length, 1);
  const resolved = indexResolved(resolvePage(doc, doc.pages[0]));
  assert.equal(resolved.get(`${inst.id}/${label.id}`).characters, 'Stop', 'the instance shows its override');
  assert.equal(resolved.get(label.id).characters, 'Go', 'the main component keeps its own');
  label.fills = [M.solid('#FF0000')];
  assert.equal(indexResolved(resolvePage(doc, doc.pages[0])).get(`${inst.id}/${label.id}`).fills[0].color, '#FF0000', 'a change of the main component reaches the instance');
  const detached = C.detachInstance(doc, inst.id, indexResolved(resolvePage(doc, doc.pages[0])).get(inst.id));
  const plain = M.findNode(doc, detached?.id ?? detached);
  assert.equal(plain.type, 'FRAME');
  assert.equal(plain.children[0].characters, 'Stop', 'detaching keeps what was shown');
  assert.equal(M.instancesOf(doc, main.id).length, 0);
});

test('variants: combine, switch an instance by property, add a variant', () => {
  const a = M.createNode('COMPONENT', { name: 'State=Default', width: 100, height: 40, fills: [M.solid('#2F6BFF')] });
  const b = M.createNode('COMPONENT', { name: 'State=Hover', x: 140, width: 100, height: 40, fills: [M.solid('#1E4FD9')] });
  const doc = docWith(a, b);
  const set = C.combineAsVariants(doc, [a.id, b.id]);
  assert.equal(set.type, 'COMPONENT_SET');
  assert.deepEqual(M.variantAxes(set), [{ name: 'State', values: ['Default', 'Hover'] }]);
  const inst = C.createInstance(doc, a.id, { x: 0, y: 200 });
  doc.pages[0].children.push(inst);
  assert.deepEqual(C.instanceVariantChoices(doc, inst).map((c) => [c.name, c.value]), [['State', 'Default']]);
  C.setVariant(doc, inst, 'State', 'Hover');
  assert.equal(inst.mainId, b.id);
  const added = C.addVariant(doc, set, b.id);
  assert.ok(added && set.children.includes(added), 'a new variant joins the set');
});

test('component properties: text and boolean, set per instance', () => {
  const label = M.createNode('TEXT', { name: 'Label', characters: 'Go' });
  const icon = rect('Icon', 0, 0, 10, 10);
  const comp = M.createNode('COMPONENT', { name: 'Chip', width: 80, height: 30 });
  comp.children.push(label, icon);
  const doc = docWith(comp);
  const textProp = C.addProperty(comp, 'text', 'Label', 'Go');
  const showProp = C.addProperty(comp, 'boolean', 'Show icon', true);
  C.bindProperty(label, 'characters', textProp);
  C.bindProperty(icon, 'visible', showProp);
  const inst = C.createInstance(doc, comp.id, { propValues: { [textProp]: 'Tag', [showProp]: false } });
  doc.pages[0].children.push(inst);
  assert.deepEqual(C.instanceProperties(doc, inst).map((p) => [p.name, p.value]), [['Label', 'Tag'], ['Show icon', false]]);
  const r = indexResolved(resolvePage(doc, doc.pages[0]));
  assert.equal(r.get(`${inst.id}/${label.id}`).characters, 'Tag');
  assert.equal(r.get(`${inst.id}/${icon.id}`).visible, false);
});

test('libraries: publish components and styles, use them in another file', () => {
  const comp = M.createNode('COMPONENT', { name: 'Badge', width: 20, height: 20 });
  const source = docWith(comp);
  S.createStyle(source, 'paint', 'Brand/Primary', [M.solid('#7B4DFF')]);
  const library = C.publishLibrary(source);
  assert.equal(library.components.length, 1);
  assert.equal(Object.keys(library.styles).length, 1);
  const target = docWith();
  assert.ok(C.enableLibrary(target, library));
  const inst = C.createInstance(target, comp.id);
  assert.ok(inst, 'an instance of a library component');
  target.pages[0].children.push(inst);
  assert.equal(resolvePage(target, target.pages[0])[0]._missing, undefined, 'drawn from the library');
  C.disableLibrary(target, library.id);
  assert.equal(resolvePage(target, target.pages[0])[0]._missing, true, 'without the library the instance shows as missing');
});

test('styles: a layer keeps only the style id; changing the style changes every user; detach keeps the look', () => {
  const doc = docWith();
  const style = S.createStyle(doc, 'paint', 'Brand/Primary', [M.solid('#2F6BFF')]);
  const a = rect('a', 0, 0, 10, 10);
  doc.pages[0].children.push(a);
  S.setNodeStyle(doc, a, 'fill', style.id);
  assert.equal(a.styleIds.fill, style.id);
  style.value = [M.solid('#FF0000')];
  assert.equal(resolvePage(doc, doc.pages[0])[0].fills[0].color, '#FF0000');
  assert.deepEqual(S.styleUsers(doc, style.id).map((n) => n.name), ['a']);
  const textStyle = S.createStyle(doc, 'text', 'Heading/H1', { fontFamily: 'Inter', fontSize: 40, fontWeight: 700 });
  assert.deepEqual(S.groupedStyles(doc, 'text').map((g) => g[0] ?? g.group ?? g.name).length > 0, true);
  assert.equal(S.styleLeafName(textStyle), 'H1');
  S.deleteStyle(doc, style.id);
  assert.equal(a.styleIds?.fill, undefined);
  assert.equal(resolvePage(doc, doc.pages[0])[0].fills[0].color, '#FF0000', 'detached: the last look stays');
});

test('variables: modes, aliases, bindings, a mode per frame, tokens', () => {
  const doc = docWith();
  const theme = V.createCollection(doc, 'Theme', ['Light', 'Dark']);
  const [light, dark] = theme.modes;
  const bg = V.createVariable(doc, theme.id, 'color/bg', 'color', '#FFFFFF');
  bg.values[dark.id] = '#121212';
  const surface = V.createVariable(doc, theme.id, 'color/surface', 'color', { alias: bg.id });
  const radius = V.createVariable(doc, theme.id, 'radius/card', 'number', 16);
  assert.equal(V.resolveVariable(doc, surface.id, { [theme.id]: dark.id }), '#121212', 'an alias follows its variable');
  const card = rect('card', 0, 0, 100, 100, { bound: { 'fills.0': surface.id, cornerRadius: radius.id } });
  const darkFrame = frameWith({ variableModes: { [theme.id]: dark.id } }, card);
  doc.pages[0].children.push(darkFrame);
  const r = indexResolved(resolvePage(doc, doc.pages[0])).get(card.id);
  assert.equal(r.fills[0].color, '#121212', 'the frame picks the dark mode');
  assert.equal(r.cornerRadius, 16);
  assert.equal(V.resolveVariable(doc, bg.id, {}, { [bg.id]: '#00FF00' }), '#00FF00', 'a prototype run-time value wins');
  const third = V.addMode(doc, theme.id, 'Dim');
  assert.equal(bg.values[third.id], '#FFFFFF', 'a new mode starts from the default');
  assert.ok(V.removeMode(doc, theme.id, third.id));
  const tokens = V.exportTokens(doc);
  assert.equal(tokens.Theme.Dark.color.bg.$value, '#121212');
  assert.equal(tokens.Theme.Light.radius.card.$type, 'number');
  V.deleteVariable(doc, radius.id);
  assert.equal(card.bound.cornerRadius, undefined, 'a deleted variable unbinds');
  assert.ok(V.evaluateCondition(doc, { variableId: bg.id, op: '==', value: '#FFFFFF' }, {}, null));
});

test('the file format: save and read back, older or hand-made files are completed', () => {
  const doc = buildSample('kit', 'en');
  const text = serialize(doc);
  const back = parse(text);
  assert.equal(back.pages.length, doc.pages.length);
  assert.deepEqual(Object.keys(back.styles).sort(), Object.keys(doc.styles).sort());
  assert.equal(Object.keys(back.variables.vars).length, Object.keys(doc.variables.vars).length);
  assert.throws(() => parse('{not json'));
  const minimal = parse(JSON.stringify({ format: 'myappdesigner', pages: [{ name: 'Only', children: [{ type: 'RECTANGLE' }] }] }));
  assert.equal(minimal.pages[0].children[0].type, 'RECTANGLE');
  assert.ok(minimal.pages[0].children[0].id, 'missing ids are given');
  assert.ok(Array.isArray(minimal.comments) && minimal.styles && minimal.variables, 'missing parts are added');
});

test('every sample and template builds in both languages and every instance finds its component', () => {
  const builds = [
    ...SAMPLE_PROJECTS.flatMap((s) => ['ko', 'en'].map((language) => [`sample ${s.id}/${language}`, () => buildSample(s.id, language)])),
    ...TEMPLATES.flatMap(([id]) => ['ko', 'en'].map((language) => [`template ${id}/${language}`, () => buildTemplate(id, { language })])),
  ];
  for (const [name, build] of builds) {
    const doc = build();
    assert.ok(doc.pages.length > 0, `${name} has pages`);
    for (const page of doc.pages) {
      for (const top of resolvePage(doc, page)) {
        const walk = (n) => { assert.ok(!n._missing, `${name}: ${n.name} finds its component`); (n.children ?? []).forEach(walk); };
        walk(top);
      }
    }
  }
});

test('the samples show components, shared styles and variables', () => {
  for (const { id } of SAMPLE_PROJECTS) {
    const doc = buildSample(id, 'ko');
    const s = M.statistics(doc);
    assert.ok(s.styles >= 8, `${id}: styles (${s.styles})`);
    assert.ok(s.variables >= 5, `${id}: variables (${s.variables})`);
    let styled = 0; let bound = 0;
    M.walk(doc, (n) => { if (n.styleIds && Object.keys(n.styleIds).length) styled += 1; if (n.bound && Object.keys(n.bound).length) bound += 1; });
    assert.ok(styled > 0, `${id}: layers use the styles`);
    if (!isDarkSample(id)) assert.ok(bound > 0, `${id}: layers use the variables`);
  }
  for (const { id } of SAMPLE_PROJECTS) for (const language of ['ko', 'en']) assert.ok(M.components(buildSample(id, language)).length >= 1, `${id}/${language}: has a component`);
  const withParts = SAMPLE_PROJECTS.filter(({ id }) => (M.statistics(buildSample(id, 'en')).byType.INSTANCE ?? 0) > 0).map((s) => s.id);
  for (const id of ['travel', 'banking', 'landing', 'admin', 'shop', 'kit']) assert.ok(withParts.includes(id), `${id} has instances of components`);
});

test('the start page shows the same number of samples in every group (12), each id once', () => {
  assert.deepEqual(SAMPLE_GROUPS.map((g) => SAMPLE_PROJECTS.filter((s) => s.group === g.id).length), SAMPLE_GROUPS.map(() => 12));
  assert.equal(SAMPLE_PROJECTS.length, 12 * SAMPLE_GROUPS.length);
  assert.equal(new Set(SAMPLE_PROJECTS.map((s) => s.id)).size, SAMPLE_PROJECTS.length);
});
