// WebGL slide transitions on bitmaps of both slides (PowerPoint: Shred, Fracture, Crush, Peel Off,
// Page Curl, Airplane, Origami, Dissolve, Ripple, Honeycomb, Glitter, Vortex, Wind; Keynote:
// Confetti, Grid, Mosaic, Shimmer, Sparkle, Twist, Color Planes, Droplet).
// Two programs: a full-screen fragment shader (two textures) and a "pieces" mesh shader that
// moves / folds / flips the slide cut into strips, cells, shards or hexagons in 3D.
import { transitionInfo } from './catalog.js';

const FRAG_MODES = { ripple: 1, droplet: 2, colorPlanes: 3, dissolve: 4, pageCurl: 5, peelOff: 6, vortex: 7, shimmer: 8 };
const PIECE_MODES = { shred: 1, fracture: 2, crush: 3, origami: 4, airplane: 5, glitter: 6, honeycomb: 7, confetti: 8, sparkle: 9, mosaic: 10, twist: 11, wind: 12, grid: 13 };
export const GL_EFFECTS = [...Object.keys(FRAG_MODES), ...Object.keys(PIECE_MODES)];

const VS_FULL = `attribute vec2 aPos; varying vec2 v; void main(){ v = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5); gl_Position = vec4(aPos, 0.0, 1.0); }`;
const FS_FULL = `precision mediump float;
uniform sampler2D uFrom; uniform sampler2D uTo; uniform float uP; uniform vec2 uRes; uniform int uMode; uniform vec2 uDir; uniform vec2 uCenter;
varying vec2 v;
float rnd(vec2 c){ return fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453); }
vec4 A(vec2 u){ return texture2D(uFrom, clamp(u, 0.0, 1.0)); }
vec4 B(vec2 u){ return texture2D(uTo, clamp(u, 0.0, 1.0)); }
void main(){
  vec2 uv = v; float p = uP; float asp = uRes.x / uRes.y;
  if (uMode == 1 || uMode == 2) {
    vec2 c = uMode == 2 ? vec2(0.5) : uCenter;
    vec2 d = (uv - c) * vec2(asp, 1.0); float len = length(d);
    float front = p * (uMode == 2 ? 1.3 : 1.9);
    float amp = (uMode == 2 ? 0.025 : 0.035) * (1.0 - p);
    vec2 off = len > 0.0 ? (d / len) * sin(len * (uMode == 2 ? 60.0 : 40.0) - p * 40.0) * amp / vec2(asp, 1.0) : vec2(0.0);
    float m = smoothstep(front - 0.12, front, len);
    if (uMode == 2) { gl_FragColor = mix(B(uv + off), A(uv + off * 0.5), m); return; }
    gl_FragColor = mix(B(uv + off * (1.0 - m)), A(uv + off), m);
  } else if (uMode == 3) {
    float k = sin(p * 3.14159);
    vec2 o = uDir * 0.06 * k;
    vec4 a = vec4(A(uv - o).r, A(uv).g, A(uv + o).b, 1.0);
    vec4 b = vec4(B(uv + o).r, B(uv).g, B(uv - o).b, 1.0);
    gl_FragColor = mix(a, b, smoothstep(0.3, 0.7, p));
  } else if (uMode == 4) {
    float r = rnd(floor(uv * uRes / 3.0));
    gl_FragColor = r < p ? B(uv) : A(uv);
  } else if (uMode == 5 || uMode == 6) {
    // page curl / peel off: the page wraps round a cylinder (radius R) whose axis moves along n;
    // seen from above, a point lies on the flat page, on the cylinder (front or back side) or on
    // the part already turned over (back side up)
    float PI = 3.14159265;
    vec2 q = vec2(uv.x * asp, uv.y);
    vec2 n = normalize(uDir);
    float c1 = n.x * asp, c2 = n.y, c3 = n.x * asp + n.y;
    float s0 = min(min(0.0, c1), min(c2, c3)), s1 = max(max(0.0, c1), max(c2, c3));
    float R = uMode == 6 ? 0.09 : 0.13;
    float pos = mix(s1 + R, s0 - R, p);
    float x = dot(q, n);
    float d = x - pos;
    float backMix = uMode == 6 ? 0.82 : 0.6;
    if (d < 0.0) {
      float sb = pos + PI * R - d;
      vec2 sqb = q + n * (sb - x); vec2 sub = vec2(sqb.x / asp, sqb.y);
      if (sb <= s1 && sub.x >= 0.0 && sub.x <= 1.0 && sub.y >= 0.0 && sub.y <= 1.0) { gl_FragColor = vec4(mix(A(sub).rgb, vec3(0.97), backMix) * 0.93, 1.0); return; }
    }
    if (d >= 0.0 && d <= R) {
      float th2 = PI - asin(d / R);
      float s2 = pos + R * th2;
      vec2 sq2 = q + n * (s2 - x); vec2 su2 = vec2(sq2.x / asp, sq2.y);
      if (s2 <= s1 && su2.x >= 0.0 && su2.x <= 1.0 && su2.y >= 0.0 && su2.y <= 1.0) {
        float light = 0.55 + 0.45 * sin(th2) + 0.25 * (1.0 - d / R);
        gl_FragColor = vec4(mix(A(su2).rgb, vec3(0.97), backMix) * clamp(light, 0.0, 1.1), 1.0); return;
      }
      float th1 = asin(d / R);
      float s1b = pos + R * th1;
      vec2 sq1 = q + n * (s1b - x); vec2 su1 = vec2(sq1.x / asp, sq1.y);
      if (s1b <= s1 && su1.x >= 0.0 && su1.x <= 1.0 && su1.y >= 0.0 && su1.y <= 1.0) { gl_FragColor = vec4(A(su1).rgb * (0.55 + 0.45 * cos(th1)), 1.0); return; }
    }
    if (d < 0.0) { gl_FragColor = A(uv); return; }
    float shadow = 1.0 - 0.45 * (1.0 - smoothstep(0.0, R * 1.4, d - R));
    gl_FragColor = vec4(B(uv).rgb * (d > R ? shadow : 0.6), 1.0);
  } else if (uMode == 7) {
    vec2 c = vec2(0.5); vec2 d = (uv - c) * vec2(asp, 1.0); float len = length(d);
    float ang = (1.0 - smoothstep(0.0, 0.9, len)) * sin(p * 3.14159) * 9.0 * sign(uDir.x + uDir.y + 0.001);
    float cs = cos(ang), sn = sin(ang);
    vec2 r = vec2(d.x * cs - d.y * sn, d.x * sn + d.y * cs) / vec2(asp, 1.0) + c;
    gl_FragColor = mix(A(r), B(r), smoothstep(0.35, 0.65, p));
  } else if (uMode == 8) {
    float band = 1.0 - smoothstep(0.0, 0.18, abs(uv.x + uv.y * 0.4 - p * 1.8 + 0.2));
    float sp = step(0.985, rnd(floor(uv * uRes / 4.0) + floor(p * 20.0))) * sin(p * 3.14159);
    vec4 c = mix(A(uv), B(uv), smoothstep(0.25, 0.75, p));
    gl_FragColor = vec4(c.rgb + band * 0.45 + sp, 1.0);
  } else gl_FragColor = mix(A(uv), B(uv), p);
}`;

