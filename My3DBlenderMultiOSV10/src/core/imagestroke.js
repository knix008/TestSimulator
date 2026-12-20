// Painting pictures: on a mesh through its UVs (the brush is a disc on the screen, and every texel seen inside it is painted), and flat, in the
// Image Editor. A picture is { width, height, rgba } in sRGB bytes with row 0 at the top. How much paint a texel took in a stroke is kept
// apart from its colour, so that dabs of one stroke do not pile up unless they should. A picture in floating point comes with `linear` set: its `rgba`
// are then floats, light times 255, and nothing is cut off at 1. Brush colours are as a screen shows them and become light when they are laid on it.
import { curveTable, tableAt } from './brushes.js';
import { Stroke } from './brushengine.js';
import { blendTexel, fromLight, luminance, rampAt, toLight } from './paintcolor.js';

const DEG = Math.PI / 180;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** A paint colour seen through a texture: light times light. */
const tinted = (color, tone) => [fromLight(toLight(color[0]) * tone.r), fromLight(toLight(color[1]) * tone.g), fromLight(toLight(color[2]) * tone.b)];

/** A colour from how a screen shows it to light, or back; its alpha stays. */
const turned = (c, light) => { const by = light ? toLight : fromLight; return [by(c[0]), by(c[1]), by(c[2]), c[3]]; };
const turnIn = (c, light) => { const by = light ? toLight : fromLight; for (let k = 0; k < 3; k++) c[k] = by(c[k]); return c; };

/** What a stroke keeps for each picture it paints. */
class Canvas {
  constructor(image) {
    const n = image.width * image.height;
    Object.assign(this, { image, width: image.width, height: image.height, linear: Boolean(image.linear), rgba: image.rgba, was: image.rgba.slice(), paint: new Float32Array(n), colour: null, stamp: new Int32Array(n), box: null });
  }

  touch(x, y) {
    const b = this.box ??= { x0: x, y0: y, x1: x, y1: y };
    if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x;
    if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
  }

  /** The colour at (u, v), between texels; out: [r, g, b, a] 0 … 1. */
  read(u, v, out, rgba = this.rgba) {
    const { width, height } = this;
    const x = u * width - 0.5;
    const y = (1 - v) * height - 0.5;
    const [xi, yi] = [Math.floor(x), Math.floor(y)];
    const [fx, fy] = [x - xi, y - yi];
    out[0] = out[1] = out[2] = out[3] = 0;
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const w = (i ? fx : 1 - fx) * (j ? fy : 1 - fy);
      if (!w) continue;
      const at = ((((yi + j) % height) + height) % height * width + ((((xi + i) % width) + width) % width)) * 4;
      const a = rgba[at + 3] * w;
      out[0] += rgba[at] * a; out[1] += rgba[at + 1] * a; out[2] += rgba[at + 2] * a; out[3] += a;
    }
    if (out[3] > 0) { const k = 1 / (out[3] * 255); out[0] *= k; out[1] *= k; out[2] *= k; }
    out[3] /= 255;
    return out;
  }
}

/** Texels that some triangle of a mesh covers, so that paint bleeding past a seam does not spill over a neighbour. */
function coverage(live, canvas, slots) {
  const { width, height } = canvas;
  const out = new Uint8Array(width * height);
  const { uv } = live;
  for (let t = 0; t < live.triCount; t++) {
    if (slots && !slots(t)) continue;
    const o = t * 6;
    raster(uv[o] * width, (1 - uv[o + 1]) * height, uv[o + 2] * width, (1 - uv[o + 3]) * height, uv[o + 4] * width, (1 - uv[o + 5]) * height, width, height, 0, null, (x, y) => { out[y * width + x] = 1; });
  }
  return out;
}

/** Every texel whose middle lies in a triangle, or within `margin` texels of it: fn(x, y, l0, l1, l2). `clip`: [x0, y0, x1, y1]. */
function raster(ax, ay, bx, by, cx, cy, width, height, margin, clip, fn) {
  const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
  if (Math.abs(det) < 1e-9) return;
  let x0 = Math.floor(Math.min(ax, bx, cx) - margin); let x1 = Math.ceil(Math.max(ax, bx, cx) + margin);
  let y0 = Math.floor(Math.min(ay, by, cy) - margin); let y1 = Math.ceil(Math.max(ay, by, cy) + margin);
  if (clip) { x0 = Math.max(x0, clip[0]); y0 = Math.max(y0, clip[1]); x1 = Math.min(x1, clip[2]); y1 = Math.min(y1, clip[3]); }
  x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(width - 1, x1); y1 = Math.min(height - 1, y1);
  const [dxa, dya] = [(by - cy) / det, (cx - bx) / det];
  const [dxb, dyb] = [(cy - ay) / det, (ax - cx) / det];
  const e = -1e-7;
  // How far a step of one texel moves each coordinate: what `margin` texels are worth.
  const ma = e - margin * Math.hypot(dxa, dya);
  const mb = e - margin * Math.hypot(dxb, dyb);
  const mc = e - margin * Math.hypot(dxa + dxb, dya + dyb);
  for (let y = y0; y <= y1; y++) {
    const qy = y + 0.5 - cy;
    for (let x = x0; x <= x1; x++) {
      const qx = x + 0.5 - cx;
      const l0 = dxa * qx + dya * qy;
      const l1 = dxb * qx + dyb * qy;
      const l2 = 1 - l0 - l1;
      if (l0 >= ma && l1 >= mb && l2 >= mc) fn(x, y, l0, l1, l2);
    }
  }
}

