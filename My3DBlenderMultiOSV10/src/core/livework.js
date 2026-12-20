// A mesh taken up for sculpting and painting, and put back. With a Multiresolution modifier the sculpt level is what is worked on, and the
// result goes into its details. Also the view that screen coordinates are meant in, for tools that get them.
import { Matrix4 } from 'three';
import { cameraData, evaluatedMesh, getObject, worldMatrix } from './doc.js';
import { modeValue } from './brushes.js';
import { viewOf } from './brushview.js';
import { lensOf } from './lens.js';
import { catmullClark } from './modifiers.js';
import { multiresEvaluate, multiresLevel, multiresSculpt } from './multires.js';
import { LiveMesh } from './sculptmesh.js';

const shown = (obj) => (obj.modifiers ?? []).filter((m) => m.show !== false);
export const multiresOf = (obj) => shown(obj).find((m) => m.type === 'MULTIRES') ?? null;
/** Whether what is seen is what is worked on: no modifier but Multiresolution, and nothing else that gives the object another shape. */
export const seenAsIs = (obj) => shown(obj).every((m) => m.type === 'MULTIRES') && !obj.data.shapeKeys?.some((k) => k.value) && !obj.cache?.cloth && !obj.cache?.points && !obj.fluid && !obj.dynamicPaint;

/** Which face of the mesh itself each face of a level came from. */
function rootsOf(mesh, level) {
  let roots = mesh.faces.map((_, f) => f);
  for (let k = 0; k < level; k++) roots = roots.flatMap((f, i) => new Array(k ? 4 : mesh.faces[i].length).fill(f));
  return roots;
}

/** Modifiers that move vertices and leave them as many as they were. */
const MOVES = new Set(['DISPLACE', 'WAVE', 'SMOOTH', 'SIMPLE_DEFORM', 'CAST', 'SHRINKWRAP', 'LATTICE', 'ARMATURE', 'VOLUME_DISPLACE', 'CURVE', 'HOOK', 'WARP', 'LAPLACIANSMOOTH', 'CORRECTIVE_SMOOTH', 'LAPLACIANDEFORM', 'MESH_DEFORM', 'SURFACE_DEFORM']);
const leading = (obj) => { const list = shown(obj); const end = list.findIndex((m) => !MOVES.has(m.type)); return end < 0 ? list : list.slice(0, end); };

/** Where the vertices are seen when something only moves them: shape keys, baked cloth, the modifiers up to the first that makes other faces. Null when nothing does. */
function bentVerts(doc, obj, data = obj.data) {
  if (multiresOf(obj) || seenAsIs(obj)) return null;
  const modifiers = leading(obj);
  if (!modifiers.length && !data.shapeKeys?.some((k) => k.value) && !obj.cache) return null;
  const mesh = evaluatedMesh(doc, { ...obj, data, modifiers, fluid: null, dynamicPaint: null });
  return mesh?.verts.length === data.verts.length ? mesh.verts : null;
}
/** Whether all that changes the object's shape only moves its vertices: then the held mesh looks like the object itself. */
export const onlyBent = (obj) => !multiresOf(obj) && leading(obj).length === shown(obj).length && !obj.fluid && !obj.dynamicPaint;

