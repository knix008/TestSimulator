// Picture adjustments (PowerPoint "Corrections / Color / Artistic Effects / Transparency",
// Keynote "Image" adjustments, Remove Background / Instant Alpha) as a pure pixel pipeline.
// DOM-free: works on { data: Uint8ClampedArray (RGBA), width, height } so it runs in the page,
// in a Web Worker and in Node tests. The editor bakes the result into a derived bitmap
// (element.picOut) so the editor, thumbnails, the show, image / PDF export and printing all
// draw exactly the same pixels. Architecture.md › Extension: pictures.

// ───────────────────────── tables ─────────────────────────
export const PIC_DEFAULTS = { sharpen: 0, brightness: 0, contrast: 0, saturation: 100, temperature: 6500, recolor: null, transparentColor: null, transparency: 0, artistic: null, alpha: [], bg: null, adjust: null };   // adjust: package designfile (Keynote Adjust Image)

export const ARTISTIC = [
  { id: 'marker', ko: '마커', en: 'Marker' },
  { id: 'pencilGrayscale', ko: '연필 회색조', en: 'Pencil Grayscale' },
  { id: 'pencilSketch', ko: '연필 스케치', en: 'Pencil Sketch' },
  { id: 'lineDrawing', ko: '선 그리기', en: 'Line Drawing' },
  { id: 'chalkSketch', ko: '분필 스케치', en: 'Chalk Sketch' },
  { id: 'paintStrokes', ko: '페인트 스트로크', en: 'Paint Strokes' },
  { id: 'paintBrush', ko: '그림 붓', en: 'Paint Brush' },
  { id: 'glowDiffused', ko: '광선 확산', en: 'Glow Diffused' },
  { id: 'blur', ko: '흐리게', en: 'Blur' },
  { id: 'lightScreen', ko: '밝은 스크린', en: 'Light Screen' },
  { id: 'watercolorSponge', ko: '수채화 스펀지', en: 'Watercolor Sponge' },
  { id: 'filmGrain', ko: '필름 입자', en: 'Film Grain' },
  { id: 'mosaicBubbles', ko: '모자이크 방울', en: 'Mosaic Bubbles' },
  { id: 'glass', ko: '유리', en: 'Glass' },
  { id: 'cement', ko: '시멘트', en: 'Cement' },
  { id: 'texturizer', ko: '질감 표현', en: 'Texturizer' },
  { id: 'crisscrossEtching', ko: '십자형 에칭', en: 'Crisscross Etching' },
  { id: 'pastelsSmooth', ko: '파스텔 부드럽게', en: 'Pastels Smooth' },
  { id: 'plasticWrap', ko: '비닐 랩', en: 'Plastic Wrap' },
  { id: 'cutout', ko: '잘라내기', en: 'Cutout' },
  { id: 'photocopy', ko: '복사', en: 'Photocopy' },
  { id: 'glowEdges', ko: '네온 효과', en: 'Glow Edges' },
];

/** PowerPoint's Corrections gallery: sharpen/soften row, then 5 × 5 brightness × contrast. */
export const SHARPEN_PRESETS = [-50, -25, 0, 25, 50];
export const BC_STEPS = [-40, -20, 0, 20, 40];
export const SATURATION_PRESETS = [0, 33, 66, 100, 133, 166, 200, 300, 400];
export const TEMPERATURE_PRESETS = [4700, 5300, 5900, 6500, 7200, 7800, 8800, 10000, 11200];

