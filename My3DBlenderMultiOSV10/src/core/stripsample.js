// Placing a strip's picture on the canvas: which point of the picture each pixel shows, and how the points around it are mixed.

export const STRIP_FILTERS = ['AUTO', 'NEAREST', 'BILINEAR', 'CUBIC_MITCHELL', 'CUBIC_BSPLINE', 'BOX'];
export const STRIP_FITS = ['FIT', 'FILL', 'STRETCH', 'ORIGINAL'];

/** The scale that makes a picture fit the canvas, across and down. */
export function fitScale(fit, w, h, sw, sh) {
  const [x, y] = [w / sw, h / sh];
  if (fit === 'STRETCH') return [x, y];
  const k = fit === 'ORIGINAL' ? 1 : fit === 'FILL' ? Math.max(x, y) : Math.min(x, y);
  return [k, k];
}

const CUBIC = { CUBIC_MITCHELL: [1 / 3, 1 / 3], CUBIC_BSPLINE: [1, 0] };
/** The four weights of a cubic at a point `t` of the way between its middle two. */
function cubicWeights([b, c], t, out) {
  for (let i = 0; i < 4; i++) {
    const x = Math.abs(t + 1 - i);
    out[i] = x < 1 ? ((12 - 9 * b - 6 * c) * x ** 3 + (-18 + 12 * b + 6 * c) * x * x + (6 - 2 * b)) / 6
      : x < 2 ? ((-b - 6 * c) * x ** 3 + (6 * b + 30 * c) * x * x + (-12 * b - 48 * c) * x + (8 * b + 24 * c)) / 6 : 0;
  }
}

/**
 * A picture of w × h that shows `source` through a map from canvas to picture: `map` = [a, b, c, d, e, f], u = a·x + b·y + c, v = d·x + e·y + f,
 * all from the upper left corner in pixels. `box` = [left, top, right, bottom] is the part of the source there is. Its own pixels go on
 * outwards where a filter looks past them.
 */
export function sampleInto(out, w, h, source, map, box, filter) {
  const { width: sw, rgba } = source;
  const [a, b, c, d, e, f] = map;
  const [left, top, right, bottom] = box;
  if (right <= left || bottom <= top) return out;
  const [wx, wy] = [new Float64Array(4), new Float64Array(4)];
  const cubic = CUBIC[filter];
  // Only the mean weighs colours by how solid they are.
  const mean = filter === 'BOX';
  const sum = new Float64Array(4);
  const take = (px, py, k) => {
    px = px < left ? left : px >= right ? right - 1 : px;
    py = py < top ? top : py >= bottom ? bottom - 1 : py;
    const i = (py * sw + px) * 4;
    const ka = mean ? k * rgba[i + 3] : k;
    sum[0] += rgba[i] * ka; sum[1] += rgba[i + 1] * ka; sum[2] += rgba[i + 2] * ka; sum[3] += k * rgba[i + 3];
  };
  const inside = (px, py) => px >= left && py >= top && px < right && py < bottom;
  // Points of the picture to a canvas pixel, along the picture's own directions.
  const [su, sv] = [Math.max(2, Math.round(Math.hypot(a, d) - 1e-6)), Math.max(2, Math.round(Math.hypot(b, e) - 1e-6))];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = a * (x + 0.5) + b * (y + 0.5) + c;
      const v = d * (x + 0.5) + e * (y + 0.5) + f;
      const i = (y * w + x) * 4;
      if (filter === 'NEAREST') {
        const [px, py] = [Math.floor(u), Math.ceil(v) - 1];
        if (!inside(px, py)) continue;
        const o = (py * sw + px) * 4;
        out[i] = rgba[o]; out[i + 1] = rgba[o + 1]; out[i + 2] = rgba[o + 2]; out[i + 3] = rgba[o + 3];
        continue;
      }
      if (filter !== 'BOX' && (u < left || u >= right || v <= top || v > bottom)) continue;
      sum[0] = 0; sum[1] = 0; sum[2] = 0; sum[3] = 0;
      if (filter === 'BOX') {
        const k = 1 / (su * sv);
        for (let j = 0; j < sv; j++) for (let n = 0; n < su; n++) {
          const [sx, sy] = [x + (n + 0.5) / su, y + (j + 0.5) / sv];
          const [px, py] = [Math.floor(a * sx + b * sy + c), Math.ceil(d * sx + e * sy + f) - 1];
          if (inside(px, py)) take(px, py, k);
        }
      } else {
        const [px, py] = [Math.floor(u - 0.5), Math.floor(v - 0.5)];
        const [tx, ty] = [u - 0.5 - px, v - 0.5 - py];
        if (cubic) {
          cubicWeights(cubic, tx, wx); cubicWeights(cubic, ty, wy);
          for (let j = 0; j < 4; j++) for (let n = 0; n < 4; n++) take(px + n - 1, py + j - 1, wx[n] * wy[j]);
        } else {
          take(px, py, (1 - tx) * (1 - ty)); take(px + 1, py, tx * (1 - ty));
          take(px, py + 1, (1 - tx) * ty); take(px + 1, py + 1, tx * ty);
        }
      }
      if (sum[3] <= 0) continue;
      const whole = mean ? sum[3] : 1;
      out[i] = sum[0] / whole; out[i + 1] = sum[1] / whole; out[i + 2] = sum[2] / whole; out[i + 3] = sum[3];
    }
  }
  if (filter !== 'NEAREST') softenRim(out, w, h, map, box);
  return out;
}

