// Painting on images: dabs in image space (the Image Editor) and on a mesh's surface through its UVs (Texture Paint).
// An image here is { width, height, rgba } with row 0 at the top, in sRGB bytes; `v` runs upward as in the UV editor.
import { triangulateFace, v3 } from './mesh.js';

export const PAINT_BLENDS = ['MIX', 'ADD', 'SUB', 'MUL', 'ERASE'];
export const PAINT_TOOLS = ['DRAW', 'SOFTEN', 'SMEAR', 'CLONE'];
export const LAYER_BLENDS = ['MIX', 'MULTIPLY', 'ADD', 'SUBTRACT', 'SCREEN', 'OVERLAY', 'DARKEN', 'LIGHTEN'];

export function createImageBuffer(width, height, color = [1, 1, 1, 1]) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  const c = color.map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255));
  for (let i = 0; i < rgba.length; i += 4) { rgba[i] = c[0]; rgba[i + 1] = c[1]; rgba[i + 2] = c[2]; rgba[i + 3] = c[3] ?? 255; }
  return { width, height, rgba };
}

/** One pixel of paint: `k` from 0 to 1. Colours are 0…1. */
function blendPixel(rgba, i, color, k, blend) {
  const c = [color[0] * 255, color[1] * 255, color[2] * 255];
  switch (blend) {
    case 'ADD': for (let a = 0; a < 3; a++) rgba[i + a] = rgba[i + a] + c[a] * k; break;
    case 'SUB': for (let a = 0; a < 3; a++) rgba[i + a] = rgba[i + a] - c[a] * k; break;
    case 'MUL': for (let a = 0; a < 3; a++) rgba[i + a] = rgba[i + a] * (1 - k) + (rgba[i + a] * c[a] * k) / 255; break;
    case 'ERASE': rgba[i + 3] = rgba[i + 3] * (1 - k); break;
    default: {
      // What is see-through has no colour of its own to mix in: on an empty layer paint keeps its colour up to its soft edge.
      const below = (rgba[i + 3] / 255) * (1 - k);
      const all = below + k;
      if (all <= 0) return;
      for (let a = 0; a < 3; a++) rgba[i + a] = (rgba[i + a] * below + c[a] * k) / all;
      rgba[i + 3] = all * 255;
    }
  }
}

/**
 * A picture laid under the brush, repeated over the plane: (x, y) → { color, k }. `mode` COLOR paints the picture's colours, MASK lets the
 * brush's own colour through where the picture is light. `size`: how wide one copy is, in the units of x and y (y runs down); `angle` in degrees.
 */
export function stencilOf(image, { mode = 'COLOR', size = 256, angle = 0, offset = [0, 0] } = {}) {
  const { width, height, rgba, data } = image;
  const turn = (angle * Math.PI) / 180;
  const [c, s, scale] = [Math.cos(turn), Math.sin(turn), width / Math.max(1e-9, size)];
  return (x, y) => {
    const [dx, dy] = [x - offset[0], y - offset[1]];
    const px = Math.floor((dx * c - dy * s) * scale);
    const py = Math.floor((dx * s + dy * c) * scale);
    const i = ((((py % height) + height) % height) * width + (((px % width) + width) % width)) * 4;
    const color = data ? [data[i], data[i + 1], data[i + 2]] : [rgba[i] / 255, rgba[i + 1] / 255, rgba[i + 2] / 255];
    const a = data ? data[i + 3] : rgba[i + 3] / 255;
    if (data && mode !== 'MASK') return { color, k: a, light: true };
    return mode === 'MASK' ? { color: null, k: Math.min(1, 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2]) * a } : { color, k: a };
  };
}

/** Whether a pixel lies inside a selection: a closed line of [u, v] points. */
export function selectionTest(polygon, width, height) {
  const pts = polygon.map(([u, v]) => [u * width, (1 - v) * height]);
  return (x, y) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) if ((pts[i][1] > y) !== (pts[j][1] > y) && x < ((pts[j][0] - pts[i][0]) * (y - pts[i][1])) / (pts[j][1] - pts[i][1]) + pts[i][0]) inside = !inside;
    return inside;
  };
}

