// The constraints that go by a movie clip: Camera Solver, Object Solver and Follow Track. Each gives the owner's matrix in the world from the one
// it had, or null where it changes nothing; constraints.js blends it in by the influence. Frames are the document's.
import { Matrix4, Vector3 } from 'three';
import { evaluatedMesh, getObject, solvedCameraMatrix, worldMatrix } from './doc.js';
import { lensOf } from './lens.js';
import { clipCamera, undistortPoint } from './lensdist.js';
import { solvedSpace, trackingObject } from './trackobjects.js';
import { surfaceQueries } from './shrink.js';

export const FRAME_METHODS = ['STRETCH', 'FIT', 'CROP'];
const at = (m) => new Vector3().setFromMatrixPosition(m);

/** The clip a constraint names; without a name, the one being worked on. */
const filmOf = (doc, c) => { const clips = (doc.clips ?? []).filter((x) => x.kind !== 'SOUND'); return clips.find((x) => x.id === c.clip) ?? (c.clip ? null : clips.find((x) => x.id === doc.activeClip) ?? clips[0]) ?? null; };
/** A track's marker at a frame, switched off or not: the last one before it where it has none, or its first. */
export function heldMarker(track, frame) {
  if (track.points[frame]) return track.points[frame];
  let [before, first] = [null, null];
  for (const f of Object.keys(track.points).map(Number)) { if (f <= frame && (before == null || f > before)) before = f; if (first == null || f < first) first = f; }
  return track.points[before ?? first] ?? null;
}
/** Where the clip's solve stands in the scene for a camera: round the camera as it is without its constraints, or, for the one that was made with the solve and runs along it, where it was put. */
function solveSpace(doc, clip, camera, worldOf, seen) {
  if (camera.id === clip.solve?.cameraObject) { const pose = solvedCameraMatrix(clip, doc.frame); return pose ? worldOf(camera).multiply(pose.invert()) : new Matrix4(); }
  return worldMatrix(doc, { ...camera, constraints: [] }, new Set(seen));
}

/** A place of the clip on the picture the scene renders, both as shares from its middle: -1 to 1 across, and up. */
function onPicture(doc, clip, [x, y], { frameMethod = 'STRETCH', undistorted = false }) {
  const [w, h] = [clip.width || 1, clip.height || 1];
  if (undistorted) [x, y] = undistortPoint(clipCamera(clip), w, h, [x, y]);
  let [u, v] = [(x / w) * 2 - 1, 1 - (y / h) * 2];
  const [film, shown] = [w / h, (doc.render.width || 1) / (doc.render.height || 1)];
  if (frameMethod !== 'STRETCH' && Math.abs(film - shown) > 1e-6) { if ((film > shown) === (frameMethod === 'CROP')) u *= film / shown; else v *= shown / film; }
  return [u, v];
}

/** The matrix a track's solved point gives the owner, or the one its marker does: on the camera's line of sight, turned with the camera. */
function follow(doc, c, M, { worldOf, seen }) {
  const film = filmOf(doc, c);
  const clip = film && trackingObject(film, c.object)?.view;
  const track = clip?.tracks.find((x) => x.name === c.track);
  const camera = getObject(doc, c.camera ?? doc.activeCamera);
  if (!track || !camera || seen.has(camera.id)) return null;
  if (c.use3D) {
    const point = clip.solve?.points?.[clip.solve.trackIds ? clip.solve.trackIds.indexOf(track.id) : clip.tracks.indexOf(track)];
    const space = point && (clip === film ? solveSpace(doc, clip, camera, worldOf, seen) : solvedSpace(film, c.object, worldOf(camera), doc.frame));
    return space ? M.clone().multiply(space).multiply(new Matrix4().makeTranslation(...point)) : null;
  }
  const marker = heldMarker(track, doc.frame - (film.start ?? 1));
  if (!marker) return null;
  const eye = worldOf(camera);
  const [u, v] = onPicture(doc, film, marker, c);
  const [width, height] = [doc.render.width || 1, doc.render.height || 1];
  const data = camera.data ?? {};
  const { half, shift } = lensOf(data, width, height);
  const ahead = new Vector3().setFromMatrixColumn(eye, 2).normalize();
  const depth = c.depth > 0 ? c.depth : Math.abs(at(M).sub(at(eye)).dot(ahead));
  const k = data.kind === 'ORTHO' ? 1 : depth;
  const turn = new Matrix4().extractRotation(eye);
  const place = new Vector3((u * half + shift[0]) * k, (v * half * (height / width) + shift[1]) * k, -depth).applyMatrix4(turn.clone().setPosition(at(eye)));
  const wall = c.depthObject && !seen.has(c.depthObject) ? getObject(doc, c.depthObject) : null;
  if (wall?.type === 'MESH') { const hit = firstHit(doc, wall, at(eye), place, worldOf(wall), seen); if (hit) place.copy(hit); }
  return M.clone().setPosition(0, 0, 0).multiply(turn).setPosition(place);
}
const queries = new WeakMap();
/** Where the way from one place through another first meets an object's surface, or null. */
function firstHit(doc, obj, from, through, world, seen) {
  const mesh = evaluatedMesh(doc, obj, { frame: doc.frame, seen: new Set([...seen, obj.id]) });
  if (!mesh?.faces?.length || Math.abs(world.determinant()) < 1e-20) return null;
  if (!queries.has(mesh)) queries.set(mesh, surfaceQueries(mesh));
  const back = world.clone().invert();
  const start = from.clone().applyMatrix4(back);
  const way = through.clone().applyMatrix4(back).sub(start);
  if (way.lengthSq() < 1e-20) return null;
  const hit = queries.get(mesh).along(start.toArray(), way.normalize().toArray(), { far: Infinity, cull: 'OFF' });
  return hit && new Vector3(...hit.point).applyMatrix4(world);
}

/**
 * What puts an Object Solver right, so that its owner stays where it stands by itself: with nothing put right and nothing of the owner's own, what the
 * constraint does is the solve alone.
 */
export function solverInverse(doc, obj, c) {
  const bare = { ...obj, location: [0, 0, 0], rotation: [0, 0, 0], quaternion: [1, 0, 0, 0], scale: [1, 1, 1], deltaLocation: undefined, deltaRotation: undefined, deltaScale: undefined, parent: null, constraints: [{ ...c, influence: 1, inverse: null }] };
  return worldMatrix({ ...doc, objects: doc.objects.map((o) => (o === obj ? bare : o)) }, bare).clone().invert().toArray();
}
/** `M`: the owner's matrix so far; `worldOf(obj)`: another object's; `seen`: the objects being worked out. */
export function filmMatrix(doc, c, M, env) {
  if (c.type === 'FOLLOW_TRACK') return follow(doc, c, M, env);
  const film = filmOf(doc, c);
  if (!film) return null;
  if (c.type === 'CAMERA_SOLVER') { const pose = solvedCameraMatrix(film, doc.frame); return pose && M.clone().multiply(pose); }
  // The object as the camera sees it moving, with the owner's own transform inside that.
  const camera = getObject(doc, c.camera ?? doc.activeCamera);
  const space = camera && !env.seen.has(camera.id) && solvedSpace(film, c.object, env.worldOf(camera), doc.frame);
  if (!space) return null;
  if (c.inverse) space.multiply(new Matrix4().fromArray(c.inverse));
  return space.multiply(M);
}