/** Recolor presets (theme-relative duotones resolved at render time). */
export function recolorPresets() {
  const out = [
    { id: 'none', recolor: null, ko: '다시 칠하지 않음', en: 'No Recolor' },
    { id: 'grayscale', recolor: { kind: 'grayscale' }, ko: '회색조', en: 'Grayscale' },
    { id: 'sepia', recolor: { kind: 'sepia' }, ko: '세피아', en: 'Sepia' },
    { id: 'washout', recolor: { kind: 'washout' }, ko: '희미하게', en: 'Washout' },
    { id: 'bw25', recolor: { kind: 'bw', level: 25 }, ko: '흑백: 25%', en: 'Black and White: 25%' },
    { id: 'bw50', recolor: { kind: 'bw', level: 50 }, ko: '흑백: 50%', en: 'Black and White: 50%' },
    { id: 'bw75', recolor: { kind: 'bw', level: 75 }, ko: '흑백: 75%', en: 'Black and White: 75%' },
  ];
  for (const tone of ['dark', 'light']) {
    for (const k of ['text', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6']) {
      const n = k === 'text' ? { ko: '텍스트 색', en: 'Text color' } : { ko: `강조 ${k.slice(6)}`, en: `Accent ${k.slice(6)}` };
      out.push({ id: `${k}-${tone}`, recolor: { kind: 'duotone', color: `theme:${k}`, tone }, ko: `${n.ko} ${tone === 'dark' ? '어둡게' : '밝게'}`, en: `${n.en} ${tone === 'dark' ? 'Dark' : 'Light'}` });
    }
  }
  return out;
}

// ───────────────────────── keys ─────────────────────────
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** The `pic` object with every default filled in. */
export function normPic(pic) {
  const p = { ...PIC_DEFAULTS, ...(pic || {}) };
  p.alpha = Array.isArray(p.alpha) ? p.alpha : [];
  return p;
}

/** True when the picture needs a derived bitmap. */
export function needsFx(e) {
  const p = e?.pic;
  if (!p || !e.media) return false;
  return (isNum(p.sharpen) && p.sharpen !== 0) || (isNum(p.brightness) && p.brightness !== 0) || (isNum(p.contrast) && p.contrast !== 0)
    || (isNum(p.saturation) && p.saturation !== 100) || (isNum(p.temperature) && p.temperature !== 6500) || !!p.recolor
    || !!p.transparentColor || (isNum(p.transparency) && p.transparency > 0) || !!p.artistic || (p.alpha && p.alpha.length > 0) || !!p.bg?.mask
    || hasAdjust(p.adjust);   // package designfile
}

/** Resolve a colour reference ('theme:accent1' or '#hex') with the theme's colours. */
export function resolveRef(c, colors) {
  if (typeof c !== 'string') return '#000000';
  if (c.startsWith('theme:')) return colors?.[c.slice(6)] || '#000000';
  return c;
}

/** Everything that changes the derived bitmap, as one string (theme colours resolved). */
export function picKey(e, colors) {
  if (!needsFx(e)) return '';
  const p = normPic(e.pic);
  const rc = p.recolor ? { ...p.recolor } : null;
  if (rc?.kind === 'duotone') { rc.c = duotoneColors(rc, colors); delete rc.color; }
  const parts = [e.media, p.sharpen, p.brightness, p.contrast, p.saturation, p.temperature, rc, p.transparentColor, p.transparency, p.artistic, p.alpha, p.bg?.mask || null, ...(hasAdjust(p.adjust) ? [p.adjust] : [])];   // adjust: package designfile
  return `v1|${JSON.stringify(parts)}`;
}

// ───────────────────────── colours ─────────────────────────
export function hexToRgb(h) {
  const s = String(h || '').replace('#', '');
  const v = s.length === 3 ? s.split('').map((c) => c + c).join('') : s.slice(0, 6);
  const n = parseInt(v || '0', 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const toHex2 = (v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
export const rgbToHex = (r, g, b) => `#${toHex2(r)}${toHex2(g)}${toHex2(b)}`;
const mixRgb = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Duotone ends [dark, light] as hex. */
export function duotoneColors(rc, colors) {
  if (rc.dark && rc.light) return [resolveRef(rc.dark, colors), resolveRef(rc.light, colors)];
  const c = hexToRgb(resolveRef(rc.color || 'theme:accent1', colors));
  if (rc.tone === 'light') return [rgbToHex(...c), rgbToHex(...mixRgb(c, [255, 255, 255], 0.85))];
  return [rgbToHex(...mixRgb(c, [0, 0, 0], 0.72)), rgbToHex(...c)];
}

/** Black-body white point (Tanner Helland approximation), 0..1. */
export function kelvinRgb(k) {
  const t = Math.max(1000, Math.min(40000, k)) / 100;
  let r, g, b;
  if (t <= 66) { r = 255; g = 99.4708025861 * Math.log(t) - 161.1195681661; }
  else { r = 329.698727446 * (t - 60) ** -0.1332047592; g = 288.1221695283 * (t - 60) ** -0.0755148492; }
  if (t >= 66) b = 255; else if (t <= 19) b = 0; else b = 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const c = (v) => Math.max(0, Math.min(255, v)) / 255;
  return [c(r), c(g), c(b)];
}
/** Channel gains for a colour temperature (PowerPoint: 4700 K cool … 11200 K warm). */
export function temperatureGains(k) {
  const ref = kelvinRgb(6500), w = kelvinRgb(13000 - k);   // mirrored: higher K → warmer look
  const g = [w[0] / ref[0], w[1] / ref[1], w[2] / ref[2]];
  const lum = 0.299 * g[0] + 0.587 * g[1] + 0.114 * g[2];
  return g.map((v) => v / lum);
}

/** CSS approximation used for the moment between an edit and its derived bitmap. */
export function approxCss(pic) {
  const p = normPic(pic);
  const f = [];
  if (p.brightness) f.push(`brightness(${100 + p.brightness}%)`);
  if (hasAdjust(p.adjust) && p.adjust.exposure) f.push(`brightness(${Math.round(100 * 2 ** (p.adjust.exposure / 50))}%)`);   // package designfile
  if (p.contrast) f.push(`contrast(${100 + p.contrast}%)`);
  if (p.saturation !== 100) f.push(`saturate(${p.saturation}%)`);
  if (p.recolor?.kind === 'grayscale' || p.recolor?.kind === 'bw' || p.recolor?.kind === 'duotone') f.push('grayscale(100%)');
  if (p.recolor?.kind === 'sepia') f.push('sepia(100%)');
  if (p.recolor?.kind === 'washout') f.push('contrast(30%) brightness(160%)');
  if (p.sharpen < 0) f.push(`blur(${(-p.sharpen / 50).toFixed(1)}px)`);
  if (p.artistic?.effect === 'blur') f.push(`blur(${Math.max(1, (p.artistic.amount ?? 50) / 10)}px)`);
  let s = f.length ? `filter:${f.join(' ')};` : '';
  if (p.transparency > 0) s += `opacity:${1 - p.transparency / 100};`;
  return s;
}

// ───────────────────────── helpers ─────────────────────────
export function makeImage(w, h, data) { return { width: w, height: h, data: data || new Uint8ClampedArray(w * h * 4) }; }
export function cloneImage(img) { return makeImage(img.width, img.height, new Uint8ClampedArray(img.data)); }

/** Deterministic random numbers (same picture → same grain in every renderer). */
export function prng(seed = 1) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function channels(img) {
  const n = img.width * img.height, d = img.data;
  const R = new Float32Array(n), G = new Float32Array(n), B = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) { R[i] = d[j]; G[i] = d[j + 1]; B[i] = d[j + 2]; }
  return [R, G, B];
}
function putChannels(img, R, G, B) {
  const n = img.width * img.height, d = img.data;
  for (let i = 0, j = 0; i < n; i++, j += 4) { d[j] = R[i]; d[j + 1] = G[i]; d[j + 2] = B[i]; }
}
export function luma(img) {
  const n = img.width * img.height, d = img.data, L = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) L[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
  return L;
}

/** One box blur pass (horizontal + vertical), edges clamped. */
function boxPass(src, dst, w, h, r) {
  if (r < 1) { dst.set(src); return; }
  const tmp = new Float32Array(src.length);
  const k = 1 / (2 * r + 1);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let acc = src[o] * (r + 1);
    for (let x = 1; x <= r; x++) acc += src[o + Math.min(x, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[o + x] = acc * k;
      acc += src[o + Math.min(x + r + 1, w - 1)] - src[o + Math.max(x - r, 0)];
    }
  }
  for (let x = 0; x < w; x++) {
    let acc = tmp[x] * (r + 1);
    for (let y = 1; y <= r; y++) acc += tmp[Math.min(y, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = acc * k;
      acc += tmp[Math.min(y + r + 1, h - 1) * w + x] - tmp[Math.max(y - r, 0) * w + x];
    }
  }
}
/** Gaussian blur approximated by three box passes. */
export function blurChannel(src, w, h, sigma) {
  const out = new Float32Array(src);
  if (!(sigma > 0.3)) return out;
  const wIdeal = Math.sqrt((12 * sigma * sigma) / 3 + 1);
  let wl = Math.floor(wIdeal); if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const m = Math.round((12 * sigma * sigma - 3 * wl * wl - 12 * wl - 9) / (-4 * wl - 4));
  const tmp = new Float32Array(src.length);
  let a = out, b = tmp;
  for (let i = 0; i < 3; i++) { boxPass(a, b, w, h, ((i < m ? wl : wu) - 1) / 2); [a, b] = [b, a]; }
  return a;
}
function blurRGB(img, sigma) {
  const [R, G, B] = channels(img);
  return [blurChannel(R, img.width, img.height, sigma), blurChannel(G, img.width, img.height, sigma), blurChannel(B, img.width, img.height, sigma)];
}
const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Sobel gradient of a channel → { mag, gx, gy }. */
export function sobel(L, w, h) {
  const n = w * h, mag = new Float32Array(n), gx = new Float32Array(n), gy = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1) * w, y1 = y * w, y2 = Math.min(h - 1, y + 1) * w;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - 1), x2 = Math.min(w - 1, x + 1);
      const a = L[y0 + x0], b = L[y0 + x], c = L[y0 + x2], d = L[y1 + x0], f = L[y1 + x2], g = L[y2 + x0], hh = L[y2 + x], i = L[y2 + x2];
      const sx = (c + 2 * f + i) - (a + 2 * d + g), sy = (g + 2 * hh + i) - (a + 2 * b + c);
      gx[y1 + x] = sx; gy[y1 + x] = sy; mag[y1 + x] = Math.sqrt(sx * sx + sy * sy);
    }
  }
  return { mag, gx, gy };
}

