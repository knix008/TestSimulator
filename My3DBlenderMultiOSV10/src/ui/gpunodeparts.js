// Functions the translated nodes call: what is known about a place (its object, its maps, what stands around it), and the arithmetic of
// core/nodes-shade.js. Each part is { code, needs }; a program holds only the ones its trees use.
import { CAMERA } from './gpushaders.js';
import { glsl } from './gpusurface.js';
import { GLOW } from '../core/nodes-shade.js';

/** Texels of one object, of one particle or strand, and of one triangle's corners in a layer of named values. */
export const PLACE_TEXELS = 11;
export const INFO_TEXELS = 4;
export const LAYER_TEXELS = 4;

const num = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));
const pictures = (kind, name, pixel) => `
uniform sampler2DArray ${name};
vec4 texel${kind}(vec4 img, ivec2 p, int ext, bool raw) {
  ivec2 n = ivec2(img.zw);
  if (ext == 2 && (p.x < 0 || p.y < 0 || p.x >= n.x || p.y >= n.y)) return vec4(0);
  if (ext == 0) p = ((p % n) + n) % n; else if (ext == 3) { p = ((p % (2 * n)) + 2 * n) % (2 * n); if (p.x >= n.x) p.x = 2 * n.x - 1 - p.x; if (p.y >= n.y) p.y = 2 * n.y - 1 - p.y; } else p = clamp(p, ivec2(0), n - 1);
  int i = int(img.y) + (n.y - 1 - p.y) * n.x + p.x, wide = textureSize(${name}, 0).x;
  vec4 c = texelFetch(${name}, ivec3(i % wide, i / wide, int(img.x)), 0);
  ${pixel}
  return c;
}
vec4 cubic${kind}(float t) { float u = 1.0 - t; return vec4(u * u * u, 3.0 * t * t * t - 6.0 * t * t + 4.0, -3.0 * t * t * t + 3.0 * t * t + 3.0 * t + 1.0, t * t * t) / 6.0; }
/** A picture's colour: (layer, first pixel, width, height), how it is smoothed, how it goes on past its edges. */
vec4 picture${kind}(vec4 img, vec2 uv, int how, int ext, bool raw) {
  if (ext == 2 && (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0)) return vec4(0);
  vec2 p = uv * img.zw;
  if (how == 1) return texel${kind}(img, ivec2(floor(p)), ext, raw);
  p -= 0.5; ivec2 i = ivec2(floor(p)); vec2 u = p - floor(p);
  if (how == 0) return mix(mix(texel${kind}(img, i, ext, raw), texel${kind}(img, i + ivec2(1, 0), ext, raw), u.x), mix(texel${kind}(img, i + ivec2(0, 1), ext, raw), texel${kind}(img, i + 1, ext, raw), u.x), u.y);
  vec4 wx = cubic${kind}(u.x), wy = cubic${kind}(u.y), sum = vec4(0);
  for (int b = 0; b < 4 * uOnce; b++) for (int a = 0; a < 4; a++) sum += texel${kind}(img, i + ivec2(a, b) - 1, ext, raw) * wx[a] * wy[b];
  return sum;
}`;

