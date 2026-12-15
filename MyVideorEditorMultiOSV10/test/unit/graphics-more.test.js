// The generated shapes and stickers: categories of whole rows, names in both languages, unique ids,
// and every item drawable (on a recording stand-in for a 2D context) with finite coordinates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHAPES, STICKERS, STICKER_EMOJI } from '../../src/domain/presets.js';
import { BASE_CATEGORY, graphicGroups, MORE_SHAPES, MORE_STICKERS, ROW, SHAPE_CATEGORIES, STICKER_CATEGORIES } from '../../src/domain/presets-graphics.js';
import { drawShape, drawSticker, graphicSize } from '../../src/render/graphics.js';
import { shapePolygons } from '../../src/render/graphics-more.js';

/** A 2D context that records path points and calls, and checks every number is finite. */
function recorder() {
  const calls = [];
  const bad = [];
  const handler = {
    get(target, key) {
      if (key in target) return target[key];
      return (...args) => {
        calls.push(key);
        if (args.some((a) => typeof a === 'number' && !Number.isFinite(a))) bad.push(`${String(key)}(${args.join(',')})`);
      };
    },
    set(target, key, value) { target[key] = value; return true; },
  };
  const ctx = new Proxy({ calls, bad, globalAlpha: 1, measureText: (s) => ({ width: String(s).length * 10 }) }, handler);
  return ctx;
}

// Ids that projects and samples already use: they must stay.
const OLD_SHAPES = ['rect', 'rounded', 'circle', 'ellipse', 'triangle', 'diamond', 'star', 'heart', 'arrowRight', 'arrowLeft', 'arrowUp', 'arrowDown', 'line', 'ring', 'speech', 'thought', 'check', 'cross', 'plus', 'burst', 'hexagon', 'pentagon', 'banner', 'frame'];
const OLD_STICKERS = ['subscribe', 'like', 'bell', 'arrowBounce', 'sparkle', 'confetti', 'hearts', 'fire', 'starBurst', 'circleDraw', 'underline', 'new', 'sale', 'countdown', 'progress', 'rec', 'loading', 'pin', ...Object.keys(STICKER_EMOJI)];

test('the old shape and sticker ids are all still there, first', () => {
  assert.deepEqual(SHAPES.slice(0, OLD_SHAPES.length).map((s) => s.id), OLD_SHAPES);
  for (const id of OLD_STICKERS) assert.ok(STICKERS.some((s) => s.id === id), id);
});

test('ids are unique across shapes and across stickers', () => {
  for (const list of [SHAPES, STICKERS]) {
    const ids = list.map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length, ids.filter((x, i) => ids.indexOf(x) !== i).join(' '));
  }
  const emoji = STICKERS.map((s) => s.emoji ?? STICKER_EMOJI[s.id]).filter(Boolean);
  assert.equal(new Set(emoji).size, emoji.length, 'an emoji appears twice');
});

test('every category has at least 100 items and fills whole rows of six', () => {
  for (const [list, cats] of [[SHAPES, SHAPE_CATEGORIES], [STICKERS, STICKER_CATEGORIES]]) {
    const groups = graphicGroups(list, cats);
    assert.equal(groups.reduce((n, g) => n + g.items.length, 0), list.length, 'every item is in a category');
    for (const g of groups) {
      assert.ok(g.items.length >= 100, `${g.id}: ${g.items.length}`);
      assert.equal(g.items.length % ROW, 0, `${g.id}: ${g.items.length} is not a multiple of ${ROW}`);
      assert.ok(g.ko && g.en && g.icon, g.id);
    }
  }
  assert.ok(Object.keys(BASE_CATEGORY).every((id) => SHAPES.some((s) => s.id === id) || STICKERS.some((s) => s.id === id)));
});

test('every item has a short Korean and English name', () => {
  for (const item of [...SHAPES, ...STICKERS]) {
    for (const L of ['ko', 'en']) {
      assert.equal(typeof item[L], 'string', `${item.id}.${L}`);
      assert.ok(item[L].trim().length > 0 && item[L].length <= 32, `${item.id}.${L}: "${item[L]}"`);
    }
    assert.ok(/[가-힣]/.test(item.ko), `${item.id}: Korean name "${item.ko}"`);
  }
});

test('every shape draws with finite coordinates, at its own size and squeezed', () => {
  const project = { width: 1920, height: 1080 };
  for (const s of SHAPES) {
    const { w, h } = graphicSize({ type: 'shape', shape: { kind: s.id } }, project);
    assert.ok(w > 0 && h > 0, s.id);
    for (const [bw, bh, sw] of [[w, h, 0], [80, 80, 0], [300, 60, 6], [60, 300, 4]]) {
      const ctx = recorder();
      drawShape(ctx, { kind: s.id, fill: '#3b82f6', stroke: sw ? '#000' : '', strokeWidth: sw }, bw, bh);
      assert.deepEqual(ctx.bad, [], s.id);
      assert.ok(ctx.calls.includes('fill'), `${s.id} fills`);
    }
  }
});

test('generated shapes stay inside their box', () => {
  for (const s of MORE_SHAPES) {
    for (const [w, h] of [[200, 200], [400, 120], [120, 400]]) {
      const polys = shapePolygons(s.id, w, h, 0);
      assert.ok(polys.length > 0, s.id);
      for (const p of polys) {
        assert.ok(p.length >= 6, `${s.id}: a polygon of ${p.length / 2} points`);
        for (let i = 0; i < p.length; i += 2) {
          assert.ok(p[i] >= -0.5 && p[i] <= w + 0.5 && p[i + 1] >= -0.5 && p[i + 1] <= h + 0.5, `${s.id} ${w}×${h}: (${p[i].toFixed(1)}, ${p[i + 1].toFixed(1)})`);
        }
      }
    }
  }
});

test('every sticker draws at several times, and the animated ones move a real shape', () => {
  const shapeIds = new Set(SHAPES.map((s) => s.id));
  for (const s of MORE_STICKERS) {
    assert.ok(s.emoji || s.anim, s.id);
    if (s.anim) assert.ok(shapeIds.has(s.glyph), `${s.id}: glyph ${s.glyph}`);
  }
  for (const s of STICKERS) {
    for (const t of [0, 0.2, 1.2, 2.7]) {
      const ctx = recorder();
      drawSticker(ctx, { kind: s.id }, 200, 200, t, 3);
      assert.deepEqual(ctx.bad, [], `${s.id} at ${t}`);
      assert.ok(ctx.calls.some((c) => c === 'fill' || c === 'fillText' || c === 'stroke' || c === 'fillRect'), `${s.id} draws something at ${t}`);
    }
  }
});