/** Kuwahara filter (summed-area tables): flat, painterly regions with kept edges. */
export function kuwahara(img, r) {
  const w = img.width, h = img.height, d = img.data, W = w + 1;
  const SR = new Float64Array(W * (h + 1)), SG = new Float64Array(W * (h + 1)), SB = new Float64Array(W * (h + 1)), SL = new Float64Array(W * (h + 1)), SQ = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let r0 = 0, g0 = 0, b0 = 0, l0 = 0, q0 = 0;
    for (let x = 0; x < w; x++) {
      const j = (y * w + x) * 4, l = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
      r0 += d[j]; g0 += d[j + 1]; b0 += d[j + 2]; l0 += l; q0 += l * l;
      const k = (y + 1) * W + x + 1, u = y * W + x + 1;
      SR[k] = SR[u] + r0; SG[k] = SG[u] + g0; SB[k] = SB[u] + b0; SL[k] = SL[u] + l0; SQ[k] = SQ[u] + q0;
    }
  }
  const out = makeImage(w, h);
  const o = out.data;
  const box = (S, x0, y0, x1, y1) => S[(y1 + 1) * W + x1 + 1] - S[y0 * W + x1 + 1] - S[(y1 + 1) * W + x0] + S[y0 * W + x0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let best = Infinity, br = 0, bg = 0, bb = 0;
      for (let q = 0; q < 4; q++) {
        const x0 = q & 1 ? x : Math.max(0, x - r), x1 = q & 1 ? Math.min(w - 1, x + r) : x;
        const y0 = q & 2 ? y : Math.max(0, y - r), y1 = q & 2 ? Math.min(h - 1, y + r) : y;
        const n = (x1 - x0 + 1) * (y1 - y0 + 1);
        const m = box(SL, x0, y0, x1, y1) / n;
        const v = box(SQ, x0, y0, x1, y1) / n - m * m;
        if (v < best) { best = v; br = box(SR, x0, y0, x1, y1) / n; bg = box(SG, x0, y0, x1, y1) / n; bb = box(SB, x0, y0, x1, y1) / n; }
      }
      const j = (y * w + x) * 4;
      o[j] = br; o[j + 1] = bg; o[j + 2] = bb; o[j + 3] = d[j + 3];
    }
  }
  return out;
}

/** Smooth value noise in 0..1 (cell size in px), deterministic. */
export function valueNoise(w, h, cell, seed = 7) {
  const rnd = prng(seed);
  const gw = Math.ceil(w / cell) + 2, gh = Math.ceil(h / cell) + 2;
  const grid = new Float32Array(gw * gh);
  for (let i = 0; i < grid.length; i++) grid[i] = rnd();
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = y / cell, iy = Math.floor(fy), ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
    for (let x = 0; x < w; x++) {
      const fx = x / cell, ix = Math.floor(fx), tx = fx - ix, sx = tx * tx * (3 - 2 * tx);
      const a = grid[iy * gw + ix], b = grid[iy * gw + ix + 1], c = grid[(iy + 1) * gw + ix], e = grid[(iy + 1) * gw + ix + 1];
      out[y * w + x] = (a + (b - a) * sx) * (1 - sy) + (c + (e - c) * sx) * sy;
    }
  }
  return out;
}

/** Bilinear sample of an RGBA image (x, y in px). */
function sampleRGBA(img, x, y, out) {
  const w = img.width, h = img.height, d = img.data;
  x = Math.max(0, Math.min(w - 1.001, x)); y = Math.max(0, Math.min(h - 1.001, y));
  const x0 = x | 0, y0 = y | 0, tx = x - x0, ty = y - y0;
  const i00 = (y0 * w + x0) * 4, i10 = i00 + 4, i01 = i00 + w * 4, i11 = i01 + 4;
  for (let c = 0; c < 4; c++) out[c] = (d[i00 + c] * (1 - tx) + d[i10 + c] * tx) * (1 - ty) + (d[i01 + c] * (1 - tx) + d[i11 + c] * tx) * ty;
  return out;
}