const VS_PIECE = `precision highp float;
attribute vec2 aUV; attribute vec2 aC; attribute vec4 aR;
uniform float uP; uniform int uMode; uniform vec2 uSize; uniform vec2 uDir; uniform mediump int uBg; uniform int uSub;
varying vec2 vUV; varying float vShade; varying vec2 vC; varying float vAlpha;
mat3 rx(float a){ float c = cos(a), s = sin(a); return mat3(1.0,0.0,0.0, 0.0,c,s, 0.0,-s,c); }
mat3 ry(float a){ float c = cos(a), s = sin(a); return mat3(c,0.0,-s, 0.0,1.0,0.0, s,0.0,c); }
mat3 rz(float a){ float c = cos(a), s = sin(a); return mat3(c,s,0.0, -s,c,0.0, 0.0,0.0,1.0); }
float seg(float p, float d, float len){ return clamp((p - d) / len, 0.0, 1.0); }
vec3 rotAxis(vec3 v, vec3 k, float a){ float c = cos(a), s = sin(a); return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c); }
void main(){
  vUV = aUV; vC = aC; vAlpha = 1.0;
  vec2 W = uSize;
  vec3 c = vec3((aC - 0.5) * W, 0.0);           // piece centre (px, from slide centre, y down)
  vec3 l = vec3((aUV - aC) * W, 0.0);            // vertex relative to the centre
  mat3 R = mat3(1.0); vec3 T = vec3(0.0); float S = 1.0;
  float p = uP;
  if (uBg == 1) { gl_Position = vec4((aUV.x - 0.5) * 2.0, -(aUV.y - 0.5) * 2.0, 0.999, 1.0); vShade = 1.0; return; }
  float along = dot(aC - 0.5, uDir) + 0.5;      // 0..1 along the option direction
  if (uMode == 1) {          // shred: strips (or particles) fall away
    float q = seg(p, aR.x * 0.35, 0.65);
    if (uSub == 0) { T = vec3((aR.y - 0.5) * 40.0 * q, q * q * W.y * 1.5, q * 120.0 * aR.z); R = rz((aR.w - 0.5) * 0.6 * q) * rx(q * 0.8); }
    else { T = vec3((aC.x - 0.5) * W.x * q * 1.5 + (aR.y - 0.5) * 300.0 * q, (aC.y - 0.5) * W.y * q * 1.5 + q * q * 200.0, q * 600.0 * aR.z); R = rz((aR.w - 0.5) * 6.0 * q) * ry(q * 4.0 * aR.x); vAlpha = 1.0 - q * q; }
  } else if (uMode == 2) {   // fracture: shards drop under gravity
    float q = seg(p, (1.0 - aC.y) * 0.25 + aR.x * 0.2, 0.55);
    T = vec3((aC.x - 0.5) * q * W.x * 0.35, q * q * W.y * 1.6, q * 260.0 * aR.y);
    R = rx((aR.z - 0.5) * 5.0 * q) * ry((aR.w - 0.5) * 5.0 * q) * rz((aR.x - 0.5) * 3.0 * q);
  } else if (uMode == 3) {   // crush: crumple into a ball, then it drops
    float q1 = clamp(p / 0.6, 0.0, 1.0), q2 = clamp((p - 0.6) / 0.4, 0.0, 1.0);
    float e = q1 * q1 * (3.0 - 2.0 * q1);
    T = -c * e * 0.92 + vec3(0.0, q2 * q2 * W.y * 1.2, e * 80.0 * (aR.x - 0.5));
    S = 1.0 - e * 0.85;
    R = rx((aR.y - 0.5) * 6.0 * e) * ry((aR.z - 0.5) * 6.0 * e) * rz((aR.w - 0.5) * 4.0 * e);
  } else if (uMode == 4) {   // origami: fold the sheet in half twice (real 3-D folds), then it drops away
    float side = uDir.x >= 0.0 ? 1.0 : -1.0;
    float f1 = smoothstep(0.0, 0.3, p), f2 = smoothstep(0.3, 0.58, p), f3 = smoothstep(0.58, 1.0, p);
    vec3 v = c + l;
    vec3 nn = vec3(0.0, 0.0, 1.0);
    if (aC.x < 0.5) { v = ry(-3.14159 * f1 * 0.985) * v; nn = ry(-3.14159 * f1 * 0.985) * nn; }
    if (aC.y < 0.5) { v = rx(3.14159 * f2 * 0.985) * v; nn = rx(3.14159 * f2 * 0.985) * nn; }
    mat3 G = rz(f3 * 2.2 * side) * rx(-f3 * 0.9);
    v = G * v; nn = G * nn;
    v = v * (1.0 - 0.85 * f3) + vec3(side * f3 * W.x * 0.35, f3 * f3 * W.y * 1.1, -f3 * 500.0);
    vShade = 0.55 + 0.45 * abs(nn.z);
    float D = 2.2 * max(W.x, W.y); float k = D / (D - v.z);
    gl_Position = vec4(v.x * k / (W.x * 0.5), -v.y * k / (W.y * 0.5), -v.z / (D * 4.0), 1.0);
    return;
  } else if (uMode == 5) {   // airplane: corners to the centre line, fold in half, wings, fly off
    float side = uDir.x >= 0.0 ? 1.0 : -1.0;
    float f1 = smoothstep(0.0, 0.25, p), f2 = smoothstep(0.25, 0.5, p), f3 = smoothstep(0.5, 0.62, p), f4 = smoothstep(0.6, 1.0, p);
    float region = floor(aR.x * 10.0 + 0.5);
    vec3 v = c + l;
    vec3 nn = vec3(0.0, 0.0, 1.0);
    vec3 top = vec3(0.0, -W.y * 0.5, 0.0);
    if (region == 0.0) { vec3 k1 = normalize(vec3(-1.0, 1.0, 0.0)); v = top + rotAxis(v - top, k1, 3.14159 * f1); nn = rotAxis(nn, k1, 3.14159 * f1); }
    if (region == 1.0) { vec3 k2 = normalize(vec3(1.0, 1.0, 0.0)); v = top + rotAxis(v - top, k2, -3.14159 * f1); nn = rotAxis(nn, k2, -3.14159 * f1); }
    float fold = 3.14159 * (0.98 * f2 - 0.38 * f3);
    if (region == 0.0 || region == 2.0) { v = ry(fold) * v; nn = ry(fold) * nn; }
    else { v = ry(-0.38 * 3.14159 * f3) * v; nn = ry(-0.38 * 3.14159 * f3) * nn; }
    mat3 G = rz(side * 1.5707 * f4) * rx(-0.5 * f4) * ry(side * 0.35 * f4);
    v = G * (v - top * f4);
    nn = G * nn;
    v = v * (1.0 - 0.75 * f4) + vec3(side * f4 * f4 * W.x * 1.3, -f4 * W.y * 0.45, -f4 * 300.0);
    vShade = 0.55 + 0.45 * abs(nn.z);
    float D = 2.2 * max(W.x, W.y); float k = D / (D - v.z);
    gl_Position = vec4(v.x * k / (W.x * 0.5), -v.y * k / (W.y * 0.5), -v.z / (D * 4.0), 1.0);
    return;
  } else if (uMode == 6 || uMode == 10 || uMode == 11 || uMode == 13) {   // flips: glitter, mosaic, twist, grid
    float d = uMode == 11 ? along * 0.55 : uMode == 13 ? length(aC - 0.5) * 0.7 + aR.x * 0.15 : along * 0.45 + aR.x * 0.25;
    float q = seg(p, d, uMode == 11 ? 0.45 : 0.5);
    float e = q * q * (3.0 - 2.0 * q);
    float lift = sin(e * 3.14159) * (uMode == 11 ? 40.0 : 120.0);
    if (uMode == 6 || uMode == 13) { R = ry(e * 3.14159); T = vec3(0.0, 0.0, lift); S = 1.0 - sin(e * 3.14159) * 0.25; }
    else { R = ry(e * 3.14159 * (uDir.x >= 0.0 ? 1.0 : -1.0)); T = vec3(0.0, 0.0, lift); }
  } else if (uMode == 7) {   // honeycomb: cells pop out towards the viewer
    float q = seg(p, aR.x * 0.5, 0.5);
    T = vec3(0.0, 0.0, q * 900.0); S = 1.0 - q * 0.6; R = rz(q * (aR.y - 0.5) * 3.0) * rx(q * (aR.z - 0.5) * 2.0); vAlpha = 1.0 - q;
  } else if (uMode == 8) {   // confetti
    float q = seg(p, aR.x * 0.3, 0.7);
    vec2 dir = normalize(aC - 0.5 + (aR.yz - 0.5) * 0.6);
    T = vec3(dir * q * W * 0.9 * (0.6 + aR.w), q * 500.0 * aR.y) + vec3(0.0, q * q * 260.0, 0.0);
    R = rx(q * 12.0 * aR.y) * ry(q * 10.0 * aR.z) * rz(q * 8.0 * aR.w); vAlpha = 1.0 - smoothstep(0.7, 1.0, q);
  } else if (uMode == 9) {   // sparkle
    float q = seg(p, aR.x * 0.6, 0.4);
    S = 1.0 - q; R = rz(q * 4.0 * (aR.y - 0.5)); T = vec3((aR.z - 0.5) * 30.0 * q, (aR.w - 0.5) * 30.0 * q, 0.0);
    vAlpha = 1.0 - q * q;
  } else if (uMode == 12) {  // wind
    float q = seg(p, along * 0.5 + aR.x * 0.15, 0.5);
    T = vec3(-uDir.x * q * q * W.x * 1.3 + 0.0, -q * 140.0 * aR.y + q * q * 80.0, q * 260.0 * aR.z);
    R = rz(-uDir.x * q * 3.0 * aR.w) * rx(q * 2.0 * aR.y); vAlpha = 1.0 - smoothstep(0.6, 1.0, q);
  }
  vec3 v = c + T + R * (l * S);
  vec3 nrm = R * vec3(0.0, 0.0, 1.0);
  vShade = 0.6 + 0.4 * abs(nrm.z);
  float D = 2.2 * max(W.x, W.y); float k = D / (D - v.z);
  gl_Position = vec4(v.x * k / (W.x * 0.5), -v.y * k / (W.y * 0.5), -v.z / (D * 4.0), 1.0);
}`;
const FS_PIECE = `precision mediump float;
uniform sampler2D uFrom; uniform sampler2D uTo; uniform mediump int uBg; uniform int uTwoSided; uniform int uSwap; uniform int uPaper;
varying vec2 vUV; varying float vShade; varying vec2 vC; varying float vAlpha;
void main(){
  vec4 fa = texture2D(uFrom, vUV), fb = texture2D(uTo, vUV);
  if (uBg == 1) { gl_FragColor = uSwap == 1 ? fa : fb; return; }
  vec4 c;
  if (uPaper == 1 && !gl_FrontFacing) c = vec4(mix(fa.rgb, vec3(0.96), 0.82), 1.0);
  else if (uTwoSided == 1 && !gl_FrontFacing) c = texture2D(uTo, vec2(2.0 * vC.x - vUV.x, vUV.y));
  else c = uSwap == 1 ? fb : fa;
  gl_FragColor = vec4(c.rgb * vShade, vAlpha);
}`;

