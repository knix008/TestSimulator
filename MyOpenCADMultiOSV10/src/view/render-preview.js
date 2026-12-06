// The Render workbench's fast "preview" picture: rasterised physically based materials (three.js) under the
// project's environment (sky, colour, gradient or picture as an equirect radiance map, prefiltered for the
// reflections), its lights with shadow maps, and a shadow-catching or solid ground. Many frames are accumulated
// in a float buffer with sub-pixel jitter (anti-aliasing), a sun / spot / point light that moves a little on its
// disc (soft shadows), a sky light that walks the upper hemisphere (contact shadows) and an aperture (depth of
// field). The mean is tone mapped (ACES). It needs only WebGL 1-class features, so it works on low-end GPUs and the
// software renderer, where the path tracer would be slow.
//
//   const p = new PreviewRenderer();
//   p.setup({ bodies: [{ geometry, look, uv?, picture? }], camera, target, box, environment: { map, sun }, lights, settings });
//
// Picture textures: a body whose look has a picture (and the decoded image as `picture`) multiplies its base
// colour by it, placed like the path tracer does — by the triangle's coordinates (`uv`, projection.js) where it
// has them, else from three sides blended by the normal; one tile is 100 mm × the texture size.
//   p.start({ onProgress, onDone }); … p.stop();
import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import { srgbToLinear } from './pt/env.js';
import { POWER_SCALE } from '../wb/render-lib.js';

const QUAD_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const ACCUM_FRAG = `uniform sampler2D tPrev; uniform sampler2D tNew; uniform float weight; varying vec2 vUv;
void main() { vec4 a = texture2D(tPrev, vUv); vec4 b = texture2D(tNew, vUv); gl_FragColor = mix(a, b, weight); }`;
const SHOW_FRAG = `uniform sampler2D tAccum; uniform float exposure; varying vec2 vUv;
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
vec3 toSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main() { vec4 c = texture2D(tAccum, vUv); gl_FragColor = vec4(toSrgb(aces(max(c.rgb, 0.0) * exposure)), 1.0); }`;
/**
 * A non-indexed copy of a body's geometry with `projUv` (u, v in mm, 1 = the triangle has coordinates) for the
 * picture shader.
 */
