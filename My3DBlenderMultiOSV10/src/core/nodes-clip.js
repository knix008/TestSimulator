// The compositor's nodes for footage: movie clips, masks, and what tracking knows about them.
//
// They read the document and the clip's pictures from the context: ctx.doc, ctx.frame (the scene's) and ctx.clipFrame(clip, n),
// which gives { width, height, rgba } or null and must already have the frame (see clipFramesFor). Places in a clip are scaled to
// the picture at hand, so a clip larger than the render still fits it.
import { frameThere } from './comp/footage.js';
import { clipCamera, distortImage } from './lensdist.js';
import { rasterizeMask } from './mask.js';
import { markerAt, moveImage, stabilizationAt, warpToCorners } from './tracktools.js';

const K = ['COMPOSITOR'];
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const lengthOf = (clip) => (clip.kind === 'IMAGES' ? clip.frames?.length ?? 0 : clip.length ?? 0);
const clipOf = (doc, id) => (doc?.clips ?? []).find((c) => c.id === id && c.kind !== 'SOUND') ?? (id ? null : (doc?.clips ?? []).find((c) => c.kind !== 'SOUND')) ?? null;
const frameIn = (clip, frame) => Math.max(0, Math.min(lengthOf(clip) - 1, Math.round(frame) - (clip.start ?? 1)));

/** The clip frames a document's compositor reads at its current frame: [[clip, n]…]. They are decoded before it runs. */
export function clipFramesFor(doc, graph = doc.compositor, out = []) {
  for (const node of graph?.nodes ?? []) {
    if (node.group?.graph) clipFramesFor(doc, node.group.graph, out);
    if (node.type === 'CMP_IMAGE' && node.values?.clip) {
      if (node.values.passes?.length) continue; // Its layers are read from the files.
      const clip = clipOf(doc, node.values.clip);
      const n = frameThere(node.values, doc.frame ?? 1);
      if (clip && n >= 1 && n <= lengthOf(clip)) out.push([clip, n - 1]);
      continue;
    }
    if (!/^CMP_(MOVIE_CLIP|KEYING_SCREEN)(_V1)?$/.test(node.type)) continue;
    const clip = clipOf(doc, node.values?.clip);
    if (clip && lengthOf(clip)) out.push([clip, frameIn(clip, doc.frame ?? 1)]);
  }
  return out;
}

const toLinear = ({ width, height, rgba, data: light }) => { const data = new Float32Array(width * height * 4); if (light) for (let i = 0; i < data.length; i++) data[i] = light[i] * (i % 4 < 3 ? light[i | 3] || 1 : 1); else for (let i = 0; i < data.length; i += 4) { const a = rgba[i + 3] / 255; for (let c = 0; c < 3; c++) data[i + c] = LINEAR[rgba[i + c]] * a; data[i + 3] = a; } return { width, height, data }; };
/** A picture at another size; made smaller, every source pixel counts. */
function fitPicture(img, width, height, fit) {
  if (fit === 'ORIGINAL' || (img.width === width && img.height === height)) return img;
  const [kx, ky] = [width / img.width, height / img.height];
  const k = fit === 'FIT' ? Math.min(kx, ky) : fit === 'FILL' ? Math.max(kx, ky) : null;
  const [sx, sy] = [k ?? kx, k ?? ky];
  const [ox, oy] = [(width - img.width * sx) / 2, (height - img.height * sy) / 2];
  const out = new Float32Array(width * height * 4);
  // Shares of the source's columns, or rows, in each of the result's.
  const shares = (n, size, s, o) => Array.from({ length: n }, (_, i) => {
    let [a, b] = [(i - o) / s, (i + 1 - o) / s];
    if (b <= 0 || a >= size) return [];
    if (b - a < 1) { const m = (a + b) / 2; a = m - 0.5; b = m + 0.5; }
    const list = [];
    for (let j = Math.floor(a); j < b; j++) { const w = (Math.min(b, j + 1) - Math.max(a, j)) / (b - a); if (w > 1e-9) list.push([Math.max(0, Math.min(size - 1, j)), w]); }
    return list;
  });
  const [cols, rows] = [shares(width, img.width, sx, ox), shares(height, img.height, sy, oy)];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4;
    for (const [j, v] of rows[y]) for (const [i, u] of cols[x]) { const s = (j * img.width + i) * 4; for (let c = 0; c < 4; c++) out[o + c] += img.data[s + c] * u * v; }
  }
  return { width, height, data: out };
}
const grey = (width, height, value) => { const data = new Float32Array(width * height * 4); for (let i = 0; i < value.length; i++) { data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = value[i]; data[i * 4 + 3] = 1; } return { width, height, data }; };