// ───────────────────────── corrections & colour ─────────────────────────
/** Sharpen (> 0, unsharp mask) or soften (< 0, blur), −100..100. */
export function applySharpen(img, amount) {
  if (!amount) return img;
  const u = Math.max(img.width, img.height) / 1000;
  const [R, G, B] = channels(img);
  const w = img.width, h = img.height;
  if (amount < 0) {
    const s = (-amount / 100) * 3.5 * Math.max(0.6, u);
    putChannels(img, blurChannel(R, w, h, s), blurChannel(G, w, h, s), blurChannel(B, w, h, s));
    return img;
  }
  const s = 1.2 * Math.max(0.7, u), k = (amount / 100) * 1.8;
  const bR = blurChannel(R, w, h, s), bG = blurChannel(G, w, h, s), bB = blurChannel(B, w, h, s);
  for (let i = 0; i < R.length; i++) { R[i] = clamp255(R[i] + (R[i] - bR[i]) * k); G[i] = clamp255(G[i] + (G[i] - bG[i]) * k); B[i] = clamp255(B[i] + (B[i] - bB[i]) * k); }
  putChannels(img, R, G, B);
  return img;
}

/** Brightness and contrast, −100..100 each (PowerPoint percentages). */
export function bcLut(brightness, contrast) {
  const lut = new Uint8ClampedArray(256);
  const b = (brightness || 0) / 100, c = Math.max(-1, Math.min(1, (contrast || 0) / 100));
  const f = c >= 0 ? 1 / Math.max(0.01, 1 - c * 0.98) : 1 + c;
  for (let v = 0; v < 256; v++) {
    let x = v / 255;
    x = b >= 0 ? x + (1 - x) * b : x * (1 + b);
    x = (x - 0.5) * f + 0.5;
    lut[v] = Math.round(Math.max(0, Math.min(1, x)) * 255);
  }
  return lut;
}

export function applyColor(img, p, colors) {
  const d = img.data, n = img.width * img.height;
  const lut = bcLut(p.brightness, p.contrast);
  const sat = (p.saturation ?? 100) / 100;
  const gains = p.temperature && p.temperature !== 6500 ? temperatureGains(p.temperature) : null;
  const rc = p.recolor;
  let duo = null;
  if (rc?.kind === 'duotone') duo = duotoneColors(rc, colors).map(hexToRgb);
  const bwT = rc?.kind === 'bw' ? ((rc.level ?? 50) / 100) * 255 : 0;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    let r = lut[d[j]], g = lut[d[j + 1]], b = lut[d[j + 2]];
    if (sat !== 1) { const L = 0.299 * r + 0.587 * g + 0.114 * b; r = L + (r - L) * sat; g = L + (g - L) * sat; b = L + (b - L) * sat; }
    if (gains) { r *= gains[0]; g *= gains[1]; b *= gains[2]; }
    if (rc) {
      const L = clamp255(0.299 * r + 0.587 * g + 0.114 * b);
      switch (rc.kind) {
        case 'grayscale': r = g = b = L; break;
        case 'sepia': { const r0 = r, g0 = g, b0 = b; r = 0.393 * r0 + 0.769 * g0 + 0.189 * b0; g = 0.349 * r0 + 0.686 * g0 + 0.168 * b0; b = 0.272 * r0 + 0.534 * g0 + 0.131 * b0; break; }
        case 'washout': r = 191 + clamp255(r) * 0.25; g = 191 + clamp255(g) * 0.25; b = 191 + clamp255(b) * 0.25; break;
        case 'bw': r = g = b = L > bwT ? 255 : 0; break;
        case 'duotone': { const t = L / 255; r = duo[0][0] + (duo[1][0] - duo[0][0]) * t; g = duo[0][1] + (duo[1][1] - duo[0][1]) * t; b = duo[0][2] + (duo[1][2] - duo[0][2]) * t; break; }
        default: break;
      }
    }
    d[j] = r; d[j + 1] = g; d[j + 2] = b;
  }
  return img;
}

// ───────────────────────── artistic effects ─────────────────────────
function posterize(img, levels) {
  const d = img.data, s = 255 / (levels - 1);
  for (let j = 0; j < d.length; j += 4) { d[j] = Math.round(d[j] / s) * s; d[j + 1] = Math.round(d[j + 1] / s) * s; d[j + 2] = Math.round(d[j + 2] / s) * s; }
  return img;
}
function grayOut(img, L) {
  const d = img.data;
  for (let i = 0, j = 0; i < L.length; i++, j += 4) { const v = clamp255(L[i]); d[j] = v; d[j + 1] = v; d[j + 2] = v; }
  return img;
}
function saturateIn(img, s) {
  const d = img.data;
  for (let j = 0; j < d.length; j += 4) { const L = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]; d[j] = L + (d[j] - L) * s; d[j + 1] = L + (d[j + 1] - L) * s; d[j + 2] = L + (d[j + 2] - L) * s; }
  return img;
}
/** Pencil: colour dodge of the luminance over its blurred negative. */
function sketchL(img, sigma) {
  const w = img.width, h = img.height, L = luma(img), inv = new Float32Array(L.length);
  for (let i = 0; i < L.length; i++) inv[i] = 255 - L[i];
  const bl = blurChannel(inv, w, h, sigma), out = new Float32Array(L.length);
  for (let i = 0; i < L.length; i++) out[i] = Math.min(255, (L[i] * 255) / Math.max(1, 255 - bl[i]));
  return out;
}

