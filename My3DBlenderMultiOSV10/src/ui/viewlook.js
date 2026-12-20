// The live view shown as the finished picture is: exposure, the curves of the view, its white, the view transform and gamma, worked out on the card for
// every pixel by the same steps as toDisplay in the path tracer. The numbers lie in one block that all programs of a renderer read, so that a change of
// them makes no program anew.
import * as THREE from 'three';
import { toDisplay } from '../core/pathtracer.js';
import { bendTable } from '../core/viewcurves.js';
import { viewWhite } from '../core/whiteview.js';

const STEPS = 256;
const BLOCK = `
layout(std140) uniform ViewLook { vec4 lookHow, lookWhite[3], lookBlack, lookScale, lookBelow, lookAbove, lookTable[${STEPS + 1}]; };
vec4 lookLine(float x) {
  if (x <= 0.0) return lookTable[0] + lookBelow * x;
  if (x >= 1.0) return lookTable[${STEPS}] + lookAbove * (x - 1.0);
  int i = min(int(x * ${STEPS}.0), ${STEPS - 1});
  return mix(lookTable[i], lookTable[i + 1], x * ${STEPS}.0 - float(i));
}
vec3 CustomToneMapping(vec3 color) {
  if (lookBlack.w > 0.5) {
    color = (color - lookBlack.rgb) * lookScale.rgb;
    color = vec3(lookLine(lookLine(color.r).a).r, lookLine(lookLine(color.g).a).g, lookLine(lookLine(color.b).a).b);
  }
  if (lookScale.w > 0.5) color = vec3(dot(lookWhite[0].rgb, color), dot(lookWhite[1].rgb, color), dot(lookWhite[2].rgb, color));
  color = max(color * lookHow.x, 0.0);
  if (lookHow.z > 0.5) { color = min(color * 0.6, 1e4); color = (color * (2.51 * color + 0.03)) / (color * (2.43 * color + 0.59) + 0.14); }
  color = clamp(color, 0.0, 1.0);
  if (lookHow.y != 1.0) {
    // Gamma comes after the screen's own curve, which the program adds later: here it is gone through and back.
    color = pow(mix(color * 12.92, 1.055 * pow(max(color, 1e-9), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, color)), vec3(lookHow.y));
    color = mix(color / 12.92, pow((color + 0.055) / 1.055, vec3(2.4)), step(0.04045, color));
  }
  return color;
}`;
const PLAIN = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
if (!THREE.ShaderChunk.tonemapping_pars_fragment.includes(PLAIN)) throw new Error('The place for the look of the view is missing in the shaders');
THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(PLAIN, () => BLOCK);

/** What a way of shading goes by: the render's settings when it shows the scene in its own light; its view transform alone in the light of a studio. */
export const lookFor = (shading, { exposure = 0, gamma = 1, viewTransform, viewCurves = null, whiteBalance = null }) => (shading === 'RENDERED' ? { exposure, gamma, viewTransform, viewCurves, whiteBalance } : shading === 'MATERIAL' ? { viewTransform } : null);

export class ViewLook {
  constructor(renderer) {
    this.renderer = renderer;
    this.numbers = new Float32Array((8 + STEPS + 1) * 4);
    this.lost = () => { this.buffer = null; this.key = null; };
    renderer.domElement.addEventListener('webglcontextlost', this.lost);
  }

  /** Has the next drawings shown so; null: as the colours are. */
  use(look) {
    const { renderer, numbers } = this;
    this.look = look;
    renderer.toneMapping = look ? THREE.CustomToneMapping : THREE.NoToneMapping;
    if (!look) return;
    const gl = renderer.getContext();
    const key = JSON.stringify(look);
    const fresh = !this.buffer;
    this.buffer ??= gl.createBuffer();
    if (key !== this.key || fresh) {
      this.key = key;
      const { exposure = 0, gamma = 1, viewTransform = 'FILMIC' } = look;
      const bend = bendTable(look.viewCurves, STEPS);
      const white = viewWhite(look.whiteBalance);
      numbers.fill(0);
      numbers.set([2 ** exposure, 1 / gamma, viewTransform === 'FILMIC' ? 1 : 0, 0]);
      if (white) for (let k = 0; k < 3; k++) numbers.set(white.slice(k * 3, k * 3 + 3), (1 + k) * 4);
      numbers.set([...(bend?.black ?? [0, 0, 0]), bend ? 1 : 0, ...(bend?.scale ?? [1, 1, 1]), white ? 1 : 0], 16);
      if (bend) { numbers.set([...bend.below, ...bend.above], 24); numbers.set(bend.table, 32); }
      gl.bindBuffer(gl.UNIFORM_BUFFER, this.buffer);
      gl.bufferData(gl.UNIFORM_BUFFER, numbers, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.UNIFORM_BUFFER, null);
    }
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, this.buffer);
  }

  /** A colour of light as it is then seen, for what is not drawn by a program. */
  shown([r, g, b]) {
    const [x, y, z] = this.look ? toDisplay({ width: 1, height: 1, data: [r, g, b, 1] }, this.look) : [r, g, b].map((c) => c * 255);
    return new THREE.Color().setRGB(x / 255, y / 255, z / 255, this.look ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace);
  }

  dispose() { this.renderer.domElement.removeEventListener('webglcontextlost', this.lost); if (this.buffer) this.renderer.getContext().deleteBuffer(this.buffer); this.lost(); }
}

/** Lines, marks and handles keep their own colours, whatever the picture is seen through. */
export function keepColours(...parts) {
  for (const part of parts) part?.traverse((o) => { for (const m of [o.material].flat()) if (m?.toneMapped) m.toneMapped = false; });
}