/** How to get from a move of the bent shape to the move of the mesh itself that brings it about, three by three for each vertex. */
function unbending(doc, obj) {
  const { data } = obj;
  const n = data.verts.length;
  const size = Math.max(1e-6, ...[0, 1, 2].map((k) => { let [a, b] = [Infinity, -Infinity]; for (const v of data.verts) { if (v[k] < a) a = v[k]; if (v[k] > b) b = v[k]; } return b - a; }));
  const step = size * 1e-3;
  const base = bentVerts(doc, obj);
  const along = [0, 1, 2].map((k) => {
    const by = (verts) => verts.map((v) => { const q = [...v]; q[k] += step; return q; });
    return bentVerts(doc, obj, { ...data, verts: by(data.verts), ...(data.shapeKeys ? { shapeKeys: data.shapeKeys.map((key) => ({ ...key, verts: by(key.verts) })) } : {}) });
  });
  const out = new Float64Array(n * 9);
  for (let v = 0; v < n; v++) {
    const [a, b, c] = along.map((to) => (to ? [0, 1, 2].map((i) => (to[v][i] - base[v][i]) / step) : null));
    const det = a && b && c ? a[0] * (b[1] * c[2] - b[2] * c[1]) - b[0] * (a[1] * c[2] - a[2] * c[1]) + c[0] * (a[1] * b[2] - a[2] * b[1]) : 0;
    const o = v * 9;
    if (Math.abs(det) < 1e-6) { out[o] = out[o + 4] = out[o + 8] = 1; continue; }
    out.set([(b[1] * c[2] - b[2] * c[1]) / det, (b[2] * c[0] - b[0] * c[2]) / det, (b[0] * c[1] - b[1] * c[0]) / det,
      (a[2] * c[1] - a[1] * c[2]) / det, (a[0] * c[2] - a[2] * c[0]) / det, (a[1] * c[0] - a[0] * c[1]) / det,
      (a[1] * b[2] - a[2] * b[1]) / det, (a[2] * b[0] - a[0] * b[2]) / det, (a[0] * b[1] - a[1] * b[0]) / det], o);
  }
  return out;
}

/**
 * The mesh of an object held for work: { live, multires, level, … }. `held`: what was taken up last time, used again when nothing changed since. With `doc`
 * a mesh that is bent by shape keys, an armature and the like is worked on as it is seen.
 */
export function takeUp(obj, held = null, doc = null) {
  // Only sculpting works on the levels of a Multiresolution modifier; colours, weights and the rest belong to the mesh itself.
  const own = takeUpItself(obj, held, doc && doc.mode !== 'SCULPT' ? null : multiresOf(obj));
  const { live } = own;
  const at = doc && !(doc.mode === 'SCULPT' && modeValue(doc, 'SCULPT', 'dyntopo')) ? bentVerts(doc, obj) : null;
  if (at) { if (!live.bentTo(at)) live.bend(at, () => unbending(doc, obj)); } else if (live.rest) return { ...own, live: new LiveMesh(obj.data) };
  return own;
}
function takeUpItself(obj, held, multires) {
  const level = multires ? multiresLevel(multires, 'SCULPT') : 0;
  const { data } = obj;
  if (held && (multires
    ? held.multires === multires && held.level === level && held.base === data.verts && held.detail === multires.detail && held.mask === multires.mask && held.sets === data.faceSets && held.away === data.hideF
    : !held.multires && held.live.holds(data))) return held;
  if (!multires) return { live: new LiveMesh(data), multires, level };
  const mesh = multiresEvaluate(data, multires, catmullClark, 'SCULPT');
  const roots = data.faceSets || data.hideF?.length ? rootsOf(data, level) : null;
  if (data.faceSets) mesh.faceSets = roots.map((f) => data.faceSets[f] ?? 1);
  if (data.hideF?.length) {
    const gone = new Set(data.hideF);
    mesh.hideF = roots.flatMap((f, i) => (gone.has(f) ? [i] : []));
    const seen = new Set(mesh.faces.flatMap((face, i) => (gone.has(roots[i]) ? [] : face)));
    mesh.hideV = mesh.verts.flatMap((_, v) => (seen.has(v) ? [] : [v]));
  }
  return { live: new LiveMesh(mesh), multires, level, base: data.verts, detail: multires.detail, mask: multires.mask, sets: data.faceSets, away: data.hideF };
}

