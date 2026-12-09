// Working controls in the prototype player: text fields, toggles, sliders, tabs and drop-downs
// keep a value, draw the layer to match it, and write it to a bound variable.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as M from '../../src/design/model.js';
import * as P from '../../src/design/prototype.js';
import * as V from '../../src/design/variables.js';
import * as K from '../../src/design/controls.js';
import { resolveSubtree } from '../../src/design/resolve.js';
import { buildSample } from '../../src/domain/samples.js';

const solid = (color) => [{ type: 'solid', color, opacity: 1, visible: true }];
const node = (type, props, children = []) => Object.assign(M.createNode(type, props), { children });

/** A screen with one of each control, and a doc to play it in. */
function controlsDoc() {
  const doc = M.createDocument('Controls');
  const page = doc.pages[0];
  const collection = V.createCollection(doc, 'Form');
  const agree = V.createVariable(doc, collection.id, 'agree', 'boolean', false);
  const volume = V.createVariable(doc, collection.id, 'volume', 'number', 30);
  const nameVar = V.createVariable(doc, collection.id, 'name', 'string', '');
  const field = node('FRAME', { name: 'Field', x: 20, y: 20, width: 300, height: 44, control: { kind: 'input', placeholder: 'Your name', variableId: nameVar.id } }, [
    node('TEXT', { name: 'Hint', x: 12, y: 12, width: 200, height: 20, characters: 'Your name' }),
  ]);
  const sw = node('FRAME', { name: 'Switch', x: 20, y: 80, width: 52, height: 32, fills: solid('#C7C7CC'), control: { kind: 'toggle', variableId: agree.id } }, [
    node('ELLIPSE', { name: 'Knob', x: 4, y: 4, width: 24, height: 24 }),
  ]);
  const slider = node('FRAME', { name: 'Slider', x: 20, y: 130, width: 200, height: 20, control: { kind: 'slider', min: 0, max: 100, step: 10, variableId: volume.id } }, [
    node('RECTANGLE', { name: 'Fill', x: 0, y: 8, width: 10, height: 4 }),
    node('ELLIPSE', { name: 'Thumb', x: 0, y: 0, width: 20, height: 20 }),
    node('TEXT', { name: 'Value', x: 210, y: 0, width: 30, height: 20, characters: '0' }),
  ]);
  const tabs = node('FRAME', { name: 'Tabs', x: 20, y: 170, width: 300, height: 40, control: { kind: 'tabs', panelsId: null } }, [
    node('FRAME', { name: 'One', x: 0, y: 0, width: 100, height: 40, fills: solid('#FFFFFF') }, [node('TEXT', { name: 'Label', characters: 'One', fills: solid('#0000FF'), fontWeight: 700 })]),
    node('FRAME', { name: 'Two', x: 100, y: 0, width: 100, height: 40, fills: [] }, [node('TEXT', { name: 'Label', characters: 'Two', fills: solid('#888888'), fontWeight: 400 })]),
    node('FRAME', { name: 'Three', x: 200, y: 0, width: 100, height: 40, fills: [] }, [node('TEXT', { name: 'Label', characters: 'Three', fills: solid('#888888'), fontWeight: 400 })]),
    node('RECTANGLE', { name: 'Indicator', x: 0, y: 37, width: 100, height: 3 }),
  ]);
  const panels = node('FRAME', { name: 'Panels', x: 20, y: 220, width: 300, height: 100 }, [
    node('FRAME', { name: 'Panel 1', x: 0, y: 0, width: 300, height: 100 }),
    node('FRAME', { name: 'Panel 2', x: 0, y: 0, width: 300, height: 100, visible: true }),
    node('FRAME', { name: 'Panel 3', x: 0, y: 0, width: 300, height: 100 }),
  ]);
  tabs.control.panelsId = panels.id;
  const select = node('FRAME', { name: 'Select', x: 20, y: 340, width: 200, height: 40, control: { kind: 'dropdown', options: 'Seoul, Busan, Jeju' } }, [
    node('TEXT', { name: 'Choice', x: 10, y: 10, characters: 'Seoul' }),
  ]);
  const label = node('TEXT', { name: 'Greeting', x: 20, y: 400, characters: '', bound: { characters: nameVar.id } });
  const screenNode = node('FRAME', { name: 'Screen', x: 0, y: 0, width: 390, height: 844 }, [field, sw, slider, tabs, panels, select, label]);
  page.children.push(screenNode);
  return { doc, page, screen: screenNode, vars: { agree, volume, nameVar }, ids: { field: field.id, sw: sw.id, slider: slider.id, tabs: tabs.id, panels: panels.id, select: select.id, label: label.id } };
}