export const GEOMETRY_LIBRARY = {
  sides: { code: 'vec3 sideOf(vec3 n) { return unit(cross(abs(n.z) < 0.9 ? vec3(0, 0, 1) : vec3(1, 0, 0), n)); }' },
  places: { code: `
uniform int uPlaceAt;
#ifdef MOVES
uniform int uPlaceMoves;
#endif
/** A texel of an object's place: its matrices, and where it stands, at the path's moment. */
vec4 placeTexel(int place, int row) {
  int at = uPlaceAt + place * ${PLACE_TEXELS};
#ifdef MOVES
  int own = row == 0 || (row > 2 && row < 9) ? int(fetch(uData, at + 2).z) - 1 : -1;
  if (own >= 0) {
    own = uPlaceMoves + own * uMoments * 6;
    if (row > 0) return between(uData, own, 6, row - 3, uMoments);
    return vec4(between(uData, own, 6, 0, uMoments).w, between(uData, own, 6, 1, uMoments).w, between(uData, own, 6, 2, uMoments).w, fetch(uData, at).w);
  }
#endif
  return fetch(uData, at + row);
}
vec3 placeRows(int place, int row, vec3 p, float w) { vec4 q = vec4(p, w); return vec3(dot(placeTexel(place, row), q), dot(placeTexel(place, row + 1), q), dot(placeTexel(place, row + 2), q)); }
vec3 placeColumns(int place, int row, vec3 n) { return unit(placeTexel(place, row).xyz * n.x + placeTexel(place, row + 1).xyz * n.y + placeTexel(place, row + 2).xyz * n.z); }
vec4 placeOfObject(Ctx c, int row) { return c.place < 0 ? vec4(0) : placeTexel(c.place, row); }
vec3 toWorld(Ctx c, vec3 p, float w) { return c.place < 0 ? p : placeRows(c.place, 3, p, w); }
vec3 toLocal(Ctx c, vec3 p, float w) { return c.place < 0 ? p : placeRows(c.place, 6, p, w); }
vec3 normalOut(Ctx c, vec3 n) { return c.place < 0 ? n : placeColumns(c.place, 6, n); }
vec3 normalIn(Ctx c, vec3 n) { return c.place < 0 ? n : placeColumns(c.place, 3, n); }
/** A place within the box around its object, 0…1. */
vec3 boxed(Ctx c, vec3 p) {
  if (c.place < 0) return p;
  p = toLocal(c, p, 1.0);
  if (placeOfObject(c, 2).y < 0.5) return p;
  vec3 a = placeOfObject(c, 9).xyz, b = placeOfObject(c, 10).xyz;
  for (int k = 0; k < 3; k++) p[k] = b[k] > a[k] ? (p[k] - a[k]) / (b[k] - a[k]) : 0.5;
  return p;
}` },
  radial: { needs: ['places'], code: `
vec3 radialTangent(Ctx c, int axis) {
  vec3 g = boxed(c, c.position), n = c.normal;
  if (c.place >= 0 && placeOfObject(c, 2).y > 0.5) g -= 0.5;
  vec3 t = axis == 0 ? vec3(0, -g.z, g.y) : axis == 1 ? vec3(-g.z, 0, g.x) : vec3(-g.y, g.x, 0);
  return unit(cross(n, unit(cross(toWorld(c, t, 0.0), n))));
}` },
  // What a particle (2) or a strand (1) says about itself.
  infos: { needs: ['places'], code: `
uniform int uInfoAt;
vec4 infoOf(Ctx c, int kind, int row) { int at = uInfoAt + c.info * ${INFO_TEXELS}; return int(fetch(uData, at).x) == kind ? fetch(uData, at + row) : vec4(0); }
vec3 strandOf(Ctx c) { return infoOf(c, 1, 1).xyz; }
float strandThick(Ctx c) { return infoOf(c, 1, 0).x > 0.0 ? infoOf(c, 1, 0).w : 0.002; }
float diceOf(Ctx c) { return infoOf(c, 1, 0).x > 0.0 ? infoOf(c, 1, 1).w : c.place >= 0 ? placeOfObject(c, 2).x : 0.5; }` },
  materialIndex: { code: 'float materialIndex(Ctx c) { return fetch(uData, uMatAt + int(fetch(uFaces, c.tri * 4 + 3).x)).w; }' },
  // Named values at the corners.
  layers: { code: `
uniform int uLayerAt, uLayerTris;
int layerRow(int k, Ctx c) { return uLayerAt + (k * uLayerTris + c.tri) * ${LAYER_TEXELS}; }
bool hasLayer(int k, Ctx c) { return fetch(uData, layerRow(k, c) + 3).x > 0.5; }
vec4 layerAt(int k, Ctx c) { int at = layerRow(k, c); return fetch(uData, at) * c.w.x + fetch(uData, at + 1) * c.w.y + fetch(uData, at + 2) * c.w.z; }` },
  corners: { code: `
vec3 cornerAt(Ctx c, int k) { return cornerPos(c.tri, k % 3); }
/** The flat side of the triangle, turned the way the shading normal looks. */
vec3 flatNormal(Ctx c) { vec3 a = cornerAt(c, 0), n = unit(cross(cornerAt(c, 1) - a, cornerAt(c, 2) - a)); return dot(n, c.view) < 0.0 ? -n : n; }
float nearestEdge(Ctx c) { float best = 1e30; for (int k = 0; k < 3; k++) { vec3 a = cornerAt(c, k), e = unit(cornerAt(c, k + 1) - a), q = c.position - a; best = min(best, length(q - e * dot(q, e))); } return best; }` },
  // The way a texture's map runs over the surface.
  along: { needs: ['corners', 'layers'], code: `
vec2 cornerUV(Ctx c, int map, int k) { return map >= 0 ? fetch(uData, layerRow(map, c) + k).xy : vec2(fetch(uTris, c.tri * 3 + k).w, fetch(uFaces, c.tri * 4 + k).w); }
vec2 uvFrom(Ctx c, int map) { return cornerUV(c, map, 0) * c.w.x + cornerUV(c, map, 1) * c.w.y + cornerUV(c, map, 2) * c.w.z; }
bool sideways(Ctx c, int map, out vec3 t, out float w) {
  vec3 a = cornerAt(c, 0), e1 = cornerAt(c, 1) - a, e2 = cornerAt(c, 2) - a; vec2 o = cornerUV(c, map, 0), d1 = cornerUV(c, map, 1) - o, d2 = cornerUV(c, map, 2) - o;
  float area = d1.x * d2.y - d2.x * d1.y; t = vec3(0); w = 1.0;
  if (abs(area) < 1e-14) return false;
  vec3 T = e1 * (d2.y / area) - e2 * (d1.y / area), B = e2 * (d1.x / area) - e1 * (d2.x / area), level = T - c.normal * dot(T, c.normal);
  if (length(level) <= 1e-9) return false;
  t = unit(level); w = dot(cross(c.normal, level), B) < 0.0 ? -1.0 : 1.0;
  return true;
}
vec2 uvAlong(Ctx c, vec3 d) {
  vec3 p = cornerAt(c, 0), e1 = cornerAt(c, 1) - p, e2 = cornerAt(c, 2) - p; vec2 o = cornerUV(c, -1, 0);
  float a = dot(e1, e1), b = dot(e1, e2), q = dot(e2, e2), x = dot(d, e1), y = dot(d, e2), det = a * q - b * b;
  if (abs(det) < 1e-20) return vec2(0);
  return (x * q - y * b) / det * (cornerUV(c, -1, 1) - o) + (y * a - x * b) / det * (cornerUV(c, -1, 2) - o);
}` },
  /** A little to the side of a place on a surface; its map moves with it. */
  nudged: { needs: ['along'], code: 'Ctx nudged(Ctx c, vec3 d, float by) { c.uv += uvAlong(c, d) * by; c.position += d * by; return c; }' },
  moved: { code: 'Ctx moved(Ctx c, vec3 d, float by, int axis) { c.position += d * by; if (axis == 0) c.uv.x += by; else c.uv.y += by; return c; }' },
  camera: { code: `${CAMERA}
uniform float uWide;
float pixelNow() { return (uOrtho > 0.0 ? uOrtho : 2.0 * cameraNow().wide) / uWide; }
vec3 toCamera(vec3 p, float w) { Cam m = cameraNow(); p -= m.at * w; return vec3(dot(p, m.right), dot(p, m.up), -dot(p, m.forward)); }
vec3 fromCamera(vec3 p, float w) { Cam m = cameraNow(); return m.right * p.x + m.up * p.y - m.forward * p.z + m.at * w; }` },
  // Rays of a node's own.
  occluded: { code: `
bool occluded(Ctx c, vec3 n, float far, bool local) {
  vec3 d = cosineDir(n), q = c.position + n * lift(c.position);
  if (!local) return trace(q, d, far, true, 32).tri >= 0;
  int own = objectOf(c.tri);
  for (int i = 0; i < 32 * uOnce; i++) { Hit h = trace(q, d, far, false); if (h.tri < 0) return false; if (objectOf(h.tri) == own) return true; q += d * (h.t + lift(q) * 0.1); far -= h.t; }
  return false;
}` },
  around: { code: `
/** Looks down on the neighbourhood from a point on a disc around a place, along the normal or one of two sides: the normals it finds. */
vec3 normalsAround(Ctx c, float radius) {
  vec3 n = c.normal, a = normalize(cross(abs(n.z) < 0.99 ? vec3(0, 0, 1) : vec3(1, 0, 0), n)), b = cross(n, a);
  float pick = rnd(); int k = pick < 0.5 ? 0 : pick < 0.75 ? 1 : 2;
  vec3 N = k == 0 ? n : k == 1 ? a : b, T = k == 0 ? a : k == 1 ? b : n, B = k == 0 ? b : k == 1 ? n : a;
  float r = radius * sqrt(rnd()), turn = 2.0 * PI * rnd(), h = sqrt(max(0.0, radius * radius - r * r)), left = 2.0 * h;
  int own = objectOf(c.tri);
  vec3 q = c.position + N * h + T * r * cos(turn) + B * r * sin(turn), sum = vec3(0);
  for (int i = 0; i < 8 * uOnce; i++) {
    Hit f = trace(q, -N, left, false);
    if (f.tri < 0) break;
    vec3 m = normalize(cornerNormal(f.tri, 0) * (1.0 - f.u - f.v) + cornerNormal(f.tri, 1) * f.u + cornerNormal(f.tri, 2) * f.v);
    if (c.backfacing) m = -m;
    q -= N * f.t;
    float far = distance(q, c.position);
    if (far < radius && objectOf(f.tri) == own) {
      // Every way of looking could have found this point: it counts by all of them together.
      float chance = 0.5 * abs(dot(m, n)) + 0.25 * abs(dot(m, a)) + 0.25 * abs(dot(m, b)), s = 1.0 - far / radius;
      sum += m * s * s / max(0.05, chance);
    }
    q -= N * 1e-5; left -= f.t + 1e-5;
  }
  return sum;
}` },
  bytePicture: { code: pictures('B', 'uPictures', 'if (!raw) c.rgb = vec3(c.r <= 0.04045 ? c.r / 12.92 : pow((c.r + 0.055) / 1.055, 2.4), c.g <= 0.04045 ? c.g / 12.92 : pow((c.g + 0.055) / 1.055, 2.4), c.b <= 0.04045 ? c.b / 12.92 : pow((c.b + 0.055) / 1.055, 2.4));') },
  floatPicture: { code: pictures('F', 'uFloats', '') },
  sphere: { code: `
vec2 sphereUV(vec3 d) { float l = length(d.xy); return vec2(-(l == 0.0 ? 0.0 : atan(d.y, d.x)) / (2.0 * PI) + 0.5, (l == 0.0 && d.z == 0.0 ? 0.0 : atan(d.z, l)) / PI + 0.5); }
vec2 ballUV(vec3 d) { float h = sqrt(max(1e-12, -0.5 * (d.y - 1.0))); return 0.5 * (d.xz / (2.0 * h) + 1.0); }` },
  wrapped: { code: `
vec2 wrappedUV(vec3 q, bool tube) {
  float l = tube ? length(q.xy) : length(q), u = l > 0.0 && (q.x != 0.0 || q.y != 0.0) ? (1.0 - atan(q.x, q.y) / PI) * 0.5 : 0.0;
  return vec2(u, tube ? (q.z + 1.0) * 0.5 : l > 0.0 ? 1.0 - acos(clamp(q.z / l, -1.0, 1.0)) / PI : 0.0);
}` },
  box: { code: `
/** How much each of a box's three pictures counts for a surface facing n. */
vec3 boxWeights(vec3 n, float blend) {
  vec3 w = abs(n); float sum = w.x + w.y + w.z, limit = 0.5 * (1.0 + blend); w /= sum > 0.0 ? sum : 1.0;
  for (int i = 0; i < 3; i++) { int j = (i + 1) % 3, k = (i + 2) % 3; if (w[i] > limit * (w[i] + w[j]) && w[i] > limit * (w[i] + w[k])) { vec3 o = vec3(0); o[i] = 1.0; return o; } }
  if (!(blend > 0.0)) return w.x >= w.y && w.x >= w.z ? vec3(1, 0, 0) : w.y >= w.z ? vec3(0, 1, 0) : vec3(0, 0, 1);
  for (int s = 0; s < 3; s++) {
    int i = s == 1 ? 1 : 0, j = s == 0 ? 1 : 2, k = s == 0 ? 2 : s == 1 ? 0 : 1;
    if (w[k] < (1.0 - limit) * (w[j] + w[k]) && w[k] < (1.0 - limit) * (w[i] + w[k])) { vec3 o = vec3(0); o[i] = clamp((w[i] / (w[i] + w[j]) - 0.5 * (1.0 - blend)) / blend, 0.0, 1.0); o[j] = 1.0 - o[i]; return o; }
  }
  return ((2.0 - limit) * w + (limit - 1.0)) / (2.0 * limit - 1.0);
}` },
};

