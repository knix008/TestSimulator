// Looking through the scene's camera: the frame of the picture with the rest dimmed, guides for composing it, and pictures or
// footage behind or before the scene.
import * as THREE from 'three';
import { clipCamera, distortImage, isDistorted } from '../core/lensdist.js';
import { clipFrame, heldClipFrame } from './clipframes.js';
import { backgroundOf } from '../core/lens.js';
import { h, svg } from './dom.js';
import { safePath } from './presetui.js';
import { decodeImages } from './render.js';

const GUIDES = {
  THIRDS: 'M33.333 0V100M66.667 0V100M0 33.333H100M0 66.667H100', CENTER: 'M50 0V100M0 50H100', DIAGONAL: 'M0 0L100 100M100 0L0 100',
  GOLDEN: 'M38.197 0V100M61.803 0V100M0 38.197H100M0 61.803H100',
};

const lengthOf = (clip) => (clip.kind === 'IMAGES' ? clip.frames?.length ?? 0 : clip.length ?? 0);

export class CameraView {
  /** `after`: the canvas the frame lies on. */
  constructor(after, redraw) {
    this.redraw = redraw;
    this.guides = svg('<svg viewBox="0 0 100 100" preserveAspectRatio="none"><path vector-effect="non-scaling-stroke" d=""/></svg>');
    this.frame = h('div', { className: 'cam-frame', dataset: { testid: 'cam-frame' }, style: { display: 'none' } }, this.guides);
    after.after(this.frame);
    this.back = new THREE.Group();
    this.front = new THREE.Scene();
    this.quads = new Map(); // background → mesh
    this.straight = new Map(); // clip frame → without the lens's bend
    this.eye = new THREE.Camera();
  }

