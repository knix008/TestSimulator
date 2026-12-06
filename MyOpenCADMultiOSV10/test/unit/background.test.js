// The moving backgrounds: every kind draws on a recording 2D context (no browser needed) at any
// size, in light and dark themes, with finite coordinates, and moves as time goes on.
import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.document ??= { hidden: false, addEventListener() {}, removeEventListener() {} };
globalThis.ResizeObserver ??= class { observe() {} disconnect() {} };
globalThis.requestAnimationFrame ??= () => 0;

const { AnimatedBackground, ANIMATION_KINDS } = await import('../../src/ui/background.js');
const { ANIMATIONS } = await import('../../src/domain/settings.js');

const DRAWING = new Set(['fill', 'stroke', 'fillRect', 'fillText', 'strokeRect']);

/** A canvas whose context records each call (name and arguments) and rejects non-finite numbers. */
function recordingCanvas(width, height) {
  const calls = [];
  const gradient = { addColorStop(offset, color) { assert.ok(Number.isFinite(offset) && typeof color === 'string', 'a gradient stop'); } };
  const context = new Proxy({}, {
    get(target, name) {
      if (name in target) return target[name];
      if (name === 'createRadialGradient' || name === 'createLinearGradient') return (...args) => { check(name, args); return gradient; };
      if (name === 'measureText') return (text) => ({ width: String(text).length * 6 });
      return (...args) => { check(name, args); calls.push(name); };
    },
    set(target, name, value) { target[name] = value; return true; },
  });
  function check(name, args) {
    for (const a of args) if (typeof a === 'number') assert.ok(Number.isFinite(a), `${name}(${args.join(', ')})`);
  }
  return { calls, canvas: { width, height, clientWidth: width, clientHeight: height, getContext: () => context } };
}

const THEMES = {
  dark: { bg: '#101820', accent: '#3fd6b0', text: '#ffffff', dark: true, danger: '#e5484d' },
  light: { bg: '#f4f6fa', accent: '#2563eb', text: '#1b2330', dark: false, danger: '#e5484d' },
};

test('24 kinds, the same list as the settings', () => {
  assert.equal(ANIMATION_KINDS.length, 24);
  assert.deepEqual(ANIMATION_KINDS, ANIMATIONS);
  assert.equal(new Set(ANIMATION_KINDS).size, 24);
  for (const kind of ['wireframe', 'blueprint', 'toolpath', 'meshwave']) assert.ok(ANIMATION_KINDS.includes(kind), kind);
  // Equal tiles in full rows: 24 fills 2, 3, 4, 6, 8 or 12 columns.
  for (const columns of [2, 3, 4, 6, 8, 12]) assert.equal(ANIMATION_KINDS.length % columns, 0);
});

for (const kind of ANIMATION_KINDS) {
  test(`${kind}: draws at any size, in light and dark themes, and moves`, () => {
    for (const [width, height] of [[1600, 900], [180, 120], [700, 1400], [3000, 500]]) {
      for (const [mode, colors] of Object.entries(THEMES)) {
        for (const vivid of [false, true]) {
          const { calls, canvas } = recordingCanvas(width, height);
          const bg = new AnimatedBackground(canvas, { kind, colors: () => colors, vivid });
          assert.equal(bg.kind, kind);
          const signatures = [];
          for (const time of [0, 2.5, 7.3, 19.1, 61.7]) {
            calls.length = 0;
            bg.time = time;
            bg.draw();
            // More than the background fill: the animation itself drew something.
            const drawn = calls.filter((name) => DRAWING.has(name)).length;
            assert.ok(drawn > 1, `${kind} ${width}×${height} ${mode} t=${time}: ${drawn} draw calls`);
            signatures.push(calls.join());
          }
          assert.equal(bg.frames, 5);
          bg.destroy();
          // Something changes over a minute (the call list, or else the kind is moving only coordinates — checked below).
          if (new Set(signatures).size === 1) assert.ok(movesCoordinates(kind, width, height, colors), `${kind}: still`);
        }
      }
    }
  });
}

/** True when two frames at different times draw at different places. */
function movesCoordinates(kind, width, height, colors) {
  const frame = (time) => {
    const points = [];
    const context = new Proxy({}, {
      get(target, name) {
        if (name in target) return target[name];
        if (name === 'createRadialGradient' || name === 'createLinearGradient') return (...args) => { points.push(...args); return { addColorStop() {} }; };
        return (...args) => { points.push(...args.filter((a) => typeof a === 'number')); };
      },
      set(target, name, value) { target[name] = value; return true; },
    });
    const bg = new AnimatedBackground({ width, height, clientWidth: width, clientHeight: height, getContext: () => context }, { kind, colors: () => colors });
    bg.time = time;
    bg.draw();
    bg.destroy();
    return points.join();
  };
  return frame(1) !== frame(4);
}

test('the CAD kinds keep their buffers between frames and between kinds', () => {
  const { canvas } = recordingCanvas(800, 500);
  const bg = new AnimatedBackground(canvas, { kind: 'wireframe', colors: () => THEMES.dark });
  const wire = bg.wireBuffer;
  bg.time = 3; bg.draw();
  bg.time = 4; bg.draw();
  assert.equal(bg.wireBuffer, wire, 'the same screen-point buffer every frame');
  bg.setKind('meshwave');
  const mesh = bg.meshBuffer;
  bg.draw(); bg.time = 9; bg.draw();
  assert.equal(bg.meshBuffer, mesh);
  bg.setKind('wireframe');
  assert.equal(bg.wireBuffer, wire, 'kept when coming back');
  bg.destroy();
});

test('the drawing and machining kinds start part-way, so a still frame is not empty', () => {
  for (const kind of ['blueprint', 'toolpath']) {
    const { calls, canvas } = recordingCanvas(1200, 700);
    const bg = new AnimatedBackground(canvas, { kind, colors: () => THEMES.light });
    bg.draw();
    assert.ok(calls.filter((name) => name === 'stroke').length >= 4, `${kind}: strokes at time 0`);
    bg.destroy();
  }
});