/** How far each vertex lies in a dent, 0 … 1 with a half on flat ground, through the curve of the cavity mask. */
export function cavities(live, curve) {
  const { start, list } = live.links();
  const { pos, normals } = live;
  const table = curveTable(curve);
  const out = new Float32Array(live.vertCount);
  for (let v = 0; v < live.vertCount; v++) {
    let sum = 0;
    const n = start[v + 1] - start[v];
    for (let i = start[v]; i < start[v + 1]; i++) {
      const w = list[i] * 3;
      const [x, y, z] = [pos[w] - pos[v * 3], pos[w + 1] - pos[v * 3 + 1], pos[w + 2] - pos[v * 3 + 2]];
      sum += (x * normals[v * 3] + y * normals[v * 3 + 1] + z * normals[v * 3 + 2]) / (Math.hypot(x, y, z) || 1);
    }
    out[v] = clamp01(tableAt(table, Math.acos(Math.max(-1, Math.min(1, n ? sum / n : 0))) / Math.PI));
  }
  return out;
}

/** What painting on pictures shares, on a mesh or flat. */
class PictureStroke extends Stroke {
  constructor(live, { canvas, stencil = null, stencilMask = null, clone = null, values, ...more }) {
    super(live, { ...more, values: { ...values, type: `I_${values.type}` } });
    this.kind = values.type;
    this.accumulates = true;
    this.canvasOf = canvas;
    this.canvases = new Map();
    this.stencilMask = stencilMask;
    this.stencil = stencil;
    this.clone = clone;
    this.alpha = values.alpha !== false;
  }

  canvas(slot) {
    if (this.canvases.has(slot)) return this.canvases.get(slot);
    const image = this.canvasOf(slot);
    const made = image?.rgba ? [...this.canvases.values()].find((c) => c?.image === image) ?? new Canvas(image) : null;
    this.canvases.set(slot, made);
    return made;
  }

  prepare() { this.pass = { m: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] }; this.passIndex = 0; this.areaNormalNow = this.begun.normal; }

  force() { const { values } = this; return Math.min(1, values.strength) * (values.pressureStrength ? this.pressure : 1) * (values.accumulate ? this.overlap : 1) * this.feather; }

  cancel() { this.restore(); return true; }

  /** The disc fades from its middle to its edge, the hard part first. */
  fade(d) { return this.falloffAt(d, this.reach); }

  /** Lays `k` (already faded: `f` of `full`) of a colour on a texel. `light`: the colour is light, not as a screen shows it. */
  lay(canvas, i, color, f, full, light = false) {
    const { values } = this;
    const mode = this.kind === 'DRAW' || this.kind === 'FILL' ? values.blend : 'MIX';
    const had = canvas.paint[i];
    const now = values.accumulate ? Math.min(1, had + f * full) : had < full ? had + (full - had) * f : had;
    if (now <= had && !this.reads) return;
    canvas.paint[i] = now;
    if (canvas.linear !== light) color = turned(color, canvas.linear);
    const { rgba, was } = canvas;
    const o = i * 4;
    const r = was[o], g = was[o + 1], b = was[o + 2], a = was[o + 3];
    if (mode === 'ERASE_ALPHA') { if (this.alpha) rgba[o + 3] = Math.max(0, a - now * now * 255); return; }
    if (mode === 'ADD_ALPHA') { if (this.alpha) rgba[o + 3] = Math.min(255, a + now * 255); return; }
    let out;
    const below = a / 255;
    const ink = now * (color[3] ?? 1);
    if (mode === 'MIX') {
      const all = this.alpha ? ink + below * (1 - ink) : 1;
      if (all <= 0) return;
      const keep = this.alpha ? (below * (1 - ink)) / all : 1 - ink;
      const take = this.alpha ? ink / all : ink;
      out = [r * keep + color[0] * 255 * take, g * keep + color[1] * 255 * take, b * keep + color[2] * 255 * take];
      if (this.alpha) rgba[o + 3] = all * 255;
    } else out = blendTexel([r / 255, g / 255, b / 255], color, ink, mode, canvas.linear).map((x) => x * 255);
    if (this.mode.dither > 0 && !canvas.linear) { const by = this.mode.dither * 2 * (this.random() - 0.5); out = out.map((x) => x + by); }
    rgba[o] = out[0]; rgba[o + 1] = out[1]; rgba[o + 2] = out[2];
  }

  /** What the mask picture leaves of the paint at (u, v): dark lets paint through, light holds it back. */
  heldBack(u, v) {
    const c = this.stencilMask.read(u, v, (this.maskOut ??= [0, 0, 0, 0]));
    const k = luminance(c) * c[3];
    return this.mode.stencilMaskInvert ? k : 1 - k;
  }

  /** Changed parts of the pictures: [[image, { x0, y0, x1, y1 }]]. */
  boxes() { return [...new Set(this.canvases.values())].filter((c) => c?.box).map((c) => { const { box } = c; c.box = null; c.ever = c.ever ? { x0: Math.min(c.ever.x0, box.x0), y0: Math.min(c.ever.y0, box.y0), x1: Math.max(c.ever.x1, box.x1), y1: Math.max(c.ever.y1, box.y1) } : box; return [c.image, box]; }); }

  restore() { for (const c of new Set(this.canvases.values())) if (c?.ever || c?.box) { c.rgba.set(c.was); c.paint.fill(0); c.box = c.ever ?? c.box; } }
}

