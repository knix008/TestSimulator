// Canvas numbers at any zoom: ruler steps and labels, the dot grid spacing, the scale bar, the zoom text.
import assert from 'node:assert/strict';
import test from 'node:test';
import { formatRulerValue, formatZoomPercent, gridSpacing, isDarkColor, niceStep, roundZoomPercent, rulerStep, scaleBarLength } from '../../src/editor/scale.js';
import { CANVAS_ZOOM, defaultSettings, normalizeSettings, zoomStep } from '../../src/domain/settings.js';
import { ZOOM_MAX, ZOOM_MIN } from '../../src/editor/canvas.js';

test('niceStep gives 1-2-5 numbers of any size', () => {
  assert.equal(niceStep(0.003), 0.005);
  assert.equal(niceStep(1), 1);
  assert.equal(niceStep(1.2), 2);
  assert.equal(niceStep(3), 5);
  assert.equal(niceStep(7), 10);
  assert.equal(niceStep(420000), 500000);
});

test('the ruler keeps labelled ticks at least 50 screen pixels apart from 0.1 % to 500 000 %', () => {
  for (const zoom of [0.001, 0.01, 0.3, 1, 2.5, 40, 900, 5000]) {
    const step = rulerStep(zoom);
    assert.ok(step * zoom >= 50 - 1e-6, `zoom ${zoom}: ${step * zoom}px`);
    assert.ok(step * zoom <= 250 + 1e-6, `zoom ${zoom}: not too sparse (${step * zoom}px)`);
  }
  assert.equal(rulerStep(1), 50);
  assert.equal(rulerStep(5000), 0.01, 'below one page pixel at extreme zoom');
  assert.equal(rulerStep(0.001), 50000);
});

test('ruler labels use the decimals the step needs', () => {
  assert.equal(formatRulerValue(1200, 100), '1200');
  assert.equal(formatRulerValue(12.5, 0.5), '12.5');
  assert.equal(formatRulerValue(813.684, 0.01), '813.68');
  assert.equal(formatRulerValue(3, 0.01), '3');
  assert.equal(formatRulerValue(-0.0001, 0.01), '0');
});

test('the dot grid stays between 12 and 48 screen pixels at every zoom', () => {
  for (const zoom of [0.001, 0.05, 0.5, 1, 3, 17, 300, 5000]) {
    const g = gridSpacing(8, zoom);
    assert.ok(g.screen >= 12 - 1e-9 && g.screen <= 48 + 1e-9, `zoom ${zoom}: ${g.screen}`);
  }
  assert.deepEqual(gridSpacing(8, 1), { page: 16, screen: 16 }, '8 px dots would be too dense at 100 %: doubled');
  assert.deepEqual(gridSpacing(8, 2), { page: 8, screen: 16 });
  assert.equal(gridSpacing(0, 1), null);
});

test('the scale bar shows a round length 60–150 screen pixels long', () => {
  for (const zoom of [0.001, 0.485, 1, 4, 5000]) {
    const s = scaleBarLength(zoom);
    assert.ok(s.screen >= 60 - 1e-6 && s.screen <= 150 + 1e-6, `zoom ${zoom}: ${s.screen}`);
  }
  assert.equal(scaleBarLength(0.485).length, 200);
  assert.equal(scaleBarLength(4).length, 20);
});

test('zoom as text and as a rounded percent', () => {
  assert.equal(formatZoomPercent(150), '150%');
  assert.equal(formatZoomPercent(500000), '500,000%');
  assert.equal(formatZoomPercent(33.3333), '33.3%');
  assert.equal(formatZoomPercent(0.1), '0.1%');
  assert.equal(roundZoomPercent(48.5123), 48.5);
  assert.equal(roundZoomPercent(1234.5), 1235);
});

test('dark page backgrounds turn the grid dots light', () => {
  assert.equal(isDarkColor('#F5F5F5'), false);
  assert.equal(isDarkColor('#121212'), true);
  assert.equal(isDarkColor('#fff'), false);
  assert.equal(isDarkColor('rgb(20, 20, 30)'), true);
  assert.equal(isDarkColor('not a colour'), false);
});

test('the zoom range is nearly unlimited and its steps reach both ends', () => {
  assert.equal(ZOOM_MIN * 100, CANVAS_ZOOM.min);
  assert.equal(ZOOM_MAX * 100, CANVAS_ZOOM.max);
  assert.equal(CANVAS_ZOOM.steps[0], CANVAS_ZOOM.min);
  assert.equal(CANVAS_ZOOM.steps.at(-1), CANVAS_ZOOM.max);
  assert.equal(zoomStep(800, 1), 1200);
  assert.equal(zoomStep(0.5, -1), 0.2);
});

test('grid, snapping and scale bar settings: defaults and cleaning', () => {
  const d = defaultSettings();
  assert.equal(d.showGrid, true);
  assert.equal(d.showScaleBar, true);
  assert.equal(d.snapToGrid, false);
  assert.equal(d.gridSize, 8);
  assert.equal(d.gridStrength, 60);
  assert.equal(d.scaleBarPos, null);
  const n = normalizeSettings({ gridSize: 7, gridStrength: 250, scaleBarPos: { x: 10.4, y: 'x' }, showGrid: 'yes' });
  assert.equal(n.gridSize, 8, 'an unknown spacing falls back');
  assert.equal(n.gridStrength, 100);
  assert.equal(n.scaleBarPos, null, 'a broken position is dropped');
  assert.equal(n.showGrid, true);
  assert.deepEqual(normalizeSettings({ scaleBarPos: { x: 10.4, y: 20.6 } }).scaleBarPos, { x: 10, y: 21 });
});
