// The procedural textures in GLSL: the numbers of core/noisetex.js, and of core/noise.js for nodes from before. The parts are made for the number
// of dimensions, the fractal and the feature a node asks for, so that a program holds only what it uses.

const T = ['', 'float', 'vec2', 'vec3', 'vec4'];
const part = (n, k) => (n === 1 ? '' : `.${'xyzw'[k]}`);
/** Code for each coordinate, joined. */
const all = (n, make, join = ' ') => Array.from({ length: n }, (_, k) => make(part(n, k), k)).join(join);

const HASH = `
uint rotl(uint x, int k) { return (x << k) | (x >> (32 - k)); }
uint hashEnd(uint a, uint b, uint c) {
  c ^= b; c -= rotl(b, 14); a ^= c; a -= rotl(c, 11); b ^= a; b -= rotl(a, 25); c ^= b; c -= rotl(b, 16);
  a ^= c; a -= rotl(c, 4); b ^= a; b -= rotl(a, 14); c ^= b; c -= rotl(b, 24); return c;
}
uint hash(uint x) { uint s = 0xdeadbf00u; return hashEnd(s + x, s, s); }
uint hash(uvec2 p) { uint s = 0xdeadbf04u; return hashEnd(s + p.x, s + p.y, s); }
uint hash(uvec3 p) { uint s = 0xdeadbf08u; return hashEnd(s + p.x, s + p.y, s + p.z); }
uint hash(uvec4 p) {
  uint s = 0xdeadbf0cu, a = s + p.x, b = s + p.y, c = s + p.z;
  a -= c; a ^= rotl(c, 4); c += b; b -= a; b ^= rotl(a, 6); a += c; c -= b; c ^= rotl(b, 8); b += a;
  a -= c; a ^= rotl(c, 16); c += b; b -= a; b ^= rotl(a, 19); a += c; c -= b; c ^= rotl(b, 4); b += a;
  return hashEnd(a + p.w, b, c);
}
uint bitsOf(float x) { return x == 0.0 ? 0u : floatBitsToUint(x); }
float share(uint h) { return float(h >> 8u) / 16777215.0; }
float rand(float x) { return share(hash(bitsOf(x))); }
float rand(vec2 p) { return share(hash(uvec2(bitsOf(p.x), bitsOf(p.y)))); }
float rand(vec3 p) { return share(hash(uvec3(bitsOf(p.x), bitsOf(p.y), bitsOf(p.z)))); }
float rand(vec4 p) { return share(hash(uvec4(bitsOf(p.x), bitsOf(p.y), bitsOf(p.z), bitsOf(p.w)))); }
vec3 randColor(float p) { return vec3(rand(p), rand(vec2(p, 1)), rand(vec2(p, 2))); }
vec3 randColor(vec2 p) { return vec3(rand(p), rand(vec3(p, 1)), rand(vec3(p, 2))); }
vec3 randColor(vec3 p) { return vec3(rand(p), rand(vec4(p, 1)), rand(vec4(p, 2))); }
vec3 randColor(vec4 p) { return vec3(rand(p), rand(p.zxwy), rand(p.wzyx)); }
float jitterOf(float c) { return rand(c); }
vec2 jitterOf(vec2 c) { return vec2(rand(c), rand(vec3(c, 1))); }
vec3 jitterOf(vec3 c) { return randColor(c); }
vec4 jitterOf(vec4 c) { return vec4(rand(c), rand(c.wxyz), rand(c.zwxy), rand(c.yzwx)); }`;

