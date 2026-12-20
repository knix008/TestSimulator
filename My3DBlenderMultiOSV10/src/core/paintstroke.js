// Strokes that paint the colours and the weights of a mesh. They take their dabs, symmetry and reach from Stroke (brushengine.js); what they do to
// the vertices under the brush is here. While a stroke goes on, colours live in flat arrays (one entry for each vertex or face corner) and weights in
// one flat array for each group; finish() puts them back into the mesh.
import { Stroke } from './brushengine.js';
import { blendColor, luminance } from './paintcolor.js';
import { blendWeight, colorsOf } from './paintlayers.js';
import { mirrorMap } from './shapekeys.js';
import { activeGroup, addGroup, flipSide } from './vgroups.js';

const encode = (x) => (x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055);
const decode = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return l > 1e-20 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
/** What Ctrl makes of a way to blend. */
const OPPOSITE = { ADD: 'SUB', SUB: 'ADD', LIGHTEN: 'DARKEN', DARKEN: 'LIGHTEN' };

/** One colour over another: plain mixing goes by light, so that two colours meet without a dark seam; darker and lighter go by the colour as a whole. */
export function mixPaint(under, paint, k, mode) {
  if (mode === 'DARKEN' || mode === 'LIGHTEN') return (luminance(paint) < luminance(under)) === (mode === 'DARKEN') ? [0, 1, 2].map((i) => under[i] + (paint[i] - under[i]) * k) : under.slice(0, 3);
  if (mode !== 'MIX') return blendColor(under, paint, k, mode).slice(0, 3);
  const one = (a, b) => Math.sqrt(Math.max(0, a * a + (b * b - a * a) * k));
  return [one(under[0], paint[0]), one(under[1], paint[1]), one(under[2], paint[2])];
}
/** What the alpha does in each way to blend; the paint itself is opaque. The ones left out keep it. */
const ALPHA = {
  MIX: (a, k, p) => Math.sqrt(Math.max(0, a * a + (p * p - a * a) * k)), ADD: (a, k) => a + k, ADD_ALPHA: (a, k) => a + k, SUB: (a, k) => a - k, ERASE_ALPHA: (a, k) => a - k, OVERLAY: (a, k) => a + ((a > 0.5 ? 1 : 2 * a) - a) * k,
  SOFTLIGHT_BYTES: (a, k) => a + ((a > 0.5 ? 0.5 + a / 2 : 1.5 * a) - a) * k, DIFFERENCE: (a, k) => a + (1 - 2 * a) * k, EXCLUSION: (a, k) => a + (1 - 2 * a) * k, ...Object.fromEntries(['SCREEN', 'COLORDODGE', 'HARDLIGHT', 'HUE', 'LUMINOSITY'].map((mode) => [mode, (a, k) => a + (1 - a) * k])),
};
function mixAlpha(under, paint, k, mode) {
  const a = under[3];
  if (mode === 'DARKEN' || mode === 'LIGHTEN') return (luminance(paint) < luminance(under)) === (mode === 'DARKEN') ? a + (1 - a) * k : a;
  return ALPHA[mode] ? clamp01(ALPHA[mode](a, k, paint[3] ?? 1)) : a;
}

/** The faces round each vertex, as a list in one array. */
function facesAround(mesh) {
  const start = new Int32Array(mesh.verts.length + 1);
  for (const face of mesh.faces) for (const v of face) start[v + 1]++;
  for (let v = 0; v < mesh.verts.length; v++) start[v + 1] += start[v];
  const list = new Int32Array(start[mesh.verts.length]);
  const at = start.slice();
  mesh.faces.forEach((face, f) => { for (const v of face) list[at[v]++] = f; });
  return { start, list };
}
/** What a held mesh knows of its faces; kept with it, as one stroke follows another. */
function ring(live) { const { mesh } = live; if (live.around?.faces !== mesh.faces) live.around = { faces: mesh.faces, ...facesAround(mesh) }; return live.around; }

class SurfacePaint extends Stroke {
  /** `only`: what may be painted (paintable), or null. */
  constructor(live, { only = null, values, ...more }) {
    super(live, { ...more, values: { ...values, type: `P_${values.type}` } });
    this.accumulates = true;
    this.only = only?.verts ?? null;
    this.kind = values.type;
    this.smearing = this.kind === 'SMEAR';
  }

