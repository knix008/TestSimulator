// Pictures → the model's input tensor, as Ultralytics prepares them:
//   detect / segment / pose / obb: "letterbox" — scaled to fit the input size, the rest filled with grey 114,
//                                  the picture centred; RGB, 0–1, channels first.
//   classify: the shorter side scaled to the input size, then the middle cut out; RGB, 0–1.
// The geometry is returned so the results can be mapped back onto the picture.

/** Where the picture lands inside the input: scale and padding (Ultralytics LetterBox, centred, scale-up allowed). */
export function letterboxGeometry(srcW, srcH, dstW, dstH) {
  const r = Math.min(dstH / srcH, dstW / srcW);
  const w = Math.round(srcW * r);
  const h = Math.round(srcH * r);
  const dw = (dstW - w) / 2;
  const dh = (dstH - h) / 2;
  const left = Math.round(dw - 0.1) || 0; // never -0
  const top = Math.round(dh - 0.1) || 0;
  return { kind: 'letterbox', r, w, h, left, top, srcW, srcH, dstW, dstH };
}

/** Shorter side to `size` (the longer one truncated, like torchvision Resize), centre crop size×size (classify). */
export function centerCropGeometry(srcW, srcH, dstW, dstH) {
  const short = Math.min(srcW, srcH);
  const size = Math.max(dstW, dstH);
  const w = srcW === short ? size : Math.trunc((size * srcW) / short);
  const h = srcH === short ? size : Math.trunc((size * srcH) / short);
  const r = w / srcW;
  return { kind: 'crop', r, w, h, left: -Math.round((w - dstW) / 2) || 0, top: -Math.round((h - dstH) / 2) || 0, srcW, srcH, dstW, dstH };
}

/**
 * Antialiased bilinear resize (a triangle filter that widens when shrinking, like PIL's BILINEAR, which
 * the classification preprocessing uses). RGBA in, RGBA out.
 */
export function resampleRgba(src, sw, sh, dw, dh) {
  const pass = (input, inW, inH, outW, outH, horizontal) => {
    const out = new Float32Array(outW * outH * 4);
    const inLen = horizontal ? inW : inH;
    const outLen = horizontal ? outW : outH;
    const scale = inLen / outLen;
    const support = Math.max(1, scale);
    for (let o = 0; o < outLen; o += 1) {
      const center = (o + 0.5) * scale;
      const lo = Math.max(0, Math.floor(center - support));
      const hi = Math.min(inLen, Math.ceil(center + support));
      const weights = [];
      let total = 0;
      for (let i = lo; i < hi; i += 1) {
        const w = Math.max(0, 1 - Math.abs((i + 0.5 - center) / support));
        weights.push(w);
        total += w;
      }
      const other = horizontal ? outH : outW;
      for (let k = 0; k < other; k += 1) {
        let r = 0; let g = 0; let b = 0; let a = 0;
        for (let i = lo; i < hi; i += 1) {
          const w = weights[i - lo];
          if (!w) continue;
          const p = horizontal ? (k * inW + i) * 4 : (i * inW + k) * 4;
          r += input[p] * w; g += input[p + 1] * w; b += input[p + 2] * w; a += input[p + 3] * w;
        }
        const q = horizontal ? (k * outW + o) * 4 : (o * outW + k) * 4;
        out[q] = r / total; out[q + 1] = g / total; out[q + 2] = b / total; out[q + 3] = a / total;
      }
    }
    return out;
  };
  const mid = pass(src, sw, sh, dw, sh, true);
  const fin = pass(mid, dw, sh, dw, dh, false);
  const out = new Uint8ClampedArray(dw * dh * 4);
  for (let i = 0; i < out.length; i += 1) out[i] = Math.round(fin[i]);
  return out;
}

/**
 * Bilinear resize exactly as OpenCV's INTER_LINEAR on 8-bit pictures (Ultralytics' letterbox):
 * half-pixel centres, edges clamped, 11-bit fixed-point weights and OpenCV's rounding. No antialiasing,
 * so a picture shrunk a lot reads only the four nearest pixels, like OpenCV. RGBA in, RGBA out.
 */
