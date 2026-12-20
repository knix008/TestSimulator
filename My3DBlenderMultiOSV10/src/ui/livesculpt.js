// A sculpt stroke on screen. The mesh under the brush is held as a LiveMesh and drawn from one set of buffers of which only the
// touched triangles are written and sent, so a dab costs the same on a small mesh and on a huge one.
import * as THREE from 'three';
import { catmullClark } from '../core/modifiers.js';
import { multiresEvaluate, multiresLevel, multiresSculpt } from '../core/multires.js';
import { LiveMesh, dyntopoDetail, dyntopoSteps } from '../core/sculptmesh.js';
import { mirrors } from '../core/sculpt.js';
import { hasMarks } from '../core/mesh.js';

/** The buffers a LiveMesh is drawn from: three corners per triangle, dropped triangles with no size. */
export class LiveSurface {
  constructor(live, wires = false) {
    this.live = live;
    this.geometry = new THREE.BufferGeometry();
    this.lines = wires ? new THREE.BufferGeometry() : null; // the edges, three to a triangle
    this.make();
  }

  make() {
    const { live, geometry } = this;
    this.room = Math.ceil(live.triCount * (live.remade ? 1.3 : 1)) + 64;
    for (const [name, size, wanted] of [['position', 3, true], ['normal', 3, true], ['uv', 2, true], ['color', 3, Boolean(live.colors)]]) {
      if (wanted) geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(this.room * 3 * size), size).setUsage(THREE.DynamicDrawUsage));
    }
    this.lines?.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.room * 18), 3).setUsage(THREE.DynamicDrawUsage));
    for (let t = 0; t < live.triCount; t++) this.write(t);
    this.finish(null);
  }

  write(t) {
    const { live } = this;
    const { position, normal, uv, color } = this.geometry.attributes;
    const o = t * 9;
    const line = this.lines?.attributes.position.array;
    line?.fill(0, t * 18, t * 18 + 18);
    if (live.triGone[t]) { position.array.fill(0, o, o + 9); return; }
    const flat = live.mesh.smooth ? null : live.triNormal(t);
    for (let k = 0; k < 3; k++) {
      const v = live.tri[t * 3 + k];
      for (let a = 0; a < 3; a++) { position.array[o + k * 3 + a] = live.pos[v * 3 + a]; normal.array[o + k * 3 + a] = flat ? flat[a] : live.normals[v * 3 + a]; }
      if (live.uv) { uv.array[t * 6 + k * 2] = live.uv[t * 6 + k * 2]; uv.array[t * 6 + k * 2 + 1] = live.uv[t * 6 + k * 2 + 1]; }
      if (line && live.real[t * 3 + k]) { const w = live.tri[t * 3 + ((k + 1) % 3)]; for (let a = 0; a < 3; a++) { line[t * 18 + k * 6 + a] = live.pos[v * 3 + a]; line[t * 18 + k * 6 + 3 + a] = live.pos[w * 3 + a]; } }
      if (color) { const c = live.colors?.[v] ?? [1, 1, 1]; for (let a = 0; a < 3; a++) color.array[o + k * 3 + a] = c[a]; }
    }
  }

  /** Sends what a dab changed. */
  update() {
    const { live } = this;
    if (live.triCount > this.room) {
      // Buffers cannot grow in place: new ones, with space to spare.
      live.dirty.clear();
      this.geometry.dispose();
      this.lines?.dispose();
      this.make();
      return;
    }
    const list = [...live.dirty].sort((a, b) => a - b);
    live.dirty.clear();
    for (const t of list) this.write(t);
    const ranges = [];
    for (const t of list) { const last = ranges.at(-1); if (last && t - last[1] < 256) last[1] = t; else ranges.push([t, t]); }
    this.finish(ranges);
  }

  finish(ranges) {
    const { live, geometry } = this;
    for (const attribute of [...Object.values(geometry.attributes), ...Object.values(this.lines?.attributes ?? {})]) {
      const each = attribute.array.length / this.room;
      if (ranges) for (const [a, b] of ranges) attribute.addUpdateRange(a * each, (b - a + 1) * each);
      if (!ranges || ranges.length) attribute.needsUpdate = true;
    }
    geometry.clearGroups();
    let start = 0;
    if (!live.mat) geometry.addGroup(0, live.triCount * 3, 0);
    else for (let t = 1; t <= live.triCount; t++) if (t === live.triCount || live.mat[t] !== live.mat[start]) { geometry.addGroup(start * 3, (t - start) * 3, live.mat[start]); start = t; }
    geometry.setDrawRange(0, live.triCount * 3);
    this.lines?.setDrawRange(0, live.triCount * 6);
    geometry.boundingSphere ??= new THREE.Sphere();
    if (this.lines) this.lines.boundingSphere = geometry.boundingSphere;
    const [a, b] = [live.box.subarray(0, 3), live.box.subarray(3, 6)];
    geometry.boundingSphere.center.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    geometry.boundingSphere.radius = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 2;
  }
}

