// The fixed programs of the GPU path tracer. A path is one pixel of some textures; each step of every path runs as one draw of each
// program over all of them: find the next surface, (materials say what is there: gpunodes.js), gather light, go on. Splitting it this
// way keeps each program small enough to compile quickly, whatever the number of materials.
import { LIGHT, MEDIA, VOLUME_TEXELS } from './gpulight.js';
import { DRAW, LOBES } from './gpulobes.js';
import { GLOW_CHANCE, GLOW_FLAGS, GLOW_MATS, WAYS, WITHIN } from './gpuglow.js';
import { LAMPS } from './gpulamps.js';
import { surfaceCode } from './gpusurface.js';
export { VOLUME_TEXELS };

/** Layers of the sums over samples: the picture, the passes (AO and mist beside the first two), what lies behind shadow catchers, and how often one was seen. */
export const SUM_LAYERS = { image: 0, passes: 1, behind: 14, caught: 15, count: 16 };
/** Order of the passes in those layers. */
export const SUM_PASSES = ['Diffuse Direct', 'Diffuse Indirect', 'Glossy Direct', 'Glossy Indirect', 'Transmission Direct', 'Transmission Indirect', 'Volume Direct', 'Volume Indirect', 'Emit', 'Environment', 'Diffuse Color', 'Glossy Color', 'Transmission Color'];
export { FACE_TEXELS } from './gpupack.js';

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
// Always 1. Direct3D's compiler writes loops of a known length out turn by turn, rays and all, and takes seconds over it; this keeps the length from it.
uniform int uOnce;
uniform sampler2D uTris, uFaces, uData, uNodes;
vec4 fetch(sampler2D s, int i) { int w = textureSize(s, 0).x; return texelFetch(s, ivec2(i % w, i / w), 0); }
vec4 layer(sampler2DArray s, int i) { return texelFetch(s, ivec3(px, i), 0); }
/** The object a triangle belongs to, beside the kinds of rays that meet it. */
int objectOf(int tri) { return int(fetch(uFaces, tri * 4 + 3).y) >> 6; }
bool masked(int at, int obj) { return fetch(uData, at + obj / 4)[obj % 4] > 0.5; }
/** Two ways of finding the same light, weighed: how much counts of what one that finds it \`own\` often found. */
float shareOf(float own, float other) { if (!(other > 0.0) || own >= 1e25) return 1.0; if (!(own > 0.0) || other >= 1e25) return 0.0; float r = other / own; return r > 1e15 ? 0.0 : 1.0 / (1.0 + r * r); }
/** When, of the time the shutter is open (0…1), the path of this pixel sees the scene: set with the path. */
float moment = 0.0;
#ifdef MOVES
// What moves (core/shutter.js) is known at uMoments moments.
uniform int uMoments;
/** A texel between two moments of a table with \`wide\` texels a moment. */
vec4 between(sampler2D s, int at, int wide, int k, int moments) {
  float x = clamp(moment, 0.0, 1.0) * float(moments - 1); int i = min(moments - 2, int(x));
  at += i * wide + k;
  return mix(fetch(s, at), fetch(s, at + wide), x - float(i));
}
#endif
#ifdef SWEPT
// Triangles move: after the boxes in uNodes come the rows of the triangles, the boxes that move, and the rows themselves, three corners and three normals a
// moment; a triangle that stands still has one such set among those at uStillAt, counted from -1 down.
uniform int uRowAt, uBoxAt, uSweepAt, uStillAt;
struct Own { int at, next; float f; };
Own ownOf(int tri) {
  int r = int(fetch(uNodes, uRowAt + tri / 4)[tri % 4]);
  float x = clamp(moment, 0.0, 1.0) * float(uMoments - 1); int i = min(uMoments - 2, int(x));
  return Own(r < 0 ? uStillAt - (r + 1) * 6 : uSweepAt + (r * uMoments + i) * 6, r < 0 ? 0 : 6, x - float(i));
}
vec3 ownTexel(Own o, int k) { return mix(fetch(uNodes, o.at + k).xyz, fetch(uNodes, o.at + o.next + k).xyz, o.f); }
vec3 cornerPos(int tri, int k) { return ownTexel(ownOf(tri), k); }
vec3 cornerNormal(int tri, int k) { return ownTexel(ownOf(tri), 3 + k); }
#else
vec3 cornerPos(int tri, int k) { return fetch(uTris, tri * 3 + k).xyz; }
vec3 cornerNormal(int tri, int k) { return fetch(uFaces, tri * 4 + k).xyz; }
#endif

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
vec3 shine(vec3 f0, float c) { return f0 + (1.0 - f0) * pow(max(0.0, 1.0 - c), 5.0); }${WITHIN}
`;

// The path, as five layers. `depth`: how often it has scattered; nothing has yet while it is zero. `noted`: the passes have the first
// surface already. `ray`: what it is now and how often it did what (diffuse, glossy, transparent, transmission), for the trees that ask.
// What lamps it meets count by `chance`, how often it went this way from where it last scattered (1e30: nowhere else), `gone` back; `from`: the object there.
// `veiled`: how much of what lies behind is covered by layers of drawings it went through, before it scattered.
export const PATH_LAYERS = 5;
/** Whether paths have a sixth layer: the object they last scattered on, and the veil. */
export const wide = (f) => Boolean(f.links || f.veil);
export const pathLayers = (f) => PATH_LAYERS + (wide(f) ? 1 : 0);
export const PATH = `
uniform sampler2DArray uPath;
struct Path { vec3 ro, rd, thr; float depth, alpha; int lobe; float obj, mat; bool caught, alive, sunSeen, noted, below, fresh; Ray ray; vec2 screen; float moment, chance, gone, from, veiled; };
Path loadPath() {
  vec4 a = layer(uPath, 0), b = layer(uPath, 1), c = layer(uPath, 2), d = layer(uPath, 3);
  Path p; p.ro = a.xyz; p.depth = a.w; p.rd = b.xyz; p.alpha = b.w; p.thr = c.xyz; p.alive = p.depth >= 0.0;
  int code = int(c.w), n = int(d.w);
  p.lobe = code & 7; p.ray.kind = (code >> 3) & 7; p.caught = (code & 64) != 0; p.ray.singular = (code & 128) != 0; p.sunSeen = (code & 512) != 0; p.noted = (code & 1024) != 0; p.below = (code & 2048) != 0; p.fresh = (code & 4096) != 0;
  p.obj = d.x; p.mat = d.y; p.gone = d.z; p.ray.counts = vec4(n & 63, (n >> 6) & 63, (n >> 12) & 63, n >> 18);
  vec4 e = layer(uPath, 4); p.screen = e.xy; p.moment = moment = e.z; p.chance = e.w;
#ifdef LINKS
  vec4 g = layer(uPath, 5); p.from = g.x; p.veiled = g.y;
#else
  p.from = -1.0; p.veiled = 0.0;
#endif
  return p;
}
/** The kinds the ray is of, as core/rays.js has them. */
int rayBits(Path p) { return (1 << p.ray.kind) | (p.below && p.ray.kind == DIFFUSE ? 8 : 0); }`;
const SAVE_PATH = `
void savePath(Path p) {
  vec4 k = min(p.ray.counts, 63.0);
  O0 = vec4(p.ro, p.alive ? p.depth : -1.0); O1 = vec4(p.rd, p.alpha);
  O2 = vec4(p.thr, float(p.lobe + p.ray.kind * 8 + (p.caught ? 64 : 0) + (p.ray.singular ? 128 : 0) + (p.sunSeen ? 512 : 0) + (p.noted ? 1024 : 0) + (p.below ? 2048 : 0) + (p.fresh ? 4096 : 0)));
  O3 = vec4(p.obj, p.mat, p.gone, k.x + k.y * 64.0 + k.z * 4096.0 + k.w * 262144.0); O4 = vec4(p.screen, p.moment, p.chance);
#ifdef LINKS
  O5 = vec4(p.from, p.veiled, 0, 0);
#endif
}`;

// Where a ray met a triangle. uTris: three corners, a texture coordinate's U beside each. uFaces: three normals with the Vs, then material and object.
export const VERTEX = (f) => `
struct Vert { vec3 hitPos, pos, n; vec2 uv; vec3 w; float t; int tri, mat, obj, place, info; bool entering; };
Vert vertOf(int tri, float t, float b1, float b2, vec3 rd) {
  Vert v; v.tri = tri; v.t = t;
  v.w = vec3(1.0 - b1 - b2, b1, b2);
  vec4 A = fetch(uTris, v.tri * 3), B = fetch(uTris, v.tri * 3 + 1), C = fetch(uTris, v.tri * 3 + 2);
  vec4 a = fetch(uFaces, v.tri * 4), b = fetch(uFaces, v.tri * 4 + 1), c = fetch(uFaces, v.tri * 4 + 2), d = fetch(uFaces, v.tri * 4 + 3);
#ifdef SWEPT
  Own o = ownOf(v.tri);
  A.xyz = ownTexel(o, 0); B.xyz = ownTexel(o, 1); C.xyz = ownTexel(o, 2); a.xyz = ownTexel(o, 3); b.xyz = ownTexel(o, 4); c.xyz = ownTexel(o, 5);
#endif
  v.mat = int(d.x); v.obj = int(d.y) >> 6; v.place = int(d.z); v.info = int(d.w);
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
struct Hit { float t; int tri; float u; float v; };
/** \`rays\`: the kinds of which one must meet a thing for it to be hit; 0 for whatever there is. */
Hit trace(vec3 o, vec3 d, float tMax, bool any, int rays) {
  Hit h = Hit(tMax, -1, 0.0, 0.0);
  vec3 e = vec3(abs(d.x) < 1e-12 ? 1e-12 : d.x, abs(d.y) < 1e-12 ? 1e-12 : d.y, abs(d.z) < 1e-12 ? 1e-12 : d.z);
  vec3 inv = 1.0 / e;
  int stack[${f.stack}]; int sp = 0, n = 0;
  for (int guard = 0; guard < 1000000; guard++) {
#ifdef SWEPT
    vec4 A = fetch(uNodes, n * 3), B = fetch(uNodes, n * 3 + 1); int own = int(fetch(uNodes, n * 3 + 2).x) - 1;
    if (own >= 0) { own = uBoxAt + own * uMoments * 2; A.xyz = between(uNodes, own, 2, 0, uMoments).xyz; B.xyz = between(uNodes, own, 2, 1, uMoments).xyz; }
#else
    vec4 A = fetch(uNodes, n * 2), B = fetch(uNodes, n * 2 + 1);
#endif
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
#ifdef SWEPT
        Own own = ownOf(t);
        vec3 p0 = ownTexel(own, 0), e1 = ownTexel(own, 1) - p0, e2 = ownTexel(own, 2) - p0;
#else
        vec3 p0 = cornerPos(t, 0), e1 = cornerPos(t, 1) - p0, e2 = cornerPos(t, 2) - p0;
#endif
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
        if (dist > 1e-5 && dist < h.t${f.rays ? ' && (rays == 0 || (int(fetch(uFaces, t * 4 + 3).y) & rays) != 0)' : ''}) { h.t = dist; h.tri = t; h.u = u; h.v = v; if (any) return h; }
      }
    }
    if (sp == 0) break;
    n = stack[--sp];
  }
  return h;
}
Hit trace(vec3 o, vec3 d, float tMax, bool any) { return trace(o, d, tMax, any, 0); }`;

/** Which object is what (light group, catcher and holdout, receivers, blockers): once in a program however often it is asked for. */
export const OBJECTS = '\n#ifndef OBJECTS\n#define OBJECTS\nuniform int uObjectAt;\n#endif';
const CATCHER = `${OBJECTS}
bool isCatcher(Path p, Vert v) { return p.depth == 0.0 && v.tri >= 0 && (int(fetch(uData, uObjectAt + v.obj).y) & 1) != 0; }`;
const SKY_FLAGS = '\nuniform bool uSkySun, uSkyTable;';

// What was decided for a path at a surface, read by every program after the one that decides.
const CHOICE = `
uniform sampler2DArray uNext;
const int PASS = 0, STOP = 1, HOLE = 2, PORTAL = 3, GO = 4, CAUGHT = 5, HOLLOW = 6, VEIL = 7;
struct Choice { int act, kind, cls; bool ok, under, below, spread, deep, behind; vec3 d, weight; float rough, chance; };
Choice loadChoice() {
  vec4 a = layer(uNext, 0), b = layer(uNext, 1); int k = int(a.w);
  return Choice(k & 7, (k >> 8) & 7, (k >> 11) & 3, (k & 8192) != 0, (k & 8) != 0, (k & 16) != 0, (k & 32) != 0, (k & 64) != 0, (k & 128) != 0, a.xyz, b.xyz, b.w, layer(uNext, 2).w);
}`;

// ─────────────── the programs

/** Where the camera is at the path's moment, and how wide it sees. */
export const CAMERA = `
uniform vec3 uCamPos, uCamRight, uCamUp, uCamForward;
uniform float uTan, uOrtho;
uniform vec2 uShift;
struct Cam { vec3 at, right, up, forward; float wide; vec2 shift; };
#ifdef MOVES
uniform int uCameras, uCameraAt;
#endif
Cam cameraNow() {
#ifdef MOVES
  if (uCameras > 0) {
    vec4 a = between(uData, uCameraAt, 4, 0, uCameras), b = between(uData, uCameraAt, 4, 1, uCameras), c = between(uData, uCameraAt, 4, 2, uCameras);
    return Cam(a.xyz, b.xyz, c.xyz, between(uData, uCameraAt, 4, 3, uCameras).xyz, a.w, vec2(b.w, c.w));
  }
#endif
  return Cam(uCamPos, uCamRight, uCamUp, uCamForward, uTan, uShift);
}`;
export const cameraProgram = (f) => `${HEAD}${outputs(pathLayers(f))}${CAMERA}
uniform vec2 uSize;
#ifdef MOVES
// The shutter's own pace, as 256 moments by the share of the light that has come in (0: even), and how much of the time a row takes (below zero: all of it).
uniform int uPaceAt;
uniform float uRolling;
#endif
uniform float uAperture, uFocus, uBladeTurn, uRatio;
uniform int uBlades, uPano;
uniform bool uFilmTransparent;
// Panoramas: their shift and the sensor's size; latitudes and longitudes; heights on the cylinder, the fisheye's width and lens; its polynomial.
uniform vec4 uPanoFilm, uPanoTurns, uPanoLens;
uniform float uPanoCurve[5];
// An eye of a pair that goes round with the way it looks: how far aside, where both ways meet (0: nowhere), and the heights between which the two come together.
uniform vec4 uEye;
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
  O0 = vec4(0, 0, 0, -1); O1 = vec4(0); O2 = vec4(0); O3 = vec4(0); O4 = vec4(0);${wide(f) ? ' O5 = vec4(-1, 0, 0, 0);' : ''}
  if (p.x >= int(uSize.x) || p.y >= int(uSize.y)) return;
  ms = uint(p.y * 65537 + p.x * 257 + uSeed + 1);
  stage(0);
  float jx = pick(), jy = pick();
  vec2 place = (vec2(p) + vec2(jx, jy)) / uSize;
  moment = ${f.timed ? 'pick()' : '0.0'};
