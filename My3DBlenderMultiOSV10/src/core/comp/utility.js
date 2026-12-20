// What a compositor tree asks about pictures and time, and the nodes that choose between pictures.
import { B, N, P, V, areaNode, clamp, greyPicture, isPicture, lumOf, make, pixelNode, uprightFrame, screen } from './kit.js';
import { curveTable } from './color.js';
import { smooth } from './smooth-edges.js';
import { VEC2, W } from './transform.js';

const IMAGE = [P('Image')];
const GREY = [0.8, 0.8, 0.8, 1];
const BLACK = [0, 0, 0, 1];
export const WIDE = [[-1, -1], [1, 1]];
const own = (en, ko, cat, bl, inputs, outputs, run, extra = {}) => ({ en, ko, cat, kinds: ['COMPOSITOR'], bl, comp: 'OWN', inputs, outputs, run, ...extra });

const TONES = { RED: (r) => r, GREEN: (r, g) => g, BLUE: (r, g, b) => b, LUMINANCE: lumOf, COMBINED_RGB: lumOf };
const SIDES = { X: (w) => [w, w], Y: (w, h) => [h, h], Greater: (w, h) => Array(2).fill(Math.max(w, h)), Smaller: (w, h) => Array(2).fill(Math.min(w, h)), Diagonal: (w, h) => Array(2).fill(Math.hypot(w, h)), PER_DIMENSION: (w, h) => [w, h] };

/** The nearer of two pictures, and how far away it is. */
function nearer(input, node, ctx) {
  const [a, za, b, zb] = ['Image A', 'Depth A', 'Image B', 'Depth B'].map((k) => input(k));
  const some = [a, za, b, zb].find(isPicture);
  const [veil, soft] = [input('Use Alpha') > 0.5, input('Anti-Alias') > 0.5];
  const { width: w, height: h } = some ?? screen(ctx);
  const colour = (v) => (isPicture(v) ? (o) => v.data.subarray(o, o + 4) : () => [v[0], v[1], v[2], v[3] ?? 1]);
  const depth = (v) => (isPicture(v) ? (o) => v.data[o] : () => v);
  const [ca, cb, da, db] = [colour(a), colour(b), depth(za), depth(zb)];
  const z = greyPicture(w, h, (x, y, o) => Math.min(da(o), db(o)));
  let front = greyPicture(w, h, (x, y, o) => Number(da(o) < db(o)));
  if (soft) front = smooth(front);
  const image = make(some ?? screen(ctx), (d) => {
    for (let o = 0; o < d.length; o += 4) {
      const [p, q, f] = [ca(o), cb(o), front.data[o]];
      // Through a front that lets light by, what is behind it shows.
      const alpha = p[3] * f + q[3] * (1 - f);
      const k = veil ? f * alpha + (1 - f) * (1 - alpha) : f;
      for (let i = 0; i < 4; i++) d[o + i] = p[i] * k + q[i] * (1 - k);
      if (veil) d[o + 3] = Math.max(p[3], q[3]);
    }
  });
  return { Image: image, Depth: z };
}