const LAYER_MIX = {
  MIX: (d, s) => s, MULTIPLY: (d, s) => (d * s) / 255, ADD: (d, s) => Math.min(255, d + s), SUBTRACT: (d, s) => Math.max(0, d - s), SCREEN: (d, s) => 255 - ((255 - d) * (255 - s)) / 255,
  OVERLAY: (d, s) => (d < 127.5 ? (2 * d * s) / 255 : 255 - (2 * (255 - d) * (255 - s)) / 255), DARKEN: Math.min, LIGHTEN: Math.max,
};
/** Paint layers, bottom first ({ rgba, opacity, blend, hide }), put together into `out`; only inside `box` when one is given. */
export function flattenLayers(layers, out, box = null) {
  const { width, height, rgba } = out;
  const { x0, y0, x1, y1 } = box ?? { x0: 0, y0: 0, x1: width - 1, y1: height - 1 };
  const shown = layers.filter((l) => !l.hide && l.rgba);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const i = (y * width + x) * 4;
    let [r, g, b, a] = [0, 0, 0, 0];
    for (const l of shown) {
      const sa = (l.rgba[i + 3] / 255) * (l.opacity ?? 1);
      if (sa <= 0) continue;
      const mix = LAYER_MIX[l.blend] ?? LAYER_MIX.MIX;
      const na = sa + a * (1 - sa);
      // Where nothing lies below, a layer shows its own colour whatever its blending.
      const part = (d, s) => ((1 - sa) * a * d + sa * ((1 - a) * s + a * mix(d, s))) / na;
      [r, g, b, a] = [part(r, l.rgba[i]), part(g, l.rgba[i + 1]), part(b, l.rgba[i + 2]), na];
    }
    rgba[i] = r; rgba[i + 1] = g; rgba[i + 2] = b; rgba[i + 3] = a * 255;
  }
  return out;
}

const smooth = (t) => { const x = Math.max(0, Math.min(1, 1 - t)); return x * x * (3 - 2 * x); };

/** How much a mask lets through at a pixel: its red channel, at the same place in its own size. */
const maskAt = (mask, x, y, width, height) => {
  if (!mask) return 1;
  const mx = Math.min(mask.width - 1, Math.floor((x / width) * mask.width));
  const my = Math.min(mask.height - 1, Math.floor((y / height) * mask.height));
  return mask.rgba[(my * mask.width + mx) * 4] / 255;
};

/**
 * A round dab in image space at (u, v), `radius` in pixels. Returns the changed box, or null.
 * `tool`: DRAW lays colour; SOFTEN blurs what is there; SMEAR drags colour from where the last dab (`from`) was; CLONE copies from `offset` away (in UV).
 * A `mask` image holds back paint where it is dark, a `stencil` (stencilOf) colours or masks it, `inside` (selectionTest) keeps it within a selection.
 */
export function paintDabImage(image, u, v, { radius = 16, strength = 1, color = [1, 0, 0], blend = 'MIX', tool = 'DRAW', from = null, offset = [0, 0], mask = null, stencil = null, inside = null } = {}) {
  const { width, height, rgba } = image;
  const [cx, cy] = [u * width, (1 - v) * height];
  const [x0, x1] = [Math.max(0, Math.floor(cx - radius)), Math.min(width - 1, Math.ceil(cx + radius))];
  const [y0, y1] = [Math.max(0, Math.floor(cy - radius)), Math.min(height - 1, Math.ceil(cy + radius))];
  if (x0 > x1 || y0 > y1) return null;
  // Tools that read the picture read it as it was before this dab.
  const before = tool === 'DRAW' ? null : rgba.slice();
  const read = (px, py) => {
    const x = Math.max(0, Math.min(width - 1, Math.round(px)));
    const y = Math.max(0, Math.min(height - 1, Math.round(py)));
    const i = (y * width + x) * 4;
    return [before[i] / 255, before[i + 1] / 255, before[i + 2] / 255, before[i + 3] / 255];
  };
  const [dx, dy] = tool === 'SMEAR' && from ? [(from[0] - u) * width, (v - from[1]) * height] : tool === 'CLONE' ? [offset[0] * width, -offset[1] * height] : [0, 0];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    if (d >= radius || (inside && !inside(x + 0.5, y + 0.5))) continue;
    const under = stencil?.(x, y);
    let k = smooth(d / radius) * strength * maskAt(mask, x, y, width, height) * (under?.k ?? 1);
    if (!k) continue;
    let paint = under?.color ?? color;
    let how = blend;
    if (tool === 'SOFTEN') {
      const sum = [0, 0, 0, 0];
      for (let oy = -2; oy <= 2; oy++) for (let ox = -2; ox <= 2; ox++) { const c = read(x + ox, y + oy); for (let a = 0; a < 3; a++) sum[a] += c[a] * c[3]; sum[3] += c[3]; }
      if (!sum[3]) continue;
      paint = sum.slice(0, 3).map((c) => c / sum[3]);
      k *= sum[3] / 25;
      how = 'MIX';
    } else if (tool === 'SMEAR' || tool === 'CLONE') {
      paint = read(x + dx, y + dy);
      k *= paint[3];
      how = 'MIX';
    }
    blendPixel(rgba, (y * width + x) * 4, paint, k, how);
  }
  return { x0, y0, x1, y1 };
}