const GRADIENTS = {
  1: 'float gradAt(uint h, float p) { uint k = h & 15u; float g = 1.0 + float(k & 7u); return ((k & 8u) != 0u ? -g : g) * p; }',
  2: 'float gradAt(uint h, vec2 p) { uint k = h & 7u; float u = k < 4u ? p.x : p.y, v = 2.0 * (k < 4u ? p.y : p.x); return ((k & 1u) != 0u ? -u : u) + ((k & 2u) != 0u ? -v : v); }',
  3: 'float gradAt(uint h, vec3 p) { uint k = h & 15u; float u = k < 8u ? p.x : p.y, v = k < 4u ? p.y : k == 12u || k == 14u ? p.x : p.z; return ((k & 1u) != 0u ? -u : u) + ((k & 2u) != 0u ? -v : v); }',
  4: 'float gradAt(uint h, vec4 p) { uint k = h & 31u; float u = k < 24u ? p.x : p.y, v = k < 16u ? p.y : p.z, s = k < 8u ? p.z : p.w; return ((k & 1u) != 0u ? -u : u) + ((k & 2u) != 0u ? -v : v) + ((k & 4u) != 0u ? -s : s); }',
};
const perlin = (n) => `
${GRADIENTS[n]}
float perlin(${T[n]} p) {
  p -= 100000.0 * trunc(p / 100000.0);
  ${T[n]} cell = floor(p), q = p - cell, u = q * q * q * (q * (q * 6.0 - 15.0) + 10.0);
  float sum = 0.0;
  for (int i = 0; i < ${1 << n}; i++) {
    ${T[n]} at = ${n === 1 ? 'float(i)' : `${T[n]}(${all(n, (_, k) => `(i >> ${k}) & 1`, ', ')})`}, w = mix(1.0 - u, u, at);
    sum += gradAt(hash(${n === 1 ? 'uint(int(cell + at))' : `uvec${n}(ivec${n}(cell + at))`}), q - at) * ${all(n, (k) => `w${k}`, ' * ')};
  }
  return sum * ${['', '0.25', '0.6616', '0.982', '0.8344'][n]};
}`;

const FRACTAL = {
  FBM: (P) => `
  float sum = 0.0, amp = 1.0, most = 0.0, k = 1.0;
  for (int i = 0; i <= whole; i++) { sum += perlin(p * k) * amp; most += amp; amp *= rough; k *= lac; }
  if (rest == 0.0) return level ? 0.5 * sum / most + 0.5 : sum;
  float more = sum + perlin(p * k) * amp;
  return level ? mix(0.5 * sum / most + 0.5, 0.5 * more / (most + amp) + 0.5, rest) : mix(sum, more, rest);`,
  MULTIFRACTAL: () => `
  float value = 1.0, power = 1.0;
  for (int i = 0; i <= whole; i++) { value *= power * perlin(p) + 1.0; power *= rough; p *= lac; }
  return rest > 0.0 ? value * (rest * power * perlin(p) + 1.0) : value;`,
  HETERO_TERRAIN: () => `
  float power = rough, value = offset + perlin(p); p *= lac;
  for (int i = 1; i <= whole; i++) { value += (perlin(p) + offset) * power * value; power *= rough; p *= lac; }
  return rest > 0.0 ? value + rest * (perlin(p) + offset) * power * value : value;`,
  HYBRID_MULTIFRACTAL: () => `
  float power = 1.0, value = 0.0, weight = 1.0;
  for (int i = 0; weight > 0.001 && i <= whole; i++) { weight = min(1.0, weight); float s = (perlin(p) + offset) * power; power *= rough; value += weight * s; weight *= gain * s; p *= lac; }
  return rest > 0.0 && weight > 0.001 ? value + rest * min(1.0, weight) * (perlin(p) + offset) * power : value;`,
  RIDGED_MULTIFRACTAL: () => `
  float power = rough, s = offset - abs(perlin(p)); s *= s; float value = s;
  for (int i = 1; i <= whole; i++) { p *= lac; float weight = clamp(s * gain, 0.0, 1.0); s = offset - abs(perlin(p)); s *= s * weight; value += s * power; power *= rough; }
  return value;`,
};
const fractal = (type, n) => `
float fractal${type}(${T[n]} p, float detail, float rough, float lac, float offset, float gain, bool level) {
  float d = clamp(detail, 0.0, 15.0); int whole = int(d); float rest = d - float(whole);${FRACTAL[type]()}
}`;
/** Far, fixed shifts that make one noise look like several. */
const shifts = (n) => `
${T[n]} farShift(${T[n]} p, float seed) { return p + 100.0 + 100.0 * ${n === 1 ? 'rand(seed)' : `${T[n]}(${all(n, (_, k) => `rand(vec2(seed, ${k}))`, ', ')})`}; }`;
const noise = (type, n) => `
${T[n]} distort(${T[n]} p, float by, int _) { if (by == 0.0) return p; return p + by * ${n === 1 ? 'perlin(farShift(p, 0.0))' : `${T[n]}(${all(n, (_, k) => `perlin(farShift(p, ${k}.0))`, ', ')})`}; }`;

