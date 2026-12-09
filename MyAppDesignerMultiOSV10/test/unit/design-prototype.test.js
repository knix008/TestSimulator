// Prototyping and hand-off: interactions and flows, the player's state (navigate, back, overlays,
// variables, conditions, variant changes), smart animate matching, and the code, measurements and
// export lists of the Inspect tab.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as M from '../../src/design/model.js';
import * as P from '../../src/design/prototype.js';
import * as I from '../../src/design/inspect.js';
import * as V from '../../src/design/variables.js';
import { resolvePage, indexResolved } from '../../src/design/resolve.js';
import { buildSample, SAMPLE_PROJECTS } from '../../src/domain/samples.js';

const screen = (name, x) => M.createNode('FRAME', { name, x, y: 0, width: 390, height: 844 });

function prototypeDoc() {
  const doc = M.createDocument('Proto');
  const page = doc.pages[0];
  const home = screen('Home', 0);
  const detail = screen('Detail', 500);
  const sheet = M.createNode('FRAME', { name: 'Sheet', x: 1000, y: 0, width: 390, height: 300 });
  const button = M.createNode('RECTANGLE', { name: 'Open', x: 20, y: 700, width: 100, height: 44 });
  button.interactions = [P.createInteraction('click', { type: 'navigate', destinationId: detail.id, transition: { type: 'smartAnimate', duration: 300 } })];
  home.children.push(button);
  const back = M.createNode('RECTANGLE', { name: 'Back', x: 20, y: 40, width: 40, height: 40 });
  back.interactions = [P.createInteraction('click', { type: 'back' })];
  detail.children.push(back);
  page.children.push(home, detail, sheet);
  P.addFlow(page, home.id, 'Main');
  return { doc, page, home, detail, sheet, button };
}

test('interactions and flows: links between screens, a flow starting point, dead links cleaned', () => {
  const { doc, page, home, detail, sheet } = prototypeDoc();
  assert.deepEqual(P.topFrames(page).map((f) => f.name), ['Home', 'Detail', 'Sheet']);
  assert.equal(page.flows[0].startId, home.id);
  const links = P.connections(page);
  assert.deepEqual(links.map((l) => l.to), [detail.id, null], 'a link to Detail, and a Back link (drawn without a target)');
  const orphan = M.createNode('RECTANGLE', { name: 'x' });
  orphan.interactions = [P.createInteraction('click', { type: 'navigate', destinationId: sheet.id })];
  home.children.push(orphan);
  M.removeNodes(doc, [sheet.id]);
  P.pruneLinks(doc);
  assert.equal(orphan.interactions[0].actions[0].destinationId, null, 'a link to a deleted frame is dropped');
  for (const list of [P.TRIGGERS, P.ACTIONS, P.TRANSITIONS, P.EASINGS]) assert.ok(list.length >= 4);
  assert.ok(P.TRIGGERS.includes('afterDelay') && P.ACTIONS.includes('setVariable') && P.TRANSITIONS.includes('smartAnimate'));
});

test('the player: navigate, back, overlays and their place', () => {
  const { doc, page, home, detail, sheet } = prototypeDoc();
  let state = P.createPlayer(doc, page.id);
  assert.equal(state.screen, home.id, 'starts at the flow');
  state = P.runActions(doc, state, [{ type: 'navigate', destinationId: detail.id, transition: { type: 'push', direction: 'left' } }]);
  assert.equal(state.screen, detail.id);
  assert.equal(state.transition.type, 'push');
  state = P.runActions(doc, state, [{ type: 'openOverlay', destinationId: sheet.id, overlay: { position: 'bottomCenter' } }]);
  assert.equal(state.overlays.length, 1);
  state = P.runActions(doc, state, [{ type: 'back' }]);
  assert.equal(state.overlays.length, 0, 'back closes the overlay first');
  assert.equal(state.screen, detail.id);
  state = P.runActions(doc, state, [{ type: 'back' }]);
  assert.equal(state.screen, home.id);
  assert.equal(P.runActions(doc, state, [{ type: 'openUrl', url: 'https://example.com' }]).url.href, 'https://example.com');
  assert.deepEqual(P.overlayPosition('bottomCenter', { width: 390, height: 844 }, { width: 390, height: 300 }), { x: 0, y: 544 });
  assert.deepEqual(P.overlayPosition('center', { width: 400, height: 800 }, { width: 200, height: 200 }), { x: 100, y: 300 });
});

