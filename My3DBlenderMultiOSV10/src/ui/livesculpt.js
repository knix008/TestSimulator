// The object on screen while it is sculpted or painted. Its mesh is held as a LiveMesh and drawn from one set of buffers of which only the touched
// triangles are written and sent, so a dab costs the same on a small mesh and on a huge one. What the modes show on it (the mask, face sets, the
// weights, the colours, what may not be painted) goes into the colours of those buffers; nothing of it is ever written into the mesh.
import * as THREE from 'three';
import { activeObject, evaluatedMesh } from '../core/doc.js';
import { modeOfDoc, modeValues } from '../core/brushes.js';
import { multiresOf, onlyBent, putBack, seenAsIs, takeUp } from '../core/livework.js';
import { followMesh } from '../core/livefollow.js';
import { colorsOf, paintable } from '../core/paintlayers.js';
import { flatWeights } from '../core/paintstroke.js';
import { rigOf } from '../core/paintops.js';
import { weightColor } from '../core/sculpt.js';
import { warmUp } from './warmup.js';
import { IndexSet } from '../core/indexset.js';
import { edgeMap, hasMarks, renderedUVs, splitNormals, toTriangles } from '../core/mesh.js';

// ─────────────── the meshes that are held, one for each object, whichever view works on them

const HELD = new WeakMap();
export const heldMesh = (obj) => HELD.get(obj) ?? null;
export const keepMesh = (obj, held) => { if (held) HELD.set(obj, held); else HELD.delete(obj); };
/** After undo: the active mesh of the document before, taken over for the same object of the one that takes its place. Returns it, or null. */
export function followHeld(before, doc) {
  const [was, obj] = [activeObject(before), activeObject(doc)];
  const held = was && HELD.get(was);
  if (!held || held.busy || obj?.id !== was.id || held.multires || !modeOfDoc(doc) || doc.mode !== before.mode || !seenAsIs(obj) || !followMesh(held.live, obj.data)) return null;
  HELD.delete(was);
  HELD.set(obj, held);
  return held.live;
}

// ─────────────── what the modes show

const GREY = 0.624; // the colour of the Solid material, as light
const UNPAINTED = 0.45; // how dark it is where face or vertex selection keeps the brush away
const WEIGHTS = Float32Array.from({ length: 257 * 3 }, (_, i) => weightColor(Math.floor(i / 3) / 256)[i % 3]);

/** The colour of a face set: white for the first, every other a hue of its own, which the seed turns. */
export function setColor(set, seed = 0) {
  if (set === 1) return [1, 1, 1];
  const hue = ((set * 0.618033988749895 + seed * 0.3819660112501051) % 1 + 1) % 1;
  return [0, 2, 1].map((shift) => { const x = Math.abs(((hue * 6 + shift * 2) % 6) - 3) - 1; return 1 - 0.68 * (1 - Math.max(0, Math.min(1, x))); });
}

/** The colours of the corners of a held mesh. `flat`: nothing but these colours is seen; otherwise they are laid over the materials. */
class Look {
  constructor(doc, obj, live, mode, flat) {
    Object.assign(this, { doc, obj, live, mode, flat });
    this.base = [GREY, GREY, GREY];
    this.begin();
  }

  /** Reads the settings and takes up the lists as they are now; a stroke may have put new ones in their place. */
  begin() {
    const { doc, obj, live, mode } = this;
    const set = modeValues(doc, mode);
    const { mesh } = live;
    this.only = mode === 'SCULPT' ? null : paintable(doc, mesh, mode);
    this.maskBy = mode === 'SCULPT' && set.showMask ? set.maskOpacity : 0;
    this.setsBy = mode === 'SCULPT' && set.showFaceSets ? set.faceSetOpacity : 0;
    this.seed = mesh.faceSetSeed ?? 0;
    this.tints = new Map();
    this.bones = mode === 'WEIGHT' && set.multiPaint ? rigOf(doc, obj)?.data.bones.filter((b) => b.sel && b.deform !== false).map((b) => b.name) ?? [] : [];
    this.take();
  }