#ifdef MOVES
  if (uPaceAt > 0) { float x = moment * 255.0; int i = min(254, int(x)); moment = mix(fetch(uData, uPaceAt + i / 4)[i % 4], fetch(uData, uPaceAt + (i + 1) / 4)[(i + 1) % 4], x - float(i)); }
  if (uRolling >= 0.0) moment = 0.5 + (moment - 0.5) * uRolling + ((float(p.y) + 1.0) / uSize.y - 0.5) * (1.0 - uRolling); // by whole rows
#endif
  Cam cam = cameraNow();
  vec2 at = place * 2.0 - 1.0;
  at.y = -at.y;
  float aspect = uSize.x / uSize.y;
  vec3 ro = cam.at, rd;
  if (uPano >= 0) {
    vec3 way;
    // Where it shows nothing the picture is black, or clear with a clear film.
    if (!panorama(vec2(place.x, 1.0 - place.y), way)) { O1.w = uFilmTransparent ? 0.0 : 1.0; O3 = vec4(-1, -1, 0, 0); return; }
    rd = normalize(cam.forward * way.x - cam.right * way.y + cam.up * way.z);
    float off_ = uEye.x, high = abs(asin(clamp(dot(rd, cam.up), -1.0, 1.0)));
    if (high > uEye.w) off_ = 0.0; else if (high > uEye.z) off_ *= cos((high - uEye.z) / max(1e-6, uEye.w - uEye.z) * PI * 0.5);
    vec3 aside = cross(rd, cam.up);
    if (off_ != 0.0 && length(aside) > 1e-9) { vec3 go_ = normalize(aside) * off_; ro += go_; if (uEye.y > 0.0) rd = normalize(rd * uEye.y - go_); }
    if (uAperture > 0.0) {
      vec3 side = normalize(cam.right - rd * dot(cam.right, rd));
      vec2 q = lensPoint();
      vec3 off = side * q.x + cross(side, rd) * q.y;
      ro += off;
      rd = normalize(rd * uFocus - off);
    }
  } else {
    bool flat_ = uOrtho > 0.0;
    float half_ = flat_ ? uOrtho * 0.5 : cam.wide;
    vec3 film = cam.right * (at.x * half_ + cam.shift.x) + cam.up * (at.y * half_ / aspect + cam.shift.y);
    if (flat_) { ro += film; rd = cam.forward; } else { film += cam.forward; rd = normalize(film); }
    if (uAperture > 0.0) {
      vec3 sharp = ro + (flat_ ? rd : film) * uFocus;
      vec2 q = lensPoint();
      ro += cam.right * q.x + cam.up * q.y;
      rd = normalize(sharp - ro);
    }
  }
  O0 = vec4(ro, 0.0); O1 = vec4(rd, 0.0); O2 = vec4(1, 1, 1, 0); O3 = vec4(-1, -1, 0, 0); O4 = vec4(place.x, 1.0 - place.y, moment, 1e30);
}`;

export const intersectProgram = (f) => `${HEAD}${outputs(1)}${PATH}${TRACE(f)}
void main() {
  Path p = loadPath();
  if (!p.alive) { O0 = vec4(-2, -1, 0, 0); return; }
  Hit h = trace(p.ro, p.rd, 1e30, false, rayBits(p));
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
  for (int i = 0; i < MEDIA; i++) { float a, b; if (${f.metMedia ? '(metBy(i) & rayBits(p)) == 0 || ' : ''}!span(i, p.ro, p.rd, tMax, a, b) || b <= a) { a = 1.0; b = 0.0; } near[i] = a; far[i] = b; }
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
    if (top(m.glow) > 0.0) { O2.rgb += within(carry * m.glow / most, p.depth - 1.0); O2.w = 1.0; }
    // Scatter as often as the light carried would, else go on with what is left: right for every colour at once.
    vec3 w = max(vec3(1e-6), carry);
    float hits = dot(w, m.scatter), all = dot(w, m.scatter + max(vec3(0), most - m.total)), chance = all > 0.0 ? hits / all : 0.0;
    if (chance > 0.0 && rnd() < chance) { O0 = vec4(at, float(which)); O1 = vec4(carry * m.scatter / (most * chance), m.g); return; }
    carry *= max(vec3(0), 1.0 - m.total / most) / (chance < 1.0 ? 1.0 - chance : 1.0);
    if (top(carry) < 1e-3) { if (rnd() > 0.2) break; carry *= 5.0; }
  }
  O0.w = -2.0; O1 = vec4(0);
}`;

/**
 * The world's light where a path left the scene, and behind a shadow catcher in a random direction. Where the world's light is also looked for (f.ways) what
 * a ray finds counts as much as its own way of finding it is the likelier one; a sky's sun apart from it was looked for alone.
 */
export const worldProgram = (f, kit) => `${HEAD}${outputs(1)}${PATH}${VERTEX(f)}${MET(f)}${kit}${f.catchers ? surfaceCode(f, false) + CATCHER : ''}${f.ways ? LAMPS(f) + WAYS(f) : ''}
uniform bool uFilmTransparent;
void main() {
  Path p = loadPath();
  O0 = vec4(0);
  if (!p.alive || inVolume()) return;
  Vert v = loadVert(p);
  if (v.tri < 0) {
    if (p.depth == 0.0 && uFilmTransparent) return;
    vec3 w = worldAt(p.rd, p.ray, p.depth, p.sunSeen);
    ${f.ways ? `if (p.depth > 0.0 && p.chance < 1e25 && !(uSkyAsks && p.ray.kind != DIFFUSE)) {
      float k = shareOf(p.chance, wayChance(p.ro - p.rd * p.gone, p.rd) / float(uChoices));
      w -= (uSkySun && !p.sunSeen ? worldAt(p.rd, p.ray, p.depth, true) : w) * (1.0 - k);
    }` : ''}
    O0 = vec4(w, 1);
    return;
  }
  ${f.catchers ? 'if (isCatcher(p, v)) { Surf s = loadSurf(); stage(5); O0 = vec4(worldAt(cosineDir(s.normal), Ray(CAMERA, false, vec4(0)), 0.0, false), 1); }' : ''}
}`;

/** What happens at each surface: through it, stopped, or on by one of its lobes; with the lobes' colours for the passes, and what sheen and coat let through of a glow below. */
export const chooseProgram = (f) => `${HEAD}${outputs(6)}${PATH}${VERTEX(f)}${MET(f)}${surfaceCode(f)}${f.subsurface ? TRACE(f) : ''}${LOBES(f)}${DRAW(f)}${CHOICE}${f.catchers ? CATCHER : OBJECTS}${f.veil ? GLOW_MATS : ''}
void main() {
  O0 = O1 = O2 = O3 = O4 = vec4(0); O5 = vec4(1);
  Path p = loadPath();
  if (!p.alive || inVolume()) return;
  Vert v = loadVert(p);
  if (v.tri < 0) return;
  ${f.holdouts ? 'if (p.depth == 0.0 && (int(fetch(uData, uObjectAt + v.obj).y) & 2) != 0) { O0.w = float(HOLLOW); return; }' : ''}
  ${f.catchers ? 'if (isCatcher(p, v)) { O0.w = float(CAUGHT); return; }' : ''}
  ${f.veil ? `// A layer of a drawing by itself, seen straight on: its share of the colour is taken as it is, without chance.
  if (p.depth == 0.0 && (int(fetch(uData, uGlowMatAt + v.mat).w) & ${GLOW_FLAGS.veil}) != 0) { O0.w = float(VEIL); return; }` : ''}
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
  O1 = vec4(q.weight, q.rough); O2 = vec4(Ltones[0], min(1e30, q.chance)); O3 = vec4(Ltones[1], 0); O4 = vec4(Ltones[2], 0);
}`;

/** What the programs under the surface start with: the place light went in at, the colour below and how far it goes there. */
const UNDER = (f) => `${HEAD}${outputs(3)}${PATH}${VERTEX(f)}${MET(f)}${surfaceCode(f)}${TRACE(f)}${CHOICE}
vec3 leaving(Hit h, vec3 d) { float w = 1.0 - h.u - h.v; vec3 n = normalize(cornerNormal(h.tri, 0) * w + cornerNormal(h.tri, 1) * h.u + cornerNormal(h.tri, 2) * h.v); return dot(n, d) < 0.0 ? -n : n; }`;
const ENTER = `
  O0 = vec4(0); O1 = vec4(0); O2 = vec4(0);
  Path p = loadPath();
  if (!p.alive || inVolume()) return;
  Vert v = loadVert(p);
  if (v.tri < 0) return;
  Choice c = loadChoice();
  if (c.act != GO || !c.under) return;
  Surf s = loadSurf();
  stage(3);
  vec3 n = s.normal, albedo = clamp(s.baseColor, 0.0, 1.0), reach = max(vec3(0), s.subsurfaceRadius * s.subsurfaceScale);
  int way = int(s.walk);`;

/** Light under the surface, from where it went in to where it comes out: a random walk through the medium inside. */
export const walkProgram = (f) => `${UNDER(f)}${LOBES({ ...f, hair: false, toon: false, film: false, sheen: false, coat: false, metal: false, glass: false, rough: false, conductor: false, evenMirror: false, translucent: false, anisotropic: false, beckmann: false, shirley: false })}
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
${f.skin ? `/** How far light goes in skin, from how far it seems to go. */
vec3 skinReach(vec3 albedo, vec3 reach, float ior) {
  float inv = 1.0 / ior, Fdr = inv * (-1.44 * inv + 0.71) + 0.668 + 0.0636 * ior, k = 4.0 / 3.0 * (1.0 + Fdr) / (1.0 - Fdr);
  for (int c = 0; c < 3; c++) {
    float rd = albedo[c], lo = 0.0, hi = 1.0;
    if (rd < 1e-4) hi = 0.0; else if (rd >= 0.995) lo = 0.999999;
    else for (int i = 0; i < 24 * uOnce; i++) { float m = (lo + hi) / 2.0, s = sqrt(3.0 * (1.0 - m)); if (0.5 * m * (1.0 + exp(-k * s)) * exp(-s) < rd) lo = m; else hi = m; }
    reach[c] *= sqrt(3.0 * (1.0 - (lo + hi) / 2.0));
  }
  return reach;
}` : ''}
void main() {${ENTER}
  if (way == 1) return;
  vec3 view = -p.rd;
  float plain = f0Of(max(1e-5, s.ior)) * 2.0 * max(0.0, s.specular), root = sqrt(clamp(plain, 0.0, 0.99)), eta = s.specular == 0.5 ? s.ior : s.ior < 1.0 ? (1.0 - root) / (1.0 + root) : (1.0 + root) / (1.0 - root);
  float ior = clamp(s.subsurfaceIor > 0.0 ? s.subsurfaceIor : eta, 1.01, 3.8), g = clamp(s.subsurfaceAnisotropy, 0.0, 0.9);
  vec3 alpha, sigma, weight, at = v.hitPos - n * max(1e-5, lift(v.hitPos) * 0.1), d, facing = liftNormal(v.n, view, n);
  mediumOf(albedo, ${f.skin ? 'way == 2 ? skinReach(albedo, reach, ior) : ' : ''}reach / (4.0 * PI), g, alpha, sigma, weight);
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

/** The same for those that jump by the profile such walks leave; over what the walks wrote. */
export const jumpProgram = (f) => `${UNDER(f)}
vec3 profile(vec3 d, float r) { vec3 e = exp(-r / (3.0 * d)); return r <= 0.0 ? vec3(0) : (e * e * e + e) / (4.0 * d * 0.9963790093708328) * vec3(lessThan(vec3(r), 16.0 * d)); }
void jump(vec3 start, int object, vec3 n, vec3 albedo, vec3 reach) {
  vec3 d = max(vec3(1e-7), reach / (4.0 * PI) / (1.9 - albedo + 3.5 * (albedo - 0.8) * (albedo - 0.8))), t, b;
  basis(n, t, b);
  float pick = rnd();
  int k = pick < 0.5 ? 0 : pick < 0.75 ? 1 : 2;
  vec3 chance = vec3(0.25); chance[k] = 0.5;
  vec3 N = k == 0 ? n : k == 1 ? t : b, T = k == 0 ? t : k == 1 ? b : n, B = k == 0 ? b : k == 1 ? n : t;
  float own = d[min(2, int(rnd() * 3.0))], k2 = 2.0 - 2.0 * rnd() * 0.9963790093708328;
  // The distance that leaves this much of the profile beyond it: u = exp(-r / 3) solves u³ + 3u = 2 k2.
  float r = -3.0 * own * log(min(1.0, 2.0 * sinh(asinh(k2) / 3.0)));
  float height = sqrt(max(0.0, 256.0 * own * own - r * r)), turn = 2.0 * PI * rnd(), left = 2.0 * height;
  vec3 q = start + N * height + T * r * cos(turn) + B * r * sin(turn), tone = profile(d, r);
  float pdf = (tone.x + tone.y + tone.z) / 3.0;
  // Of the places the line meets one is kept, as often as it weighs.
  vec3 spot = vec3(0), up = n, hue = vec3(0); float sum = 0.0, own_ = 1.0; int found = 0;
  for (int i = 0; i < 8 * uOnce && found < 4; i++) {
    Hit h = trace(q, -N, left, false);
    if (h.tri < 0) break;
    q -= N * h.t;
    if (objectOf(h.tri) == object) {
      vec3 m = leaving(h, n), level = chance * abs(vec3(dot(n, m), dot(t, m), dot(b, m)));
      vec3 w = profile(d, distance(q, start)) / max(1e-12, pdf) * (k == 0 ? level.x : k == 1 ? level.y : level.z) / max(1e-9, dot(level, level));
      float size = (w.x + w.y + w.z) / 3.0;
      if (size > 0.0) { found++; sum += size; if (rnd() * sum < size) { spot = q; up = m; hue = w; own_ = size; } }
    }
    float e = max(1e-5, lift(q) * 0.1);
    q -= N * e; left -= h.t + e;
  }
  if (found > 0) { O0 = vec4(spot, 2); O1 = vec4(up, 0); O2 = vec4(hue * albedo * sum / own_, 0); }
}
void main() {${ENTER}
  if (way != 1) discard;
  jump(v.hitPos, v.obj, n, albedo, reach);
}`;

/**
 * Light straight from the lights for each thing that happens at a vertex, all through one shadow test. What arrives at a surface is not weighed by its
 * lobes yet: there the second layer is the way to the light, with 1 for an open sky (ambient occlusion) + 2 a thing or the world, whose light any ray finds that is of one of its kinds + 4 a sun's disc + 8 to be weighed +
 * 16 × the kinds of rays that meet the lamp, and beside the fourth layer how often this way was picked where such rays find it too.
 */
export const directProgram = (f, kit) => `${HEAD}${outputs(4)}${PATH}${VERTEX(f)}${MET(f)}${TRACE(f)}${kit}${surfaceCode(f, false)}${f.glowCover || f.glowCoverPlain ? LOBES(f) : ''}${LIGHT(f, true)}${CHOICE}${f.catchers ? CATCHER : ''}
uniform float uAoDistance;
uniform sampler2DArray uSky${f.subsurface ? ', uWalk' : ''};
/** The same, for a lamp no ray meets where \`own\` is 0. */
float shareOf2(float own, float other) { return own > 0.0 ? shareOf(own, other) : 1.0; }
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
  bool both = s.hair > 0.0 || s.translucent > 0.0 || s.transmission > 0.0 || s.coat > 0.0;
  bool first = !air && p.depth == 0.0 && p.obj == -1.0 && c.act != CAUGHT && c.act != HOLLOW;
  for (int i = 0; i < 5 * uOnce; i++) {
    vec3 o = vec3(0), d = vec3(0), a = vec3(0); float far = -1.0, group = -1.0, kind = 0.0; bool tested = true, lit = true; int block = 0;
    bool asks = i == 0 ? air || c.act == GO : ${f.subsurface ? 'i == 1 ? c.act == GO && c.under && layer(uWalk, 0).w == 2.0 : ' : ''}i == 3 && c.act == CAUGHT;
    stage(8 + i);
    if (asks) {
      vec3 from = v.pos;
      ${f.media ? 'if (air) from = layer(uVol, 0).xyz;' : ''}
      ${f.subsurface ? 'if (i == 1) from = layer(uWalk, 0).xyz;' : ''}
      // What would go on from here: a ray thrown about evenly; from a medium or a shadow catcher none does.
      bool none = air || i == 3;
      Light l = pickLight(from, Ray(DIFFUSE, false, none ? vec4(1, 0, 0, 0) : p.ray.counts + vec4(1, 0, 0, 0)), none ? 1.0 : p.depth + 1.0, i == 3); group = l.group; block = l.block;
      if (reaches(l, ${f.media ? 'air ? ownerOf(int(layer(uVol, 0).w)) : ' : ''}float(v.obj), i == 3 ? 0.0 : p.depth, i == 0 ? (air ? 16 : 63) : 2)) {
        d = l.dir; tested = l.shadow;
        if (i == 0 && air) { ${f.media ? 'vec4 C = layer(uVol, 1); float way = phaseValue(int(layer(uVol, 0).w), C.w, dot(p.rd, d)); a = C.xyz * l.rad * way * shareOf2(l.chance, way); o = from; far = l.dist - 1e-3;' : ''} }
        else if (i == 0) {
          if (both || dot(d, n) > 0.0 || dot(d, v.n) > 0.0) {
            a = p.thr * s.weight * l.rad; far = l.dist - 2e-4; kind = float(8 + (l.any ? 2 : 0) + (l.disc ? 4 : 0) + l.rays * 16); O3.w = l.chance;
            o = ${f.hair ? 's.hair > 0.0 ? v.pos + d * s.hairThick * 1.2 : ' : ''}dot(d, n) < 0.0 ? v.hitPos - n * lift(v.hitPos) : v.pos + n * lift(v.pos);
          }
        }
        else {
          vec3 m = n, k = vec3(1);
          ${f.subsurface ? 'if (i == 1) { m = layer(uWalk, 1).xyz; k = p.thr * s.weight * c.weight * layer(uWalk, 2).xyz; }' : ''}
          if (dot(m, d) > 0.0) { a = k * l.rad / PI * dot(m, d) * (i == 1 ? shareOf2(l.chance, dot(m, d) / PI) : 1.0); far = l.dist - 2e-4; o = from + m * lift(from); }
        }
      }
    } else if (i == 2 && first) { d = cosineDir(n); o = v.pos + n * lift(v.pos); far = uAoDistance; lit = false; }
    ${f.catchers ? 'else if (i == 4 && c.act == CAUGHT) { a = layer(uSky, 0).xyz; stage(5); d = cosineDir(n); o = v.pos + n * lift(v.pos); far = 1e30; lit = false; }\n    if (i >= 3 && c.act == CAUGHT) { O3.z = 1.0; O3.x += a.x + a.y + a.z; }' : ''}
    if (i == 0) O0.w = group;
    if (far < 0.0) continue;
    if (tested) {
      vec3 tr = through(o, d, far, !lit, block);
      if (lit) a *= tr; else if (tr.x == 0.0) continue;
    }
    if (i == 0) { O0.rgb = a; O1 = vec4(d, kind); }
    else if (i == 1) O2 = vec4(a, group);
    else if (i == 2) O1.w += 1.0;
    else O3.y += a.x + a.y + a.z;
  }
}`;

/** What arrived at a surface weighed by its lobes: the first layer its soft light, the second its mirrors', with 1 beside for an open sky. */
export const shadeProgram = (f) => `${HEAD}${outputs(4)}${PATH}${VERTEX(f)}${MET(f)}${surfaceCode(f)}${LOBES(f)}${CHOICE}
uniform sampler2DArray uArrives;
void main() {
  O0 = layer(uArrives, 0); O1 = layer(uArrives, 1); O2 = layer(uArrives, 2); O3 = layer(uArrives, 3);
  int kind = int(O1.w);
  if (kind < 8) { O1.xyz = vec3(0); return; }
  Path p = loadPath(); Vert v = loadVert(p); Surf s = loadSurf(); Choice c = loadChoice();
  vec3 soft, gloss, light = O0.rgb;
  makeLobes(s, s.normal, v.n, -p.rd, v.entering, p.ray.counts.x > 0.0, c.deep);
  lobeValue(O1.xyz, (kind & 2) != 0, (kind & 4) != 0, O3.w, kind >> 4, soft, gloss);
  O0.rgb = soft * light; O1 = vec4(gloss * light, kind & 1);
}`;

// Everything one step adds, as (colour, light group) with the pass it belongs to, each cut to the clamps by how often the path had scattered before.
const GATHER = (f) => `${CHOICE}
uniform sampler2DArray uDirect, uSky${f.meets || f.glowBlocks ? ', uMet' : ''};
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
  float found = p.depth - 1.0;
  // Light from one lamp is cut as a whole, then shared between its parts again.
  vec3 both = D0.xyz + D1.xyz, cut = within(both, p.depth);
  vec3 keep = vec3(both.x != 0.0 ? cut.x / both.x : 0.0, both.y != 0.0 ? cut.y / both.y : 0.0, both.z != 0.0 ? cut.z / both.z : 0.0);
  ${f.meets || f.glowBlocks ? 'add(straight(p, EMIT), 1, layer(uMet, 0).xyz, -1.0);' : ''}
  ${f.media ? `vec4 G = layer(uVol, 2);
  add(straight(p, EMIT), 1, G.xyz, -1.0);
  if (G.w > 0.5) seen = true;
  p.thr = layer(uVol, 1).xyz;
  if (inVolume()) { add(start ? VOL_D : LATER, 2, within(D0.xyz, p.depth), D0.w); return; }` : ''}
  Vert v = loadVert(p);
  if (v.tri < 0) { add(straight(p, ENV), 0, within(p.thr * layer(uSky, 0).xyz, found), uWorldGroup); if (start && !seen) mist = 1.0; return; }
  Choice c = loadChoice();
  if (c.act == CAUGHT || c.act == HOLLOW) return;
  Surf s = loadSurf();
  ${f.veil ? 'if (c.act == VEIL) { add(EMIT, 0, p.thr * s.weight * clamp(s.alpha, 0.0, 1.0) * s.emission, -1.0); return; }' : ''}
  if (start && !seen) {
    float x = clamp((v.t - uMist.x) / max(1e-6, uMist.y), 0.0, 1.0);
    mist = uMist.z == 1.0 ? x : uMist.z == 2.0 ? sqrt(x) : x * x;
    ao = D1.w;
  }
  if ((c.act == PASS || c.act == HOLE) && s.glowing < 0.5) return;
  vec4 own = fetch(uData, uObjectAt + v.obj);
  // What glows may shine on some things only; with blockers of its own it was counted where the ray set out.
  ${f.glowLinks ? 'if (p.from >= 0.0 && (own.w > 0.0 || (own.z > 0.0 && !masked(int(own.z), int(p.from))))) s.emission = vec3(0);' : ''}
  vec3 glow = p.thr * s.weight * s.emission * (s.glowBelow > 0.5 ? layer(uNext, 5).xyz : vec3(1));
  if (top(abs(glow)) > 0.0) glow *= glowShare(p, v.tri, p.gone + v.t);
  add(straight(p, EMIT), 0, within(glow, found), own.x);
  if (c.act != GO) return;
  if (start) for (int i = 0; i < 3; i++) tones[i] = layer(uNext, 2 + i).xyz;
  add(start ? (c.behind ? TRA_D : DIF_D) : LATER, 2, D0.xyz * keep, D0.w);
  add(start ? GLO_D : LATER, 3, D1.xyz * keep, D0.w);
  ${f.subsurface ? '{ vec4 q = layer(uDirect, 2); add(start ? DIF_D : LATER, 4, within(q.xyz, p.depth), q.w); }' : ''}
}`;
const GATHERING = (f) => `${PATH}${VERTEX(f)}${MET(f)}${surfaceCode(f)}${OBJECTS}${GLOW_CHANCE}${GATHER(f)}`;

/** Adds one step's light to the sample (blended): seven kinds, the three colours, AO and mist. */
export const gatherProgram = (f) => `${HEAD}${outputs(8)}${GATHERING(f)}
void main() {
  gather();
  O0 = vec4(slot[0], tones[0].x); O1 = vec4(slot[1], tones[0].y); O2 = vec4(slot[2], tones[0].z); O3 = vec4(slot[3], tones[1].x);
  O4 = vec4(slot[4], tones[1].y); O5 = vec4(slot[5], tones[1].z); O6 = vec4(slot[6], mist); O7 = vec4(tones[2], ao);
}`;
/** The same light, sorted into light groups. */
export const groupProgram = (f, n) => `${HEAD}${outputs(n)}${GATHERING(f)}
vec4 of(int g) { vec3 c = vec3(0); for (int i = 0; i < 5; i++) if (parts[i].w == float(g)) c += parts[i].xyz; ${f.meets || f.glowBlocks ? 'c += layer(uMet, g + 1).xyz; ' : ''}return vec4(c, 0); }
void main() { gather(); ${Array.from({ length: n }, (_, i) => `O${i} = of(${i});`).join(' ')} }`;

/** Where each path goes next. */
export const onwardProgram = (f, kit) => `${HEAD}${outputs(pathLayers(f))}${PATH}${SAVE_PATH}${VERTEX(f)}${MET(f)}${f.media ? kit : ''}${surfaceCode(f, !f.media)}${f.media ? MEDIA(f) : ''}${CHOICE}${SKY_FLAGS}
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
    p.chance = phaseValue(int(E.w), C.w, z); p.gone = 0.0; p.fresh = true; p.below = false; p.from = ownerOf(int(E.w));
    p.depth += 1.0; p.ray.kind = VOLUME; p.ray.singular = false; p.sunSeen = uSkySun;
    return p;
  }` : ''}
  Vert v = loadVert(p);
  if (v.tri < 0) { if (start) p.alpha = uFilmTransparent ? max(0.0, 1.0 - (p.thr.x + p.thr.y + p.thr.z) / 3.0) : 1.0; p.alive = false; return p; }
  Choice c = loadChoice();
  // A holdout leaves only what veils covered of it.
  if (c.act == HOLLOW) { p.alpha = p.veiled; p.alive = false; return p; }
  if (start) p.alpha = 1.0;
  p.fresh = false;
  Surf s = loadSurf();
  p.thr *= s.weight;
  float e = lift(v.hitPos);
  if (c.act == CAUGHT) { p.caught = true; p.ro = v.hitPos + p.rd * e; p.gone += v.t + e; return p; }
  if (start && p.obj == -1.0) { p.obj = float(v.obj); p.mat = float(v.mat); }
  if (start) p.noted = true;
  if (c.act == HOLE) { if (start) p.alpha = p.veiled; p.alive = false; return p; }
  ${f.veil ? `if (c.act == VEIL) {
    float a = clamp(s.alpha, 0.0, 1.0);
    p.thr *= 1.0 - a; p.alpha = p.veiled = 1.0 - (1.0 - p.veiled) * (1.0 - a);
    if (p.veiled >= 1.0) { p.alive = false; return p; }
    p.ro = v.hitPos + p.rd * e; p.gone += v.t + e;
    return p;
  }` : ''}
  if (c.act == PASS) { p.ro = v.hitPos + p.rd * e; p.gone += v.t + e; p.thr *= s.tint; p.ray.counts.z += 1.0; return p; }
  if (c.act == PORTAL) {
    p.thr *= s.portalColor;
    if (s.portal > 1.5 && length(s.portalDirection) > 1e-9) p.rd = normalize(s.portalDirection);
    p.ro = (distance(s.portalPosition, v.pos) < 1e-6 ? v.hitPos : s.portalPosition) + p.rd * e;
    p.ray.counts.z += 1.0;
    // No lamp was looked for through it.
    p.chance = 1e30; p.gone = 0.0;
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
    p.thr *= layer(uWalk, 2).xyz; p.rd = cosineDir(m); p.ro = W.xyz + m * lift(W.xyz); c.chance = max(0.0, dot(m, p.rd)) / PI;` : ''}
  } else {
    p.rd = c.d;
    p.ro = ${f.hair ? 's.hair > 0.0 ? v.pos + p.rd * s.hairThick * 1.2 : ' : ''}c.below ? v.hitPos - v.n * e : v.pos + v.n * e;
  }
  p.chance = c.chance; p.gone = 0.0; p.fresh = true; p.below = c.below; p.from = float(v.obj);
  p.ray.kind = c.kind; p.ray.singular = !spread && c.rough <= 0.01;
  if (c.kind == DIFFUSE) p.ray.counts.x += 1.0; else if (c.kind == GLOSSY) p.ray.counts.y += 1.0; else p.ray.counts.w += 1.0;
  p.sunSeen = (spread || c.rough > 0.1) && uSkySun;
  if (start) p.lobe = lobe;
  // Russian roulette after a few bounces, so dark paths end early without bias.
  if (p.depth > 2.0) { float q = min(0.95, top(p.thr)); if (rnd() > q) p.alive = false; p.thr /= max(1e-9, q); }
  p.depth += 1.0;
  return p;
}
void main() { savePath(going(loadPath())); }`;

const atFirst = (f, n, writes) => `${HEAD}${outputs(n)}${PATH}${VERTEX(f)}${MET(f)}${surfaceCode(f)}${f.catchers ? CATCHER : OBJECTS}
void main() {
  Path p = loadPath();
  if (!p.alive || p.depth > 0.0 || p.noted || inVolume()) discard;
  Vert v = loadVert(p);
  if (v.tri < 0) discard;
  ${f.holdouts ? 'if ((int(fetch(uData, uObjectAt + v.obj).y) & 2) != 0) discard;' : ''}
  ${f.catchers ? 'if (isCatcher(p, v)) discard;' : ''}
  Surf s = loadSurf();
  ${writes}
}`;
/** What the first surface is, kept from the first sample only. */
export const firstProgram = (f) => atFirst(f, 5, 'O0 = vec4(v.t, float(v.tri), v.w.y, v.w.z); O1 = vec4(s.normal, v.uv.x); O2 = vec4(v.pos, v.uv.y); O3 = vec4(s.baseColor, 1); O4 = vec4(s.emission, 1);');
/** Its colour and normal added up over the samples (blended), for the denoiser. */
export const guideProgram = (f) => atFirst(f, 2, 'O0 = vec4(s.baseColor, 1); O1 = vec4(s.normal, 1);');

/** A finished sample joins the sums (blended); its light was already cut to the clamps where it came. Sixteen layers: SUM_LAYERS. */
export const sumProgram = () => `${HEAD}${outputs(16)}${PATH}
uniform sampler2DArray uSampleLight;
float clean(float x) { return x >= 0.0 || x < 0.0 ? x : 0.0; }
void main() {
  Path p = loadPath();
  vec4 a[8]; for (int i = 0; i < 8; i++) { vec4 x = layer(uSampleLight, i); a[i] = vec4(clean(x.x), clean(x.y), clean(x.z), x.w); }
  vec3 c = a[0].rgb + a[1].rgb + a[2].rgb + a[3].rgb + a[4].rgb + a[5].rgb + a[6].rgb, k = vec3(1);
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
export const groupSumProgram = (n) => `${HEAD}${outputs(n)}
uniform sampler2DArray uSampleGroups;
void main() { ${Array.from({ length: n }, (_, i) => `O${i} = vec4(layer(uSampleGroups, ${i}).rgb, 0);`).join(' ')} }`;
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
