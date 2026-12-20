// The compositor's nodes for footage: movie clips, masks, and what tracking knows about them. They read the document and the clip's pictures from
// the context: ctx.doc, ctx.frame and ctx.clipFrame(clip, n), which must have the frame already (see clipFramesFor in nodes-clip.js).
import { rasterizeMask } from '../mask.js';
import { clipCamera, distortPoint, undistortPoint } from '../lensdist.js';
import { trackingObject } from '../trackobjects.js';
import { markerAt, patternAt, stabilizationAt } from '../tracktools.js';
import { B, N, P, V, areaNode, back, greyPicture, isPicture, make, moved, sampler, screen } from './kit.js';
import { W, onCorners } from './transform.js';

const GREY = [0.8, 0.8, 0.8, 1];
export const LINEAR = Float32Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const FILTERS = ['NEAREST', 'BILINEAR', 'BICUBIC'];
const BLUR = [B('Motion Blur'), W('Motion Blur Samples', 16, { min: 1 }), V('Motion Blur Shutter', 0.5, { min: 0, max: 1 })];
const own = (bl, en, ko, cat, inputs, outputs, run, extra = {}) => ({ en, ko, cat, kinds: ['COMPOSITOR'], bl, comp: 'OWN', inputs, outputs, run, ...extra });

const lengthOf = (clip) => (clip.kind === 'IMAGES' ? clip.frames?.length ?? 0 : clip.length ?? 0);
const frameIn = (clip, frame) => Math.max(0, Math.min(Math.max(0, lengthOf(clip) - 1), Math.round(frame) - (clip.start ?? 1)));
const within = (clip, frame) => { const n = Math.round(frame) - (clip.start ?? 1); return n >= 0 && n < lengthOf(clip); };
/** The clip a node names; the first there is where it names none. */
export const clipOf = (doc, id) => { const clips = (doc?.clips ?? []).filter((c) => c.kind !== 'SOUND'); return id ? clips.find((c) => c.id === id) ?? null : clips[0] ?? null; };
export const frameOf = (ctx) => ctx.frame ?? ctx.doc?.frame ?? 1;
const number = (input, name, def) => { const x = input(name); return typeof x === 'number' ? x : def; };
/** The frame of a clip, counted from 1, an Image node shows: from its start on, again and again if it goes round. */
export function frameThere({ frame_start: start = 1, frame_duration: length = 100, frame_offset: offset = 0, use_cyclic: round = false, held = null }, frame) {
  if (held) return held.frame;
  const n = Math.round(frame) - start + 1;
  const there = round && length > 0 ? ((((n - 1) % length) + length) % length) + 1 : n;
  return there < 1 ? 0 : Math.min(there, length) + offset;
}
/** A clip's picture at a frame counted from 1, or null where it has none. */
export function pictureOf(ctx, id, n) {
  const clip = clipOf(ctx.doc, id);
  const frame = clip && n >= 1 && n <= lengthOf(clip) ? ctx.clipFrame?.(clip, n - 1) : null;
  return frame ? toLinear(frame) : null;
}
/** The moments a moving thing is looked at, from one shutter time before the frame to one after it. */
function moments(input, frame) {
  const n = Math.max(1, Math.min(64, Math.round(number(input, 'Motion Blur Samples', 16))));
  if (!(number(input, 'Motion Blur', 0) > 0.5) || n < 2) return [frame];
  const shutter = number(input, 'Motion Blur Shutter', 0.5);
  return Array.from({ length: n }, (_, i) => frame - shutter + (i * 2 * shutter) / n);
}
/** A decoded picture as light, its colours times its alpha: the numbers of its file where it has them. */
const toLinear = ({ width, height, rgba, data }) => make({ width, height }, (d) => { if (data) { d.set(data); for (let i = 0; i < d.length; i += 4) if (d[i + 3] !== 1) for (let c = 0; c < 3; c++) d[i + c] *= d[i + 3] || 1; } else for (let i = 0; i < d.length; i += 4) { const a = rgba[i + 3] / 255; for (let c = 0; c < 3; c++) d[i + c] = LINEAR[rgba[i + c]] * a; d[i + 3] = a; } });

