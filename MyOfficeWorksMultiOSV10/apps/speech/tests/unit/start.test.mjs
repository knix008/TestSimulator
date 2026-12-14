// Unit tests for the 'start' package: start screen options, the card board's layout
// functions, the 30 background scenes (drawn into a recording fake canvas), the strings and
// icons they need, and equal template / sample counts per category.
import {
  START_BG_KINDS, PRESENTATION_SCENES, GENERAL_SCENE_IDS, START_DEFAULTS, SCENE_ICONS, MOTION_ICONS,
  START_BG_SPEED, START_BG_SHUFFLE, startOptions, otherScene,
} from '../../src/js/core/startSettings.js';
import { DEFAULTS } from '../../src/js/core/settings.js';
import {
  SNAP, GAP, MIN_W, MIN_H, LAYOUT_VERSION, FIXED, clampCard, overlaps, resolve, defaultLayout, validLayout, withMissing, boardSize, layoutValue,
} from '../../src/js/editor/startBoard.js';
import { GENERAL_SCENES, drawGeneralScene, sceneItems } from '../../src/js/editor/startScenes.js';
import { StartBackground } from '../../src/js/editor/startBg.js';
import { ICONS } from '../../src/js/editor/uiIcons.js';
import { STRINGS } from '../../src/js/core/strings.js';
import { TEMPLATES, TEMPLATE_CATS } from '../../src/js/content/templates.js';
import { SAMPLES } from '../../src/js/content/samples.js';

const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const IDS = ['hero', 'start', 'recent', 'templates', 'features', 'samples', 'background'];
const noOverlap = (cards) => {
  const l = Object.entries(cards);
  for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) assert(!overlaps(l[i][1], l[j][1], GAP - 1), `${l[i][0]} overlaps ${l[j][0]}: ${JSON.stringify(l[i][1])} ${JSON.stringify(l[j][1])}`);
};

/** A 2D context that records calls and checks the numbers it gets. */
function fakeContext() {
  const calls = { n: 0, bad: [] };
  const grad = { addColorStop: (o, c) => { if (!(o >= 0 && o <= 1)) calls.bad.push(`stop ${o}`); void c; } };
  const ctx = new Proxy({}, {
    get(target, k) {
      if (k === 'calls') return calls;
      if (k in target) return target[k];
      if (k === 'measureText') return (s) => ({ width: String(s).length * 7 });
      if (k === 'createLinearGradient' || k === 'createRadialGradient') return (...a) => { if (a.some((v) => !Number.isFinite(v))) calls.bad.push(`${k} ${a}`); return grad; };
      return (...a) => { calls.n++; if (a.some((v) => typeof v === 'number' && !Number.isFinite(v))) calls.bad.push(`${String(k)} ${a}`); };
    },
    set(target, k, v) { target[k] = v; return true; },
  });
  return ctx;
}
const COLORS = { bg: [30, 30, 30], accent: [0, 120, 212], text: [230, 230, 230], rec: [236, 72, 153], dark: true };

