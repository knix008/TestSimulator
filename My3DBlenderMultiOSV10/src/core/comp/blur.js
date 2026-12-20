// Blurs of the compositor: by the shape of a filter, by a bokeh picture, by depth and along the way things move; and the bokeh picture itself.
import { B, N, P, V, areaNode, blank, clamp, filled, greyPicture, isPicture, make, sampler } from './kit.js';
import { cameraData } from '../doc.js';
import { otherScene } from './renderlayers.js';
import { dither } from './lens.js';
import { VEC2 } from './transform.js';

const IMAGE = [P('Image')];
const WIDE = 1.6;
const cubic = (b, c) => (at) => { const x = at * WIDE; return x < 1 ? ((12 - 9 * b - 6 * c) * x * x * x + (-18 + 12 * b + 6 * c) * x * x + (6 - 2 * b)) / 6 : x < 2 ? ((-b - 6 * c) * x * x * x + (6 * b + 30 * c) * x * x + (-12 * b - 48 * c) * x + (8 * b + 24 * c)) / 6 : 0; };
/** How high a filter is at x, 0 in the middle and 1 at its edge. */
const SHAPES = {
  FLAT: (x) => (x > 1 ? 0 : 1), TENT: (x) => (x > 1 ? 0 : 1 - x), QUAD: (x) => { const t = x * WIDE; return t < 0.5 ? 0.75 - t * t : t < 1.5 ? 0.5 * (t - 1.5) ** 2 : 0; }, CUBIC: cubic(1, 0),
  CATROM: cubic(0, 0.5), MITCH: cubic(1 / 3, 1 / 3), GAUSS: (x) => Math.exp(-0.5 * (3 * x) ** 2) * 0.79788, FAST_GAUSS: (x) => Math.exp(-0.5 * (3 * x) ** 2) * 0.79788,
};
export const BLUR_TYPES = Object.keys(SHAPES);

/** Heights at each whole step out to a radius, the two sides together being one. */
export function rowWeights(type, radius) {
  const shape = SHAPES[type];
  const n = Math.ceil(radius) + 1;
  const k = Float64Array.from({ length: n }, (_, i) => shape(radius > 0 ? i / radius : i ? 2 : 0));
  const sum = k.reduce((a, b, i) => a + (i ? 2 * b : b), 0);
  return k.map((x) => x / sum);
}
/** Room around a picture, empty or filled with its edge. */
export function widened(img, x, y, edge = false) {
  if (!x && !y) return img;
  const out = blank(img.width + 2 * x, img.height + 2 * y);
  if (edge) for (let j = 0, o = 0; j < out.height; j++) for (let i = 0; i < out.width; i++, o += 4) { const s = (clamp(j - y, 0, img.height - 1) * img.width + clamp(i - x, 0, img.width - 1)) * 4; for (let c = 0; c < 4; c++) out.data[o + c] = img.data[s + c]; }
  else for (let j = 0; j < img.height; j++) out.data.set(img.data.subarray(j * img.width * 4, (j + 1) * img.width * 4), ((j + y) * out.width + x) * 4);
  if (img.place) out.place = img.place;
  if (img.grey) out.grey = true;
  return out;
}
function alongRow(img, k, dx, dy) {
  if (k.length < 2) return img;
  const { width: w, height: h, data } = img;
  const [count, lines, step, next] = dx ? [w, h, 4, w * 4] : [h, w, w * 4, 4];
  void dy;
  return make(img, (d) => {
    const n = k.length;
    for (let l = 0; l < lines; l++) {
      const base = l * next;
      for (let i = 0; i < count; i++) {
        const o = base + i * step;
        for (let c = 0; c < 4; c++) d[o + c] = data[o + c] * k[0];
        for (let j = 1; j < n; j++) { const [a, b] = [base + Math.max(0, i - j) * step, base + Math.min(count - 1, i + j) * step]; const t = k[j]; d[o] += (data[a] + data[b]) * t; d[o + 1] += (data[a + 1] + data[b + 1]) * t; d[o + 2] += (data[a + 2] + data[b + 2]) * t; d[o + 3] += (data[a + 3] + data[b + 3]) * t; }
      }
    }
  });
}
export const separable = (img, rx, ry, type = 'GAUSS') => alongRow(alongRow(img, rowWeights(type, rx), 1, 0), rowWeights(type, ry), 0, 1);