/** A clip's matrix (pixels from its upper left corner, y down) as a way for a picture to lie, around its middle with y up. */
function placeOf([a, b, tx, c, d, ty], clip, img) {
  const [kx, ky] = [clip.width / img.width, clip.height / img.height];
  const [mx, my] = [clip.width / 2, clip.height / 2];
  return [a, (-b * ky) / kx, (a * mx + b * my + tx - mx) / kx, (-c * kx) / ky, d, -(c * mx + d * my + ty - my) / ky];
}

/** Where a track is at a frame, in shares of the clip with y up; the nearest frame that has it where this one has not. */
function trackPlace(clip, track, frame) {
  const frames = Object.keys(track.points).map(Number).sort((a, b) => a - b);
  const f = frames.length && frames.filter((x) => x <= frame).at(-1);
  const p = markerAt(track, frame) ?? markerAt(track, f ?? frames[0]) ?? markerAt(track, frames[0]);
  return p ? [p[0] / clip.width, 1 - p[1] / clip.height] : [0, 0];
}

/** The clip as the tracked thing a node names sees it: its own tracks and planes. The camera's when none is named. */
const seenBy = (clip, name) => clip && (trackingObject(clip, name)?.view ?? { ...clip, tracks: [], planes: [] });

/** The mean colour inside each track's pattern at a frame, as [x, y, r, g, b]: places in shares of the clip. */
function screenColours(clip, n, { width, height, data }) {
  const out = [];
  for (const track of clip.tracks ?? []) {
    const p = markerAt(track, n);
    if (!p || track.hide) continue;
    const quad = patternAt(track, n);
    const [xs, ys] = [0, 1].map((k) => quad.map((c) => p[k] + c[k]));
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)].map((v) => Math.floor(v));
    const sum = [0, 0, 0];
    let count = 0;
    for (let y = Math.max(0, y0); y < Math.min(height, y1); y++) for (let x = Math.max(0, x0); x < Math.min(width, x1); x++, count++) for (let c = 0; c < 3; c++) sum[c] += data[(y * width + x) * 4 + c];
    if (count) out.push([p[0] / clip.width, p[1] / clip.height, ...sum.map((v) => v / count)]);
  }
  return out;
}