/** The screen resolved and drawn the way the state's controls say, indexed by id. */
function drawn(doc, page, screenNode, state) {
  const r = resolveSubtree(doc, page, screenNode, { runtime: state.runtime, variants: state.variants, modes: {} });
  const tree = K.applyControls(doc, r, state);
  const index = new Map();
  const walk = (n) => { index.set(n.id, n); for (const c of n.children ?? []) walk(c); };
  walk(tree);
  return index;
}

test('controls: a field starts empty when its hint is its text, and typing goes to its variable', () => {
  const { doc, page, screen, ids, vars } = controlsDoc();
  let state = P.createPlayer(doc, page.id, screen.id);
  let shown = drawn(doc, page, screen, state);
  assert.equal(K.controlValue(doc, shown.get(ids.field), state), '');
  state = K.setControlValue(doc, state, shown.get(ids.field), 'Mina');
  assert.equal(state.runtime[vars.nameVar.id], 'Mina');
  shown = drawn(doc, page, screen, state);
  assert.equal(K.firstText(shown.get(ids.field)).characters, 'Mina');
  // Text bound to the same variable follows.
  assert.equal(shown.get(ids.label).characters, 'Mina');
  // While typing, the layer's own text hides (the player shows a real input there).
  const editing = K.applyControls(doc, resolveSubtree(doc, page, screen, { runtime: state.runtime, variants: {}, modes: {} }), state, { editing: ids.field });
  assert.equal(K.firstText(editing.children[0]).characters, '');
});

test('controls: a password field shows dots', () => {
  const { doc, page, screen, ids } = controlsDoc();
  screen.children[0].control.password = true;
  let state = P.createPlayer(doc, page.id, screen.id);
  state = K.setControlValue(doc, state, drawn(doc, page, screen, state).get(ids.field), 'abc');
  assert.equal(K.firstText(drawn(doc, page, screen, state).get(ids.field)).characters, '•••');
});

test('controls: a switch flips, its knob slides and its track takes the on colour', () => {
  const { doc, page, screen, ids, vars } = controlsDoc();
  let state = P.createPlayer(doc, page.id, screen.id);
  let shown = drawn(doc, page, screen, state);
  assert.equal(K.controlValue(doc, shown.get(ids.sw), state), false);
  state = K.setControlValue(doc, state, shown.get(ids.sw), true);
  assert.equal(state.runtime[vars.agree.id], true);
  shown = drawn(doc, page, screen, state);
  const sw = shown.get(ids.sw);
  assert.equal(sw.children[0].x, 52 - 24 - 4);
  assert.equal(sw.fills[0].color, '#0D99FF');
  // A variable set by an interaction moves the switch too.
  state = P.runActions(doc, state, [{ type: 'setVariable', variableId: vars.agree.id, value: 'toggle' }]);
  assert.equal(K.controlValue(doc, drawn(doc, page, screen, state).get(ids.sw), state), false);
});

test('controls: a slider snaps to its step and moves its thumb, fill and value text', () => {
  const { doc, page, screen, ids, vars } = controlsDoc();
  const control = screen.children[2].control;
  assert.equal(K.sliderValueAt(control, 0.44), 40);
  assert.equal(K.sliderValueAt(control, 1.5), 100);
  assert.equal(K.sliderValueAt(control, -1), 0);
  let state = P.createPlayer(doc, page.id, screen.id);
  let shown = drawn(doc, page, screen, state);
  assert.equal(K.controlValue(doc, shown.get(ids.slider), state), 30); // from its variable
  state = K.setControlValue(doc, state, shown.get(ids.slider), 50);
  assert.equal(state.runtime[vars.volume.id], 50);
  shown = drawn(doc, page, screen, state);
  const [fill, thumb, value] = shown.get(ids.slider).children;
  assert.equal(thumb.x, 0.5 * (200 - 20));
  assert.equal(fill.width, 100);
  assert.equal(value.characters, '50');
});

