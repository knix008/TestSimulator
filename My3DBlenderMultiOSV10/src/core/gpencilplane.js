// Where drawing happens: the plane or surface a place on the screen stands for, seen from a drawing's own space.
import { Matrix4, Vector3 } from 'three';
import { rotationQuat, worldMatrix } from './doc.js';
import { localView } from './brushview.js';
import { viewFor } from './livework.js';
import { v3 } from './mesh.js';
import { radiusAt, setRadii } from './gpencilstroke.js';

/** Planes to draw on, and where they lie. */
export const PLACES = ['FRONT', 'SIDE', 'TOP', 'VIEW', 'SURFACE', 'CURSOR'];
export const LIES_AT = ['ORIGIN', 'CURSOR', 'SURFACE', 'STROKE'];

/** How a place is seen: ctx.view() of the interface, or the scene's camera; in the space `matrix` leads out of. */
export function sight(ctx, obj, matrix = worldMatrix(ctx.doc, obj)) {
  const now = ctx.view?.();
  if (!now?.matrix) return obj ? viewFor(ctx, obj) : viewFor(ctx, { id: null, location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] });
  const back = new Vector3(...now.turn.slice(6, 9)).transformDirection(matrix.clone().invert());
  return localView(new Matrix4().fromArray(now.matrix).multiply(matrix), now.size[0], now.size[1], back.toArray());
}
const along = (m, v) => { const e = m.elements; return [0, 1, 2].map((k) => e[k] * v[0] + e[4 + k] * v[1] + e[8 + k] * v[2]); };
const through = (m, p) => new Vector3(...p).applyMatrix4(m).toArray();

/**
 * The plane drawing goes onto, in a drawing's space: { origin, normal }. `type`: PLACES; `lies`: where, LIES_AT (SURFACE and STROKE start from the origin).
 */
export function planeOf(ctx, { obj = null, type = 'FRONT', lies = 'ORIGIN', matrix = worldMatrix(ctx.doc, obj), view = null } = {}) {
  const inverse = matrix.clone().invert();
  const cursor = through(inverse, ctx.doc.cursor ?? [0, 0, 0]);
  const origin = lies === 'CURSOR' || type === 'CURSOR' ? cursor : [0, 0, 0];
  // A plane's normal goes the other way through a matrix: by its transpose.
  const facing = (world) => { const e = matrix.elements; return v3.norm([0, 1, 2].map((k) => e[k * 4] * world[0] + e[k * 4 + 1] * world[1] + e[k * 4 + 2] * world[2])); };
  const own = { FRONT: [0, 1, 0], SIDE: [1, 0, 0], TOP: [0, 0, 1] }[type];
  if (own) return { origin, normal: own };
  if (type === 'CURSOR') return { origin, normal: facing(new Vector3(0, 0, 1).applyQuaternion(rotationQuat(ctx.doc.cursorRotation ?? [0, 0, 0], 'XYZ')).toArray()) };
  const back = ctx.view?.()?.turn?.slice(6, 9);
  return { origin, normal: back ? facing(back) : view?.toward ?? sight(ctx, obj, matrix).toward };
}
/** Where the line of sight through a pixel meets a plane; null when it runs along it. */
export function onto(plane, { origin, direction }) {
  const d = v3.dot(direction, plane.normal);
  if (Math.abs(d) < 1e-9) return null;
  return v3.add(origin, v3.mul(direction, v3.dot(v3.sub(plane.origin, origin), plane.normal) / d));
}
/** Moves points of strokes along the lines of sight onto a plane, or where `land(sx, sy, p)` says. `which`: s, i → boolean. */
/**
 * `eye`: where the 3D view looks from, in the world. With it a line grows as its points go away from the eye, the points being taken as they are in
 * the drawing, its own move, turn and size left out, as the reference does.
 */
export function projectStrokes(strokes, plane, { view, which = null, land = null, eye = null } = {}) {
  const far = (p) => (eye ? Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]) : view.project(p)[2]);
  for (const s of strokes) {
    const radii = s.points.map((_, i) => radiusAt(s, i));
    const move = (p) => { const [x, y, w] = view.project(p); if (!(w > 0)) return p; return (land ? land(x, y, p) : onto(plane, view.ray(x, y))) ?? p; };
    const was = s.points;
    s.points = was.map((p, i) => (which && !which(s, i) ? p : move(p)));
    // A line stays as wide as it was on the screen.
    setRadii(s, radii.map((r, i) => (s.points[i] === was[i] ? r : (r * far(s.points[i])) / (far(was[i]) || 1))));
    if (s.handles) s.handles = s.handles.map((h, i) => (which && !which(s, i) ? h : h.map(move)));
  }
}
export { along, through };