/**
 * A dab on the surface: every texel whose 3D point lies inside the brush sphere is painted, through the mesh's UVs. So the
 * paint crosses seams and islands by itself, and its size on the model does not depend on the UV layout.
 * `read(p)` gives what SOFTEN, SMEAR and CLONE copy, from anywhere on the surface (surfaceReader); `from`: where the last dab was;
 * `offset`: from what is painted to what is cloned. `stencil(p)` as in stencilOf, by the place on the surface. `box` grows to hold what changed.
 * Returns the number of texels painted.
 */
export function texturePaintDab(mesh, image, center, { radius = 0.5, strength = 1, color = [1, 0, 0], blend = 'MIX', normal = null, tool = 'DRAW', read = null, from = null, offset = [0, 0, 0], stencil = null, box = null } = {}) {
  if (!mesh.uvs) return 0;
  const drag = tool === 'SMEAR' && from ? v3.sub(from, center) : offset;
  const near = radius * 0.2;
  const taps = [[0, 0, 0], [near, 0, 0], [-near, 0, 0], [0, near, 0], [0, -near, 0], [0, 0, near], [0, 0, -near]];
  const { width, height, rgba } = image;
  // A texel shared by two triangles along a UV edge is painted once in a dab.
  const seen = new Set();
  let painted = 0;
  mesh.faces.forEach((face, f) => {
    const uv = mesh.uvs[f];
    if (!uv) return;
    for (const t of triangulateFace(mesh, face)) {
      const [a, b, c] = t.map((k) => mesh.verts[face[k]]);
      // Skip triangles the brush cannot reach (by their bounding sphere), and the far side of a thin object.
      const mid = v3.mul(v3.add(v3.add(a, b), c), 1 / 3);
      const reach = Math.max(v3.dist(mid, a), v3.dist(mid, b), v3.dist(mid, c));
      if (v3.dist(mid, center) > radius + reach) continue;
      if (normal && v3.dot(v3.cross(v3.sub(b, a), v3.sub(c, a)), normal) < 0) continue;
      const [ua, ub, uc] = t.map((k) => [uv[k][0] * width, (1 - uv[k][1]) * height]);
      const det = (ub[1] - uc[1]) * (ua[0] - uc[0]) + (uc[0] - ub[0]) * (ua[1] - uc[1]);
      if (Math.abs(det) < 1e-9) continue;
      const x0 = Math.max(0, Math.floor(Math.min(ua[0], ub[0], uc[0])));
      const x1 = Math.min(width - 1, Math.ceil(Math.max(ua[0], ub[0], uc[0])));
      const y0 = Math.max(0, Math.floor(Math.min(ua[1], ub[1], uc[1])));
      const y1 = Math.min(height - 1, Math.ceil(Math.max(ua[1], ub[1], uc[1])));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const [px, py] = [x + 0.5, y + 0.5];
        const l0 = ((ub[1] - uc[1]) * (px - uc[0]) + (uc[0] - ub[0]) * (py - uc[1])) / det;
        const l1 = ((uc[1] - ua[1]) * (px - uc[0]) + (ua[0] - uc[0]) * (py - uc[1])) / det;
        const l2 = 1 - l0 - l1;
        // A little outside the triangle: paint bleeds past UV borders so that filtering shows no gaps.
        if (l0 < -0.02 || l1 < -0.02 || l2 < -0.02) continue;
        const p = [a[0] * l0 + b[0] * l1 + c[0] * l2, a[1] * l0 + b[1] * l1 + c[1] * l2, a[2] * l0 + b[2] * l1 + c[2] * l2];
        const d = v3.dist(p, center);
        if (d >= radius) continue;
        const key = y * width + x;
        if (seen.has(key)) continue;
        seen.add(key);
        const under = stencil?.(p);
        let [paint, how] = [under?.color ?? color, blend];
        if (tool !== 'DRAW' && read) {
          how = 'MIX';
          if (tool === 'SOFTEN') { const c = taps.map((o) => read(v3.add(p, o))); paint = [0, 1, 2].map((n) => c.reduce((s, x) => s + x[n], 0) / c.length); } else paint = read(v3.add(p, drag));
        }
        blendPixel(rgba, key * 4, paint, smooth(d / radius) * strength * (under?.k ?? 1), how);
        if (box) { box.x0 = Math.min(box.x0 ?? x, x); box.x1 = Math.max(box.x1 ?? x, x); box.y0 = Math.min(box.y0 ?? y, y); box.y1 = Math.max(box.y1 ?? y, y); }
        painted++;
      }
    }
  });
  return painted;
}