/** A stroke on the pictures of a mesh, seen in a view. `canvas(slot)` gives the picture of a material slot; `faces`: only these (a set), or null. */
export class TextureStroke extends PictureStroke {
  constructor(live, options) {
    super(live, options);
    const { mode, kind } = this;
    this.only = options.faces ?? null;
    this.cavity = mode.cavityOn ? cavities(live, mode.cavityCurve) : null;
    this.reads = ['SOFTEN', 'SMEAR', 'CLONE'].includes(kind);
    const inner = mode.normalAngle * DEG;
    this.slope = mode.normalFalloff ? [inner, (Math.PI / 2 - inner) / 2] : null;
    this.slotMeaning = live.mat;
  }

  /** Off the surface the brush still covers what lies within its disc. */
  hit(x, y) {
    const found = super.hit(x, y);
    if (found) return found;
    const { live, view } = this;
    const b = live.box;
    const { direction } = view.ray(x, y);
    const at = this.center ?? [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2];
    return { point: view.onPlane(x, y, at), normal: direction.map((q) => -q), triangle: -1, vertex: 0, miss: true };
  }

  act(first) {
    const { kind, values } = this;
    if (kind === 'FILL') { if (!this.passIndex) this.last = this.mouse; return 1; }
    if (kind === 'SMEAR' && first) { this.mouseBefore = this.mouse; return 0; }
    const strength = this.force();
    this.hard = this.hardnessNow();
    this.reach = this.radius / this.view.pixel(this.center);
    const color = kind === 'MASK' ? this.maskColor() : kind === 'DRAW' ? this.passIndex ? this.dabColor : (this.dabColor = this.colorNow()) : null;
    let read = null;
    let light = false;
    if (this.reads) {
      const [mx, my] = this.mouse;
      const blur = kind === 'SOFTEN' ? values.blurKernel : 0;
      let shift = [0, 0];
      if (kind === 'SMEAR') shift = [this.mouseBefore[0] - mx, this.mouseBefore[1] - my];
      else if (kind === 'CLONE') { if (!this.cloneShift) { const from = this.clone?.point ? this.view.project(this.clone.point) : [mx, my]; this.cloneShift = [from[0] - this.begun.x, from[1] - this.begun.y]; } shift = this.cloneShift; }
      const patch = this.clone?.image && kind === 'CLONE' ? null : this.patch(mx + shift[0], my + shift[1], this.reach + blur + 2, true);
      light = patch ? patch.light : this.clone.image.linear;
      read = kind === 'SOFTEN' ? this.soften(patch, blur, strength) : (sx, sy, u, v, out) => (patch ? patch.read(sx + shift[0], sy + shift[1], out) : this.clone.image.read(u + (this.mode.cloneOffset[0] ?? 0), v + (this.mode.cloneOffset[1] ?? 0), out));
    }
    const painted = this.cover(strength, color, read, light);
    if (this.passIndex === this.passCount - 1 && kind === 'SMEAR') this.mouseBefore = this.mouse;
    return painted;
  }

  maskColor() { const k = this.sign < 0 ? 0 : this.values.maskWeight; return [k, k, k]; }

  /** Where a point of this symmetric copy would be without it. */
  unturned(x, y, z, out) {
    const { m, t } = this.pass;
    x -= t[0]; y -= t[1]; z -= t[2];
    out[0] = m[0][0] * x + m[1][0] * y + m[2][0] * z; out[1] = m[0][1] * x + m[1][1] * y + m[2][1] * z; out[2] = m[0][2] * x + m[1][2] * y + m[2][2] * z;
    return out;
  }

  /** The triangles the brush can reach on the screen round (x, y), in this copy. */
  reachable(x, y, pixels) {
    const { live, view, pass } = this;
    const at = view.onPlane(x, y, this.center);
    const { origin, direction } = view.ray(x, y);
    // Far parts of the object need a wider reach, as a pixel covers more there.
    const b = live.box;
    let deepest = 1e-9;
    for (let k = 0; k < 8; k++) deepest = Math.max(deepest, Math.abs(view.project(this.unturned(b[k & 1 ? 3 : 0], b[k & 2 ? 4 : 1], b[k & 4 ? 5 : 2], [0, 0, 0]))[2]));
    const here = Math.abs(view.project(at)[2]) || 1;
    const reach = view.pixel(at) * pixels * Math.max(1, deepest / here);
    const turned = (q) => [dot(pass.m[0], q), dot(pass.m[1], q), dot(pass.m[2], q)];
    const p = turned(origin);
    return live.nearLine([p[0] + pass.t[0], p[1] + pass.t[1], p[2] + pass.t[2]], turned(direction), reach);
  }

  /** Without perspective the fourth coordinate says nothing of depth: how near a place is then runs from 1 to 2 through the box of the mesh. */
  nearness() {
    const { live: { box }, view: { clip: { elements: m }, toward: n } } = this;
    if (Math.abs(m[3]) + Math.abs(m[7]) + Math.abs(m[11]) > 1e-12 * (Math.abs(m[15]) || 1)) return null;
    const middle = [0, 1, 2].reduce((d, k) => d + (n[k] * (box[k] + box[k + 3])) / 2, 0);
    // Mirrored and turned dabs see the box from elsewhere: room for all of them.
    const half = Math.hypot(...[0, 1, 2].map((k) => Math.max(Math.abs(box[k]), Math.abs(box[k + 3])))) + Math.abs(middle) || 1;
    return [n[0] / (2 * half), n[1] / (2 * half), n[2] / (2 * half), 1.5 - middle / (2 * half)];
  }