export function resizeLinear(src, sw, sh, dw, dh) {
  const axis = (inLen, outLen) => {
    const scale = inLen / outLen;
    const index = new Int32Array(outLen);
    const weight = new Int32Array(outLen * 2);
    for (let o = 0; o < outLen; o += 1) {
      let f = (o + 0.5) * scale - 0.5;
      let i = Math.floor(f);
      f -= i;
      if (i < 0) { i = 0; f = 0; }
      if (i >= inLen - 1) { i = inLen - 1; f = 0; }
      const w0 = Math.round((1 - f) * 2048);
      index[o] = i;
      weight[o * 2] = w0;
      weight[o * 2 + 1] = 2048 - w0;
    }
    return { index, weight };
  };
  const xs = axis(sw, dw);
  const ys = axis(sh, dh);
  // One row resized across (×2048), for the source rows the output needs.
  const rowCache = new Map();
  const row = (sy) => {
    let r = rowCache.get(sy);
    if (r) return r;
    r = new Int32Array(dw * 4);
    const base = sy * sw * 4;
    for (let x = 0; x < dw; x += 1) {
      const i = xs.index[x];
      const a = base + i * 4;
      const b = base + Math.min(sw - 1, i + 1) * 4;
      const w0 = xs.weight[x * 2];
      const w1 = xs.weight[x * 2 + 1];
      for (let c = 0; c < 4; c += 1) r[x * 4 + c] = src[a + c] * w0 + src[b + c] * w1;
    }
    if (rowCache.size > 4) rowCache.delete(rowCache.keys().next().value);
    rowCache.set(sy, r);
    return r;
  };
  const out = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y += 1) {
    const i = ys.index[y];
    const r0 = row(i);
    const r1 = row(Math.min(sh - 1, i + 1));
    const b0 = ys.weight[y * 2];
    const b1 = ys.weight[y * 2 + 1];
    const o = y * dw * 4;
    for (let k = 0; k < dw * 4; k += 1) out[o + k] = (((b0 * (r0[k] >> 4)) >> 16) + ((b1 * (r1[k] >> 4)) >> 16) + 2) >> 2;
  }
  return out;
}

/** RGBA pixels (dstW × dstH) → Float32 CHW 0–1 (float16 models get the same numbers; the engine converts). */
export function rgbaToChw(rgba, width, height) {
  const plane = width * height;
  const out = new Float32Array(plane * 3);
  for (let i = 0, p = 0; i < plane; i += 1, p += 4) {
    out[i] = rgba[p] / 255;
    out[i + plane] = rgba[p + 1] / 255;
    out[i + plane * 2] = rgba[p + 2] / 255;
  }
  return out;
}

const makeCanvas = (w, h) => {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};

let scratch = null;

/** Size of anything drawable (img, video, canvas, ImageBitmap, VideoFrame). */
export function sourceSize(source) {
  const w = source.naturalWidth || source.videoWidth || source.displayWidth || source.width;
  const h = source.naturalHeight || source.videoHeight || source.displayHeight || source.height;
  return { width: w, height: h };
}

/**
 * The input tensor data for a picture.
 * @param source  img / video / canvas / ImageBitmap
 * @param model   describeModel() result (imgsz, task)
 * @returns {{ data: Float32Array, geometry: object }}
 */
export function prepareInput(source, model) {
  const [dstH, dstW] = model.imgsz;
  const { width: srcW, height: srcH } = sourceSize(source);
  if (!srcW || !srcH) throw new Error('the picture has no size');
  if (model.task === 'classify') {
    const geometry = centerCropGeometry(srcW, srcH, dstW, dstH);
    // Read the picture at full size (at most 2048 px on the long side, enough for a 224 px input).
    const k = Math.min(1, 2048 / Math.max(srcW, srcH));
    const fw = Math.max(1, Math.round(srcW * k));
    const fh = Math.max(1, Math.round(srcH * k));
    const full = makeCanvas(fw, fh);
    const fctx = full.getContext('2d', { willReadFrequently: true });
    fctx.drawImage(source, 0, 0, fw, fh);
    const resized = resampleRgba(fctx.getImageData(0, 0, fw, fh).data, fw, fh, geometry.w, geometry.h);
    const crop = new Uint8ClampedArray(dstW * dstH * 4);
    for (let y = 0; y < dstH; y += 1) {
      const sy = y - geometry.top;
      if (sy < 0 || sy >= geometry.h) continue;
      const from = (sy * geometry.w - geometry.left) * 4;
      crop.set(resized.subarray(from, from + dstW * 4), y * dstW * 4);
    }
    return { data: rgbaToChw(crop, dstW, dstH), geometry };
  }
  const geometry = letterboxGeometry(srcW, srcH, dstW, dstH);
  // The picture's own pixels (huge ones first brought down to 8192 px by the browser), resized like OpenCV.
  const k = Math.min(1, 8192 / Math.max(srcW, srcH));
  const fw = Math.max(1, Math.round(srcW * k));
  const fh = Math.max(1, Math.round(srcH * k));
  if (!scratch || scratch.width !== fw || scratch.height !== fh) scratch = makeCanvas(fw, fh);
  const ctx = scratch.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, fw, fh);
  const resized = resizeLinear(ctx.getImageData(0, 0, fw, fh).data, fw, fh, geometry.w, geometry.h);
  const pixels = new Uint8ClampedArray(dstW * dstH * 4).fill(114);
  for (let y = 0; y < geometry.h; y += 1) {
    const ty = y + geometry.top;
    if (ty < 0 || ty >= dstH) continue;
    pixels.set(resized.subarray(y * geometry.w * 4, (y + 1) * geometry.w * 4), (ty * dstW + geometry.left) * 4);
  }
  return { data: rgbaToChw(pixels, dstW, dstH), geometry };
}

/** A point of the model's input → the picture. */
export const toSource = (g, x, y) => [(x - g.left) / g.r, (y - g.top) / g.r];
