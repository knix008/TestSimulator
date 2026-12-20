// Runs one of the reference's operator jobs (sculptref.data.js) on our side and says how far the result is from the reference's.
import { Matrix4 } from 'three';
import { localView } from '../../src/core/brushview.js';
import { addObject, createDocument } from '../../src/core/doc.js';
import { createMesh } from '../../src/core/mesh.js';
import { run } from '../../src/core/ops.js';

/** The reference's camera: projection, view, picture size and the object's matrix. */
export function viewOf({ P, V, W, H, world }) {
  const mat = (rows) => new Matrix4().set(...rows.flat());
  const e = mat(world).invert().elements;
  const vz = V[2].slice(0, 3);
  const toward = [0, 1, 2].map((k) => e[k] * vz[0] + e[4 + k] * vz[1] + e[8 + k] * vz[2]);
  const l = Math.hypot(...toward);
  return localView(mat(P).multiply(mat(world)), W, H, toward.map((x) => x / l));
}

/** Runs the job's operators on its mesh; returns the document and the mesh's object. */
export function runJob(job, mesh, view) {
  const doc = createDocument();
  const obj = addObject(doc, { type: 'MESH', name: 'o', data: createMesh(mesh.verts.map((v) => [...v]), mesh.faces.map((f) => [...f]), { smooth: true }) });
  doc.activeId = obj.id;
  doc.selected = [obj.id];
  doc.mode = job.mode ?? 'SCULPT';
  const ctx = { doc, history: null, images: {}, paintView: () => view };
  const failed = [];
  for (const [id, props] of job.ops) {
    try { if (run(ctx, id, props) === 'CANCELLED') failed.push(id); } catch (e) { failed.push(`${id}: ${e.message}`); }
  }
  return { doc, obj, failed };
}

const nearest = (from, to) => from.reduce((worst, p) => Math.max(worst, Math.min(...to.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2])))), 0);
const differ = (want, have, n) => { let c = 0; for (let i = 0; i < n; i++) if (Boolean(want.has(i)) !== Boolean(have.has(i))) c++; return c; };

/** How far ours is from the reference's: one number per thing the job looks at. */
export function measure(job, mesh, result) {
  const { want } = job;
  const m = result.obj.data;
  const out = { failed: result.failed.length };
  if (want.verts !== undefined) out.verts = Math.abs(m.verts.length - want.verts) + Math.abs(m.faces.length - want.faces);
  if (want.moved) {
    // Vertices the reference moved, as moves from the start; all others stay.
    const moves = new Map();
    for (let i = 0; i < want.moved.length; i += 4) moves.set(want.moved[i], [want.moved[i + 1], want.moved[i + 2], want.moved[i + 3]].map((x) => x / 1e5));
    let e = 0;
    m.verts.forEach((p, i) => { const d = moves.get(i) ?? [0, 0, 0]; e = Math.max(e, Math.hypot(...[0, 1, 2].map((k) => p[k] - mesh.verts[i][k] - d[k]))); });
    out.moved = e;
  }
  if (want.points) {
    const ref = [];
    for (let i = 0; i < want.points.length; i += 3) ref.push([want.points[i] / 1e4, want.points[i + 1] / 1e4, want.points[i + 2] / 1e4]);
    out.points = Math.max(nearest(ref, m.verts), nearest(m.verts, ref));
  }
  if (want.mask) out.mask = want.mask.reduce((e, x, i) => Math.max(e, Math.abs(x / 1e4 - (m.mask?.[i] ?? 0))), 0);
  if (want.sets) out.sets = want.sets.filter((x, i) => x !== (m.faceSets?.[i] ?? 1)).length;
  for (const key of ['hideV', 'hideF']) if (want[key]) out[key] = differ(new Set(want[key]), new Set(m[key] ?? []), key === 'hideV' ? m.verts.length : m.faces.length);
  if (want.others) {
    const others = result.doc.objects.filter((o) => o !== result.obj && o.type === 'MESH');
    out.others = want.others.reduce((e, o, i) => {
      const w = others[i]?.data;
      if (!w || w.verts.length !== o.verts || w.faces.length !== o.faces) return Infinity;
      const ref = [];
      for (let k = 0; k < o.points.length; k += 3) ref.push([o.points[k] / 1e4, o.points[k + 1] / 1e4, o.points[k + 2] / 1e4]);
      return Math.max(e, nearest(ref, w.verts));
    }, 0);
  }
  return out;
}