export const CODE_LIBRARY = {
  safe: { code: `
float apart(float a, float b, float none) { return b != 0.0 ? a / b : none; }
vec3 apart(vec3 a, vec3 b, vec3 none) { return vec3(apart(a.x, b.x, none.x), apart(a.y, b.y, none.y), apart(a.z, b.z, none.z)); }
/** A power, nothing where there is none: of a negative number to a fraction, of nothing to a negative. */
float power(float a, float b) {
  if (b == 0.0) return 1.0;
  if (a == 0.0) return 0.0;
  float r = a > 0.0 ? pow(a, b) : b != floor(b) ? 0.0 : pow(-a, b) * (mod(b, 2.0) == 0.0 ? 1.0 : -1.0);
  return abs(r) < 3e38 ? r : 0.0;
}
float least(float a, float b, float c) { if (c == 0.0) return min(a, b); float h = max(c - abs(a - b), 0.0) / c; return min(a, b) - h * h * h * c / 6.0; }
float rest(float a, float b) { return b != 0.0 ? a - b * trunc(a / b) : 0.0; }
float wrapped(float x, float hi, float lo) { float r = hi - lo; return r != 0.0 ? x - r * floor((x - lo) / r) : lo; }
float pingpong(float a, float b) { return b != 0.0 ? abs(fract((a - b) / (b * 2.0)) * b * 2.0 - b) : 0.0; }` },
  turns: { code: `
vec3 eulerTurn(vec3 p, vec3 r) {
  vec3 c = cos(r), s = sin(r);
  p.yz = vec2(p.y * c.x - p.z * s.x, p.y * s.x + p.z * c.x); p.xz = vec2(p.x * c.y + p.z * s.y, -p.x * s.y + p.z * c.y); p.xy = vec2(p.x * c.z - p.y * s.z, p.x * s.z + p.y * c.z);
  return p;
}
vec3 eulerBack(vec3 p, vec3 r) {
  vec3 c = cos(r), s = sin(r);
  p.xy = vec2(p.x * c.z + p.y * s.z, -p.x * s.z + p.y * c.z); p.xz = vec2(p.x * c.y - p.z * s.y, p.x * s.y + p.z * c.y); p.yz = vec2(p.y * c.x + p.z * s.x, -p.y * s.x + p.z * c.x);
  return p;
}
vec3 aboutAxis(vec3 p, vec3 k, float a) { return p * cos(a) + cross(k, p) * sin(a) + k * (dot(k, p) * (1.0 - cos(a))); }` },
  ranges: { code: `
float ranged(float x, float a, float b, float c, float d, float steps, int how, bool hold) {
  float t = a == b ? 0.0 : (x - a) / (b - a);
  if (how == 1) t = steps > 0.0 ? floor(t * (steps + 1.0)) / steps : 0.0;
  else if (how > 1) { t = clamp(t, 0.0, 1.0); t = how == 2 ? t * t * (3.0 - 2.0 * t) : t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }
  float o = c + (d - c) * t;
  return hold ? max(min(c, d), min(max(c, d), o)) : o;
}` },
  hsv: { code: `
vec3 toHSV(vec3 c) {
  float hi = max(c.r, max(c.g, c.b)), d = hi - min(c.r, min(c.g, c.b)), h = 0.0;
  if (d > 1e-9) h = (hi == c.r ? mod((c.g - c.b) / d + 6.0, 6.0) : hi == c.g ? (c.b - c.r) / d + 2.0 : (c.r - c.g) / d + 4.0) / 6.0;
  return vec3(h, hi > 0.0 ? d / hi : 0.0, hi);
}
vec3 fromHSV(vec3 c) {
  float i = floor(c.x * 6.0), f = c.x * 6.0 - i, v = c.z, p = v * (1.0 - c.y), q = v * (1.0 - f * c.y), t = v * (1.0 - (1.0 - f) * c.y); int k = int(i - 6.0 * floor(i / 6.0));
  return k == 0 ? vec3(v, t, p) : k == 1 ? vec3(q, v, p) : k == 2 ? vec3(p, v, t) : k == 3 ? vec3(p, q, v) : k == 4 ? vec3(t, p, v) : vec3(v, p, q);
}` },
  hsl: { code: `
vec3 toHSL(vec3 c) {
  float hi = max(c.r, max(c.g, c.b)), lo = min(c.r, min(c.g, c.b)), l = (hi + lo) / 2.0, d = hi - lo;
  if (d < 1e-9) return vec3(0, 0, l);
  return vec3((hi == c.r ? (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0) : hi == c.g ? (c.b - c.r) / d + 2.0 : (c.r - c.g) / d + 4.0) / 6.0, l > 0.5 ? d / (2.0 - hi - lo) : d / (hi + lo), l);
}
vec3 fromHSL(vec3 c) { float h = c.x * 6.0; return (clamp(vec3(abs(h - 3.0) - 1.0, 2.0 - abs(h - 2.0), 2.0 - abs(h - 4.0)), 0.0, 1.0) - 0.5) * (1.0 - abs(2.0 * c.z - 1.0)) * c.y + c.z; }` },
  blends: { needs: ['hsv'], code: `
vec3 blendBURN(vec3 a, vec3 b, float t) { vec3 d = 1.0 - t + t * b, o; for (int k = 0; k < 3; k++) o[k] = d[k] <= 0.0 ? 0.0 : clamp(1.0 - (1.0 - a[k]) / d[k], 0.0, 1.0); return o; }
vec3 blendDODGE(vec3 a, vec3 b, float t) { vec3 d = 1.0 - t * b, o; for (int k = 0; k < 3; k++) o[k] = a[k] == 0.0 ? 0.0 : d[k] <= 0.0 ? 1.0 : min(1.0, a[k] / d[k]); return o; }
vec3 blendOVERLAY(vec3 a, vec3 b, float t) { vec3 o; for (int k = 0; k < 3; k++) o[k] = a[k] < 0.5 ? a[k] * (1.0 - t + 2.0 * t * b[k]) : 1.0 - (1.0 - t + 2.0 * t * (1.0 - b[k])) * (1.0 - a[k]); return o; }
vec3 blendSCREEN(vec3 a, vec3 b, float t) { return 1.0 - (1.0 - t + t * (1.0 - b)) * (1.0 - a); }
vec3 blendSATURATION(vec3 a, vec3 b, float t) { vec3 p = toHSV(a); return p.y != 0.0 ? fromHSV(vec3(p.x, (1.0 - t) * p.y + t * toHSV(b).y, p.z)) : a; }
vec3 blendVALUE(vec3 a, vec3 b, float t) { vec3 p = toHSV(a); return fromHSV(vec3(p.xy, (1.0 - t) * p.z + t * toHSV(b).z)); }
vec3 blendHUE(vec3 a, vec3 b, float t) { vec3 p = toHSV(a), q = toHSV(b); return q.y != 0.0 ? a + (fromHSV(vec3(q.x, p.yz)) - a) * t : a; }
vec3 blendCOLOR(vec3 a, vec3 b, float t) { vec3 p = toHSV(a), q = toHSV(b); return q.y != 0.0 ? a + (fromHSV(vec3(q.xy, p.z)) - a) * t : a; }` },
  slerp: { code: `
vec4 slerp(vec4 a, vec4 b, float t) {
  float d = dot(a, b), s = d < 0.0 ? -1.0 : 1.0, p = 1.0 - t, q = t; d *= s;
  if (d < 0.9999) { float o = acos(clamp(d, -1.0, 1.0)), k = sin(o); p = sin((1.0 - t) * o) / k; q = sin(t * o) / k; }
  vec4 r = a * p + b * q * s; float l = length(r);
  return l > 0.0 ? r / l : r;
}` },
  curves: { code: `
/** A curve by its table: (from, width, on past its ends, ·), then 256 steps in fours. */
float stepOf(int at, int i) { return fetch(uData, at + 1 + i / 4)[i % 4]; }
float curvesAt(int at, float x) {
  vec4 h = fetch(uData, at); float u = (x - h.x) / h.y * 255.0;
  if (!(u > 0.0)) return stepOf(at, 0) - (h.z > 0.0 ? (stepOf(at, 1) - stepOf(at, 0)) * -u : 0.0);
  if (u >= 255.0) return stepOf(at, 255) + (h.z > 0.0 ? (stepOf(at, 255) - stepOf(at, 254)) * (u - 255.0) : 0.0);
  int i = int(u); float a = stepOf(at, i); return a + (stepOf(at, i + 1) - a) * (u - float(i));
}` },
  curve: { code: `
/** A curve by its parts: (from x, from y, rise at its start, rise at its end), then the last point. */
float curveAt(int at, int n, float x) {
  vec4 a = fetch(uData, at), b = a;
  if (x <= a.x) return a.y;
  b = fetch(uData, at + n - 1);
  if (x >= b.x) return b.y;
  int i = 0; while (i < n - 2 && x > fetch(uData, at + i + 1).x) i++;
  a = fetch(uData, at + i); b = fetch(uData, at + i + 1);
  float w = b.x - a.x;
  if (w <= 1e-9) return b.y;
  float t = (x - a.x) / w, t2 = t * t, t3 = t2 * t;
  return (2.0 * t3 - 3.0 * t2 + 1.0) * a.y + (t3 - 2.0 * t2 + t) * a.z + (3.0 * t2 - 2.0 * t3) * b.y + (t3 - t2) * a.w;
}` },
  clear: { code: `
float clearShare(float c, float eta) {
  c = abs(c); float g = eta * eta - 1.0 + c * c;
  if (g <= 0.0) return 1.0;
  g = sqrt(g); float A = (g - c) / (g + c), B = (c * (g + c) - 1.0) / (c * (g - c) + 1.0);
  return 0.5 * A * A * (1.0 + B * B);
}` },
  conductor: { code: 'vec3 metalAt(vec3 n, vec3 k, float c) { float c2 = c * c; vec3 t = n * n + k * k; return ((t * c2 - 2.0 * n * c + 1.0) / (t * c2 + 2.0 * n * c + 1.0) + (t - 2.0 * n * c + c2) / (t + 2.0 * n * c + c2)) / 2.0; }' },
  fibre: { code: `
float fibreWidth(float b) { return 5.969 + b * (-0.215 + b * (2.532 + b * (-10.73 + b * (5.574 + b * 0.245)))); }
/** Hair's colour to how much its fibre absorbs, for a given roughness around it. */
vec3 fibreOf(vec3 c, float b) { vec3 s = log(clamp(c, 1e-5, 0.9999)) / fibreWidth(b); return s * s; }` },
  leaning: { code: 'float leaning(Med a, Med b, float wa, float wb) { float x = wa * dot(a.scatter, vec3(1)), y = wb * dot(b.scatter, vec3(1)); return x + y > 0.0 ? (a.g * x + b.g * y) / (x + y) : 0.0; }' },
  added: { code: `
bool onlyGlows(Surf s) { return s.alpha == 1.0 && s.portal < 0.5 && s.sheen <= 0.0 && top(s.baseColor) <= 0.0 && top(s.emission) > 0.0; }
/** Two surfaces at once: glow adds up, and of two that scatter either is followed, at twice its weight. */
Surf addSurf(Surf a, Surf b) {
  // What glows does so whether or not light passes: each by its own share of cover.
  vec3 glow = a.emission * a.weight * (a.glowing > 0.5 ? 1.0 : a.alpha) + b.emission * b.weight * (b.glowing > 0.5 ? 1.0 : b.alpha); Surf o;
  if (onlyGlows(a)) o = b; else if (onlyGlows(b)) o = a; else { o = a; if (rnd() >= 0.5) o = b; o.weight *= 2.0; }
  o.emission = glow / o.weight; o.glowing = 1.0;
  return o;
}` },
  blackbody: { code: `
vec3 blackbody(float T) {
  if (!(T >= 800.0)) return vec3(5.413265, 0.0, 0.0);
  if (T >= 12000.0) return vec3(0.826289, 0.994509, 1.566308);
  float t = T / 1000.0; vec3 r, g; vec4 b;
${GLOW.map(([from, r, g, b], i) => `  ${i ? 'else ' : ''}${i < GLOW.length - 1 ? `if (T < ${GLOW[i + 1][0].toFixed(1)}) ` : ''}{ r = vec3(${r.map(num)}); g = vec3(${g.map(num)}); b = vec4(${b.map(num)}); }`).join('\n')}
  return max(vec3(0), vec3(r.x / t + r.y * t + r.z, g.x / t + g.y * t + g.z, ((b.x * t + b.y) * t + b.z) * t + b.w));
}` },
  oldBody: { code: `
vec3 oldBody(float T) {
  float t = clamp(T, 800.0, 40000.0) / 100.0;
  vec3 c = vec3(t <= 66.0 ? 1.0 : 1.2929 * pow(t - 60.0, -0.1332), t <= 66.0 ? 0.39008 * log(t) - 0.63184 : 1.1299 * pow(t - 60.0, -0.0755), t >= 66.0 ? 1.0 : t <= 19.0 ? 0.0 : 0.5432 * log(t - 10.0) - 1.19625);
  for (int k = 0; k < 3; k++) { float v = clamp(c[k], 0.0, 1.0); c[k] = v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4); }
  return c;
}` },
  spectrum: { needs: ['xyz'], code: `
float lump(float x, float a, float m, float s0, float s1) { float d = (x - m) / (x < m ? s0 : s1); return a * exp(-0.5 * d * d); }
vec3 spectrum(float nm) {
  return max(vec3(0), fromXYZ(vec3(lump(nm, 1.056, 599.8, 37.9, 31.0) + lump(nm, 0.362, 442.0, 16.0, 26.7) + lump(nm, -0.065, 501.1, 20.4, 26.2), lump(nm, 0.821, 568.8, 46.9, 40.5) + lump(nm, 0.286, 530.9, 16.3, 31.1), lump(nm, 1.217, 437.0, 11.8, 36.0) + lump(nm, 0.681, 459.0, 26.0, 13.8))) / 2.52);
}` },
  oldWave: { code: `
float hump(float x, float m, float s0, float s1) { float d = (x - m) / (x < m ? s0 : s1); return exp(-0.5 * d * d); }
vec3 oldWave(float w) { return clamp(vec3(hump(w, 600.0, 50.0, 40.0) + 0.3 * hump(w, 445.0, 25.0, 20.0), hump(w, 545.0, 45.0, 40.0), hump(w, 450.0, 25.0, 30.0)), 0.0, 1.0); }` },
  checker: { needs: ['nudge'], code: 'bool checkerAt(vec3 p) { ivec3 q = ivec3(abs(floor(nudge(p)))) % 2; return (q.x == q.y) == (q.z == 1); }' },
  // What the script language does with numbers and triples alike.
  osl: { code: `
float oslMod(float a, float b) { return b != 0.0 ? a - b * floor(a / b) : 0.0; }
vec3 oslMod(vec3 a, vec3 b) { return vec3(oslMod(a.x, b.x), oslMod(a.y, b.y), oslMod(a.z, b.z)); }
float oslRest(float a, float b) { return b != 0.0 ? a - b * trunc(a / b) : 0.0; }
vec3 oslRest(vec3 a, vec3 b) { return vec3(oslRest(a.x, b.x), oslRest(a.y, b.y), oslRest(a.z, b.z)); }
float oslDiv(float a, float b) { return b != 0.0 ? a / b : 0.0; }
vec3 oslDiv(vec3 a, vec3 b) { return vec3(oslDiv(a.x, b.x), oslDiv(a.y, b.y), oslDiv(a.z, b.z)); }
float oslPow(float a, float b) { if (b == 0.0) return 1.0; if (a == 0.0) return 0.0; if (a > 0.0) return pow(a, b); return b != trunc(b) ? 0.0 : pow(-a, b) * (mod(b, 2.0) == 0.0 ? 1.0 : -1.0); }
vec3 oslPow(vec3 a, vec3 b) { return vec3(oslPow(a.x, b.x), oslPow(a.y, b.y), oslPow(a.z, b.z)); }
int oslRest(int a, int b) { return b != 0 ? a - b * (a / b) : 0; }
int oslDiv(int a, int b) { return b != 0 ? a / b : 0; }
float oslStep(float a, float b, float x) { if (x < a) return 0.0; if (x >= b) return 1.0; float k = (x - a) / (b - a); return k * k * (3.0 - 2.0 * k); }
vec3 oslStep(vec3 a, vec3 b, vec3 x) { return vec3(oslStep(a.x, b.x, x.x), oslStep(a.y, b.y, x.y), oslStep(a.z, b.z, x.z)); }
float oslRamp(float a, float b, float x) { return a == b ? (x < a ? 0.0 : 1.0) : clamp((x - a) / (b - a), 0.0, 1.0); }
vec3 oslRamp(vec3 a, vec3 b, vec3 x) { return vec3(oslRamp(a.x, b.x, x.x), oslRamp(a.y, b.y, x.y), oslRamp(a.z, b.z, x.z)); }
float oslRoot(float x) { return x > 0.0 ? inversesqrt(x) : 0.0; }
vec3 oslFace(vec3 n, vec3 i, vec3 ref) { return dot(i, ref) > 0.0 ? -n : n; }
vec3 oslUnit(vec3 a) { float l = length(a); return l > 0.0 ? a / l : a; }
float oslMean(vec3 a) { return (a.x + a.y + a.z) / 3.0; }
float oslTurn(float y, float x) { return x == 0.0 && y == 0.0 ? 0.0 : atan(y, x); }
vec3 oslTurn(vec3 y, vec3 x) { return vec3(oslTurn(y.x, x.x), oslTurn(y.y, x.y), oslTurn(y.z, x.z)); }` },
};