test('controls: tabs lend the chosen look, move the indicator and show one panel', () => {
  const { doc, page, screen, ids } = controlsDoc();
  let state = P.createPlayer(doc, page.id, screen.id);
  let shown = drawn(doc, page, screen, state);
  assert.equal(K.controlValue(doc, shown.get(ids.tabs), state), 0);
  assert.deepEqual(shown.get(ids.panels).children.map((c) => c.visible), [true, false, false]);
  state = K.setControlValue(doc, state, shown.get(ids.tabs), 2);
  shown = drawn(doc, page, screen, state);
  const [one, , three, indicator] = shown.get(ids.tabs).children;
  assert.equal(three.fills[0].color, '#FFFFFF');
  assert.equal(three.children[0].fills[0].color, '#0000FF');
  assert.equal(three.children[0].fontWeight, 700);
  assert.equal(one.children[0].fills[0].color, '#888888');
  assert.equal(indicator.x, 200);
  assert.deepEqual(shown.get(ids.panels).children.map((c) => c.visible), [false, false, true]);
});

test('controls: a drop-down lists its items and shows the choice', () => {
  const { doc, page, screen, ids } = controlsDoc();
  assert.deepEqual(K.controlOptions(screen.children[5].control), ['Seoul', 'Busan', 'Jeju']);
  assert.deepEqual(K.controlOptions({ options: 'A\nB, C' }), ['A', 'B', 'C']);
  let state = P.createPlayer(doc, page.id, screen.id);
  state = K.setControlValue(doc, state, drawn(doc, page, screen, state).get(ids.select), 'Jeju');
  assert.equal(K.firstText(drawn(doc, page, screen, state).get(ids.select)).characters, 'Jeju');
});

test('controls: the nearest control in a chain wins, and plain layers are not controls', () => {
  const { screen } = controlsDoc();
  const [field] = screen.children;
  assert.equal(K.controlInChain([screen, field, field.children[0]]).node, field);
  assert.equal(K.controlInChain([screen]), null);
  assert.equal(K.controlOf({ control: { kind: 'none' } }), null);
});

test('controls: instances switch to their on variant', () => {
  const doc = M.createDocument('Variants');
  const page = doc.pages[0];
  const off = node('COMPONENT', { name: 'State=Off', x: 0, y: 0, width: 40, height: 20 });
  const on = node('COMPONENT', { name: 'State=On', x: 60, y: 0, width: 40, height: 20 });
  const set = node('COMPONENT_SET', { name: 'Check', x: 0, y: 0, width: 120, height: 40 }, [off, on]);
  page.children.push(set);
  const pair = K.variantPair(doc, off.id);
  assert.deepEqual(pair, { on: on.id, off: off.id, isOn: false });
  assert.equal(K.variantPair(doc, on.id).isOn, true);
  const inst = { _ref: 'x', type: 'INSTANCE', mainId: off.id, control: { kind: 'toggle' } };
  const state = K.setControlValue(doc, P.createPlayer(doc, page.id), inst, true);
  assert.equal(state.variants.x, on.id);
});

test('controls: the form, banking and navigation samples use working controls', () => {
  const kinds = (doc) => { const out = new Set(); M.walk(doc.pages[0], (n) => { if (n.control) out.add(n.control.kind); }); return [...out].sort(); };
  assert.deepEqual(kinds(buildSample('formKit', 'en')), ['dropdown', 'input', 'slider', 'tabs', 'toggle']);
  assert.ok(kinds(buildSample('banking', 'en')).includes('slider'));
  assert.deepEqual(kinds(buildSample('navKit', 'en')), ['tabs']);
  const onboarding = buildSample('onboarding', 'en');
  const triggers = new Set();
  M.walk(onboarding.pages[0], (n) => { for (const it of n.interactions ?? []) triggers.add(it.trigger.type); });
  assert.ok(triggers.has('swipeLeft') && triggers.has('swipeRight'));
});
