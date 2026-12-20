// What the graphics card read back, as the picture and passes the CPU engine's path hands on: light by lobe and group, what the first sample met,
// cryptomatte, shadow catchers, and what the denoiser works from.
import { CRYPTO_RANKS, LIGHT_PASSES } from '../core/passes.js';
import { lightPassBuffers, lightPassImages } from '../core/pathtracer.js';
import { projectTo } from '../core/lens.js';
import { SUM_LAYERS, SUM_PASSES } from './gpushaders.js';

/** The whole picture, filled in tile by tile from what the card gives back, in the form renderPath hands on. */
export class Picture {
  constructor(scene, order, { guide = false } = {}) {
    const { width, height } = scene;
    const image = () => ({ width, height, data: new Float32Array(width * height * 4) });
    Object.assign(this, { scene, order, width, height, data: new Float32Array(width * height * 4) });
    this.passes = Object.fromEntries(['depth', 'normal', 'position', 'uv', 'albedo', 'emission', 'materialIndex', 'objectIndex', 'shadow', 'vector'].map((name) => [name, image()]));
    this.named = Object.fromEntries((scene.aovs ?? []).map((name) => [name, image()]));
    this.guide = guide ? { denoisingAlbedo: image(), denoisingNormal: image() } : null;
    this.light = lightPassBuffers(scene, width * height);
  }

  tile(x0, y0, w, h, read, samples) {
    const { scene, order, width, height, passes, light } = this;
    const { sums, first, counts, caught, named, groupSums, stride } = read;
    const groups = scene.lightGroups?.length ?? 0;
    const kinds = LIGHT_PASSES.length;
    const slots = SUM_PASSES.map((name) => LIGHT_PASSES.indexOf(name));
    const [aoSlot, mistSlot] = [LIGHT_PASSES.indexOf('Ambient Occlusion'), LIGHT_PASSES.indexOf('Mist')];
    const aovs = Object.values(this.named);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const from = (y * stride + x) * 4;
      const p = (y0 + y) * width + x0 + x;
      const at = p * 4;
      for (let k = 0; k < 4; k++) this.data[at + k] = sums[0][from + k] / samples;
      if (caught && sums[SUM_LAYERS.caught][from] > 0) {
        // Only now is it known how dark the shadow is here: it darkens what lies behind, or stands alone where nothing does.
        const [free, lit] = caught[0].subarray(from, from + 2);
        const times = sums[SUM_LAYERS.caught][from];
        const behind = sums[SUM_LAYERS.behind];
        const share = free > 0 ? Math.max(0, Math.min(1, lit / free)) : 1;
        for (let k = 0; k < 3; k++) this.data[at + k] += (behind[from + k] * share) / samples;
        this.data[at + 3] += (behind[from + 3] + (times - behind[from + 3]) * (1 - share)) / samples;
        passes.shadow.data.fill((times / samples) * (1 - share), at, at + 3);
      }
      slots.forEach((slot, i) => { if (slot >= 0) for (let k = 0; k < 3; k++) light.v[(p * kinds + slot) * 3 + k] = sums[SUM_LAYERS.passes + i][from + k]; });
      for (let k = 0; k < 3; k++) { light.v[(p * kinds + aoSlot) * 3 + k] = sums[SUM_LAYERS.passes][from + 3]; light.v[(p * kinds + mistSlot) * 3 + k] = sums[SUM_LAYERS.passes + 1][from + 3]; }
      for (let g = 0; g < groups; g++) for (let k = 0; k < 3; k++) light.g[(p * groups + g) * 3 + k] = groupSums[g][from + k];
      this.rank(p, from, counts, samples);
      if (this.guide) Object.values(this.guide).forEach((img, g) => { for (let k = 0; k < 3; k++) img.data[at + k] = read.guide[g][from + k] / samples; img.data[at + 3] = 1; });
      // The first sample's surface.
      const tri = first[0][from + 1];
      for (const name of ['depth', 'normal', 'position', 'uv', 'albedo', 'emission', 'materialIndex', 'objectIndex', 'shadow']) passes[name].data[at + 3] = 1;
      for (const a of aovs) a.data[at + 3] = 1;
      if (tri < 0) { passes.normal.data.fill(0.5, at, at + 3); continue; }
      const source = order[tri];
      passes.depth.data.fill(first[0][from], at, at + 3);
      for (let k = 0; k < 3; k++) {
        passes.normal.data[at + k] = first[1][from + k] * 0.5 + 0.5;
        passes.position.data[at + k] = first[2][from + k];
        passes.albedo.data[at + k] = first[3][from + k];
        passes.emission.data[at + k] = first[4][from + k];
      }
      passes.uv.data[at] = first[1][from + 3];
      passes.uv.data[at + 1] = first[2][from + 3];
      passes.materialIndex.data.fill(scene.triMat[source] + 1, at, at + 3);
      passes.objectIndex.data.fill(scene.crypto.objectIndex[scene.triObj[source]] ?? 0, at, at + 3);
      aovs.forEach((a, i) => { for (let k = 0; k < 3; k++) a.data[at + k] = named[i][from + k]; });
      if (scene.motion) {
        const [u, v] = [first[0][from + 2], first[0][from + 3]];
        const place = (positions) => [0, 1, 2].map((k) => positions[source * 9 + k] * (1 - u - v) + positions[source * 9 + 3 + k] * u + positions[source * 9 + 6 + k] * v);
        const here = projectTo(scene.camera, place(scene.positions), width, height);
        const [b, a] = [scene.motion.before, scene.motion.after].map((side) => projectTo(side.camera, place(side.positions), width, height));
        if (here) passes.vector.data.set([b ? here[0] - b[0] : 0, b ? b[1] - here[1] : 0, a ? a[0] - here[0] : 0, a ? here[1] - a[1] : 0], at);
      }
    }
  }

  /** Cryptomatte: the most seen objects, materials and assets of a pixel, as (id, share). */
  rank(p, from, counts, samples) {
    const { crypto } = this.scene;
    const [objects, materials, assets] = [[], [], new Map()];
    for (let i = 0; i < 8; i++) {
      const [o, no, m, nm] = counts[i].subarray(from, from + 4);
      if (no > 0) { objects.push([o, no]); const a = crypto.assetOf[o]; assets.set(a, (assets.get(a) ?? 0) + no); }
      if (nm > 0) materials.push([m, nm]);
    }
    for (const [seen, table, ids] of [[objects, this.light.objects, crypto.objects], [materials, this.light.materials, crypto.materials], [[...assets], this.light.assets, crypto.assets]]) {
      seen.sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, CRYPTO_RANKS).forEach(([index, times], r) => { table[p * CRYPTO_RANKS * 2 + r * 2] = ids[index] ?? 0; table[p * CRYPTO_RANKS * 2 + r * 2 + 1] = times / samples; });
    }
  }

  finish(samples) {
    const lit = lightPassImages(this.scene, this.light, samples);
    return { width: this.width, height: this.height, data: this.data, raw: this.light, passes: { ...this.passes, ...this.guide, aovs: this.named, light: lit, lightGroups: lit.lightGroups, cryptoManifest: lit.cryptoManifest } };
  }
}