  take() {
    const { live, mode } = this;
    const { mesh } = live;
    this.painted = null;
    this.corners = false;
    this.weights = null;
    if (mode === 'WEIGHT' && this.flat) {
      const several = (mesh.vgroups ?? []).filter((g) => this.bones.includes(g.name));
      const groups = several.length > 1 ? several : [mesh.vgroups?.[mesh.activeGroup ?? 0] ?? mesh.vgroups?.[0]].filter(Boolean);
      this.weights = groups.map((g) => flatWeights(live, g));
    }
    if (mode === 'SCULPT') this.values = live.colors;
    else {
      const layer = colorsOf(mesh, false);
      this.values = layer?.values ?? null;
      this.corners = Boolean(layer?.corners);
      if (layer && live.paintColors?.from === layer.values) this.painted = live.paintColors.now;
    }
  }

  tintOf(set) {
    let c = this.tints.get(set);
    if (!c) { c = setColor(set, this.seed).map((x) => 1 + (x - 1) * this.setsBy); this.tints.set(set, c); }
    return c;
  }

  /** What lies over a corner: the product of the mask's shade, the face set's colour and the shade of what is kept from the brush. */
  tint(t, v, out) {
    const { live, only } = this;
    out[0] = out[1] = out[2] = 1;
    if (this.setsBy && live.sets) { const c = this.tintOf(live.sets[t]); out[0] = c[0]; out[1] = c[1]; out[2] = c[2]; }
    let k = this.maskBy && live.mask ? 1 - (live.mask[v] ?? 0) * this.maskBy : 1;
    if (only && (only.byFace ? !only.faces.has(live.face[t]) : !only.verts.has(v))) k *= UNPAINTED;
    out[0] *= k; out[1] *= k; out[2] *= k;
  }

  /** The colour itself of a corner: painted, or of the weight. `at`: its place in the list of face corners. */
  color(v, at, out) {
    if (this.weights) {
      let w = 0;
      for (const g of this.weights) w += Math.max(0, g.now[v] ?? 0);
      const o = Math.round(Math.min(1, w) * 256) * 3;
      out[0] = WEIGHTS[o]; out[1] = WEIGHTS[o + 1]; out[2] = WEIGHTS[o + 2];
      return;
    }
    const i = this.corners ? at : v;
    if (this.painted) { out[0] = this.painted[i * 4]; out[1] = this.painted[i * 4 + 1]; out[2] = this.painted[i * 4 + 2]; return; }
    const c = this.values?.[i] ?? (this.mode === 'VERTEX' || this.values ? [1, 1, 1] : this.base);
    out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
  }

  /** Whether the buffers carry colours: always when they are all that is seen, else only when the mesh has some for its materials to read. */
  get hasColors() { return Boolean(this.flat || this.values); }
  get hasTint() { return Boolean(this.only || (this.maskBy && this.live.mask) || (this.setsBy && this.live.sets)); }
}

// ─────────────── the buffers

/** The buffers a LiveMesh is drawn from: three corners per triangle, dropped and hidden triangles with no size. */
export class LiveSurface {
  constructor(live, look, wires = false) {
    this.live = live;
    this.look = look;
    this.geometry = new THREE.BufferGeometry();
    this.over = new THREE.BufferGeometry(); // the same places with what lies over the materials
    this.lines = wires ? new THREE.BufferGeometry() : null; // the edges, three to a triangle
    this.pending = new IndexSet(live.triCount);
    this.shifted = new IndexSet(live.triCount); // where only places and normals are others
    (live.shownBy ??= new Set()).add(this);
    this.make();
  }

  /** Whether something of it is still to be sent. */
  get waits() { return this.pending.size + this.shifted.size > 0; }

  dispose() { this.live.shownBy?.delete(this); this.over.dispose(); }

