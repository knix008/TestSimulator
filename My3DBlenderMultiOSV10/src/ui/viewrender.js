// The path-traced view: when the Rendered view holds still, the path tracer fills it in, more samples each time round, denoised on the way.
// While it moves, and until the first samples are there, the caller draws its quick picture. The scene goes to the workers only when it changed.
import * as THREE from 'three';
import { buildRenderScene, denoiseImage, toDisplay } from '../core/pathtracer.js';
import { denoiseSettings } from '../core/nodes-denoise.js';
import { cameraDescription, openingOf } from '../core/lens.js';
import { denoise } from '../platform/denoiser.js';

const STILL = 140; // ms without a change before it starts
const REST = 20000;
const ROWS = 8;

/** The rendered view's settings: which engine, how many samples, and how many screen pixels to one of the picture. */
export const viewSettings = (render) => ({ engine: render.viewEngine ?? 'REALTIME', samples: render.viewSamples ?? 64, pixels: render.viewPixels ?? 2 });

/** What the path tracer calls a camera, from one of the viewport's. `data`: the scene camera looked through, for its depth of field. */
export function cameraFor(camera, data = null, picture = null) {
  if (data?.kind === 'PANO' && picture) return { ...cameraDescription(data, camera.matrixWorld, picture.width, picture.height), window: picture.share };
  const e = camera.matrixWorld.elements;
  const unit = (i, s = 1) => { const l = Math.hypot(e[i], e[i + 1], e[i + 2]) || 1; return [(s * e[i]) / l, (s * e[i + 1]) / l, (s * e[i + 2]) / l]; };
  const p = camera.projectionMatrix.elements;
  const flat = Boolean(camera.isOrthographicCamera);
  return {
    kind: flat ? 'ORTHO' : 'PERSP', position: [e[12], e[13], e[14]], right: unit(0), up: unit(4), forward: unit(8, -1),
    tanHalf: flat ? 1 : 1 / p[0], orthoScale: flat ? 2 / p[0] : 6, shift: flat ? [-p[12] / p[0], -p[13] / p[5]] : [p[8] / p[0], p[9] / p[5]],
    ...openingOf(data),
  };
}

/** A camera that sees only a part { x0, x1, y0, y1 } (0 to 1, y going up) of its picture of w by h pixels, with the size of that part. */
export function cropCamera(view, { x0, x1, y0, y1 }, w, h) {
  const half = view.kind === 'ORTHO' ? view.orthoScale / 2 : view.tanHalf;
  const share = x1 - x0;
  const aside = [view.shift[0] + (x0 + x1 - 1) * half, view.shift[1] + ((y0 + y1 - 1) * half * h) / w];
  const size = [Math.max(1, Math.round(w * share)), Math.max(1, Math.round(h * (y1 - y0)))];
  return [{ ...view, shift: aside, ...(view.kind === 'ORTHO' ? { orthoScale: view.orthoScale * share } : { tanHalf: view.tanHalf * share }) }, ...size];
}