/** A filter over a disc or an ellipse. */
function round(img, rx, ry, type) {
  const { width: w, height: h, data } = img;
  const [nx, ny] = [Math.ceil(rx), Math.ceil(ry)];
  const shape = SHAPES[type];
  const spots = [];
  let sum = 0;
  for (let j = -ny; j <= ny; j++) for (let i = -nx; i <= nx; i++) { const k = shape(Math.hypot(rx > 0 ? i / rx : 0, ry > 0 ? j / ry : 0)); if (k) { spots.push([i, j, k]); sum += k; } }
  return make(img, (d) => {
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) for (const [i, j, k] of spots) {
      const q = (clamp(y + j, 0, h - 1) * w + clamp(x + i, 0, w - 1)) * 4; const t = k / sum;
      d[o] += data[q] * t; d[o + 1] += data[q + 1] * t; d[o + 2] += data[q + 2] * t; d[o + 3] += data[q + 3] * t;
    }
  });
}

const largest = (img, c) => { let m = 0; for (let i = c; i < img.data.length; i += 4) m = Math.max(m, img.data[i]); return m; };
/** As `round`, with a size of its own for each pixel: heights are read from a table made for the largest. */
function roundBySize(img, size, type) {
  const { width: w, height: h, data } = img;
  const [mx, my] = [largest(size, 0), largest(size, 1)];
  const shape = SHAPES[type];
  const [tw, th] = [Math.ceil(mx) + 1, Math.ceil(my) + 1];
  const table = new Float64Array(tw * th);
  for (let j = 0; j < th; j++) for (let i = 0; i < tw; i++) table[j * tw + i] = shape(Math.hypot(mx > 0 ? i / mx : 0, my > 0 ? j / my : 0));
  const places = (r, n, count, at, part) => { for (let i = 0; i <= n; i++) { const p = i ? Math.min(count - 1, ((i + 0.5) / (r + 1)) * count - 0.5) : 0; at[i] = Math.min(count - 2, Math.floor(p)); part[i] = p - at[i]; if (count < 2) { at[i] = 0; part[i] = 0; } } };
  const [ax, fx, ay, fy] = [new Int32Array(tw + 1), new Float64Array(tw + 1), new Int32Array(th + 1), new Float64Array(th + 1)];
  const read = (i, j) => table[Math.min(j, th - 1) * tw + Math.min(i, tw - 1)];
  let [lx, ly] = [-1, -1];
  let [nx, ny] = [0, 0];
  let k = new Float64Array(0);
  return make(img, (d) => {
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
      const [rx, ry] = [Math.max(0, size.data[o]), Math.max(0, size.data[o + 1])];
      if (rx !== lx || ry !== ly) {
        [lx, ly, nx, ny] = [rx, ry, Math.ceil(rx), Math.ceil(ry)];
        places(rx, nx, tw, ax, fx); places(ry, ny, th, ay, fy);
        if (k.length < (nx + 1) * (ny + 1)) k = new Float64Array((nx + 1) * (ny + 1));
        for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
          const [a, b, s, t] = [ax[i], ay[j], fx[i], fy[j]];
          k[j * (nx + 1) + i] = (read(a, b) * (1 - s) + (s ? read(a + 1, b) * s : 0)) * (1 - t) + (t ? (read(a, b + 1) * (1 - s) + (s ? read(a + 1, b + 1) * s : 0)) * t : 0);
        }
      }
      let [r, g, b, a, sum] = [0, 0, 0, 0, 0];
      for (let j = -ny; j <= ny; j++) {
        const row = (y + j < 0 ? 0 : y + j >= h ? h - 1 : y + j) * w; const at = Math.abs(j) * (nx + 1);
        for (let i = -nx; i <= nx; i++) {
          const t = k[at + Math.abs(i)];
          if (!t) continue;
          const q = (row + (x + i < 0 ? 0 : x + i >= w ? w - 1 : x + i)) * 4;
          r += data[q] * t; g += data[q + 1] * t; b += data[q + 2] * t; a += data[q + 3] * t; sum += t;
        }
      }
      d[o] = r / sum; d[o + 1] = g / sum; d[o + 2] = b / sum; d[o + 3] = a / sum;
    }
  });
}

