// Unit tests for src/js/render/shapes.js (no framework: throw on failure).
import { SHAPES, SHAPE_CATS, shapeGeometry, adjHandles, shapeIconSvg } from '../../src/js/render/shapes.js';

const assert = (cond, msg) => { if (!cond) throw new Error(msg); };
const SIZES = [[120, 80], [60, 120], [200, 10], [10, 200], [1, 1], [0, 0], [1280, 720]];
const NUM = /-?\d+(?:\.\d+)?(?:e[-+]?\d+)?|NaN|Infinity/gi;

function adjVariants(def) {
  const n = (def.adj || []).length || 1;
  const out = [undefined, [], def.adj || []];
  for (const v of [0, 1, 0.5, -5, 7, NaN]) out.push(new Array(n).fill(v));
  return out;
}

function checkPath(d, where) {
  assert(typeof d === 'string' && d.trim().length > 0, `${where}: empty path`);
  assert(/^M/.test(d.trim()), `${where}: path must start with M: ${d.slice(0, 40)}`);
  assert(!/NaN|Infinity|undefined|null/.test(d), `${where}: non-finite value in ${d.slice(0, 120)}`);
  assert(/^[MLCQAZ0-9.\s-]+$/.test(d), `${where}: unexpected characters in ${d.slice(0, 120)}`);
  for (const m of d.match(NUM) || []) assert(Number.isFinite(+m), `${where}: bad number ${m}`);
}