  prepare() { this.areaNormalNow = this.begun.normal; this.pass = { m: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] }; this.passIndex = 0; }

  force() { const { values } = this; return Math.min(1, values.strength) * (values.pressureStrength ? this.pressure : 1) * this.feather; }

  /** Painting leaves the far side alone rather than fading toward it; the fade is a setting of its own. */
  weigh(options) {
    const { values } = this;
    const { frontface, falloffAngleOn } = values;
    if (!frontface && !falloffAngleOn) return super.weigh(options);
    values.frontface = values.falloffAngleOn = false;
    super.weigh(options);
    values.frontface = frontface; values.falloffAngleOn = falloffAngleOn;
    const toward = this.towardPass();
    const { idx, fac, count, live: { normals } } = this;
    const inner = (values.falloffAngle * Math.PI) / 180;
    const range = (Math.PI / 2 - inner) / 2;
    for (let i = 0; i < count; i++) {
      const v = idx[i] * 3;
      const cos = normals[v] * toward[0] + normals[v + 1] * toward[1] + normals[v + 2] * toward[2];
      if (frontface && cos <= 0) fac[i] = 0;
      else if (falloffAngleOn) { const angle = Math.acos(Math.max(-1, Math.min(1, cos))); if (angle > inner) fac[i] *= range > 0 ? Math.max(0, 1 - (angle - inner) / range) : 0; }
    }
    return count;
  }

  act(first) {
    this.strength = this.force();
    if (this.alt) return this.blur();
    if (this.smearing) return first ? 0 : this.smear();
    return this[{ BLUR: 'blur', AVERAGE: 'average' }[this.kind] ?? 'draw']();
  }

  cancel() { this.restore(); return true; }

  /** The vertices under the brush that may be painted, with their strength. */
  under(fn) { const { only } = this; return this.each({ mask: false }, (v, f) => { if (!only || only.has(v)) fn(v, f); }); }

  /** The neighbour a smear takes from: the one that lies most straight behind, as it is seen. */
  behind(v, way) {
    const { live: { pos, mesh } } = this;
    const [s, t, u] = this.towardPass();
    const { start, list } = ring(this.live);
    let best = -1;
    let most = 0;
    const [x, y, z] = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
    for (let i = start[v]; i < start[v + 1]; i++) for (const w of mesh.faces[list[i]]) {
      if (w === v) continue;
      let [a, b, c] = [x - pos[w * 3], y - pos[w * 3 + 1], z - pos[w * 3 + 2]];
      const deep = a * s + b * t + c * u;
      a -= deep * s; b -= deep * t; c -= deep * u;
      const d = (a * way[0] + b * way[1] + c * way[2]) / (Math.hypot(a, b, c) || 1);
      if (d > most) { most = d; best = w; }
    }
    return best;
  }
}

/** Painting the colours of a mesh. */
export class ColorStroke extends SurfacePaint {
  constructor(live, options) {
    super(live, options);
    this.layer = colorsOf(live.mesh);
    const { values, corners, vert } = this.layer;
    const alpha = values[0]?.length > 3;
    const n = values.length;
    if (live.paintColors?.from !== values) {
      const now = new Float64Array(n * 4);
      for (let i = 0; i < n; i++) { const c = values[i]; now[i * 4] = c[0]; now[i * 4 + 1] = c[1]; now[i * 4 + 2] = c[2]; now[i * 4 + 3] = alpha ? c[3] : 1; }
      live.paintColors = { from: values, now, corners: null };
      if (corners) { const start = new Int32Array(live.mesh.verts.length + 1); for (const v of vert) start[v + 1]++; for (let v = 0; v < live.mesh.verts.length; v++) start[v + 1] += start[v]; const list = new Int32Array(n); const at = start.slice(); vert.forEach((v, i) => { list[at[v]++] = i; }); live.paintColors.corners = { start, list }; }
    }
    this.now = live.paintColors.now;
    this.before = this.now.slice();
    this.corners = live.paintColors.corners;
    this.floats = this.layer.floats;
    this.bytes = Boolean(this.layer.bytes); // colours kept in bytes are mixed as they are written, not as light
    this.hasAlpha = alpha;
    this.edited = new Set();
    live.colors ??= live.mesh.verts.map(() => [1, 1, 1]);
  }

  /** Changes every colour at a vertex: `fn(colour now, colour before the stroke)` → [r, g, b, a]. */
  color(v, fn) {
    const { now, before: was, corners, live } = this;
    const [from, to] = corners ? [corners.start[v], corners.start[v + 1]] : [v, v + 1];
    const mean = [0, 0, 0];
    for (let i = from; i < to; i++) {
      const o = (corners ? corners.list[i] : i) * 4;
      const c = fn([now[o], now[o + 1], now[o + 2], now[o + 3]], [was[o], was[o + 1], was[o + 2], was[o + 3]]);
      for (let k = 0; k < 4; k++) now[o + k] = this.floats ? c[k] : clamp01(c[k]);
      for (let k = 0; k < 3; k++) mean[k] += now[o + k];
      this.edited.add(o / 4);
    }
    if (to > from) live.colors[v] = mean.map((x) => x / (to - from));
    this.changed.color = true;
    this.redraw(v);
  }

