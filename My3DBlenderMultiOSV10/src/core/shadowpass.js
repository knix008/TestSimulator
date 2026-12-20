// The Shadow pass: how much of the lamps' light gets to what is seen first, 1 where nothing stands in its way. Each colour by itself, and the mean of the
// three: where a lamp gives no light of a colour, that colour counts as dark. What sees no lamp at all is 0, and where there is nothing at all it is 1.
// The same for every engine: it is worked out from the scene by itself, after the picture.
import { buildBVH, intersect } from './bvh.js';
import { sampleLamp } from './lamps.js';
import { cameraRay } from './lens.js';
import { v3 } from './mesh.js';
import { lampColor, lightThrough, mulberry, pointAt, skyLight, turned } from './pathtracer.js';
import { RAY } from './rays.js';
import { openShutter } from './shutter.js';

/** What one lamp gives to a surface facing `n`, and the same past what stands in between: [free, let through], or null when it shines elsewhere. */
function given(scene, bvh, light, at, object, random) {
  if (light.receive && object >= 0 && !light.receive[object]) return null;
  let [toLight, dist, radiance] = [null, 1e6, null];
  if (light.disc) { toLight = turned(v3.mul(light.direction, -1), 1 - random() * (1 - Math.cos(light.radius)), 2 * Math.PI * random()); radiance = v3.mul(light.color, light.energy); } else {
    const lamp = sampleLamp(light, at.p, random);
    if (!lamp || !(Math.max(...lamp.radiance) > 0)) return null;
    ({ toLight, dist } = lamp);
    radiance = lamp.pdf > 0 ? v3.mul(lamp.radiance, 1 / lamp.pdf) : lamp.radiance;
  }
  const facing = v3.dot(at.n, toLight);
  if (!(facing > 0)) return null;
  const own = lampColor(scene, light, v3.mul(toLight, -1), dist);
  const free = radiance.map((x, c) => x * facing * (own ? own[c] : 1));
  if (!light.castShadow) return [free, free];
  const tr = lightThrough(scene, bvh, v3.add(at.p, v3.mul(at.n, 1e-4)), toLight, dist - 2e-4, random, light.block);
  return [free, tr ? free.map((x, c) => x * tr[c]) : [0, 0, 0]];
}

/** One row of the pass, a number a pixel. `scene`: that of buildRenderScene. */
export function shadowRow(scene, bvh, y, { samples = 16 } = {}) {
  const { width, height } = scene;
  const out = new Float32Array(width);
  const lamps = [...scene.lights, ...(skyLight(scene)?.sun ? [skyLight(scene).sun] : [])];
  const hit = {};
  const held = scene.camera;
  for (let x = 0; x < width; x++) {
    const random = mulberry((y * 70657 + x * 263 + (scene.settings.seed ?? 0) + 7) >>> 0);
    let sum = 0;
    for (let s = 0; s < samples; s++) {
      if (scene.shutter) openShutter(scene, random(), (y + 1) / height);
      const seen = cameraRay(scene.camera, x + random(), y + random(), width, height, random);
      const h = seen && intersect(scene, bvh, ...seen[0], ...seen[1], Infinity, false, hit, RAY.CAMERA);
      if (!h) { sum += 1; continue; }
      const at = pointAt(scene, h, seen[0], seen[1]);
      const [free, lit] = [[0, 0, 0], [0, 0, 0]];
      for (const light of lamps) { const g = given(scene, bvh, light, at, scene.triObj[h.tri], random); if (g) for (let c = 0; c < 3; c++) { free[c] += g[0][c]; lit[c] += g[1][c]; } }
      for (let c = 0; c < 3; c++) sum += (free[c] > 0 ? lit[c] / free[c] : 0) / 3;
    }
    out[x] = sum / samples;
  }
  scene.camera = held;
  return out;
}
export const shadowTree = (scene) => buildBVH(scene.positions, scene.shutter);
/** Rows as the picture of the pass. */
export function shadowImage(rows, width, height) {
  const data = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const p = (y * width + x) * 4; data.fill(rows[y]?.[x] ?? 1, p, p + 3); data[p + 3] = 1; }
  return { width, height, data };
}