  make() {
    const { live, geometry, over } = this;
    this.room = Math.ceil(live.triCount * (live.remade ? 1.3 : 1)) + 64;
    this.colored = this.look.hasColors;
    this.valued = Boolean(this.look.values);
    if (!this.colored) geometry.deleteAttribute('color');
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ...(this.colored ? [['color', 3]] : [])]) geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(this.room * 3 * size), size).setUsage(THREE.DynamicDrawUsage));
    over.setAttribute('position', geometry.attributes.position);
    over.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.room * 9), 3).setUsage(THREE.DynamicDrawUsage));
    this.lines?.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.room * 18), 3).setUsage(THREE.DynamicDrawUsage));
    this.grouped = -1;
    this.corners();
    this.all();
  }

  /** Where each corner stands in the faces it came from, and what hangs on that: its UVs, and the normals of hard edges where no brush moves anything. */
  corners() {
    const { live, look } = this;
    const { mesh } = live;
    this.at = null;
    this.uv = live.uv;
    this.sharp = null;
    this.smooth = null;
    if (live.remade) return;
    const n = live.triCount;
    const { tri, face } = live;
    const start = new Int32Array(mesh.faces.length + 1);
    mesh.faces.forEach((f, i) => { start[i + 1] = start[i] + f.length; });
    this.at = new Int32Array(n * 3);
    for (let c = 0; c < n * 3; c++) { const f = face[(c / 3) | 0]; this.at[c] = start[f] + mesh.faces[f].indexOf(tri[c]); }
    const map = renderedUVs(mesh);
    if (map && map !== mesh.uvs) {
      this.uv = new Float32Array(n * 6);
      for (let c = 0; c < n * 3; c++) { const f = face[(c / 3) | 0]; const p = map[f]?.[this.at[c] - start[f]]; if (p) { this.uv[c * 2] = p[0]; this.uv[c * 2 + 1] = p[1]; } }
    }
    if (mesh.faceSmooth) this.smooth = Uint8Array.from(face.subarray(0, n), (f) => (mesh.faceSmooth[f] ? 1 : 0));
    if (look.mode === 'SCULPT' || !(mesh.cornerNormals || mesh.faceSmooth || (mesh.smooth && hasMarks(mesh, 'sharp')))) return;
    const split = (!live.rest && mesh.cornerNormals) || splitNormals(live.rest ? { ...mesh, verts: mesh.verts.map((_, v) => live.point(v)) } : mesh);
    this.sharp = new Float32Array(n * 9);
    for (let c = 0; c < n * 3; c++) { const f = face[(c / 3) | 0]; const q = split[f]?.[this.at[c] - start[f]]; if (q) this.sharp.set(q, c * 3); }
  }

  write(t) {
    const { live, look } = this;
    const { pos, tri } = live;
    const position = this.geometry.attributes.position.array;
    const normal = this.geometry.attributes.normal.array;
    const uv = this.geometry.attributes.uv.array;
    const line = this.lines?.attributes.position.array;
    const o = t * 9;
    line?.fill(0, t * 18, t * 18 + 18);
    if (live.triGone[t] || live.hideT[t]) { position.fill(0, o, o + 9); return; }
    this.place(t, position, normal);
    for (let k = 0; k < 3; k++) {
      const q = tri[t * 3 + k] * 3;
      const uvs = live.remade ? live.uv : this.uv;
      if (uvs) { uv[t * 6 + k * 2] = uvs[t * 6 + k * 2]; uv[t * 6 + k * 2 + 1] = uvs[t * 6 + k * 2 + 1]; }
      if (line && live.real[t * 3 + k]) { const w = tri[t * 3 + ((k + 1) % 3)] * 3; for (let a = 0; a < 3; a++) { line[t * 18 + k * 6 + a] = pos[q + a]; line[t * 18 + k * 6 + 3 + a] = pos[w + a]; } }
    }
    this.paint(t, look);
  }

  /** Places and normals alone. */
  place(t, position, normal) {
    const { live, sharp } = this;
    const { pos, tri, normals } = live;
    const o = t * 9;
    const a = tri[t * 3] * 3, b = tri[t * 3 + 1] * 3, c = tri[t * 3 + 2] * 3;
    position[o] = pos[a]; position[o + 1] = pos[a + 1]; position[o + 2] = pos[a + 2];
    position[o + 3] = pos[b]; position[o + 4] = pos[b + 1]; position[o + 5] = pos[b + 2];
    position[o + 6] = pos[c]; position[o + 7] = pos[c + 1]; position[o + 8] = pos[c + 2];
    if (sharp) { for (let i = o; i < o + 9; i++) normal[i] = sharp[i]; return; }
    if (this.smooth && !live.remade ? this.smooth[t] : live.mesh.smooth) {
      normal[o] = normals[a]; normal[o + 1] = normals[a + 1]; normal[o + 2] = normals[a + 2];
      normal[o + 3] = normals[b]; normal[o + 4] = normals[b + 1]; normal[o + 5] = normals[b + 2];
      normal[o + 6] = normals[c]; normal[o + 7] = normals[c + 1]; normal[o + 8] = normals[c + 2];
      return;
    }
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    const l = Math.sqrt(x * x + y * y + z * z) || 1;
    for (let i = o; i < o + 9; i += 3) { normal[i] = x / l; normal[i + 1] = y / l; normal[i + 2] = z / l; }
  }

  paint(t, look) {
    const { live } = this;
    const color = this.geometry.attributes.color?.array;
    const over = this.over.attributes.color.array;
    for (let k = 0; k < 3; k++) {
      const v = live.tri[t * 3 + k];
      const p = t * 9 + k * 3;
      look.tint(t, v, T);
      over[p] = T[0]; over[p + 1] = T[1]; over[p + 2] = T[2];
      if (!color) continue;
      look.color(v, this.at ? this.at[t * 3 + k] : v, C);
      for (let a = 0; a < 3; a++) color[p + a] = look.flat ? C[a] * T[a] : C[a];
    }
  }

  /** Everything anew. */
  all() {
    this.look.begin();
    if (this.look.hasColors !== this.colored) { this.renew(); return; }
    this.valued = Boolean(this.look.values);
    this.pending.clear();
    this.shifted.clear();
    for (let t = 0; t < this.live.triCount; t++) this.write(t);
    this.finish(null);
  }

  /** Sends what a dab changed. Each view has its own buffers, so what one takes from the list it passes on to the others. */
  update() {
    const { live } = this;
    if (live.dirty.size) { for (const each of live.shownBy) each.pending.addAll(live.dirty); live.dirty.clear(); }
    if (live.shifted.size) { for (const each of live.shownBy) if (live.shifted.size === live.triCount) each.shifted.fill(live.triCount); else each.shifted.addAll(live.shifted); live.shifted.clear(); }
    if (!this.pending.size && !this.shifted.size) return;
    if (live.triCount > this.room) { this.renew(); return; }
    this.look.take();
    // The first colours of a mesh turn all of it from the grey of the view to their white.
    if (Boolean(this.look.values) !== this.valued) { this.all(); return; }
    // Edges that are drawn, and triangles new to the mesh, need all of it.
    if (this.lines || live.remade) { this.pending.addAll(this.shifted); this.shifted.clear(); }
    const span = (list) => {
      const ranges = [];
      let last = null;
      for (let i = 0; i < list.length; i++) { const t = list[i]; if (last && t - last[1] < 256) last[1] = t; else ranges.push(last = [t, t]); }
      return ranges;
    };
    const { pending, shifted } = this;
    const list = pending.sorted();
    for (let i = 0; i < list.length; i++) { this.write(list[i]); shifted.delete(list[i]); }
    const position = this.geometry.attributes.position.array;
    const normal = this.geometry.attributes.normal.array;
    const moved = shifted.sorted();
    for (let i = 0; i < moved.length; i++) { const t = moved[i]; if (!live.hideT[t] && !live.triGone[t]) this.place(t, position, normal); }
    pending.clear();
    shifted.clear();
    this.finish(span(list), span(moved));
  }

  /** Buffers cannot grow in place: new ones, with space to spare. */
  renew() {
    this.pending.clear();
    this.shifted.clear();
    this.geometry.dispose();
    this.over.dispose();
    this.lines?.dispose();
    this.make();
  }

  /** Sends what was written: all of it, or the spans of triangles that are new and those that only moved. */
  finish(ranges, places = []) {
    const { live, geometry, over } = this;
    for (const attribute of [...Object.values(geometry.attributes), over.attributes.color, ...Object.values(this.lines?.attributes ?? {})]) {
      const each = attribute.array.length / this.room;
      const shape = attribute === geometry.attributes.position || attribute === geometry.attributes.normal;
      if (ranges && !ranges.length && !(shape && places.length)) continue;
      if (ranges) for (const [a, b] of shape ? [...ranges, ...places] : ranges) attribute.addUpdateRange(a * each, (b - a + 1) * each);
      attribute.needsUpdate = true;
    }
    if (this.grouped !== live.triCount || live.remade) {
      geometry.clearGroups();
      let start = 0;
      if (!live.mat) geometry.addGroup(0, live.triCount * 3, 0);
      else for (let t = 1; t <= live.triCount; t++) if (t === live.triCount || live.mat[t] !== live.mat[start]) { geometry.addGroup(start * 3, (t - start) * 3, live.mat[start]); start = t; }
      this.grouped = live.triCount;
    }
    geometry.setDrawRange(0, live.triCount * 3);
    over.setDrawRange(0, live.triCount * 3);
    this.lines?.setDrawRange(0, live.triCount * 6);
    geometry.boundingSphere ??= new THREE.Sphere();
    over.boundingSphere = geometry.boundingSphere;
    geometry.boundingBox = null;
    if (this.lines) this.lines.boundingSphere = geometry.boundingSphere;
    const [a, b] = [live.bounds().subarray(0, 3), live.bounds().subarray(3, 6)];
    geometry.boundingSphere.center.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    geometry.boundingSphere.radius = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2;
  }
}
const waiting = (live) => Boolean(live && live.dirty.size + live.shifted.size);
const C = [0, 0, 0];
const T = [0, 0, 0];

