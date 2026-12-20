// The compositor's nodes that put a picture elsewhere: moved, turned, scaled, cut, mirrored, displaced and laid over other corners.
import { B, N, P, V, areaNode, blank, isPicture, make, moved, over, realize, sampler, uprightFrame, screen } from './kit.js';
import { ellipseSampler, gradients } from './ellipse.js';
import { smooth } from './smooth-edges.js';

const IMAGE = [P('Image')];
const FILTERS = ['NEAREST', 'BILINEAR', 'BICUBIC'];
const WRAPS = { NONE: null, XAXIS: [true, false], YAXIS: [false, true], BOTH: [true, true] };
export const VEC2 = (name, def, extra = {}) => N(name, def, { dims: 2, ...extra });
const A = (name, def = 0, extra = {}) => V(name, def, { angle: true, ...extra });
export const W = (name, def = 0, extra = {}) => V(name, def, { whole: true, ...extra });

const turn = (a) => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0];
const shift = (x, y) => [1, 0, x, 0, 1, y];
const grow = (x, y) => [x, 0, 0, 0, y, 0];
/** The picture as its own pixels, without the place it lies in. */
const bare = (img) => (img.place ? { width: img.width, height: img.height, data: img.data, ...(img.grey ? { grey: true } : {}) } : img);
const TYPED = { flat: (main, get, node) => ({ Image: main }) };

/** A picture scaled by another: around the middle, each pixel by what is said there. */
function scaleBy(img, sx, sy, mode) {
  const read = sampler(bare(img), mode);
  const [w, h] = [img.width, img.height];
  return make(img, (d) => {
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
      const [a, b] = [isPicture(sx) ? sx.data[o] : sx, isPicture(sy) ? sy.data[o] : sy];
      read(w / 2 + (x + 0.5 - w / 2) / (a || 1e-6), h / 2 + (y + 0.5 - h / 2) / (b || 1e-6), d, o);
    }
  });
}

/** The map that takes the unit square to four corners: [a, b, c, d, e, f, g, h, i], row by row. */
export function squareTo([x0, y0], [x1, y1], [x2, y2], [x3, y3]) {
  const [dx1, dx2, dx3] = [x1 - x2, x3 - x2, x0 - x1 + x2 - x3];
  const [dy1, dy2, dy3] = [y1 - y2, y3 - y2, y0 - y1 + y2 - y3];
  const det = dx1 * dy2 - dx2 * dy1;
  const g = det ? (dx3 * dy2 - dx2 * dy3) / det : 0;
  const h = det ? (dx1 * dy3 - dx3 * dy1) / det : 0;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h, 1];
}
export function inverse9([a, b, c, d, e, f, g, h, i]) {
  const [A0, B0, C0] = [e * i - f * h, f * g - d * i, d * h - e * g];
  const det = a * A0 + b * B0 + c * C0;
  if (!det) return null;
  return [A0, c * h - b * i, b * f - c * e, B0, a * i - c * g, c * d - a * f, C0, b * g - a * h, a * e - b * d].map((x) => x / det);
}

/** A picture put on a quadrilateral, its corners as shares of the frame, y up: lower left, lower right, upper right, upper left. Gives the picture and the place it covers. */
export function onCorners(img, corners, mode, { size = null, samples = [corners], sharp = false } = {}) {
  const { width: w, height: h } = size ?? img;
  const mask = blank(w, h);
  const out = blank(w, h);
  const part = 1 / samples.length;
  const px = new Float64Array(4);
  const ewa = mode === 'ANISOTROPIC' ? ellipseSampler(img, true, sharp) : null;
  const read = ewa ? null : sampler(img, mode, null, true);
  for (const four of samples) {
    const m = inverse9(squareTo(...four));
    if (!m) continue;
    for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
      const [u, v] = [(x + 0.5) / w, (h - y - 0.5) / h];
      const q = m[6] * u + m[7] * v + m[8];
      if (!q) continue;
      const [s, t] = [(m[0] * u + m[1] * v + m[2]) / q, (m[3] * u + m[4] * v + m[5]) / q];
      const inside = s >= 0 && t >= 0 && s <= 1 && t <= 1;
      if (inside) mask.data[o] += part;
      if (ewa) ewa(s, 1 - t, m[0] / q / w, -m[3] / q / w, m[1] / q / h, -m[4] / q / h, px, 0);
      else read(s * img.width, (1 - t) * img.height, px, 0);
      for (let c = 0; c < 4; c++) out.data[o + c] += px[c] * part;
    }
  }
  for (let i = 0; i < mask.data.length; i += 4) { mask.data[i + 1] = mask.data[i + 2] = mask.data[i]; mask.data[i + 3] = 1; }
  mask.grey = true;
  const plane = smooth(mask);
  for (let i = 0; i < out.data.length; i += 4) for (let c = 0; c < 4; c++) out.data[i + c] *= plane.data[i];
  return { Image: out, Plane: plane };
}

