// The fixed programs of the GPU path tracer. A path is one pixel of some textures; each step of every path runs as one draw of each
// program over all of them: find the next surface, (materials say what is there: gpunodes.js), gather light, go on. Splitting it this
// way keeps each program small enough to compile quickly, whatever the number of materials.
import { LIGHT, LIGHT_TEXELS, MEDIA, VOLUME_TEXELS } from './gpulight.js';
import { DRAW, LOBES } from './gpulobes.js';
import { surfaceCode } from './gpusurface.js';
export { LIGHT_TEXELS, VOLUME_TEXELS };

/** Layers of the sums over samples: the picture, the passes (AO and mist beside the first two), what lies behind shadow catchers, and how often one was seen. */
export const SUM_LAYERS = { image: 0, passes: 1, behind: 14, caught: 15, count: 16 };
/** Order of the passes in those layers. */
export const SUM_PASSES = ['Diffuse Direct', 'Diffuse Indirect', 'Glossy Direct', 'Glossy Indirect', 'Transmission Direct', 'Transmission Indirect', 'Volume Direct', 'Volume Indirect', 'Emit', 'Environment', 'Diffuse Color', 'Glossy Color', 'Transmission Color'];
export const FACE_TEXELS = 4;

export const outputs = (n, first = 0, most = n) => Array.from({ length: n }, (_, i) => (i >= first && i < first + most ? `layout(location=${i - first}) out vec4 O${i};` : `vec4 O${i};`)).join('\n');
/** A program for a card that writes only `most` layers at once: one text for each part of its `n` outputs, the others being worked out and dropped. */
export const splitOutputs = (source, n, most) => (n <= most ? [source] : Array.from({ length: Math.ceil(n / most) }, (_, i) => source.replace(outputs(n), outputs(n, i * most, most))));

export const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp usampler2D;
precision highp sampler3D;
precision highp sampler2DArray;
#define PI 3.14159265358979
#define px ivec2(gl_FragCoord.xy)
uniform ivec2 uTile;
uniform int uSample, uStep, uSeed, uBounces, uMatAt;
uniform sampler2D uTris, uFaces, uData;
vec4 fetch(sampler2D s, int i) { int w = textureSize(s, 0).x; return texelFetch(s, ivec2(i % w, i / w), 0); }
vec4 layer(sampler2DArray s, int i) { return texelFetch(s, ivec3(px, i), 0); }