  /** The three corners of a triangle on the screen, whether it faces the viewer, and how near they are when the view has no perspective. */
  corners(t, out) {
    const near = (this.near ??= { by: this.nearness() }).by;
    const { live: { tri, pos }, view, spare = (this.spare = [0, 0, 0]) } = this;
    for (let k = 0; k < 3; k++) {
      const v = tri[t * 3 + k] * 3;
      const s = view.project(this.unturned(pos[v], pos[v + 1], pos[v + 2], spare));
      out[k * 3] = s[0]; out[k * 3 + 1] = s[1]; out[k * 3 + 2] = s[2];
      if (near) out[9 + k] = near[0] * spare[0] + near[1] * spare[1] + near[2] * spare[2] + near[3];
    }
    const area = (out[3] - out[0]) * (out[7] - out[1]) - (out[6] - out[0]) * (out[4] - out[1]);
    return out[2] > 0 && out[5] > 0 && out[8] > 0 ? (this.handedness < 0 ? area : -area) : 0;
  }

  /** A little picture of what the screen shows round a place: how deep it is, and with `colours` what is painted there. */
  patch(x, y, reach, colours) {
    const { live } = this;
    const r = Math.ceil(reach) + 1;
    const [left, top] = [Math.floor(x) - r, Math.floor(y) - r];
    const size = 2 * r + 2;
    const depth = new Float32Array(size * size); // how near, 1 ÷ depth with perspective; 0 is nothing
    const rgba = colours ? new Float32Array(size * size * 4) : null;
    // Where one of the pictures is in floating point, all are read as light.
    const light = Boolean(colours && (this.anyLight ??= [...new Set(live.mat ?? [0])].some((slot) => this.canvasOf(slot)?.linear)));
    const s = new Float64Array(12);
    const texel = [0, 0, 0, 0];
    const { uv, hideT, triGone, mat } = live;
    for (const t of this.reachable(x, y, reach * 1.5 + 2)) {
      if (triGone[t] || hideT[t]) continue;
      const facing = this.corners(t, s);
      if (facing === 0 || (facing < 0 && this.mode.backfaceCulling)) continue;
      const canvas = colours ? this.canvas(mat ? mat[t] : 0) : null;
      const o = t * 6;
      const [ia, ib, ic] = [1 / s[2], 1 / s[5], 1 / s[8]];
      const [na, nb, nc] = this.near.by ? [s[9], s[10], s[11]] : [ia, ib, ic];
      raster(s[0] - left, s[1] - top, s[3] - left, s[4] - top, s[6] - left, s[7] - top, size, size, 0, null, (px, py, a, b, c) => {
        const i = py * size + px;
        const near = a * na + b * nb + c * nc;
        if (near <= depth[i]) return;
        depth[i] = near;
        const q = a * ia + b * ib + c * ic;
        if (!colours) return;
        if (!canvas || !uv) { rgba[i * 4 + 3] = 0; return; }
        canvas.read((uv[o] * a * ia + uv[o + 2] * b * ib + uv[o + 4] * c * ic) / q, (uv[o + 1] * a * ia + uv[o + 3] * b * ib + uv[o + 5] * c * ic) / q, texel);
        if (canvas.linear !== light) turnIn(texel, light);
        rgba[i * 4] = texel[0]; rgba[i * 4 + 1] = texel[1]; rgba[i * 4 + 2] = texel[2]; rgba[i * 4 + 3] = texel[3];
      });
    }
    return {
      size, left, top, depth, rgba, light,
      /** Whether a point at this depth is the one seen there; a slanted surface is given the room its slope needs. */
      sees(sx, sy, nearness, room) {
        const px = Math.floor(sx - left), py = Math.floor(sy - top);
        if (px < 1 || py < 1 || px >= size - 1 || py >= size - 1) return true;
        const i = py * size + px;
        let near = depth[i];
        for (const n of [i - 1, i + 1, i - size, i + size]) if (depth[n] < near) near = depth[n];
        return near === 0 || nearness >= near * (1 - room);
      },
      read(sx, sy, out) {
        const px = sx - left - 0.5, py = sy - top - 0.5;
        const xi = Math.floor(px), yi = Math.floor(py);
        const fx = px - xi, fy = py - yi;
        out[0] = out[1] = out[2] = out[3] = 0;
        let there = 0;
        for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
          if (xi + i < 0 || yi + j < 0 || xi + i >= size || yi + j >= size) continue;
          const n = (yi + j) * size + xi + i;
          if (!depth[n]) continue;
          const at = n * 4;
          const w = (i ? fx : 1 - fx) * (j ? fy : 1 - fy);
          const a = w * rgba[at + 3];
          there += w;
          out[0] += rgba[at] * a; out[1] += rgba[at + 1] * a; out[2] += rgba[at + 2] * a; out[3] += a;
        }
        if (out[3] > 0) { out[0] /= out[3]; out[1] /= out[3]; out[2] /= out[3]; }
        // Below 0: nothing of the object is there to read.
        out[3] = there > 1e-6 ? out[3] / there : -1;
        return out;
      },
    };
  }

  /** Reads the mean round a place, each texel the less the farther; with Ctrl the difference from it is made larger. */
  soften(patch, radius, strength) {
    const { sign, values } = this;
    const own = [0, 0, 0, 0];
    blurPatch(patch, kernel(radius, values.blurMode));
    return (sx, sy, u, v, out, canvas) => {
      patch.read(sx, sy, out);
      if (out[3] <= 0) { out[3] = -1; return out; }
      if (sign < 0) {
        canvas.read(u, v, own);
        if (canvas.linear !== patch.light) turnIn(own, patch.light);
        if (Math.abs(luminance(out) - luminance(own)) <= values.sharpThreshold) { out[3] = -1; return out; }
        for (let k = 0; k < 3; k++) { const x = own[k] + (own[k] - out[k]) * Math.min(1, strength * 2); out[k] = patch.light ? Math.max(0, x) : clamp01(x); }
        out[3] = own[3];
      }
      return out;
    };
  }

  /** Goes over every texel under the disc that can be seen. */
  cover(strength, color, read, readLight) {
    const { live, view, mode, reach, mouse: [mx, my], only, cavity, slope, textures } = this;
    const { uv, tri, pos, normals, mat, hideT, triGone, face } = live;
    if (!uv) return 0;
    const tris = this.reachable(mx, my, reach);
    const patch = mode.occlude ? this.patch(mx, my, reach, false) : null;
    const main = textures.main && this.kind !== 'MASK' ? this.textureSpace('main') : null;
    const cut = textures.mask ? this.textureSpace('mask') : null;
    const bleed = mode.seamBleed;
    const out = [0, 0, 0, 0];
    const p = [0, 0, 0];
    const q = [0, 0, 0];
    const s = new Float64Array(12);
    const toward = this.towardPass();
    const flat = !live.mesh.smooth;
    const r2 = reach * reach;
    const steep = slope ? Math.cos(slope[0]) : 0;
    const stamp = this.stampNow = (this.stampNow ?? 0) + 1;
    let painted = 0;
    const paint = [];
    for (const t of tris) {
      if (triGone[t] || hideT[t] || (only && !only.has(face[t]))) continue;
      const facing = this.corners(t, s);
      if (facing === 0 || (facing < 0 && mode.backfaceCulling)) continue;
      // Quick way out: the brush's square misses the triangle's.
      if (Math.min(s[0], s[3], s[6]) > mx + reach || Math.max(s[0], s[3], s[6]) < mx - reach || Math.min(s[1], s[4], s[7]) > my + reach || Math.max(s[1], s[4], s[7]) < my - reach) continue;
      const canvas = this.canvas(mat ? mat[t] : 0);
      if (!canvas) continue;
      paint.push([t, canvas]);
    }
    for (const margin of bleed > 0 ? [0, bleed] : [0]) for (const [t, canvas] of paint) {
      const { width, height } = canvas;
      if (margin && !canvas.cover) { const owner = canvas; canvas.cover = coverage(live, canvas, (n) => this.canvas(mat ? mat[n] : 0) === owner); }
      const [ia, ib, ic] = [tri[t * 3] * 3, tri[t * 3 + 1] * 3, tri[t * 3 + 2] * 3];
      const o = t * 6;
      this.corners(t, s);
      const tn = flat ? live.triNormal(t) : null;
      const clip = this.window(s, uv, o, width, height, reach, margin);
      // On the screen a place within the triangle goes by depth: x·w, y·w and w are what is mixed.
      const [w0, w1, w2] = [s[2], s[5], s[8]];
      const [n0, n1, n2] = [s[9], s[10], s[11]];
      const [x0, x1, x2, y0, y1, y2] = [s[0] * w0, s[3] * w1, s[6] * w2, s[1] * w0, s[4] * w1, s[7] * w2];
      const places = main || cut;
      raster(uv[o] * width, (1 - uv[o + 1]) * height, uv[o + 2] * width, (1 - uv[o + 3]) * height, uv[o + 4] * width, (1 - uv[o + 5]) * height, width, height, margin, clip, (x, y, a, b, c) => {
        const i = y * width + x;
        if (canvas.stamp[i] === stamp || (margin && canvas.cover[i])) return;
        const w = w0 * a + w1 * b + w2 * c;
        const sx = (x0 * a + x1 * b + x2 * c) / w;
        const sy = (y0 * a + y1 * b + y2 * c) / w;
        const d2 = (sx - mx) ** 2 + (sy - my) ** 2;
        if (d2 >= r2) return;
        canvas.stamp[i] = stamp;
        if (places) for (let k = 0; k < 3; k++) p[k] = pos[ia + k] * a + pos[ib + k] * b + pos[ic + k] * c;
        let f = this.fade(Math.sqrt(d2));
        if (f <= 0) return;
        if (slope) {
          const n = tn ?? q;
          if (!tn) for (let k = 0; k < 3; k++) q[k] = normals[ia + k] * a + normals[ib + k] * b + normals[ic + k] * c;
          const l = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) || 1;
          let cos = (n[0] * toward[0] + n[1] * toward[1] + n[2] * toward[2]) / l;
          if (!mode.backfaceCulling) cos = Math.abs(cos);
          const angle = cos >= steep ? 0 : Math.acos(Math.max(-1, Math.min(1, cos)));
          if (angle > slope[0]) { f *= slope[1] > 0 ? Math.max(0, 1 - (angle - slope[0]) / slope[1]) : 0; if (f <= 0) return; }
        }
        if (patch && !patch.sees(sx, sy, n0 ? n0 * a + n1 * b + n2 * c : 1 / w, 2e-3)) return;
        if (cavity) f *= cavity[ia / 3] * a + cavity[ib / 3] * b + cavity[ic / 3] * c;
        const u = (x + 0.5) / width;
        const v = 1 - (y + 0.5) / height;
        if (this.stencilMask) f *= this.heldBack(u, v);
        if (cut) { const at = cut(p); f *= at ? this.masking(textures.mask(at[0], at[1], at[2]).intensity) : 0; }
        let ink = color;
        let light = readLight;
        if (this.stencil) { const q = this.stencil(sx, sy); f *= q.k; if (q.color && !read) { ink = q.color; light = Boolean(q.light); } }
        if (read) { ink = read(sx, sy, u, v, out, canvas); if (ink[3] < 0) return; }
        if (main) {
          const at = main(p);
          if (!at) return;
          const tone = textures.main(at[0], at[1], at[2]);
          f *= tone.a ?? 1;
          if (!read) { ink = tinted(color, tone); light = false; } else f *= tone.intensity;
        }
        if (f <= 0) return;
        if (read && this.kind !== 'CLONE') this.settle(canvas, i, ink, Math.min(1, f * strength), light); else this.lay(canvas, i, ink, f, strength, light);
        canvas.touch(x, y);
        painted++;
      });
    }
    return painted;
  }

  /** Blurring and smearing go on from what the last dab left. */
  settle(canvas, i, color, k, light = false) {
    if (canvas.linear !== light) color = turned(color, canvas.linear);
    const { rgba } = canvas;
    const o = i * 4;
    const a = rgba[o + 3] / 255;
    const to = color[3];
    const all = a + (to - a) * k;
    if (all > 0) for (let c = 0; c < 3; c++) rgba[o + c] = (rgba[o + c] * a * (1 - k) + color[c] * 255 * to * k) / all;
    if (this.alpha) rgba[o + 3] = all * 255;
  }

  /** The part of the picture the brush can reach within a triangle: its square on the screen, taken back to the triangle's UVs. */
  window(s, uv, o, width, height, reach, margin) {
    const [mx, my] = this.mouse;
    const det = (s[4] - s[7]) * (s[0] - s[6]) + (s[6] - s[3]) * (s[1] - s[7]);
    if (Math.abs(det) < 1e-6) return null;
    const [ia, ib, ic] = [1 / s[2], 1 / s[5], 1 / s[8]];
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const px = mx + cx * reach - s[6];
      const py = my + cy * reach - s[7];
      const l0 = ((s[4] - s[7]) * px + (s[6] - s[3]) * py) / det;
      const l1 = ((s[7] - s[1]) * px + (s[0] - s[6]) * py) / det;
      const l2 = 1 - l0 - l1;
      const q = l0 * ia + l1 * ib + l2 * ic;
      if (!(q > 0)) return null;
      const x = ((uv[o] * l0 * ia + uv[o + 2] * l1 * ib + uv[o + 4] * l2 * ic) / q) * width;
      const y = (1 - (uv[o + 1] * l0 * ia + uv[o + 3] * l1 * ib + uv[o + 5] * l2 * ic) / q) * height;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    return [Math.floor(x0) - margin - 1, Math.floor(y0) - margin - 1, Math.ceil(x1) + margin + 1, Math.ceil(y1) + margin + 1];
  }

  /** The end of a stroke: filling paints every face that may be painted, in one colour or in a gradient along the stroke. */
  finish() {
    if (this.kind !== 'FILL' || !this.begun) return;
    const { live, values, view, mode, only } = this;
    const { uv, tri, pos, mat, hideT, triGone, face } = live;
    if (!uv) return;
    const gradient = values.colorType === 'GRADIENT';
    const color = this.colorNow();
    const strength = this.force();
    const [from, to] = [[this.begun.x, this.begun.y], this.last ?? [this.begun.x, this.begun.y]];
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    const length2 = dx * dx + dy * dy;
    const p = [0, 0, 0];
    this.pass = { m: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] };
    const stamp = this.stampNow = (this.stampNow ?? 0) + 1;
    for (const margin of mode.seamBleed > 0 ? [0, mode.seamBleed] : [0]) for (let t = 0; t < live.triCount; t++) {
      if (triGone[t] || hideT[t] || (only && !only.has(face[t]))) continue;
      const canvas = this.canvas(mat ? mat[t] : 0);
      if (!canvas) continue;
      if (margin && !canvas.cover) canvas.cover = coverage(live, canvas, (n) => this.canvas(mat ? mat[n] : 0) === canvas);
      const { width, height } = canvas;
      const o = t * 6;
      const [ia, ib, ic] = [tri[t * 3] * 3, tri[t * 3 + 1] * 3, tri[t * 3 + 2] * 3];
      raster(uv[o] * width, (1 - uv[o + 1]) * height, uv[o + 2] * width, (1 - uv[o + 3]) * height, uv[o + 4] * width, (1 - uv[o + 5]) * height, width, height, margin, null, (x, y, a, b, c) => {
        const i = y * width + x;
        if (canvas.stamp[i] === stamp || (margin && canvas.cover[i])) return;
        canvas.stamp[i] = stamp;
        let ink = color;
        if (gradient) {
          for (let k = 0; k < 3; k++) p[k] = pos[ia + k] * a + pos[ib + k] * b + pos[ic + k] * c;
          const [sx, sy] = view.project(p);
          ink = gradientAt(values, from, dx, dy, length2, sx, sy);
        }
        const f = this.stencilMask ? this.heldBack((x + 0.5) / width, 1 - (y + 0.5) / height) : 1;
        if (f <= 0) return;
        this.lay(canvas, i, ink, f, strength);
        canvas.touch(x, y);
      });
    }
  }
}

