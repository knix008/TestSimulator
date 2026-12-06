// The 3D view's guides: rulers, the 5 × 5 grid and the scale bar are settings of their own, each with a
// toolbar button (its own picture), and the scale bar's dragged place is kept.
import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultSettings, normalizeSettings } from '../../src/domain/settings.js';
import '../../src/wb/index.js';
import { COMMANDS } from '../../src/wb/registry.js';
import { STD_TOOLBARS } from '../../src/wb/std.js';

test('rulers, grid and scale bar are on by default and can be turned off', () => {
  const s = defaultSettings('ko');
  assert.equal(s.showRulers, true);
  assert.equal(s.showGrid, true);
  assert.equal(s.showScaleBar, true);
  assert.equal(s.scaleBarPos, null);
  const off = normalizeSettings({ showRulers: false, showScaleBar: false, showGrid: false }, 'ko');
  assert.deepEqual([off.showRulers, off.showScaleBar, off.showGrid], [false, false, false]);
});

test('the scale bar place is kept when it is valid, and dropped when not', () => {
  assert.deepEqual(normalizeSettings({ scaleBarPos: { right: 300, bottom: 120 } }, 'en').scaleBarPos, { right: 300, bottom: 120 });
  assert.deepEqual(normalizeSettings({ scaleBarPos: { right: -5, bottom: 7 } }, 'en').scaleBarPos, { right: 0, bottom: 7 });
  for (const bad of ['x', { right: 'a', bottom: 1 }, [1, 2], { right: 1 }]) assert.equal(normalizeSettings({ scaleBarPos: bad }, 'en').scaleBarPos, null, JSON.stringify(bad));
});

test('the toolbar has an on/off button for the grid, the rulers and the scale bar', () => {
  const view = STD_TOOLBARS.find((t) => t.id === 'std.view').items;
  for (const id of ['view.grid', 'view.rulers', 'view.scaleBar']) {
    assert.ok(view.includes(id), `${id} on the toolbar`);
    const c = COMMANDS.get(id);
    assert.ok(c && typeof c.checked === 'function', `${id} shows whether it is on`);
    assert.ok(c.tipKo && c.tipEn, `${id} has a tip in both languages`);
  }
  const icons = ['view.grid', 'view.rulers', 'view.scaleBar'].map((id) => COMMANDS.get(id).icon);
  assert.equal(new Set(icons).size, 3);
});
