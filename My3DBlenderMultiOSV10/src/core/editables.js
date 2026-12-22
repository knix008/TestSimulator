// Which objects have an edit mode of their own, and what their data needs before it can be edited.
import { ensureHandles } from './curveedit.js';
import { readyBones } from './bonekit.js';

const EDITABLE = new Set(['MESH', 'ARMATURE', 'CURVE', 'SURFACE', 'TEXT', 'LATTICE', 'META', 'CURVES', 'POINTCLOUD', 'GPENCIL']);
/** Linked objects and overrides keep their data as the library has them. */
export const isEditable = (obj) => EDITABLE.has(obj?.type) && !obj.lib && !obj.override;
/** Puts an object's data in the shape its edit mode works on. */
export function readyToEdit(obj) {
  if (obj?.type === 'CURVE') ensureHandles(obj.data);
  if (obj?.type === 'ARMATURE') readyBones(obj.data);
  if (obj?.type === 'TEXT') { obj.data.body ??= ''; const n = Array.from(obj.data.body).length; obj.data.caret = Math.min(n, obj.data.caret ?? n); }
  return obj;
}