const ART = {
  marker(img, a, u) {
    const k = kuwahara(img, Math.max(1, Math.round((1.5 + a * 3) * u)));
    posterize(k, Math.round(9 - a * 4));
    saturateIn(k, 1.25);
    const { mag } = sobel(luma(k), k.width, k.height), d = k.data;
    for (let i = 0, j = 0; i < mag.length; i++, j += 4) { const e = 1 - 0.55 * smooth(30, 160, mag[i]); d[j] *= e; d[j + 1] *= e; d[j + 2] *= e; }
    return k;
  },
  pencilGrayscale(img, a, u) {
    const s = sketchL(img, (1 + a * 6) * u), rnd = prng(11);
    for (let i = 0; i < s.length; i++) { const v = s[i]; s[i] = 255 - (255 - v) * (1.2 + a * 0.6) + (rnd() - 0.5) * 10; }
    return grayOut(img, s);
  },
  pencilSketch(img, a, u) {
    const w = img.width, s = sketchL(img, (1.5 + a * 5) * u), L = luma(img), per = Math.max(3, Math.round(6 * u)), rnd = prng(13);
    for (let i = 0; i < s.length; i++) {
      const x = i % w, y = (i / w) | 0, dark = 1 - L[i] / 255;
      const hatch = ((x + y) % per) < 1 + dark * 1.5 && dark > 0.35 - a * 0.15 ? 60 * dark : 0;
      s[i] = Math.max(0, s[i] - hatch - (255 - s[i]) * a * 0.6 + (rnd() - 0.5) * 8);
    }
    return grayOut(img, s);
  },
  lineDrawing(img, a, u) {
    const w = img.width, h = img.height, L = blurChannel(luma(img), w, h, 1.1 * u), { mag } = sobel(L, w, h);
    const lo = 90 - a * 60, out = new Float32Array(L.length);
    for (let i = 0; i < out.length; i++) out[i] = 255 * (1 - smooth(lo, lo + 70, mag[i]));
    return grayOut(img, out);
  },
  chalkSketch(img, a, u) {
    const w = img.width, h = img.height, L = luma(img), { mag } = sobel(blurChannel(L, w, h, 1 * u), w, h), tex = valueNoise(w, h, Math.max(2, 3 * u), 5), d = img.data;
    for (let i = 0, j = 0; i < L.length; i++, j += 4) {
      const x = i % w, y = (i / w) | 0;
      const stroke = (((x - y) % Math.max(4, Math.round(7 * u))) < 2 ? 1 : 0.55) * (0.6 + 0.4 * tex[i]);
      const chalk = Math.min(1, smooth(25, 140, mag[i]) * (0.7 + a) + smooth(120, 255, L[i]) * stroke * 0.9);
      const base = [d[j] * 0.22 + 25, d[j + 1] * 0.22 + 28, d[j + 2] * 0.22 + 30];
      const lite = [215 + d[j] * 0.15, 215 + d[j + 1] * 0.15, 215 + d[j + 2] * 0.15];
      d[j] = base[0] + (lite[0] - base[0]) * chalk; d[j + 1] = base[1] + (lite[1] - base[1]) * chalk; d[j + 2] = base[2] + (lite[2] - base[2]) * chalk;
    }
    return img;
  },
  paintStrokes(img, a, u) {
    const w = img.width, h = img.height, src = kuwahara(img, Math.max(1, Math.round(2 * u))), { gx, gy } = sobel(blurChannel(luma(src), w, h, 2 * u), w, h);
    const len = Math.max(2, Math.round((3 + a * 9) * u)), out = makeImage(w, h), o = out.data, s = [0, 0, 0, 0];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, m = Math.hypot(gx[i], gy[i]) || 1;
      const dx = -gy[i] / m, dy = gx[i] / m;   // along the edges
      let r = 0, g = 0, b = 0;
      for (let k = -len; k <= len; k++) { sampleRGBA(src, x + dx * k, y + dy * k, s); r += s[0]; g += s[1]; b += s[2]; }
      const c = 2 * len + 1, j = i * 4;
      o[j] = r / c; o[j + 1] = g / c; o[j + 2] = b / c; o[j + 3] = img.data[j + 3];
    }
    return saturateIn(out, 1.15);
  },
  paintBrush(img, a, u) {
    const k = kuwahara(img, Math.max(2, Math.round((3 + a * 6) * u)));
    const tex = valueNoise(k.width, k.height, Math.max(2, 2.5 * u), 3), d = k.data;
    for (let i = 0, j = 0; i < tex.length; i++, j += 4) { const f = 0.9 + 0.2 * tex[i]; d[j] *= f; d[j + 1] *= f; d[j + 2] *= f; }
    return saturateIn(k, 1.1);
  },
  glowDiffused(img, a, u) {
    const w = img.width, h = img.height, [R, G, B] = blurRGB(img, (3 + a * 10) * u), d = img.data, rnd = prng(17);
    for (let i = 0, j = 0; i < R.length; i++, j += 4) {
      const L = (0.299 * R[i] + 0.587 * G[i] + 0.114 * B[i]) / 255, glow = smooth(0.35, 1, L) * (0.5 + a * 0.5);
      const n = (rnd() - 0.5) * 18 * a;
      for (let c = 0; c < 3; c++) { const v = d[j + c] * 0.85 + [R, G, B][c][i] * 0.15; d[j + c] = 255 - (255 - v) * (1 - glow) + n; }
    }
    return saturateIn(img, 0.85);
  },
  blur(img, a, u) {
    const s = (0.5 + a * 12) * u, [R, G, B] = blurRGB(img, s);
    putChannels(img, R, G, B);
    return img;
  },
  lightScreen(img, a, u) {
    const w = img.width, d = img.data, cell = Math.max(3, Math.round((4 + a * 6) * u));
    for (let i = 0, j = 0; j < d.length; i++, j += 4) {
      const x = i % w, y = (i / w) | 0, line = (x % cell === 0) || (y % cell === 0);
      const k = line ? 0.75 : 0.35;
      d[j] += (255 - d[j]) * k; d[j + 1] += (255 - d[j + 1]) * k; d[j + 2] += (255 - d[j + 2]) * k;
    }
    return img;
  },
  watercolorSponge(img, a, u) {
    const w = img.width, h = img.height, k = kuwahara(img, Math.max(1, Math.round((2 + a * 3) * u)));
    const tex = valueNoise(w, h, Math.max(2, 4 * u), 9), tex2 = valueNoise(w, h, Math.max(3, 11 * u), 21), { mag } = sobel(luma(k), w, h), d = k.data;
    for (let i = 0, j = 0; i < tex.length; i++, j += 4) {
      const f = 0.82 + 0.3 * tex[i] * tex2[i] + 0.1 * tex2[i], e = 1 - 0.35 * smooth(40, 180, mag[i]);
      d[j] = d[j] * f * e; d[j + 1] = d[j + 1] * f * e; d[j + 2] = d[j + 2] * f * e;
    }
    return saturateIn(k, 1.3);
  },
  filmGrain(img, a, u) {
    const rnd = prng(23), d = img.data, amp = 20 + a * 70;
    saturateIn(img, 0.75);
    for (let j = 0; j < d.length; j += 4) { const n = (rnd() + rnd() + rnd() - 1.5) * amp; d[j] += n; d[j + 1] += n; d[j + 2] += n; }
    return img;
  },
  mosaicBubbles(img, a, u) {
    const w = img.width, h = img.height, cell = Math.max(4, Math.round((6 + a * 18) * u)), d = img.data, out = makeImage(w, h), o = out.data;
    const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell), avg = new Float32Array(gw * gh * 3), cnt = new Float32Array(gw * gh);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const c = ((y / cell) | 0) * gw + ((x / cell) | 0), j = (y * w + x) * 4; avg[c * 3] += d[j]; avg[c * 3 + 1] += d[j + 1]; avg[c * 3 + 2] += d[j + 2]; cnt[c]++; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const cx = (x / cell) | 0, cy = (y / cell) | 0, c = cy * gw + cx, j = (y * w + x) * 4;
      const px = (x % cell) / cell - 0.5, py = (y % cell) / cell - 0.5, r = Math.hypot(px, py) * 2;
      const inside = 1 - smooth(0.86, 0.98, r), hi = Math.max(0, 1 - Math.hypot(px + 0.18, py + 0.18) * 4) * 0.5;
      for (let k = 0; k < 3; k++) {
        const m = avg[c * 3 + k] / cnt[c], bubble = (m * 0.6 + d[j + k] * 0.4) * (1 - 0.25 * r * r) + 255 * hi;
        o[j + k] = bubble * inside + m * 0.45 * (1 - inside);
      }
      o[j + 3] = d[j + 3];
    }
    return out;
  },
  glass(img, a, u) {
    const w = img.width, h = img.height, nx = valueNoise(w, h, Math.max(3, 9 * u), 31), ny = valueNoise(w, h, Math.max(3, 9 * u), 37);
    const amt = (2 + a * 10) * u, out = makeImage(w, h), o = out.data, s = [0, 0, 0, 0];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      sampleRGBA(img, x + (nx[i] - 0.5) * 2 * amt, y + (ny[i] - 0.5) * 2 * amt, s);
      o[i * 4] = s[0] * 0.92 + 20; o[i * 4 + 1] = s[1] * 0.92 + 22; o[i * 4 + 2] = s[2] * 0.92 + 26; o[i * 4 + 3] = img.data[i * 4 + 3];
    }
    return out;
  },
  cement(img, a, u) {
    const w = img.width, h = img.height, tex = valueNoise(w, h, Math.max(1.5, 1.8 * u), 41), coarse = valueNoise(w, h, Math.max(4, 14 * u), 43), d = img.data;
    saturateIn(img, 0.55 - a * 0.25);
    for (let i = 0, j = 0; i < tex.length; i++, j += 4) {
      const tR = tex[Math.min(w * h - 1, i + 1)], tD = tex[Math.min(w * h - 1, i + w)];
      const shade = 0.78 + (tex[i] - tR + tex[i] - tD) * (1.2 + a) * 4 + coarse[i] * 0.25;
      for (let c = 0; c < 3; c++) d[j + c] = (d[j + c] * 0.8 + 40) * shade;
    }
    return img;
  },
  texturizer(img, a, u) {
    const w = img.width, d = img.data, p = Math.max(3, 5 * u), k = 0.12 + a * 0.25;
    for (let i = 0, j = 0; j < d.length; i++, j += 4) {
      const x = i % w, y = (i / w) | 0;
      const cell = p * 2, par = (((x / cell) | 0) + ((y / cell) | 0)) % 2;   // basket weave: threads alternate per cell
      const weave = par ? Math.sin((y / p) * Math.PI * 2) : Math.sin((x / p) * Math.PI * 2);
      const f = 1 + weave * k * 0.5 - k * 0.15;
      d[j] *= f; d[j + 1] *= f; d[j + 2] *= f;
    }
    return img;
  },
  crisscrossEtching(img, a, u) {
    const w = img.width, L = luma(img), d = img.data, per = Math.max(3, Math.round((4 + a * 3) * u));
    for (let i = 0, j = 0; i < L.length; i++, j += 4) {
      const x = i % w, y = (i / w) | 0, v = L[i] / 255;
      let ink = 0;
      if (v < 0.8 && (x + y) % per === 0) ink = 1;
      if (v < 0.55 && (x - y + 10000 * per) % per === 0) ink = 1;
      if (v < 0.3 && (x % per === 0 || y % per === 0)) ink = 1;
      if (v < 0.12) ink = 1;
      const paper = 0.75 + 0.25 * v;
      for (let c = 0; c < 3; c++) { const tint = d[j + c] * 0.35 + 170 * paper; d[j + c] = ink ? tint * 0.25 : Math.min(255, tint + 40); }
    }
    return img;
  },
  pastelsSmooth(img, a, u) {
    const k = kuwahara(img, Math.max(2, Math.round((2 + a * 5) * u))), d = k.data, tex = valueNoise(k.width, k.height, Math.max(1.5, 2 * u), 47);
    for (let i = 0, j = 0; j < d.length; i++, j += 4) for (let c = 0; c < 3; c++) d[j + c] = (d[j + c] + (255 - d[j + c]) * (0.25 + a * 0.15)) * (0.94 + 0.08 * tex[i]);
    return saturateIn(k, 1.2);
  },
  plasticWrap(img, a, u) {
    const w = img.width, h = img.height, L = blurChannel(luma(img), w, h, (2 + a * 4) * u), { gx, gy } = sobel(L, w, h), d = img.data;
    for (let i = 0, j = 0; i < L.length; i++, j += 4) {
      const e = (-gx[i] - gy[i]) / 255, hi = Math.max(0, e) ** 1.4 * (0.8 + a * 1.6), sh = Math.max(0, -e) * 0.3;
      for (let c = 0; c < 3; c++) d[j + c] = d[j + c] * (0.82 - sh) + 255 * Math.min(1, hi);
    }
    return img;
  },
  cutout(img, a, u) {
    const k = kuwahara(img, Math.max(2, Math.round((2 + a * 4) * u)));
    return posterize(k, Math.max(2, Math.round(7 - a * 4)));
  },
  photocopy(img, a, u) {
    const w = img.width, h = img.height, L = luma(img), m = blurChannel(L, w, h, (4 + a * 6) * u), out = new Float32Array(L.length), rnd = prng(53);
    for (let i = 0; i < L.length; i++) { const dlt = L[i] - m[i] + 6 - a * 10; out[i] = 255 * smooth(-6, 4, dlt) * 0.92 + 18 + (rnd() - 0.5) * 6; }
    return grayOut(img, out);
  },
  glowEdges(img, a, u) {
    const w = img.width, h = img.height, [R, G, B] = blurRGB(img, 0.8 * u), d = img.data;
    const e = [sobel(R, w, h).mag, sobel(G, w, h).mag, sobel(B, w, h).mag], gain = 1.2 + a * 2.5;
    for (let i = 0, j = 0; i < R.length; i++, j += 4) for (let c = 0; c < 3; c++) d[j + c] = Math.min(255, e[c][i] * gain * 0.5);
    return img;
  },
};

