// Lamps as things with a size for the GPU path tracer, as core/lamps.js has them: a point on one drawn from a place, and one met by a ray, each with the light
// that comes along the way and the chance per solid angle that the first would have picked it. And which things light reaches (core/lightlink.js).
import { lampSides } from '../core/lamps.js';
import { GLOW_FLAGS } from './gpuglow.js';

export const LIGHT_TEXELS = 8;
const KIND = { POINT: 0, SUN: 1, SPOT: 2, AREA: 3 };
const MOST_BOUNCES = 1e6;

/** A mask of objects as a table of the list; 0 for none. */
const maskAt = (list, mask) => (mask ? list.add(mask) : 0);
/** `lamp`: the number of its tree, −1 without one. */
export function lightRow(l, lamp, list) {
  const [a, b] = lampSides({ ...l, size: l.size ?? 1 });
  const round = l.shape === 'DISK' || l.shape === 'ELLIPSE';
  return [...l.position, KIND[l.kind] ?? 0, ...l.direction, l.spot ?? 0, ...l.color.map((c) => c * l.energy), l.radius ?? 0, ...l.u, a, ...l.v, l.blend ?? 0, l.group ?? -1, l.castShadow ? 1 : 0, lamp, (round ? 1 : 0) + (l.soft ? 2 : 0) + (l.met ? 4 : 0),
    b, l.spread ?? Math.PI / 2, l.rays ?? 63, l.bounces ?? MOST_BOUNCES, maskAt(list, l.receive), maskAt(list, l.block), 0, 0];
}
/** The sun of a sky: an even disc, which no ray meets. */
export const sunRow = (s) => [0, 0, 0, 4, ...s.direction, 0, ...s.color.map((c) => c * s.energy), 1 - Math.cos(s.radius), ...Array(8).fill(0), s.group ?? -1, 1, -1, 0, 0, 0, 63, MOST_BOUNCES, 0, 0, 0, 0];
/** Things that glow and have blockers of their own: [object, receivers, blockers, light group] each. */
export const glowRows = (scene, list) => (scene.glowLinks ?? []).flatMap((l, i) => (l?.block ? [i, maskAt(list, l.receive), maskAt(list, l.block), scene.crypto.objectGroups[i] ?? -1] : []));
/** Whether any ray can meet a lamp of the scene. */
export const meetsLamps = (scene) => scene.lights.some((l) => (l.met || l.rays & 1) && (l.kind === 'AREA' || l.radius > 1e-5));

