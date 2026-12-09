// The user's own palettes (domain/palettes.js): cleaning, saving, removing, colours of layers; the library items.
import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanPalettes, layerColors, MAX_COLORS, MAX_PALETTES, newPaletteId, paletteColor, removePalette, savePalette } from '../../src/domain/palettes.js';
import { assetById, customPaletteItems, useCustomPalettes } from '../../src/domain/assets.js';
import { normalizeSettings } from '../../src/domain/settings.js';

test('palettes: colours are read as #RRGGBB from short, long and alpha forms; anything else is dropped', () => {
  assert.equal(paletteColor('#abc'), '#AABBCC');
  assert.equal(paletteColor('2f6bff'), '#2F6BFF');
  assert.equal(paletteColor('#2F6BFF80'), '#2F6BFF');
  assert.equal(paletteColor('blue'), null);
  assert.equal(paletteColor(''), null);
});

test('palettes: the stored list is cleaned (no colour or no id dropped, ids unique, limits kept)', () => {
  const list = cleanPalettes([
    { id: 'a', name: '  Brand  ', colors: ['#fff', 'nope', '#000000'] },
    { id: 'a', name: 'Twice', colors: ['#111111'] },
    { id: 'b', name: 'Empty', colors: [] },
    { name: 'No id', colors: ['#222222'] },
    { id: 'c', colors: Array.from({ length: 20 }, (_, i) => `#0000${String(i).padStart(2, '0')}`) },
    null, 'text',
  ]);
  assert.deepEqual(list.map((p) => p.id), ['a', 'c']);
  assert.deepEqual(list[0], { id: 'a', name: 'Brand', colors: ['#FFFFFF', '#000000'] });
  assert.equal(list[1].colors.length, MAX_COLORS);
  assert.equal(cleanPalettes(Array.from({ length: 50 }, (_, i) => ({ id: `p${i}`, colors: ['#123456'] }))).length, MAX_PALETTES);
  assert.deepEqual(cleanPalettes('x'), []);
});

test('palettes: saving adds with a new id or replaces in place; removing takes one out', () => {
  let list = savePalette([], { name: 'One', colors: ['#111111'] });
  assert.equal(list.length, 1);
  assert.match(list[0].id, /^p[0-9a-z]+$/);
  list = savePalette(list, { name: 'Two', colors: ['#222222', '#333333'] });
  assert.equal(list.length, 2);
  assert.notEqual(list[0].id, list[1].id);
  const first = list[0].id;
  list = savePalette(list, { id: first, name: 'One again', colors: ['#444444'] });
  assert.deepEqual(list.map((p) => p.name), ['One again', 'Two']);
  assert.deepEqual(savePalette(list, { name: 'No colours', colors: [] }), list, 'a palette without colours is not saved');
  assert.deepEqual(removePalette(list, first).map((p) => p.name), ['Two']);
  assert.equal(newPaletteId([{ id: 'p1' }], 1), 'p2');
});

test('palettes: the colours of layers and their children, visible ones, most used first', () => {
  const nodes = [
    { fills: [{ type: 'solid', color: '#ff0000' }], children: [{ fills: [{ type: 'solid', color: '#FF0000' }], strokes: [{ type: 'solid', color: '#00ff00' }] }] },
    { fills: [{ type: 'linear', stops: [{ color: '#0000ff' }, { color: '#00FF00' }] }, { type: 'solid', color: '#999999', visible: false }] },
  ];
  assert.deepEqual(layerColors(nodes), ['#FF0000', '#00FF00', '#0000FF']);
  assert.deepEqual(layerColors(nodes, 1), ['#FF0000']);
  assert.deepEqual(layerColors([]), []);
});

test('palettes: the settings keep them cleaned; the library lists them as items that build swatches', () => {
  const s = normalizeSettings({ customPalettes: [{ id: 'mine', name: 'Mine', colors: ['#123456', '#abcdef'] }, { id: 'bad', colors: [] }] }, 'en');
  assert.deepEqual(s.customPalettes, [{ id: 'mine', name: 'Mine', colors: ['#123456', '#ABCDEF'] }]);
  useCustomPalettes(s.customPalettes);
  try {
    assert.deepEqual(customPaletteItems().map((i) => i.id), ['mypalette:mine']);
    const item = assetById('mypalette:mine');
    assert.equal(item.name, 'Mine');
    const node = item.build();
    assert.equal(node.children.length, 2);
    assert.equal(node.children[1].children[0].fills[0].color.toUpperCase(), '#ABCDEF');
    assert.equal(assetById('mypalette:gone'), null);
  } finally {
    useCustomPalettes([]);
  }
});
