// The Movie Clip Editor without its window: its keys and menus name operators there are, and its tools move markers and take it back.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { getOp, register } = await import('../../src/core/ops.js');
const { createDefaultScene } = await import('../../src/core/doc.js');
const { holdMarkers, transformMarkers } = await import('../../src/core/trackops.js');
const { createMarkerTrack, patternAt } = await import('../../src/core/tracktools.js');
const { iconNames } = await import('../../src/ui/icons.js');
const { CLIP_KEYS, clipMenus, keyCombo } = await import('../../src/ui/editors/cliptools.js');
const { registerClipUiOps } = await import('../../src/ui/editors/cliptrack.js');
const { clipTools } = await import('../../src/ui/editors/cliptransform.js');
// After the modules: those that see a page open a channel to the graphics card, which would keep the test from ending.
globalThis.document ??= { createElementNS: () => ({ setAttribute() {}, append() {} }), createElement: () => ({ style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} }, append() {}, addEventListener() {}, setAttribute() {} }), addEventListener() {} };

const clipOf = (more = {}) => ({ id: 'c1', name: 'Shot', kind: 'VIDEO', length: 10, width: 200, height: 100, fps: 24, start: 1, tracks: [], ...more });
const appOf = (clip) => {
  const doc = createDefaultScene();
  doc.clips = [clip];
  doc.activeClip = clip.id;
  doc.frame = 1;
  const log = [];
  return { doc, log, ctx: { doc }, settings: {}, editorsOf: () => [], invalidate() {}, status() {}, canRun: () => true, op: (id, p) => { log.push([id, p]); return true; }, changed: (label, final) => log.push([final ? 'commit' : 'change', label]), commit: (label) => log.push(['commit', label]), commitSelection: () => log.push(['amend']) };
};
const app = appOf(clipOf());
if (!getOp('clip.prefetch')) registerClipUiOps(app, register);
const OPENED_ELSEWHERE = new Set(['clip.open']); // Registered with the window.

describe('keys and menus of the Movie Clip Editor', () => {
  it('every key runs an operator there is, or a tool', () => {
    for (const [mode, keys] of Object.entries(CLIP_KEYS)) {
      for (const [combo, what] of Object.entries(keys)) assert.ok(typeof what === 'string' ? ['MOVE', 'SCALE', 'ROTATE', 'FEATHER'].includes(what) : getOp(what[0]) || OPENED_ELSEWHERE.has(what[0]), `${mode} ${combo}: ${what}`);
    }
  });
  it('every menu row has a name, an icon there is, and something to do', () => {
    if (!getOp('clip.open')) register({ id: 'clip.open', en: 'Open Clip', ko: '클립 열기', icon: 'open', undo: false, exec() {} });
    const icons = new Set(iconNames());
    let rows = 0;
    const walk = (items, path) => {
      for (const x of (typeof items === 'function' ? items() : items).filter(Boolean)) {
        rows++;
        assert.ok(x.label && icons.has(x.icon), `${path} ${x.label}: ${x.icon}`);
        if (x.items) walk(x.items, `${path} ${x.label}`); else assert.equal(typeof x.onClick, 'function', x.label);
      }
    };
    for (const state of [{ mode: 'TRACK', view: 'CLIP' }, { mode: 'TRACK', view: 'GRAPH' }, { mode: 'TRACK', view: 'DOPESHEET' }, { mode: 'MASK', view: 'CLIP' }]) {
      const menus = clipMenus(app, { state, middle: () => ({ x: 0.5, y: 0.5 }), solve() {} });
      walk(menus.main(), state.view);
      for (const hit of [null, { kind: 'marker', track: {} }, { kind: 'plane' }, { kind: 'point' }, { kind: 'curve' }]) walk(menus.context(hit), hit?.kind);
    }
    assert.ok(rows > 300);
  });
  it('a context menu leaves out what cannot be done, and separators with nothing between them', () => {
    const some = { ...app, canRun: (id) => id === 'clip.delete_track' };
    const menus = clipMenus(some, { state: { mode: 'TRACK', view: 'CLIP' }, middle: () => ({ x: 0, y: 0 }), solve() {} });
    assert.deepEqual(menus.context({ kind: 'marker', track: {} }).map((x) => x?.op ?? null), ['clip.delete_track']);
  });
  it('keys are named by where they are, whatever the language typed', () => {
    const key = (more) => keyCombo({ ctrlKey: false, altKey: false, shiftKey: false, ...more });
    assert.equal(key({ key: 'ㅁ', code: 'KeyA' }), 'a');
    assert.equal(key({ key: 'T', code: 'KeyT', altKey: true, shiftKey: true }), 'alt+shift+t');
    assert.equal(key({ key: '+', code: 'NumpadAdd', ctrlKey: true }), 'ctrl+num+');
    assert.equal(key({ key: 'ArrowLeft', code: 'ArrowLeft', shiftKey: true }), 'shift+ArrowLeft');
  });
});