/** Needs `lampAt` before it with f.lamps. Any way with a chance of 1e30 goes nowhere else. */
export const LAMPS = (f) => `
uniform int uLights, uLightAt, uSkyAt;
uniform bool uSkySun, uSkyTable;
struct Lamp { vec3 pos, dir, tone, u, v; float radius, spot, blend, a, b, spread, group, bounces; int kind, tree, look, rays, receive, block; bool shadow; };
Lamp lampOf(int i) {
  int at = uLightAt + i * ${LIGHT_TEXELS};
  vec4 P = fetch(uData, at), D = fetch(uData, at + 1), C = fetch(uData, at + 2), U = fetch(uData, at + 3), V = fetch(uData, at + 4), X = fetch(uData, at + 5), Y = fetch(uData, at + 6), Z = fetch(uData, at + 7);
  return Lamp(P.xyz, D.xyz, C.xyz, U.xyz, V.xyz, C.w, D.w, V.w, U.w, Y.x, Y.y, X.x, Y.w, int(P.w), int(X.z), int(X.w), int(Y.z), int(Z.x), int(Z.y), X.y > 0.5);
}
/** What a lamp's own tree makes of the light going along w. */
vec3 lampTint(Lamp l, vec3 w, float dist) { ${f.lamps ? 'if (l.tree >= 0) return lampAt(l.tree, vec3(dot(w, l.u), dot(w, l.v), dot(w, cross(l.u, l.v))), l.pos, w, dist);' : ''} return vec3(1); }
float spotShare(Lamp l, float c) { float edge = cos(l.spot); return c <= edge ? 0.0 : smoothstep(0.0, 1.0, (c - edge) / max(1e-6, (1.0 - edge) * l.blend)); }
float spreadShare(Lamp l, float c) {
  if (l.spread >= PI / 2.0 - 1e-4) return 1.0;
  float h = max(1e-3, l.spread), t = tan(h);
  return max(0.0, (t - sqrt(max(0.0, 1.0 - c * c)) / max(1e-9, c)) / (h < 0.1 ? h * h * h * (1.0 + 0.4 * h * h) / 3.0 : t - h));
}
float areaOf(Lamp l) { return l.a * l.b * ((l.look & 1) != 0 ? PI / 4.0 : 1.0); }
float sunWide(Lamp l) { return min(l.radius, PI / 2.0 - 1e-3); }
void sunAlong(Lamp l, out vec3 rad, out float pdf) { float w = sunWide(l), s = sin(w), q = sin(w * 0.5); rad = l.tone / (PI * s * s); pdf = 1.0 / (4.0 * PI * q * q); }
/** A ball, or a disc that turns to the place it lights, along a way from there. \`sure\`: the way was drawn to it, and rounding must not lose it. */
bool ballAlong(Lamp l, vec3 ro, vec3 rd, bool sure, out float t, out vec3 rad, out float pdf) {
  vec3 d = l.pos - ro; float far2 = dot(d, d), r2 = l.radius * l.radius, mid = dot(d, rd);
  t = pdf = 0.0; rad = vec3(0);
  if ((l.look & 2) != 0) {
    float far = sqrt(far2), c = far > 1e-9 ? mid / far : 0.0;
    if (!(c > 1e-6)) return false;
    t = far / c;
    vec3 off = rd * t - d;
    if (!sure && dot(off, off) > r2 * 1.0001) return false;
    pdf = t * t / (c * PI * r2);
  } else {
    vec3 off = d - rd * mid; float gap = dot(off, off), half_ = sqrt(max(0.0, r2 - gap)), s2 = r2 / max(1e-30, far2); bool in_ = far2 <= r2;
    if ((!in_ && mid <= 0.0) || (!sure && gap > r2 * 1.0001)) return false;
    t = in_ ? mid + half_ : mid - half_;
    if (!(t > 0.0)) return false;
    pdf = in_ ? 1.0 / (4.0 * PI) : (1.0 + sqrt(max(0.0, 1.0 - s2))) / (2.0 * PI * s2);
  }
  rad = l.tone / (4.0 * PI * PI * r2) * (l.kind == 2 ? spotShare(l, -dot(l.dir, rd)) : 1.0);
  return true;
}
/** A way to the lamp from a place. Without a size its pdf is 0, and \`rad\` is then what arrives in all. */
bool sampleLamp(Lamp l, vec3 pos, out vec3 dir, out float dist, out vec3 rad, out float pdf) {
  dir = -l.dir; dist = 1e6; rad = vec3(0); pdf = 0.0;
  float r1 = rnd(), r2 = rnd();
  if (l.kind == 1) {
    float w = sunWide(l);
    if (!(w > 1e-5)) { rad = l.tone; return true; }
    float q = sin(w * 0.5), x = r1 * 2.0 * q * q;
    dir = turned(dir, 1.0 - x, sqrt(x * (2.0 - x)), 2.0 * PI * r2);
    sunAlong(l, rad, pdf);
    return true;
  }
  if (l.kind == 3) {
    vec2 q = vec2(r1, r2) - 0.5;
    if ((l.look & 1) != 0) q = sqrt(r1) * 0.5 * vec2(cos(2.0 * PI * r2), sin(2.0 * PI * r2));
    vec3 d = l.pos + l.u * q.x * l.a + l.v * q.y * l.b - pos;
    dist = length(d);
    if (dist < 1e-6) return false;
    dir = d / dist;
    float c = -dot(l.dir, dir);
    if (!(c > 1e-6)) return false;
    rad = l.tone / (PI * areaOf(l)) * spreadShare(l, c); pdf = dist * dist / (c * areaOf(l));
    return true;
  }
  vec3 d = l.pos - pos; float far = length(d);
  if (!(l.radius > 1e-5)) {
    if (far < 1e-6) return false;
    dir = d / far; dist = far;
    rad = l.tone / (4.0 * PI * far * far) * (l.kind == 2 ? spotShare(l, -dot(l.dir, dir)) : 1.0);
    return true;
  }
  if ((l.look & 2) != 0) {
    if (far < 1e-6) return false;
    float r = sqrt(r1) * l.radius, long_ = length(vec2(far, r));
    dir = turned(d / far, far / long_, r / long_, 2.0 * PI * r2);
  } else if (far > l.radius) {
    // Inside the cone the ball fills; from within it, any way at all.
    float s2 = l.radius * l.radius / (far * far), x = r1 * s2 / (1.0 + sqrt(max(0.0, 1.0 - s2)));
    dir = turned(d / far, 1.0 - x, sqrt(x * (2.0 - x)), 2.0 * PI * r2);
  } else dir = turned(vec3(0, 0, 1), 1.0 - 2.0 * r1, 2.0 * PI * r2);
  return ballAlong(l, pos, dir, true, dist, rad, pdf);
}
/** The lamp where a ray meets it before tMax. */
bool lampHit(Lamp l, vec3 ro, vec3 rd, float tMax, out float t, out vec3 rad, out float pdf) {
  t = 1e6; rad = vec3(0); pdf = 0.0;
  if (l.kind == 1) {
    float w = sunWide(l), s = sin(w); vec3 q = cross(l.dir, rd);
    if (tMax < 1e6 || !(w > 1e-5) || dot(l.dir, rd) >= 0.0 || dot(q, q) > s * s) return false;
    sunAlong(l, rad, pdf);
    return true;
  }
  if (l.kind == 3) {
    float c = -dot(l.dir, rd);
    if (!(c > 1e-6)) return false;
    t = -dot(l.dir, l.pos - ro) / c;
    if (!(t > 1e-6) || t >= tMax) return false;
    vec3 p = ro + rd * t - l.pos;
    vec2 q = vec2(dot(p, l.u) / l.a, dot(p, l.v) / l.b);
    if ((l.look & 1) != 0 ? dot(q, q) > 0.25 : abs(q.x) > 0.5 || abs(q.y) > 0.5) return false;
    rad = l.tone / (PI * areaOf(l)) * spreadShare(l, c); pdf = t * t / (c * areaOf(l));
    return true;
  }
  return l.radius > 1e-5 && ballAlong(l, ro, rd, false, t, rad, pdf) && t < tMax;
}`;

