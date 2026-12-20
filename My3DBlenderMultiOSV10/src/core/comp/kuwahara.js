// Paint that follows the picture's lines (anisotropic Kuwahara filtering; Kyprianidis and others 2009, polynomial weights 2010): around each pixel an
// ellipse lies along the local direction, its eight overlapping sectors each have a mean, and the calm ones count most.
import { separable } from './blur.js';
import { blank, clamp, isPicture, make } from './kit.js';

const SECTORS = 8;
/** How the colour changes across and up, as the three parts of a symmetric matrix, made even over the surroundings. */
function directions(img, evenness) {
  const { width: w, height: h, data } = img;
  const CORNER = 0.182; const SIDE = 1 - 2 * CORNER;
  const out = blank(w, h);
  for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
    const [l, r] = [Math.max(0, x - 1), Math.min(w - 1, x + 1)]; const [t, b] = [Math.max(0, y - 1) * w, Math.min(h - 1, y + 1) * w]; const m = y * w;
    let [xx, xy, yy] = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const at = (i) => data[i * 4 + c];
      const dx = CORNER * (at(t + r) - at(t + l) + at(b + r) - at(b + l)) + SIDE * (at(m + r) - at(m + l));
      const dy = CORNER * (at(t + l) - at(b + l) + at(t + r) - at(b + r)) + SIDE * (at(t + x) - at(b + x));
      xx += dx * dx; xy += dx * dy; yy += dy * dy;
    }
    out.data[o] = xx; out.data[o + 1] = xy; out.data[o + 2] = yy;
  }
  return separable(out, evenness, evenness);
}

export function paintAlong(img, sizes, uniformity, sharpness, eccentricity) {
  const { width: w, height: h, data } = img;
  const ways = directions(img, Math.max(0, uniformity)).data;
  const hard = clamp(sharpness) ** 2 * 16;
  const stretch = Math.max(0.01, clamp(eccentricity, 0, 2));
  const angle = (1.5 * Math.PI) / SECTORS;
  return make(img, (d) => {
    const mean = new Float64Array(SECTORS * 4); const square = new Float64Array(SECTORS * 3); const weight = new Float64Array(SECTORS); const part = new Float64Array(SECTORS);
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
      const radius = Math.max(0, isPicture(sizes) ? sizes.data[o] : sizes);
      if (radius === 0) { for (let c = 0; c < 4; c++) d[o + c] = data[o + c]; continue; }
      const [xx, xy, yy] = [ways[o], ways[o + 1], ways[o + 2]];
      const sum = xx + yy;
      const root = Math.sqrt((xx - yy) ** 2 + 4 * xy * xy);
      let [ex, ey] = [(sum + root) / 2 - xx, -xy];
      const el = Math.hypot(ex, ey);
      if (el) { ex /= el; ey /= el; } else { ex = 1; ey = 1; }
      const factor = 1 + (sum > 0 ? root / sum : 0) * stretch;
      const [a, b] = [factor * radius, radius / factor];
      const [nx, ny] = [Math.ceil(Math.hypot(a * ex, b * ey)), Math.ceil(Math.hypot(a * ey, b * ex))];
      const middle = 2 / radius;
      const cross = (middle + Math.cos(angle)) / Math.sin(angle) ** 2;
      weight.fill(1 / SECTORS);
      for (let k = 0; k < SECTORS; k++) { for (let c = 0; c < 3; c++) square[k * 3 + c] = data[o + c] ** 2 / SECTORS; for (let c = 0; c < 4; c++) mean[k * 4 + c] = data[o + c] / SECTORS; }
      for (let j = 0; j <= ny; j++) for (let i = -nx; i <= nx; i++) {
        if (j === 0 && i <= 0) continue;
        const [u, v] = [(ex * i + ey * j) / a, (-ey * i + ex * j) / b];
        const far = u * u + v * v;
        if (far > 1) continue;
        const [p, q] = [middle - cross * u * u, middle - cross * v * v];
        const [s, t] = [Math.SQRT1_2 * (u - v), Math.SQRT1_2 * (u + v)];
        const [f, g] = [middle - cross * s * s, middle - cross * t * t];
        part[0] = Math.max(0, v + p) ** 2; part[2] = Math.max(0, -u + q) ** 2; part[4] = Math.max(0, -v + p) ** 2; part[6] = Math.max(0, u + q) ** 2;
        part[1] = Math.max(0, t + f) ** 2; part[3] = Math.max(0, -s + g) ** 2; part[5] = Math.max(0, -t + f) ** 2; part[7] = Math.max(0, s + g) ** 2;
        let all = 0; for (let k = 0; k < SECTORS; k++) all += part[k];
        const fall = Math.exp(-Math.PI * far) / all;
        // y goes up there, down here.
        const up = (clamp(y - j, 0, h - 1) * w + clamp(x + i, 0, w - 1)) * 4;
        const down = (clamp(y + j, 0, h - 1) * w + clamp(x - i, 0, w - 1)) * 4;
        for (let k = 0; k < SECTORS; k++) {
          const z = part[k] * fall;
          if (!z) continue;
          const m = (k + 4) % SECTORS;
          weight[k] += z; weight[m] += z;
          for (let c = 0; c < 4; c++) { const [e, n] = [data[up + c], data[down + c]]; mean[k * 4 + c] += e * z; mean[m * 4 + c] += n * z; if (c < 3) { square[k * 3 + c] += e * e * z; square[m * 3 + c] += n * n * z; } }
        }
      }
      let total = 0;
      const out = [0, 0, 0, 0];
      for (let k = 0; k < SECTORS; k++) {
        let rough = 0;
        for (let c = 0; c < 3; c++) rough += Math.sqrt(Math.abs(square[k * 3 + c] / weight[k] - (mean[k * 4 + c] / weight[k]) ** 2));
        const z = 1 / Math.max(0.02, rough) ** hard;
        total += z;
        for (let c = 0; c < 4; c++) out[c] += (mean[k * 4 + c] / weight[k]) * z;
      }
      for (let c = 0; c < 4; c++) d[o + c] = total ? out[c] / total : data[o + c];
    }
  });
}