export function applyArtistic(img, effect, amount = 50) {
  const fn = ART[effect];
  if (!fn) return img;
  const u = Math.max(0.25, Math.max(img.width, img.height) / 1000);
  return fn(img, Math.max(0, Math.min(100, amount)) / 100, u);
}

// ───────────────────────── transparency ─────────────────────────
/** Colour distance tolerance 0..100 → squared RGB distance. */
const tol2 = (t) => { const v = (Math.max(0, Math.min(100, t ?? 10)) / 100) * 255 * 1.2; return v * v; };

/** Alpha (0..1 kept) from the picture's own colours: Set Transparent Color and Instant Alpha. */
export function alphaFromColors(src, p) {
  const w = src.width, h = src.height, d = src.data, n = w * h;
  const keep = new Float32Array(n).fill(1);
  if (p.transparentColor) {
    const [r, g, b] = hexToRgb(p.transparentColor.color), T = tol2(p.transparentColor.tolerance ?? 8);
    for (let i = 0, j = 0; i < n; i++, j += 4) { const dr = d[j] - r, dg = d[j + 1] - g, db = d[j + 2] - b, q = dr * dr + dg * dg + db * db; if (q <= T) keep[i] = 0; else if (q <= T * 1.6) keep[i] = Math.min(keep[i], (q - T) / (T * 0.6)); }
  }
  for (const op of p.alpha || []) {
    const sx = Math.max(0, Math.min(w - 1, Math.round(op.x * (w - 1)))), sy = Math.max(0, Math.min(h - 1, Math.round(op.y * (h - 1))));
    const s = (sy * w + sx) * 4, r = d[s], g = d[s + 1], b = d[s + 2], T = tol2(op.tolerance ?? 20);
    const dist = (i) => { const j = i * 4, dr = d[j] - r, dg = d[j + 1] - g, db = d[j + 2] - b; return dr * dr + dg * dg + db * db; };
    if (op.contiguous === false) { for (let i = 0; i < n; i++) if (dist(i) <= T) keep[i] = 0; continue; }
    const seen = new Uint8Array(n), stack = new Int32Array(n);
    let sp = 0;
    stack[sp++] = sy * w + sx; seen[sy * w + sx] = 1;
    while (sp) {
      const i = stack[--sp];
      keep[i] = 0;
      const x = i % w, y = (i / w) | 0;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const q of nb) {
        if (q < 0 || seen[q]) continue;
        seen[q] = 1;
        const dq = dist(q);
        if (dq <= T) stack[sp++] = q;
        else if (dq <= T * 1.5) keep[q] = Math.min(keep[q], (dq - T) / (T * 0.5));   // soft rim
      }
    }
  }
  return keep;
}

