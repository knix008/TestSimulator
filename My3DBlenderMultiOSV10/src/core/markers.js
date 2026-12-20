// Timeline markers: { frame, name, sel, camera }. A marker with a camera makes it the scene's from its frame on. An action may have markers of its own, in action.markers.
import { activeObject } from './doc.js';

export const sortMarkers = (doc) => { doc.markers.sort((a, b) => a.frame - b.frame); return doc.markers; };
export const selectedMarkers = (doc) => (doc.markers ?? []).filter((m) => m.sel);

const keyed = (t) => Boolean(t?.anim && (t.anim.action || Object.keys(t.anim.fcurves ?? {}).length));
/** What the action editors are about: the active object, or its data when only that has curves; an armature's bones first. */
export function actionTarget(doc) {
  const obj = activeObject(doc);
  if (!obj) return null;
  if (obj.type === 'ARMATURE' && keyed(obj.data)) return obj.data;
  return keyed(obj) || !keyed(obj.data) ? obj : obj.data;
}
/** Whose markers are worked on: the scene's, or with `local` those of the active action when there is one in the library. */
export function markerHolder(doc, local = false) {
  const action = local ? doc.actions?.find((a) => a.id === actionTarget(doc)?.anim?.action) : null;
  if (action) action.markers ??= [];
  return action ?? doc;
}

/** The camera the markers want at a frame: of the last one passed that has one, or of the first when none is passed yet. */
export function markerCamera(doc, frame) {
  let [passed, first] = [null, null];
  for (const m of doc.markers ?? []) {
    if (!m.camera) continue;
    if (m.frame <= frame && (!passed || m.frame >= passed.frame)) passed = m;
    if (!first || m.frame < first.frame) first = m;
  }
  return (passed ?? first)?.camera ?? null;
}
export function bindMarkerCamera(doc, frame) {
  if (!doc.markers?.length) return;
  const id = markerCamera(doc, frame);
  if (id && id !== doc.activeCamera && doc.objects.some((o) => o.id === id)) doc.activeCamera = id;
}
/** The marker nearest to a frame, or null. */
export const nearestMarker = (markers, frame) => (markers ?? []).reduce((best, m) => (!best || Math.abs(m.frame - frame) < Math.abs(best.frame - frame) ? m : best), null);