function compile(gl, vs, fs) {
  const mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  const p = gl.createProgram();
  gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
}
function texture(gl, src, unit) {
  const t = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  return t;
}

/** Mesh of pieces: per-vertex aUV (2), aC (2), aR (4). */
export function buildPieces(effect, opt, aspect = 16 / 9) {
  let seed = 11;
  const R = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const verts = [];
  // one winding for every triangle (front faces = the slide's face)
  const tri = (pts, c, r) => { const [a, b, d] = pts; const cr = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]); for (const [x, y] of (cr > 0 ? [a, d, b] : pts)) verts.push(x, y, c[0], c[1], ...r); };
  const quad = (x0, y0, x1, y1, r = [R(), R(), R(), R()]) => { const c = [(x0 + x1) / 2, (y0 + y1) / 2]; tri([[x0, y0], [x1, y0], [x1, y1]], c, r); tri([[x0, y0], [x1, y1], [x0, y1]], c, r); };
  const grid = (cols, rows) => { for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) quad(c / cols, r / rows, (c + 1) / cols, (r + 1) / rows); };
  switch (effect) {
    case 'shred': if (opt === 'strips' || !opt) { for (let i = 0; i < 28; i++) quad(i / 28, 0, (i + 1) / 28, 1); } else grid(48, 27); break;
    case 'fracture': {
      const cols = 9, rows = 6, P = [];
      for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) P.push([c / cols + (c && c < cols ? (R() - 0.5) * 0.7 / cols : 0), r / rows + (r && r < rows ? (R() - 0.5) * 0.7 / rows : 0)]);
      const at = (c, r) => P[r * (cols + 1) + c];
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const a = at(c, r), b = at(c + 1, r), d = at(c, r + 1), e = at(c + 1, r + 1);
        for (const t of (R() < 0.5 ? [[a, b, e], [a, e, d]] : [[a, b, d], [b, e, d]])) tri(t, [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3], [R(), R(), R(), R()]);
      }
      break;
    }
    case 'crush': grid(16, 9); break;
    case 'origami': grid(8, 8); break;
    case 'airplane': {
      // regions: 0 top-left corner, 1 top-right corner, 2 left body, 3 right body (aR.x = region / 10)
      const yk = Math.min(1, 0.5 * aspect);
      const reg = (k) => [k / 10, 0.5, 0.5, 0.5];
      const fan = (poly, k) => { const cx = poly.reduce((t, q) => t + q[0], 0) / poly.length, cy = poly.reduce((t, q) => t + q[1], 0) / poly.length; for (let i = 0; i < poly.length; i++) tri([poly[i], poly[(i + 1) % poly.length], [cx, cy]], [cx, cy], reg(k)); };
      fan([[0, 0], [0.5, 0], [0, yk]], 0);
      fan([[0.5, 0], [1, 0], [1, yk]], 1);
      fan([[0.5, 0], [0.5, 1], [0, 1], [0, yk]], 2);
      fan([[0.5, 0], [1, yk], [1, 1], [0.5, 1]], 3);
      break;
    }
    case 'glitter': {
      // diamonds made of 4 triangles each, flipping as one
      const cols = 16, rows = 9;
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const x0 = c / cols, y0 = r / rows, x1 = (c + 1) / cols, y1 = (r + 1) / rows, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
        for (const [a, b] of [[[x0, y0], [x1, y0]], [[x1, y0], [x1, y1]], [[x1, y1], [x0, y1]], [[x0, y1], [x0, y0]]]) tri([a, b, [cx, cy]], [(a[0] + b[0] + cx) / 3, (a[1] + b[1] + cy) / 3], [R(), R(), R(), R()]);
      }
      break;
    }
    case 'honeycomb': {
      const rCell = 0.06, hx = rCell * Math.sqrt(3) / aspect, hy = rCell * 1.5;
      for (let row = -1; row * hy < 1 + hy; row++) for (let col = -1; col * hx < 1 + hx; col++) {
        const cx = col * hx + (row % 2 ? hx / 2 : 0), cy = row * hy;
        const r = [R(), R(), R(), R()];
        for (let k = 0; k < 6; k++) {
          const a0 = (k / 6) * Math.PI * 2 + Math.PI / 6, a1 = ((k + 1) / 6) * Math.PI * 2 + Math.PI / 6;
          tri([[cx, cy], [cx + Math.cos(a0) * rCell / aspect * 1.02, cy + Math.sin(a0) * rCell * 1.02], [cx + Math.cos(a1) * rCell / aspect * 1.02, cy + Math.sin(a1) * rCell * 1.02]], [cx, cy], r);
        }
      }
      break;
    }
    case 'confetti': grid(40, 24); break;
    case 'sparkle': grid(64, 36); break;
    case 'mosaic': grid(12, 7); break;
    case 'twist': for (let i = 0; i < 40; i++) quad(i / 40, 0, (i + 1) / 40, 1); break;
    case 'wind': grid(32, 18); break;
    case 'grid': grid(10, 6); break;
    default: grid(8, 5);
  }
  return new Float32Array(verts);
}