/** Scale a single-channel mask (0..255) to w × h, bilinear, with a soft edge cleanup. */
export function scaleMask(mask, mw, mh, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.max(0, Math.min(mh - 1.001, ((y + 0.5) * mh) / h - 0.5)), y0 = fy | 0, ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.max(0, Math.min(mw - 1.001, ((x + 0.5) * mw) / w - 0.5)), x0 = fx | 0, tx = fx - x0;
      const i = y0 * mw + x0, a = mask[i], b = mask[Math.min(i + 1, mask.length - 1)], c = mask[Math.min(i + mw, mask.length - 1)], dd = mask[Math.min(i + mw + 1, mask.length - 1)];
      const v = ((a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + dd * tx) * ty) / 255;
      out[y * w + x] = smooth(0.25, 0.75, v);
    }
  }
  return out;
}

// ───────────────────────── the pipeline ─────────────────────────
/**
 * Apply every adjustment of `pic` to `img` (RGBA, modified / replaced) and return the result.
 * opts: { colors (theme colours), bgMask: { data: Uint8Array (0..255), width, height } | null }
 */
export function processImage(img, pic, opts = {}) {
  const p = normPic(pic);
  const src = (p.transparentColor || p.alpha.length) ? cloneImage(img) : null;
  let out = img;
  if (p.sharpen) out = applySharpen(out, p.sharpen);
  if (p.brightness || p.contrast || p.saturation !== 100 || p.temperature !== 6500 || p.recolor) out = applyColor(out, p, opts.colors);
  if (p.artistic?.effect) out = applyArtistic(out, p.artistic.effect, p.artistic.amount ?? 50);
  if (hasAdjust(p.adjust)) out = applyAdjust(out, p.adjust);   // package designfile: exposure, levels, highlights / shadows, tint, de-noise
  const n = out.width * out.height, d = out.data;
  const keep = src ? alphaFromColors(src, p) : null;
  const bg = opts.bgMask ? scaleMask(opts.bgMask.data, opts.bgMask.width, opts.bgMask.height, out.width, out.height) : null;
  const k = 1 - Math.max(0, Math.min(100, p.transparency || 0)) / 100;
  if (keep || bg || k < 1) {
    for (let i = 0; i < n; i++) {
      let a = k;
      if (keep) a *= keep[i];
      if (bg) a *= bg[i];
      d[i * 4 + 3] = Math.round(d[i * 4 + 3] * a);
    }
  }
  return out;
}

