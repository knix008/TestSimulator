// Parts of the GPU path tracer's programs that know about light: what surfaces and media do with it, where it comes from, what gets through.
// The numbers are those of core/pathtracer.js, volumes.js; surfaces are in gpulobes.js. `f` says what a scene has, so that only that is compiled.
import { phaseTable } from '../core/shadelobes.js';

export const VOLUME_TEXELS = 13;
export const LIGHT_TEXELS = 6;
export const SKY_SIZE = [192, 96];
const PHASE_STEPS = 720;
/** A medium's way of throwing light about, as (edge, share up to it, level) for each step: the CPU side's own table, read back. */
export function phaseRows(phase) {
  const table = phaseTable(phase);
  const edge = Array.from({ length: PHASE_STEPS + 1 }, (_, i) => Math.cos(Math.PI * (i / PHASE_STEPS) ** 2.2));
  const out = [];
  let sum = 0;
  for (let i = 0; i <= PHASE_STEPS; i++) {
    const level = i < PHASE_STEPS ? table.at((edge[i] + edge[i + 1]) / 2) : 0;
    out.push(edge[i], sum, level, 0);
    if (i < PHASE_STEPS) sum += level * (edge[i] - edge[i + 1]) * 2 * Math.PI;
  }
  for (let i = 0; i <= PHASE_STEPS; i++) out[i * 4 + 1] /= sum || 1;
  return out;
}
/** The eye's shares of each of 24 wavelengths, white together, as (wavelength, red, green, blue): for films. */
export function eyeRows() {
  const g = (x, a, m, s0, s1) => a * Math.exp(-0.5 * ((x - m) / (x < m ? s0 : s1)) ** 2);
  const rows = Array.from({ length: 24 }, (_, i) => {
    const l = 385 + i * 15;
    const X = g(l, 1.056, 599.8, 37.9, 31) + g(l, 0.362, 442, 16, 26.7) + g(l, -0.065, 501.1, 20.4, 26.2);
    const Y = g(l, 0.821, 568.8, 46.9, 40.5) + g(l, 0.286, 530.9, 16.3, 31.1);
    const Z = g(l, 1.217, 437, 11.8, 36) + g(l, 0.681, 459, 26, 13.8);
    return [l, 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z, -0.969266 * X + 1.8760108 * Y + 0.041556 * Z, 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z];
  });
  for (let k = 1; k < 4; k++) { const sum = rows.reduce((a, r) => a + r[k], 0); for (const r of rows) r[k] /= sum; }
  return rows.flat();
}

// ─────────────── media