test('the player: a click on a label runs its button\'s interaction', () => {
  const { doc, page, button } = prototypeDoc();
  const r = indexResolved(resolvePage(doc, page));
  const chain = [r.get(page.children[0].id), r.get(button.id)];
  const found = P.interactionsFor(chain, 'click');
  assert.equal(found.layer.name, 'Open');
  assert.equal(P.interactionsFor(chain, 'hover'), null);
});

test('variables at run time: set, expressions, conditions', () => {
  const { doc, page } = prototypeDoc();
  const c = V.createCollection(doc, 'State');
  const count = V.createVariable(doc, c.id, 'Count', 'number', 1);
  const on = V.createVariable(doc, c.id, 'On', 'boolean', false);
  assert.equal(P.evaluateExpression(doc, '2 + 3 * 4'), 14);
  assert.equal(P.evaluateExpression(doc, '(2 + 3) * 4'), 20);
  assert.equal(P.evaluateExpression(doc, '{Count} + 1'), 2);
  assert.equal(P.evaluateExpression(doc, '"a" + "b"'), 'ab');
  assert.equal(P.evaluateExpression(doc, '3 > 2 && !false'), true);
  let state = P.createPlayer(doc, page.id);
  state = P.runActions(doc, state, [{ type: 'setVariable', variableId: count.id, value: '{Count} + 10' }]);
  assert.equal(state.runtime[count.id], 11);
  state = P.runActions(doc, state, [{ type: 'setVariable', variableId: on.id, value: 'toggle' }]);
  assert.equal(state.runtime[on.id], true);
  state = P.runActions(doc, state, [{ type: 'conditional', condition: { variableId: count.id, op: '>', value: 5 }, then: [{ type: 'setVariable', variableId: count.id, value: '0' }], else: [] }]);
  assert.equal(state.runtime[count.id], 0);
  assert.equal(V.variableById(doc, count.id).values[c.defaultModeId], 1, 'the file itself is not changed');
});

test('change to: an instance switches variant in the player', () => {
  const doc = buildSample('kit', 'en');
  const set = doc.pages[0].children.find((n) => n.type === 'COMPONENT_SET');
  const [first, second] = set.children;
  assert.ok(P.changeTargets(doc, first.id).some((t) => t.id === second.id));
  let state = P.createPlayer(doc, doc.pages[0].id);
  state = P.runActions(doc, state, [{ type: 'changeTo', destinationId: second.id }], 'inst-ref');
  assert.equal(state.variants['inst-ref'], second.id);
});

test('smart animate: layers are paired by name and in between values mix', () => {
  const a = { children: [{ name: 'Card', x: 0, y: 0, width: 100, height: 100, opacity: 1, fills: [M.solid('#000000')] }, { name: 'Gone', x: 0, y: 0 }] };
  const b = { children: [{ name: 'Card', x: 100, y: 50, width: 200, height: 100, opacity: 0, fills: [M.solid('#FFFFFF')] }, { name: 'New', x: 0, y: 0 }] };
  const m = P.matchLayers(a, b);
  assert.deepEqual(m.pairs.map((p) => p.key), ['/Card']);
  assert.deepEqual([m.onlyFrom.map((n) => n.name), m.onlyTo.map((n) => n.name)], [['Gone'], ['New']]);
  const half = P.tweenLayer(a.children[0], b.children[0], 0.5);
  assert.deepEqual([half.x, half.y, half.width, half.opacity], [50, 25, 150, 0.5]);
  assert.equal(half.fills[0].color.toUpperCase().slice(0, 3), '#80');
  assert.equal(P.ease('linear', 0.5), 0.5);
  assert.ok(P.ease('easeIn', 0.5) < 0.5 && P.ease('easeOut', 0.5) > 0.5);
});