/** The spot a lens makes of a point: a polygon of blades, more or less rounded, each colour as large as `shift` lets it be, with the shade of a mirror lens in the middle. */
export function bokehPicture({ flaps = 5, angle = 0, roundness = 0, hole = 0, shift = 0, size = 512 }) {
  const n = Math.max(3, Math.round(flaps));
  const part = (2 * Math.PI) / n;
  const [most, least] = [size / 2, Math.cos(part / 2)];
  const s = Math.abs(shift);
  const radii = [shift > 0 ? 1 - s : 1, 1 - s / 2, shift > 0 ? 1 : 1 - s].map((r) => r * most);
  const out = blank(size, size);
  for (let y = 0, o = 0; y < size; y++) for (let x = 0; x < size; x++, o += 4) {
    const [u, v] = [x + 0.5 - most, most - y - 0.5];
    const len = Math.hypot(u, v);
    const turn = Math.atan2(v, u) - Math.PI / 2 + angle;
    const side = len * Math.sin((((turn % part) + part) % part) - part / 2);
    for (let c = 0; c < 3; c++) { const r = radii[c]; const edge = Math.hypot(r * least, side) * (1 - roundness) + r * roundness; out.data[o + c] = clamp(edge - len) * (hole > 0 ? clamp(len - hole * edge) : 1); }
    out.data[o + 3] = (out.data[o] + out.data[o + 1] + out.data[o + 2]) / 3;
  }
  return out;
}
const heldRead = (img) => { const read = sampler(img, 'BILINEAR', null, true); const t = new Float64Array(4); return (u, v) => { read(u * img.width, v * img.height, t, 0); return t; }; };

/** Each pixel spread into the shape of a picture, `r` pixels each way. `where`: pixels below a half stay as they are. */
function bokehBlur(img, spot, r, where) {
  const { width: w, height: h, data } = img;
  const n = 2 * r + 1;
  const k = new Float64Array(n * n * 4);
  const sum = [0, 0, 0, 0];
  const read = spot ? heldRead(spot) : null;
  for (let j = 0, q = 0; j < n; j++) for (let i = 0; i < n; i++, q += 4) { const t = read ? read((n - i - 0.5) / n, (n - j - 0.5) / n) : [1, 1, 1, 1]; for (let c = 0; c < 4; c++) { k[q + c] = t[c]; sum[c] += t[c]; } }
  for (let q = 0; q < k.length; q++) k[q] = sum[q & 3] ? k[q] / sum[q & 3] : 0;
  return make(img, (d) => {
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
      if (where && where.data[o] <= 0.5) { for (let c = 0; c < 4; c++) d[o + c] = data[o + c]; continue; }
      let [a, b, e, f] = [0, 0, 0, 0];
      for (let j = -r, q = 0; j <= r; j++) { const row = (y + j < 0 ? 0 : y + j >= h ? h - 1 : y + j) * w; for (let i = -r; i <= r; i++, q += 4) { const s = (row + (x + i < 0 ? 0 : x + i >= w ? w - 1 : x + i)) * 4; a += data[s] * k[q]; b += data[s + 1] * k[q + 1]; e += data[s + 2] * k[q + 2]; f += data[s + 3] * k[q + 3]; } }
      d[o] = a; d[o + 1] = b; d[o + 2] = e; d[o + 3] = f;
    }
  });
}
/** The same with a size of its own for each pixel, in pixels: what is closer than both its own size and the other's is mixed in. */
function bokehBySize(img, spot, size, scale, where, most = Infinity) {
  const { width: w, height: h, data } = img;
  const near = Math.ceil(Math.min(most, Math.max(0, largest(size, 0) * scale)));
  const read = spot ? heldRead(spot) : () => [1, 1, 1, 1];
  const middle = [...read(0.5, 0.5)];
  return make(img, (d) => {
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
      const own = Math.max(0, size.data[o] * scale);
      if (where && where.data[o] <= 0.5) { for (let c = 0; c < 4; c++) d[o + c] = data[o + c]; continue; }
      const [sum, all] = [[0, 0, 0, 0], [...middle]];
      for (let c = 0; c < 4; c++) sum[c] = data[o + c] * middle[c];
      const r = Math.min(near, Math.ceil(own));
      for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
        if (!i && !j) continue;
        const s = (clamp(y + j, 0, h - 1) * w + clamp(x + i, 0, w - 1)) * 4;
        const reach = Math.min(own, Math.max(0, size.data[s] * scale));
        if (reach < 1 || Math.abs(i) > reach || Math.abs(j) > reach) continue;
        const t = read((reach + 0.5 - i) / (2 * reach + 1), (reach + 0.5 - j) / (2 * reach + 1));
        for (let c = 0; c < 4; c++) { sum[c] += data[s + c] * t[c]; all[c] += t[c]; }
      }
      for (let c = 0; c < 4; c++) d[o + c] = all[c] ? sum[c] / all[c] : 0;
    }
  });
}

