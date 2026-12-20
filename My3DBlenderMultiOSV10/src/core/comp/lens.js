// What a lens does to a picture: bending it, and sending each colour somewhere else.
import { hash3 } from '../noisetex.js';
import { B, P, V, areaNode, clamp, make, sampler } from './kit.js';

export const frac = (x) => x - Math.floor(x);
const f32 = Math.fround;
const scatter = (x, y, i) => (hash3(x, y, i) >>> 0) / 0xffffffff;
/** A pattern of numbers from 0 to 1 that looks even at any spot of it. Rows count upwards. */
export const dither = (x, y) => frac(f32(f32(52.9829189) * frac(f32(f32(f32(0.06711056) * x) + f32(f32(0.00583715) * y)))));

/** Bends a picture outwards (below 0) or inwards, red, green and blue each by its own amount, with the colours between them filled in. */
function bent(img, amount, spread, jitter, fit) {
  const { width: w, height: h } = img;
  const green = clamp(amount, -0.999, 1);
  const apart = clamp(spread) / 4;
  const bend = [clamp(green + apart, -0.999, 1), green, clamp(green - apart, -0.999, 0.999)];
  const most = Math.max(...bend);
  const scale = 1 / (1 + (fit && most > 0 ? 2 : 1) * most);
  const k = bend.map((b) => 4 * b);
  const read = sampler(img, 'BILINEAR');
  const t = new Float64Array(4);
  return make(img, (d) => {
    const at = new Float64Array(6);
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
      const [u, v] = [scale * ((x + 0.5) / w - 0.5) * 2, scale * ((y + 0.5) / h - 0.5) * 2];
      const r2 = u * u + v * v;
      if (Math.max(...k) * r2 > 1) continue;
      for (let c = 0; c < 3; c++) { const s = 1 / (1 + Math.sqrt(Math.max(0, 1 - k[c] * r2))); at[2 * c] = (u * s + 0.5) * w; at[2 * c + 1] = (v * s + 0.5) * h; }
      if (!apart) { read(at[0], at[1], t, 0); d[o] = t[0]; d[o + 1] = t[1]; d[o + 2] = t[2]; d[o + 3] = 1; continue; }
      let green = 0;
      for (let part = 0; part < 2; part++) {
        const far = Math.hypot(at[2 * part] - at[2 * part + 2], at[2 * part + 1] - at[2 * part + 3]);
        const steps = jitter ? Math.max(2, Math.trunc(Math.sqrt(Math.trunc(far) + 1))) : Math.trunc(far) + 1;
        let [a, b, all] = [0, 0, 0];
        for (let i = 0; i < steps; i++) {
          const f = (i + (jitter ? scatter(x, h - 1 - y, part * steps + i) : 0.5)) / steps;
          const s = 1 / (1 + Math.sqrt(Math.max(0, 1 - (k[part] + (k[part + 1] - k[part]) * f) * r2)));
          read((u * s + 0.5) * w, (v * s + 0.5) * h, t, 0);
          a += t[part] * (1 - f); b += t[part + 1] * f; all += 1;
        }
        if (part === 0) { d[o] = (2 * a) / all; d[o + 1] = b; green = all; } else { d[o + 1] = (2 * (d[o + 1] + a)) / (green + all); d[o + 2] = (2 * b) / all; }
      }
      d[o + 3] = 1;
    }
  });
}
/** Red to one side and blue to the other. */
function parted(img, spread) {
  const { width: w, height: h, data } = img;
  const away = clamp(spread) * 5;
  const read = sampler(img, 'BILINEAR');
  const t = new Float64Array(4);
  return make(img, (d) => { for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) { read(x + 0.5 + away, y + 0.5, t, 0); d[o] = t[0]; d[o + 1] = data[o + 1]; read(x + 0.5 - away, y + 0.5, t, 0); d[o + 2] = t[2]; d[o + 3] = 1; } });
}
export function lensNodes() {
  return {
    CMP_LENS_DISTORT: areaNode('Lens Distortion', '렌즈 왜곡', 'Filter', [P('Image'), V('Distortion', 0, { min: -1, max: 1 }), V('Dispersion', 0, { min: 0, max: 1 }), B('Jitter'), B('Fit')], [P('Image')], (img, get, n) => ({ Image: n.values?.distortion_type === 'HORIZONTAL' ? parted(img, get('Dispersion')) : bent(img, get('Distortion'), get('Dispersion'), get('Jitter') > 0.5, get('Fit') > 0.5) }),
      { bl: 'CompositorNodeLensdist', props: { distortion_type: 'RADIAL' }, options: { distortion_type: ['RADIAL', 'HORIZONTAL'] }, sockets: (n, all) => ({ inputs: n.values?.distortion_type === 'HORIZONTAL' ? [all.inputs[0], all.inputs[2]] : all.inputs, outputs: all.outputs }) }),
  };
}
