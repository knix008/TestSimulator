// Light that the GPU path tracer looks for besides lamps, as core/glowlights.js and core/skyways.js have it: the list of triangles that glow, and the ways
// into the world through its bright places and through portals. And the cut that keeps one sample's light within the render's clamps.
import { glowOf } from '../core/glowlights.js';
import { SKY_SIZE } from './gpulight.js';

/** Flags beside what a material gives off: its tree for blockers of its own, its tree for the list, the sides looked for, whether its light asks the ray, a veil. */
export const GLOW_FLAGS = { linked: 1, listed: 2, sides: 4, asks: 16, veil: 64 };

/**
 * What every material gives off when it has no tree (a share of what is seen, as glowOf), with GLOW_FLAGS. `linked`, `listed`: which have trees in those programs.
 */
export const glowMaterialRows = (scene, list, linked = [], listed = []) => scene.materials.flatMap((m, i) => {
  const flags = (linked[i] ? GLOW_FLAGS.linked : 0) + (listed[i] ? GLOW_FLAGS.listed : 0) + (list?.sides[i] ?? 0) * GLOW_FLAGS.sides + (list?.asks[i] ? GLOW_FLAGS.asks : 0) + (m.veil ? GLOW_FLAGS.veil : 0);
  return [...(m.nodes ? [0, 0, 0] : glowOf(m)), flags];
});

/**
 * The list on the card: texels of (share before it, triangle in the card's order, share, 0), one more holding the whole; and the share of each triangle in
 * the card's order, four to a texel, 0 for those not on it.
 */
export function glowListRows(list, order) {
  const at = new Int32Array(order.length);
  order.forEach((t, i) => { at[t] = i; });
  const n = list.tris.length;
  const rows = new Float32Array((n + 1) * 4);
  const shares = new Float32Array(Math.ceil(order.length / 4) * 4 || 4);
  for (let k = 0; k < n; k++) {
    const tri = at[list.tris[k]];
    rows.set([list.total[k], tri, list.share[k], 0], k * 4);
    shares[tri] = list.share[k];
  }
  rows[n * 4] = 1;
  return { rows, shares, count: n };
}

/** The clamps as a GLSL function: a sample's light after so many bounces cut to at most three times the setting in all; 0 is none. In HEAD. */
export const WITHIN = `
uniform vec2 uClamp;
// How many lights there are to pick from evenly: lamps, a sky's sun, the ways into the world, the list.
uniform int uChoices;
vec3 within(vec3 c, float bounced) {
  float most = 3.0 * (bounced > 0.0 ? uClamp.y : uClamp.x), all = abs(c.x) + abs(c.y) + abs(c.z);
  if (!(all >= 0.0)) return vec3(0);
  return most > 0.0 && all > most ? c * (most / all) : c;
}`;

/** Where the table of glowMaterialRows is: once in a program however often it is asked for. */
export const GLOW_MATS = `
#ifndef GLOW_MATS
#define GLOW_MATS
uniform int uGlowMatAt;
#endif`;
/** How often a triangle of the list is picked for a way that meets it \`t\` along: per solid angle among them alone. Needs the material flags at uGlowMatAt. */
export const GLOW_CHANCE = `${GLOW_MATS}
uniform int uGlowListAt, uGlowList, uGlowShareAt;
/** A triangle's normal on its front, and its size. */
vec3 frontOf(int tri, out float area) {
  vec3 p0 = cornerPos(tri, 0), n = cross(cornerPos(tri, 1) - p0, cornerPos(tri, 2) - p0);
  float size = length(n); area = size * 0.5;
  return size > 0.0 ? (dot(n, cornerNormal(tri, 0)) < 0.0 ? -n : n) / size : vec3(0);
}
int glowFlags(int mat) { return int(fetch(uData, uGlowMatAt + mat).w); }
float glowChance(int tri, vec3 rd, float t) {
  if (uGlowList == 0) return 0.0;
  float share = fetch(uData, uGlowShareAt + tri / 4)[tri % 4], area;
  if (!(share > 0.0)) return 0.0;
  vec3 n = frontOf(tri, area);
  float c = -dot(n, rd);
  int sides = (glowFlags(int(fetch(uFaces, tri * 4 + 3).x)) >> 2) & 3;
  if (!(abs(c) > 1e-6) || (sides & (c > 0.0 ? 1 : 2)) == 0 || !(area > 0.0)) return 0.0;
  return share * t * t / (abs(c) * area);
}
/** How much counts of what a ray finds on a triangle that glows: the rest was looked for where it set out. */
float glowShare(Path p, int tri, float t) {
  if (p.depth == 0.0 || uGlowList == 0 || ((glowFlags(int(fetch(uFaces, tri * 4 + 3).x)) & ${GLOW_FLAGS.asks}) != 0 && p.ray.kind != DIFFUSE)) return 1.0;
  return shareOf(p.chance, glowChance(tri, p.rd, t) / float(uChoices));
}`;