/** Needs `struct Med` and, for a world whose air comes from a tree, `Med airAt(vec3 p)` before it. */
export const MEDIA = (f) => `
const int MEDIA = ${f.media};
uniform int uVolumeAt;
${f.grids ? 'uniform sampler3D uGrids;' : ''}
vec4 about(int i, int k) { return fetch(uData, uVolumeAt + i * ${VOLUME_TEXELS} + k); }
vec3 inside(int i, vec3 p, float w) { vec4 q = vec4(p, w); return vec3(dot(about(i, 10), q), dot(about(i, 11), q), dot(about(i, 12), q)); }
/** Where a ray is inside a medium. */
bool span(int i, vec3 o, vec3 d, float tMax, out float near, out float far) {
  vec4 a = about(i, 0), b = about(i, 1);
  near = 0.0; far = tMax;
  if (b.w > 1.5) return true;
  ${f.turned ? 'if (about(i, 5).w > 0.5) { o = inside(i, o, 1.0); d = inside(i, d, 0.0); }' : ''}
  vec3 e = vec3(abs(d.x) < 1e-12 ? 1e-12 : d.x, abs(d.y) < 1e-12 ? 1e-12 : d.y, abs(d.z) < 1e-12 ? 1e-12 : d.z);
  vec3 p = (a.xyz - o) / e, q = (b.xyz - o) / e, mn = min(p, q), mx = max(p, q);
  near = max(0.0, max(mn.x, max(mn.y, mn.z))); far = min(tMax, min(mx.x, min(mx.y, mx.z)));
  return near <= far;
}
/** A medium at a place, smooth between its cells. */
Med mediumAt(int i, vec3 p) {
  vec4 a = about(i, 0), b = about(i, 1), c = about(i, 2), d = about(i, 3);
  Med m; m.scatter = m.total = m.glow = vec3(0); m.g = about(i, 4).w;
  int kind = int(b.w);
  if (kind == 2) { m.scatter = about(i, 7).xyz; m.total = about(i, 8).xyz; m.glow = about(i, 9).xyz; return m; }
  ${f.air ? 'if (kind == 3) return airAt(p);' : ''}
  ${f.turned ? 'if (about(i, 5).w > 0.5) p = inside(i, p, 1.0);' : ''}
  ivec3 n = ivec3(c.xyz);
  vec3 x = clamp((p - a.xyz) / (b.xyz - a.xyz) * vec3(n) - 0.5, vec3(0), vec3(n - 1));
  ivec3 lo = min(ivec3(floor(x)), max(ivec3(0), n - 2)), hi = min(lo + 1, n - 1);
  vec3 u = x - vec3(lo);
  ${f.grids ? `if (kind == 0) {
    vec2 sum = vec2(0);
    for (int k = 0; k < 8; k++) {
      bvec3 far = bvec3((k & 1) != 0, (k & 2) != 0, (k & 4) != 0);
      ivec3 at = ivec3(far.x ? hi.x : lo.x, far.y ? hi.y : lo.y, far.z ? hi.z : lo.z) + ivec3(d.xyz);
      sum += texelFetch(uGrids, at, 0).xy * (far.x ? u.x : 1.0 - u.x) * (far.y ? u.y : 1.0 - u.y) * (far.z ? u.z : 1.0 - u.z);
    }
    sum *= a.w;
    int look = int(c.w); bool absorb = (look & 1) != 0;
    vec3 albedo = about(i, 4).xyz;
    m.scatter = absorb ? vec3(0) : sum.x * albedo; m.total = absorb ? sum.x * (1.0 - albedo) : vec3(sum.x);
    m.glow = about(i, 5).xyz * sum.x + ((look & 2) != 0 ? about(i, 6).xyz * sum.y : vec3(0));
    return m;
  }` : ''}
  ${f.cells ? `m.g = 0.0;
  for (int k = 0; k < 8; k++) {
    bvec3 far = bvec3((k & 1) != 0, (k & 2) != 0, (k & 4) != 0);
    ivec3 at = ivec3(far.x ? hi.x : lo.x, far.y ? hi.y : lo.y, far.z ? hi.z : lo.z);
    int from = int(d.x) + (at.x + at.y * n.x + at.z * n.x * n.y) * 3;
    float w = (far.x ? u.x : 1.0 - u.x) * (far.y ? u.y : 1.0 - u.y) * (far.z ? u.z : 1.0 - u.z);
    if (w <= 0.0) continue;
    vec4 s = fetch(uData, from);
    m.scatter += s.xyz * w; m.g += s.w * w; m.total += fetch(uData, from + 1).xyz * w; m.glow += fetch(uData, from + 2).xyz * w;
  }` : ''}
  return m;
}
/** How much light a medium throws to a cosine from straight on. */
float phaseValue(int i, float g, float c) {
  ${f.phases ? `int at = int(about(i, 6).w);
  if (at > 0) {
    int lo = 0, hi = ${PHASE_STEPS - 1};
    for (int k = 0; k < 12 && lo < hi; k++) { int m = (lo + hi + 1) >> 1; if (fetch(uData, at + m).x >= c) lo = m; else hi = m - 1; }
    return fetch(uData, at + lo).z;
  }` : ''}
  g = clamp(g, -0.99, 0.99);
  return (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * c, 1.5));
}
float phaseCosine(int i, float g, float r) {
  ${f.phases ? `int at = int(about(i, 6).w);
  if (at > 0) {
    int lo = 0, hi = ${PHASE_STEPS - 1};
    for (int k = 0; k < 12 && lo < hi; k++) { int m = (lo + hi + 1) >> 1; if (fetch(uData, at + m).y <= r) lo = m; else hi = m - 1; }
    vec4 a = fetch(uData, at + lo), b = fetch(uData, at + lo + 1);
    return mix(a.x, b.x, b.y > a.y ? (r - a.y) / (b.y - a.y) : 0.0);
  }` : ''}
  g = clamp(g, -0.99, 0.99);
  if (abs(g) < 1e-3) return 1.0 - 2.0 * r;
  float q = (1.0 - g * g) / (1.0 - g + 2.0 * g * r);
  return clamp((1.0 + g * g - q * q) / (2.0 * g), -1.0, 1.0);
}
/** The share of each colour of light that gets through along a way: ratio tracking. */
vec3 mediaThrough(vec3 o, vec3 d, float tMax) {
  vec3 tr = vec3(1);
  for (int i = 0; i < MEDIA; i++) {
    float t, far;
    if (!span(i, o, d, tMax, t, far)) continue;
    if (int(about(i, 1).w) == 2) { tr *= exp(-about(i, 8).xyz * (far - t)); continue; }
    float sigma = about(i, 0).w;
    for (int guard = 0; guard < 1024; guard++) {
      t += -log(1.0 - rnd()) / sigma;
      if (t >= far) break;
      tr *= max(vec3(0), 1.0 - mediumAt(i, o + d * t).total / sigma);
      if (top(tr) < 0.1) { if (rnd() > 0.5) return vec3(0); tr *= 2.0; }
    }
  }
  return tr;
}`;