const METRIC = {
  EUCLIDEAN: () => 'return length(d);', MANHATTAN: (n) => `d = abs(d); return ${all(n, (k) => `d${k}`, ' + ')};`,
  CHEBYCHEV: (n) => `d = abs(d); return ${all(n, (k) => `d${k}`, ', ').split(', ').reduce((a, b) => `max(${a}, ${b})`)};`,
  MINKOWSKI: (n) => `d = abs(d); float s = 0.0; ${all(n, (k) => `if (d${k} > 0.0) s += pow(d${k}, e);`)} return s > 0.0 ? pow(s, 1.0 / e) : 0.0;`,
};
const offs = (n, r, i = 'i') => { const w = 2 * r + 1; return n === 1 ? `float(${i} - ${r})` : `${T[n]}(${all(n, (_, k) => `${i} / ${w ** k} % ${w} - ${r}`, ', ')})`; };
const voronoi = (feature, metric, n) => {
  const P = T[n];
  const near = 3 ** n;
  const name = `${feature}${metric}`;
  const measure = `float measure${metric}(${P} d, float e) { ${METRIC[metric](n)} }`;
  if (feature === 'F1' || feature === 'F2') return { [`measure${metric}${n}`]: measure, code: `
Cells${n} layer${name}(${P} p, float e, float random, float smooth_) {
  ${P} cell = floor(p), local = p - cell, idA, idB, atA, atB; float da = 1e30, db = 1e30; idA = idB = atA = atB = ${P}(0);
  for (int i = 0; i < ${near} * uOnce; i++) { ${P} off = ${offs(n, 1)}, at = off + jitterOf(cell + off) * random; float d = measure${metric}(at - local, e); if (d < da) { db = da; idB = idA; atB = atA; da = d; idA = cell + off; atA = at; } else if (d < db) { db = d; idB = cell + off; atB = at; } }
  ${feature === 'F1' ? `return Cells${n}(da, randColor(idA), atA + cell);` : `return Cells${n}(db, randColor(idB), atB + cell);`}
}` };
  return { [`measure${metric}${n}`]: measure, code: `
Cells${n} layer${name}(${P} p, float e, float random, float smooth_) {
  ${P} cell = floor(p), local = p - cell, place = ${P}(0); float s = max(1e-6, smooth_), dist = 0.0; vec3 tone = vec3(0); bool first = true;
  for (int i = 0; i < ${5 ** n} * uOnce; i++) {
    ${P} off = ${offs(n, 2)}, at = off + jitterOf(cell + off) * random; float d = measure${metric}(at - local, e);
    float t = first ? 1.0 : clamp(0.5 + 0.5 * (dist - d) / s, 0.0, 1.0); first = false;
    t = t * t * (3.0 - 2.0 * t); float fix = s * t * (1.0 - t);
    dist = mix(dist, d, t) - fix; fix /= 1.0 + 3.0 * s; tone = mix(tone, randColor(cell + off), t) - fix; place = mix(place, at, t) - fix;
  }
  return Cells${n}(dist, tone, place + cell);
}` };
};
/** Layers of cells. */
const voronoiSum = (feature, metric, n) => `
Cells${n} cells${feature}${metric}(${T[n]} p, float scale, float detail, float rough, float lac, float smooth_, float e, float random, bool level) {
  random = clamp(random, 0.0, 1.0); rough = clamp(rough, 0.0, 1.0); if (e == 0.0) e = 1e-3;
  float d = clamp(detail, 0.0, 15.0), amp = 1.0, most = 0.0, k = 1.0, rest = d - floor(d); int whole = int(ceil(d));
  Cells${n} sum = Cells${n}(0.0, vec3(0), ${T[n]}(0)); smooth_ = clamp(smooth_, 0.0, 1.0) / 2.0; p *= scale;
  for (int i = 0; i <= whole; i++) {
    Cells${n} o; ${feature === 'SMOOTH_F1' ? `if (smooth_ <= 0.0) o = layerF1${metric}(p * k, e, random, smooth_); else ` : ''}o = layer${feature}${metric}(p * k, e, random, smooth_);
    if (d == 0.0 || rough == 0.0) { most = 1.0; sum = o; break; }
    if (float(i) <= d) { most += amp; sum.distance += o.distance * amp; sum.tone += o.tone * amp; sum.at = mix(sum.at, o.at / k, amp); k *= lac; amp *= rough; }
    else if (rest > 0.0) { most += amp * rest; sum.distance += o.distance * amp * rest; sum.tone += o.tone * amp * rest; sum.at = mix(sum.at, mix(sum.at, o.at / k, amp), rest); }
  }
  if (level) { sum.distance /= most * measure${metric}(${T[n]}(0.5 + 0.5 * random), e) * ${feature === 'F2' ? '2.0' : '1.0'}; sum.tone /= most; }
  sum.at = scale != 0.0 ? sum.at / scale : ${T[n]}(0);
  return sum;
}`;
const edge = (n) => `
float edgeOf(${T[n]} p, float random) {
  ${T[n]} cell = floor(p), local = p - cell;
  ${n === 1 ? `float mid = jitterOf(cell) * random, left = -1.0 + jitterOf(cell - 1.0) * random, right = 1.0 + jitterOf(cell + 1.0) * random;
  return min(abs((mid + left) / 2.0 - local), abs((mid + right) / 2.0 - local));` : `float least = 1e30; ${T[n]} near = ${T[n]}(0);
  for (int i = 0; i < ${3 ** n} * uOnce; i++) { ${T[n]} off = ${offs(n, 1)}, to = off + jitterOf(cell + off) * random - local; float d = dot(to, to); if (d < least) { least = d; near = to; } }
  least = 1e30;
  for (int i = 0; i < ${3 ** n} * uOnce; i++) { ${T[n]} off = ${offs(n, 1)}, to = off + jitterOf(cell + off) * random - local, side = to - near; float l = dot(side, side); if (l > 0.0001) least = min(least, dot((to + near) / 2.0, side / sqrt(l))); }
  return least;`}
}
float edges(${T[n]} p, float detail, float rough, float lac, float random, bool level) {
  random = clamp(random, 0.0, 1.0); rough = clamp(rough, 0.0, 1.0);
  float d = clamp(detail, 0.0, 15.0), amp = 1.0, wide = 0.5 + 0.5 * random, most = wide, dist = 8.0, k = 1.0, rest = d - floor(d); int whole = int(ceil(d));
  for (int i = 0; i <= whole; i++) {
    float o = edgeOf(p * k, random);
    if (d == 0.0 || rough == 0.0) { dist = o; break; }
    if (float(i) <= d) { most = mix(most, wide / k, amp); dist = mix(dist, min(dist, o / k), amp); k *= lac; amp *= rough; }
    else if (rest > 0.0) { most = mix(most, mix(most, wide / k, amp), rest); dist = mix(dist, mix(dist, min(dist, o / k), amp), rest); }
  }
  return level ? dist / most : dist;
}`;
const sphere = (n) => `
float sphereOf(${T[n]} p, float random) {
  random = clamp(random, 0.0, 1.0);
  ${T[n]} cell = floor(p), local = p - cell, best = ${T[n]}(0), at0 = ${T[n]}(0); float least = 1e30, near = 1e30;
  for (int i = 0; i < ${3 ** n} * uOnce; i++) { ${T[n]} off = ${offs(n, 1)}, at = off + jitterOf(cell + off) * random; float d = distance(at, local); if (d < least) { least = d; best = off; at0 = at; } }
  for (int i = 0; i < ${3 ** n} * uOnce; i++) { if (i == ${(3 ** n - 1) / 2}) continue; ${T[n]} off = ${offs(n, 1)} + best; near = min(near, distance(off + jitterOf(cell + off) * random, at0)); }
  return near / 2.0;
}`;

