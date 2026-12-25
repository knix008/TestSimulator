// Turning around the building without end, sideways and over the top. The controls of three.js stop
// at the poles; here the camera goes on over them, with its head down on the far side.
import * as THREE from './vendor/three/three.module.js';
import { OrbitControls } from './vendor/three/addons/OrbitControls.js';

export class Orbit extends OrbitControls {
  /** Is the camera on its head? */
  over = false;

  /** Head up again, for a view that is set rather than turned to. */
  upright() { this.over = false; this.object.up.set(0, 0, 1); this._sphericalDelta?.set(0, 0, 0); }

  update(time = null) {
    const d = this._sphericalDelta;
    // The first call comes from the constructor of the controls.
    if (!d || !this._quat || (!d.phi && !d.theta)) return super.update(time);
    const share = this.enableDamping ? this.dampingFactor : 1;
    const [phi, theta] = [d.phi, d.theta];
    // On its head everything on the screen runs the other way: the building still follows the pointer.
    const sign = this.over ? -1 : 1;
    const from = this.object.position.clone().sub(this.target).applyQuaternion(this._quat);
    const s = new THREE.Spherical().setFromVector3(from);
    const next = s.phi + phi * sign * share;
    if (next < 0 || next > Math.PI) {
      s.phi = next < 0 ? -next : 2 * Math.PI - next;
      s.theta += Math.PI + theta * sign * share;
      s.makeSafe();
      this.object.position.copy(this.target).add(from.setFromSpherical(s).applyQuaternion(this._quat.clone().invert()));
      this.over = !this.over;
      this.object.up.set(0, 0, this.over ? -1 : 1);
      d.set(0, 0, 0);
    } else d.set(d.radius, phi * sign, theta * sign);
    const moved = super.update(time);
    const left = this.enableDamping ? 1 - share : 0;
    d.set(0, phi * left, theta * left);
    return moved;
  }
}