function picturedGeometry(geometry, uv) {
  const pos = geometry.getAttribute('position'), nrm = geometry.getAttribute('normal'), index = geometry.index;
  const n = Math.floor((index ? index.count : pos.count) / 3);
  const P = new Float32Array(n * 9), N = new Float32Array(n * 9), U = new Float32Array(n * 9);
  for (let t = 0; t < n; t++) for (let c = 0; c < 3; c++) {
    const i = index ? index.getX(3 * t + c) : 3 * t + c, o = 9 * t + 3 * c;
    P[o] = pos.getX(i); P[o + 1] = pos.getY(i); P[o + 2] = pos.getZ(i);
    if (nrm) { N[o] = nrm.getX(i); N[o + 1] = nrm.getY(i); N[o + 2] = nrm.getZ(i); }
    if (uv?.ok?.[t]) { U[o] = uv.tri[6 * t + 2 * c]; U[o + 1] = uv.tri[6 * t + 2 * c + 1]; U[o + 2] = 1; }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('projUv', new THREE.BufferAttribute(U, 3));
  if (!nrm) g.computeVertexNormals();
  return g;
}

const NL = String.fromCharCode(10);
/** Makes a physical material multiply its base colour by a picture (by coordinates, else from three sides). */
function addPicture(mat, texture, scale) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPic = { value: texture };
    shader.uniforms.uPicScale = { value: 0.01 / Math.max(1e-3, scale) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', ['#include <common>', 'attribute vec3 projUv;', 'varying vec3 vProjUv;', 'varying vec3 vPicPos;', 'varying vec3 vPicNrm;'].join(NL))
      .replace('#include <begin_vertex>', ['#include <begin_vertex>', 'vProjUv = projUv;', 'vPicPos = (modelMatrix * vec4(transformed, 1.0)).xyz;', 'vPicNrm = normalize(mat3(modelMatrix) * objectNormal);'].join(NL));
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D uPic; uniform float uPicScale; varying vec3 vProjUv; varying vec3 vPicPos; varying vec3 vPicNrm;
vec3 pictureColour() {
  if (vProjUv.z > 0.5) return texture2D(uPic, vProjUv.xy * uPicScale).rgb;
  vec3 w = pow(abs(normalize(vPicNrm)), vec3(4.0)); w /= (w.x + w.y + w.z);
  vec3 q = vPicPos * uPicScale;
  return texture2D(uPic, q.yz).rgb * w.x + texture2D(uPic, q.xz).rgb * w.y + texture2D(uPic, q.xy).rgb * w.z;
}`)
      .replace('#include <map_fragment>', ['#include <map_fragment>', 'diffuseColor.rgb *= pictureColour();'].join(NL));
  };
  mat.customProgramCacheKey = () => 'picture';
}

// The environment dome: the equirect map (Z up, u from +X toward +Y, v from the zenith) looked up by direction.
const DOME_VERT = 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const DOME_FRAG = `uniform sampler2D map; uniform float rot; varying vec3 vDir;
void main() { vec3 d = normalize(vDir); float u = (atan(d.y, d.x) - rot) / 6.28318530718 + 0.5; float v = acos(clamp(d.z, -1.0, 1.0)) / 3.14159265359;
  gl_FragColor = vec4(texture2D(map, vec2(fract(u), v)).rgb, 1.0); }`;

/** The i-th number of the Halton sequence in `base`. */
function halton(i, base) { let f = 1; let r = 0; let n = i + 1; while (n > 0) { f /= base; r += f * (n % base); n = Math.floor(n / base); } return r; }
const disk = (i, b1, b2) => { const r = Math.sqrt(halton(i, b1)); const a = 2 * Math.PI * halton(i, b2); return [r * Math.cos(a), r * Math.sin(a)]; };

/** The map as a half-float texture (linear filtering works everywhere). */
function mapTexture(map) {
  const half = new Uint16Array(map.data.length);
  for (let i = 0; i < map.data.length; i++) half[i] = THREE.DataUtils.toHalfFloat(Math.min(65000, map.data[i]));
  const t = new THREE.DataTexture(half, map.width, map.height, THREE.RGBAFormat, THREE.HalfFloatType);
  t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter; t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false; t.flipY = false; t.needsUpdate = true;
  return t;
}

const domeMaterial = (texture, rot) => new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, vertexShader: DOME_VERT, fragmentShader: DOME_FRAG, uniforms: { map: { value: texture }, rot: { value: rot } } });
const lin = (hex) => { const c = srgbToLinear(hex); return new THREE.Color(c[0], c[1], c[2]); };
const strongest = (rgb) => Math.max(1e-9, ...rgb);

export class PreviewRenderer {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'render-canvas';
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    RectAreaLightUniformsLib.init();
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.accumMat = new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: ACCUM_FRAG, uniforms: { tPrev: { value: null }, tNew: { value: null }, weight: { value: 1 } }, depthTest: false, depthWrite: false });
    this.showMat = new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: SHOW_FRAG, uniforms: { tAccum: { value: null }, exposure: { value: 1 } }, depthTest: false, depthWrite: false });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.accumMat);
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.count = 0; this.running = false; this.frame = 0;
    this.own = [];
  }

  /** Half floats where the GPU can render to them, else 8 bits. */
  bufferType() {
    const gl = this.renderer.getContext();
    return gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float') ? THREE.HalfFloatType : THREE.UnsignedByteType;
  }

  /**
   * Builds the scene: bodies [{ geometry (shared, not disposed), look }], camera (a three camera, copied), target,
   * box (THREE.Box3), environment { map, sun: { dir, irradiance, cosMax } | null, rotation (rad) }, lights (specs of
   * render-lib lightSpec), settings { width, height, samples, exposure, ground, groundColor, dof, fStop, focus }.
   */
  setup({ bodies, camera, target, box, environment, lights = [], settings }) {
    this.stop();
    this.disposeScene();
    const s = settings; this.settings = s;
    const { width, height } = s;
    this.width = width; this.height = height;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    const type = this.bufferType();
    const rt = () => new THREE.WebGLRenderTarget(width, height, { type, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true });
    this.sampleRT = rt(); this.accum = [rt(), rt()];
    const scene = new THREE.Scene();
    // Environment: the map on a dome, prefiltered for reflections; and the same dome as the background.
    const tex = mapTexture(environment.map); this.own.push(tex);
    const envScene = new THREE.Scene();
    const envDome = new THREE.Mesh(new THREE.SphereGeometry(40, 64, 32), domeMaterial(tex, environment.rotation ?? 0));
    envScene.add(envDome);
    const pm = this.pmrem.fromScene(envScene, 0.02);
    this.own.push(pm, envDome.geometry, envDome.material);
    scene.environment = pm.texture;
    scene.environmentIntensity = 0.8;
    const bb = box && !box.isEmpty() ? box.clone() : new THREE.Box3(new THREE.Vector3(-50, -50, 0), new THREE.Vector3(50, 50, 50));
    const size = bb.getSize(new THREE.Vector3()).length() || 100;
    const centre = bb.getCenter(new THREE.Vector3());
    this.size = size; this.centre = centre;
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), domeMaterial(tex, environment.rotation ?? 0));
    this.dome.scale.setScalar(size * 200);
    this.dome.renderOrder = -1;
    this.dome.frustumCulled = false;
    this.own.push(this.dome.geometry, this.dome.material);
    scene.add(this.dome);
    // The model.
    for (const b of bodies) {
      const a = b.look;
      const mat = new THREE.MeshPhysicalMaterial({
        color: lin(a.color), metalness: a.metalness, roughness: Math.max(0.03, a.roughness), clearcoat: a.clearcoat, clearcoatRoughness: a.clearcoatRoughness,
        transparent: a.transmission > 0, opacity: 1 - 0.8 * a.transmission, depthWrite: a.transmission <= 0, ior: a.ior, specularIntensity: a.specular,
        sheen: a.class === 'rubber' ? 0.4 : 0, sheenRoughness: 0.8, side: THREE.DoubleSide,
        emissive: lin(a.emissive ?? '#000000'), emissiveIntensity: a.emissiveIntensity ?? 0,
      });
      this.own.push(mat);
      let geometry = b.geometry;
      if (a.texture === 'image' && b.picture) {
        const tex = new THREE.Texture(b.picture);
        tex.colorSpace = THREE.SRGBColorSpace; tex.flipY = false; tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = 4; tex.needsUpdate = true;
        geometry = picturedGeometry(b.geometry, b.uv);
        addPicture(mat, tex, a.textureScale ?? 1);
        this.own.push(tex, geometry);
      }
      const mesh = new THREE.Mesh(geometry, mat);
      mesh.castShadow = a.transmission < 0.9; mesh.receiveShadow = true;
      scene.add(mesh);
    }
    // Ground: the XY plane just under the model.
    const gz = bb.min.z - size * 0.0005;
    if (s.ground !== 'none') {
      const gmat = s.ground === 'floor' ? new THREE.MeshStandardMaterial({ color: lin(s.groundColor), roughness: 0.6, metalness: 0 }) : new THREE.ShadowMaterial({ opacity: 0.5, color: new THREE.Color('#000000') });
      const geo = new THREE.PlaneGeometry(size * 40, size * 40);
      this.own.push(gmat, geo);
      const ground = new THREE.Mesh(geo, gmat);
      ground.position.set(centre.x, centre.y, gz);
      ground.receiveShadow = true;
      scene.add(ground);
    }
    // Lights. Directional ones (the sky's sun, sun lights) and spots / points cast shadows; rectangles light only.
    const shadowed = (l, far) => {
      l.castShadow = true;
      l.shadow.mapSize.set(2048, 2048);
      l.shadow.bias = -0.0002; l.shadow.normalBias = size * 0.0008; l.shadow.radius = 1.5;
      if (l.isDirectionalLight) { const half = size * 0.75; Object.assign(l.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 0.01, far: size * 6 }); }
      else { l.shadow.camera.near = Math.max(0.1, size * 0.002); l.shadow.camera.far = far; }
      l.shadow.camera.updateProjectionMatrix();
    };
    this.moving = [];
    const directional = (dir, e, angle) => {
      const l = new THREE.DirectionalLight(new THREE.Color(e[0] / strongest(e), e[1] / strongest(e), e[2] / strongest(e)), strongest(e));
      shadowed(l);
      l.target.position.copy(centre);
      scene.add(l, l.target);
      this.moving.push({ light: l, kind: 'dir', dir: new THREE.Vector3(...dir).normalize(), angle });
    };
    if (environment.sun) directional(environment.sun.dir, environment.sun.irradiance, Math.acos(environment.sun.cosMax));
    for (const spec of lights) {
      if (!spec || spec.on === false) continue;
      const c = srgbToLinear(spec.color);
      if (spec.kind === 'sun') directional(spec.toLight, c.map((v) => v * spec.strength), ((spec.angle / 2) * Math.PI) / 180);
      else if (spec.kind === 'point' || spec.kind === 'spot') {
        const I = c.map((v) => (v * spec.power * POWER_SCALE) / (4 * Math.PI));
        const col = new THREE.Color(I[0] / strongest(I), I[1] / strongest(I), I[2] / strongest(I));
        const l = spec.kind === 'point' ? new THREE.PointLight(col, strongest(I), 0, 2) : new THREE.SpotLight(col, strongest(I), 0, (spec.angle * Math.PI) / 180, spec.softness, 2);
        l.position.set(...spec.position);
        shadowed(l, size * 20);
        if (l.isSpotLight) { l.target.position.set(...spec.position.map((v, i) => v + spec.direction[i] * 100)); scene.add(l.target); }
        scene.add(l);
        this.moving.push({ light: l, kind: 'pos', base: new THREE.Vector3(...spec.position), radius: spec.radius });
      } else if (spec.kind === 'area') {
        const L = c.map((v) => (v * spec.power * POWER_SCALE) / (Math.PI * spec.width * spec.height));
        const l = new THREE.RectAreaLight(new THREE.Color(L[0] / strongest(L), L[1] / strongest(L), L[2] / strongest(L)), strongest(L), spec.width, spec.height);
        l.position.set(...spec.position);
        // A rectangle light shines along its −Z: orient its frame like the light's placement.
        const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(...spec.xAxis), new THREE.Vector3(...spec.yAxis), new THREE.Vector3(...spec.direction).negate());
        l.quaternion.setFromRotationMatrix(m);
        scene.add(l);
        // Its shadows: a soft spot from its middle with the same power.
        const sp = new THREE.SpotLight(l.color.clone(), strongest(L) * spec.width * spec.height * 0.25, 0, Math.PI / 2.2, 1, 2);
        sp.position.set(...spec.position); sp.target.position.set(...spec.position.map((v, i) => v + spec.direction[i] * 100));
        sp.intensity *= 0.15; l.intensity *= 0.85;
        shadowed(sp, size * 20);
        scene.add(sp, sp.target);
        this.moving.push({ light: sp, kind: 'pos', base: new THREE.Vector3(...spec.position), radius: Math.min(spec.width, spec.height) * 0.4 });
      }
    }
    // The sky light: a dim shadowed light that walks the upper hemisphere (contact shadows on average).
    const up = environment.irradianceUp ?? [0.6, 0.6, 0.6];
    this.sky = new THREE.DirectionalLight(new THREE.Color(1, 1, 1), strongest(up) * 0.25);
    shadowed(this.sky);
    this.sky.target.position.copy(centre);
    scene.add(this.sky, this.sky.target);
    this.scene = scene;
    // The camera with the picture's aspect.
    this.baseCamera = camera.clone();
    const aspect = width / height;
    if (this.baseCamera.isPerspectiveCamera) this.baseCamera.aspect = aspect;
    else {
      const halfH = (this.baseCamera.top - this.baseCamera.bottom) / 2 / (this.baseCamera.zoom || 1);
      Object.assign(this.baseCamera, { left: -halfH * aspect, right: halfH * aspect, top: halfH, bottom: -halfH, zoom: 1 });
    }
    this.baseCamera.near = Math.max(0.01, size * 1e-4); this.baseCamera.far = size * 1000;
    this.baseCamera.updateProjectionMatrix();
    this.camera = this.baseCamera.clone();
    this.target = (target ?? centre).clone();
    this.focus = s.focus > 0 ? s.focus : this.baseCamera.position.distanceTo(this.target);
    this.exposure = s.exposure ?? 1;
    this.count = 0;
    return { width, height };
  }

  prepareSample(i) {
    const s = this.settings; const dist = this.size * 2.5;
    for (const m of this.moving) {
      const [dx, dy] = disk(i, 2, 5);
      if (m.kind === 'dir') {
        const d = m.dir.clone();
        const u = new THREE.Vector3().crossVectors(d, new THREE.Vector3(0, 0, 1)); if (u.lengthSq() < 1e-6) u.set(1, 0, 0); u.normalize();
        const v = new THREE.Vector3().crossVectors(u, d).normalize();
        const t = Math.tan(Math.max(0.004, m.angle) * 1.5);
        d.addScaledVector(u, dx * t).addScaledVector(v, dy * t).normalize();
        m.light.position.copy(this.centre).addScaledVector(d, dist);
        m.light.target.updateMatrixWorld();
      } else {
        m.light.position.copy(m.base).add(new THREE.Vector3(dx * m.radius, dy * m.radius, 0));
        m.light.target?.updateMatrixWorld();
      }
    }
    const [hx, hy] = disk(i, 5, 7);
    const hz = Math.sqrt(Math.max(0, 1 - hx * hx - hy * hy));
    this.sky.position.copy(this.centre).add(new THREE.Vector3(hx, hy, Math.max(0.1, hz)).normalize().multiplyScalar(dist));
    this.sky.target.updateMatrixWorld();
    const cam = this.camera;
    cam.copy(this.baseCamera);
    if (s.dof && s.fStop > 0 && cam.isPerspectiveCamera) {
      const [ax, ay] = disk(i, 3, 7);
      const r = (12 / Math.tan((cam.fov * Math.PI) / 360)) / s.fStop / 2;
      const fwd = new THREE.Vector3(); cam.getWorldDirection(fwd);
      const right = new THREE.Vector3().crossVectors(fwd, cam.up).normalize();
      const upv = new THREE.Vector3().crossVectors(right, fwd).normalize();
      const focusPoint = cam.position.clone().addScaledVector(fwd, this.focus);
      cam.position.addScaledVector(right, ax * r).addScaledVector(upv, ay * r);
      cam.lookAt(focusPoint);
    }
    const jx = i === 0 ? 0 : halton(i, 2) - 0.5; const jy = i === 0 ? 0 : halton(i, 3) - 0.5;
    cam.setViewOffset(this.width, this.height, jx, jy, this.width, this.height);
    cam.updateMatrixWorld();
    this.dome.position.copy(cam.position);
  }

  addSample() {
    const r = this.renderer;
    this.prepareSample(this.count);
    r.setRenderTarget(this.sampleRT); r.setClearColor(0x000000, 1); r.clear();
    r.render(this.scene, this.camera);
    const [prev, next] = this.accum;
    this.quad.material = this.accumMat;
    this.accumMat.uniforms.tPrev.value = prev.texture; this.accumMat.uniforms.tNew.value = this.sampleRT.texture;
    this.accumMat.uniforms.weight.value = 1 / (this.count + 1);
    r.setRenderTarget(next); r.render(this.quadScene, this.quadCam);
    this.accum = [next, prev];
    this.count += 1;
  }

  show() {
    const r = this.renderer;
    this.quad.material = this.showMat;
    this.showMat.uniforms.tAccum.value = this.accum[0].texture; this.showMat.uniforms.exposure.value = this.exposure;
    r.setRenderTarget(null); r.setClearColor(0x000000, 1); r.clear();
    r.render(this.quadScene, this.quadCam);
  }

  /** Renders the samples a few per animation frame (≈ budget ms each), showing the picture as it gets better. */
  start({ onProgress = null, onDone = null, budget = 24 } = {}) {
    this.stop();
    this.running = true;
    const started = performance.now();
    const total = this.settings.samples;
    const step = () => {
      if (!this.running) return;
      const t0 = performance.now();
      do { this.addSample(); } while (this.count < total && performance.now() - t0 < budget);
      this.show();
      this.ms = performance.now() - started;
      onProgress?.({ count: this.count, total, ms: this.ms, fraction: this.count / total });
      if (this.count >= total) { this.running = false; onDone?.({ count: this.count, ms: this.ms }); return; }
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  renderNow(n = this.settings.samples) { this.stop(); for (let i = 0; i < n; i++) this.addSample(); this.show(); return this.count; }
  stop() { this.running = false; cancelAnimationFrame(this.frame); this.frame = 0; }

  disposeScene() {
    for (const o of this.own) o.dispose?.();
    this.own = [];
    this.scene?.traverse((o) => { if (o.isLight) o.shadow?.map?.dispose(); });
    this.sampleRT?.dispose(); for (const a of this.accum ?? []) a.dispose();
    this.sampleRT = null; this.accum = null; this.scene = null;
  }

  dispose() {
    this.stop(); this.disposeScene();
    this.pmrem.dispose(); this.accumMat.dispose(); this.showMat.dispose(); this.quad.geometry.dispose();
    this.renderer.dispose(); this.renderer.forceContextLoss?.();
    this.canvas.remove();
  }
}