export function transformNodes() {
  const node = (bl, en, ko, inputs, outputs, run, extra = {}) => areaNode(en, ko, 'Transform', inputs, outputs, run, { bl, ...extra });
  const filterField = (key, def) => ({ props: { [key]: def }, options: { [key]: FILTERS } });
  const OWN = { own: true };
  return {
    CMP_TRANSLATE: node('CompositorNodeTranslate', 'Translate', '이동', [P('Image', undefined, OWN), V('X', 0), V('Y', 0)], IMAGE, (img, get, n) => {
      const v = n.values ?? {};
      return { Image: moved(img, shift(get('X'), get('Y')), v.interpolation ?? 'NEAREST', WRAPS[v.wrap_axis] ?? null) };
    }, { props: { interpolation: 'NEAREST', wrap_axis: 'NONE' }, options: { interpolation: FILTERS, wrap_axis: Object.keys(WRAPS) }, ...TYPED }),
    CMP_ROTATE: node('CompositorNodeRotate', 'Rotate', '회전', [P('Image', undefined, OWN), A('Angle')], IMAGE, (img, get, n) => ({ Image: moved(img, turn(get('Angle')), n.values?.filter_type ?? 'BILINEAR') }), filterField('filter_type', 'BILINEAR')),
    CMP_TRANSFORM: node('CompositorNodeTransform', 'Transform', '변형', [P('Image', undefined, OWN), V('X', 0), V('Y', 0), A('Angle'), V('Scale', 1)], IMAGE, (img, get, n) => ({ Image: moved(img, over(shift(get('X'), get('Y')), over(turn(get('Angle')), grow(get('Scale'), get('Scale')))), n.values?.filter_type ?? 'NEAREST') }), filterField('filter_type', 'NEAREST')),
    CMP_SCALE: node('CompositorNodeScale', 'Scale', '크기', [P('Image', undefined, OWN), V('X', 1, { rank: 1 }), V('Y', 1, { rank: 2 })], IMAGE, (img, get, n, ctx) => {
      const { space = 'RELATIVE', frame_method: how = 'STRETCH', interpolation = 'BILINEAR' } = n.values ?? {};
      const [x, y] = space === 'RELATIVE' ? [get.any('X'), get.any('Y')] : [get('X'), get('Y')];
      if (space === 'RELATIVE' || space === 'ABSOLUTE') {
        if (isPicture(x) || isPicture(y)) {
          const frame = uprightFrame(img);
          const base = realize(img, frame);
          const out = scaleBy(base, ...[x, y].map((s) => (isPicture(s) ? realize(s, frame) : s)), interpolation);
          if (frame.place) out.place = frame.place;
          return { Image: out };
        }
        return { Image: moved(img, space === 'RELATIVE' ? grow(x, y) : grow(x / img.width, y / img.height), interpolation) };
      }
      if (space === 'SCENE_SIZE') { const k = (ctx.doc?.render?.percent ?? 100) / 100; return { Image: moved(img, grow(k, k), interpolation) }; }
      const [kx, ky] = [screen(ctx).width / img.width, screen(ctx).height / img.height];
      const k = how === 'FIT' ? Math.min(kx, ky) : how === 'CROP' ? Math.max(kx, ky) : null;
      return { Image: moved(img, k === null ? grow(kx, ky) : grow(k, k), interpolation) };
    }, {
      props: { space: 'RELATIVE', frame_method: 'STRETCH', interpolation: 'BILINEAR' }, options: { space: ['RELATIVE', 'ABSOLUTE', 'SCENE_SIZE', 'RENDER_SIZE'], frame_method: ['STRETCH', 'FIT', 'CROP'], interpolation: FILTERS },
      shows: (n, key) => key !== 'frame_method' || n.values?.space === 'RENDER_SIZE',
      sockets: (n, all) => (['SCENE_SIZE', 'RENDER_SIZE'].includes(n.values?.space) ? { inputs: all.inputs.slice(0, 1), outputs: all.outputs } : all),
    }),
    CMP_CROP: node('CompositorNodeCrop', 'Crop', '자르기', [P('Image'), W('X'), W('Y'), W('Width', 1920), W('Height', 1080), B('Alpha Crop')], IMAGE, (img, get) => {
      const { width: w, height: h } = img;
      const hold = (x, a, b) => Math.max(a, Math.min(b, Math.round(x)));
      const x0 = hold(get('X'), 0, w - 1); const y0 = hold(get('Y'), 0, h - 1);
      const x1 = hold(x0 + Math.max(1, Math.round(get('Width'))), x0 + 1, w); const y1 = hold(y0 + Math.max(1, Math.round(get('Height'))), y0 + 1, h);
      const top = h - y1;
      if (get('Alpha Crop') > 0.5) return { Image: make(img, (d) => { for (let y = top; y < h - y0; y++) d.set(img.data.subarray((y * w + x0) * 4, (y * w + x1) * 4), (y * w + x0) * 4); }) };
      const out = blank(x1 - x0, y1 - y0);
      for (let y = 0; y < out.height; y++) out.data.set(img.data.subarray(((y + top) * w + x0) * 4, ((y + top) * w + x1) * 4), y * out.width * 4);
      // What stays goes to the middle.
      if (img.place) out.place = img.place;
      return { Image: out };
    }),
    CMP_FLIP: node('CompositorNodeFlip', 'Flip', '뒤집기', [P('Image'), B('Flip X'), B('Flip Y')], IMAGE, (img, get) => {
      const [fx, fy] = [get('Flip X') > 0.5, get('Flip Y') > 0.5];
      if (!fx && !fy) return { Image: img };
      const { width: w, height: h, data } = img;
      return { Image: make(img, (d) => { for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) { const s = ((fy ? h - 1 - y : y) * w + (fx ? w - 1 - x : x)) * 4; d[o] = data[s]; d[o + 1] = data[s + 1]; d[o + 2] = data[s + 2]; d[o + 3] = data[s + 3]; } }) };
    }),
    CMP_DISPLACE: node('CompositorNodeDisplace', 'Displace', '변위', [P('Image', undefined, { rank: 0 }), VEC2('Vector', [1, 1, 0], { rank: 1 }), V('X Scale', 0, { rank: 2 }), V('Y Scale', 0, { rank: 3 })], IMAGE, (img, get) => {
      const [vec, sx, sy] = ['Vector', 'X Scale', 'Y Scale'].map((k) => get.any(k));
      if (![vec, sx, sy].some(isPicture)) { const frame = { width: img.width, height: img.height, place: null }; return { Image: realize(moved(bare(img), shift(vec[0] * sx, vec[1] * sy), 'BILINEAR'), frame) }; }
      const { width: w, height: h } = img;
      const at = new Float64Array(w * h * 2);
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
        const [a, b] = isPicture(vec) ? [vec.data[i * 4], vec.data[i * 4 + 1]] : vec;
        at[i * 2] = (x + 0.5 - a * (isPicture(sx) ? sx.data[i * 4] : sx)) / w;
        at[i * 2 + 1] = (y + 0.5 + b * (isPicture(sy) ? sy.data[i * 4] : sy)) / h;
      }
      const ewa = ellipseSampler(img, false);
      return { Image: make(img, (d) => gradients(w, h, at, (i, u, v, ux, vx, uy, vy) => ewa(u, v, ux, vx, uy, vy, d, i * 4))) };
    }),
    CMP_MAP_UV: node('CompositorNodeMapUV', 'Map UV', 'UV 매핑', [P('Image', undefined, { own: true }), N('UV', [1, 0, 0], { rank: 0 })], IMAGE, (given, get, n) => {
      const img = realize(given, { ...uprightFrame(given), place: null });
      const uv = get.any('UV');
      const near = n.values?.filter_type === 'NEAREST';
      const read = near ? sampler(img, 'NEAREST') : ellipseSampler(img, false);
      if (!isPicture(uv)) { const px = [0, 0, 0, 0]; if (near) read(uv[0] * img.width, (1 - uv[1]) * img.height, px, 0); else read(uv[0], 1 - uv[1], 0, 0, 0, 0, px, 0); return { Image: px.map((x) => x * uv[2]) }; }
      const { width: w, height: h, data } = uv;
      return { Image: make(uv, (d) => {
        const at = new Float64Array(w * h * 2);
        for (let i = 0; i < w * h; i++) { at[i * 2] = data[i * 4]; at[i * 2 + 1] = 1 - data[i * 4 + 1]; }
        if (near) for (let i = 0; i < w * h; i++) read(at[i * 2] * img.width, at[i * 2 + 1] * img.height, d, i * 4);
        else gradients(w, h, at, (i, u, v, ux, vx, uy, vy) => { read(u, v, ux, vx, uy, vy, d, i * 4); });
        for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 4; c++) d[i + c] *= data[(i & ~3) + 2];
      }) };
    }, { props: { filter_type: 'ANISOTROPIC' }, options: { filter_type: ['NEAREST', 'ANISOTROPIC'] } }),
    CMP_CORNER_PIN: node('CompositorNodeCornerPin', 'Corner Pin', '모서리 고정', [P('Image'), VEC2('Upper Left', [0, 1, 0]), VEC2('Upper Right', [1, 1, 0]), VEC2('Lower Left', [0, 0, 0]), VEC2('Lower Right', [1, 0, 0])], [P('Image'), V('Plane')], (img, get, n) => onCorners(img, ['Lower Left', 'Lower Right', 'Upper Right', 'Upper Left'].map((k) => get(k)), n.values?.interpolation ?? 'ANISOTROPIC'),
      { props: { interpolation: 'ANISOTROPIC' }, options: { interpolation: [...FILTERS, 'ANISOTROPIC'] }, flat: (main) => ({ Image: main, Plane: 1 }) }),
  };
}