const gabor = (n) => `
vec2 gaborSum(${T[n]} p, float f, float iso, float turn0, vec3 dir) {
  ${T[n]} cell = floor(p), local = p - cell; vec2 sum = vec2(0); f = max(0.001, f);
  for (int c = 0; c < ${3 ** n} * uOnce; c++) for (int i = 0; i < 8; i++) {
    ${T[n]} off = ${offs(n, 1, 'c')}, id = cell + off, mid; float a = float(i * 3), b = a + 1.0, e = a + 2.0;
    mid = ${n === 2 ? 'vec2(rand(vec3(id, b)), rand(vec3(b, id)))' : 'vec3(rand(vec4(id, b)), rand(vec4(id.zx, b, id.y)), rand(vec4(b, id.zyx)))'};
    ${T[n]} d = local - off - mid; float d2 = dot(d, d);
    if (d2 >= 1.0) continue;
    ${n === 2 ? `float sgn = rand(vec3(id, e)) < 0.5 ? -1.0 : 1.0, o = turn0 + (rand(vec3(id, a)) - 0.5) * PI * iso; vec2 way = vec2(cos(o), sin(o));`
    : `float sgn = rand(vec4(id, e)) < 0.5 ? -1.0 : 1.0; vec3 way = dir;
    if (iso > 0.0) { float incl = acos(clamp(dir.z, -1.0, 1.0)) + rand(vec4(id, a)) * PI * iso, flat_ = length(dir.xy), az = (dir.y < 0.0 ? -1.0 : 1.0) * acos(clamp(dir.x / (flat_ > 0.0 ? flat_ : 1.0), -1.0, 1.0)) + rand(vec4(id.zx, a, id.y)) * PI * iso; way = vec3(sin(incl) * cos(az), sin(incl) * sin(az), cos(incl)); }`}
    float env = exp(-PI * d2) * (0.5 + 0.5 * cos(PI * d2)) * sgn, w = 2.0 * PI * f * dot(d, way);
    sum += env * vec2(cos(w), sin(w));
  }
  return sum;
}`;

