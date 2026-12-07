// Stereo display of the 3D view: the scene drawn twice, from a left and a right eye a little apart, and the
// two pictures combined on screen — red/cyan glasses (anaglyph), or alternating rows or columns for line- and
// column-interleaved 3D monitors. Works with the orthographic and the perspective camera (the eyes turn toward
// the orbit target, so the orthographic view gets its parallax from the turn).
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

export const STEREO_MODES = ['off', 'anaglyph', 'rows', 'columns'];
const MODE_CODE = { anaglyph: 0, rows: 1, columns: 2 };

/** Dubois least-squares matrices for red/cyan glasses (column-major, as Matrix3.fromArray takes them). */
const LEFT = [0.4561, -0.0400822, -0.0152161, 0.500484, -0.0378246, -0.0205971, 0.176381, -0.0157589, -0.00546856];
const RIGHT = [-0.0434706, 0.378476, -0.0721527, -0.0879388, 0.73364, -0.112961, -0.00155529, -0.0184503, 1.2264];

/** The eye positions of a camera looking at `target`: left and right along the screen's right, `separation` apart. */
export function eyePositions(position, target, up, separation) {
  const forward = new THREE.Vector3().subVectors(target, position).normalize();
  const right = new THREE.Vector3().crossVectors(forward, up).normalize();
  return {
    left: position.clone().addScaledVector(right, -separation / 2),
    right: position.clone().addScaledVector(right, separation / 2),
  };
}

export class StereoRenderer {
  constructor(renderer) {
    this.renderer = renderer;
    this.mode = 'off';
    const params = { minFilter: THREE.LinearFilter, magFilter: THREE.NearestFilter, format: THREE.RGBAFormat };
    this.targets = [new THREE.WebGLRenderTarget(4, 4, params), new THREE.WebGLRenderTarget(4, 4, params)];
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        mapLeft: { value: this.targets[0].texture },
        mapRight: { value: this.targets[1].texture },
        colorLeft: { value: new THREE.Matrix3().fromArray(LEFT) },
        colorRight: { value: new THREE.Matrix3().fromArray(RIGHT) },
        mode: { value: 0 },
      },
      vertexShader: 'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: [
        'uniform sampler2D mapLeft;', 'uniform sampler2D mapRight;', 'uniform mat3 colorLeft;', 'uniform mat3 colorRight;', 'uniform int mode;', 'varying vec2 vUv;',
        'void main() {',
        '  vec4 l = texture2D(mapLeft, vUv);',
        '  vec4 r = texture2D(mapRight, vUv);',
        '  if (mode == 0) gl_FragColor = vec4(clamp(colorLeft * l.rgb + colorRight * r.rgb, 0.0, 1.0), 1.0);',
        '  else if (mode == 1) gl_FragColor = mod(floor(gl_FragCoord.y), 2.0) < 1.0 ? l : r;',
        '  else gl_FragColor = mod(floor(gl_FragCoord.x), 2.0) < 1.0 ? l : r;',
        '  #include <tonemapping_fragment>',
        '  #include <colorspace_fragment>',
        '}',
      ].join('\n'),
    });
    this.quad = new FullScreenQuad(this.material);
  }

  setMode(mode) { this.mode = STEREO_MODES.includes(mode) ? mode : 'off'; }
  get on() { return this.mode !== 'off'; }

  /** Draws `scene` seen by `camera` (looking at `target`) in stereo; `separation` is the eye distance (world units). */
  render(scene, camera, target, separation) {
    const r = this.renderer;
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    for (const t of this.targets) if (t.width !== size.x || t.height !== size.y) t.setSize(size.x, size.y);
    const eyes = eyePositions(camera.position, target, camera.up, separation);
    const eye = camera.clone();
    const before = r.getRenderTarget();
    [eyes.left, eyes.right].forEach((p, i) => {
      eye.position.copy(p);
      eye.up.copy(camera.up);
      eye.lookAt(target);
      eye.updateMatrixWorld();
      r.setRenderTarget(this.targets[i]);
      r.clear();
      r.render(scene, eye);
    });
    r.setRenderTarget(before);
    this.material.uniforms.mode.value = MODE_CODE[this.mode] ?? 0;
    this.quad.render(r);
  }

  dispose() {
    for (const t of this.targets) t.dispose();
    this.material.dispose();
    this.quad.dispose();
  }
}
