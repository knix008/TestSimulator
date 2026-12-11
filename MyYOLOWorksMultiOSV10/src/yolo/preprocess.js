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
  const left = Math.round(dw - 0.1);
  const top = Math.round(dh - 0.1);
  return { kind: 'letterbox', r, w, h, left, top, srcW, srcH, dstW, dstH };
}

/** Shorter side to `size` (the longer one truncated, like torchvision Resize), centre crop size×size (classify). */
export function centerCropGeometry(srcW, srcH, dstW, dstH) {
  const short = Math.min(srcW, srcH);
  const size = Math.max(dstW, dstH);
  const w = srcW === short ? size : Math.trunc((size * srcW) / short);
  const h = srcH === short ? size : Math.trunc((size * srcH) / short);
  const r = w / srcW;
  return { kind: 'crop', r, w, h, left: -Math.round((w - dstW) / 2), top: -Math.round((h - dstH) / 2), srcW, srcH, dstW, dstH };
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
  if (!scratch || scratch.width !== dstW || scratch.height !== dstH) scratch = makeCanvas(dstW, dstH);
  const ctx = scratch.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = 'rgb(114,114,114)';
  ctx.fillRect(0, 0, dstW, dstH);
  ctx.drawImage(source, geometry.left, geometry.top, geometry.w, geometry.h);
  const pixels = ctx.getImageData(0, 0, dstW, dstH).data;
  return { data: rgbaToChw(pixels, dstW, dstH), geometry };
}

/** A point of the model's input → the picture. */
export const toSource = (g, x, y) => [(x - g.left) / g.r, (y - g.top) / g.r];
