// Parts of the GPU path tracer's programs that know about light: what surfaces and media do with it, where it comes from, what gets through.
// The numbers are those of core/pathtracer.js, volumes.js; surfaces are in gpulobes.js. `f` says what a scene has, so that only that is compiled.
import { phaseTable } from '../core/shadelobes.js';
import { GLOW_CHANCE, GLOW_FLAGS, WAYS } from './gpuglow.js';
import { LAMPS } from './gpulamps.js';

export const VOLUME_TEXELS = 13;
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
#ifdef MOVES
/** By the three rows at \`at\`, or where \`own\` is set by those of the path's moment there. */
vec3 byRows(int at, int own, vec4 q) {
  float x = clamp(moment, 0.0, 1.0) * float(uMoments - 1); int i = min(uMoments - 2, int(x)), next = own > 0 ? 3 : 0;
  if (own > 0) at = own + i * 3;
  return mix(vec3(dot(fetch(uData, at), q), dot(fetch(uData, at + 1), q), dot(fetch(uData, at + 2), q)), vec3(dot(fetch(uData, at + next), q), dot(fetch(uData, at + next + 1), q), dot(fetch(uData, at + next + 2), q)), x - float(i));
}
#else
vec3 byRows(int at, int own, vec4 q) { return vec3(dot(fetch(uData, at), q), dot(fetch(uData, at + 1), q), dot(fetch(uData, at + 2), q)); }
#endif
vec3 inside(int i, vec3 p, float w) { return byRows(uVolumeAt + i * ${VOLUME_TEXELS} + 10, int(about(i, 7).y), vec4(p, w)); }
/** The kinds of rays that meet a medium, and which object it is. */
int metBy(int i) { return about(i, 1).w > 1.5 ? 63 : int(about(i, 7).z); }
float ownerOf(int i) { return about(i, 1).w > 1.5 ? -1.0 : about(i, 7).w; }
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
${f.blur ? `/** How far what is at a place travels while the shutter is open: \`flowAt\` of core/volumes.js, from the rows blurRows writes. */
vec3 flowAt(int at, vec3 p) {
  vec4 a = fetch(uData, at), b = fetch(uData, at + 1), c = fetch(uData, at + 2);
  if (b.w > 0.5 || c.w > 0.5) p = byRows(at + 3, int(c.w), vec4(p, 1));
  vec3 x = (p - b.xyz) / (c.xyz - b.xyz) * a.xyz - 0.5, u = x - floor(x), sum = vec3(0);
  ivec3 n = ivec3(a.xyz), lo = ivec3(floor(x));
  for (int k = 0; k < 8 * uOnce; k++) {
    ivec3 far = ivec3(k & 1, (k >> 1) & 1, k >> 2), q = lo + far;
    if (any(lessThan(q, ivec3(0))) || any(greaterThanEqual(q, n))) continue;
    vec3 w = mix(1.0 - u, u, vec3(far));
    sum += fetch(uData, at + 6 + q.x + q.y * n.x + q.z * n.x * n.y).xyz * w.x * w.y * w.z;
  }
  return sum;
}
/** Where what is at a place now was when the cells were as they are written, if that is inside them. */
bool carried(int i, inout vec3 p) {
  int at = int(about(i, 7).x);
  if (at == 0) return true;
  float t = moment - fetch(uData, at).w;
  p -= flowAt(at, p - flowAt(at, p) * t) * t;
  vec3 q = p;
  ${f.turned ? 'if (about(i, 5).w > 0.5) q = inside(i, p, 1.0);' : ''}
  return all(greaterThanEqual(q, about(i, 0).xyz)) && all(lessThanEqual(q, about(i, 1).xyz));
}` : ''}
/** A medium at a place, smooth between its cells. */
Med mediumAt(int i, vec3 p) {
  vec4 a = about(i, 0), b = about(i, 1), c = about(i, 2), d = about(i, 3);
  Med m; m.scatter = m.total = m.glow = vec3(0); m.g = about(i, 4).w;
  int kind = int(b.w);
  if (kind == 2) { m.scatter = about(i, 7).xyz; m.total = about(i, 8).xyz; m.glow = about(i, 9).xyz; return m; }
  ${f.air ? 'if (kind == 3) return airAt(p);' : ''}
  ${f.blur ? 'if (!carried(i, p)) return m;' : ''}
  ${f.turned ? 'if (about(i, 5).w > 0.5) p = inside(i, p, 1.0);' : ''}
  ivec3 n = ivec3(c.xyz);
  vec3 x = clamp((p - a.xyz) / (b.xyz - a.xyz) * vec3(n) - 0.5, vec3(0), vec3(n - 1));
  ivec3 lo = min(ivec3(floor(x)), max(ivec3(0), n - 2)), hi = min(lo + 1, n - 1);
  vec3 u = x - vec3(lo);
  ${f.grids ? `if (kind == 0) {
    vec2 sum = vec2(0);
    for (int k = 0; k < 8 * uOnce; k++) {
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
  for (int k = 0; k < 8 * uOnce; k++) {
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
    for (int k = 0; k < 12 * uOnce && lo < hi; k++) { int m = (lo + hi + 1) >> 1; if (fetch(uData, at + m).x >= c) lo = m; else hi = m - 1; }
    return fetch(uData, at + lo).z;
  }` : ''}
  g = clamp(g, -0.99, 0.99);
  return (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * c, 1.5));
}
float phaseCosine(int i, float g, float r) {
  ${f.phases ? `int at = int(about(i, 6).w);
  if (at > 0) {
    int lo = 0, hi = ${PHASE_STEPS - 1};
    for (int k = 0; k < 12 * uOnce && lo < hi; k++) { int m = (lo + hi + 1) >> 1; if (fetch(uData, at + m).y <= r) lo = m; else hi = m - 1; }
    vec4 a = fetch(uData, at + lo), b = fetch(uData, at + lo + 1);
    return mix(a.x, b.x, b.y > a.y ? (r - a.y) / (b.y - a.y) : 0.0);
  }` : ''}
  g = clamp(g, -0.99, 0.99);
  if (abs(g) < 1e-3) return 1.0 - 2.0 * r;
  float q = (1.0 - g * g) / (1.0 - g + 2.0 * g * r);
  return clamp((1.0 + g * g - q * q) / (2.0 * g), -1.0, 1.0);
}
/** The share of each colour of light that gets through along a way: ratio tracking. */
vec3 mediaThrough(vec3 o, vec3 d, float tMax, int rays) {
  vec3 tr = vec3(1);
  for (int i = 0; i < MEDIA; i++) {
    float t, far;
    ${f.metMedia ? 'if ((metBy(i) & rays) == 0) continue;' : ''}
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
 * Everything a program needs to ask for direct light. Needs TRACE, VERTEX, PATH, surfaces and, with \`lobes\`, LOBES before it, and the trees that light meets:
 * `worldAt` always, `clearTree` with f.clearTrees, `lampAt` with f.lamps, `listedTree` with f.listedTrees. Without \`lobes\` no light is picked here.
 */
export const LIGHT = (f, lobes = false) => `
${f.media ? MEDIA(f) : ''}
${LAMPS(f)}
${f.ways ? WAYS(f) : ''}
${GLOW_CHANCE}
uniform float uWorldGroup;
#ifndef OBJECTS
#define OBJECTS
uniform int uObjectAt;
#endif
struct Light { vec3 dir, rad; float dist, group, chance, bounces; int rays, receive, block; bool shadow, ok, any, disc; };
/** Whether a light may shine on an object, for a path that scattered so often, through a ray of these kinds. */
bool reaches(Light l, float object, float scatters, int bits) { return l.ok && scatters <= l.bounces && (l.rays & bits) != 0 && (l.receive == 0 || object < 0.0 || masked(l.receive, int(object))); }
${f.glowList ? `/** What a place on something that glows sends along a way to it, as much as shows of it. */
vec3 glowSeen(Vert v, vec3 d, Ray r, float depth) {
  vec4 M = fetch(uData, uGlowMatAt + v.mat);
  vec3 glow = M.rgb;
  ${f.listedTrees ? `if ((int(M.w) & ${GLOW_FLAGS.listed}) != 0) {
    Surf s = listedTree(v.mat, placeOf(v, v.hitPos, d, depth, r, vec2(0)));
    glow = s.emission * s.weight * (s.glowing > 0.5 ? 1.0 : clamp(s.alpha, 0.0, 1.0));
    ${f.glowCover && lobes ? `if (s.glowBelow > 0.5 && (s.sheen > 0.0 || s.coat > 0.0) && top(glow) > 0.0) {
      vec3 n = v.n; if (s.bent && dot(normalize(s.normal), -d) > 0.0) n = normalize(s.normal);
      makeLobes(s, n, v.n, -d, v.entering, true, false); glow *= Lcover;
    }` : ''}
  }` : ''}
  ${f.glowCoverPlain && lobes ? `if ((int(M.w) & ${GLOW_FLAGS.listed}) == 0 && top(glow) > 0.0) { Surf s = plainOf(v.mat); if (s.glowBelow > 0.5 && (s.sheen > 0.0 || s.coat > 0.0)) { makeLobes(s, v.n, v.n, -d, v.entering, true, false); glow *= Lcover; } }` : ''}
  return glow;
}` : ''}
/**
 * One light picked evenly from all: lamps, a sky's sun, the ways into the world, what glows. Which way, how far, how bright, seen from a place by a ray
 * \`next\` that would go on from there \`depth\` deep. \`alone\`: no ray goes on from there that could find it too.
 */
Light pickLight(vec3 pos, Ray next, float depth, bool alone) {
  Light l; l.ok = l.any = l.disc = false; l.group = -1.0; l.shadow = false; l.dir = l.rad = vec3(0); l.dist = l.chance = 0.0; l.bounces = 1e6; l.rays = 63; l.receive = l.block = 0;
  int listed = uLights + (uSkySun ? 1 : 0), count = uChoices;
  if (count == 0) return l;
  int i = min(int(rnd() * float(count)), count - 1);
  ${f.ways ? `if (i == listed) {
    l.group = uWorldGroup; l.shadow = l.any = true; l.rays = uSkyAsks ? 2 : 63; l.dist = 1e6;
    // Portals alone do not find all of it, so without rays that find the rest they are no help.
    vec3 d;
    if ((alone && !uSkyTable) || !drawWay(pos, d)) return l;
    float chance = wayChance(pos, d);
    if (!(chance > 0.0)) return l;
    l.dir = d; l.rad = worldAt(d, next, depth, uSkySun) / chance * float(count); l.chance = alone ? 0.0 : chance / float(count); l.ok = top(l.rad) > 0.0;
    return l;
  }` : ''}
  ${f.glowList ? `if (uGlowList > 0 && i == count - 1) {
    l.shadow = l.any = true;
    float r = rnd();
    int lo = 0, hi = uGlowList - 1;
    for (int k = 0; k < 24 * uOnce && lo < hi; k++) { int m = (lo + hi + 1) >> 1; if (fetch(uData, uGlowListAt + m).x <= r) lo = m; else hi = m - 1; }
    int tri = int(fetch(uData, uGlowListAt + lo).y);
    float s = sqrt(rnd()), u = s * rnd(), w = s - u;
    vec3 p0 = cornerPos(tri, 0), q = p0 + (cornerPos(tri, 1) - p0) * u + (cornerPos(tri, 2) - p0) * w, d = q - pos;
    float dist = length(d);
    if (!(dist > 1e-6)) return l;
    d /= dist;
    float pdf = glowChance(tri, d, dist);
    if (!(pdf > 0.0)) return l;
    int object = objectOf(tri); vec4 own = fetch(uData, uObjectAt + object);
    int rays = int(fetch(uFaces, tri * 4 + 3).y) & 63;
    l.group = own.x; l.receive = int(own.z); l.block = int(own.w); l.rays = (glowFlags(int(fetch(uFaces, tri * 4 + 3).x)) & ${GLOW_FLAGS.asks}) != 0 ? rays & 2 : rays;
    // Short of the triangle itself, which the numbers of the card may not tell from a little beyond.
    l.dir = d; l.dist = dist - lift(q); l.rad = glowSeen(vertOf(tri, dist, u, w, d), d, next, depth) / pdf * float(count); l.chance = alone ? 0.0 : pdf / float(count); l.ok = top(l.rad) > 0.0;
    return l;
  }` : ''}
  Lamp m = lampOf(i);
  l.group = m.group; l.shadow = m.shadow; l.bounces = m.bounces; l.rays = m.rays; l.receive = m.receive; l.block = m.block;
  if (m.kind == 4) {
    // The sun of a sky: an even disc. C.w is one less the cosine of its half width.
    float s = rnd() * m.radius;
    l.dir = turned(-m.dir, 1.0 - s, sqrt(s * (2.0 - s)), 2.0 * PI * rnd()); l.dist = 1e6; l.rad = m.tone; l.ok = l.disc = true;
  } else {
    float pdf;
    if (!sampleLamp(m, pos, l.dir, l.dist, l.rad, pdf) || !(top(l.rad) > 0.0)) return l;
    if (pdf > 0.0) l.rad /= pdf;
    if ((m.look & 4) != 0 && !alone) l.chance = pdf / float(count);
    l.rad *= lampTint(m, -l.dir, l.dist); l.ok = true;
  }
  l.rad *= float(count);
  return l;
}
/** What reaches a point along a way: nothing behind something solid, a share of each colour through clear things and media. */
vec3 through(vec3 o, vec3 d, float dist, bool any, int block) {
  vec3 tr = vec3(1);
  ${f.clear || f.blocks ? `vec3 p = o; float left = block < 0 ? -1.0 : dist;
  for (int i = 0, guard = 0; i < 64 * uOnce && guard < 65536 && left > 0.0; i++, guard++) {
    Hit h = trace(p, d, left, any, 32);
    if (h.tri < 0) break;
    ${f.blocks ? 'if (block > 0 && !masked(block, objectOf(h.tri))) { float s = h.t + lift(p + d * h.t); p += d * s; left -= s; i--; continue; }' : ''}
    if (any) return vec3(0);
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
  }` : 'if (trace(o, d, dist, true, 32).tri >= 0) return vec3(0);'}
  ${f.media ? 'if (!any) tr *= mediaThrough(o, d, dist, 32);' : ''}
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
  int looks = max(4, uLights * 4); float object = float(objectOf(c.tri));
  for (int i = 0; i < looks; i++) {
    Light l = pickLight(from, Ray(DIFFUSE, false, vec4(1, 0, 0, 0)), 1.0, true);
    if (!reaches(l, object, 0.0, 63)) continue;
    ${f.glowCover || f.glowCoverPlain ? 'makeLobes(s, turn, c.normal, view, true, false, false);' : ''}
    vec3 a, b; lobeValue(l.dir, l.any, l.disc, 0.0, l.rays, a, b); a += b;
    if (!(top(a) > 0.0)) continue;
    if (l.shadow) a *= through(from + turn * (dot(l.dir, turn) < 0.0 ? -lift(from) : lift(from)), l.dir, l.dist - 2e-4, false, l.block);
    sum += a * l.rad / float(looks);
  }
  vec3 albedo = s.baseColor * (1.0 - s.metallic) * (1.0 - s.transmission);
  for (int i = 0; i < 8 * uOnce && !uSkyTable; i++) {
    vec3 d = cosineDir(turn);
    if (trace(from + c.normal * lift(from), d, 1e30, true, 2).tri >= 0) continue;
    sum += worldAt(d, Ray(DIFFUSE, false, vec4(0)), 1.0, true) * albedo / 8.0;
  }
  return sum;
}`;
