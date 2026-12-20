// Volumes in the 3D view: a box whose shader marches through a 3D texture of the density, or shows one slice of it.
import * as THREE from 'three';

const INTERPOLATIONS = { CLOSEST: 0, LINEAR: 1, CUBIC: 2 };
const AXES = { AUTO: -1, X: 0, Y: 1, Z: 2 };

const VERTEX = 'out vec3 vWorld; void main() { vec4 w = modelMatrix * vec4(position, 1.0); vWorld = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }';
const FRAGMENT = `precision highp float; precision highp sampler3D;
  in vec3 vWorld; out vec4 outColor;
  uniform sampler3D density; uniform sampler3D flame; uniform float hasFlame; uniform mat4 toBox; uniform vec3 boxMin; uniform vec3 boxMax; uniform float sigma; uniform vec3 tint; uniform vec3 glow; uniform vec3 flameColor;
  uniform int smoothness; uniform int sliceAxis; uniform float sliceDepth; uniform bool sliced;
  // A cubic B-spline from eight linear samples.
  float cubic(sampler3D tex, vec3 uvw) {
    vec3 n = vec3(textureSize(tex, 0)), p = uvw * n - 0.5, i = floor(p), f = p - i, f2 = f * f, f3 = f2 * f;
    vec3 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0, w3 = f3 / 6.0, w2 = 1.0 - w0 - w1 - w3;
    vec3 a = w0 + w1, b = w2 + w3, lo = (i - 0.5 + w1 / a) / n, hi = (i + 1.5 + w3 / b) / n;
    vec3 k = vec3(0.0);
    float s = 0.0;
    for (int c = 0; c < 8; c++) {
      vec3 side = vec3(float(c & 1), float((c >> 1) & 1), float(c >> 2));
      vec3 w = mix(a, b, side);
      s += w.x * w.y * w.z * texture(tex, mix(lo, hi, side)).r;
    }
    return s;
  }
  float read(sampler3D tex, vec3 uvw) { return smoothness == 2 ? cubic(tex, uvw) : texture(tex, uvw).r; }
  void main() {
    vec3 world = normalize(vWorld - cameraPosition);
    vec3 ro = (toBox * vec4(cameraPosition, 1.0)).xyz, rd = (toBox * vec4(world, 0.0)).xyz;
    vec3 size = boxMax - boxMin;
    if (sliced) {
      int axis = sliceAxis;
      if (axis < 0) { vec3 d = abs(rd); axis = d.x > d.y && d.x > d.z ? 0 : d.y > d.z ? 1 : 2; }
      float t = (boxMin[axis] + size[axis] * sliceDepth - ro[axis]) / rd[axis];
      vec3 uvw = (ro + rd * t - boxMin) / size;
      uvw[axis] = sliceDepth;
      if (t <= 0.0 || any(lessThan(uvw, vec3(0.0))) || any(greaterThan(uvw, vec3(1.0)))) discard;
      float d = read(density, uvw), f = hasFlame > 0.5 ? read(flame, uvw) : 0.0;
      float a = 1.0 - exp(-d * sigma * 0.5);
      outColor = vec4(tint * a + f * flameColor * 0.1, max(a, min(1.0, f)));
      return;
    }
    vec3 t0 = (boxMin - ro) / rd, t1 = (boxMax - ro) / rd;
    vec3 a = min(t0, t1), b = max(t0, t1);
    float near = max(max(max(a.x, a.y), a.z), 0.0), far = min(min(b.x, b.y), b.z);
    const int STEPS = 64;
    float dt = max(0.0, far - near) / float(STEPS);
    vec3 color = vec3(0.0); float tr = 1.0;
    for (int i = 0; i < STEPS && tr > 0.01; i++) {
      vec3 uvw = (ro + rd * (near + (float(i) + 0.5) * dt) - boxMin) / size;
      float d = read(density, uvw);
      float f = hasFlame > 0.5 ? read(flame, uvw) : 0.0;
      float step_ = exp(-d * sigma * dt);
      color += tr * (1.0 - step_) * (tint * (0.45 + 0.55 * uvw.z) + glow) + tr * dt * f * flameColor * 0.5;
      tr *= step_;
    }
    outColor = vec4(color, 1.0 - tr);
  }`;

function texture(data, n, interpolation) {
  const tex = new THREE.Data3DTexture(data, n[0], n[1], n[2]);
  tex.format = THREE.RedFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = tex.magFilter = interpolation === 'CLOSEST' ? THREE.NearestFilter : THREE.LinearFilter;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

/** What draws one volume of sceneVolumes. `display`: the volume object's viewport settings. */
export function volumeMesh(v, display = {}) {
  const box = v.box ?? v;
  const toBox = new THREE.Matrix4();
  if (v.inverse) { const m = v.inverse; toBox.set(m[0], m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], m[9], m[10], m[11], 0, 0, 0, 1); }
  const size = box.max.map((x, k) => x - box.min[k]);
  const geometry = new THREE.BoxGeometry(size[0], size[1], size[2]);
  geometry.translate((box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2);
  const toWorld = toBox.clone().invert();
  geometry.applyMatrix4(toWorld);
  const how = display.interpolation ?? 'LINEAR';
  const material = new THREE.ShaderMaterial({
    // Seen from within too, so its far faces are drawn; a mirrored box has them the other way round.
    glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, side: toWorld.determinant() < 0 ? THREE.FrontSide : THREE.BackSide, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    uniforms: {
      density: { value: texture(v.density, v.n, how) }, flame: { value: v.flame ? texture(v.flame, v.n, how) : null }, hasFlame: { value: v.flame ? 1 : 0 },
      toBox: { value: toBox }, boxMin: { value: new THREE.Vector3(...box.min) }, boxMax: { value: new THREE.Vector3(...box.max) },
      sigma: { value: v.sigma * (display.displayDensity ?? 1) }, tint: { value: new THREE.Vector3(...v.albedo) }, glow: { value: new THREE.Vector3(...v.emission) }, flameColor: { value: new THREE.Vector3(...v.flameColor) },
      smoothness: { value: INTERPOLATIONS[how] ?? 1 }, sliced: { value: Boolean(display.useSlice) }, sliceAxis: { value: AXES[display.sliceAxis] ?? -1 }, sliceDepth: { value: display.sliceDepth ?? 0.5 },
    },
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.raycast = () => {};
  mesh.renderOrder = 5;
  return mesh;
}