  /** The colour of a vertex as it stands: the mean of those that meet there. */
  colorAt(v, data = this.now) {
    const { corners } = this;
    if (!corners) return [data[v * 4], data[v * 4 + 1], data[v * 4 + 2], data[v * 4 + 3]];
    const sum = [0, 0, 0, 0];
    const n = corners.start[v + 1] - corners.start[v];
    for (let i = corners.start[v]; i < corners.start[v + 1]; i++) for (let k = 0; k < 4; k++) sum[k] += data[corners.list[i] * 4 + k] / n;
    return sum;
  }

  /** A colour as it is mixed, and back. */
  coded(c) { return this.bytes ? [encode(Math.max(0, c[0])), encode(Math.max(0, c[1])), encode(Math.max(0, c[2])), c[3]] : c; }
  plain(c) { return this.bytes ? [decode(clamp01(c[0])), decode(clamp01(c[1])), decode(clamp01(c[2])), c[3]] : c; }
  seen(v) { return this.coded(this.colorAt(v)); }

  /** Lays paint (as it is mixed) over a vertex; `piles`: each time anew. */
  lay(v, paint, k, piles = this.values.accumulate) {
    const { values } = this;
    const blend = this.bytes && values.blend === 'SOFTLIGHT' ? 'SOFTLIGHT_BYTES' : values.blend;
    const alpha = this.hasAlpha && values.alpha;
    const full = this.strength;
    this.color(v, (nowLight, beforeLight) => {
      const now = this.coded(nowLight);
      const out = [...mixPaint(now, paint, k, blend), alpha ? mixAlpha(now, paint, k, blend) : now[3]];
      if (piles) return this.plain(out);
      // Without piling up a stroke takes a colour no further than one dab at its middle would.
      const before = this.coded(beforeLight);
      const most = [...mixPaint(before, paint, full, blend), alpha ? mixAlpha(before, paint, full, blend) : now[3]];
      return this.plain(out.map((x, i) => (most[i] < before[i] ? Math.max(x, most[i]) : Math.min(x, most[i]))));
    });
  }

  draw() {
    const { strength } = this;
    if (!this.passIndex) this.dabColor = this.colorNow();
    const color = this.dabColor;
    const tex = this.textures.main ? this.textureSpace('main') : null;
    const { pos } = this.live;
    const { only } = this;
    return this.each({ mask: false, texture: !tex }, (v, f) => {
      if (only && !only.has(v)) return;
      let paint = color;
      if (tex) { const at = tex([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]); if (!at) return; const s = this.textures.main(at[0], at[1], at[2]); paint = [s.r * color[0], s.g * color[1], s.b * color[2]]; f *= s.a ?? 1; }
      if (f > 0) this.lay(v, this.coded(paint), Math.min(1, f * strength));
    });
  }

  /** Toward the mean of the faces round each vertex, one vertex after another, so that each sees what the one before became. */
  blur() {
    const { live, strength } = this;
    const { mesh } = live;
    const { start, list } = ring(live);
    const some = [];
    this.under((v, f) => some.push([v, f]));
    some.sort((a, b) => a[0] - b[0]);
    for (const [v, f] of some) {
      const sum = [0, 0, 0, 0];
      let n = 0;
      for (let i = start[v]; i < start[v + 1]; i++) for (const w of mesh.faces[list[i]]) { const c = this.seen(w); for (let k = 0; k < 4; k++) sum[k] += c[k] * c[k]; n++; }
      if (n) this.lay(v, sum.map((x) => Math.sqrt(x / n)), Math.min(1, f * strength), this.alt || this.values.accumulate);
    }
    return some.length;
  }

  average() {
    const { strength } = this;
    const sum = [0, 0, 0];
    const some = [];
    this.under((v, f) => { const c = this.seen(v); for (let k = 0; k < 3; k++) sum[k] += c[k] * c[k]; some.push(v, f); });
    const mean = sum.map((x) => Math.sqrt(x / Math.max(1, some.length / 2)));
    for (let i = 0; i < some.length; i += 2) this.lay(some[i], mean, Math.min(1, some[i + 1] * strength));
    return some.length / 2;
  }