/** A curve's points for curveAt: each part with its own slopes, as curveValue finds them. */
export function curveRows(points) {
  const n = points.length;
  return points.flatMap((a, i) => {
    const b = points[i + 1];
    if (!b) return [a[0], a[1], 0, 0];
    const w = b[0] - a[0];
    if (w <= 1e-9) return [a[0], a[1], 0, 0];
    const slope = (k) => {
      if (points[k][2] === 'VECTOR' || k === 0 || k === n - 1) return (b[1] - a[1]) / w;
      const [p, c, q] = [points[k - 1], points[k], points[k + 1]];
      const [s0, s1] = [(c[1] - p[1]) / (c[0] - p[0] || 1e-9), (q[1] - c[1]) / (q[0] - c[0] || 1e-9)];
      return s0 * s1 <= 0 ? 0 : (2 * s0 * s1) / (s0 + s1);
    };
    return [a[0], a[1], slope(i) * w, slope(i + 1) * w];
  });
}

/** A colour ramp's stops in order: colour with its alpha, then place. */
export const rampRows = (values) => [...(values?.stops ?? [{ pos: 0, color: [0, 0, 0] }, { pos: 1, color: [1, 1, 1] }])].sort((a, b) => a.pos - b.pos).flatMap((s) => [s.color[0], s.color[1], s.color[2], s.alpha ?? 1, s.pos, 0, 0, 0]);

