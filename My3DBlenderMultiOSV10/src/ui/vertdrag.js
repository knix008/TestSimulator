// Moving vertices of a mesh in Edit Mode without making its drawing anew: the buffers of the surface, the wire and the cage are written where something
// moved. What a buffer shows of which vertex is noted once, when the first move comes.
import { sharedEdges, topologyOf } from '../core/edgecache.js';
import { seenAsIs } from '../core/livework.js';
import { edgeMark, hasMarks, triangulateFace } from '../core/mesh.js';

/** Only the part that changed goes to the card, together with what still waits to go there. */
const dirty = (attribute, from, to) => {
  if (to < from) return;
  let [lo, hi] = [from * 3, (to + 1) * 3];
  for (const x of attribute.updateRanges) { lo = Math.min(lo, x.start); hi = Math.max(hi, x.start + x.count); }
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(lo, hi - lo);
  attribute.needsUpdate = true;
};
/** The normals the outline is pushed out along. */
function writeVertexNormals(geometry, mesh) {
  const attribute = geometry.getAttribute('normal');
  const { array } = attribute;
  array.fill(0);
  for (const face of mesh.faces) {
    let x = 0; let y = 0; let z = 0;
    for (let i = 0; i < face.length; i++) {
      const a = mesh.verts[face[i]];
      const b = mesh.verts[face[i + 1 === face.length ? 0 : i + 1]];
      x += (a[1] - b[1]) * (a[2] + b[2]); y += (a[2] - b[2]) * (a[0] + b[0]); z += (a[0] - b[0]) * (a[1] + b[1]);
    }
    for (const v of face) { array[v * 3] += x; array[v * 3 + 1] += y; array[v * 3 + 2] += z; }
  }
  for (let i = 0; i < array.length; i += 3) { const l = Math.hypot(array[i], array[i + 1], array[i + 2]) || 1; array[i] /= l; array[i + 1] /= l; array[i + 2] /= l; }
  dirty(attribute, 0, array.length / 3 - 1);
}

/** Writes the places of the moved vertices into a buffer. `from[i]`: the vertex at i, or −1 − f for the middle of face f. */
function writePlaces(geometry, from, mesh, moved, movedFaces) {
  const attribute = geometry.getAttribute('position');
  const { array } = attribute;
  let [lo, hi] = [Infinity, -1];
  for (let i = 0; i < from.length; i++) {
    const v = from[i];
    if (v >= 0) {
      if (!moved[v]) continue;
      const p = mesh.verts[v];
      array[i * 3] = p[0]; array[i * 3 + 1] = p[1]; array[i * 3 + 2] = p[2];
    } else {
      if (!movedFaces[-1 - v]) continue;
      const face = mesh.faces[-1 - v];
      let x = 0; let y = 0; let z = 0;
      for (const k of face) { const p = mesh.verts[k]; x += p[0]; y += p[1]; z += p[2]; }
      array[i * 3] = x / face.length; array[i * 3 + 1] = y / face.length; array[i * 3 + 2] = z / face.length;
    }
    if (i < lo) lo = i;
    hi = i;
  }
  dirty(attribute, lo, hi);
  // The sphere around it grows with what moved, so that it is neither cut away nor missed by a ray.
  const s = geometry.boundingSphere;
  if (s && hi >= 0) for (let i = lo; i <= hi; i++) { const v = from[i]; if (v >= 0 && !moved[v]) continue; const d = Math.hypot(array[i * 3] - s.center.x, array[i * 3 + 1] - s.center.y, array[i * 3 + 2] - s.center.z); if (d > s.radius) s.radius = d; }
  geometry.boundingBox = null;
}