describe('tools that follow the pointer', () => {
  const pair = () => { const clip = clipOf(); const tracks = [[50, 50], [90, 50]].map((p) => { const t = createMarkerTrack(clip, 0, p); t.sel = true; return t; }); return { clip, tracks }; };
  const near = (a, b) => assert.ok(a.every((x, i) => Math.abs(x - b[i]) < 1e-6), `${a} is not ${b}`);
  it('markers grow and turn about a place, their patterns with them, and go back exactly', () => {
    const { tracks } = pair();
    const before = structuredClone(tracks);
    const restore = holdMarkers(tracks, 0);
    transformMarkers(tracks, 0, { scale: 2, about: [70, 50] });
    near(tracks[0].points[0], [30, 50]);
    near(tracks[1].points[0], [110, 50]);
    assert.equal(Math.max(...patternAt(tracks[0], 0).map((q) => q[0])), 16);
    restore();
    assert.deepEqual(structuredClone(tracks), before);
    transformMarkers(tracks, 0, { angle: Math.PI / 2, about: [70, 50] });
    near(tracks[0].points[0], [70, 30]);
    restore();
    assert.deepEqual(structuredClone(tracks), before);
  });
  const editor = (clip) => {
    const own = appOf(clip);
    const state = { pivot: 'MEDIAN', radius: 25, pan: [0, 0], zoom: 1 };
    // The picture is shown at twice its size.
    const tools = clipTools(own, { state, region: { size: [400, 200], cursor: () => [0, 0] }, toScreen: (p) => p.map((x) => x * 2), fromScreen: (p) => p.map((x) => x / 2), clip: () => clip, frameOf: () => 0, chart: () => null, frameAtX: (x) => x });
    return { own, state, tools };
  };
  it('a move follows the pointer, Shift slows it, X keeps it level, and letting go makes one step to undo', () => {
    const { clip, tracks } = pair();
    const { own, tools } = editor(clip);
    const tool = tools.transform('MOVE', [100, 100]);
    tool.move([120, 110], {});
    near(tracks[0].points[0], [60, 55]);
    tool.move([140, 110], { shiftKey: true });
    near(tracks[0].points[0], [61, 55]);
    tool.key('x', [140, 110], {});
    near(tracks[0].points[0], [61, 50]);
    tool.end();
    assert.equal(own.log.filter(([what]) => what === 'commit').length, 1);
  });
  it('a cancelled tool leaves the markers as they were; one that goes on from an added marker joins its step', () => {
    const { clip, tracks } = pair();
    const before = structuredClone(tracks);
    const { own, tools } = editor(clip);
    const tool = tools.transform('SCALE', [160, 100]);
    tool.move([180, 100], {});
    tool.cancel();
    assert.deepEqual(structuredClone(tracks), before);
    const fresh = tools.transform('MOVE', [0, 0], { fresh: true });
    fresh.move([10, 0], {});
    fresh.end();
    assert.deepEqual(own.log.at(-1), ['amend']);
  });
  it('sizes about the 2D cursor, or each marker about itself', () => {
    const { clip, tracks } = pair();
    const { state, tools } = editor(clip);
    state.pivot = 'CURSOR';
    const tool = tools.transform('SCALE', [20, 0]);
    tool.move([40, 0], {});
    near(tracks[0].points[0], [100, 100]);
    tool.cancel();
    state.pivot = 'INDIVIDUAL';
    const own = tools.transform('SCALE', [240, 100]);
    own.move([340, 100], {});
    near(tracks[0].points[0], [50, 50]);
    assert.ok(Math.max(...patternAt(tracks[0], 0).map((q) => q[0])) > 15);
  });
  it('a box counts up from the lower left corner, and a circle adds after its first dab', () => {
    const { clip } = pair();
    const { own, tools } = editor(clip);
    const box = tools.select.BOX({ mode: 'SET', id: 'clip.select_box' });
    box.down([10, 20]);
    box.move([110, 80]);
    box.up();
    assert.deepEqual(own.log.at(-1), ['clip.select_box', { xmin: 10, xmax: 110, ymin: 120, ymax: 180, wait_for_input: false, mode: 'SET' }]);
    const loop = tools.select.LASSO({ id: 'clip.select_lasso', steady: { factor: 0.75, radius: 10 } });
    loop.down([0, 0]);
    for (const x of [5, 20, 40, 100]) loop.move([x, 0]);
    loop.up();
    assert.deepEqual(own.log.at(-1)[1].path, [[0, 200], [5, 200], [13.75, 200], [35.3125, 200]], 'a steadied loop lags behind');
    const circle = tools.select.CIRCLE({ mode: 'SET', id: 'clip.select_circle' });
    circle.down([50, 50], {});
    circle.move([80, 50], {});
    circle.move([120, 50], { shiftKey: true });
    assert.deepEqual(own.log.slice(-3).map(([, p]) => p.mode), ['SET', 'ADD', 'SUB']);
  });
});