/**
 * Run a WebGL transition over `stage` (the slide-size show stage).
 * @returns { finished: Promise, finish(), cancel() } or null when WebGL is unavailable
 */
export function runGlTransition(tr, fromCv, toCv, size, stage) {
  const effect = tr.effect;
  const info = transitionInfo(effect) || {};
  const dir = tr.direction || info.def;
  const cv = document.createElement('canvas');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = Math.round(size.w * Math.min(dpr, 1.5)); cv.height = Math.round(size.h * Math.min(dpr, 1.5));
  cv.className = 'gl-transition';
  cv.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;z-index:4;pointer-events:none;background:#000';
  const gl = cv.getContext('webgl', { premultipliedAlpha: false, antialias: true, preserveDrawingBuffer: false });
  if (!gl) return null;
  stage.appendChild(cv);
  const dirV = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1], doubleLeft: [-0.7, -0.7], doubleRight: [0.7, -0.7], singleLeft: [-1, 0], singleRight: [1, 0] }[dir] || [1, 0];
  const center = { center: [0.5, 0.5], upLeft: [0, 0], upRight: [1, 0], downLeft: [0, 1], downRight: [1, 1] }[dir] || [0.5, 0.5];
  const texFrom = texture(gl, fromCv, 0), texTo = texture(gl, toCv, 1);
  let draw;
  if (FRAG_MODES[effect]) {
    const prog = compile(gl, VS_FULL, FS_FULL);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    gl.useProgram(prog);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const U = (n) => gl.getUniformLocation(prog, n);
    gl.uniform1i(U('uFrom'), 0); gl.uniform1i(U('uTo'), 1);
    gl.uniform1i(U('uMode'), FRAG_MODES[effect]);
    gl.uniform2f(U('uRes'), size.w, size.h);
    // page curl travels away from the side the new slide comes from
    const pd = effect === 'pageCurl' ? ({ singleLeft: [1, 0], singleRight: [-1, 0], doubleLeft: [1, 0.35], doubleRight: [-1, 0.35] }[dir] || [1, 0]) : effect === 'peelOff' ? (dir === 'right' ? [-0.8, 0.6] : [0.8, 0.6]) : dirV;
    gl.uniform2f(U('uDir'), pd[0] || -1, pd[1] || 0);
    gl.uniform2f(U('uCenter'), center[0], center[1]);
    const uP = U('uP');
    draw = (p) => { gl.viewport(0, 0, cv.width, cv.height); gl.uniform1f(uP, p); gl.drawArrays(gl.TRIANGLES, 0, 6); };
  } else {
    const prog = compile(gl, VS_PIECE, FS_PIECE);
    gl.useProgram(prog);
    const swapIn = effect === 'shred' && dir === 'particlesIn';
    const mesh = buildPieces(effect, dir, size.w / size.h);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
    const stride = 8 * 4;
    const at = (n, size2, off) => { const l = gl.getAttribLocation(prog, n); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size2, gl.FLOAT, false, stride, off * 4); };
    at('aUV', 2, 0); at('aC', 2, 2); at('aR', 4, 4);
    const bgBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, bgBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0.5, 0.5, 0, 0, 0, 0, 1, 0, 0.5, 0.5, 0, 0, 0, 0, 1, 1, 0.5, 0.5, 0, 0, 0, 0, 0, 0, 0.5, 0.5, 0, 0, 0, 0, 1, 1, 0.5, 0.5, 0, 0, 0, 0, 0, 1, 0.5, 0.5, 0, 0, 0, 0]), gl.STATIC_DRAW);
    const U = (n) => gl.getUniformLocation(prog, n);
    gl.uniform1i(U('uFrom'), 0); gl.uniform1i(U('uTo'), 1);
    gl.uniform1i(U('uMode'), PIECE_MODES[effect]);
    gl.uniform2f(U('uSize'), size.w, size.h);
    gl.uniform2f(U('uDir'), dirV[0], dirV[1]);
    gl.uniform1i(U('uSub'), effect === 'shred' && dir && dir !== 'strips' ? 1 : 0);
    const flips = ['glitter', 'mosaic', 'twist', 'grid'].includes(effect);
    gl.uniform1i(U('uTwoSided'), flips ? 1 : 0);
    gl.uniform1i(U('uPaper'), effect === 'origami' || effect === 'airplane' ? 1 : 0);
    const uP = U('uP'), uBg = U('uBg'), uSwap = U('uSwap');
    const bind = (b) => { gl.bindBuffer(gl.ARRAY_BUFFER, b); at('aUV', 2, 0); at('aC', 2, 2); at('aR', 4, 4); };
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    draw = (p) => {
      gl.viewport(0, 0, cv.width, cv.height);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniform1f(uP, swapIn ? 1 - p : p);
      gl.uniform1i(uSwap, swapIn ? 1 : 0);
      if (!flips) { gl.disable(gl.DEPTH_TEST); bind(bgBuf); gl.uniform1i(uBg, 1); gl.drawArrays(gl.TRIANGLES, 0, 6); }
      gl.enable(gl.DEPTH_TEST);
      bind(buf); gl.uniform1i(uBg, 0); gl.drawArrays(gl.TRIANGLES, 0, mesh.length / 8);
    };
  }
  const dur = Math.max(0.1, tr.duration ?? 1.2) * 1000;
  let raf = 0, done = false, resolve;
  const finished = new Promise((r) => { resolve = r; });
  const t0 = performance.now();
  const stop = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* */ }
    cv.remove();
    resolve();
  };
  const frame = () => {
    const k = Math.min(1, (performance.now() - t0) / dur);
    const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    draw(e);
    if (k >= 1) stop(); else raf = requestAnimationFrame(frame);
  };
  draw(0);
  raf = requestAnimationFrame(frame);
  return { finished, finish: stop, cancel: stop, playState: 'running' };
}