/** Which corners of the faces share one normal: the number of its group for every corner, as splitNormals joins them. */
function normalGroups(mesh) {
  const offset = new Int32Array(mesh.faces.length + 1);
  mesh.faces.forEach((f, i) => { offset[i + 1] = offset[i] + f.length; });
  const group = new Int32Array(offset.at(-1));
  const split = mesh.faceSmooth || (mesh.smooth && hasMarks(mesh, 'sharp'));
  if (!split) {
    mesh.faces.forEach((f, i) => { for (let k = 0; k < f.length; k++) group[offset[i] + k] = mesh.smooth ? f[k] : i; });
    return { offset, group, count: mesh.smooth ? mesh.verts.length : mesh.faces.length };
  }
  for (let i = 0; i < group.length; i++) group[i] = i;
  const find = (x) => { let r = x; while (group[r] !== r) r = group[r]; while (group[x] !== r) { const n = group[x]; group[x] = r; x = n; } return r; };
  const corner = (f, v) => offset[f] + mesh.faces[f].indexOf(v);
  for (const e of sharedEdges(mesh).list) {
    if (e.faces.length !== 2 || edgeMark(mesh, 'sharp', e.a, e.b)) continue;
    const [f, g] = e.faces;
    if (f === g || (mesh.faceSmooth && !(mesh.faceSmooth[f] && mesh.faceSmooth[g]))) continue;
    group[find(corner(f, e.a))] = find(corner(g, e.a));
    group[find(corner(f, e.b))] = find(corner(g, e.b));
  }
  for (let i = 0; i < group.length; i++) group[i] = find(i);
  return { offset, group, count: group.length };
}

/** Whether a mesh is drawn just as it is edited: nothing is made of it on the way. */
const plain = (obj, item) => !obj.modifiers?.some((m) => m.show !== false) && seenAsIs(obj) && !obj.data.hideF?.length && !obj.data.cornerNormals && obj.displayType !== 'BOUNDS' && !item.left && item.evaluated && item.mesh;

/** Meshes of up to so many faces are drawn anew when a face that is pulled about has to be cut into other triangles; larger ones at the end of the drag. */
const SMALL = 20000;
/** Is every face that changed still cut into the triangles it is drawn with? */
function sameCuts(h) {
  let at = 0;
  for (let f = 0; f < h.data.faces.length; f++) {
    const face = h.data.faces[f];
    const n = Math.max(0, face.length - 2) * 3;
    if (h.movedFaces[f] && face.length > 3) { let k = at; for (const tri of triangulateFace(h.data, face)) for (const c of tri) if (h.corners[k++] !== face[c]) return false; if (k - at !== n) return false; }
    at += n;
  }
  return at === h.corners.length;
}