function gradientAt(values, from, dx, dy, length2, x, y) {
  const t = !length2 ? 0 : values.gradientFill === 'RADIAL' ? Math.hypot(x - from[0], y - from[1]) / Math.sqrt(length2) : ((x - from[0]) * dx + (y - from[1]) * dy) / length2;
  return rampAt(values.gradient, clamp01(t));
}

/** Every pixel of a patch becomes the mean round it; where nothing of the object is there is nothing to read. */
function blurPatch({ size, depth, rgba }, taps) {
  const from = rgba.slice();
  const steps = Int32Array.from(taps, ([dx, dy]) => dx + dy * size);
  const weights = Float32Array.from(taps, (tap) => tap[2]);
  const edge = Math.max(...taps.map((tap) => Math.max(Math.abs(tap[0]), Math.abs(tap[1]))));
  for (let y = edge; y < size - edge; y++) for (let x = edge; x < size - edge; x++) {
    const i = y * size + x;
    if (!depth[i]) continue;
    let r = 0, g = 0, b = 0, a = 0, all = 0;
    for (let k = 0; k < steps.length; k++) {
      const n = i + steps[k];
      if (!depth[n]) continue;
      const o = n * 4;
      const w = weights[k];
      const q = from[o + 3] * w;
      r += from[o] * q; g += from[o + 1] * q; b += from[o + 2] * q; a += q; all += w;
    }
    const o = i * 4;
    if (a > 0) { rgba[o] = r / a; rgba[o + 1] = g / a; rgba[o + 2] = b / a; }
    rgba[o + 3] = a / all;
  }
}