/** Ways into the world: its table of bright places and portals that are open to a place. Needs LAMPS before it. */
export const WAYS = (f) => `
uniform int uPortalFrom, uPortals;
uniform bool uSkyAsks;
bool opens(int k, vec3 pos) { Lamp m = lampOf(uPortalFrom + k); return dot(m.dir, pos - m.pos) > 1e-6; }
int openTo(vec3 pos) { int n = 0; for (int k = 0; k < uPortals; k++) if (opens(k, pos)) n++; return n; }
/** How often drawWay would go this way from a place. */
float wayChance(vec3 pos, vec3 d) {
  int open = openTo(pos); float chance = 0.0;
  ${f.sky ? `if (uSkyTable) {
    float turn = atan(d.y, d.x) / (2.0 * PI), high = acos(clamp(d.z, -1.0, 1.0));
    int cell = min(${SKY_SIZE[1] - 1}, int(floor(high / PI * ${SKY_SIZE[1]}.0))) * ${SKY_SIZE[0]} + min(${SKY_SIZE[0] - 1}, int(floor((turn < 0.0 ? turn + 1.0 : turn) * ${SKY_SIZE[0]}.0)));
    chance = fetch(uData, uSkyAt + cell).y * ${SKY_SIZE[0] * SKY_SIZE[1]}.0 / (2.0 * PI * PI * max(1e-6, length(d.xy))) * (open > 0 ? 0.5 : 1.0);
  }` : ''}
  for (int k = 0; k < uPortals; k++) {
    if (!opens(k, pos)) continue;
    float t, pdf; vec3 rad;
    if (lampHit(lampOf(uPortalFrom + k), pos, d, 1e30, t, rad, pdf)) chance += pdf * (uSkyTable ? 0.5 : 1.0) / float(open);
  }
  return chance;
}
/** A way into the world from a place; false where there is none. */
bool drawWay(vec3 pos, out vec3 d) {
  int open = openTo(pos);
  d = vec3(0, 0, 1);
  if (open > 0 && (!uSkyTable || rnd() < 0.5)) {
    int pick = min(open - 1, int(rnd() * float(open)));
    for (int k = 0; k < uPortals; k++) {
      if (!opens(k, pos)) continue;
      if (pick-- > 0) continue;
      float dist, pdf; vec3 rad;
      return sampleLamp(lampOf(uPortalFrom + k), pos, d, dist, rad, pdf);
    }
    return false;
  }
  ${f.sky ? `if (!uSkyTable) return false;
  const int cells = ${SKY_SIZE[0] * SKY_SIZE[1]};
  float r = rnd() * fetch(uData, uSkyAt + cells).x;
  int lo = 0, hi = cells - 1;
  for (int k = 0; k < 16 * uOnce && lo < hi; k++) { int m = (lo + hi + 1) >> 1; if (fetch(uData, uSkyAt + m).x <= r) lo = m; else hi = m - 1; }
  float y = (float(lo / ${SKY_SIZE[0]}) + rnd()) / ${SKY_SIZE[1]}.0, a = (float(lo % ${SKY_SIZE[0]}) + rnd()) / ${SKY_SIZE[0]}.0 * 2.0 * PI, t = y * PI;
  d = vec3(sin(t) * cos(a), sin(t) * sin(a), cos(t));
  return true;` : 'return false;'}
}`;