/**
 * Softens the four sides of a placed picture. Each side is walked one pixel at a time along the way it goes furthest; the pixel it meets becomes as
 * faint as the square of the part on the inner side of the line.
 */
function softenRim(out, w, h, [a, b, c, d, e, f], [left, top, right, bottom]) {
  const det = a * e - b * d;
  if (!det) return;
  // Corners on the canvas, counted from its lower left, round against the clock.
  const corner = (u, v) => { const [p, q] = [u - c, v - f]; return [(e * p - b * q) / det, h - (a * q - d * p) / det]; };
  const corners = [corner(left, bottom), corner(right, bottom), corner(right, top), corner(left, top)];
  for (let n = 0; n < 4; n++) {
    let [x, y] = corners[n];
    const [dx, dy] = [corners[(n + 1) % 4][0] - x, corners[(n + 1) % 4][1] - y];
    const steep = Math.abs(dy) > Math.abs(dx);
    const long = Math.max(Math.abs(dx), Math.abs(dy));
    if (!long) continue;
    const [sx, sy] = [dx / long, dy / long];
    for (let k = 0; k < long; k++, x += sx, y += sy) {
      const [px, py] = [Math.trunc(x), Math.trunc(y)];
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      const by = Math.abs(steep ? x - px : y - py);
      const part = (steep ? dy < 0 : dx > 0) ? 1 - by : by;
      const i = ((h - 1 - py) * w + px) * 4 + 3;
      out[i] *= part * part;
    }
  }
}

/** The map for a strip's place: scale and turn (degrees, against the clock) about `origin`, then moved by `offset` pixels right and up. */
export function placeMap(w, h, sw, sh, { scale: [kx, ky], rotation = 0, offset = [0, 0], origin = [0.5, 0.5] }) {
  const turn = (rotation * Math.PI) / 180;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  // Where the origin lies on the canvas: the picture's own middle starts at the canvas's.
  const [ox, oy] = [origin[0] * sw, (1 - origin[1]) * sh];
  const [cx, cy] = [w / 2 + offset[0] + ox - sw / 2, h / 2 - offset[1] + oy - sh / 2];
  const [ix, iy] = [1 / (kx || 1e-9), 1 / (ky || 1e-9)];
  const [a, b, d, e] = [cos * ix, -sin * ix, sin * iy, cos * iy];
  return [a, b, ox - a * cx - b * cy, d, e, oy - d * cx - e * cy];
}