/** The places a blur reads and how much each counts: [[dx, dy, weight]]. */
export function kernel(radius, mode) {
  const out = [];
  const r = Math.max(1, Math.round(radius));
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
    const d = Math.hypot(x, y);
    const w = mode === 'BOX' ? 1 : d > r + 0.5 ? 0 : Math.exp(-(d * d) / (0.5 * (r + 0.5) * (r + 0.5)));
    if (w > 1e-4) out.push([x, y, w]);
  }
  return out;
}

/** A view that is a picture itself: one unit is one pixel, x to the right and y down, z toward the viewer. */
export function flatView(width, height) {
  return {
    width, height, toward: [0, 0, 1],
    project: ([x, y]) => [x, y, 1], ray: (x, y) => ({ origin: [x, y, 1], direction: [0, 0, -1] }), onPlane: (x, y) => [x, y, 0], pixel: () => 1,
  };
}
const NOTHING = { pos: new Float64Array(3), normals: new Float64Array([0, 0, 1]), mask: null, colors: null, sets: null, box: new Float64Array(6), bounds() { return this.box; }, vertCount: 1, triCount: 0, dirty: new Set(), raycast: () => null, settle() {} };

/** A stroke in the Image Editor, in the picture's own pixels from its top left corner. `inside(x, y)`: a selection, or null; `wrap`: paint goes round the edges. */
export class FlatStroke extends PictureStroke {
  constructor(image, { inside = null, ...options }) {
    super({ ...NOTHING, box: new Float64Array([0, 0, 0, image.width, image.height, 0]) }, { ...options, canvas: () => image, view: flatView(image.width, image.height), mode: { ...options.mode, symmetryX: false, symmetryY: false, symmetryZ: false, radialX: 1, radialY: 1, radialZ: 1, tileX: false, tileY: false, tileZ: false, wrapX: options.mode?.tileX, wrapY: options.mode?.tileY } });
    this.inside = inside;
    this.reads = ['SOFTEN', 'SMEAR', 'CLONE'].includes(this.kind);
  }