export function createVertDrag() {
  let held = null;

  /** Notes what the drawing shows of the mesh; null when it is not a drawing of it as it is. */
  const prepare = (obj, item) => {
    const mesh = obj.data;
    const print = topologyOf(mesh);
    const shown = item?.evaluated;
    if (!item || !plain(obj, item) || shown.verts === mesh.verts || shown.verts.length !== mesh.verts.length || topologyOf(shown) !== print) return null;
    const corners = []; // the vertex, the face and the place in the face of every corner that is drawn
    const faces = [];
    const places = [];
    shown.faces.forEach((face, f) => { for (const tri of triangulateFace(shown, face)) for (const k of tri) { corners.push(face[k]); faces.push(f); places.push(k); } });
    if (corners.length !== item.mesh.geometry.getAttribute('position').count) return null;
    const { list } = sharedEdges(mesh, print);
    const wire = new Int32Array(list.length * 2);
    list.forEach((e, i) => { wire[i * 2] = e.a; wire[i * 2 + 1] = e.b; });
    if (item.wire && item.wire.geometry.getAttribute('position').count !== wire.length) return null;
    const groups = normalGroups(mesh);
    return {
      obj, item, print, mesh: item.mesh, data: mesh, corners: Int32Array.from(corners), faces: Int32Array.from(faces), ids: Int32Array.from(corners, (_, i) => groups.group[groups.offset[faces[i]] + places[i]]), groups, wire,
      hull: Int32Array.from(mesh.verts, (_, i) => i), last: Float64Array.from(shown.verts.flat()), moved: new Uint8Array(mesh.verts.length), movedFaces: new Uint8Array(mesh.faces.length), touched: new Uint8Array(mesh.faces.length),
      sums: new Float64Array(groups.count * 3), near: null, late: false,
    };
  };

  /** The vertices that are elsewhere than they were drawn; false when none is. New ones widen what is looked at from now on. */
  const follow = (h) => {
    const { last, moved, movedFaces } = h;
    const { verts, faces } = h.data;
    let any = false;
    let more = false;
    for (let i = 0; i < verts.length; i++) {
      const p = verts[i];
      const k = i * 3;
      if (p[0] === last[k] && p[1] === last[k + 1] && p[2] === last[k + 2]) continue;
      last[k] = p[0]; last[k + 1] = p[1]; last[k + 2] = p[2];
      h.item.evaluated.verts[i] = [p[0], p[1], p[2]];
      any = true;
      if (!moved[i]) { moved[i] = 1; more = true; }
    }
    if (more) {
      for (let f = 0; f < faces.length; f++) if (!movedFaces[f]) for (const v of faces[f]) if (moved[v]) { movedFaces[f] = 1; break; }
      h.near = null;
    }
    return any;
  };

  /** The normals of the faces that changed and of the corners that share theirs. */
  const writeNormals = (h) => {
    const { groups: { offset, group }, sums, movedFaces, data: { faces, verts } } = h;
    if (!h.near) {
      const changed = new Uint8Array(h.groups.count);
      for (let f = 0; f < faces.length; f++) if (movedFaces[f]) for (let i = offset[f]; i < offset[f + 1]; i++) changed[group[i]] = 1;
      const list = [];
      for (let f = 0; f < faces.length; f++) for (let i = offset[f]; i < offset[f + 1]; i++) if (changed[group[i]]) { list.push(f); break; }
      const spots = [];
      for (let i = 0; i < h.ids.length; i++) if (changed[h.ids[i]]) spots.push(i);
      h.near = { faces: Int32Array.from(list), spots: Int32Array.from(spots) };
    }
    for (const f of h.near.faces) for (let i = offset[f]; i < offset[f + 1]; i++) { const g = group[i] * 3; sums[g] = 0; sums[g + 1] = 0; sums[g + 2] = 0; }
    for (const f of h.near.faces) {
      const face = faces[f];
      let x = 0; let y = 0; let z = 0;
      for (let i = 0; i < face.length; i++) {
        const a = verts[face[i]];
        const b = verts[face[i + 1 === face.length ? 0 : i + 1]];
        x += (a[1] - b[1]) * (a[2] + b[2]); y += (a[2] - b[2]) * (a[0] + b[0]); z += (a[0] - b[0]) * (a[1] + b[1]);
      }
      for (let i = offset[f]; i < offset[f + 1]; i++) { const g = group[i] * 3; sums[g] += x; sums[g + 1] += y; sums[g + 2] += z; }
    }
    const attribute = h.mesh.geometry.getAttribute('normal');
    const { array } = attribute;
    const { spots } = h.near;
    for (const i of spots) {
      const g = h.ids[i] * 3;
      const l = Math.hypot(sums[g], sums[g + 1], sums[g + 2]) || 1;
      array[i * 3] = sums[g] / l; array[i * 3 + 1] = sums[g + 1] / l; array[i * 3 + 2] = sums[g + 2] / l;
    }
    if (spots.length) dirty(attribute, spots[0], spots[spots.length - 1]);
  };
  const writeLate = (h) => {
    if (h.item.wire) writePlaces(h.item.wire.geometry, h.wire, h.data, h.moved, h.movedFaces);
    if (h.item.hull) writePlaces(h.item.hull.geometry, h.hull, h.data, h.moved, h.movedFaces);
    h.late = false;
  };

  return {
    /** A frame while vertices are dragged: the drawing follows. Returns whether it did. */
    step(obj, item) {
      if (!held || held.obj !== obj || held.data !== obj.data || held.mesh !== item?.mesh || held.print !== topologyOf(obj.data)) held = prepare(obj, item);
      if (!held) return false;
      if (!follow(held)) return true;
      writePlaces(held.mesh.geometry, held.corners, held.data, held.moved, held.movedFaces);
      writeNormals(held);
      if (held.data.faces.length <= SMALL && !sameCuts(held)) { held = null; return false; }
      if (item.wire?.visible || item.hull?.visible) writeLate(held); else held.late = true;
      return true;
    },
    /** The drag is over. Returns whether the drawing is what a new one would be: every face is still cut into the same triangles. */
    finish(obj, item) {
      const h = held;
      held = null;
      if (!h || h.obj !== obj || h.data !== obj.data || h.mesh !== item?.mesh || h.print !== topologyOf(obj.data)) return false;
      held = h;
      this.step(obj, item);
      held = null;
      if (h.late) writeLate(h);
      if (!sameCuts(h)) return false;
      if (item.hull) writeVertexNormals(item.hull.geometry, h.data);
      return true;
    },
    get active() { return Boolean(held); },
    /** The cage built before: its lines, points and faces follow too. Its parts carry `userData.from`. */
    moveCage(group) { if (held) for (const part of group.children) if (part.userData.from) writePlaces(part.geometry, part.userData.from, held.data, held.moved, held.movedFaces); },
  };
}