// ─────────────── where light comes from and what gets through

/**
 * Everything a program needs to ask for direct light. Needs TRACE, VERTEX, surfaces and LOBES before it, and the trees that light meets:
 * `worldAt` always, `clearTree` with f.clearTrees, `lampAt` with f.lamps.
 */
export const LIGHT = (f) => `
${f.media ? MEDIA(f) : ''}
uniform int uLights, uLightAt, uSkyAt;
uniform bool uSkySun, uSkyTable;
uniform float uWorldGroup;
struct Light { vec3 dir, rad; float dist, group; bool shadow, ok, world, disc; };
/** One light picked evenly from all, the world's bright places among them, seen from a place: which way, how far, how bright. */
Light pickLight(vec3 pos) {
  Light l; l.ok = l.world = l.disc = false; l.group = -1.0; l.shadow = false; l.dir = l.rad = vec3(0); l.dist = 0.0;
  int listed = uLights + (uSkySun ? 1 : 0), count = listed + (uSkyTable ? 1 : 0);
  if (count == 0) return l;
  int i = min(int(rnd() * float(count)), count - 1);
  ${f.sky ? `if (i >= listed) {
    const int cells = ${SKY_SIZE[0] * SKY_SIZE[1]};
    float r = rnd() * fetch(uData, uSkyAt + cells).x;
    int lo = 0, hi = cells - 1;
    for (int k = 0; k < 16 && lo < hi; k++) { int m = (lo + hi + 1) >> 1; if (fetch(uData, uSkyAt + m).x <= r) lo = m; else hi = m - 1; }
    float y = (float(lo / ${SKY_SIZE[0]}) + rnd()) / ${SKY_SIZE[1]}.0, a = (float(lo % ${SKY_SIZE[0]}) + rnd()) / ${SKY_SIZE[0]}.0 * 2.0 * PI, t = y * PI;
    l.dir = vec3(sin(t) * cos(a), sin(t) * sin(a), cos(t));
    float pdf = fetch(uData, uSkyAt + lo).y * float(cells) / (2.0 * PI * PI * max(1e-6, sin(t)));
    l.rad = worldAt(l.dir, Ray(DIFFUSE, false, vec4(0)), 1.0, uSkySun) / pdf * float(count);
    l.dist = 1e6; l.group = uWorldGroup; l.shadow = l.ok = l.world = true;
    return l;
  }` : ''}
  int at = uLightAt + i * ${LIGHT_TEXELS};
  vec4 P = fetch(uData, at), D = fetch(uData, at + 1), C = fetch(uData, at + 2), U = fetch(uData, at + 3), V = fetch(uData, at + 4), X = fetch(uData, at + 5);
  int kind = int(P.w);
  l.group = X.x; l.shadow = X.y > 0.5;
  if (kind == 4) {
    // The sun of a sky: an even disc. C.w is one less the cosine of its half width.
    float s = rnd() * C.w;
    l.dir = turned(-D.xyz, 1.0 - s, sqrt(s * (2.0 - s)), 2.0 * PI * rnd()); l.dist = 1e6; l.rad = C.rgb; l.ok = l.disc = true;
  } else if (kind == 1) {
    vec3 j = C.w > 0.0 ? cosineDir(D.xyz) * C.w : vec3(0);
    l.dir = normalize(j - D.xyz); l.dist = 1e6; l.rad = C.rgb; l.ok = true;
  } else {
    vec3 target = P.xyz;
    if (kind == 3) { float a = rnd() - 0.5; target += U.xyz * a * U.w + V.xyz * (rnd() - 0.5) * U.w; }
    else if (C.w > 0.0) { vec3 r; r.x = rnd(); r.y = rnd(); r.z = rnd(); target += normalize(r - 0.5) * C.w * rnd(); }
    vec3 d = target - pos;
    l.dist = length(d);
    if (l.dist < 1e-6) return l;
    l.dir = d / l.dist;
    float k = 1.0 / (4.0 * PI * l.dist * l.dist), c = dot(D.xyz, -l.dir);
    if (kind == 2) {
      float outer = cos(D.w), inner = cos(D.w * (1.0 - max(0.001, V.w)));
      if (c <= outer) return l;
      k *= min(1.0, (c - outer) / max(1e-4, inner - outer));
    } else if (kind == 3) k *= max(0.0, c) * 2.0;
    l.rad = C.rgb * k; l.ok = true;
  }
  ${f.lamps ? 'if (X.z >= 0.0) { vec3 w = -l.dir; l.rad *= lampAt(int(X.z), vec3(dot(w, U.xyz), dot(w, V.xyz), dot(w, cross(U.xyz, V.xyz))), P.xyz, w, l.dist); }' : ''}
  l.rad *= float(count);
  return l;
}
/** What reaches a point along a way: nothing behind something solid, a share of each colour through clear things and media. */
vec3 through(vec3 o, vec3 d, float dist) {
  vec3 tr = vec3(1);
  ${f.clear ? `vec3 p = o; float left = dist;
  for (int i = 0; i < 64; i++) {
    Hit h = trace(p, d, left, false);
    if (h.tri < 0) break;
    Vert v = vertOf(h.tri, h.t, h.u, h.v, d);
    vec4 M = fetch(uData, uMatAt + v.mat);
    if (M.x < 0.5) return vec3(0);
    ${f.clearTrees ? `if (M.y > 0.5) {
      Surf s = clearTree(v.mat, placeOf(v, v.hitPos, d, float(i + 1), Ray(SHADOW, false, vec4(0, 0, i, 0)), vec2(0)));
      // A holdout is a hole for the eye only.
      if (s.portal > 0.5 || s.holdout > 0.5) return vec3(0);
      tr *= (1.0 - clamp(s.alpha, 0.0, 1.0)) * s.tint * s.weight;
    } else` : ''} tr *= 1.0 - clamp(M.z, 0.0, 1.0);
    if (top(tr) < 1e-4) return vec3(0);
    float e = lift(v.hitPos);
    p = v.hitPos + d * e; left -= h.t + e;
  }` : 'if (trace(o, d, dist, true).tri >= 0) return vec3(0);'}
  ${f.media ? 'tr *= mediaThrough(o, d, dist);' : ''}
  return tr;
}`;