export const tests = [
  { name: 'start board: the program card is fixed — a card dropped on it goes below it and it never moves', run() {
    assert(FIXED.includes('hero'), 'hero fixed');
    const L = defaultLayout(IDS, 1400, () => 200);
    const out = resolve({ ...L, start: clampCard({ ...L.start, x: 0, y: 0 }) }, 'start');
    assert(out.hero.x === 0 && out.hero.y === 0 && out.hero.w === L.hero.w && out.hero.h === L.hero.h, `hero moved ${JSON.stringify(out.hero)}`);
    assert(out.start.y >= out.hero.y + out.hero.h + GAP, `start below hero ${JSON.stringify(out.start)}`);
    noOverlap(out);
  } },
  { name: 'start: 30 background scenes — 4 about presentations + 26 general, unique, all with names, details and colour icons', run() {
    assert(START_BG_KINDS.length === 30, `kinds ${START_BG_KINDS.length}`);
    assert(new Set(START_BG_KINDS).size === START_BG_KINDS.length, 'unique');
    assert(PRESENTATION_SCENES.length === 4 && GENERAL_SCENE_IDS.length === 26, 'split');
    assert(JSON.stringify(GENERAL_SCENE_IDS) === JSON.stringify(GENERAL_SCENES), 'general list = startScenes.js');
    for (const k of START_BG_KINDS) {
      assert(STRINGS[`bg.kind.${k}`]?.[0] && STRINGS[`bg.kind.${k}`]?.[1], `name ${k}`);
      assert(ICONS[SCENE_ICONS[k]]?.includes('<svg'), `icon ${k}`);
    }
    for (const k of PRESENTATION_SCENES) assert(STRINGS[`bg.detail.${k}`], `detail ${k}`);
    for (const ic of Object.values(MOTION_ICONS)) assert(ICONS[ic], ic);
  } },
  { name: 'start: options have safe defaults, clamp values and honour the old "startAnim: false"', run() {
    for (const [k, v] of Object.entries(START_DEFAULTS)) assert(DEFAULTS[k] === v, `settings default ${k}`);
    const d = startOptions({});
    assert(d.kind === 'stage' && d.motion === 'animated' && d.speed === 100 && d.transparency === 0 && d.cardTransparency === 15 && d.shuffle === 0, JSON.stringify(d));
    const o = startOptions({ startBgKind: 'nope', startBgMotion: 'x', startBgSpeed: 9999, startBgTransparency: -5, startCardTransparency: 33, startBgShuffle: 7 });
    assert(o.kind === 'stage' && o.motion === 'animated' && o.speed === START_BG_SPEED.max && o.transparency === 0 && o.cardTransparency === 35 && o.shuffle === 0, JSON.stringify(o));
    assert(startOptions({ startAnim: false }).motion === 'still', 'startAnim false = still');
    assert(startOptions({ startAnim: false, startBgMotion: 'off' }).motion === 'off', 'off stays off');
    assert(START_BG_SHUFFLE.includes(0) && START_BG_SHUFFLE.length === 4, 'shuffle choices');
    for (let i = 0; i < 50; i++) { const k = otherScene('aurora', i / 50); assert(k !== 'aurora' && START_BG_KINDS.includes(k), k); }
  } },
  { name: 'start board: default layout — program card full width, Get started 2/3 + Recent 1/3 on one row, nothing overlaps', run() {
    const L = defaultLayout(IDS, 1400, (id) => ({ hero: 110, start: 210, recent: 150, templates: 900, samples: 900, features: 160, background: 230 })[id]);
    assert(L.hero.x === 0 && L.hero.y === 0 && L.hero.w === 1400, JSON.stringify(L.hero));
    assert(L.start.y === L.recent.y && L.start.x === 0 && L.recent.x === L.start.w + GAP, 'one row');
    assert(L.recent.x + L.recent.w === 1400, 'row filled');
    assert(Math.abs(L.start.w / 1400 - 2 / 3) < 0.03, `2/3: ${L.start.w}`);
    assert(L.start.h === L.recent.h, 'row shares its height');
    assert(L.templates.h >= 900 && L.samples.h >= 900, 'galleries are as tall as their content (no scroll bar)');
    for (const c of Object.values(L)) assert(c.x % SNAP === 0 && c.y % SNAP === 0 && c.w % SNAP === 0 && c.h % SNAP === 0, `snapped ${JSON.stringify(c)}`);
    noOverlap(L);
    const order = IDS.slice(2).map((id) => L[id].y);
    assert(order.every((y, i) => i === 0 || y > order[i - 1]), 'top to bottom');
  } },
  { name: 'start board: a moved or resized card pushes the others down; nothing ever overlaps', run() {
    const L = defaultLayout(IDS, 1200, () => 200);
    const moved = resolve({ ...L, features: clampCard({ ...L.features, x: 30, y: L.start.y + 20 }) }, 'features');
    assert(moved.features.x === 32 && moved.features.y === L.start.y + 24, `pinned stays (snapped) ${JSON.stringify(moved.features)}`);
    assert(moved.start.y > L.start.y && moved.recent.y > L.recent.y, 'pushed down');
    noOverlap(moved);
    const grown = resolve({ ...L, start: clampCard({ ...L.start, h: L.start.h + 400 }) }, 'start');
    assert(grown.templates.y >= grown.start.y + grown.start.h + GAP, 'below the grown card');
    noOverlap(grown);
    const c = clampCard({ x: -40, y: 3, w: 10, h: 10 });
    assert(c.x === 0 && c.y === 0 && c.w === MIN_W && c.h === MIN_H, JSON.stringify(c));
  } },
  { name: 'start board: saved layouts — absolute px, version checked, missing cards added, values round-trip', run() {
    const L = defaultLayout(IDS, 1300, () => 180);
    const v = layoutValue(L);
    assert(v.version === LAYOUT_VERSION && JSON.stringify(validLayout(v, IDS)) === JSON.stringify(L), 'round trip');
    assert(validLayout(['start', 'recent'], IDS) === null, 'the old order-array format is replaced');
    assert(validLayout({ version: 1, cards: v.cards }, IDS) === null, 'old version');
    const partial = validLayout({ version: LAYOUT_VERSION, cards: { hero: v.cards.hero, start: v.cards.start } }, IDS);
    const full = resolve(withMissing(partial, IDS, () => 150));
    assert(IDS.every((id) => full[id]), 'all cards');
    noOverlap(full);
    const size = boardSize(L);
    assert(size.w === L.hero.w && size.h === Math.max(...Object.values(L).map((x) => x.y + x.h)), JSON.stringify(size));
    // the layout never depends on the window: the same saved cards give the same cells
    assert(JSON.stringify(validLayout(v, IDS)) === JSON.stringify(validLayout(JSON.parse(JSON.stringify(v)), IDS)), 'stable');
  } },
  { name: 'start background: all 30 scenes draw (finite numbers) at several times and sizes', run() {
    for (const kind of START_BG_KINDS) {
      for (const [w, h, time] of [[1600, 900, 0], [800, 1000, 12.3], [300, 200, 777.7]]) {
        const ctx = fakeContext();
        if (GENERAL_SCENES.includes(kind)) drawGeneralScene(kind, ctx, w, h, time, COLORS, sceneItems(kind), { boost: 1.6, size: 1.4 });
        else {
          const bg = Object.create(StartBackground.prototype);
          Object.assign(bg, { canvas: { width: w, height: h, style: {} }, context: ctx, ratio: 1, time, colors: COLORS, get: (k) => ({ startBgKind: kind })[k] });
          bg.cards = Array.from({ length: 16 }, (_, i) => ({ x: (i * 0.37) % 1, y: (i * 0.53) % 1, z: (i * 0.71) % 1, v: 0.5, rot: 0.1, variant: i, hue: i % 3 }));
          bg.draw();
        }
        const { n, bad } = ctx.calls;
        assert(n >= 4, `${kind} drew ${n} calls`);
        assert(!bad.length, `${kind}: ${bad.slice(0, 3).join('; ')}`);
      }
    }
  } },
  { name: 'start: every template and sample category holds the same number (≥ 5), 40 or more in all', run() {
    for (const [what, list] of [['templates', TEMPLATES], ['samples', SAMPLES]]) {
      const n = TEMPLATE_CATS.map((c) => list.filter((x) => x.cat === c.id).length);
      assert(new Set(n).size === 1 && n[0] >= 5, `${what} per category ${n}`);
      assert(list.length >= 40, `${what} ${list.length}`);
      assert(list.every((x) => TEMPLATE_CATS.some((c) => c.id === x.cat)), `${what}: every item is in a shown category`);
    }
  } },
  { name: 'start: panel titles name what the panels hold (Navigator / Task Pane) in both languages', run() {
    assert(STRINGS['panel.navigator'][1] === 'Navigator' && STRINGS['panel.taskPane'][1] === 'Task Pane', 'titles');
    assert(/Navigator/.test(STRINGS['cmd.panelLeft'][1]) && /Task Pane/.test(STRINGS['cmd.panelRight'][1]), 'toggles');
    assert(ICONS.compass && ICONS.sliders, 'icons');
  } },
];