const HUE = {
  NEAR: 'dh -= floor(dh + 0.5);', FAR: 'dh -= floor(dh + 0.5); if (dh != 0.0) dh += dh > 0.0 ? -1.0 : 1.0;', CCW: 'if (dh < 0.0) dh += 1.0;', CW: 'if (dh > 0.0) dh -= 1.0;',
};
const spline = (w) => `t2 = t * t; t3 = t2 * t; w = vec4(${w}); return clamp(stopOf(at, n, i - 1) * w.x + a * w.y + b * w.z + stopOf(at, n, i + 2) * w.w, 0.0, 1.0);`;
const STEPS = {
  CONSTANT: 'return a;', LINEAR: 'return a + (b - a) * t;', EASE: 't = t * t * (3.0 - 2.0 * t); return a + (b - a) * t;',
  CARDINAL: spline('-0.71 * t3 + 1.42 * t2 - 0.71 * t, 1.29 * t3 - 2.29 * t2 + 1.0, -1.29 * t3 + 1.58 * t2 + 0.71 * t, 0.71 * t3 - 0.71 * t2'),
  B_SPLINE: spline('(1.0 - t) * (1.0 - t) * (1.0 - t) / 6.0, (3.0 * t3 - 6.0 * t2 + 4.0) / 6.0, (-3.0 * t3 + 3.0 * t2 + 3.0 * t + 1.0) / 6.0, t3 / 6.0'),
};
/** Makes the part for one kind of ramp; returns its name, also the name of its function. */
export function rampPart(library, mode, how) {
  library.stops ??= { code: 'vec4 stopOf(int at, int n, int i) { return fetch(uData, at + clamp(i, 0, n - 1) * 2); }' };
  const name = `ramp${mode}${how}`;
  const hues = mode !== 'RGB';
  library[name] ??= { needs: ['stops', ...(hues ? [mode.toLowerCase()] : [])], code: `
vec4 ${name}(int at, int n, float x) {
  x = clamp(x, 0.0, 1.0);
  if (x <= fetch(uData, at + 1).x) return fetch(uData, at);
  if (x >= fetch(uData, at + n * 2 - 1).x) return fetch(uData, at + n * 2 - 2);
  int i = 0; while (i < n - 2 && x >= fetch(uData, at + i * 2 + 3).x) i++;
  vec4 a = fetch(uData, at + i * 2), b = fetch(uData, at + i * 2 + 2), w; float p = fetch(uData, at + i * 2 + 1).x, q = fetch(uData, at + i * 2 + 3).x, t = q != p ? (x - p) / (q - p) : 0.0, t2, t3;
  ${hues ? `vec3 u = to${mode}(a.rgb), v = to${mode}(b.rgb); float dh = v.x - u.x; ${HUE[how] ?? HUE.CW} return vec4(from${mode}(vec3(fract(u.x + dh * t), u.yz + (v.yz - u.yz) * t)), a.w + (b.w - a.w) * t);` : STEPS[how] ?? STEPS.LINEAR}
}` };
  return name;
}
void glsl;