test('inspect: CSS, SwiftUI, Compose and Tailwind of a layer; HTML of a frame', () => {
  const card = M.createNode('FRAME', { name: 'Card', x: 10, y: 20, width: 200, height: 120, cornerRadius: 12, fills: [M.solid('#2F6BFF')], effects: [{ type: 'dropShadow', color: '#000000', opacity: 0.2, x: 0, y: 4, blur: 16, spread: 0, visible: true }] });
  const title = M.createNode('TEXT', { name: 'Title', characters: 'Hello', x: 16, y: 16, fontSize: 24, fontWeight: 700, fills: [M.solid('#FFFFFF')] });
  card.children.push(title);
  const doc = M.createDocument('Code');
  doc.pages[0].children.push(card);
  const r = indexResolved(resolvePage(doc, doc.pages[0]));
  const node = r.get(card.id);
  const css = I.cssCode(node);
  for (const part of ['width: 200px', 'height: 120px', 'border-radius: 12px', 'background: #2F6BFF', 'box-shadow']) assert.ok(css.includes(part), `CSS has ${part}`);
  assert.match(I.codeFor(node, 'swiftui'), /RoundedRectangle|cornerRadius/);
  assert.match(I.codeFor(node, 'compose'), /Modifier|RoundedCornerShape/);
  assert.match(I.codeFor(node, 'tailwind'), /rounded|w-\[200px\]/);
  const text = I.cssCode(r.get(title.id));
  assert.ok(text.includes('font-size: 24px') && text.includes('font-weight: 700'));
  const html = I.htmlFor(node);
  assert.ok(html.includes('Hello'), 'the HTML holds the text');
  assert.deepEqual(I.CODE_LANGUAGES, ['css', 'swiftui', 'compose', 'tailwind']);
});

test('inspect: distances between two layers', () => {
  const m = I.measureBetween({ x: 0, y: 0, width: 100, height: 50 }, { x: 150, y: 80, width: 20, height: 20 });
  const values = JSON.stringify(m);
  assert.ok(values.includes('50') && values.includes('30'), `50 px across, 30 px down (${values})`);
});

test('every sample can be played: presses go somewhere on every page, and every target exists', () => {
  for (const { id } of SAMPLE_PROJECTS) {
    for (const language of ['ko', 'en']) {
      const doc = buildSample(id, language);
      let clicks = 0;
      M.walk(doc, (n) => {
        for (const it of n.interactions ?? []) {
          if (it.trigger?.type === 'click') clicks += 1;
          for (const a of it.actions ?? []) if (a.destinationId) assert.ok(M.findNode(doc, a.destinationId), `${id}/${language}: ${n.name} points to a layer that exists`);
        }
      });
      assert.ok(clicks >= 2, `${id}/${language}: parts answer a click (${clicks})`);
      // A sample with one screen opens the notice overlay, which its Close button closes.
      for (const page of doc.pages) {
        const screens = P.topFrames(page);
        let player = P.createPlayer(doc, page.id);
        const start = M.findNode(doc, player.screen);
        let pressed = null;
        M.walk(start, (n) => { if (!pressed && n !== start && n.interactions?.some((it) => it.trigger?.type === 'click' && it.actions[0]?.type !== 'back')) pressed = n; });
        if (!pressed) continue;
        player = P.runActions(doc, player, pressed.interactions.find((it) => it.trigger.type === 'click' && it.actions[0]?.type !== 'back').actions, pressed.id);
        assert.ok(player.screen !== start.id || player.overlays.length || player.transition?.scrollTo || player.url, `${id}/${language}: a press on ${pressed.name} changes what is shown`);
        assert.ok(screens.length >= 1);
      }
    }
  }
});