  quad() {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { map: { value: null }, place: { value: new THREE.Matrix3() }, alpha: { value: 1 } },
      vertexShader: 'uniform mat3 place; varying vec2 at; void main() { at = uv; gl_Position = vec4((place * vec3(position.xy, 1.0)).xy, 0.0, 1.0); }',
      fragmentShader: 'varying vec2 at; uniform sampler2D map; uniform float alpha; void main() { vec4 c = texture2D(map, at); gl_FragColor = vec4(c.rgb, c.a * alpha); }',
    }));
    mesh.frustumCulled = false;
    mesh.renderOrder = -1e6;
    return mesh;
  }

  /** The picture a background shows now, or null while it is being read. */
  pictureOf(doc, b, images) {
    if (b.source !== 'CLIP') {
      const image = doc.images.find((i) => i.id === b.image);
      if (image && images && !images[b.image] && this.asked !== image.dataUrl) { this.asked = image.dataUrl; decodeImages(doc, images).then(() => this.redraw(), () => {}); }
      return image ? images?.[b.image] ?? null : null;
    }
    const clip = doc.clips.find((c) => c.id === b.clip && c.kind !== 'SOUND');
    if (!clip || !lengthOf(clip)) return null;
    const n = Math.max(0, Math.min(lengthOf(clip) - 1, Math.round(doc.frame) - (clip.start ?? 1)));
    const held = heldClipFrame(clip, n);
    if (!held) { clipFrame(clip, n).then(() => this.redraw(), () => {}); return null; }
    const lens = clipCamera(clip);
    if (!b.undistorted || !(isDistorted(lens) || lens.cx != null || lens.cy != null)) return held;
    const key = `${clip.id}|${n}|${JSON.stringify(lens)}`;
    if (!this.straight.has(key)) {
      if (this.straight.size > 4) this.straight.clear();
      const flat = distortImage({ width: held.width, height: held.height, data: Float32Array.from(held.rgba) }, lens, 'UNDISTORT', clip);
      this.straight.set(key, { width: flat.width, height: flat.height, rgba: Uint8ClampedArray.from(flat.data) });
    }
    return this.straight.get(key);
  }

  hide() { this.frame.style.display = 'none'; this.back.visible = false; this.shown = false; }

  /** `share`: how much of the view the picture takes, across and down; `size`: the view in CSS pixels. */
  update(doc, data, share, size, { images, rendered = false } = {}) {
    this.shown = true;
    const [w, t] = [share[0] * size.w, share[1] * size.H];
    const aside = [share[2] ?? 0, share[3] ?? 0];
    Object.assign(this.frame.style, { display: '', left: `${(size.w * (1 + aside[0]) - w) / 2}px`, top: `${(size.H * (1 - aside[1]) - t) / 2}px`, width: `${w}px`, height: `${t}px` });
    const dim = data.passepartout === false ? 0 : data.passepartoutAlpha ?? 0.5;
    this.frame.style.setProperty('--dim', String(dim));
    const lines = [...Object.keys(GUIDES).filter((k) => data.guides?.includes(k)).map((k) => GUIDES[k]), ...(data.safeAreas ? [safePath(data)] : [])].join('');
    if (lines !== this.lines) { this.lines = lines; this.guides.firstElementChild.setAttribute('d', lines); }
    const used = new Set();
    for (const raw of data.showBackgrounds === false ? [] : data.backgrounds ?? []) {
      const b = backgroundOf(raw);
      const picture = b.show ? this.pictureOf(doc, b, images) : null;
      if (!picture) continue;
      let mesh = this.quads.get(raw);
      if (!mesh) this.quads.set(raw, mesh = this.quad());
      used.add(raw);
      const u = mesh.material.uniforms;
      if (u.map.value?.userData.of !== picture.rgba) {
        u.map.value?.dispose();
        const map = new THREE.DataTexture(new Uint8Array(picture.rgba.buffer, picture.rgba.byteOffset, picture.rgba.byteLength), picture.width, picture.height);
        Object.assign(map, { flipY: true, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, needsUpdate: true });
        map.userData.of = picture.rgba;
        u.map.value = map;
      }
      u.alpha.value = b.alpha;
      // The picture in the frame: as large as fits, as large as fills it, or stretched to it; then moved, turned and scaled.
      const shape = picture.width / picture.height;
      let [pw, ph] = [w, t];
      if (b.method !== 'STRETCH') { const fitted = (shape > w / t) === (b.method === 'FIT'); [pw, ph] = fitted ? [w, w / shape] : [t * shape, t]; }
      const [cos, sin] = [Math.cos((b.rotation * Math.PI) / 180), Math.sin((b.rotation * Math.PI) / 180)];
      const [kx, ky] = [pw * b.scale * (b.flipX ? -1 : 1), ph * b.scale * (b.flipY ? -1 : 1)];
      u.place.value.set((cos * kx) / size.w, (-sin * ky) / size.w, (2 * b.offset[0] * w) / size.w + aside[0], (sin * kx) / size.H, (cos * ky) / size.H, (2 * b.offset[1] * w) / size.H + aside[1], 0, 0, 1);
      mesh.material.side = THREE.DoubleSide;
      (b.depth === 'FRONT' ? this.front : this.back).add(mesh);
    }
    for (const [key, mesh] of this.quads) if (!used.has(key)) { mesh.removeFromParent(); mesh.material.uniforms.map.value?.dispose(); mesh.material.dispose(); mesh.geometry.dispose(); this.quads.delete(key); }
    // A rendered view has a world of its own behind everything.
    this.back.visible = !rendered;
  }

  /** What lies before the scene, once that is drawn. */
  drawFront(renderer) {
    if (!this.shown || !this.front.children.length) return;
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.front, this.eye);
    renderer.autoClear = clear;
  }

  dispose() {
    for (const mesh of this.quads.values()) { mesh.material.uniforms.map.value?.dispose(); mesh.material.dispose(); mesh.geometry.dispose(); }
    this.quads.clear();
    this.frame.remove();
  }
}