// ─────────────── objects whose modifiers make other faces

/** Modifiers that give every face they make the material of the one it came from: through them it can be told which one that was. */
const KEEPS = new Set(['SUBSURF', 'MULTIRES', 'MIRROR', 'ARRAY', 'BEVEL', 'SOLIDIFY', 'TRIANGULATE', 'EDGE_SPLIT', 'DISPLACE', 'WAVE', 'SMOOTH', 'SIMPLE_DEFORM', 'CAST', 'SHRINKWRAP', 'LATTICE', 'ARMATURE', 'VOLUME_DISPLACE', 'CURVE', 'HOOK', 'WARP', 'LAPLACIANSMOOTH', 'CORRECTIVE_SMOOTH', 'LAPLACIANDEFORM', 'MESH_DEFORM', 'SURFACE_DEFORM', 'WEIGHTED_NORMAL', 'UV_PROJECT', 'UV_WARP']);
const SLOTS = 64;

/** The object as its modifiers leave it, with the colours of the look: { mesh, geometry, over }. Hidden faces are left out, with all that was made of them. */
function bakedLook(doc, obj, look, multires) {
  const { live } = look;
  // A sculpted level goes through the modifiers after Multiresolution.
  const data = multires ? { ...live.mesh, shapeKeys: null } : obj.data;
  const modifiers = (obj.modifiers ?? []).filter((m) => m !== multires);
  const count = data.verts.length;
  const own = !live.remade && live.vertCount === count;
  const traced = own && modifiers.every((m) => m.show === false || KEEPS.has(m.type));
  const copy = { ...data };
  if (own) {
    // Through the modifiers go the colours of the vertices; a corner's own colour becomes the mean of its vertex's.
    const { only, maskBy } = look;
    const over = data.verts.map((_, v) => { const k = (maskBy && live.mask ? 1 - (live.mask[v] ?? 0) * maskBy : 1) * (only && !only.byFace && !only.verts.has(v) ? UNPAINTED : 1); return [k, k, k, 1]; });
    copy.attributes = { ...data.attributes };
    if (look.flat || look.values) {
      const sum = new Float64Array(count * 4);
      let at = 0;
      if (look.corners && !look.weights) for (const face of data.faces) for (const v of face) { look.color(v, at++, C); for (let k = 0; k < 3; k++) sum[v * 4 + k] += C[k]; sum[v * 4 + 3]++; }
      else for (let v = 0; v < count; v++) { look.color(v, v, C); for (let k = 0; k < 3; k++) sum[v * 4 + k] = C[k]; sum[v * 4 + 3] = 1; }
      copy.colors = data.verts.map((_, v) => { const k = (look.flat ? over[v][0] : 1) / (sum[v * 4 + 3] || 1); return [sum[v * 4] * k, sum[v * 4 + 1] * k, sum[v * 4 + 2] * k]; });
      if (data.activeColor) delete copy.attributes[data.activeColor];
      delete copy.activeColor;
    }
    if (!look.flat) copy.attributes['.over'] = { domain: 'POINT', type: 'FLOAT_COLOR', values: over };
    if (traced) copy.faceMat = data.faces.map((_, f) => f * SLOTS + Math.min(SLOTS - 1, data.faceMat?.[f] ?? 0));
  }
  const mesh = evaluatedMesh(doc, { ...obj, data: copy, modifiers }, { apart: {}, view: true });
  if (!mesh?.faces.length) return null;
  const from = traced && mesh.faceMat ? mesh.faceMat.map((m) => Math.floor(m / SLOTS)) : null;
  const gone = from && data.hideF?.length ? new Set(data.hideF) : null;
  const shown = { ...mesh };
  if (from) {
    const keep = gone ? mesh.faces.map((_, f) => !gone.has(from[f])) : null;
    const pick = (list) => (list && keep ? list.filter((_, f) => keep[f]) : list);
    Object.assign(shown, { faces: pick(mesh.faces), uvs: pick(mesh.uvs), faceSmooth: pick(mesh.faceSmooth), cornerNormals: pick(mesh.cornerNormals), faceMat: pick(mesh.faceMat).map((m) => m % SLOTS) });
    if (keep && mesh.attributes) shown.attributes = Object.fromEntries(Object.entries(mesh.attributes).filter(([, a]) => a.domain === 'POINT'));
  }
  const roots = from && (gone ? from.filter((f) => !gone.has(f)) : from);
  const veil = shown.attributes?.['.over']?.values;
  if (veil) { shown.attributes = { ...shown.attributes }; delete shown.attributes['.over']; }
  const tri = toTriangles(shown);
  const geometry = new THREE.BufferGeometry();
  for (const [name, list, size] of [['position', tri.positions, 3], ['normal', tri.normals, 3], ['uv', tri.uvs, 2]]) geometry.setAttribute(name, new THREE.Float32BufferAttribute(list, size));
  const n = tri.positions.length;
  const color = tri.colors ? Float32Array.from(tri.colors) : look.flat ? new Float32Array(n).fill(GREY) : null;
  const over = new Float32Array(n).fill(1);
  if (veil?.length === shown.verts.length) tri.corners.forEach((v, c) => { for (let k = 0; k < 3; k++) over[c * 3 + k] = veil[v][k]; });
  if (roots && ((look.setsBy && live.sets) || look.only?.byFace)) {
    const sets = look.setsBy ? data.faceSets : null;
    tri.triFace.forEach((face, t) => {
      const f = roots[face];
      const c = sets ? look.tintOf(sets[f] ?? 1) : null;
      const k = look.only?.byFace && !look.only.faces.has(f) ? UNPAINTED : 1;
      for (let i = 0; i < 9; i++) { const x = (c ? c[i % 3] : 1) * k; over[t * 9 + i] *= x; if (look.flat && color) color[t * 9 + i] *= x; }
    });
  }
  if (color) geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
  let start = 0;
  for (let t = 1; t <= tri.triMat.length; t++) if (t === tri.triMat.length || tri.triMat[t] !== tri.triMat[start]) { geometry.addGroup(start * 3, (t - start) * 3, tri.triMat[start]); start = t; }
  const top = new THREE.BufferGeometry();
  top.setAttribute('position', geometry.attributes.position);
  top.setAttribute('color', new THREE.BufferAttribute(over, 3));
  return { mesh: shown, geometry, over: top };
}