export const tests = [
  {
    name: 'shape catalogue: unique ids, categories, names and default adjustments',
    run: async () => {
      const ids = new Set();
      const cats = new Set(SHAPE_CATS.map((c) => c.id));
      for (const s of SHAPES) {
        assert(!ids.has(s.id), `duplicate ${s.id}`);
        ids.add(s.id);
        assert(cats.has(s.cat), `${s.id}: unknown category ${s.cat}`);
        assert(s.ko && s.en, `${s.id}: missing names`);
        for (const v of s.adj || []) assert(v >= 0 && v <= 1, `${s.id}: default adj out of 0..1`);
      }
      assert(SHAPES.length >= 80, `only ${SHAPES.length} shapes`);
      for (const req of ['rect', 'roundRect', 'ellipse', 'rightArrow', 'star5', 'flowChartDecision', 'wedgeRectCallout', 'mathPlus', 'cloud', 'heart'])
        assert(ids.has(req), `missing ${req}`);
    },
  },
  {
    name: 'every shape gives a finite non-empty path for all sizes and adjustment extremes',
    run: async () => {
      for (const s of SHAPES) {
        for (const [w, h] of SIZES) {
          for (const adj of adjVariants(s)) {
            const where = `${s.id} ${w}x${h} adj=${JSON.stringify(adj)}`;
            const g = shapeGeometry(s.id, w, h, adj);
            checkPath(g.d, where);
            for (const x of g.extra || []) {
              checkPath(x.d, `${where} extra`);
              assert(['darken', 'lighten', 'none'].includes(x.fill), `${where}: bad extra fill ${x.fill}`);
            }
          }
        }
      }
    },
  },
  {
    name: 'text rectangle stays within the shape box',
    run: async () => {
      for (const s of SHAPES) {
        for (const [w, h] of SIZES) {
          for (const adj of adjVariants(s)) {
            const t = shapeGeometry(s.id, w, h, adj).text;
            const where = `${s.id} ${w}x${h}`;
            for (const k of ['x', 'y', 'w', 'h']) assert(Number.isFinite(t[k]) && t[k] >= 0, `${where}: text.${k}=${t[k]}`);
            assert(t.x + t.w <= w + 1e-6 && t.y + t.h <= h + 1e-6, `${where}: text rect ${JSON.stringify(t)} outside`);
          }
        }
      }
    },
  },
  {
    name: 'path coordinates stay near the box (callout tips excepted)',
    run: async () => {
      for (const s of SHAPES) {
        if (s.cat === 'callouts') continue;
        const w = 120, h = 80;
        const g = shapeGeometry(s.id, w, h, s.adj);
        // only check endpoint coordinates of M/L commands (control points and arc radii can lie outside)
        for (const m of g.d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)) {
          const x = +m[1], y = +m[2];
          assert(x >= -0.5 && x <= w + 0.5 && y >= -0.5 && y <= h + 0.5, `${s.id}: point ${x},${y} outside 0..${w}x0..${h}`);
        }
      }
    },
  },
  {
    name: 'unknown id falls back to a rectangle',
    run: async () => {
      const a = shapeGeometry('noSuchShape', 100, 50);
      const b = shapeGeometry('rect', 100, 50);
      assert(a.d === b.d, 'fallback differs from rect');
      assert(a.d === 'M0 0 L100 0 L100 50 L0 50 Z', `rect path: ${a.d}`);
    },
  },
  {
    name: 'adjust handles: required shapes have handles and toAdj returns 0..1 and round-trips',
    run: async () => {
      const need = ['roundRect', 'snip1Rect', 'snip2SameRect', 'triangle', 'parallelogram', 'trapezoid', 'rightArrow', 'leftArrow', 'upArrow',
        'downArrow', 'leftRightArrow', 'star5', 'star8', 'donut', 'pie', 'chevron', 'homePlate', 'wedgeRectCallout', 'wedgeEllipseCallout',
        'can', 'cube', 'foldedCorner', 'plaque', 'frame'];
      for (const id of need) assert(adjHandles(id, 120, 80).length > 0, `${id}: no handles`);
      const ids = new Set(SHAPES.map((s) => s.id));
      for (const s of SHAPES) {
        for (const [w, h] of [[120, 80], [60, 120], [200, 10], [10, 200]]) {
          const hs = adjHandles(s.id, w, h, s.adj);
          for (const hd of hs) {
            const where = `${s.id} ${w}x${h} #${hd.index}`;
            assert(ids.has(s.id) && ['x', 'y', 'xy'].includes(hd.axis), `${where}: axis`);
            assert(Number.isFinite(hd.x) && Number.isFinite(hd.y), `${where}: position`);
            assert(Number.isInteger(hd.index) && hd.index < Math.max(1, (s.adj || []).length), `${where}: index`);
            for (const [px, py] of [[hd.x, hd.y], [-1e6, -1e6], [1e6, 1e6], [0, 0], [w / 2, h / 2], [NaN, NaN]]) {
              const v = hd.toAdj(px, py);
              assert(Number.isFinite(v) && v >= 0 && v <= 1, `${where}: toAdj(${px},${py})=${v}`);
              if (hd.toAdj2) {
                const v2 = hd.toAdj2(px, py);
                assert(Number.isFinite(v2) && v2 >= 0 && v2 <= 1, `${where}: toAdj2=${v2}`);
              }
            }
          }
        }
        // round trip: placing the handle where it is keeps the adjustment (normal sizes only)
        for (const hd of adjHandles(s.id, 120, 80, s.adj)) {
          if (hd.axis === 'xy' && /pie|chord|arc|blockArc|circularArrow/i.test(s.id)) continue;
          const def = (s.adj || [])[hd.index];
          const got = hd.toAdj(hd.x, hd.y);
          assert(Math.abs(got - def) < 0.02, `${s.id} #${hd.index}: round-trip ${def} -> ${got}`);
        }
      }
    },
  },
  {
    name: 'pie handle angles round-trip',
    run: async () => {
      const hs = adjHandles('pie', 200, 100, [0.1, 0.6]);
      assert(hs.length === 2, 'pie needs 2 handles');
      assert(Math.abs(hs[0].toAdj(hs[0].x, hs[0].y) - 0.1) < 0.01, 'start');
      assert(Math.abs(hs[1].toAdj(hs[1].x, hs[1].y) - 0.6) < 0.01, 'end');
    },
  },
  {
    name: 'gallery icons are small well-formed svgs',
    run: async () => {
      for (const s of SHAPES) {
        const svg = shapeIconSvg(s.id, 32);
        assert(svg.startsWith('<svg') && svg.endsWith('</svg>'), `${s.id}: not an svg`);
        assert(svg.includes('width="32"') && svg.includes('viewBox="0 0 24 24"'), `${s.id}: size`);
        assert(!/NaN|undefined/.test(svg), `${s.id}: bad value`);
      }
    },
  },
];