  smear() {
    const way = unit(this.dragNow);
    const from = (this.carried ??= new Map());
    const next = [];
    this.under((v, f) => { const w = this.behind(v, way); if (w >= 0) next.push([v, from.get(w) ?? this.seen(w), f]); });
    const { start } = ring(this.live);
    for (const [v, c, f] of next) {
      // A colour at a vertex is smeared once for each face there, a colour at a corner once.
      for (let i = this.corners ? 1 : start[v + 1] - start[v]; i > 0; i--) this.lay(v, c, Math.min(1, f * this.strength), true);
      from.set(v, this.seen(v));
    }
    return next.length;
  }

  restore() {
    if (!this.edited.size) return;
    const { now, before: was } = this;
    const owner = this.corners ? this.layer.vert : null;
    const verts = new Set();
    for (const i of this.edited) { for (let k = 0; k < 4; k++) now[i * 4 + k] = was[i * 4 + k]; verts.add(owner ? owner[i] : i); }
    this.edited.clear();
    for (const v of verts) { this.live.colors[v] = this.colorAt(v).slice(0, 3); this.redraw(v); }
  }

  finish() {
    const { now, live, layer } = this;
    if (!this.edited.size) return;
    const values = layer.values.slice();
    for (const i of this.edited) values[i] = this.hasAlpha ? [now[i * 4], now[i * 4 + 1], now[i * 4 + 2], now[i * 4 + 3]] : [now[i * 4], now[i * 4 + 1], now[i * 4 + 2]];
    layer.store(values);
    live.paintColors.from = values;
    live.colorsChanged = false;
  }
}

/** The weights of a group as a flat array, −1 where a vertex is not in it. Kept with the held mesh while the group's own stay the same. */
export function flatWeights(live, group) {
  const kept = (live.paintWeights ??= new WeakMap()).get(group);
  if (kept?.from === group.w) return kept;
  const now = new Float32Array(live.mesh.verts.length).fill(-1);
  for (const key in group.w) now[key] = group.w[key];
  const made = { from: group.w, now };
  live.paintWeights.set(group, made);
  return made;
}

/** Painting the weights of the active vertex group. */
export class WeightStroke extends SurfacePaint {
  /** `bones`: names of the groups that bones use (for normalizing), or null; `several`: the groups painted together. */
  constructor(live, { bones = null, several = null, ...options }) {
    super(live, options);
    const { mesh } = live;
    this.group = activeGroup(mesh) ?? addGroup(mesh);
    const { mode } = this;
    this.groups = several?.length > 1 && several.includes(this.group) ? several.filter((g) => !g.lock) : [this.group];
    this.locked = this.group.lock && this.groups.length < 2;
    this.flat = new Map();
    this.edited = new Map();
    // Painted on the left with symmetry, the right gets it too, in the group of the other side when that is on.
    this.other = mode.symmetryX && mode.mirrorWeights ? mesh.vgroups.find((g) => g.name === flipSide(this.group.name)) ?? null : null;
    if (this.other === this.group) this.other = null;
    if (this.other) this.mode = { ...mode, symmetryX: false };
    this.across = this.other ? (live.mirrors ??= mirrorMap(mesh)) : null;
    this.share = mode.autoNormalize ? mesh.vgroups.filter((g) => this.groups.includes(g) || g === this.other || !bones || bones.includes(g.name)) : null;
    for (const g of new Set([...this.groups, ...(this.other ? [this.other] : []), ...(this.share ?? [])])) { const held = flatWeights(live, g); this.flat.set(g, { held, now: held.now, was: held.now.slice() }); this.edited.set(g, new Set()); }
    this.laid = new Float32Array(mesh.verts.length);
  }

  read(v, group = this.group, data = 'now') { const w = this.flat.get(group)[data][v]; return w < 0 ? 0 : w; }

  /** The weight shown and blended: of the one group, or of all that are painted together. */
  weightAt(v, data = 'now') { return this.groups.length < 2 ? this.read(v, this.group, data) : this.groups.reduce((s, g) => s + this.read(v, g, data), 0); }

  put(v, w, group) { if (group === undefined) return; this.flat.get(group).now[v] = w; this.edited.get(group).add(v); this.changed.weight = true; }

