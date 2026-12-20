// The foam of a baked ocean against the foam files the reference writes (objects-ocean.json: ten thousandths, 25 × 25 points row by row).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bakedOcean, bakeOcean } from '../../src/core/oceanbake.js';
import { oceanOf } from '../../src/core/sea.js';
import { createModifier } from '../../src/core/modifiers.js';

const THERE = JSON.parse(readFileSync(new URL('./objects-ocean.json', import.meta.url)));
const M = 25;

for (const [name, what] of Object.entries({ seven: 'fading to 0.7', one: 'that never fades by itself', low: 'on a calmer sea', still: 'on a sea standing still' })) {
  test(`Baked foam ${what} is the foam of the files written there, at 625 points of frames 2, 4 and 8`, () => {
    const { fade, coverage, foam } = THERE[name];
    const mod = { full: true, resolution: 5, viewportResolution: 5, useFoam: true, foamCoverage: coverage, foamFade: fade, waveScale: 2, choppiness: 1.5, time: 1, speed: name === 'still' ? 0 : 48 / 7, frameStart: 1, frameEnd: 8 };
    bakeOcean(mod);
    const make = (s, frame) => oceanOf(null, s, s.time + ((frame - 1) / 24) * s.speed);
    for (const [frame, want] of Object.entries(foam)) {
      const got = bakedOcean(mod, { frame: Number(frame), fps: 24 }, make);
      const layer = got.attributes.foam;
      let worst = 0;
      want.forEach((w, i) => { worst = Math.max(worst, Math.abs(layer[Math.floor(i / M) * (M + 1) + (i % M)] - w / 1e4)); });
      assert.ok(worst < 0.0015, `frame ${frame}: ${worst} apart`);
      assert.equal(got.foamLasts, undefined);
    }
  });
}

test('The plain ocean gathers baked foam by the same rule: the square of what was there, times the fade, at least three quarters of it', () => {
  const mod = { ...createModifier('OCEAN'), resolution: 16, size: 20, waveScale: 4, useFoam: true, foamCoverage: 0.1, frameStart: 1, frameEnd: 5, foamFade: 0.8 };
  const bare = { ...mod };
  bakeOcean(mod);
  let less = 0;
  for (let f = 2; f <= 5; f++) {
    const [before, now] = [f - 1, f].map((frame) => bakedOcean(mod, { frame }).foam);
    const fresh = bakedOcean({ ...bare, baked: { start: f, end: f, fade: 0, settings: mod.baked.settings } }, { frame: f }).foam;
    now.forEach((x, i) => {
      const most = Math.min(1, fresh[i] + 0.8 * before[i] ** 2);
      const least = Math.min(1, fresh[i] + 0.6 * before[i] ** 2);
      assert.ok(x < most + 1e-6 && x > least - 1e-6);
      if (x < most - 1e-4) less += 1;
    });
  }
  assert.ok(less > 20);
});