export function utilityNodes() {
  return {
    CMP_SPLIT: own('Split', '나누기', 'Utilities', 'CompositorNodeSplit', [V('Factor', 0.5, { min: 0, max: 1 }), P('Image', GREY), P('Image 2', GREY)], IMAGE, split, { comp: 'AREA', props: { axis: 'X' }, options: { axis: ['X', 'Y'] } }),
    CMP_SWITCH: own('Switch', '스위치', 'Utilities', 'CompositorNodeSwitch', [B('Check'), P('Off', GREY), P('On', GREY)], IMAGE, (input) => ({ Image: input(input('Check') > 0.5 ? 'On' : 'Off') })),
    CMP_SWITCH_VIEW: own('Switch View', '뷰 전환', 'Utilities', 'CompositorNodeSwitchView', [P('left', BLACK), P('right', BLACK)], IMAGE, (input, node, ctx) => ({ Image: input(ctx.view === 'right' ? 'right' : 'left') })),
    CMP_RELATIVE_TO_PIXEL: own('Relative To Pixel', '비율을 픽셀로', 'Utilities', 'CompositorNodeRelativeToPixel', [VEC2('Vector Value', [0, 0, 0]), V('Float Value', 0, { min: 0, max: 1 }), P('Image', GREY)], [V('Float Value'), VEC2('Vector Value', [0, 0, 0])], (input, node, ctx) => {
      const frame = uprightFrame(isPicture(input('Image')) ? input('Image') : screen(ctx));
      const how = node.values?.reference_dimension ?? 'X';
      if ((node.values?.data_type ?? 'FLOAT') === 'VECTOR') {
        const [v, size] = [input('Vector Value'), SIDES[how](frame.width, frame.height)];
        return { 'Vector Value': isPicture(v) ? make(v, (d) => { for (let o = 0; o < d.length; o += 4) { d[o] = v.data[o] * size[0]; d[o + 1] = v.data[o + 1] * size[1]; d[o + 3] = 1; } }) : [v[0] * size[0], v[1] * size[1], 0] };
      }
      const [x, size] = [input('Float Value'), SIDES[how === 'PER_DIMENSION' ? 'X' : how](frame.width, frame.height)[0]];
      return { 'Float Value': isPicture(x) ? greyPicture(x.width, x.height, (i, j, o) => x.data[o] * size) : x * size };
    }, { props: { data_type: 'FLOAT', reference_dimension: 'X' }, options: { data_type: ['FLOAT', 'VECTOR'], reference_dimension: ['PER_DIMENSION', 'X', 'Y', 'Greater', 'Smaller', 'Diagonal'] },
      sockets: (node, all) => { const name = (node.values?.data_type ?? 'FLOAT') === 'VECTOR' ? 'Vector Value' : 'Float Value'; return { inputs: all.inputs.filter((s) => s.name === name || s.name === 'Image'), outputs: all.outputs.filter((s) => s.name === name) }; } }),

    CMP_IMAGE_INFO: own('Image Info', '이미지 정보', 'Input', 'CompositorNodeImageInfo', [P('Image', GREY)], [VEC2('Dimensions'), VEC2('Resolution'), VEC2('Location'), V('Rotation'), VEC2('Scale')], (input) => {
      const img = input('Image');
      if (!isPicture(img)) return { Dimensions: [0, 0, 0], Resolution: [0, 0, 0], Location: [0, 0, 0], Rotation: 0, Scale: [0, 0, 0] };
      const m = img.place ?? [1, 0, 0, 0, 1, 0];
      const frame = uprightFrame(img);
      return { Dimensions: [frame.width, frame.height, 0], Resolution: [img.width, img.height, 0], Location: [m[2], m[5], 0], Rotation: Math.atan2(m[3], m[0]), Scale: [Math.hypot(m[0], m[3]), Math.hypot(m[1], m[4]), 0] };
    }),
    CMP_IMAGE_COORDINATES: areaNode('Image Coordinates', '이미지 좌표', 'Input', [P('Image', GREY)], [VEC2('Uniform'), VEC2('Normalized'), VEC2('Pixel')], (img) => {
      const { width: w, height: h } = img;
      const lay = (fill) => Object.assign(make(img, (d) => { for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) { fill(d, o, x, h - 1 - y); d[o + 3] = 1; } }), { solid: true }, img.place ? { place: img.place } : {});
      const half = Math.max(w, h) / 2;
      return { Uniform: lay((d, o, x, y) => { d[o] = (x + 0.5 - w / 2) / half; d[o + 1] = (y + 0.5 - h / 2) / half; }), Normalized: lay((d, o, x, y) => { d[o] = (x + 0.5) / w; d[o + 1] = (y + 0.5) / h; }), Pixel: lay((d, o, x, y) => { d[o] = x; d[o + 1] = y; }) };
    }, { bl: 'CompositorNodeImageCoordinates', comp: 'OWN', flat: () => ({ Uniform: [0, 0, 0], Normalized: [0, 0, 0], Pixel: [0, 0, 0] }) }),
    CMP_SCENE_TIME: own('Scene Time', '장면 시간', 'Input', 'CompositorNodeSceneTime', [], [V('Seconds'), V('Frame')], (input, node, ctx) => { const frame = ctx.frame ?? ctx.doc?.frame ?? 1; return { Seconds: frame / (ctx.doc?.fps || 24), Frame: frame }; }),
    CMP_TIME: own('Time Curve', '시간 커브', 'Input', 'CompositorNodeTime', [W('Start Frame', 1), W('End Frame', 250)], [V('Fac')], (input, node, ctx) => {
      const [from, to] = ['Start Frame', 'End Frame'].map((k) => { const x = input(k); return isPicture(x) ? (k[0] === 'S' ? 1 : 250) : Math.round(x); });
      const frame = ctx.frame ?? ctx.doc?.frame ?? 1;
      const x = frame <= from ? 0 : frame >= to ? 1 : (frame - from) / (to - from);
      return { Fac: clamp(curveTable(node.values?.curves?.C ?? [[0, 0], [1, 1]], 'HORIZONTAL')(x)) };
    }, { props: { curves: { C: [[0, 0], [1, 1]] } }, curve: ['C'] }),

    CMP_LEVELS: areaNode('Levels', '레벨', 'Utilities', [P('Image', BLACK)], [V('Mean'), V('Std Dev')], (img, get, node) => {
      const tone = TONES[node.values?.channel ?? 'COMBINED_RGB'] ?? lumOf;
      const { data: d } = img;
      let [sum, n] = [0, 0];
      for (let o = 0; o < d.length; o += 4) { sum += tone(d[o], d[o + 1], d[o + 2]); n++; }
      const mean = sum / n;
      let far = 0;
      for (let o = 0; o < d.length; o += 4) far += (tone(d[o], d[o + 1], d[o + 2]) - mean) ** 2;
      return { Mean: mean, 'Std Dev': Math.sqrt(far / n) };
    }, { bl: 'CompositorNodeLevels', props: { channel: 'COMBINED_RGB' }, options: { channel: ['COMBINED_RGB', 'RED', 'GREEN', 'BLUE', 'LUMINANCE'] }, flat: () => ({ Mean: 0, 'Std Dev': 0 }) }),
    CMP_NORMALIZE: areaNode('Normalize', '정규화', 'Utilities', [V('Value', 1)], [V('Value')], (img) => {
      const far = 1e4;
      let [lo, hi] = [1 + far, -1 - far];
      for (let o = 0; o < img.data.length; o += 4) { const x = img.data[o]; if (x > hi && x <= far) hi = x; if (x < lo && x >= -far) lo = x; }
      const k = hi === lo ? 0 : 1 / (hi - lo);
      return { Value: greyPicture(img.width, img.height, (x, y, o) => clamp((img.data[o] - lo) * k)) };
    }, { bl: 'CompositorNodeNormalize' }),
    CMP_Z_COMBINE: own('Z Combine', '깊이 합성', 'Color', 'CompositorNodeZcombine', [P('Image A'), V('Depth A', 1), P('Image B'), V('Depth B', 1), B('Use Alpha'), B('Anti-Alias', 1)], [P('Image'), V('Depth')], nearer, { comp: 'AREA' }),
    CMP_VECTOR_CURVES: pixelNode('Vector Curves', '벡터 커브', 'Vector', [N('Vector')], [N('Vector')], (node) => {
      const { curves = {}, extend = 'EXTRAPOLATED' } = node.values ?? {};
      const at = ['X', 'Y', 'Z'].map((k) => curveTable(curves[k] ?? WIDE, extend, -Infinity, Infinity, -1));
      return ([v], [o]) => { for (let i = 0; i < 3; i++) o[i] = at[i](v[i]); };
    }, { bl: 'CompositorNodeCurveVec', props: { curves: { X: WIDE, Y: WIDE, Z: WIDE }, extend: 'EXTRAPOLATED' }, options: { extend: ['EXTRAPOLATED', 'HORIZONTAL'] }, curve: ['X', 'Y', 'Z'], curveRange: [-1, 1] }),
  };
}

/** Which of two pictures shows at each side of a line. */
function split(input, node) {
  const [a, b, f] = [input('Image'), input('Image 2'), input('Factor')];
  const base = isPicture(a) ? a : isPicture(b) ? b : null;
  if (!base) return { Image: a };
  const { width: w, height: h } = base;
  const at = isPicture(f) ? 0.5 : f;
  const down = node.values?.axis === 'Y';
  return { Image: make(base, (d) => { for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) { const p = (down ? (h - 1 - y) >= at * h : x >= at * w) ? a : b; if (isPicture(p)) for (let i = 0; i < 4; i++) d[o + i] = p.data[o + i]; else { d[o] = p[0]; d[o + 1] = p[1]; d[o + 2] = p[2]; d[o + 3] = p[3] ?? 1; } } }) };
}
