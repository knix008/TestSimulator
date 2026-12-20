// The clays of solid shading: a picture of a lit ball, looked up by the way a surface faces the viewer.
import * as THREE from 'three';
import { MATCAPS } from '../core/viewops.js';

const SIZE = 256;
const held = new Map();

/** The ball of one clay as pixels, the lowest row first: light from the upper left, with the shine it has. */
export function matcapPixels(name, flip = false, size = SIZE) {
  const m = MATCAPS[name];
  const out = new Uint8Array(size * size * 4);
  const light = [-0.45, 0.6, 0.66];
  const half = (() => { const h = [light[0], light[1], light[2] + 1]; const l = Math.hypot(...h); return h.map((c) => c / l); })();
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let [x, y] = [((i + 0.5) / size) * 2 - 1, ((j + 0.5) / size) * 2 - 1];
    const r = Math.hypot(x, y);
    if (r > 0.999) { x *= 0.999 / r; y *= 0.999 / r; }
    const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
    if (flip) x = -x;
    const at = (j * size + i) * 4;
    let c;
    if (m.normals) c = [(flip ? -x : x) * 0.5 + 0.5, y * 0.5 + 0.5, z * 0.5 + 0.5];
    else {
      const lit = Math.max(0, (x * light[0] + y * light[1] + z * light[2]) * 0.5 + 0.5);
      const [a, b, k] = lit < 0.6 ? [m.dark, m.mid, lit / 0.6] : [m.mid, m.light, (lit - 0.6) / 0.4];
      const s = k * k * (3 - 2 * k);
      const shine = m.shine * Math.max(0, x * half[0] + y * half[1] + z * half[2]) ** m.size;
      c = a.map((v, n) => Math.min(1, v + (b[n] - v) * s + shine));
    }
    out.set([c[0] * 255, c[1] * 255, c[2] * 255, 255], at);
  }
  return out;
}

/** The material to draw with; made once for every clay. */
export function matcapFor(name, flip = false, xray = false) {
  const key = `${name}|${flip}|${xray}`;
  if (held.has(key)) return held.get(key);
  const map = new THREE.DataTexture(matcapPixels(name, flip), SIZE, SIZE);
  Object.assign(map, { colorSpace: THREE.SRGBColorSpace, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, needsUpdate: true });
  const material = new THREE.MeshMatcapMaterial({ matcap: map, side: THREE.DoubleSide, transparent: xray, opacity: xray ? 0.5 : 1, depthWrite: !xray });
  held.set(key, material);
  return material;
}
