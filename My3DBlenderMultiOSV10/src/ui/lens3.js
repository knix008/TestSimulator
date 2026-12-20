// A scene camera's lens as a projection for the viewport and the real-time engine.
import * as THREE from 'three';
import { lensOf } from '../core/lens.js';

/**
 * Sets a camera's projection to what `data` sees on a picture of `width` by `height`. With `aspect` the picture stands in the middle of a
 * view of that shape, as large as fits; `room`: how much wider the view is than that. A panorama is shown through a plain lens here. Returns the part of the view the picture takes: [x, y].
 */
export function setLens(camera, data, width, height, aspect = width / height, room = 1) {
  const flat = Boolean(camera.isOrthographicCamera);
  const { half, shift } = lensOf(data, width, height);
  const tall = (half * height) / width;
  const x = Math.max(half, tall * aspect) * room;
  const y = x / aspect;
  const near = data.clipStart ?? 0.1;
  const far = data.clipEnd ?? 1000;
  const k = flat ? 1 : near;
  const [left, right, top, bottom] = [(shift[0] - x) * k, (shift[0] + x) * k, (shift[1] + y) * k, (shift[1] - y) * k];
  if (flat) { Object.assign(camera, { left, right, top, bottom, near, far, zoom: 1 }); camera.updateProjectionMatrix(); } else {
    Object.assign(camera, { near, far, aspect, fov: (2 * Math.atan(y) * 180) / Math.PI });
    camera.projectionMatrix.makePerspective(left, right, top, bottom, near, far, camera.coordinateSystem);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }
  return [half / x, tall / y];
}
/** The kind of three.js camera a scene camera needs. */
export const cameraKind = (data) => (data?.kind === 'ORTHO' ? THREE.OrthographicCamera : THREE.PerspectiveCamera);