/** What AUTO stands for: the points as they are when nothing lies between them, smooth when much larger, a mean when much smaller. */
export function chooseFilter(filter, map) {
  if (filter !== 'AUTO') return filter;
  const [a, b, c, d, e, f] = map;
  const whole = (x) => Math.abs(x - Math.round(x)) < 1e-4;
  if (a === 1 && e === 1 && !b && !d && whole(c) && whole(f)) return 'NEAREST';
  const [x, y] = [1 / Math.hypot(a, d), 1 / Math.hypot(b, e)];
  if (x > 2 && y > 2) return 'CUBIC_MITCHELL';
  if (x < 0.5 && y < 0.5) return 'BOX';
  return 'BILINEAR';
}

/**
 * What a Transform effect strip does to a whole picture of the canvas: scale, turn (degrees) and offset (pixels right and up) about its middle.
 * 'NONE' takes the nearest point, 'BILINEAR' mixes four and darkens into nothing at the rim, 'BICUBIC' goes on with the rim's own pixels without end.
 */
export function transformPicture({ width: w, height: h, rgba }, { scale: [kx, ky], rotation = 0, offset: [ox, oy], interpolation = 'BILINEAR' }) {
  const out = new rgba.constructor(rgba.length);
  const turn = (rotation * Math.PI) / 180;
  const [cos, sin, cx, cy] = [Math.cos(turn), Math.sin(turn), w / 2, h / 2];
  const acc = new Float64Array(4);
  const [wx, wy] = [new Float64Array(4), new Float64Array(4)];
  const row = (py) => (h - 1 - py) * w * 4;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [dx, dy] = [x - ox - cx, y - oy - cy];
      const [u, v] = [(cos * dx + sin * dy) / (kx || 1e-9) + cx, (cos * dy - sin * dx) / (ky || 1e-9) + cy];
      const o = row(y) + x * 4;
      if (interpolation === 'NONE') {
        const [px, py] = [Math.trunc(u), Math.trunc(v)];
        if (px < 0 || py < 0 || px >= w || py >= h) continue;
        const i = row(py) + px * 4;
        for (let c = 0; c < 4; c++) out[o + c] = rgba[i + c];
        continue;
      }
      const [px, py] = [Math.floor(u), Math.floor(v)];
      const [tx, ty] = [u - px, v - py];
      acc.fill(0);
      if (interpolation === 'BICUBIC') {
        cubicWeights(CUBIC.CUBIC_BSPLINE, tx, wx); cubicWeights(CUBIC.CUBIC_BSPLINE, ty, wy);
        for (let j = 0; j < 4; j++) for (let n = 0; n < 4; n++) {
          const i = row(Math.max(0, Math.min(h - 1, py + j - 1))) + Math.max(0, Math.min(w - 1, px + n - 1)) * 4;
          const k = wx[n] * wy[j] * rgba[i + 3];
          acc[0] += rgba[i] * k; acc[1] += rgba[i + 1] * k; acc[2] += rgba[i + 2] * k; acc[3] += k;
        }
        if (acc[3] > 0) { for (let c = 0; c < 3; c++) out[o + c] = acc[c] / acc[3]; out[o + 3] = acc[3]; }
        continue;
      }
      for (let j = 0; j < 2; j++) for (let n = 0; n < 2; n++) {
        const [qx, qy] = [px + n, py + j];
        if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
        const i = row(qy) + qx * 4;
        const k = (n ? tx : 1 - tx) * (j ? ty : 1 - ty);
        for (let c = 0; c < 4; c++) acc[c] += rgba[i + c] * k;
      }
      for (let c = 0; c < 4; c++) out[o + c] = acc[c];
    }
  }
  return { width: w, height: h, rgba: out };
}