export class ViewRender {
  constructor(renderer, redraw) {
    Object.assign(this, { renderer, redraw, workers: [], key: '', sceneKey: '', job: 0, done: 0, denoised: false, ready: false, timer: null });
    this.texture = null;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, toneMapped: false, uniforms: { map: { value: null } },
      vertexShader: 'varying vec2 at; void main() { at = vec2(uv.x, 1.0 - uv.y); gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'varying vec2 at; uniform sampler2D map; void main() { gl_FragColor = vec4(texture2D(map, at).rgb, 1.0); }',
    }));
    this.quad.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.quad);
    this.camera = new THREE.Camera();
  }

  /** Draws what it has for this view; false when there is nothing yet. `width`, `height`: the canvas in device pixels. */
  draw(whole, camera, { width, height, images, data = null, share = null, moving = false, only = null, region = null }) {
    const s = viewSettings(whole.render);
    // In Local View the other objects are as if hidden from renders.
    if (only && (this.local?.of !== whole || this.local.rev !== whole._rev || this.local.ids !== [...only].join())) this.local = { of: whole, rev: whole._rev, ids: [...only].join(), doc: { ...whole, objects: whole.objects.map((o) => (only.has(o.id) ? o : { ...o, hideRender: true })) } };
    const doc = only ? this.local.doc : whole;
    let [w, h] = [Math.max(16, Math.round(width / s.pixels)), Math.max(16, Math.round(height / s.pixels))];
    let view = cameraFor(camera, data, share && { share, width: doc.render.width, height: doc.render.height });
    const part = region && !view.pano && !view.script ? region : null;
    if (part) [view, w, h] = cropCamera(view, part, w, h);
    const sceneKey = `${doc._rev ?? 0}|${doc.frame}|${Object.keys(images ?? {}).length}|${only ? this.local.ids : ''}`;
    const key = `${sceneKey}|${w}|${h}|${JSON.stringify(view)}`;
    if (key !== this.key) {
      this.key = key;
      this.stop();
      this.timer = setTimeout(() => this.begin(doc, view, w, h, images ?? {}, sceneKey, s), moving ? STILL * 2 : STILL);
    }
    if (!this.ready) return false;
    const { renderer } = this;
    const kept = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;
    if (part) { const k = renderer.getPixelRatio(); renderer.setViewport((part.x0 * width) / k, (part.y0 * height) / k, ((part.x1 - part.x0) * width) / k, ((part.y1 - part.y0) * height) / k); }
    renderer.render(this.scene, this.camera);
    if (part) renderer.setViewport(0, 0, width / renderer.getPixelRatio(), height / renderer.getPixelRatio());
    renderer.toneMapping = kept;
    return true;
  }

  stop() {
    clearTimeout(this.timer);
    clearTimeout(this.resting);
    this.job++;
    this.ready = false;
    this.done = 0;
    this.resting = setTimeout(() => this.release(), REST);
  }

  release() { for (const w of this.workers) w.terminate(); this.workers = []; this.sceneKey = ''; }

  async begin(doc, camera, width, height, images, sceneKey, { samples }) {
    const job = ++this.job;
    clearTimeout(this.resting);
    if (!this.workers.length) {
      const count = Math.max(1, Math.min(16, (navigator.hardwareConcurrency || 4) - 2));
      for (let i = 0; i < count; i++) this.workers.push(new Worker(new URL('../platform/view-worker.js', import.meta.url), { type: 'module' }));
      this.sceneKey = '';
    }
    if (this.sceneKey !== sceneKey) {
      const scene = buildRenderScene(doc, { images, width, height });
      scene.images = images;
      this.settings = scene.settings;
      for (const w of this.workers) w.postMessage({ type: 'scene', scene });
      this.sceneKey = sceneKey;
    }
    for (const w of this.workers) w.postMessage({ type: 'view', camera, width, height });
    const all = denoiseSettings(doc.render);
    const d = all.viewport.enabled ? all.viewport : null;
    const neural = d?.method === 'NEURAL';
    const image = () => ({ width, height, data: new Float32Array(width * height * 4) });
    const [sum, albedo, normal] = [image(), neural && d.passes !== 'NONE' ? image() : null, neural && d.passes === 'ALBEDO_NORMAL' ? image() : null];
    const guide = Boolean(albedo);
    const share = (src, n) => src && { width, height, data: src.data.map((v) => v / n) };
    let n = 0;
    while (n < samples && job === this.job) {
      // One, one, two, four …: the first picture at once, the later ones worth their while.
      const more = Math.min(samples - n, Math.max(1, Math.min(16, n)));
      const whole = await this.round(job, height, { firstSample: n, samples: more, guide }, (m) => {
        for (let i = 0, at = m.y0 * width * 4; i < m.data.length; i++) sum.data[at + i] += m.data[i];
        if (m.guide) for (const [to, rows] of [[albedo, m.guide.albedo], [normal, m.guide.normal]]) if (to) for (let i = 0, at = m.y0 * width * 4; i < rows.length; i += 3, at += 4) { to.data[at] += rows[i]; to.data[at + 1] += rows[i + 1]; to.data[at + 2] += rows[i + 2]; }
      });
      if (!whole || job !== this.job) return;
      n += more;
      let picture = share(sum, n);
      this.denoised = false;
      if (d && n >= d.startSample) {
        // A failed network still leaves the plain picture.
        if (neural) picture = await denoise({ color: picture, albedo: share(albedo, n), normal: share(normal, n), hdr: true, prefilter: d.prefilter }, { quality: d.quality, device: all.device }).then((x) => { this.denoised = true; return x; }, (error) => { this.problem = error.message; return picture; });
        else { picture = denoiseImage(picture, 1, 0.35); this.denoised = true; }
        if (job !== this.job) return;
      }
      this.show(picture, n);
    }
    if (job === this.job) this.resting = setTimeout(() => this.release(), REST);
  }

  /** One round of samples over all rows, handed out as workers come free. False when the view changed meanwhile. */
  round(job, height, what, take) {
    return new Promise((resolve) => {
      let next = 0;
      let left = Math.ceil(height / ROWS);
      const feed = (w) => { if (next >= height) return; const y0 = next; next = Math.min(height, next + ROWS); w.postMessage({ type: 'rows', job, y0, y1: next, ...what }); };
      for (const w of this.workers) {
        w.onerror = (e) => { this.problem = e.message; resolve(false); };
        w.onmessage = ({ data: m }) => {
          if (job !== this.job) { resolve(false); return; }
          if (m.job !== job) return;
          take(m);
          if (--left === 0) resolve(true); else feed(w);
        };
        feed(w);
        feed(w);
      }
    });
  }

  show(picture, samples) {
    const { exposure, gamma, viewTransform, viewCurves, whiteBalance } = this.settings;
    const pixels = toDisplay(picture, { exposure, gamma, viewTransform, viewCurves, whiteBalance });
    const { width, height } = picture;
    if (this.texture?.image.width !== width || this.texture.image.height !== height) {
      this.texture?.dispose();
      this.texture = new THREE.DataTexture(new Uint8Array(width * height * 4), width, height);
      this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
      this.quad.material.uniforms.map.value = this.texture;
    }
    this.texture.image.data.set(pixels);
    this.texture.needsUpdate = true;
    Object.assign(this, { done: samples, ready: true });
    this.redraw();
  }

  dispose() { this.stop(); clearTimeout(this.resting); this.release(); this.texture?.dispose(); this.quad.geometry.dispose(); this.quad.material.dispose(); }
}