const visibleMods = (obj) => (obj.modifiers ?? []).filter((m) => m.show !== false);

/** Whether what is seen is what is sculpted: no modifier but Multiresolution, and nothing else that gives the object another shape. */
const seenAsIs = (obj) => visibleMods(obj).every((m) => m.type === 'MULTIRES') && !obj.data.shapeKeys?.some((k) => k.value) && !obj.cache?.cloth && !obj.cache?.points && !obj.fluid && !obj.dynamicPaint;

/**
 * Begins a stroke on an object, or takes up the last one's mesh when nothing changed since. `item` is the object's entry in the
 * view's scene. Returns { dab, ray, finish }.
 */
export function beginSculpt(app, obj, item, sync) {
  const multires = visibleMods(obj).find((m) => m.type === 'MULTIRES') ?? null;
  const level = multires ? multiresLevel(multires, 'SCULPT') : 0;
  let held = item.sculpt;
  const fits = held && (multires
    ? held.multires === multires && held.level === level && held.base === obj.data.verts && held.detail === multires.detail && held.mask === multires.mask
    : !held.multires && held.live.holds(obj.data));
  if (!fits) {
    const mesh = multires ? multiresEvaluate(obj.data, multires, catmullClark, 'SCULPT') : obj.data;
    held = { live: new LiveMesh(mesh), multires, level, base: obj.data.verts, detail: multires?.detail, mask: multires?.mask };
    item.sculpt = held;
  }
  const { live } = held;
  const direct = seenAsIs(obj);
  let changed = false;
  const flush = () => {
    live.store();
    if (!multires) return;
    multiresSculpt(obj.data, multires, catmullClark, (mesh) => { mesh.verts = live.mesh.verts; if (live.mesh.mask) mesh.mask = [...live.mesh.mask]; }, level);
    Object.assign(held, { base: obj.data.verts, detail: multires.detail, mask: multires.mask });
  };
  if (direct) sync.showLive(obj, item, live);
  return {
    live,
    ray: direct ? (origin, direction) => live.raycast(origin, direction) : null,
    dab(brush, center, options, dyntopo) {
      changed = true;
      live.dab(brush, center, options);
      if (dyntopo && !multires) {
        const reach = options.radius * 1.2;
        const detail = dyntopoDetail(dyntopo, options.radius, dyntopo.pixel);
        for (const flip of mirrors(options)) live.refine(center.map((c, k) => c * flip[k]), reach, detail, dyntopoSteps(dyntopo.method));
      }
      if (direct) item.surface.update();
      else flush();
    },
    finish() {
      if (direct) {
        if (changed) flush();
        // What these buffers cannot show (hard edges within a smooth surface) is drawn anew the usual way.
        sync.keepLive(app.doc, obj, item, !hasMarks(live.mesh, 'sharp') && !live.mesh.cornerNormals);
      }
    },
  };
}