const TILE = 32;
/** The fastest motion near each tile, backwards and forwards: that of any tile whose motion crosses it. */
function tilesOfMotion(speed, scale) {
  const { width: w, height: h, data } = speed;
  const [tw, th] = [Math.ceil(w / TILE), Math.ceil(h / TILE)];
  const most = [0, 1].map(() => Float64Array.from({ length: tw * th * 2 }, () => 0));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = ((h - 1 - y) * w + x) * 4; const t = (Math.floor(y / TILE) * tw + Math.floor(x / TILE)) * 2;
    for (const k of [0, 1]) { const [a, b] = [data[s + 2 * k], data[s + 2 * k + 1]]; const m = most[k]; if (a * a + b * b > m[t] * m[t] + m[t + 1] * m[t + 1]) { m[t] = a; m[t + 1] = b; } }
  }
  return most.map((m) => {
    const out = new Float64Array(m.length);
    for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
      const t = (y * tw + x) * 2;
      const [mx, my] = [m[t] * scale, m[t + 1] * scale];
      const len = Math.hypot(mx, my);
      const reach = (v) => Math.sign(v) * Math.ceil(Math.abs(v) / TILE);
      const [ex, ey] = [x + reach(mx), y + reach(my)];
      for (let j = Math.max(0, Math.min(y, ey)); j <= Math.min(th - 1, Math.max(y, ey)); j++) for (let i = Math.max(0, Math.min(x, ex)); i <= Math.min(tw - 1, Math.max(x, ex)); i++) {
        if (len && Math.abs(((i - x) * -my + (j - y) * mx) / len) >= Math.SQRT2) continue;
        const o = (j * tw + i) * 2;
        if (len && Math.ceil(len) >= Math.ceil(Math.hypot(out[o], out[o + 1]))) { out[o] = mx; out[o + 1] = my; }
      }
    }
    return { data: out, tw, th };
  });
}
/** Each pixel drawn out along the way it moves from the frame before (x, y) and to the frame after (z, w). */
function motionBlur(img, z, speed, samples, shutter) {
  const { width: w, height: h, data } = img;
  const scale = shutter / 2;
  const tiles = tilesOfMotion(speed, scale);
  const depth = isPicture(z) ? z.data : null;
  const [read, its, there] = [img, speed, depth ? z : null].map((p) => p && sampler(p, 'BILINEAR', null, true));
  const [t, q, e] = [new Float64Array(4), new Float64Array(4), new Float64Array(4)];
  const n = Math.max(1, Math.round(samples));
  return make(img, (d) => {
    const [fore, back] = [new Float64Array(4), new Float64Array(4)];
    for (let row = 0, o = 0; row < h; row++) for (let x = 0; x < w; x++, o += 4) {
      const y = h - 1 - row;
      const rand = dither(x, y);
      const shift = (rand * 2 - 1) * TILE * 0.25;
      fore.fill(0); back.fill(0);
      let [wf, wb, all] = [0, 0, 0];
      for (const k of [0, 2]) {
        const way = k ? 1 : -1;
        const [cx, cy] = [speed.data[o + k] * scale * way, speed.data[o + k + 1] * scale * way];
        const own = Math.hypot(cx, cy);
        const { data: m, tw, th } = tiles[k / 2];
        const near = (clamp(Math.floor((y + shift) / TILE), 0, th - 1) * tw + clamp(Math.floor((x + shift) / TILE), 0, tw - 1)) * 2;
        let [mx, my] = [m[near] * way, m[near + 1] * way];
        if (Math.hypot(mx, my) < own) { mx = cx; my = cy; }
        if (Math.hypot(mx, my) < 0.5) continue;
        for (let i = 0; i < n; i++) for (let part = 0; part < (own < 0.5 ? 1 : 2); part++) {
          const at = (i + rand) / n;
          const [dx, dy] = part ? [cx * at, cy * at] : [mx * at, my * at];
          const off = Math.hypot(dx, dy);
          const [px, py] = [x + 0.5 + dx, row + 0.5 - dy];
          its(px, py, q, 0);
          const far = Math.hypot(q[k], q[k + 1]) * scale;
          // What moves the other way did not come from here.
          if (far >= 0.5 && (q[k] * dx + q[k + 1] * dy) * way <= 0) continue;
          all++;
          if (depth) there(px, py, e, 0);
          const gap = depth ? (e[0] - depth[o]) * 100 : 0;
          const f = clamp(0.5 - gap) * clamp(far - off + 1);
          const b = clamp(0.5 + gap) * clamp(own - off + 1);
          read(px, py, t, 0);
          for (let c = 0; c < 4; c++) { fore[c] += t[c] * f; back[c] += t[c] * b; }
          wf += f; wb += b;
        }
      }
      const self = 1 / (200 * n);
      wb += self;
      const mix = clamp(wf / (all + 1));
      for (let c = 0; c < 4; c++) d[o + c] = (wf ? (fore[c] / wf) * mix : 0) + ((back[c] + data[o + c] * self) / wb) * (1 - mix);
    }
  });
}