/** Library parts by name (a name holds what it was made for); `noiseParts` gives the ones a node needs, ready to use. */
export const NOISE_LIBRARY = { hash: { code: HASH } };
const put = (name, code, needs) => { NOISE_LIBRARY[name] ??= { code, needs }; return name; };
export const perlinPart = (n) => put(`perlin${n}`, perlin(n), ['hash']);
export const fractalPart = (type, n) => put(`fractal${type}${n}`, fractal(type, n), [perlinPart(n)]);
export const noisePart = (type, n) => put(`noise${n}`, noise(type, n), [perlinPart(n), put(`shift${n}`, shifts(n), ['hash'])]);
export function voronoiPart(feature, metric, n) {
  const base = put(`cells${n}`, `struct Cells${n} { float distance; vec3 tone; ${T[n]} at; };`, ['hash']);
  const layerOf = (x) => { const made = voronoi(x, metric, n); return put(`layer${x}${metric}${n}`, made.code, [base, put(`measure${metric}${n}`, made[`measure${metric}${n}`], [])]); };
  return put(`voronoi${feature}${metric}${n}`, voronoiSum(feature, metric, n), [...(feature === 'SMOOTH_F1' ? [layerOf('F1')] : []), layerOf(feature)]);
}
export const edgePart = (n) => put(`edges${n}`, edge(n), ['hash']);
export const spherePart = (n) => put(`sphere${n}`, sphere(n), ['hash']);
export const gaborPart = (n) => put(`gabor${n}`, gabor(n), ['hash']);