  hit(x, y) { return { point: [x, y, 0], normal: [0, 0, 1], triangle: 0, vertex: 0 }; }

  act(first) {
    const { kind, values, mouse: [mx, my], inside, mode, textures } = this;
    const canvas = this.canvas(0);
    if (kind === 'FILL') { this.last = [mx, my]; return 1; }
    if (kind === 'SMEAR' && first) { this.from = [mx, my]; return 0; }
    const strength = this.force();
    this.hard = this.hardnessNow();
    const reach = this.reach = this.radius;
    const { width, height, rgba } = canvas;
    const [x0, x1, y0, y1] = [Math.floor(mx - reach), Math.ceil(mx + reach), Math.floor(my - reach), Math.ceil(my + reach)];
    const main = textures.main && kind !== 'MASK' ? this.textureSpace('main') : null;
    const cut = textures.mask ? this.textureSpace('mask') : null;
    const color = kind === 'MASK' ? (this.sign < 0 ? [0, 0, 0] : Array(3).fill(values.maskWeight)) : kind === 'DRAW' ? this.colorNow() : null;
    // Tools that read the picture read it as it was before this dab.
    const before = this.reads ? rgba.slice() : null;
    const taps = kind === 'SOFTEN' ? kernel(values.blurKernel, values.blurMode) : null;
    let shift = [0, 0];
    if (kind === 'SMEAR') shift = [this.from[0] - mx, this.from[1] - my];
    if (kind === 'CLONE') { const at = this.clone?.point ?? [this.begun.x, this.begun.y]; shift = this.cloneShift ??= [at[0] - this.begun.x, at[1] - this.begun.y]; }
    const source = this.clone?.image;
    const readLight = this.reads && (kind === 'CLONE' && source ? source.linear : canvas.linear);
    const out = [0, 0, 0, 0];
    const stamp = this.stampNow = (this.stampNow ?? 0) + 1;
    let painted = 0;
    for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
      const x = mode.wrapX ? ((xx % width) + width) % width : xx;
      const y = mode.wrapY ? ((yy % height) + height) % height : yy;
      if (x < 0 || y < 0 || x >= width || y >= height) continue;
      const d = Math.hypot(xx + 0.5 - mx, yy + 0.5 - my);
      // A hard edge is drawn smooth: the last pixel only as far as the disc covers it.
      let f = values.antialiasing ? (d >= reach + 0.5 ? 0 : this.fade(Math.min(d, reach * 0.999999)) * Math.min(1, reach + 0.5 - d)) : d < reach ? this.fade(d) : 0;
      if (f <= 0) continue;
      const i = y * width + x;
      if (canvas.stamp[i] === stamp || (inside && !inside(x + 0.5, y + 0.5))) continue;
      canvas.stamp[i] = stamp;
      if (this.stencilMask) f *= this.heldBack((x + 0.5) / width, 1 - (y + 0.5) / height);
      const p = [xx + 0.5, yy + 0.5, 0];
      if (cut) { const at = cut(p); f *= at ? this.masking(textures.mask(at[0], at[1], at[2]).intensity) : 0; }
      let ink = color;
      let light = readLight;
      if (this.stencil) { const q = this.stencil(xx + 0.5, yy + 0.5); f *= q.k; if (q.color && !this.reads) { ink = q.color; light = Boolean(q.light); } }
      if (this.reads) {
        const [u, v] = [(xx + 0.5 + shift[0]) / width, 1 - (yy + 0.5 + shift[1]) / height];
        if (kind === 'SOFTEN') ink = this.mean(before, width, height, x, y, taps, out, strength); else if (kind === 'CLONE' && source) ink = source.read((x + 0.5) / width + (mode.cloneOffset[0] ?? 0), 1 - (y + 0.5) / height + (mode.cloneOffset[1] ?? 0), out); else ink = canvas.read(u, v, out, before);
        if (ink[3] < 0) continue;
      }
      if (main) { const at = main(p); if (!at) continue; const tone = textures.main(at[0], at[1], at[2]); f *= tone.a ?? 1; if (!this.reads) { ink = tinted(color, tone); light = false; } else f *= tone.intensity; }
      if (f <= 0) continue;
      if (this.reads && kind !== 'CLONE') TextureStroke.prototype.settle.call(this, canvas, i, ink, Math.min(1, f * strength), light); else this.lay(canvas, i, ink, f, strength, light);
      canvas.touch(x, y);
      painted++;
    }
    if (kind === 'SMEAR') this.from = [mx, my];
    return painted;
  }

  mean(rgba, width, height, x, y, taps, out, strength) {
    let [r, g, b, a, all] = [0, 0, 0, 0, 0];
    for (const [dx, dy, w] of taps) {
      const [px, py] = [x + dx, y + dy];
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      const o = (py * width + px) * 4;
      const k = rgba[o + 3] * w;
      r += rgba[o] * k; g += rgba[o + 1] * k; b += rgba[o + 2] * k; a += k; all += w;
    }
    if (a <= 0) { out[3] = -1; return out; }
    out[0] = r / a / 255; out[1] = g / a / 255; out[2] = b / a / 255; out[3] = a / all / 255;
    if (this.sign < 0) {
      const o = (y * width + x) * 4;
      const own = [rgba[o] / 255, rgba[o + 1] / 255, rgba[o + 2] / 255];
      if (Math.abs(luminance(out) - luminance(own)) <= this.values.sharpThreshold) { out[3] = -1; return out; }
      const { linear } = this.canvas(0);
      for (let k = 0; k < 3; k++) { const x2 = own[k] + (own[k] - out[k]) * Math.min(1, strength * 2); out[k] = linear ? Math.max(0, x2) : clamp01(x2); }
      out[3] = rgba[o + 3] / 255;
    }
    return out;
  }

  /** Filling: what is joined to the place and of nearly its colour, or a gradient along the stroke. */
  finish() {
    if (this.kind !== 'FILL' || !this.begun) return;
    const canvas = this.canvas(0);
    const { width, height } = canvas;
    const { values, inside } = this;
    const strength = this.force();
    const color = this.colorNow();
    const [sx, sy] = [Math.floor(this.begun.x), Math.floor(this.begun.y)];
    const gradient = values.colorType === 'GRADIENT';
    if (!gradient && (sx < 0 || sy < 0 || sx >= width || sy >= height)) return;
    const [dx, dy] = [this.last[0] - this.begun.x, this.last[1] - this.begun.y];
    const part = gradient ? null : floodPixels(canvas.image, sx, sy, values.fillThreshold);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if ((part && !part[i]) || (inside && !inside(x + 0.5, y + 0.5))) continue;
      const f = this.stencilMask ? this.heldBack((x + 0.5) / width, 1 - (y + 0.5) / height) : 1;
      if (f <= 0) continue;
      this.lay(canvas, i, gradient ? gradientAt(values, [this.begun.x, this.begun.y], dx, dy, dx * dx + dy * dy, x + 0.5, y + 0.5) : color, f, strength);
      canvas.touch(x, y);
    }
  }
}

