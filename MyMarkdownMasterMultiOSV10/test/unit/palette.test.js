// The insert palette (left panel › Insert): groups, 100 emoji per kind and 100 symbols per table, snippets,
// and pictures that are valid SVG.
import assert from 'node:assert/strict';
import test from 'node:test';
import { EMOJI_KINDS, SYMBOL_KINDS, graphemes, paletteGroups, snippet } from '../../src/domain/palette-data.js';

const t = (key) => (key === 'palette.lang' ? 'ko' : key);

test('palette: every emoji kind and every symbol table has 100 different characters', () => {
  const groups = paletteGroups(t);
  for (const kind of EMOJI_KINDS) {
    const g = groups.find((x) => x.id === `emoji-${kind}`);
    assert.equal(g.items.length, 100, `emoji ${kind}: ${g.items.length}`);
    assert.equal(new Set(g.items.map((i) => i.char)).size, 100, `emoji ${kind} unique`);
    for (const item of g.items) assert.equal(graphemes(item.char).length, 1, `emoji ${kind}: ${item.char} is one character`);
  }
  for (const kind of SYMBOL_KINDS) {
    const g = groups.find((x) => x.id === `symbol-${kind}`);
    assert.equal(g.items.length, 100, `symbol ${kind}: ${g.items.length}`);
    assert.equal(new Set(g.items.map((i) => i.char)).size, 100, `symbol ${kind} unique`);
  }
});

test('palette: groups have unique ids; snippets put the cursor at their mark', () => {
  const groups = paletteGroups(t, [{ id: 'a', label: 'Mine', text: 'hello' }]);
  const ids = groups.flatMap((g) => g.items.map((i) => i.id));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(groups.find((g) => g.id === 'tools').items.length >= 50);
  assert.deepEqual(snippet('**‸**'), { text: '****', cursor: 2 });
  assert.deepEqual(snippet('| a | b |'), { text: '| a | b |', cursor: 9 });
  const er = groups.find((g) => g.id === 'diagrams').items.find((i) => i.id === 'diagram:erDiagram');
  assert.ok(snippet(er.text).text.includes('||--o{'), 'mermaid "|" stays content');
  assert.equal(groups.find((g) => g.id === 'custom').items[0].text, 'hello');
});

test('palette: pictures are SVG documents', () => {
  for (const g of paletteGroups(t).filter((x) => x.pictures)) {
    assert.ok(g.items.length > 0, g.id);
    for (const item of g.items) {
      assert.match(item.image.svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"[^>]*>[\s\S]*<\/svg>\n$/, item.id);
      assert.match(item.image.name, /\.svg$/);
    }
  }
  assert.equal(paletteGroups(t).find((g) => g.id === 'lineIcons').items.length, 100);
});