  write(v, w) {
    const { mode } = this;
    if (this.groups.length < 2) {
      if (mode.groupRestrict && this.flat.get(this.group).was[v] < 0) return;
      this.put(v, w, this.group);
      this.settle(v, this.group);
      if (this.other && this.across[v] >= 0) { this.put(this.across[v], w, this.other); this.settle(this.across[v], this.other); this.redraw(this.across[v]); }
    } else {
      // Several groups at once keep their proportions: each is scaled by what the sum changed.
      const sum = this.weightAt(v);
      if (sum <= 0) return;
      const scale = w / sum;
      const most = Math.max(...this.groups.map((g) => this.read(v, g)));
      const fit = most * scale > 1 ? 1 / most : scale;
      for (const g of this.groups) if (this.flat.get(g).now[v] >= 0) this.put(v, this.read(v, g) * fit, g);
      this.settle(v, null);
    }
    this.redraw(v);
  }

  /** With Auto Normalize the other groups make room. */
  settle(v, painted) {
    if (!this.share) return;
    let kept = 0;
    let free = 0;
    const rest = [];
    for (const g of this.share) {
      const w = this.flat.get(g).now[v];
      if (w < 0) continue;
      if (g.lock || g === painted || (!painted && this.groups.includes(g))) kept += w; else { rest.push(g); free += w; }
    }
    const room = Math.max(0, 1 - kept);
    if (!rest.length) { if (painted && !painted.lock && kept > 1) this.put(v, clamp01(this.read(v, painted) - (kept - 1)), painted); return; }
    for (const g of rest) this.put(v, free > 0 ? (this.read(v, g) * room) / free : room / rest.length, g);
  }

  lay(v, paint, k, mode) {
    const { values } = this;
    const now = this.weightAt(v);
    if (values.accumulate) { this.write(v, blendWeight(now, paint, k, mode)); return; }
    // Without piling up what counts at a vertex is the strongest dab of the stroke, laid on the weight there was.
    if (k <= this.laid[v]) return;
    this.laid[v] = k;
    this.write(v, blendWeight(this.weightAt(v, 'was'), paint, k, mode));
  }

  act(first) { return this.locked ? 0 : super.act(first); }

  draw() {
    const { values, strength } = this;
    const flipped = this.sign < 0;
    const mode = flipped ? OPPOSITE[values.blend] ?? values.blend : values.blend;
    const paint = flipped && !OPPOSITE[values.blend] ? 1 - values.weight : values.weight;
    return this.under((v, f) => this.lay(v, paint, Math.min(1, f * strength), mode));
  }

  blur() {
    const { live, strength } = this;
    const { mesh } = live;
    const { start, list } = ring(live);
    const some = [];
    this.under((v, f) => some.push([v, f]));
    some.sort((a, b) => a[0] - b[0]);
    // Every vertex takes the mean of the weights as they were before this dab, so the order does not count.
    const next = some.map(([v, f]) => {
      let sum = 0;
      let n = 0;
      for (let i = start[v]; i < start[v + 1]; i++) for (const w of mesh.faces[list[i]]) { sum += this.weightAt(w); n++; }
      const now = this.weightAt(v);
      return n ? clamp01(now + (sum / n - now) * Math.min(1, f * strength)) : -1;
    });
    some.forEach(([v], i) => { if (next[i] >= 0) this.write(v, next[i]); });
    return some.length;
  }

  average() {
    let sum = 0;
    const some = [];
    this.under((v, f) => { sum += this.weightAt(v); some.push(v, f); });
    const mean = sum / Math.max(1, some.length / 2);
    for (let i = 0; i < some.length; i += 2) this.write(some[i], clamp01(this.weightAt(some[i]) + (mean - this.weightAt(some[i])) * Math.min(1, some[i + 1] * this.strength)));
    return some.length / 2;
  }

  smear() {
    const way = unit(this.dragNow);
    const next = [];
    this.under((v, f) => { const w = this.behind(v, way); if (w >= 0) next.push(v, this.weightAt(w), f); });
    for (let i = 0; i < next.length; i += 3) this.write(next[i], clamp01(this.weightAt(next[i]) + (next[i + 1] - this.weightAt(next[i])) * Math.min(1, next[i + 2] * this.strength)));
    return next.length / 3;
  }

  restore() {
    for (const [g, verts] of this.edited) { const { now, was } = this.flat.get(g); for (const v of verts) { now[v] = was[v]; this.redraw(v); } verts.clear(); }
    this.laid.fill(0);
  }

  finish() {
    const { mesh } = this.live;
    let any = false;
    for (const [g, verts] of this.edited) {
      if (!verts.size) continue;
      any = true;
      const w = { ...g.w };
      const { held, now } = this.flat.get(g);
      for (const v of verts) if (now[v] < 0) delete w[v]; else w[v] = now[v];
      g.w = w;
      held.from = w;
    }
    // Whoever holds the list of groups sees that it is another one.
    if (any) mesh.vgroups = [...mesh.vgroups];
  }
}