/** Does the result carry transparency (→ PNG) ? */
export function needsAlpha(pic, srcHasAlpha) {
  const p = normPic(pic);
  return !!(srcHasAlpha || p.transparentColor || p.alpha.length || p.bg?.mask || p.transparency > 0);
}

/** Largest side processed: artistic effects and background removal work on a smaller copy. */
export function workSide(pic) {
  const p = normPic(pic);
  return p.artistic ? 1600 : 2560;
}

// ───────────────────────── package designfile: Keynote Adjust Image ─────────────────────────
// pic.adjust = { exposure −100..100 (±2 stops), highlights / shadows −100..100, black / white
// (levels: input black and white points in % of the range), tint −100 (green) .. 100 (magenta),
// denoise 0..100 } — applied after the corrections / colour; Auto Enhance sets them from the histogram.
export const ADJUST_DEFAULTS = { exposure: 0, highlights: 0, shadows: 0, black: 0, white: 100, tint: 0, denoise: 0 };
export function hasAdjust(a) {
  if (!a || typeof a !== 'object') return false;
  return Object.entries(ADJUST_DEFAULTS).some(([k, v]) => isNum(a[k]) && a[k] !== v);
}
/** Tone curve (0..255 → 0..255) of exposure, levels, shadows and highlights. */
export function adjustLut(a) {
  const p = { ...ADJUST_DEFAULTS, ...(a || {}) };
  const lut = new Uint8ClampedArray(256);
  const gain = 2 ** (p.exposure / 50);
  const b0 = Math.max(0, Math.min(0.98, p.black / 100)), w0 = Math.max(b0 + 0.02, Math.min(1, p.white / 100));
  const s = p.shadows / 100, hl = p.highlights / 100;
  for (let v = 0; v < 256; v++) {
    let x = v / 255;
    x = (x - b0) / (w0 - b0);
    x = Math.max(0, Math.min(1, x)) * gain;
    x = Math.max(0, Math.min(1, x));
    x += s * 0.45 * x * (1 - x) ** 2 * 6.75;          // peaks at x = 1/3
    x += hl * 0.45 * x * x * (1 - x) * 6.75;          // peaks at x = 2/3
    lut[v] = Math.round(Math.max(0, Math.min(1, x)) * 255);
  }
  return lut;
}
/** Edge-preserving 3×3 smoothing (neighbours closer than a colour threshold), blended by `amount`. */
export function denoise(img, amount) {
  const k = Math.max(0, Math.min(100, amount)) / 100;
  if (!k) return img;
  const { width: w, height: h } = img;
  const s = img.data, out = new Uint8ClampedArray(s);
  const th = 12 + k * 60;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const o = (y * w + x) * 4;
    let r = 0, g = 0, b = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const q = ((y + dy) * w + x + dx) * 4;
      if (Math.abs(s[q] - s[o]) + Math.abs(s[q + 1] - s[o + 1]) + Math.abs(s[q + 2] - s[o + 2]) > th * 3) continue;
      r += s[q]; g += s[q + 1]; b += s[q + 2]; n++;
    }
    out[o] = s[o] + (r / n - s[o]) * k; out[o + 1] = s[o + 1] + (g / n - s[o + 1]) * k; out[o + 2] = s[o + 2] + (b / n - s[o + 2]) * k;
  }
  return makeImage(w, h, out);
}
export function applyAdjust(img, a) {
  const p = { ...ADJUST_DEFAULTS, ...(a || {}) };
  let out = p.denoise ? denoise(img, p.denoise) : img;
  const lut = adjustLut(p);
  const d = out.data, n = out.width * out.height;
  const tn = p.tint / 100;
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    let r = lut[d[j]], g = lut[d[j + 1]], b = lut[d[j + 2]];
    if (tn) { r = clamp255(r * (1 + tn * 0.12)); g = clamp255(g * (1 - tn * 0.15)); b = clamp255(b * (1 + tn * 0.12)); }
    d[j] = r; d[j + 1] = g; d[j + 2] = b;
  }
  return out;
}
/** Auto Enhance: levels from the 0.5 % / 99.5 % luminance percentiles, exposure towards a mid-grey
 *  mean, shadows / highlights recovery, a little denoise for dark pictures. */
export function autoEnhanceParams(img) {
  const d = img.data, n = img.width * img.height;
  const hist = new Uint32Array(256);
  let sum = 0;
  const step = Math.max(1, Math.floor(n / 200000));
  let m = 0;
  for (let i = 0; i < n; i += step) { const j = i * 4; const L = Math.round(0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]); hist[L]++; sum += L; m++; }
  const pct = (p) => { let acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= m * p) return v; } return 255; };
  const lo = pct(0.005), hi = pct(0.995);
  const mean = sum / Math.max(1, m);
  const black = Math.round(Math.min(30, (lo / 255) * 100));
  const white = Math.round(Math.max(70, (hi / 255) * 100));
  const stretched = ((mean / 255) - black / 100) / Math.max(0.05, (white - black) / 100);
  const exposure = Math.round(Math.max(-40, Math.min(40, Math.log2(0.48 / Math.max(0.05, stretched)) * 50 * 0.6)));
  const darkShare = hist.slice(0, 64).reduce((a, b) => a + b, 0) / Math.max(1, m);
  const brightShare = hist.slice(200).reduce((a, b) => a + b, 0) / Math.max(1, m);
  return { exposure, black, white, shadows: Math.round(Math.min(40, darkShare * 80)), highlights: Math.round(-Math.min(40, brightShare * 80)), tint: 0, denoise: mean < 70 ? 20 : 0 };
}