/** The colour under each marker at a frame, with its place: a clean screen is made of these. */
export function screenColours(clip, frame, picture, tracks) {
  const out = [];
  for (const t of tracks) {
    const p = markerAt(t, frame);
    if (!p) continue;
    const c = [0, 0, 0];
    let n = 0;
    for (let y = Math.floor(p[1]) - 2; y <= Math.floor(p[1]) + 2; y++) for (let x = Math.floor(p[0]) - 2; x <= Math.floor(p[0]) + 2; x++) {
      if (x < 0 || y < 0 || x >= picture.width || y >= picture.height) continue;
      n++;
      for (let k = 0; k < 3; k++) c[k] += LINEAR[picture.rgba[(y * picture.width + x) * 4 + k]];
    }
    if (n) out.push([p[0], p[1], ...c.map((v) => v / n)]);
  }
  return out;
}

export function clipNodes({ V, I, emptyImage }) {
  const sizeOf = (ctx, clip) => (ctx.render ? [ctx.render.width, ctx.render.height] : [clip?.width || 1, clip?.height || 1]);
  const frameOf = (ctx) => ctx.frame ?? ctx.doc?.frame ?? 1;
  const blurTimes = (node, frame) => { const n = Math.max(1, Math.min(64, Math.round(node.values.samples ?? 1))); const shutter = node.values.shutter ?? 0.5; return n === 1 ? [frame] : Array.from({ length: n }, (_, i) => frame + ((i + 0.5) / n - 0.5) * shutter * 2); };
  /** A picture moved by the clip's stabilization, at the picture's own size. */
  const hold = (img, clip, n, options) => {
    const { matrix: m } = stabilizationAt(clip, n);
    const [sx, sy] = [img.width / clip.width, img.height / clip.height];
    return moveImage(img, [m[0], (m[1] * sx) / sy, m[2] * sx, (m[3] * sy) / sx, m[4], m[5] * sy], options);
  };
  return {
    CMP_MOVIE_CLIP: {
      en: 'Movie Clip', ko: '무비 클립', cat: 'Input', kinds: K, inputs: [], outputs: [I('Image'), I('Alpha'), V('Offset X'), V('Offset Y'), V('Scale'), V('Angle')],
      props: { clip: '', fit: 'FIT' }, options: { fit: ['FIT', 'FILL', 'STRETCH', 'ORIGINAL'] },
      run: (input, node, ctx) => {
        const clip = clipOf(ctx.doc, node.values.clip);
        const nothing = { 'Offset X': 0, 'Offset Y': 0, Scale: 1, Angle: 0 };
        if (!clip) return { Image: emptyImage(), Alpha: emptyImage(), ...nothing };
        const n = frameIn(clip, frameOf(ctx));
        const [w, h] = sizeOf(ctx, clip);
        const picture = ctx.clipFrame?.(clip, n);
        const image = picture ? fitPicture(toLinear(picture), w, h, node.values.fit) : { width: w, height: h, data: new Float32Array(w * h * 4) };
        const still = clip.tracks?.length ? stabilizationAt(clip, n) : null;
        return {
          Image: image, Alpha: grey(image.width, image.height, Float32Array.from({ length: image.width * image.height }, (_, i) => image.data[i * 4 + 3])),
          ...(still ? { 'Offset X': (still.x * w) / clip.width, 'Offset Y': (still.y * h) / clip.height, Scale: still.scale, Angle: still.angle } : nothing),
        };
      },
    },
    CMP_MASK: {
      en: 'Mask', ko: '마스크', cat: 'Input', kinds: K, inputs: [], outputs: [I('Mask')], props: { mask: '', feather: 'FEATHER', samples: 1, shutter: 0.5 }, options: { feather: ['FEATHER', 'NO_FEATHER'] },
      run: (input, node, ctx) => {
        const masks = ctx.doc?.masks ?? [];
        const mask = masks.find((m) => m.id === node.values.mask) ?? (node.values.mask ? null : masks[0]);
        const [w, h] = sizeOf(ctx, null);
        const sum = new Float32Array(w * h);
        const times = mask ? blurTimes(node, frameOf(ctx)) : [];
        for (const f of times) { const one = rasterizeMask(mask, w, h, f, { clips: ctx.doc.clips, feather: node.values.feather !== 'NO_FEATHER' }).data; for (let i = 0; i < sum.length; i++) sum[i] += one[i] / times.length; }
        return { Mask: grey(w, h, sum) };
      },
    },
    CMP_STABILIZE: {
      en: 'Stabilize 2D', ko: '2D 안정화', cat: 'Transform', kinds: K, inputs: [I('Image')], outputs: [I('Image')], props: { clip: '', direction: 'STABILIZE', filter: 'BILINEAR' }, options: { direction: ['STABILIZE', 'INVERT'], filter: ['BILINEAR', 'NEAREST'] },
      run: (input, node, ctx) => {
        const img = input('Image') ?? emptyImage();
        const clip = clipOf(ctx.doc, node.values.clip);
        return { Image: clip?.tracks?.length ? hold(img, clip, frameIn(clip, frameOf(ctx)), { filter: node.values.filter, invert: node.values.direction === 'INVERT' }) : img };
      },
    },
    CMP_MOVIE_DISTORTION: {
      en: 'Movie Distortion', ko: '무비 왜곡', cat: 'Transform', kinds: K, inputs: [I('Image')], outputs: [I('Image')], props: { clip: '', direction: 'UNDISTORT' }, options: { direction: ['UNDISTORT', 'DISTORT'] },
      run: (input, node, ctx) => {
        const img = input('Image') ?? emptyImage();
        const clip = clipOf(ctx.doc, node.values.clip);
        return { Image: clip ? distortImage(img, clipCamera(clip), node.values.direction, clip) : img };
      },
    },
    CMP_PLANE_TRACK_DEFORM: {
      en: 'Plane Track Deform', ko: '평면 트랙 변형', cat: 'Transform', kinds: K, inputs: [I('Image')], outputs: [I('Image'), I('Plane')], props: { clip: '', plane: '', samples: 1, shutter: 0.5 },
      run: (input, node, ctx) => {
        const img = input('Image') ?? emptyImage();
        const clip = clipOf(ctx.doc, node.values.clip);
        const plane = (clip?.planes ?? []).find((p) => p.id === node.values.plane) ?? (node.values.plane ? null : clip?.planes?.[0]);
        const [w, h] = sizeOf(ctx, clip);
        const image = new Float32Array(w * h * 4);
        const cover = new Float32Array(w * h);
        const times = plane ? blurTimes(node, frameOf(ctx) - (clip.start ?? 1)) : [];
        for (const f of times) {
          const [a, b] = [plane.corners[Math.floor(f)], plane.corners[Math.ceil(f)]];
          if (!a && !b) continue;
          const k = f - Math.floor(f);
          const corners = (a ?? b).map((p, i) => [0, 1].map((c) => ((p[c] + ((b ?? a)[i][c] - p[c]) * k) * (c ? h : w)) / (c ? clip.height : clip.width)));
          const laid = warpToCorners(img, corners, w, h);
          for (let i = 0; i < image.length; i++) image[i] += laid.image.data[i] / times.length;
          for (let i = 0; i < cover.length; i++) cover[i] += laid.plane[i] / times.length;
        }
        return { Image: { width: w, height: h, data: image }, Plane: grey(w, h, cover) };
      },
    },
    // Where a track is, in pixels of the render from its middle, x right and y down: what the Transform node moves by.
    CMP_TRACK_POS: {
      en: 'Track Position', ko: '트랙 위치', cat: 'Input', kinds: K, inputs: [], outputs: [V('X'), V('Y'), I('Speed')], props: { clip: '', track: '', position: 'POSITION', frameRelative: 1 }, options: { position: ['POSITION', 'RELATIVE_START', 'RELATIVE_FRAME', 'ABSOLUTE_FRAME'] },
      run: (input, node, ctx) => {
        const clip = clipOf(ctx.doc, node.values.clip);
        const track = (clip?.tracks ?? []).find((t) => t.id === node.values.track || t.name === node.values.track) ?? (node.values.track ? null : clip?.tracks?.[0]);
        if (!track) return { X: 0, Y: 0, Speed: emptyImage() };
        const [w, h] = sizeOf(ctx, clip);
        const at = (f) => { const p = markerAt(track, f); return p && [(p[0] / clip.width - 0.5) * w, (p[1] / clip.height - 0.5) * h]; };
        const frames = Object.keys(track.points).map(Number).filter((f) => !track.off?.[f]).sort((a, b) => a - b);
        const near = (f) => at(f) ?? (frames.length ? at(frames.reduce((a, b) => (Math.abs(b - f) < Math.abs(a - f) ? b : a))) : [0, 0]);
        const n = frameIn(clip, frameOf(ctx));
        const mode = node.values.position;
        const other = Math.round(node.values.frameRelative ?? 1) - (clip.start ?? 1);
        const here = near(mode === 'ABSOLUTE_FRAME' ? other : n);
        const base = mode === 'RELATIVE_START' ? near(frames[0]) : mode === 'RELATIVE_FRAME' ? near(other) : [0, 0];
        const [p, a, b] = [near(n), near(n - 1), near(n + 1)];
        const data = new Float32Array(w * h * 4);
        for (let i = 0; i < data.length; i += 4) { data[i] = p[0] - a[0]; data[i + 1] = a[1] - p[1]; data[i + 2] = b[0] - p[0]; data[i + 3] = p[1] - b[1]; }
        return { X: here[0] - base[0], Y: here[1] - base[1], Speed: { width: w, height: h, data } };
      },
    },
    // An evenly lit screen made from the colours under the markers, to key an unevenly lit one against.
    CMP_KEYING_SCREEN: {
      en: 'Keying Screen', ko: '키잉 스크린', cat: 'Matte', kinds: K, inputs: [V('Smoothness', 0)], outputs: [I('Screen')], props: { clip: '' },
      run: (input, node, ctx) => {
        const clip = clipOf(ctx.doc, node.values.clip);
        const [w, h] = sizeOf(ctx, clip);
        const data = new Float32Array(w * h * 4);
        for (let i = 3; i < data.length; i += 4) data[i] = 1;
        const n = clip ? frameIn(clip, frameOf(ctx)) : 0;
        const picture = clip && ctx.clipFrame?.(clip, n);
        const spots = picture ? screenColours(clip, n, picture, clip.tracks.filter((t) => !t.hide)) : [];
        if (!spots.length) return { Screen: { width: w, height: h, data } };
        const soft = (Math.max(0, input('Smoothness')) * Math.hypot(clip.width, clip.height)) ** 2 + 1e-6;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const [px, py] = [((x + 0.5) * clip.width) / w, ((y + 0.5) * clip.height) / h];
          const o = (y * w + x) * 4;
          let sum = 0;
          for (const s of spots) { const k = 1 / ((s[0] - px) ** 2 + (s[1] - py) ** 2 + soft); sum += k; data[o] += s[2] * k; data[o + 1] += s[3] * k; data[o + 2] += s[4] * k; }
          for (let c = 0; c < 3; c++) data[o + c] /= sum;
        }
        return { Screen: { width: w, height: h, data } };
      },
    },
  };
}