function edgesOf(mesh) {
  const out = [];
  for (const e of edgeMap(mesh).values()) out.push(...mesh.verts[e.a], ...mesh.verts[e.b]);
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
}

// ─────────────── in the scene of a view

const overMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.MultiplyBlending, premultipliedAlpha: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, toneMapped: false });

/** Lets go of what drawPainted put there. */
export function dropPainted(sync, item) {
  if (item.paintKey == null) return;
  sync.disposeItem(item);
  Object.assign(item, { paintKey: null, paintFlat: false, evaluated: null, sig: null });
}

/**
 * Draws the active mesh in the modes that sculpt and paint. Returns false for everything else, which is drawn the usual way. item.paintFlat: the colours
 * of the buffers are all that is seen, whatever the materials are.
 */
export function drawPainted(sync, doc, obj, item, shading) {
  const mode = modeOfDoc(doc);
  if (!mode || obj.type !== 'MESH' || activeObject(doc) !== obj || !obj.data.faces.length || obj.displayType === 'BOUNDS') { if (item.paintKey != null) { HELD.delete(obj); dropPainted(sync, item); } return false; }
  const wires = sync.wires || Boolean(obj.showWire) || obj.displayType === 'WIRE';
  const flat = mode === 'WEIGHT' ? shading !== 'RENDERED' : mode !== 'IMAGE' && (shading === 'SOLID' || shading === 'WIRE' || obj.displayType === 'SOLID');
  // Painting works on the mesh itself, so a Multiresolution modifier is then one that makes other faces.
  const direct = (seenAsIs(obj) && (mode === 'SCULPT' || !multiresOf(obj))) || onlyBent(obj);
  const form = `${mode}|${flat}|${direct}|${wires}|${obj.displayType}`;
  const rev = `${doc._rev ?? 0}|${doc.frame}`;
  if (item.paintKey === `${form}|${rev}` && (!direct || !item.surface?.waits) && !waiting(heldMesh(obj)?.live)) return true;
  const before = heldMesh(obj);
  const busy = before?.busy;
  const held = busy ? before : takeUp(obj, before, doc);
  keepMesh(obj, held);
  const { live } = held;
  warmUp(held, doc, mode);
  const sameForm = item.paintKey?.startsWith(`${form}|`);
  if (direct) {
    if (!sameForm || item.surface?.live !== live) {
      sync.disposeItem(item);
      item.surface = new LiveSurface(live, new Look(doc, obj, live, mode, flat), wires);
      sync.put(obj, item, 'mesh', new THREE.Mesh(item.surface.geometry, sync.solid));
      if (wires) sync.put(obj, item, 'wire', new THREE.LineSegments(item.surface.lines, sync.wireMaterial));
      lay(sync, obj, item, item.surface.over, item.surface.look);
    } else {
      Object.assign(item.surface.look, { doc, obj });
      // What a stroke left behind is already drawn; after anything else all of it may have changed.
      if (!busy && live.drawnRev !== doc._rev && item.paintKey !== `${form}|${rev}`) { live.dirty.clear(); live.shifted.clear(); item.surface.all(); } else item.surface.update();
    }
    item.evaluated = live.mesh;
  } else {
    if (busy && mode === 'SCULPT') putBack(obj, held);
    live.dirty.clear();
    live.shifted.clear();
    const look = new Look(doc, obj, live, mode, flat);
    const made = bakedLook(doc, obj, look, held.multires);
    sync.disposeItem(item);
    item.evaluated = made?.mesh ?? null;
    if (made) {
      sync.put(obj, item, 'mesh', new THREE.Mesh(made.geometry, sync.solid));
      if (wires) sync.put(obj, item, 'wire', new THREE.LineSegments(edgesOf(made.mesh), sync.wireMaterial));
      lay(sync, obj, item, made.over, look);
    }
  }
  if (item.tint) item.tint.visible = !flat && shading !== 'RENDERED' && shading !== 'WIRE' && (direct ? item.surface.look : item.tint.userData.look).hasTint;
  item.paintKey = `${form}|${rev}`;
  item.paintFlat = flat;
  item.sig = null;
  return true;
}

function lay(sync, obj, item, geometry, look) {
  const mesh = new THREE.Mesh(geometry, overMaterial);
  mesh.raycast = () => {};
  mesh.renderOrder = 2;
  mesh.userData.look = look;
  sync.put(obj, item, 'tint', mesh);
}