uint rs;
uvec4 scramble(uvec4 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  v ^= v >> 16u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  return v;
}
/** Random numbers of one stage of one step of one sample of one pixel: two programs asking for the same stage get the same ones. */
void stage(int n) { ivec2 p = px + uTile; uvec4 h = scramble(uvec4(p.x, p.y, uSample, uStep * 32 + n) + uvec4(0, 0, 0, uint(uSeed) * 7919u)); rs = h.x ^ h.w; }
float rnd() {
  rs = rs * 747796405u + 2891336453u;
  uint w = ((rs >> ((rs >> 28u) + 4u)) ^ rs) * 277803737u;
  w = (w >> 22u) ^ w;
  return float(w >> 8u) / 16777216.0;
}
void basis(vec3 n, out vec3 t, out vec3 b) { vec3 r = abs(n.z) < 0.99 ? vec3(0, 0, 1) : vec3(1, 0, 0); t = normalize(cross(r, n)); b = cross(n, t); }
vec3 cosineDir(vec3 n) {
  vec3 t, b; basis(n, t, b);
  float a = 2.0 * PI * rnd(), r2 = rnd(), r = sqrt(r2);
  return normalize(t * r * cos(a) + b * r * sin(a) + n * sqrt(max(0.0, 1.0 - r2)));
}
float schlick(float c, float f0) { return f0 + (1.0 - f0) * pow(max(0.0, 1.0 - c), 5.0); }
struct Ray { int kind; bool singular; vec4 counts; };
const int CAMERA = 0, DIFFUSE = 1, GLOSSY = 2, TRANSMISSION = 3, VOLUME = 4, SHADOW = 5;
/** A direction at a cosine from another, turned about it. */
vec3 turned(vec3 d, float z, float s, float a) { vec3 side = normalize(cross(abs(d.z) < 0.9 ? vec3(0, 0, 1) : vec3(1, 0, 0), d)); return normalize(d * z + side * s * cos(a) + cross(d, side) * s * sin(a)); }
vec3 turned(vec3 d, float z, float a) { return turned(d, z, sqrt(max(0.0, 1.0 - z * z)), a); }
float top(vec3 v) { return max(v.x, max(v.y, v.z)); }
/** How far off a surface rays start: more where the numbers of the place are coarser. */
float lift(vec3 p) { return max(1e-4, 2e-6 * top(abs(p))); }
vec3 shine(vec3 f0, float c) { return f0 + (1.0 - f0) * pow(max(0.0, 1.0 - c), 5.0); }
`;

// The path, as five layers. `depth`: how often it has scattered; nothing has yet while it is zero. `noted`: the passes have the first
// surface already. `ray`: what it is now and how often it did what (diffuse, glossy, transparent, transmission), for the trees that ask.
export const PATH_LAYERS = 5;
export const PATH = `
uniform sampler2DArray uPath;
struct Path { vec3 ro, rd, thr; float depth, alpha; int lobe; float obj, mat; bool caught, alive, skySeen, sunSeen, noted; Ray ray; vec2 screen; };
Path loadPath() {
  vec4 a = layer(uPath, 0), b = layer(uPath, 1), c = layer(uPath, 2), d = layer(uPath, 3);
  Path p; p.ro = a.xyz; p.depth = a.w; p.rd = b.xyz; p.alpha = b.w; p.thr = c.xyz; p.alive = p.depth >= 0.0;
  int code = int(c.w), n = int(d.w);
  p.lobe = code & 7; p.ray.kind = (code >> 3) & 7; p.caught = (code & 64) != 0; p.ray.singular = (code & 128) != 0; p.skySeen = (code & 256) != 0; p.sunSeen = (code & 512) != 0; p.noted = (code & 1024) != 0;
  p.obj = d.x; p.mat = d.y; p.ray.counts = vec4(n & 63, (n >> 6) & 63, (n >> 12) & 63, n >> 18);
  p.screen = layer(uPath, 4).xy;
  return p;
}`;
const SAVE_PATH = `
void savePath(Path p) {
  vec4 k = min(p.ray.counts, 63.0);
  O0 = vec4(p.ro, p.alive ? p.depth : -1.0); O1 = vec4(p.rd, p.alpha);
  O2 = vec4(p.thr, float(p.lobe + p.ray.kind * 8 + (p.caught ? 64 : 0) + (p.ray.singular ? 128 : 0) + (p.skySeen ? 256 : 0) + (p.sunSeen ? 512 : 0) + (p.noted ? 1024 : 0)));
  O3 = vec4(p.obj, p.mat, 0, k.x + k.y * 64.0 + k.z * 4096.0 + k.w * 262144.0); O4 = vec4(p.screen, 0, 0);
}`;

// Where a ray met a triangle. uTris: three corners, a texture coordinate's U beside each. uFaces: three normals with the Vs, then material and object.
export const VERTEX = (f) => `
struct Vert { vec3 hitPos, pos, n; vec2 uv; vec3 w; float t; int tri, mat, obj, place, info; bool entering; };
Vert vertOf(int tri, float t, float b1, float b2, vec3 rd) {
  Vert v; v.tri = tri; v.t = t;
  v.w = vec3(1.0 - b1 - b2, b1, b2);
  vec4 A = fetch(uTris, v.tri * 3), B = fetch(uTris, v.tri * 3 + 1), C = fetch(uTris, v.tri * 3 + 2);
  vec4 a = fetch(uFaces, v.tri * 4), b = fetch(uFaces, v.tri * 4 + 1), c = fetch(uFaces, v.tri * 4 + 2), d = fetch(uFaces, v.tri * 4 + 3);
  v.mat = int(d.x); v.obj = int(d.y); v.place = int(d.z); v.info = int(d.w);
  v.uv = vec2(A.w, a.w) * v.w.x + vec2(B.w, b.w) * v.w.y + vec2(C.w, c.w) * v.w.z;
  v.hitPos = A.xyz * v.w.x + B.xyz * v.w.y + C.xyz * v.w.z;
  v.n = normalize(a.xyz * v.w.x + b.xyz * v.w.y + c.xyz * v.w.z);
  v.entering = dot(v.n, rd) < 0.0;
  v.pos = v.hitPos;
  // The shadow terminator: up onto the tangent planes of the corners.
  if (v.entering) v.pos -= v.w.x * min(0.0, dot(v.hitPos - A.xyz, a.xyz)) * a.xyz + v.w.y * min(0.0, dot(v.hitPos - B.xyz, b.xyz)) * b.xyz + v.w.z * min(0.0, dot(v.hitPos - C.xyz, c.xyz)) * c.xyz;
  else v.n = -v.n;
  return v;
}`;
export const MET = (f) => `
uniform sampler2DArray uHit;
${f.media ? 'uniform sampler2DArray uVol;' : ''}
Vert loadVert(Path p) {
  vec4 H = layer(uHit, 0);
  if (H.y < 0.0) { Vert v; v.tri = v.mat = v.obj = -1; return v; }
  return vertOf(int(H.y), H.x, H.z, H.w, p.rd);
}
/** Whether the path ends or scatters in a medium before any surface. */
bool inVolume() { ${f.media ? 'return layer(uVol, 0).w != -1.0;' : 'return false;'} }`;

export const TRACE = (f) => `
uniform sampler2D uNodes;
struct Hit { float t; int tri; float u; float v; };
Hit trace(vec3 o, vec3 d, float tMax, bool any) {
  Hit h = Hit(tMax, -1, 0.0, 0.0);
  vec3 e = vec3(abs(d.x) < 1e-12 ? 1e-12 : d.x, abs(d.y) < 1e-12 ? 1e-12 : d.y, abs(d.z) < 1e-12 ? 1e-12 : d.z);
  vec3 inv = 1.0 / e;
  int stack[${f.stack}]; int sp = 0, n = 0;
  for (int guard = 0; guard < 1000000; guard++) {
    vec4 A = fetch(uNodes, n * 2), B = fetch(uNodes, n * 2 + 1);
    vec3 a = (A.xyz - o) * inv, b = (B.xyz - o) * inv, mn = min(a, b), mx = max(a, b);
    float tn = max(max(mn.x, mn.y), mn.z), tf = min(min(mx.x, mx.y), mx.z) * 1.0000005;
    if (tn <= tf && tf >= 0.0 && tn <= h.t) {
      int kind = int(A.w), at = int(B.w);
      if (kind < 0) {
        // Inner: the left child is next in line; the nearer one along the splitting axis goes first.
        int axis = -kind - 1;
        bool flip = (axis >= 3) != ((axis % 3 == 0 ? e.x : axis % 3 == 1 ? e.y : e.z) < 0.0);
        stack[sp++] = flip ? n + 1 : at;
        n = flip ? at : n + 1;
        continue;
      }
      for (int t = at; t < at + kind; t++) {
        vec3 p0 = fetch(uTris, t * 3).xyz, e1 = fetch(uTris, t * 3 + 1).xyz - p0, e2 = fetch(uTris, t * 3 + 2).xyz - p0;
        vec3 q = cross(d, e2);
        float det = dot(e1, q);
        if (abs(det) < 1e-12) continue;
        float k = 1.0 / det;
        vec3 s = o - p0;
        float u = dot(s, q) * k;
        if (u < 0.0 || u > 1.0) continue;
        vec3 r = cross(s, e1);
        float v = dot(d, r) * k;
        if (v < 0.0 || u + v > 1.0) continue;
        float dist = dot(e2, r) * k;
        if (dist > 1e-5 && dist < h.t) { h.t = dist; h.tri = t; h.u = u; h.v = v; if (any) return h; }
      }
    }
    if (sp == 0) break;
    n = stack[--sp];
  }
  return h;
}`;

const OBJECTS = '\nuniform int uObjectAt;';
const CATCHER = `${OBJECTS}
bool isCatcher(Path p, Vert v) { return p.depth == 0.0 && v.tri >= 0 && fetch(uData, uObjectAt + v.obj).y > 0.5; }`;
const SKY_FLAGS = '\nuniform bool uSkySun, uSkyTable;';

// What was decided for a path at a surface, read by every program after the one that decides.
const CHOICE = `
uniform sampler2DArray uNext;
const int PASS = 0, STOP = 1, HOLE = 2, PORTAL = 3, GO = 4, CAUGHT = 5;
struct Choice { int act, kind, cls; bool ok, under, below, spread, deep, behind; vec3 d, weight; float rough; };
Choice loadChoice() {
  vec4 a = layer(uNext, 0), b = layer(uNext, 1); int k = int(a.w);
  return Choice(k & 7, (k >> 8) & 7, (k >> 11) & 3, (k & 8192) != 0, (k & 8) != 0, (k & 16) != 0, (k & 32) != 0, (k & 64) != 0, (k & 128) != 0, a.xyz, b.xyz, b.w);
}`;

// ─────────────── the programs

export const cameraProgram = () => `${HEAD}${outputs(PATH_LAYERS)}
uniform vec2 uSize, uShift;
uniform vec3 uCamPos, uCamRight, uCamUp, uCamForward;
uniform float uTan, uOrtho, uAperture, uFocus, uBladeTurn, uRatio;
uniform int uBlades, uPano;
// Panoramas: their shift and the sensor's size; latitudes and longitudes; heights on the cylinder, the fisheye's width and lens; its polynomial.
uniform vec4 uPanoFilm, uPanoTurns, uPanoLens;
uniform float uPanoCurve[5];
/** The CPU engine's own random numbers, for the first sample: the passes that keep one sample are then the same on both. */
uint ms;
float mulberry() { ms += 0x6d2b79f5u; uint t = ms; t = (t ^ (t >> 15u)) * (t | 1u); t ^= t + (t ^ (t >> 7u)) * (t | 61u); return float((t ^ (t >> 14u)) >> 8u) / 16777216.0; }
float pick() { return uSample == 0 ? mulberry() : rnd(); }
/** lensPoint of core/lens.js. */
vec2 lensPoint() {
  float u = pick(), v = pick();
  vec2 at;
  if (uBlades < 3) { float a = 2.0 * PI * v; at = sqrt(u) * vec2(cos(a), sin(a)); }
  else {
    float n = float(uBlades), corner = min(n - 1.0, floor(u * n)), s = sqrt(u * n - corner), p = 1.0 - s, q = v * s, half_ = PI / n, turn = uBladeTurn + corner * 2.0 * half_;
    vec2 a = vec2((p + q) * cos(half_), (p - q) * sin(half_));
    at = vec2(cos(turn) * a.x - sin(turn) * a.y, sin(turn) * a.x + cos(turn) * a.y);
  }
  return vec2(at.x / uRatio, at.y) * uAperture;
}
vec3 fisheye(float theta, vec2 p, float r) { float phi = (p.y < 0.0 ? -1.0 : 1.0) * acos(r > 0.0 ? clamp(p.x / r, -1.0, 1.0) : 0.0); return vec3(cos(theta), -cos(phi) * sin(theta), sin(phi) * sin(theta)); }
/** panoDirection of core/lens.js: ahead, left, up; whether the picture shows anything there. */
bool panorama(vec2 at, out vec3 way) {
  at += uPanoFilm.xy;
  vec2 film = (at - 0.5) * uPanoFilm.zw, round_ = at * 2.0 - 1.0;
  float r = length(film), turn = mix(-uPanoTurns.z, -uPanoTurns.w, at.x), wide = uPanoLens.z, lens = uPanoLens.w;
  way = vec3(1, 0, 0);
  if (uPano == 1) way = normalize(vec3(1, tan((0.5 - at.x) * PI * 0.5), tan((at.y - 0.5) * PI * 0.5)));
  else if (uPano == 2) {
    float k = dot(round_, round_);
    if (k > 1.0) return false;
    float y = -sqrt(max(0.0, 1.0 - k));
    way = vec3(2.0 * y * y - 1.0, 2.0 * y * round_.x, -2.0 * y * round_.y);
  } else if (uPano == 3) { r = length(round_); if (r > 1.0) return false; way = fisheye(r * wide * 0.5, round_, r); }
  else if (uPano == 4) { if (r > 2.0 * lens * sin(wide * 0.25)) return false; way = fisheye(2.0 * asin(min(1.0, r / (2.0 * lens))), film, r); }
  else if (uPano == 5) { float a = 0.0; for (int i = 4; i >= 0; i--) a = a * r + uPanoCurve[i]; if (abs(a) > 0.5 * wide) return false; way = fisheye(-a, film, r); }
  else if (uPano == 6) way = normalize(vec3(cos(turn), sin(turn), mix(uPanoLens.x, uPanoLens.y, at.y)));
  else { float b = mix(uPanoTurns.x, uPanoTurns.y, at.y); way = vec3(cos(b) * cos(turn), cos(b) * sin(turn), sin(b)); }
  return true;
}
void main() {
  ivec2 p = px + uTile;
  O0 = vec4(0, 0, 0, -1); O1 = vec4(0); O2 = vec4(0); O3 = vec4(0); O4 = vec4(0);
  if (p.x >= int(uSize.x) || p.y >= int(uSize.y)) return;
  ms = uint(p.y * 65537 + p.x * 257 + uSeed + 1);
  stage(0);
  float jx = pick(), jy = pick();
  vec2 place = (vec2(p) + vec2(jx, jy)) / uSize, at = place * 2.0 - 1.0;
  at.y = -at.y;
  float aspect = uSize.x / uSize.y;
  vec3 ro = uCamPos, rd;
  if (uPano >= 0) {
    vec3 way;
    if (!panorama(vec2(place.x, 1.0 - place.y), way)) return;
    rd = normalize(uCamForward * way.x - uCamRight * way.y + uCamUp * way.z);
    if (uAperture > 0.0) {
      vec3 side = normalize(uCamRight - rd * dot(uCamRight, rd));
      vec2 q = lensPoint();
      vec3 off = side * q.x + cross(side, rd) * q.y;
      ro += off;
      rd = normalize(rd * uFocus - off);
    }
  } else {
    bool flat_ = uOrtho > 0.0;
    float half_ = flat_ ? uOrtho * 0.5 : uTan;
    vec3 film = uCamRight * (at.x * half_ + uShift.x) + uCamUp * (at.y * half_ / aspect + uShift.y);
    if (flat_) { ro += film; rd = uCamForward; } else { film += uCamForward; rd = normalize(film); }
    if (uAperture > 0.0) {
      vec3 sharp = ro + (flat_ ? rd : film) * uFocus;
      vec2 q = lensPoint();
      ro += uCamRight * q.x + uCamUp * q.y;
      rd = normalize(sharp - ro);
    }
  }
  O0 = vec4(ro, 0.0); O1 = vec4(rd, 0.0); O2 = vec4(1, 1, 1, 0); O3 = vec4(-1, -1, 0, 0); O4 = vec4(place.x, 1.0 - place.y, 0, 0);
}`;

export const intersectProgram = (f) => `${HEAD}${outputs(1)}${PATH}${TRACE(f)}
void main() {
  Path p = loadPath();
  if (!p.alive) { O0 = vec4(-2, -1, 0, 0); return; }
  Hit h = trace(p.ro, p.rd, 1e30, false);
  O0 = h.tri < 0 ? vec4(1e30, -1, 0, 0) : vec4(h.t, float(h.tri), h.u, h.v);
}`;

/**
 * Through all the media up to the surface: where the path scatters (w: the medium, −1 nowhere, −2 the light is lost), its colour from there on with how
 * far forward the medium throws it, and what glowed on the way (w: 1 when anything did).
 */
export const volumeProgram = (f, kit) => `${HEAD}${outputs(3)}${PATH}${kit}${MEDIA(f)}
uniform sampler2DArray uHit;
void main() {
  Path p = loadPath();
  O0 = vec4(0, 0, 0, -1); O1 = vec4(p.thr, 0); O2 = vec4(0);
  if (!p.alive) return;
  stage(2);
  float tMax = min(1e6, layer(uHit, 0).x), near[MEDIA], far[MEDIA], t = 0.0;
  for (int i = 0; i < MEDIA; i++) { float a, b; if (!span(i, p.ro, p.rd, tMax, a, b) || b <= a) { a = 1.0; b = 0.0; } near[i] = a; far[i] = b; }
  vec3 carry = p.thr;
  for (int guard = 0; guard < 8192; guard++) {
    float sigma = 0.0, next = 1e30;
    for (int i = 0; i < MEDIA; i++) { if (t >= far[i]) continue; if (t < near[i]) { next = min(next, near[i]); continue; } sigma += about(i, 0).w; next = min(next, far[i]); }
    if (next == 1e30) { O1 = vec4(carry, 0); return; }
    if (sigma <= 0.0) { t = next; continue; }
    float stride = -log(1.0 - rnd()) / sigma;
    if (t + stride >= next) { t = next; continue; }
    t += stride;
    float pick = rnd() * sigma; int which = -1;
    for (int i = 0; i < MEDIA; i++) { if (t >= far[i] || t < near[i]) continue; which = i; pick -= about(i, 0).w; if (pick <= 0.0) break; }
    if (which < 0) continue;
    vec3 at = p.ro + p.rd * t;
    Med m = mediumAt(which, at);
    float most = max(about(which, 0).w, top(m.total));
    if (top(m.glow) > 0.0) { O2.rgb += carry * m.glow / most; O2.w = 1.0; }
    // Scatter as often as the light carried would, else go on with what is left: right for every colour at once.
    vec3 w = max(vec3(1e-6), carry);
    float hits = dot(w, m.scatter), all = dot(w, m.scatter + max(vec3(0), most - m.total)), chance = all > 0.0 ? hits / all : 0.0;
    if (chance > 0.0 && rnd() < chance) { O0 = vec4(at, float(which)); O1 = vec4(carry * m.scatter / (most * chance), m.g); return; }
    carry *= max(vec3(0), 1.0 - m.total / most) / (chance < 1.0 ? 1.0 - chance : 1.0);
    if (top(carry) < 1e-3) { if (rnd() > 0.2) break; carry *= 5.0; }
  }
  O0.w = -2.0; O1 = vec4(0);
}`;

/** The world's light where a path left the scene, and behind a shadow catcher in a random direction. */
export const worldProgram = (f, kit) => `${HEAD}${outputs(1)}${PATH}${VERTEX(f)}${MET(f)}${kit}${f.catchers ? surfaceCode(f, false) + CATCHER : ''}
uniform bool uFilmTransparent;
void main() {
  Path p = loadPath();
  O0 = vec4(0);
  if (!p.alive || inVolume()) return;
  Vert v = loadVert(p);
  if (v.tri < 0) { if ((p.depth > 0.0 || !uFilmTransparent) && !p.skySeen) O0 = vec4(worldAt(p.rd, p.ray, p.depth, p.sunSeen), 1); return; }
  ${f.catchers ? 'if (isCatcher(p, v)) { Surf s = loadSurf(); stage(5); O0 = vec4(worldAt(cosineDir(s.normal), Ray(CAMERA, false, vec4(0)), 0.0, false), 1); }' : ''}
}`;

/** What happens at each surface: through it, stopped, or on by one of its lobes; with the lobes' colours for the passes, and what sheen and coat let through of a glow below. */
export const chooseProgram = (f) => `${HEAD}${outputs(6)}${PATH}${VERTEX(f)}${MET(f)}${surfaceCode(f)}${f.subsurface ? TRACE(f) : ''}${LOBES(f)}${DRAW(f)}${CHOICE}${f.catchers ? CATCHER : ''}
void main() {
  O0 = O1 = O2 = O3 = O4 = vec4(0); O5 = vec4(1);
  Path p = loadPath();
  if (!p.alive || inVolume()) return;
  Vert v = loadVert(p);
  if (v.tri < 0) return;
  ${f.catchers ? 'if (isCatcher(p, v)) { O0.w = float(CAUGHT); return; }' : ''}
  Surf s = loadSurf();
  stage(1);
  if (s.alpha < 1.0 && rnd() >= s.alpha) {
    if (s.glowing > 0.5 && s.glowBelow > 0.5) { makeLobes(s, s.normal, v.n, -p.rd, v.entering, p.ray.counts.x > 0.0, false); O5 = vec4(Lcover, 1); }
    O0 = vec4(0, 0, 0, s.holdout > 0.5 ? HOLE : PASS);
    return;
  }
  bool stop = int(p.depth) >= uBounces, shown = s.glowBelow > 0.5 && dot(s.emission, s.emission) > 0.0;
  if ((s.portal > 0.5 || stop) && !shown) { O0.w = float(s.portal > 0.5 ? PORTAL : STOP); return; }
  bool deep = false;
  ${f.subsurface ? 'if (s.subsurface > 0.0 && v.entering && p.ray.counts.x == 0.0) deep = trace(v.hitPos - s.normal * 1e-3, -s.normal, 1e30, false).tri >= 0;' : ''}
  makeLobes(s, s.normal, v.n, -p.rd, v.entering, p.ray.counts.x > 0.0, deep);
  O5 = vec4(Lcover, 1);
  if (s.portal > 0.5 || stop) { O0.w = float(s.portal > 0.5 ? PORTAL : STOP); return; }
  Next q = lobeDraw();
  O0 = vec4(q.d, float(GO + (q.under ? 8 : 0) + (q.below ? 16 : 0) + (q.spread ? 32 : 0) + (deep ? 64 : 0) + (Lbelow ? 128 : 0) + q.kind * 256 + q.cls * 2048 + (q.ok ? 8192 : 0)));
  O1 = vec4(q.weight, q.rough); O2 = vec4(Ltones[0], 0); O3 = vec4(Ltones[1], 0); O4 = vec4(Ltones[2], 0);
}`;

/** Light under the surface, from where it went in to where it comes out: a random walk through the medium inside, or a jump by the profile such walks leave. */
export const walkProgram = (f) => `${HEAD}${outputs(3)}${PATH}${VERTEX(f)}${MET(f)}${surfaceCode(f)}${TRACE(f)}${LOBES({ ...f, hair: false, toon: false, film: false, sheen: false })}${CHOICE}
float poly(float g, float a, float b, float c, float d, float e, float h, float i, float j) { return a + g * (b + g * (c + g * (d + g * (e + g * (h + g * (i + g * j)))))); }
/** What a medium must be for its surface to show a colour, for light that keeps its way by g. */
void mediumOf(vec3 albedo, vec3 reach, float g, out vec3 alpha, out vec3 sigma, out vec3 weight) {
  float A = poly(g, 1.8260523782, -1.28451056436, -1.79904629312, 9.19393289202, -22.8215585862, 32.0234874259, -23.6264803333, 7.21067002658);
  float B = 4.98511194385 + 0.127355959438 * exp(poly(g, 0.0, 31.1491581433, -201.847017512, 841.576016723, -2018.09288505, 2731.71560286, -1935.41424244, 559.009054474));
  float C = poly(g, 1.09686102424, -0.394704063468, 1.05258115941, -8.83963712726, 28.8643230661, -46.8802913581, 38.5402837518, -12.7181042538);
  float D = poly(g, 0.496310210422, 0.360146581622, -2.15139309747, 17.8896899217, -55.2984010333, 82.065982243, -58.5106008578, 15.8478295021);
  float E = 4.23190299701 + 0.00310603949088 * exp(poly(g, 0.0, 76.7316253952, -594.356773233, 2448.8834203, -5576.68528998, 7116.60171912, -4763.54467887, 1303.5318055));
  float F = poly(g, 2.40602999408, -2.51814844609, 9.18494908356, -79.2191708682, 259.082868209, -403.613804597, 302.85712436, -87.4370473567);
  vec3 x = max(vec3(1e-12), albedo), t = sqrt(sqrt(x)), a = clamp((1.0 - t) * A * pow(atan(B * x), vec3(C)) + t * D * pow(atan(E * x), vec3(F)), 0.0, 0.999999);
  weight = min(vec3(1), a / 0.2); alpha = max(vec3(0.2), a); sigma = 1.0 / max(vec3(1e-6), reach) / (1.0 - g);
}
/** How far light goes in skin, from how far it seems to go. */
vec3 skinReach(vec3 albedo, vec3 reach, float ior) {
  float inv = 1.0 / ior, Fdr = inv * (-1.44 * inv + 0.71) + 0.668 + 0.0636 * ior, k = 4.0 / 3.0 * (1.0 + Fdr) / (1.0 - Fdr);
  for (int c = 0; c < 3; c++) {
    float rd = albedo[c], lo = 0.0, hi = 1.0;
    if (rd < 1e-4) hi = 0.0; else if (rd >= 0.995) lo = 0.999999;
    else for (int i = 0; i < 24; i++) { float m = (lo + hi) / 2.0, s = sqrt(3.0 * (1.0 - m)); if (0.5 * m * (1.0 + exp(-k * s)) * exp(-s) < rd) lo = m; else hi = m; }
    reach[c] *= sqrt(3.0 * (1.0 - (lo + hi) / 2.0));
  }
  return reach;
}
vec3 leaving(Hit h, vec3 d) { float w = 1.0 - h.u - h.v; vec3 n = normalize(fetch(uFaces, h.tri * 4).xyz * w + fetch(uFaces, h.tri * 4 + 1).xyz * h.u + fetch(uFaces, h.tri * 4 + 2).xyz * h.v); return dot(n, d) < 0.0 ? -n : n; }
vec3 profile(vec3 d, float r) { vec3 e = exp(-r / (3.0 * d)); return r <= 0.0 ? vec3(0) : (e * e * e + e) / (4.0 * d * 0.9963790093708328) * vec3(lessThan(vec3(r), 16.0 * d)); }
void jump(vec3 start, vec3 n, vec3 albedo, vec3 reach) {
  vec3 d = max(vec3(1e-7), reach / (4.0 * PI) / (1.9 - albedo + 3.5 * (albedo - 0.8) * (albedo - 0.8))), t, b;
  basis(n, t, b);
  float pick = rnd();
  int k = pick < 0.5 ? 0 : pick < 0.75 ? 1 : 2;
  vec3 chance = vec3(0.25); chance[k] = 0.5;
  vec3 N = k == 0 ? n : k == 1 ? t : b, T = k == 0 ? t : k == 1 ? b : n, B = k == 0 ? b : k == 1 ? n : t;
  float own = d[min(2, int(rnd() * 3.0))], x = rnd() * 0.9963790093708328, r = x <= 0.9 ? exp(x * x * 2.4) - 1.0 : 15.0;
  for (int i = 0; i < 10; i++) { float e = exp(-r / 3.0), g = 1.0 - 0.25 * e * e * e - 0.75 * e - x, s = 0.25 * e * e * e + 0.25 * e; if (abs(g) < 1e-6 || s == 0.0) break; r = max(0.0, r - g / s); }
  r *= own;
  float height = sqrt(max(0.0, 256.0 * own * own - r * r)), turn = 2.0 * PI * rnd(), left = 2.0 * height;
  vec3 q = start + N * height + T * r * cos(turn) + B * r * sin(turn), tone = profile(d, r);
  float pdf = (tone.x + tone.y + tone.z) / 3.0;
  Hit here = trace(start + n * 1e-3, -n, 1e-2, false);
  float object = here.tri >= 0 ? fetch(uFaces, here.tri * 4 + 3).y : -1.0;
  vec3 spots[4], turns[4], hues[4]; float sizes[4], sum = 0.0; int found = 0;
  for (int i = 0; i < 8 && found < 4; i++) {
    Hit h = trace(q, -N, left, false);
    if (h.tri < 0) break;
    q -= N * h.t;
    if (object < 0.0 || fetch(uFaces, h.tri * 4 + 3).y == object) {
      vec3 m = leaving(h, n), level = chance * abs(vec3(dot(n, m), dot(t, m), dot(b, m)));
      vec3 w = profile(d, distance(q, start)) / max(1e-12, pdf) * level[k] / max(1e-9, dot(level, level));
      float size = (w.x + w.y + w.z) / 3.0;
      if (size > 0.0) { spots[found] = q; turns[found] = m; hues[found] = w; sizes[found] = size; sum += size; found++; }
    }
    float e = max(1e-5, lift(q) * 0.1);
    q -= N * e; left -= h.t + e;
  }
  float u = rnd() * sum;
  for (int i = 0; i < found; i++) { if (u < sizes[i]) { O0 = vec4(spots[i], 2); O1 = vec4(turns[i], 0); O2 = vec4(hues[i] * albedo * sum / sizes[i], 0); return; } u -= sizes[i]; }
}
void main() {
  O0 = vec4(0); O1 = vec4(0); O2 = vec4(0);
  Path p = loadPath();
  if (!p.alive || inVolume()) return;
  Vert v = loadVert(p);
  if (v.tri < 0) return;
  Choice c = loadChoice();
  if (c.act != GO || !c.under) return;
  Surf s = loadSurf();
  stage(3);
  vec3 n = s.normal, view = -p.rd, albedo = clamp(s.baseColor, 0.0, 1.0), reach = max(vec3(0), s.subsurfaceRadius * s.subsurfaceScale);
  int way = int(s.walk);
  if (way == 1) { jump(v.hitPos, n, albedo, reach); return; }
  float plain = f0Of(max(1e-5, s.ior)) * 2.0 * max(0.0, s.specular), root = sqrt(clamp(plain, 0.0, 0.99)), eta = s.specular == 0.5 ? s.ior : s.ior < 1.0 ? (1.0 - root) / (1.0 + root) : (1.0 + root) / (1.0 - root);
  float ior = clamp(s.subsurfaceIor > 0.0 ? s.subsurfaceIor : eta, 1.01, 3.8), g = clamp(s.subsurfaceAnisotropy, 0.0, 0.9);
  vec3 alpha, sigma, weight, at = v.hitPos - n * max(1e-5, lift(v.hitPos) * 0.1), d, facing = liftNormal(v.n, view, n);
  mediumOf(albedo, way == 2 ? skinReach(albedo, reach, ior) : reach / (4.0 * PI), g, alpha, sigma, weight);
  // Bent into the surface at a small mirror; skin lets half of it in evenly.
  if (way == 2 && rnd() < 0.5) d = cosineDir(-facing);
  else {
    float a = max(1e-3, way == 2 ? 1.0 : s.subsurfaceRoughness >= 0.0 ? s.subsurfaceRoughness : s.roughness * s.roughness), m, hz; vec3 h;
    if (!drawMirror(facets(facing, view, a, a, vec3(0), GGX), view, h, m, hz) || !bend(view, h, m, ior, d)) return;
  }
  if (dot(d, n) >= 0.0) return;
  vec3 thr = p.thr * s.weight * c.weight * albedo;
  for (int i = 0; i < 2048; i++) {
    // One channel's distance is sampled, all three are weighed against it.
    vec3 share = max(vec3(1e-9), thr * weight * (i > 0 ? alpha : vec3(1)));
    float sum = share.x + share.y + share.z, r = rnd() * sum;
    float t = -log(1.0 - rnd()) / (r < share.x ? sigma.x : r < share.x + share.y ? sigma.y : sigma.z);
    Hit h = trace(at, d, t, false);
    bool met = h.tri >= 0;
    float far = met ? h.t : t;
    vec3 value = exp(-sigma * far) * (met ? vec3(1) : sigma);
    float pdf = dot(share, value) / sum;
    if (!(pdf > 0.0)) return;
    weight *= value * (met ? vec3(1) : alpha) / pdf;
    at += d * far;
    if (met) { O0 = vec4(at, 2); O1 = vec4(leaving(h, d), 0); O2 = vec4(weight, 0); return; }
    if (i > 8) { float keep = min(0.98, top(weight)); if (rnd() > keep) return; weight /= keep; }
    if (g > 0.0) { float q = (1.0 - g * g) / (1.0 - g + 2.0 * g * rnd()); d = turned(d, clamp((1.0 + g * g - q * q) / (2.0 * g), -1.0, 1.0), 2.0 * PI * rnd()); continue; }
    float z = 1.0 - 2.0 * rnd(), q = sqrt(max(0.0, 1.0 - z * z)), a = 2.0 * PI * rnd();
    d = vec3(q * cos(a), q * sin(a), z);
  }
}`;

/** Light straight from the lights for each thing that happens at a vertex, all through one shadow test. */
export const directProgram = (f, kit) => `${HEAD}${outputs(4)}${PATH}${VERTEX(f)}${MET(f)}${TRACE(f)}${kit}${surfaceCode(f, false)}${LOBES(f)}${LIGHT(f)}${CHOICE}${f.catchers ? CATCHER : ''}
uniform float uAoDistance;
uniform sampler2DArray uSky${f.subsurface ? ', uWalk' : ''};
void main() {
  O0 = vec4(0, 0, 0, -1); O1 = vec4(0); O2 = vec4(0, 0, 0, -1); O3 = vec4(0);
  Path p = loadPath();
  if (!p.alive) return;
  Vert v = loadVert(p);
  bool air = inVolume();
  if (!air && v.tri < 0) return;
  ${f.media ? 'if (air && (int(p.depth) >= uBounces || layer(uVol, 0).w < 0.0)) return;' : ''}
  Choice c = loadChoice(); Surf s = loadSurf(); vec3 n = s.normal;
  if (air) c.act = -1;
  if (c.act == GO) makeLobes(s, n, v.n, -p.rd, v.entering, p.ray.counts.x > 0.0, c.deep);
  bool first = !air && p.depth == 0.0 && p.obj == -1.0 && c.act != CAUGHT;
  for (int i = 0; i < 5; i++) {
    vec3 o = vec3(0), d = vec3(0), a = vec3(0), b = vec3(0); float far = -1.0, group = -1.0; bool tested = true, lit = true;
    bool asks = i == 0 ? air || c.act == GO : ${f.subsurface ? 'i == 1 ? c.act == GO && c.under && layer(uWalk, 0).w == 2.0 : ' : ''}i == 3 && c.act == CAUGHT;
    stage(8 + i);
    if (asks) {
      vec3 from = v.pos;
      ${f.media ? 'if (air) from = layer(uVol, 0).xyz;' : ''}
      ${f.subsurface ? 'if (i == 1) from = layer(uWalk, 0).xyz;' : ''}
      Light l = pickLight(from); group = l.group;
      if (l.ok) {
        d = l.dir; tested = l.shadow;
        if (i == 0 && air) { ${f.media ? 'vec4 C = layer(uVol, 1); a = C.xyz * l.rad * phaseValue(int(layer(uVol, 0).w), C.w, dot(p.rd, d)); o = from; far = l.dist - 1e-3;' : ''} }
        else if (i == 0) {
          lobeValue(d, l.world, l.disc, a, b);
          if (top(a + b) > 0.0) {
            vec3 k = p.thr * s.weight * l.rad; a *= k; b *= k; far = l.dist - 2e-4;
            o = ${f.hair ? 's.hair > 0.0 ? v.pos + d * s.hairThick * 1.2 : ' : ''}dot(d, n) < 0.0 ? v.hitPos - n * lift(v.hitPos) : v.pos + n * lift(v.pos);
          }
        }
        else {
          vec3 m = n, k = vec3(1);
          ${f.subsurface ? 'if (i == 1) { m = layer(uWalk, 1).xyz; k = p.thr * s.weight * c.weight * layer(uWalk, 2).xyz; }' : ''}
          if (dot(m, d) > 0.0) { a = k * l.rad / PI * dot(m, d); far = l.dist - 2e-4; o = from + m * lift(from); }
        }
      }
    } else if (i == 2 && first) { d = cosineDir(n); o = v.pos + n * lift(v.pos); far = uAoDistance; lit = false; }
    ${f.catchers ? 'else if (i == 4 && c.act == CAUGHT) { a = layer(uSky, 0).xyz; stage(5); d = cosineDir(n); o = v.pos + n * lift(v.pos); far = 1e30; lit = false; }\n    if (i >= 3 && c.act == CAUGHT) { O3.z = 1.0; O3.x += a.x + a.y + a.z; }' : ''}
    if (i == 0) O0.w = group;
    if (far < 0.0) continue;
    if (tested) {
      if (lit) { vec3 tr = through(o, d, far); a *= tr; b *= tr; }
      else if (trace(o, d, far, true).tri >= 0) continue;
    }
    if (i == 0) { O0.rgb = a; O1.rgb = b; }
    else if (i == 1) O2 = vec4(a, group);
    else if (i == 2) O1.w = 1.0;
    else O3.y += a.x + a.y + a.z;
  }
}`;

// Everything one step adds, as (colour, light group) with the pass it belongs to.
const GATHER = (f) => `${CHOICE}
uniform sampler2DArray uDirect, uSky;
uniform float uWorldGroup;
uniform vec3 uMist;
const int EMIT = 0, ENV = 1, VOL_D = 2, DIF_D = 3, GLO_D = 4, TRA_D = 5, LATER = 6;
vec3 slot[7]; vec3 tones[3]; float mist, ao;
vec4 parts[5];
int straight(Path p, int own) { return p.depth == 0.0 ? own : p.depth == 1.0 ? (p.lobe == 0 ? DIF_D : p.lobe == 2 ? GLO_D : p.lobe == 4 ? TRA_D : VOL_D) : LATER; }
void add(int at, int part, vec3 c, float group) { for (int i = 0; i < 7; i++) if (i == at) slot[i] += c; parts[part] = vec4(c, group); }
void gather() {
  for (int i = 0; i < 7; i++) slot[i] = vec3(0);
  for (int i = 0; i < 3; i++) tones[i] = vec3(0);
  for (int i = 0; i < 5; i++) parts[i] = vec4(0, 0, 0, -1);
  mist = 0.0; ao = 0.0;
  Path p = loadPath();
  if (!p.alive) return;
  vec4 D0 = layer(uDirect, 0), D1 = layer(uDirect, 1);
  bool start = p.depth == 0.0, seen = p.obj != -1.0;
  ${f.media ? `vec4 G = layer(uVol, 2);
  add(straight(p, EMIT), 1, G.xyz, -1.0);
  if (G.w > 0.5) seen = true;
  p.thr = layer(uVol, 1).xyz;
  if (inVolume()) { add(start ? VOL_D : LATER, 2, D0.xyz, D0.w); return; }` : ''}
  Vert v = loadVert(p);
  if (v.tri < 0) { add(straight(p, ENV), 0, p.thr * layer(uSky, 0).xyz, uWorldGroup); if (start && !seen) mist = 1.0; return; }
  Choice c = loadChoice();
  if (c.act == CAUGHT) return;
  Surf s = loadSurf();
  if (start && !seen) {
    float x = clamp((v.t - uMist.x) / max(1e-6, uMist.y), 0.0, 1.0);
    mist = uMist.z == 1.0 ? x : uMist.z == 2.0 ? sqrt(x) : x * x;
    ao = D1.w;
  }
  if ((c.act == PASS || c.act == HOLE) && s.glowing < 0.5) return;
  add(straight(p, EMIT), 0, p.thr * s.weight * s.emission * (s.glowBelow > 0.5 ? layer(uNext, 5).xyz : vec3(1)), fetch(uData, uObjectAt + v.obj).x);
  if (c.act != GO) return;
  if (start) for (int i = 0; i < 3; i++) tones[i] = layer(uNext, 2 + i).xyz;
  add(start ? (c.behind ? TRA_D : DIF_D) : LATER, 2, D0.xyz, D0.w);
  add(start ? GLO_D : LATER, 3, D1.xyz, D0.w);
  ${f.subsurface ? '{ vec4 q = layer(uDirect, 2); add(start ? DIF_D : LATER, 4, q.xyz, q.w); }' : ''}
}`;
const GATHERING = (f) => `${PATH}${VERTEX(f)}${MET(f)}${surfaceCode(f)}${OBJECTS}${GATHER(f)}`;

/** Adds one step's light to the sample (blended): seven kinds, the three colours, AO and mist. */
export const gatherProgram = (f) => `${HEAD}${outputs(8)}${GATHERING(f)}
void main() {
  gather();
  O0 = vec4(slot[0], tones[0].x); O1 = vec4(slot[1], tones[0].y); O2 = vec4(slot[2], tones[0].z); O3 = vec4(slot[3], tones[1].x);
  O4 = vec4(slot[4], tones[1].y); O5 = vec4(slot[5], tones[1].z); O6 = vec4(slot[6], mist); O7 = vec4(tones[2], ao);
}`;
/** The same light, sorted into light groups. */
export const groupProgram = (f, n) => `${HEAD}${outputs(n)}${GATHERING(f)}
vec4 of(int g) { vec3 c = vec3(0); for (int i = 0; i < 5; i++) if (parts[i].w == float(g)) c += parts[i].xyz; return vec4(c, 0); }
void main() { gather(); ${Array.from({ length: n }, (_, i) => `O${i} = of(${i});`).join(' ')} }`;

/** Where each path goes next. */
export const onwardProgram = (f, kit) => `${HEAD}${outputs(PATH_LAYERS)}${PATH}${SAVE_PATH}${VERTEX(f)}${MET(f)}${f.media ? kit : ''}${surfaceCode(f, !f.media)}${f.media ? MEDIA(f) : ''}${CHOICE}${SKY_FLAGS}
uniform bool uFilmTransparent;
${f.subsurface ? 'uniform sampler2DArray uWalk;' : ''}
Path going(Path p) {
  if (!p.alive) return p;
  bool start = p.depth == 0.0;
  ${f.media ? `vec4 E = layer(uVol, 0), C = layer(uVol, 1);
  p.thr = C.xyz;
  if (start && p.obj < 0.0 && (layer(uVol, 2).w > 0.5 || E.w != -1.0)) p.obj = -2.0;
  if (E.w != -1.0) {
    if (start) { p.alpha = 1.0; p.lobe = 6; }
    if (E.w < 0.0 || int(p.depth) >= uBounces) { p.alive = false; return p; }
    stage(4);
    float z = phaseCosine(int(E.w), C.w, rnd());
    p.rd = turned(p.rd, z, 2.0 * PI * rnd()); p.ro = E.xyz;
    p.depth += 1.0; p.ray.kind = VOLUME; p.ray.singular = false; p.skySeen = uSkyTable; p.sunSeen = uSkySun;
    return p;
  }` : ''}
  Vert v = loadVert(p);
  if (v.tri < 0) { if (start) p.alpha = uFilmTransparent ? max(0.0, 1.0 - (p.thr.x + p.thr.y + p.thr.z) / 3.0) : 1.0; p.alive = false; return p; }
  if (start) p.alpha = 1.0;
  Choice c = loadChoice();
  Surf s = loadSurf();
  p.thr *= s.weight;
  float e = lift(v.hitPos);
  if (c.act == CAUGHT) { p.caught = true; p.ro = v.hitPos + p.rd * e; return p; }
  if (start && p.obj == -1.0) { p.obj = float(v.obj); p.mat = float(v.mat); }
  if (start) p.noted = true;
  if (c.act == HOLE) { if (start) p.alpha = 0.0; p.alive = false; return p; }
  if (c.act == PASS) { p.ro = v.hitPos + p.rd * e; p.thr *= s.tint; p.ray.counts.z += 1.0; return p; }
  if (c.act == PORTAL) {
    p.thr *= s.portalColor;
    if (s.portal > 1.5 && length(s.portalDirection) > 1e-9) p.rd = normalize(s.portalDirection);
    p.ro = (distance(s.portalPosition, v.pos) < 1e-6 ? v.hitPos : s.portalPosition) + p.rd * e;
    p.ray.counts.z += 1.0;
    return p;
  }
  if (c.act == STOP || !c.ok) { p.alive = false; return p; }
  stage(4);
  p.thr *= c.weight;
  if (!(top(p.thr) > 0.0)) { p.alive = false; return p; }
  bool spread = c.spread;
  int lobe = c.cls == 0 || c.cls == 3 ? 0 : c.kind == GLOSSY ? 2 : 4;
  if (c.under) {
    ${f.subsurface ? `vec4 W = layer(uWalk, 0); vec3 m = layer(uWalk, 1).xyz;
    if (W.w != 2.0) { p.alive = false; return p; }
    p.thr *= layer(uWalk, 2).xyz; p.rd = cosineDir(m); p.ro = W.xyz + m * lift(W.xyz);` : ''}
  } else {
    p.rd = c.d;
    p.ro = ${f.hair ? 's.hair > 0.0 ? v.pos + p.rd * s.hairThick * 1.2 : ' : ''}c.below ? v.hitPos - v.n * e : v.pos + v.n * e;
  }
  p.ray.kind = c.kind; p.ray.singular = !spread && c.rough <= 0.01;
  if (c.kind == DIFFUSE) p.ray.counts.x += 1.0; else if (c.kind == GLOSSY) p.ray.counts.y += 1.0; else p.ray.counts.w += 1.0;
  p.skySeen = spread && uSkyTable; p.sunSeen = (spread || c.rough > 0.1) && uSkySun;
  if (start) p.lobe = lobe;
  // Russian roulette after a few bounces, so dark paths end early without bias.
  if (p.depth > 2.0) { float q = min(0.95, top(p.thr)); if (rnd() > q) p.alive = false; p.thr /= max(1e-9, q); }
  p.depth += 1.0;
  return p;
}
void main() { savePath(going(loadPath())); }`;

const atFirst = (f, n, writes) => `${HEAD}${outputs(n)}${PATH}${VERTEX(f)}${MET(f)}${surfaceCode(f)}${f.catchers ? CATCHER : ''}
void main() {
  Path p = loadPath();
  if (!p.alive || p.depth > 0.0 || p.noted || inVolume()) discard;
  Vert v = loadVert(p);
  if (v.tri < 0) discard;
  ${f.catchers ? 'if (isCatcher(p, v)) discard;' : ''}
  Surf s = loadSurf();
  ${writes}
}`;
/** What the first surface is, kept from the first sample only. */
export const firstProgram = (f) => atFirst(f, 5, 'O0 = vec4(v.t, float(v.tri), v.w.y, v.w.z); O1 = vec4(s.normal, v.uv.x); O2 = vec4(v.pos, v.uv.y); O3 = vec4(s.baseColor, 1); O4 = vec4(s.emission, 1);');
/** Its colour and normal added up over the samples (blended), for the denoiser. */
export const guideProgram = (f) => atFirst(f, 2, 'O0 = vec4(s.baseColor, 1); O1 = vec4(s.normal, 1);');

/** A finished sample joins the sums (blended), clamped so that one rare huge value cannot ruin a pixel. Sixteen layers: SUM_LAYERS. */
export const sumProgram = () => `${HEAD}${outputs(16)}${PATH}
uniform sampler2DArray uSampleLight;
float clean(float x) { return x >= 0.0 || x < 0.0 ? x : 0.0; }
void main() {
  Path p = loadPath();
  vec4 a[8]; for (int i = 0; i < 8; i++) { vec4 x = layer(uSampleLight, i); a[i] = vec4(clean(x.x), clean(x.y), clean(x.z), x.w); }
  vec3 c = a[0].rgb + a[1].rgb + a[2].rgb + a[3].rgb + a[4].rgb + a[5].rgb + a[6].rgb;
  vec3 k = p.caught ? vec3(1) : vec3(c.x > 20.0 ? 20.0 / c.x : 1.0, c.y > 20.0 ? 20.0 / c.y : 1.0, c.z > 20.0 ? 20.0 / c.z : 1.0);
  c = min(c, vec3(20));
  vec3 later = a[6].rgb * k;
  O0 = p.caught ? vec4(0) : vec4(c, p.alpha);
  O1 = vec4(a[3].rgb * k, a[7].w); O2 = vec4(p.lobe == 0 ? later : vec3(0), a[6].w);
  O3 = vec4(a[4].rgb * k, 0); O4 = vec4(p.lobe == 2 ? later : vec3(0), 0);
  O5 = vec4(a[5].rgb * k, 0); O6 = vec4(p.lobe == 4 ? later : vec3(0), 0);
  O7 = vec4(a[2].rgb * k, 0); O8 = vec4(p.lobe == 6 ? later : vec3(0), 0);
  O9 = vec4(a[0].rgb * k, 0); O10 = vec4(a[1].rgb * k, 0);
  O11 = vec4(a[0].w, a[1].w, a[2].w, 0); O12 = vec4(a[3].w, a[4].w, a[5].w, 0); O13 = vec4(a[7].rgb, 0);
  O14 = p.caught ? vec4(c, p.alpha) : vec4(0); O15 = vec4(p.caught ? 1 : 0, 0, 0, 0);
}`;
export const groupSumProgram = (n) => `${HEAD}${outputs(n)}${PATH}
uniform sampler2DArray uSampleLight, uSampleGroups;
void main() {
  Path p = loadPath();
  vec3 c = vec3(0); for (int i = 0; i < 7; i++) c += layer(uSampleLight, i).rgb;
  vec3 k = p.caught ? vec3(1) : vec3(c.x > 20.0 ? 20.0 / c.x : 1.0, c.y > 20.0 ? 20.0 / c.y : 1.0, c.z > 20.0 ? 20.0 / c.z : 1.0);
  ${Array.from({ length: n }, (_, i) => `O${i} = vec4(layer(uSampleGroups, ${i}).rgb * k, 0);`).join(' ')}
}`;
/** Shadow catchers: the light they would get and the light they get, added up (blended). */
export const catchProgram = () => `${HEAD}${outputs(1)}
uniform sampler2DArray uDirect;
void main() { vec4 c = layer(uDirect, 3); if (c.z == 0.0) discard; O0 = vec4(c.xyz, 0); }`;

/** Counts which object and material each sample saw first: eight of each, as (object, times, material, times). */
export const countProgram = () => `${HEAD}${outputs(8)}${PATH}
uniform sampler2DArray uCounts;
void main() {
  Path p = loadPath();
  vec4 c[8]; int a = -1, b = -1;
  for (int i = 0; i < 8; i++) {
    c[i] = layer(uCounts, i);
    if (a < 0 && (c[i].y == 0.0 || c[i].x == p.obj)) a = i;
    if (b < 0 && (c[i].w == 0.0 || c[i].z == p.mat)) b = i;
  }
  if (p.obj >= 0.0) for (int i = 0; i < 8; i++) { if (i == a) c[i].xy = vec2(p.obj, c[i].y + 1.0); if (i == b) c[i].zw = vec2(p.mat, c[i].w + 1.0); }
  ${Array.from({ length: 8 }, (_, i) => `O${i} = c[${i}];`).join(' ')}
}`;

/** Draws a point for each path still going: asked through a query. */
export const aliveProgram = () => `${HEAD}${outputs(1)}${PATH}
void main() { if (!loadPath().alive) discard; O0 = vec4(1); }`;