const BLADES = { OCTAGON: 8, HEPTAGON: 7, HEXAGON: 6, PENTAGON: 5, SQUARE: 4, TRIANGLE: 3, CIRCLE: 3 };
/** The camera of a scene, or of the one at hand, with what it is sharp at. */
function cameraSeen(doc, scene) {
  const from = (doc && otherScene(doc, scene)) || doc;
  const camera = from?.objects?.find((o) => o.id === from.activeCamera);
  return camera && cameraData(from === doc ? doc : { ...doc, ...from }, camera);
}
/** How wide a point blurs in pixels, seen by a camera that is sharp somewhere else. */
function confusion(camera, fStop, { width, height }) {
  const focal = (camera?.lens ?? 50) / 1000;
  const focus = camera?.dofFocus ?? 10;
  const across = !camera || camera.fit === 'HORIZONTAL' || (camera.fit !== 'VERTICAL' && width > height);
  const perMetre = (across ? width / (camera?.sensor ?? 36) : height / (camera.sensorHeight ?? 24)) * 1000;
  const sharp = focus > focal ? (focal * focus) / (focus - focal) : focal;
  return (z) => Math.abs((sharp / (focus > 0 ? focus : 1)) * (focal / fStop) * ((focus - z) / z)) * perMetre * 0.5;
}