/** Shader to RGB: the light on a surface as a colour, from every lamp and the world around. */
export const LIT = (f) => `
vec3 litBy(Ctx c, Surf s) {
  vec3 view = c.view, turn = c.normal, sum = vec3(0);
  if (s.bent && dot(normalize(s.normal), view) > 0.0) turn = normalize(s.normal);
  vec3 from = c.position;
  s.subsurface = 0.0;
  makeLobes(s, turn, c.normal, view, true, false, false);
  int looks = max(4, uLights * 4);
  for (int i = 0; i < looks; i++) {
    Light l = pickLight(from);
    if (!l.ok) continue;
    vec3 a, b; lobeValue(l.dir, l.world, l.disc, a, b); a += b;
    if (!(top(a) > 0.0)) continue;
    if (l.shadow) a *= through(from + turn * (dot(l.dir, turn) < 0.0 ? -lift(from) : lift(from)), l.dir, l.dist - 2e-4);
    sum += a * l.rad / float(looks);
  }
  vec3 albedo = s.baseColor * (1.0 - s.metallic) * (1.0 - s.transmission);
  for (int i = 0; i < 8 && !uSkyTable; i++) {
    vec3 d = cosineDir(turn);
    if (trace(from + c.normal * lift(from), d, 1e30, true).tri >= 0) continue;
    sum += worldAt(d, Ray(DIFFUSE, false, vec4(0)), 1.0, true) * albedo / 8.0;
  }
  return sum;
}`;