export function footageNodes() {
  return {
    CMP_MOVIE_CLIP: own('CompositorNodeMovieClip', 'Movie Clip', '무비 클립', 'Input', [], [P('Image'), V('Alpha'), V('Offset X'), V('Offset Y'), V('Scale'), V('Angle')], (input, node, ctx) => {
      const clip = clipOf(ctx.doc, node.values.clip);
      const nothing = { Image: [0, 0, 0, 0], Alpha: 0, 'Offset X': 0, 'Offset Y': 0, Scale: 1, Angle: 0 };
      if (!clip) return nothing;
      const n = frameIn(clip, frameOf(ctx));
      const frame = within(clip, frameOf(ctx)) ? ctx.clipFrame?.(clip, n) : null;
      const image = frame ? toLinear(frame) : null;
      const still = clip.stabilization?.enabled === false || !clip.tracks?.length ? null : stabilizationAt(clip, n);
      return { ...nothing, ...(image ? { Image: image, Alpha: greyPicture(image.width, image.height, (x, y, o) => image.data[o + 3]) } : {}), ...(still ? { 'Offset X': still.x, 'Offset Y': -still.y, Scale: still.scale, Angle: -still.angle } : {}) };
    }, { props: { clip: '' } }),

    CMP_MASK: own('CompositorNodeMask', 'Mask', '마스크', 'Input', [W('Size X', 256, { min: 1 }), W('Size Y', 256, { min: 1 }), B('Feather', 1), ...BLUR], [V('Mask')], (input, node, ctx) => {
      const masks = ctx.doc?.masks ?? [];
      const mask = node.values.mask ? masks.find((m) => m.id === node.values.mask) : masks[0];
      const how = node.values.size_source ?? 'SCENE';
      const k = how === 'FIXED_SCENE' ? (ctx.doc?.render?.percent ?? 100) / 100 : 1;
      const [w, h] = how === 'SCENE' ? [screen(ctx).width, screen(ctx).height] : [number(input, 'Size X', 256), number(input, 'Size Y', 256)].map((x) => Math.max(1, Math.floor(Math.round(x) * k)));
      if (!mask) return { Mask: 0 };
      const sum = new Float32Array(w * h);
      const times = moments(input, frameOf(ctx));
      for (const f of times) { const { data } = rasterizeMask(mask, w, h, f, { clips: ctx.doc.clips, feather: number(input, 'Feather', 1) > 0.5 }); for (let i = 0; i < sum.length; i++) sum[i] += data[i] / times.length; }
      return { Mask: greyPicture(w, h, (x, y) => sum[y * w + x]) };
    }, { props: { mask: '', size_source: 'SCENE' }, options: { size_source: ['SCENE', 'FIXED', 'FIXED_SCENE'] }, sockets: (node, all) => ({ inputs: (node.values?.size_source ?? 'SCENE') === 'SCENE' ? all.inputs.slice(2) : all.inputs, outputs: all.outputs }) }),

    CMP_STABILIZE: own('CompositorNodeStabilize', 'Stabilize 2D', '2D 안정화', 'Transform', [P('Image', GREY), B('Invert')], [P('Image')], (input, node, ctx) => {
      const img = input('Image');
      const clip = clipOf(ctx.doc, node.values.clip);
      if (!isPicture(img) || !clip?.tracks?.length) return { Image: img };
      const m = placeOf(stabilizationAt(clip, frameIn(clip, frameOf(ctx))).matrix, clip, img);
      return { Image: moved(img, number(input, 'Invert', 0) > 0.5 ? back(m) ?? m : m, node.values.filter ?? 'BILINEAR') };
    }, { props: { clip: '', filter: 'BILINEAR' }, options: { filter: FILTERS } }),

    CMP_MOVIE_DISTORTION: areaNode('Movie Distortion', '무비 왜곡', 'Transform', [P('Image', GREY)], [P('Image')], (img, get, node, ctx) => {
      const clip = clipOf(ctx.doc, node.values.clip);
      if (!clip) return { Image: img };
      const camera = clipCamera(clip);
      const straighten = (node.values.direction ?? 'UNDISTORT') === 'UNDISTORT';
      const { width: w, height: h } = img;
      const [kx, ky] = [clip.width / w, clip.height / h];
      // Places in pixels of the picture from its lower left corner.
      const through = (how) => (x, y) => { const p = how(camera, clip.width, clip.height, [x * kx, (h - y) * ky]); return [p[0] / kx, h - p[1] / ky]; };
      const [from, to] = straighten ? [through(distortPoint), through(undistortPoint)] : [through(undistortPoint), through(distortPoint)];
      // The result holds all that the edges of the picture go to.
      const reach = [Infinity, -Infinity, Infinity, -Infinity];
      const edge = (x, y) => { const p = to(x + 0.5, y + 0.5); if (!x) reach[0] = Math.min(reach[0], p[0]); if (x === w) reach[1] = Math.max(reach[1], p[0] - w); if (!y) reach[2] = Math.min(reach[2], p[1]); if (y === h) reach[3] = Math.max(reach[3], p[1] - h); };
      for (let x = 0; x < w; x++) { edge(x, 0); edge(x, h); }
      for (let y = 0; y < h; y++) { edge(0, y); edge(w, y); }
      const [left, right, low, high] = reach.map((v) => (v > 0 ? Math.ceil(v) : Math.floor(v)));
      const size = { width: Math.max(1, w + right - left), height: Math.max(1, h + high - low), place: img.place };
      const read = sampler(img);
      return { Image: make(size, (d) => { for (let y = 0, o = 0; y < size.height; y++) for (let x = 0; x < size.width; x++, o += 4) { const p = from(x + 0.5 + left, size.height - y - 0.5 + low); read(p[0], h - p[1], d, o); } }) };
    }, { bl: 'CompositorNodeMovieDistortion', props: { clip: '', direction: 'UNDISTORT' }, options: { direction: ['UNDISTORT', 'DISTORT'] } }),

    CMP_PLANE_TRACK_DEFORM: own('CompositorNodePlaneTrackDeform', 'Plane Track Deform', '평면 트랙 변형', 'Transform', [P('Image', GREY), ...BLUR], [P('Image'), V('Plane')], (input, node, ctx) => {
      const img = input('Image');
      const clip = clipOf(ctx.doc, node.values.clip);
      const planes = seenBy(clip, node.values.object)?.planes ?? [];
      const plane = node.values.plane ? planes.find((p) => p.id === node.values.plane || p.name === node.values.plane) : planes[0];
      if (!isPicture(img) || !plane) return { Image: img, Plane: 1 };
      const [w, h] = [clip.width, clip.height];
      const samples = [];
      const times = moments(input, frameOf(ctx) - (clip.start ?? 1));
      const known = Object.keys(plane.corners).map(Number).sort((a, b) => a - b);
      for (const f of times) {
        const [p, q] = [plane.corners[Math.floor(f)] ?? plane.corners[known.filter((x) => x <= f).at(-1) ?? known[0]], plane.corners[Math.ceil(f)]];
        if (!p) continue;
        const k = q ? f - Math.floor(f) : 0;
        const corners = p.map((c, i) => [(c[0] + ((q?.[i][0] ?? c[0]) - c[0]) * k) / w, 1 - (c[1] + ((q?.[i][1] ?? c[1]) - c[1]) * k) / h]);
        samples.push([corners[3], corners[2], corners[1], corners[0]]);
      }
      return samples.length ? onCorners(img, null, 'ANISOTROPIC', { size: clip, samples, sharp: true }) : { Image: img, Plane: 1 };
    }, { props: { clip: '', object: '', plane: '' } }),

    // An evenly lit screen made from the colours under the markers, to key an unevenly lit one against.
    CMP_KEYING_SCREEN: own('CompositorNodeKeyingScreen', 'Keying Screen', '키잉 스크린', 'Keying', [V('Smoothness', 0, { min: 0, max: 1 })], [P('Screen')], (input, node, ctx) => {
      const clip = clipOf(ctx.doc, node.values.clip);
      const n = clip ? frameIn(clip, frameOf(ctx)) : 0;
      const frame = clip && ctx.clipFrame?.(clip, n);
      const spots = frame ? screenColours(seenBy(clip, node.values.object), n, toLinear(frame)) : [];
      if (!spots.length) return { Screen: [0, 0, 0, 0] };
      const sharp = 1 / (0.15 + 0.85 * number(input, 'Smoothness', 0)) ** 2;
      return { Screen: make(clip, (d, w, h) => {
        for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 4) {
          let sum = 0;
          for (const [px, py, r, g, b] of spots) { const k = Math.exp(-sharp * ((px - (x + 0.5) / w) ** 2 + (py - (y + 0.5) / h) ** 2)); sum += k; d[o] += r * k; d[o + 1] += g * k; d[o + 2] += b * k; }
          if (sum) for (let c = 0; c < 3; c++) d[o + c] /= sum;
          d[o + 3] = 1;
        }
      }) };
    }, { props: { clip: '', object: '' } }),

    CMP_TRACK_POS: own('CompositorNodeTrackPos', 'Track Position', '트랙 위치', 'Input', [], [V('X'), V('Y'), N('Speed', [0, 0, 0, 0], { dims: 4 })], (input, node, ctx) => {
      const clip = clipOf(ctx.doc, node.values.clip);
      const tracks = seenBy(clip, node.values.object)?.tracks ?? [];
      const track = node.values.track ? tracks.find((t) => t.id === node.values.track || t.name === node.values.track) : tracks[0];
      if (!track) return { X: 0, Y: 0, Speed: [0, 0, 0, 0] };
      const start = clip.start ?? 1;
      const n = Math.round(frameOf(ctx)) - start;
      const other = Math.round(node.values.frame_relative ?? 0);
      const mode = node.values.position ?? 'ABSOLUTE';
      const frames = Object.keys(track.points).map(Number).sort((a, b) => a - b);
      const at = (f) => { const p = trackPlace(clip, track, f); return [p[0] * clip.width, p[1] * clip.height]; };
      const base = mode === 'RELATIVE_START' ? at(frames[0]) : mode === 'RELATIVE_FRAME' ? at(other - start) : [0, 0];
      const now = mode === 'ABSOLUTE_FRAME' ? other - start : n;
      const [p, a, b] = [at(now), at(now - 1), at(now + 1)];
      return { X: p[0] - base[0], Y: p[1] - base[1], Speed: [a[0] - p[0], a[1] - p[1], p[0] - b[0], p[1] - b[1]] };
    }, { props: { clip: '', object: '', track: '', position: 'ABSOLUTE', frame_relative: 0 }, fields: { frame_relative: { kind: 'int' } }, shows: (node, key) => key !== 'frame_relative' || /FRAME/.test(node.values?.position), options: { position: ['ABSOLUTE', 'RELATIVE_START', 'RELATIVE_FRAME', 'ABSOLUTE_FRAME'] } }),
  };
}