export function blurNodes() {
  const node = (bl, en, ko, inputs, outputs, run, extra = {}) => areaNode(en, ko, 'Blur', inputs, outputs, run, { bl, ...extra });
  return {
    CMP_BLUR: node('CompositorNodeBlur', 'Blur', '블러', [P('Image'), VEC2('Size', [0, 0, 0]), B('Extend Bounds'), B('Separable', 1)], IMAGE, (img, get, n) => {
      const size = get.any('Size');
      const type = n.values?.filter_type ?? 'GAUSS';
      if (isPicture(size)) {
        const room = get('Extend Bounds') > 0.5 ? [Math.ceil(largest(size, 0)), Math.ceil(largest(size, 1))] : [0, 0];
        return { Image: roundBySize(widened(img, ...room), widened(size, ...room, true), type) };
      }
      const [rx, ry] = [Math.max(0, size[0]), Math.max(0, size[1])];
      if (!rx && !ry) return { Image: img };
      const base = get('Extend Bounds') > 0.5 ? widened(img, Math.ceil(rx), Math.ceil(ry)) : img;
      return { Image: get('Separable') > 0.5 ? separable(base, rx, ry, type) : round(base, rx, ry, type) };
    }, { props: { filter_type: 'GAUSS' }, options: { filter_type: BLUR_TYPES } }),
    CMP_BOKEH_IMAGE: {
      en: 'Bokeh Image', ko: '보케 이미지', cat: 'Input', kinds: ['COMPOSITOR'], bl: 'CompositorNodeBokehImage', comp: 'OWN', outputs: IMAGE,
      inputs: [V('Flaps', 5, { whole: true }), V('Angle', 0, { angle: true }), V('Roundness', 0, { min: 0, max: 1 }), V('Catadioptric Size', 0, { min: 0, max: 1 }), V('Color Shift', 0, { min: -1, max: 1 })],
      run: (input) => { const one = (name, def) => { const x = input(name); return typeof x === 'number' ? x : def; }; return { Image: bokehPicture({ flaps: one('Flaps', 5), angle: one('Angle', 0), roundness: clamp(one('Roundness', 0)), hole: clamp(one('Catadioptric Size', 0)), shift: clamp(one('Color Shift', 0), -1, 1) }) }; },
    },
    CMP_BOKEH_BLUR: node('CompositorNodeBokehBlur', 'Bokeh Blur', '보케 블러', [P('Image', [0.8, 0.8, 0.8, 1]), P('Bokeh', [1, 1, 1, 1], { own: true }), V('Size', 1), V('Bounding box', 1), B('Extend Bounds')], IMAGE, (img, get) => {
      const spot = get.picture('Bokeh');
      const size = get.any('Size');
      const where = get.picture('Bounding box');
      const scale = Math.max(img.width, img.height) / 100;
      if (!where && get('Bounding box') <= 0.5) return { Image: img };
      const wide = (r) => (get('Extend Bounds') > 0.5 ? [widened(img, r, r), where && widened(where, r, r, true)] : [img, where]);
      if (isPicture(size)) { const r = Math.ceil(Math.max(0, largest(size, 0) * scale)); return { Image: bokehBySize(img, spot, size, scale, where, r) }; }
      const r = Math.max(0, Math.trunc(size * scale));
      const [base, mask] = wide(r);
      return { Image: r ? bokehBlur(base, spot, r, mask) : base };
    }),
    CMP_DEFOCUS: node('CompositorNodeDefocus', 'Defocus', '초점 흐림', [P('Image'), V('Z', 1)], IMAGE, (img, get, n, ctx) => {
      const v = { bokeh: 'CIRCLE', angle: 0, f_stop: 128, blur_max: 16, use_zbuffer: false, z_scale: 1, ...n.values };
      const z = get.any('Z');
      const wide = v.use_zbuffer ? confusion(cameraSeen(ctx.doc, v.scene), v.f_stop, img) : (x) => Math.abs(x * v.z_scale);
      const radius = (x) => { const r = Math.min(v.blur_max, wide(x)); return Number.isFinite(r) ? r : v.blur_max; };
      const size = isPicture(z) ? greyPicture(img.width, img.height, (x, y, o) => radius(z.data[o])) : filled(radius(z), img.width, img.height);
      const r = largest(size, 0);
      if (v.use_zbuffer && isPicture(z)) { const soft = separable(size, r, r); for (let i = 0; i < size.data.length; i++) size.data[i] = Math.min(size.data[i], soft.data[i] * (1 - 1e-6)); }
      if (r < 1) return { Image: img };
      return { Image: bokehBySize(img, bokehPicture({ flaps: BLADES[v.bokeh], angle: v.angle, roundness: v.bokeh === 'CIRCLE' ? 1 : 0, size: 2 * Math.ceil(v.blur_max) + 1 }), size, 1, null) };
    }, { props: { scene: '', bokeh: 'CIRCLE', angle: 0, f_stop: 128, blur_max: 16, use_zbuffer: false, z_scale: 1 }, options: { bokeh: Object.keys(BLADES) }, flags: ['use_zbuffer'],
      fields: { angle: { kind: 'angle', min: 0, max: Math.PI / 2 }, f_stop: { kind: 'float', min: 0, max: 128 }, blur_max: { kind: 'float', min: 0, max: 10000 }, z_scale: { kind: 'float', min: 0, max: 1000 } },
      shows: (n, key) => (key === 'f_stop' ? Boolean(n.values?.use_zbuffer) : key === 'z_scale' ? !n.values?.use_zbuffer : key !== 'angle' || n.values?.bokeh !== 'CIRCLE') }),
    CMP_VECTOR_BLUR: node('CompositorNodeVecBlur', 'Vector Blur', '벡터 블러', [P('Image'), V('Z', 0), N('Speed', [0, 0, 0, 0], { dims: 4 }), V('Samples', 32, { whole: true }), V('Shutter', 0.5)], IMAGE, (img, get) => ({ Image: motionBlur(img, get.any('Z'), get.picture('Speed') ?? filled(get('Speed'), img.width, img.height), get('Samples'), get('Shutter')) })),
  };
}
