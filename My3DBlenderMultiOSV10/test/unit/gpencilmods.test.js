// The modifiers of drawings against results of the reference program, setting by setting.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GP_MODIFIERS } from '../../src/core/gpencil.js';
import { apart, digest, modified, modifierStage } from './gpencil.replay.js';

const { modifiers } = JSON.parse(readFileSync(new URL('./gpencil.reference.json', import.meta.url), 'utf8'));
const NAMES = { THICKNESS: 'Thickness', OPACITY: 'Opacity', MULTIPLE: 'Multiple Strokes', HUE_SATURATION: 'Hue/Saturation', WEIGHT_ANGLE: 'Vertex Weight Angle', WEIGHT_PROXIMITY: 'Vertex Weight Proximity', LINEART: 'Line Art', DASH: 'Dot Dash' };
const nice = (type) => NAMES[type] ?? type.toLowerCase().replace(/(^|_)(\w)/g, (_, gap, c) => `${gap ? ' ' : ''}${c.toUpperCase()}`);

describe('Drawing modifiers give what the reference gives', () => {
  const types = new Map();
  for (const c of modifiers.cases) { if (!types.has(c.type)) types.set(c.type, []); types.get(c.type).push(c); }
  for (const [type, cases] of types) test(`${nice(type)}: ${cases.length} settings`, () => {
    const stages = new Map();
    for (const c of cases) {
      if (!stages.has(c.base)) stages.set(c.base, modifierStage(modifiers.bases[c.base], modifiers.extras));
      const got = modified(stages.get(c.base), c);
      const what = `${JSON.stringify(c.props ?? {})} at ${c.frame ?? 1}`;
      assert.equal(got.length, c.want.length, what);
      c.want.forEach((want, i) => {
        assert.deepEqual(apart(digest(got[i], Object.keys(want).slice(1), c.only?.[i]), want), [], `${what}, layer ${i}`);
      });
    }
  });
});
test('Every drawing modifier is in the comparison, but for those lineart.test.js looks at', () => {
  const types = new Set(modifiers.cases.map((c) => ({ MULTIPLY: 'MULTIPLE', COLOR: 'HUE_SATURATION', SUBDIV: 'SUBDIVIDE' })[c.type] ?? c.type));
  assert.deepEqual(Object.keys(GP_MODIFIERS).filter((t) => !types.has(t)), ['LINEART', 'TEXTURE', 'WEIGHT_ANGLE', 'WEIGHT_PROXIMITY']);
});
