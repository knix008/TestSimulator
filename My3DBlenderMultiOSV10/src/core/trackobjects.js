// Several things tracked in one clip: the camera, which is the clip itself, and objects that move on their own. An object has the same
// fields the clip has for its camera - tracks, planes, solve, solveSettings, activePlane, activeTrack - and a name and a scale besides,
// in clip.objects; clip.activeObject is the id of the one being worked on, or null for the camera.
//
// An object's solve is the camera's path as the object sees it; `scale` says how much larger, and farther off, the object is than its solve.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { newId } from './doc.js';
import { freeName } from './opprops.js';

export const CAMERA_OBJECT = 'Camera';
const OWN = new Set(['tracks', 'planes', 'solve', 'solveSettings', 'activePlane', 'activeTrack']);
const views = new WeakMap(); // object → its view
const wholes = new WeakMap(); // view → the clip

/** The clip as the tracking object sees it: its own tracks and solve, and everything else the clip's. The camera's is the clip itself. */
export function objectView(clip, object) {
  if (!object) return clip;
  let view = views.get(object);
  if (view && wholes.get(view) === clip) return view;
  view = new Proxy(object, {
    get: (o, key) => (OWN.has(key) ? o[key] : key === 'trackingObject' ? o : clip[key]),
    set: (o, key, value) => { if (OWN.has(key)) o[key] = value; else clip[key] = value; return true; },
    has: (o, key) => (OWN.has(key) ? key in o : key in clip),
    deleteProperty: (o, key) => delete (OWN.has(key) ? o : clip)[key],
  });
  views.set(object, view);
  wholes.set(view, clip);
  return view;
}
/** The clip behind a view; a clip is its own. */
export const wholeClip = (clip) => wholes.get(clip) ?? clip;
export const activeTrackingObject = (clip) => (clip?.activeObject && clip.objects?.find((o) => o.id === clip.activeObject)) || null;
/** The clip as the tracking object being worked on sees it. */
export const workingClip = (clip) => clip && objectView(wholeClip(clip), activeTrackingObject(wholeClip(clip)));

/** All there is to track in a clip, the camera first: { id, name, camera, scale, view }. */
export const trackingObjects = (clip) => [{ id: null, name: CAMERA_OBJECT, camera: true, scale: 1, view: clip }, ...(clip.objects ?? []).map((o) => ({ id: o.id, name: o.name, camera: false, scale: o.scale ?? 1, view: objectView(clip, o) }))];
/** One of them by name or id; no name is the camera, and a name there is not gives null. */
export const trackingObject = (clip, name = '') => (!name || name === CAMERA_OBJECT ? trackingObjects(clip)[0] : trackingObjects(clip).find((o) => o.id === name || o.name === name) ?? null);
/** Every track and plane of a clip, whatever it follows. */
export const everyTrack = (clip) => [...(clip?.tracks ?? []), ...(clip?.objects ?? []).flatMap((o) => o.tracks ?? [])];
export const everyPlane = (clip) => [...(clip?.planes ?? []), ...(clip?.objects ?? []).flatMap((o) => o.planes ?? [])];

export function addTrackingObject(clip) {
  clip.objects ??= [];
  const object = { id: newId('trkobj'), name: freeName([CAMERA_OBJECT, ...clip.objects.map((o) => o.name)], 'Object'), tracks: [], planes: [], solve: null, solveSettings: null, activePlane: null, activeTrack: null, scale: 1 };
  clip.objects.push(object);
  clip.activeObject = object.id;
  return object;
}

/** The camera as an object sees it at a frame of the scene, from the object's solve: between solved frames blended, outside them held. */
export function solvedPose(view, frame) {
  const path = view?.solve?.camera;
  if (!path?.length) return null;
  let i = path.findLastIndex((c) => c.frame <= frame);
  if (i < 0) i = 0;
  const [a, b] = [path[i], path[Math.min(i + 1, path.length - 1)]];
  const share = b.frame > a.frame ? Math.max(0, Math.min(1, (frame - a.frame) / (b.frame - a.frame))) : 0;
  return new Matrix4().compose(new Vector3(...a.location).lerp(new Vector3(...b.location), share), new Quaternion().fromArray(a.quaternion).slerp(new Quaternion().fromArray(b.quaternion), share), new Vector3(1, 1, 1));
}
/** Where a tracked thing's own space is in the scene at a frame, seen by a camera that stands at `cameraWorld`. Null without a solve. */
export function solvedSpace(clip, name, cameraWorld, frame) {
  const object = trackingObject(clip, name);
  const pose = object && solvedPose(object.view, frame);
  if (!pose) return null;
  return cameraWorld.clone().multiply(new Matrix4().makeScale(object.scale, object.scale, object.scale)).multiply(pose.invert());
}