/**
 * Lamps that rays meet: they have no body, so a ray meets all that lie before what it hits, and goes on. One with blockers of its own is looked for right where
 * the ray set out, past everything that is none of them. The first layer is all that comes, then a layer for each light group. `head`: everything up to the kit and LIGHT.
 */
export const meetProgram = (f, head, groups) => `${head}
uniform sampler2DArray uHit;
void main() {
  vec3 all = vec3(0), own[${Math.max(1, groups)}];
  for (int i = 0; i < ${Math.max(1, groups)}; i++) own[i] = vec3(0);
  Path p = loadPath();
  if (p.alive) {
    int bits = rayBits(p); bool straight = p.depth == 0.0;
    vec4 H = layer(uHit, 0); float far = p.gone + (H.y < 0.0 ? 1e7 : H.x); vec3 start = p.ro - p.rd * p.gone;
    stage(13);
    for (int i = 0; i < uLights; i++) {
      Lamp l = lampOf(i);
      if ((!straight && (l.look & 4) == 0) || (l.rays & bits) != bits || (l.receive > 0 && p.from >= 0.0 && !masked(l.receive, int(p.from)))) continue;
      bool linked = l.block > 0 && !straight;
      if (linked && !p.fresh) continue;
      float t, pdf; vec3 rad;
      if (!lampHit(l, linked ? p.ro : start, p.rd, linked ? 1e30 : far, t, rad, pdf) || (!linked && t <= p.gone) || !(top(rad) > 0.0)) continue;
      if (linked) rad *= through(p.ro, p.rd, t - 2e-4, false, l.shadow ? l.block : -1);
      ${f.media ? 'else rad *= mediaThrough(p.ro, p.rd, t - p.gone, bits);' : ''}
      rad = within(rad * p.thr * lampTint(l, -p.rd, t) * (straight ? 1.0 : shareOf(p.chance, pdf / float(uChoices))), p.depth - 1.0);
      all += rad;
      for (int g = 0; g < ${groups}; g++) if (float(g) == l.group) own[g] += rad;
    }
  }
  O0 = vec4(all, 0); ${Array.from({ length: groups }, (_, i) => `O${i + 1} = vec4(own[${i}], 0);`).join(' ')}
}`;

/** Things that glow with blockers of their own, where a ray set out: each is reached when none of those stands in the way. Adds to what meetProgram gave (blended). `head` ends with \`glowTree\`. */
export const glowProgram = (f, head, groups) => `${head}
uniform int uGlowAt, uGlows;
void main() {
  vec3 all = vec3(0), own[${Math.max(1, groups)}];
  for (int i = 0; i < ${Math.max(1, groups)}; i++) own[i] = vec3(0);
  Path p = loadPath();
  if (p.alive && p.fresh && p.from >= 0.0) {
    int bits = rayBits(p);
    stage(14);
    for (int k = 0; k < uGlows; k++) {
      vec4 G = fetch(uData, uGlowAt + k);
      if (G.y > 0.0 && !masked(int(G.y), int(p.from))) continue;
      vec3 q = p.ro;
      for (int guard = 0; guard < 256 * uOnce; guard++) {
        Hit h = trace(q, p.rd, 1e30, false, bits);
        if (h.tri < 0) break;
        int at = objectOf(h.tri);
        if (at == int(G.x)) {
          Vert v = vertOf(h.tri, h.t, h.u, h.v, p.rd);
          vec4 M = fetch(uData, uGlowMatAt + v.mat); vec3 c = M.rgb;
          ${f.glowTrees ? `if ((int(M.w) & ${GLOW_FLAGS.linked}) != 0) c = glowTree(v.mat, placeOf(v, v.hitPos, p.rd, p.depth, p.ray, p.screen));` : ''}
          c = within(c * p.thr * glowShare(p, h.tri, distance(p.ro, v.hitPos)), p.depth - 1.0);
          all += c;
          for (int g = 0; g < ${groups}; g++) if (float(g) == G.w) own[g] += c;
          break;
        }
        if (masked(int(G.z), at)) break;
        q += p.rd * (h.t + lift(q));
      }
    }
  }
  O0 = vec4(all, 0); ${Array.from({ length: groups }, (_, i) => `O${i + 1} = vec4(own[${i}], 0);`).join(' ')}
}`;