/** Puts what changed back into the object. */
export function putBack(obj, held) {
  const { live, multires, level } = held;
  const { data } = obj;
  if (!multires) { live.store(); return; }
  const { setsChanged, hideChanged } = live;
  live.store();
  const { mesh } = live;
  // Face sets and hidden faces belong to the faces of the mesh itself: one changes as soon as any part of it did.
  if (setsChanged || hideChanged) {
    const roots = rootsOf(data, level);
    if (setsChanged) {
      const was = data.faceSets ?? data.faces.map(() => 1);
      const now = was.slice();
      mesh.faceSets.forEach((s, i) => { if (s !== was[roots[i]]) now[roots[i]] = s; });
      data.faceSets = now;
    }
    if (hideChanged) {
      const faces = [...new Set((mesh.hideF ?? []).map((i) => roots[i]))].sort((a, b) => a - b);
      const gone = new Set(faces);
      const seen = new Set(data.faces.flatMap((face, f) => (gone.has(f) ? [] : face)));
      const verts = faces.length ? data.verts.flatMap((_, v) => (seen.has(v) ? [] : [v])) : [];
      if (faces.length) data.hideF = faces; else delete data.hideF;
      if (verts.length) data.hideV = verts; else delete data.hideV;
      delete data.hideE;
    }
  }
  multiresSculpt(data, multires, catmullClark, (to) => { to.verts = mesh.verts; if (mesh.mask) to.mask = [...mesh.mask]; }, level);
  Object.assign(held, { base: data.verts, detail: multires.detail, mask: multires.mask, sets: data.faceSets, away: data.hideF });
}

/** Where the sculpted level would lie without anything sculpted on it, as flat numbers; null without the modifier. */
export function plainLevel(obj, held) {
  if (!held.multires) return null;
  const { detail, disp, ...bare } = held.multires;
  return Float64Array.from(multiresEvaluate(obj.data, bare, catmullClark, 'SCULPT').verts.flat());
}

/** Runs `fn(live, held)` on an object's mesh and stores the result, unless it gives 'CANCELLED'. */
export function withLive(ctx, obj, fn) {
  const held = takeUp(obj, ctx.heldMesh?.(obj) ?? null, ctx.doc);
  const result = fn(held.live, held);
  if (result === 'CANCELLED') return result;
  putBack(obj, held);
  ctx.keepMesh?.(obj, held);
  return result;
}

/**
 * The view an object is seen in, in its own space (brushview.js). The interface puts its own into ctx.paintView; a script without one sees through the
 * scene's camera at the size of the picture, or without a camera straight along −Y from far off.
 */
export function viewFor(ctx, obj) {
  const given = ctx.paintView?.(obj);
  if (given) return given;
  const { doc } = ctx;
  const { width = 1920, height = 1080 } = doc.render ?? {};
  const camera = getObject(doc, doc.activeCamera) ?? doc.objects.find((o) => o.type === 'CAMERA');
  const world = worldMatrix(doc, obj);
  if (!camera) {
    const half = 5 * (width / height);
    return viewOf(new Matrix4().makeOrthographic(-half, half, 5, -5, 0.1, 1000), new Matrix4().makeTranslation(0, -100, 0).multiply(new Matrix4().makeRotationX(Math.PI / 2)).invert(), world, width, height);
  }
  const cam = cameraData(doc, camera);
  const { half, shift } = lensOf(cam, width, height);
  const [near, far] = [cam.clipStart ?? 0.1, cam.clipEnd ?? 1000];
  const tall = (half * height) / width;
  const [l, r, t, b] = [shift[0] - half, shift[0] + half, shift[1] + tall, shift[1] - tall];
  const lens = cam.kind === 'ORTHO' ? new Matrix4().makeOrthographic(l, r, t, b, near, far) : new Matrix4().makePerspective(l * near, r * near, t * near, b * near, near, far);
  return viewOf(lens, worldMatrix(doc, camera).clone().invert(), world, width, height);
}

/** The other meshes a cloth brush can bump into, in the space of `obj`. */
export function collidersFor(doc, obj) {
  const back = worldMatrix(doc, obj).clone().invert();
  return doc.objects.filter((o) => o !== obj && o.collision && !o.hide && o.type === 'MESH').map((o) => {
    const mesh = evaluatedMesh(doc, o);
    if (!mesh?.faces.length) return null;
    const m = new Matrix4().multiplyMatrices(back, worldMatrix(doc, o)).elements;
    return new LiveMesh({ ...mesh, verts: mesh.verts.map(([x, y, z]) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]) });
  }).filter(Boolean);
}