/** The picture's colour at the place on a surface nearest to a point: `nearest` is surfaceIndex(mesh). The picture is read as it is at each call. */
export function surfaceReader(mesh, image, nearest) {
  return (p) => {
    const hit = nearest(p);
    const uv = mesh.uvs?.[hit.face];
    if (!uv) return [0, 0, 0];
    const at = [0, 1].map((k) => hit.corners.reduce((s, c, i) => s + uv[c][k] * hit.weights[i], 0));
    return samplePixel(image, at[0], at[1]).slice(0, 3);
  };
}

/** Fills the image with a colour. */
export function fillImage(image, color = [0, 0, 0, 1]) {
  const c = color.map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255));
  const { rgba } = image;
  for (let i = 0; i < rgba.length; i += 4) { rgba[i] = c[0]; rgba[i + 1] = c[1]; rgba[i + 2] = c[2]; rgba[i + 3] = c[3] ?? 255; }
  return image;
}

/** The colour under (u, v), 0…1 per channel. */
export function samplePixel(image, u, v) {
  const x = Math.max(0, Math.min(image.width - 1, Math.floor(u * image.width)));
  const y = Math.max(0, Math.min(image.height - 1, Math.floor((1 - v) * image.height)));
  const i = (y * image.width + x) * 4;
  return [image.rgba[i] / 255, image.rgba[i + 1] / 255, image.rgba[i + 2] / 255, image.rgba[i + 3] / 255];
}

// ─────────────── a plain PNG writer (for Node and for when no canvas is at hand)

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** PNG bytes, uncompressed ("stored" deflate blocks): valid everywhere, just larger than a compressed one. */
export function encodePNG({ width, height, rgba }) {
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  const blocks = Math.max(1, Math.ceil(raw.length / 65535));
  const z = new Uint8Array(2 + raw.length + blocks * 5 + 4);
  z[0] = 0x78; z[1] = 0x01;
  let o = 2;
  for (let b = 0; b < blocks; b++) {
    const start = b * 65535;
    const len = Math.min(65535, raw.length - start);
    z[o++] = b === blocks - 1 ? 1 : 0;
    z[o++] = len & 255; z[o++] = len >> 8; z[o++] = ~len & 255; z[o++] = (~len >> 8) & 255;
    z.set(raw.subarray(start, start + len), o);
    o += len;
  }
  let s1 = 1;
  let s2 = 0;
  for (const x of raw) { s1 = (s1 + x) % 65521; s2 = (s2 + s1) % 65521; }
  z[o++] = s2 >> 8; z[o++] = s2 & 255; z[o++] = s1 >> 8; z[o++] = s1 & 255;
  const chunk = (type, data) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = 6;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))];
  const png = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) { png.set(p, at); at += p.length; }
  return png;
}

export function encodePNGDataUrl(image) {
  const png = encodePNG(image);
  let text = '';
  for (let i = 0; i < png.length; i += 8192) text += String.fromCharCode(...png.subarray(i, i + 8192));
  return `data:image/png;base64,${btoa(text)}`;
}
