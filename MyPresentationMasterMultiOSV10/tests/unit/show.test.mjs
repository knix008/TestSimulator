// Show package: effect catalogue, step model (units, triggers, timeline), motion paths,
// custom shows, ink → freeforms, QR encoder, zoom / action-button geometry, model defaults.
import assert from 'node:assert/strict';
import * as C from '../../src/js/show/catalog.js';
import { makeCustomShow, copyCustomShow, showOrder, inkToFreeforms, pruneCustomShows } from '../../src/js/show/customShows.js';
import { encodeQr, qrSvg } from '../../src/js/show/qr.js';
import { newDoc, makeSlide, makeElement, normalizeDoc, cloneSlide, textFromPlain, textBody } from '../../src/js/core/model.js';
import { actionButtonGeometry, ACTION_BUTTONS } from '../../src/js/render/actionButtons.js';
import { shapeGeometry } from '../../src/js/render/shapes.js';
import { DYNAMIC_BACKGROUNDS, dynamicCss, defaultDynamicFill } from '../../src/js/render/dynamicBg.js';
import { fillCss } from '../../src/js/render/fill.js';
import { renderChart, sampleChart } from '../../src/js/render/charts.js';
import { STRINGS } from '../../src/js/core/strings.js';
import { chiselPath, inkPrefs, INK_DEFAULTS, HL_SWATCHES, PEN_SWATCHES, pointerCursor } from '../../src/js/show/inkTools.js';
import { removeInk } from '../../src/js/show/inkDoc.js';
import fs from 'node:fs';
// drawMode.js needs a DOM: its highlighter colours are read from the source
const HIGHLIGHT_COLORS = JSON.parse(fs.readFileSync(new URL('../../src/js/draw/drawMode.js', import.meta.url), 'utf8').match(/HIGHLIGHT_COLORS = (\[[^\]]*\])/)[1].replace(/'/g, '"'));

const textEl = (n, levels = []) => makeElement('text', { text: textBody(Array.from({ length: n }, (_, i) => ({ align: 'left', level: levels[i] || 0, bullet: null, lineHeight: 1.15, spaceBefore: 0, spaceAfter: 0, runs: [{ text: `Para ${i + 1}` }] }))) });

export const tests = [
  { name: 'the catalogue has PowerPoint + Keynote effects in every category, each with a name', run: () => {
    assert.ok(C.ANIM_EFFECTS.entrance.length >= 60, `entrance ${C.ANIM_EFFECTS.entrance.length}`);
    assert.ok(C.ANIM_EFFECTS.exit.length >= 60, `exit ${C.ANIM_EFFECTS.exit.length}`);
    assert.ok(C.ANIM_EFFECTS.emphasis.length >= 28, `emphasis ${C.ANIM_EFFECTS.emphasis.length}`);
    assert.ok(Object.keys(C.PATH_PRESETS).filter((x) => x !== 'custom').length >= 20, 'at least 20 preset paths');
    for (const id of ['blinds', 'box', 'checkerboard', 'circle', 'diamond', 'dissolve', 'peek', 'plus', 'randomBars', 'split', 'strips', 'wedge', 'wheel', 'wipe', 'expand', 'fade', 'swivel', 'zoom', 'basicZoom', 'centerRevolve', 'compress', 'float', 'growTurn', 'rise', 'spinner', 'stretch', 'boomerang', 'bounce', 'credits', 'curveUp', 'drop', 'flip', 'pinwheel', 'spiral', 'swish', 'thread', 'whip', 'anvil', 'blast', 'confetti', 'cube', 'drift', 'fadeScale', 'iris', 'keyboard', 'lineDraw', 'moveIn', 'orbital', 'pivot', 'pop', 'puff', 'push', 'scale', 'shimmer', 'skid', 'sparkle', 'swoosh', 'twirl', 'typewriter']) assert.ok(C.ANIM_EFFECTS.entrance.includes(id), id);
    for (const id of ['brushColor', 'complementaryColor', 'contrastingColor', 'desaturate', 'grow', 'lighten', 'darken', 'objectColor', 'spin', 'transparency', 'underline', 'boldReveal', 'wave', 'blink', 'colorPulse', 'teeter', 'pulse', 'fillColor', 'fontColor', 'lineColor']) assert.ok(C.ANIM_EFFECTS.emphasis.includes(id), id);
    for (const id of [...Object.values(C.ANIM_EFFECTS).flat(), ...C.TRANSITIONS]) assert.ok(STRINGS[`fx.${id}`], `fx.${id}`);
    for (const k of ['entrance', 'exit', 'emphasis']) for (const c of Object.keys(C.effectsByCategory(k))) assert.ok(STRINGS[`cat.${c}`], `cat.${c}`);
  } },
  { name: 'every transition of PowerPoint and Keynote is listed with an engine and its options have names', run: () => {
    for (const id of ['transform', 'fade', 'push', 'wipe', 'split', 'reveal', 'cut', 'randomBars', 'shape', 'uncover', 'cover', 'flash', 'fallOver', 'drape', 'curtains', 'wind', 'prestige', 'fracture', 'crush', 'peelOff', 'pageCurl', 'airplane', 'origami', 'dissolve', 'checker', 'blinds', 'clock', 'ripple', 'honeycomb', 'glitter', 'vortex', 'shred', 'switch', 'flip', 'gallery', 'cube', 'doors', 'box', 'comb', 'zoom', 'random', 'pan', 'ferrisWheel', 'conveyor', 'rotate', 'window', 'orbit', 'flyThrough',
      'clothesline', 'confetti', 'doorway', 'drop', 'fall', 'grid', 'mosaic', 'objectCube', 'objectFlip', 'objectPop', 'objectPush', 'objectRevolve', 'objectZoom', 'pageFlip', 'reflection', 'revolvingDoor', 'scale', 'shimmer', 'sparkle', 'swap', 'swing', 'swoosh', 'twirl', 'twist', 'colorPlanes', 'droplet']) {
      const info = C.transitionInfo(id);
      assert.ok(info, id);
      assert.ok(['css', 'gl', 'dyn', 'obj'].includes(info.engine), id);
    }
    for (const id of ['shred', 'fracture', 'crush', 'origami', 'pageCurl']) assert.equal(C.transitionInfo(id).engine, 'gl', `${id} uses WebGL`);
    for (const v of new Set(Object.values(C.OPTION_SETS).flat())) assert.ok(STRINGS[`opt.${v}`], `opt.${v}`);
    assert.ok(!C.RANDOM_POOL.includes('random') && !C.RANDOM_POOL.includes('none'));
  } },
  { name: 'preset motion paths start at 0,0 and reverse / normalise correctly', run: () => {
    for (const id of Object.keys(C.PATH_PRESETS)) {
      const d = C.presetPath(id === 'custom' ? 'line' : id, 200);
      const s = C.samplePath(d, 20);
      assert.ok(Math.abs(s[0].x) < 0.01 && Math.abs(s[0].y) < 0.01, `${id} starts at 0,0`);
      assert.ok(C.pathLength(d) > 50, `${id} has a length`);
    }
    const d = 'M0 0 L100 0 C150 0 150 50 200 50';
    const r = C.reversePath(d);
    const a = C.samplePath(d, 30), b = C.samplePath(r, 30);
    assert.ok(Math.abs(a[0].x - b.at(-1).x) < 0.5 && Math.abs(a.at(-1).y - b[0].y) < 0.5, 'reverse swaps the ends');
    assert.equal(C.parsePath(C.normalizePathStart('M10 20 L30 40'))[0].p.join(','), '0,0');
    const line = C.presetPath('line', 100, 'right');
    assert.ok(C.samplePath(line).at(-1).x > 100, 'line to the right');
    assert.equal(C.parsePath('m10 10 l5 5 h5 v-5 z').length, 5, 'relative commands');
  } },
  { name: 'build steps: click / with / after, paragraph levels, all-at-once, reverse order and triggers', run: () => {
    const d = newDoc();
    const s = makeSlide(d, 'blank');
    const t = textEl(4, [0, 1, 0, 1]);
    const box = makeElement('shape');
    s.elements.push(t, box);
    s.animations = [
      { id: 'a1', target: t.id, kind: 'entrance', effect: 'fade', start: 'click', textLevel: 1 },
      { id: 'a2', target: box.id, kind: 'emphasis', effect: 'spin', start: 'with' },
      { id: 'a3', target: box.id, kind: 'exit', effect: 'fade', start: 'click', trigger: { kind: 'click', element: t.id } },
    ];
    const steps = C.buildSteps(s);
    // step 0 empty, then 2 paragraph groups (level-1 children stay with their parent), spin goes with the last group
    assert.equal(steps.length, 3);
    assert.equal(steps[1][0].unit, 0);
    assert.equal(steps[2][0].unit, 1);
    assert.equal(steps[2][1].id, 'a2');
    assert.ok(!steps.flat().some((x) => x.id === 'a3'), 'triggered animations are not in the click sequence');
    const trig = C.triggerSequences(s);
    assert.equal(trig.size, 1);
    assert.equal([...trig.values()][0].steps.length, 1);
    s.animations[0].textLevel = 2;
    assert.equal(C.buildSteps(s).length, 5, 'by 2nd level: every paragraph');
    s.animations[0].textLevel = -1;
    const all = C.buildSteps(s);
    assert.equal(all.length, 2, 'all paragraphs at once = one click');
    assert.equal(all[1].filter((x) => x.id === 'a1').length, 4);
    s.animations[0].textLevel = 1; s.animations[0].reverseOrder = true;
    assert.equal(C.buildSteps(s)[1][0].unit, 1, 'reverse order starts with the last group');
    assert.equal(C.buildSteps(s, { noAnimation: true }).length, 1, 'show without animation');
  } },
  { name: 'chart animation units by series / category / element', run: () => {
    const ch = makeElement('chart', { chart: { kind: 'column', categories: ['a', 'b', 'c'], series: [{ name: 's1', values: [1, 2, 3] }, { name: 's2', values: [3, 2, 1] }] } });
    const a = { kind: 'entrance', effect: 'wipe', start: 'click' };
    assert.equal(C.animUnits({ ...a, chartBy: 'one' }, ch), 1);
    assert.equal(C.animUnits({ ...a, chartBy: 'series' }, ch), 3, 'background + 2 series');
    assert.equal(C.animUnits({ ...a, chartBy: 'category', chartBackground: false }, ch), 3);
    assert.equal(C.animUnits({ ...a, chartBy: 'seriesElement' }, ch), 7);
    const svg = renderChart(ch.chart, 600, 400, {});
    assert.ok(/data-s="1" data-c="2"/.test(svg), 'chart marks carry series / category');
  } },
  { name: 'step timeline: with / after previous, delays, repeats and text spread', run: () => {
    const tl = C.stepTimeline([
      { start: 'click', duration: 1, delay: 0 }, { start: 'with', duration: 2, delay: 0.5 }, { start: 'after', duration: 1, delay: 0 }, { start: 'with', duration: 1, delay: 0 },
    ]);
    assert.deepEqual(tl.map((x) => [x.begin, x.end]), [[0, 1], [0.5, 2.5], [2.5, 3.5], [2.5, 3.5]]);
    assert.equal(C.animDuration({ duration: 1, repeat: 3 }), 3);
    assert.ok(Math.abs(C.animDuration({ duration: 1, textDelay: 10 }, 11) - 2) < 1e-9, 'by letter: 10 % delay');
    assert.equal(C.animDuration({ effect: 'appear', duration: 1 }), 0.01);
  } },
  { name: 'custom shows: order, ranges, copies, pruning', run: () => {
    const d = newDoc();
    for (let i = 0; i < 5; i++) d.slides.push(makeSlide(d, 'blank'));
    d.slides[2].hidden = true;
    const cs = makeCustomShow('Short', [d.slides[4].id, d.slides[1].id]);
    d.customShows = [cs];
    assert.deepEqual(showOrder(d, { customShow: cs.id }), [4, 1]);
    assert.deepEqual(showOrder(d, { range: { kind: 'range', from: 2, to: 4 } }), [1, 3], 'hidden slides are skipped');
    assert.equal(showOrder(d, {}), null);
    assert.deepEqual(showOrder(d, { range: { kind: 'custom', show: cs.id } }), [4, 1]);
    const c2 = copyCustomShow(cs, 'Copy of');
    assert.notEqual(c2.id, cs.id); assert.equal(c2.name, 'Copy of Short');
    d.slides.splice(4, 1);
    pruneCustomShows(d);
    assert.equal(cs.slides.length, 1);
  } },
  { name: 'ink strokes become freeform elements (keep ink annotations)', run: () => {
    const f = inkToFreeforms([{ color: '#ff0000', width: 5, kind: 'pen', pts: [{ x: 10, y: 10 }, { x: 110, y: 60 }] }, { color: '#ffeb3b', width: 22, kind: 'highlighter', pts: [{ x: 0, y: 0 }, { x: 50, y: 0 }] }, { pts: [{ x: 1, y: 1 }] }]);
    assert.equal(f.length, 2);
    assert.equal(f[0].type, 'freeform');
    assert.equal(f[0].x, 10); assert.equal(f[0].w, 100);
    assert.ok(f[0].path.startsWith('M0 0'));
    assert.equal(f[1].line.color, '#ffeb3b73', 'highlighter keeps transparency');
  } },
  { name: 'QR codes: versions, sizes and SVG', run: () => {
    const a = encodeQr('HELLO');
    assert.equal(a.version, 1); assert.equal(a.size, 21);
    const b = encodeQr(`http://192.168.0.12:8730/remote?pin=1234&x=${'y'.repeat(150)}`);
    assert.ok(b.version >= 8); assert.equal(b.size, b.version * 4 + 17);
    // finder patterns in three corners
    for (const [x, y] of [[0, 0], [b.size - 7, 0], [0, b.size - 7]]) { assert.ok(b.modules[y][x]); assert.ok(!b.modules[y + 1][x + 1]); assert.ok(b.modules[y + 3][x + 3]); }
    assert.ok(qrSvg('x').startsWith('<svg'));
  } },
  { name: 'model: zoom elements, custom shows, Set Up Show defaults, triggers survive slide duplication', run: () => {
    const z = makeElement('zoom', { target: { kind: 'section', id: 'sec1' } });
    assert.equal(z.type, 'zoom'); assert.equal(z.returnToZoom, true); assert.equal(z.zoomTransition, true); assert.equal(z.target.kind, 'section');
    const d = normalizeDoc(JSON.parse(JSON.stringify({ ...newDoc(), customShows: undefined, settings: { kiosk: true } })));
    assert.deepEqual(d.customShows, []);
    assert.equal(d.settings.showType, 'kiosk');
    assert.equal(d.settings.useTimings, true);
    assert.equal(d.settings.range.kind, 'all');
    const s = makeSlide(d, 'blank');
    const a = makeElement('shape'), b = makeElement('shape');
    s.elements.push(a, b);
    s.animations = [{ id: 'x', target: a.id, kind: 'entrance', effect: 'fade', start: 'click', trigger: { kind: 'click', element: b.id } }, { id: 'y', target: a.id, kind: 'entrance', effect: 'fade', byParagraph: true }];
    const c = cloneSlide(s);
    assert.equal(c.animations[0].trigger.element, c.elements[1].id);
    normalizeDoc({ ...d, slides: [s] });
    assert.equal(s.animations[1].textLevel, 1, 'byParagraph → textLevel 1');
  } },
  { name: 'action buttons and dynamic backgrounds render (geometry, still frame)', run: () => {
    assert.equal(ACTION_BUTTONS.length, 12);
    for (const b of ACTION_BUTTONS) {
      const g = shapeGeometry(b.id, 120, 80);
      assert.ok(g.d && g.extra.length >= 2, b.id);
      assert.deepEqual(actionButtonGeometry(b.id, 120, 80).text.w > 0, true);
    }
    assert.ok(DYNAMIC_BACKGROUNDS.length >= 12);
    const f = defaultDynamicFill('aurora');
    assert.equal(f.type, 'dynamic'); assert.equal(f.colors.length, 3);
    assert.ok(/gradient/.test(dynamicCss(f, newDoc().theme)), 'Node: gradient stand-in');
    assert.ok(/gradient/.test(fillCss(f, newDoc().theme)));
    void textFromPlain; void sampleChart;
  } },
  { name: 'chisel highlighter: a flat nib swept along the stroke (wide across, thin along the nib)', run: () => {
    const d = chiselPath([[0, 0], [100, 0]], 20);
    assert.ok(/^M/.test(d) && (d.match(/Z/g) || []).length === 4, 'nib + two swept parallelograms + nib');
    const ys = d.match(/-?\d+(\.\d+)?/g).map(Number).filter((_, i) => i % 2 === 1);
    assert.ok(Math.max(...ys) - Math.min(...ys) > 12, 'wide across a horizontal stroke');
    assert.equal(chiselPath([], 10), '');
    assert.ok(chiselPath([{ x: 5, y: 5 }], 10).endsWith('Z'), 'a dot is the nib');
  } },
  { name: 'pointer & ink preferences: defaults, older keys, colour choices shared with the Draw tab, cursors', run: () => {
    const fake = (v) => ({ get: (k) => v[k] });
    assert.deepEqual(inkPrefs(fake({})), { ...INK_DEFAULTS, penColor: INK_DEFAULTS.penColor, laserColor: INK_DEFAULTS.laserColor });
    assert.equal(inkPrefs(fake({ penColor: '#123456', showInk: { hlWidth: 36 } })).penColor, '#123456');
    assert.equal(inkPrefs(fake({ showInk: { hlWidth: 36 } })).hlWidth, 36);
    assert.deepEqual(HL_SWATCHES, HIGHLIGHT_COLORS, 'the same highlighter colours in the show and the Draw tab');
    for (const c of ['#ffff00', '#00ff00', '#ff66cc', '#0066ff', '#ff6600']) assert.ok(HL_SWATCHES.includes(c), c);
    assert.ok(PEN_SWATCHES.length >= 12);
    assert.equal(pointerCursor('hand'), 'pointer'); assert.equal(pointerCursor('crosshair'), 'crosshair'); assert.ok(pointerCursor('dot').startsWith('url('));
  } },
  { name: 'delete all ink: this slide or all slides, also inside groups, with the ink animations', run: () => {
    const d = newDoc(); d.slides.push(makeSlide(d, 'blank'));
    const ink = (id) => ({ id, type: 'ink', x: 0, y: 0, w: 10, h: 10, strokes: [] });
    d.slides[0].elements.push(ink('i1'), { id: 'g', type: 'group', x: 0, y: 0, w: 1, h: 1, children: [ink('i2'), makeElement('shape', { id: 's1' })] });
    d.slides[0].animations = [{ id: 'a', target: 'i1', kind: 'entrance', effect: 'replay' }, { id: 'b', target: 's1', kind: 'entrance', effect: 'fade' }];
    d.slides[1].elements.push(ink('i3'));
    assert.equal(removeInk(d, [d.slides[1].id]), 1);
    assert.equal(removeInk(d), 2);
    assert.deepEqual(d.slides[0].animations.map((x) => x.id), ['b']);
    assert.equal(d.slides[0].elements.find((e) => e.id === 'g').children.length, 1);
  } },
];
