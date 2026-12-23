// What turning the view goes round when it goes round the selection.
import { boneParts } from './bonekit.js';
import { activeObject, isVisible, selectedObjects, worldMatrix, worldPosition } from './doc.js';
import { selectionCenter } from './mesh.js';
import { hasPoints, pointsMiddle } from './pointedit.js';
import { Vector3 } from 'three';

const middle = (list) => [0, 1, 2].map((k) => list.reduce((s, p) => s + p[k], 0) / list.length);

/**
 * The middle of what is selected, in the world: the vertices, points or joints in Edit Mode, the bones in Pose Mode, otherwise the objects that are
 * seen. Null when nothing is; the view then turns round its own middle.
 */
export function orbitCenter(doc) {
  const obj = activeObject(doc);
  let own;
  if (doc.mode === 'EDIT' && obj?.type === 'MESH') own = obj.data.selV?.length ? selectionCenter(obj.data) : null;
  else if (['EDIT', 'POSE'].includes(doc.mode) && obj?.type === 'ARMATURE') {
    const parts = boneParts(obj.data, doc.mode).filter((x) => x.selected && (doc.mode === 'POSE' || x.part !== 'body'));
    own = parts.length ? middle(parts.map((x) => x.point)) : null;
  } else if (doc.mode === 'EDIT' && hasPoints(obj)) own = pointsMiddle(obj);
  if (own !== undefined) return own && new Vector3(...own).applyMatrix4(worldMatrix(doc, obj)).toArray();
  const seen = selectedObjects(doc).filter((o) => isVisible(doc, o));
  return seen.length ? middle(seen.map((o) => worldPosition(doc, o))) : null;
}