// Waves, magic, bricks and the rest.
Object.assign(NOISE_LIBRARY, {
  nudge: { code: 'vec3 nudge(vec3 p) { return (p + 0.000001) * 0.999999; }' },
  magic: { code: `
vec3 magicAt(vec3 p, int n, float d) {
  p -= 2.0 * PI * trunc(p / (2.0 * PI));
  float x = sin((p.x + p.y + p.z) * 5.0), y = cos((-p.x + p.y - p.z) * 5.0), z = -cos((-p.x - p.y + p.z) * 5.0);
  if (n > 0) {
    x *= d; y *= d; z *= d; y = -cos(x - y + z) * d;
    if (n > 1) x = cos(x - y - z) * d; if (n > 2) z = sin(-x - y - z) * d; if (n > 3) x = -cos(-x + y - z) * d; if (n > 4) y = -sin(-x + y + z) * d;
    if (n > 5) y = -cos(-x + y + z) * d; if (n > 6) x = cos(x + y + z) * d; if (n > 7) z = sin(x + y - z) * d; if (n > 8) x = -cos(-x - y + z) * d; if (n > 9) y = -sin(x - y + z) * d;
  }
  return 0.5 - vec3(x, y, z) / (d != 0.0 ? 2.0 * d : 1.0);
}` },
  brick: { code: `
/** How much mortar, and the brick's shade. */
vec2 brickAt(vec2 p, float mortar, float soft, float bias, float width, float height, float shift, int shiftEvery, float squash, int squashEvery) {
  int row = int(floor(p.y / height)); float w = width, off = 0.0;
  if (shiftEvery != 0 && squashEvery != 0) { w *= row % squashEvery != 0 ? 1.0 : squash; off = row % shiftEvery != 0 ? 0.0 : w * shift; }
  int col = int(floor((p.x + off) / w));
  float x = p.x + off - w * float(col), y = p.y - height * float(row);
  int n = ((row << 16) + (col & 0xffff) + 1013) & 0x7fffffff; n = (n >> 13) ^ n;
  int nn = (n * (n * n * 60493 + 19990303) + 1376312589) & 0x7fffffff;
  float tint = clamp(0.5 * float(nn) / 1073741824.0 + bias, 0.0, 1.0), e = min(min(x, y), min(w - x, height - y));
  if (e >= mortar) return vec2(0, tint);
  if (soft == 0.0) return vec2(1, tint);
  e = 1.0 - e / mortar; float t = e / soft;
  return vec2(e < soft ? t * t * (3.0 - 2.0 * t) : 1.0, tint);
}` },
  // ─────────────── as nodes from before have them
  oldNoise: { code: `
uniform usampler2D uPerm;
float oldGrad(uint h, vec3 p) { uint k = h & 15u; float u = k < 8u ? p.x : p.y, v = k < 4u ? p.y : k == 12u || k == 14u ? p.x : p.z; return ((k & 1u) != 0u ? -u : u) + ((k & 2u) != 0u ? -v : v); }
uvec2 permOf(int i) { return texelFetch(uPerm, ivec2(i & 255, 256 + (i >> 8)), 0).xy; }
float oldNoise(vec3 p) {
  ivec3 c = ivec3(floor(p)) & 255; vec3 q = fract(p), u = q * q * q * (q * (q * 6.0 - 15.0) + 10.0);
  uvec4 a = texelFetch(uPerm, c.xy, 0);
  vec4 near, far;
  for (int i = 0; i < 4; i++) { uvec2 h = permOf(int(a[i]) + c.z); vec3 d = q - vec3(i >> 1, i & 1, 0); near[i] = oldGrad(h.x, d); far[i] = oldGrad(h.y, d - vec3(0, 0, 1)); }
  vec4 m = mix(near, far, u.z); vec2 n = mix(m.xy, m.zw, u.x); return mix(n.x, n.y, u.y);
}
float oldFbm(vec3 p, int octaves, float rough) { float sum = 0.0, amp = 1.0, freq = 1.0, most = 0.0; for (int i = 0; i < octaves; i++) { sum += oldNoise(p * freq) * amp; most += amp; amp *= rough; freq *= 2.0; } return clamp(sum / most * 0.75 + 0.5, 0.0, 1.0); }` },
  oldCells: { code: `
float oldHash(ivec3 c) { int h = c.x * 374761393 + c.y * 668265263 + c.z * 2147483647; uint u = uint(h); u = (u ^ (u >> 13u)) * 1274126177u; return float((u ^ (u >> 16u)) >> 8u) / 16777216.0; }
float oldCells(vec3 p) {
  ivec3 c = ivec3(floor(p)); vec3 q = fract(p); float best = 1.0;
  for (int i = 0; i < 27 * uOnce; i++) { ivec3 o = ivec3(i / 9, i / 3 % 3, i % 3) - 1, g = c + o; best = min(best, length(vec3(o) + vec3(oldHash(g), oldHash(g.yzx), oldHash(g.zxy)) - q)); }
  return best;
}` },
});