/** The pixels joined to one whose colour is within `threshold` of its own, as a mask. */
export function floodPixels({ width, height, rgba }, x, y, threshold) {
  const out = new Uint8Array(width * height);
  const start = y * width + x;
  const at = start * 4;
  const own = [rgba[at], rgba[at + 1], rgba[at + 2], rgba[at + 3]];
  const limit = (threshold * 255) ** 2;
  const near = (i) => { const o = i * 4; return (rgba[o] - own[0]) ** 2 + (rgba[o + 1] - own[1]) ** 2 + (rgba[o + 2] - own[2]) ** 2 + (rgba[o + 3] - own[3]) ** 2 <= limit; };
  const stack = [start];
  out[start] = 1;
  while (stack.length) {
    const i = stack.pop();
    const px = i % width;
    for (const n of [px > 0 ? i - 1 : -1, px < width - 1 ? i + 1 : -1, i - width, i + width]) if (n >= 0 && n < out.length && !out[n] && near(n)) { out[n] = 1; stack.push(n); }
  }
  return out;
}

/** A decoded picture in floating point as strokes take it: its light times 255. */
export const lightInk = ({ width, height, data }) => ({ width, height, linear: true, rgba: data.map((x) => x * 255) });
export const pictureReader = (image) => new Canvas(image.data ? lightInk(image) : image);
