// A surface's lobes for the GPU path tracer: sheen over a coat over metal, glass, a highlight and what lies under it, as core/lobes.js,
// microfacet.js and shadelobes.js have them. `f` says what the scene's surfaces use, so that only that is compiled.

/** The table of what many bounces among small mirrors add: 16 cosines wide, 16 roughnesses high for each of these steps of the index. */
export const LOOK_STEPS = 97;
export const LOOK_SIDE = 16;

export const MICRO = (f) => `
struct Facets { vec3 n, t, b; int kind; float ax, ay, x, y, z, own; bool even; };
const int GGX = 1, BECKMANN = 2, SHIRLEY = 3;
/** The share an edge between two clear bodies reflects, \`eta\` being the one beyond against the one here; 1 past the critical angle. */
float dielectricF(float c, float eta) {
  c = abs(c); float g2 = eta * eta - 1.0 + c * c;
  if (g2 <= 0.0) return 1.0;
  float g = sqrt(g2), A = (g - c) / (g + c), B = (c * (g + c) - 1.0) / (c * (g - c) + 1.0);
  return 0.5 * A * A * (1.0 + B * B);
}
float f0Of(float ior) { float r = (ior - 1.0) / (ior + 1.0); return r * r; }
float meanF(float eta) { return eta < 1.0 ? 0.997118 + eta * (0.1014 - eta * (0.965241 + eta * 0.130607)) : (eta - 1.0) / (4.08567 + 1.00071 * eta); }
float lambda(int kind, float ax, float ay, float x, float y, float z) {
  float s = (ax * ax * x * x + ay * ay * y * y) / max(1e-12, z * z);
  ${f.beckmann ? `if (kind == BECKMANN) { if (s < 0.39) return 0.0; float a = 1.0 / sqrt(s); return ((0.396 * a - 1.259) * a + 1.0) / ((2.181 * a + 3.535) * a); }` : ''}
  return 0.5 * (sqrt(1.0 + s) - 1.0);
}
float density(int kind, float ax, float ay, float x, float y, float z) {
  float hx = x / ax, hy = y / ay, z2 = z * z;
  ${f.beckmann ? 'if (kind == BECKMANN) return z > 0.0 ? exp(-(hx * hx + hy * hy) / z2) / (PI * ax * ay * z2 * z2) : 0.0;' : ''}
  float q = hx * hx + hy * hy + z2;
  return 1.0 / (PI * ax * ay * q * q);
}
/** A mirror as often as it is seen from v. */
vec3 seenMirror(float ax, float ay, vec3 v, float r1, float r2) {
  v = normalize(vec3(ax * v.x, ay * v.y, v.z));
  float level = v.x * v.x + v.y * v.y;
  vec3 a = level > 1e-7 ? vec3(-v.y, v.x, 0) / sqrt(level) : vec3(1, 0, 0), b = level > 1e-7 ? cross(v, a) : vec3(0, 1, 0);
  float r = sqrt(r1), p = r * cos(2.0 * PI * r2), q = mix(sqrt(max(0.0, 1.0 - p * p)), r * sin(2.0 * PI * r2), 0.5 * (1.0 + v.z));
  vec3 h = a * p + b * q + v * sqrt(max(0.0, 1.0 - p * p - q * q));
  return normalize(vec3(ax * h.x, ay * h.y, max(1e-9, h.z)));
}`;

/** Fills the look table: red what a clear coat reflects beyond its least, green all that a rough clear body sends on, blue (first step) a metal. */
export const lookProgram = (head, outputs) => `${head}${outputs}${MICRO({})}
float turnedBits(uint x) { x = (x << 16u) | (x >> 16u); x = ((x & 0x00ff00ffu) << 8u) | ((x & 0xff00ff00u) >> 8u); x = ((x & 0x0f0f0f0fu) << 4u) | ((x & 0xf0f0f0f0u) >> 4u); x = ((x & 0x33333333u) << 2u) | ((x & 0xccccccccu) >> 2u); x = ((x & 0x55555555u) << 1u) | ((x & 0xaaaaaaaau) >> 1u); return float(x >> 8u) / 16777216.0; }
vec2 survey(float rough, float mu, float eta, bool through) {
  float a = max(1e-3, rough * rough), z = max(0.01, mu), x = sqrt(1.0 - z * z), own = lambda(GGX, a, a, x, 0.0, z), all = 0.0, part = 0.0;
  for (int i = 0; i < 192 * uOnce; i++) {
    vec3 h = seenMirror(a, a, vec3(x, 0, z), (float(i) + 0.5) / 192.0, turnedBits(uint(i)));
    float c = h.x * x + h.z * z, F = eta > 0.0 ? dielectricF(c, eta) : 1.0, up = 2.0 * c * h.z - z;
    if (up > 0.0) { float g = (1.0 + own) / (1.0 + own + lambda(GGX, a, a, 2.0 * c * h.x - x, 2.0 * c * h.y, up)); all += through ? g * F : g; part += g * F; }
    if (through && F < 1.0) {
      float ct = sqrt(max(0.0, 1.0 - (1.0 - c * c) / (eta * eta)));
      vec3 d = vec3(-x / eta, 0, -z / eta) + h * (c / eta - ct);
      if (d.z < 0.0) all += (1.0 - F) * (1.0 + own) / (1.0 + own + lambda(GGX, a, a, d.x, d.y, d.z));
    }
  }
  return vec2(all / 192.0, part / max(1e-9, all));
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float mu = float(p.x) / 15.0, r = float(p.y % 16) / 15.0, s = float(p.y / 16) / float(${LOOK_STEPS - 1}) * 2.0 - 1.0;
  mu *= mu;
  if (p.y < 16) { O0 = vec4(0, 1, max(0.05, survey(r, mu, 0.0, false).x), 0); return; }
  float u = min(0.995, abs(s) * sqrt(abs(s))), e = (1.0 + u) / (1.0 - u), up = max(1.005, e), f0 = f0Of(up);
  O0 = vec4(clamp((survey(r, mu, up, false).y - f0) / (1.0 - f0), 0.0, 1.0), max(0.05, survey(r, mu, s < 0.0 ? 1.0 / e : e, true).x), 0, 0);
}`;

/** The table read back, with each row's mean over all directions beside it: green's in blue, the metal's in alpha of the first step. */
export function finishLooks(values) {
  const N = LOOK_SIDE;
  for (let row = 0; row < N * LOOK_STEPS; row++) {
    const part = row < N ? 2 : 1;
    const at = (mu) => { const x = Math.sqrt(mu) * (N - 1); const i = Math.min(N - 2, Math.floor(x)); const [a, b] = [values[(row * N + i) * 4 + part], values[(row * N + i + 1) * 4 + part]]; return a + (b - a) * (x - i); };
    let sum = 0;
    for (let i = 0; i < 64; i++) sum += (at((i + 0.5) / 64) * (i + 0.5) * 2) / 64 / 64;
    for (let i = 0; i < N; i++) values[(row * N + i) * 4 + (row < N ? 3 : 2)] = sum;
  }
  return values;
}

const HAIR = `
float bessel(float x) { float sum = 1.0, term = 1.0; for (int k = 1; k < 24; k++) { term *= x * x / float(4 * k * k); sum += term; if (term < sum * 1e-7) break; } return sum; }
float strandAngle(float ci, float co, float si, float so, float v) {
  float a = ci * co / v, b = si * so / v;
  if (v > 0.1) return exp(-b) * bessel(a) / (sinh(1.0 / v) * 2.0 * v);
  // The large terms cancel but for how far the two angles are from mirroring each other.
  float h = sin(0.5 * (atan(si, ci) + atan(so, co)));
  float low = a > 12.0 ? 0.5 * (-log(2.0 * PI) - log(a) + 1.0 / (8.0 * a)) : log(bessel(a)) - a;
  return exp(low - 2.0 * h * h / v + 0.6931 + log(1.0 / (2.0 * v)));
}
float logisticSum(float x, float s) { return 1.0 / (1.0 + exp(-x / s)); }
float aroundStrand(float x, float s) { x -= 2.0 * PI * floor(x / (2.0 * PI) + 0.5); float e = exp(-abs(x) / s); return e / (s * (1.0 + e) * (1.0 + e)) / (logisticSum(PI, s) - logisticSum(-PI, s)); }
float ellipseHit(vec2 o, vec2 d, float k, bool far) { float A = d.x * d.x + d.y * d.y / (k * k), B = o.x * d.x + o.y * d.y / (k * k), C = o.x * o.x + o.y * o.y / (k * k) - 1.0, q = sqrt(max(0.0, B * B - A * C)); return (-B + (far ? q : -q)) / A; }
vec2 ellipseNormal(vec2 p, float k) { return normalize(vec2(p.x, p.y / (k * k))); }
void bend2(vec2 d, vec2 n, float e, inout vec2 o) { float c = -dot(d, n), k = 1.0 - e * e * (1.0 - c * c); if (k >= 0.0) o = d * e + n * (e * c - sqrt(k)); }
struct Strand { vec3 t, y, z; float v[4]; float s; vec3 A[4]; vec2 tilt[4]; float turns[3]; float share[4]; };
vec3 runOf(Surf s, vec3 n) { if (length(s.tangent) > 1e-6) return normalize(s.tangent); vec3 k = cross(vec3(0, 0, 1), n); return length(k) > 1e-6 ? normalize(k) : vec3(1, 0, 0); }
float spread(float b) { float k = 0.726 * b + 0.812 * b * b + 3.7 * pow(b, 20.0); return k * k; }
/** Everything about a strand seen from one direction: the strengths of its lobes and where they lie. */
Strand strandOf(Surf h, vec3 n, vec3 view) {
  Strand w; w.t = runOf(h, n);
  float so = clamp(dot(view, w.t), -0.9999, 0.9999), co = sqrt(1.0 - so * so);
  w.y = normalize(view - w.t * so); w.z = cross(w.t, w.y);
  vec3 level_ = n - w.t * dot(n, w.t);
  float at = length(level_) > 1e-6 ? clamp(dot(normalize(level_), w.z), -0.999, 0.999) : 0.0;
  float m = h.hairU, r = h.hairV, v0 = max(1e-7, spread(m));
  w.v[0] = max(1e-7, spread(m * (1.0 - h.hairCoat))); w.v[1] = 0.25 * v0; w.v[2] = 4.0 * v0; w.v[3] = 4.0 * v0;
  w.s = max(1e-4, 0.626657069 * (0.265 * r + 1.194 * r * r + 5.372 * pow(r, 22.0)));
  float etaP = sqrt(max(1e-6, h.hairIor * h.hairIor - so * so)) / co, ct = sqrt(1.0 - (so / h.hairIor) * (so / h.hairIor)), f;
  vec2 far;
  if (h.hairAspect < 0.999) {
    // The wide side lies level with the ground, as far as the strand lets it.
    float k = h.hairAspect;
    vec3 wide = cross(w.t, vec3(0, 0, 1)), level = length(wide) > 1e-4 ? normalize(wide) : w.z;
    float turn = atan(dot(w.y, cross(w.t, level)), dot(w.y, level));
    vec2 d = vec2(-cos(turn), -sin(turn)), side = vec2(-d.y, d.x), from = side * at * length(vec2(side.x, k * side.y));
    vec2 p0 = from + d * ellipseHit(from, d, k, false), n0 = ellipseNormal(p0, k);
    float cos0 = max(0.0, -dot(d, n0));
    vec2 away = reflect(d, n0), in_ = d;
    bend2(d, n0, 1.0 / etaP, in_);
    far.x = ellipseHit(p0, in_, k, true);
    vec2 p1 = p0 + in_ * far.x, n1 = ellipseNormal(p1, k), back = reflect(in_, n1);
    far.y = ellipseHit(p1, back, k, true);
    vec2 n2 = ellipseNormal(p1 + back * far.y, k), out1 = back, out2 = reflect(back, n2);
    bend2(in_, -n1, etaP, out1); bend2(back, -n2, etaP, out2);
    w.turns[0] = atan(away.y, away.x) - turn; w.turns[1] = atan(out1.y, out1.x) - turn; w.turns[2] = atan(out2.y, out2.x) - turn;
    f = dielectricF(co * cos0, h.hairIor);
  } else {
    float go_ = asin(at), gt = asin(clamp(at / etaP, -1.0, 1.0));
    far = vec2(2.0 * cos(gt));
    for (int p = 0; p < 3; p++) w.turns[p] = 2.0 * float(p) * gt - 2.0 * go_ + float(p) * PI;
    f = dielectricF(co * cos(go_), h.hairIor);
  }
  vec3 eat = max(vec3(0), h.hairTone) / ct, T0 = exp(-eat * far.x), T1 = exp(-eat * far.y);
  w.A[0] = vec3(f); w.A[1] = (1.0 - f) * (1.0 - f) * T0; w.A[2] = w.A[1] * T1 * f; w.A[3] = w.A[2] * f * T1 / max(vec3(1e-6), 1.0 - T1 * f);
  w.A[0] *= h.hairLobes.x; w.A[1] *= h.hairLobes.y; w.A[2] *= h.hairLobes.z; w.A[3] *= h.hairLobes.z;
  // The scales on a strand tilt each lobe.
  vec3 q = vec3(2.0, -1.0, -4.0) * h.hairOffset;
  for (int p = 0; p < 3; p++) { float c = cos(q[p]), s = sin(q[p]); w.tilt[p] = vec2(so * c - co * s, abs(co * c + so * s)); }
  w.tilt[3] = vec2(so, co);
  float sum = 0.0;
  for (int p = 0; p < 4; p++) { w.share[p] = w.A[p].x + w.A[p].y + w.A[p].z; sum += w.share[p]; }
  for (int p = 0; p < 4; p++) w.share[p] /= sum > 0.0 ? sum : 1.0;
  return w;
}
vec3 strandValue(Strand w, vec3 l, out float pdf) {
  float si = clamp(dot(l, w.t), -1.0, 1.0), ci = sqrt(max(0.0, 1.0 - si * si)), phi = atan(dot(l, w.z), dot(l, w.y));
  vec3 value = vec3(0); pdf = 0.0;
  for (int p = 0; p < 4; p++) {
    float k = strandAngle(ci, w.tilt[p].y, si, w.tilt[p].x, w.v[p]);
    if (p < 3) k *= aroundStrand(phi - w.turns[p], w.s); else k /= 2.0 * PI;
    value += w.A[p] * k; pdf += w.share[p] * k;
  }
  return value;
}
struct OneLobe { vec3 t, y, z; float tr, a, b; };
OneLobe oneLobe(Surf h, vec3 n, vec3 view) {
  OneLobe w; w.t = runOf(h, n);
  vec3 across = view - w.t * dot(view, w.t);
  w.y = normalize(h.hair == 2.0 ? -across : across); w.z = cross(w.t, w.y);
  w.tr = asin(clamp(dot(w.t, view), -1.0, 1.0));
  w.a = atan(((PI / 2.0 + w.tr) / 2.0 - h.hairOffset) / h.hairU); w.b = atan(((-PI / 2.0 + w.tr) / 2.0 - h.hairOffset) / h.hairU);
  return w;
}
/** What hair sends from one direction to another, cosine included, and how often hairSample goes there. */
vec3 hairValue(Surf h, vec3 n, vec3 view, vec3 l, out float pdf) {
  pdf = 0.0;
  if (h.hair == 3.0) return strandValue(strandOf(h, n, view), l, pdf);
  OneLobe w = oneLobe(h, n, view);
  float ti = asin(clamp(dot(w.t, l), -1.0, 1.0)), ci = cos(ti);
  if (ci < 1e-3) return vec3(0);
  float phi = abs(atan(dot(l, w.z), dot(l, w.y))), k = (ti + w.tr) / 2.0 - h.hairOffset;
  float up = h.hairU / (2.0 * (k * k + h.hairU * h.hairU) * (w.a - w.b) * ci);
  float turn = h.hair == 2.0 ? (phi < PI / 2.0 ? h.hairV / (2.0 * atan(PI / 2.0 / h.hairV) * (phi * phi + h.hairV * h.hairV)) : 0.0) : cos(min(PI, phi / h.hairV) / 2.0) * 0.25 / h.hairV;
  pdf = up * turn;
  return h.hairTone * pdf;
}
/** A way on from hair; its weight is zero when there is none. */
vec3 hairSample(Surf h, vec3 n, vec3 view, out vec3 weight, out float pdf) {
  weight = vec3(0); pdf = 0.0;
  if (h.hair == 3.0) {
    Strand w = strandOf(h, n, view);
    float u = rnd(); int p = 0;
    for (int i = 0; i < 3; i++) { if (u < w.share[i]) break; u -= w.share[i]; p++; }
    float r = max(1e-5, rnd()), c = 1.0 + w.v[p] * log(r + (1.0 - r) * exp(-2.0 / w.v[p]));
    float si = clamp(-c * w.tilt[p].x + sqrt(max(0.0, 1.0 - c * c)) * cos(2.0 * PI * rnd()) * w.tilt[p].y, -1.0, 1.0), ci = sqrt(max(0.0, 1.0 - si * si));
    float phi = 2.0 * PI * rnd();
    if (p < 3) { float lo = logisticSum(-PI, w.s), k = logisticSum(PI, w.s) - lo; phi = w.turns[p] + clamp(-w.s * log(max(1e-12, 1.0 / max(1e-9, rnd() * k + lo) - 1.0)), -PI, PI); }
    vec3 d = normalize(w.t * si + w.y * ci * cos(phi) + w.z * ci * sin(phi));
    vec3 value = strandValue(w, d, pdf);
    if (pdf > 1e-9) weight = value / pdf;
    return d;
  }
  OneLobe w = oneLobe(h, n, view);
  float ti = 2.0 * (h.hairU * tan(rnd() * (w.a - w.b) + w.b) + h.hairOffset) - w.tr;
  if (abs(ti) >= PI / 2.0 - 1e-3) return n;
  float phi = h.hair == 2.0 ? h.hairV * tan(2.0 * atan(PI / 2.0 / h.hairV) * (rnd() - 0.5)) : 2.0 * asin(1.0 - 2.0 * rnd()) * h.hairV;
  weight = h.hairTone;
  vec3 d = normalize(w.t * sin(ti) + w.y * cos(ti) * cos(phi) + w.z * cos(ti) * sin(phi));
  hairValue(h, n, view, d, pdf);
  return d;
}`;

const TOON = `
float toonStep(Surf s, float a) { return a < s.toonSize ? 1.0 : s.toonSmooth > 0.0 && a < s.toonSize + s.toonSmooth ? 1.0 - (a - s.toonSize) / s.toonSmooth : 0.0; }
vec3 toonAxis(Surf s, vec3 n, vec3 view) { return s.toon > 1.5 ? n * 2.0 * dot(n, view) - view : n; }
float toonWidest(Surf s) { return min(PI / 2.0, s.toonSize + s.toonSmooth); }
float toonValue(Surf s, vec3 n, vec3 view, vec3 l) {
  float wide = toonWidest(s);
  if (dot(n, l) <= 0.0 || wide <= 0.0) return 0.0;
  return toonStep(s, acos(clamp(dot(toonAxis(s, n, view), l), -1.0, 1.0))) / (2.0 * PI * (1.0 - cos(wide)));
}
float toonChance(Surf s) { return 1.0 / (2.0 * PI * max(1e-9, 1.0 - cos(toonWidest(s)))); }
vec3 toonSample(Surf s, vec3 n, vec3 view, out float k) {
  float r1 = rnd(), z = 1.0 - rnd() * (1.0 - cos(toonWidest(s)));
  vec3 d = turned(toonAxis(s, n, view), z, 2.0 * PI * r1);
  k = dot(d, n) > 0.0 ? toonStep(s, acos(clamp(z, -1.0, 1.0))) : 0.0;
  return d;
}`;

const FILM = `
uniform int uEyeAt;
/** What a surface under a thin clear film reflects. */
vec3 filmAt(float thick, float n2, float n3, float c1) {
  float s2 = (1.0 - c1 * c1) / (n2 * n2), s3 = (1.0 - c1 * c1) / (n3 * n3);
  if (s2 >= 1.0 || s3 >= 1.0) return vec3(1);
  float c2 = sqrt(1.0 - s2), c3 = sqrt(1.0 - s3);
  float a0 = (c1 - n2 * c2) / (c1 + n2 * c2), a1 = (n2 * c1 - c2) / (n2 * c1 + c2), b0 = (n2 * c2 - n3 * c3) / (n2 * c2 + n3 * c3), b1 = (n3 * c2 - n2 * c3) / (n3 * c2 + n2 * c3);
  vec3 sum = vec3(0);
  for (int i = 0; i < 24 * uOnce; i++) {
    vec4 w = fetch(uData, uEyeAt + i);
    float c = cos(4.0 * PI * n2 * thick * c2 / w.x);
    sum += w.yzw * ((a0 * a0 + b0 * b0 + 2.0 * a0 * b0 * c) / (1.0 + a0 * a0 * b0 * b0 + 2.0 * a0 * b0 * c) / 2.0 + (a1 * a1 + b1 * b1 + 2.0 * a1 * b1 * c) / (1.0 + a1 * a1 * b1 * b1 + 2.0 * a1 * b1 * c) / 2.0);
  }
  return clamp(sum, 0.0, 1.0);
}
vec3 filmFresnel(float thick, float film, float body, float c) {
  float x = clamp(c, 0.0, 1.0) * 32.0; int i = min(31, int(x));
  vec3 sum = vec3(0);
  for (int k = 0; k < 2 * uOnce; k++) sum += filmAt(thick, film, body, max(1e-3, float(i + k) / 32.0)) * (k == 0 ? 1.0 - x + float(i) : x - float(i));
  return sum;
}`;

const SHEEN = (f) => `
${f.fibre ? `uniform int uSheenAt;
struct Fibres { vec3 n, t, s; float a, b, albedo; bool any; };
Fibres fibresOf(vec3 n, vec3 view, float rough) {
  Fibres q; q.n = n;
  float mu = dot(n, view), x = clamp(mu, 0.0, 1.0) * 31.0, y = clamp(rough, 1e-3, 1.0) * 31.0;
  int i = min(30, int(x)), j = min(30, int(y)), at = uSheenAt + j * 32 + i;
  vec3 v = mix(mix(fetch(uData, at).xyz, fetch(uData, at + 1).xyz, x - float(i)), mix(fetch(uData, at + 32).xyz, fetch(uData, at + 33).xyz, x - float(i)), y - float(j));
  q.a = v.x; q.b = v.y; q.albedo = v.z; q.any = abs(v.x) >= 1e-5 && v.z >= 1e-5;
  vec3 side = view - n * mu;
  q.t = normalize(length(side) > 1e-6 ? side : cross(abs(n.z) < 0.9 ? vec3(0, 0, 1) : vec3(1, 0, 0), n)); q.s = cross(n, q.t);
  return q;
}
float fibreValue(Fibres q, vec3 l) { float z = dot(l, q.n); if (z <= 0.0) return 0.0; float x = dot(l, q.t), y = dot(l, q.s), p = q.a * x + q.b * z, k = q.a / (p * p + q.a * q.a * y * y + z * z); return z * k * k / PI; }
vec3 fibreDraw(Fibres q) { float r1 = rnd(), r2 = rnd(), r = sqrt(r1), x = r * cos(2.0 * PI * r2), y = r * sin(2.0 * PI * r2), z = sqrt(max(0.0, 1.0 - r1)); vec3 d = normalize(vec3(x - z * q.b, y, z * q.a)); return q.t * d.x + q.s * d.y + q.n * d.z; }` : ''}
${f.velvet ? `float velvetValue(vec3 n, vec3 view, vec3 l, float sigma) {
  float nv = dot(n, view), nl = dot(n, l);
  if (nv <= 1e-5 || nl <= 0.0) return 0.0;
  vec3 h = normalize(view + l), side = cross(n, h);
  float nh = dot(n, h), vh = abs(dot(view, h)), s2 = dot(side, side);
  if (abs(nh) >= 1.0 - 1e-5 || vh < 1e-5) return 0.0;
  float k = max(1e-5, nh / vh), w = max(0.01, sigma), inv = 1.0 / (w * w);
  return 0.25 * (exp(-nh * nh * inv / s2) * inv / (PI * s2 * s2)) * min(1.0, min(2.0 * k * nv, 2.0 * k * nl)) / nv;
}` : ''}`;

/**
 * The lobes themselves. makeLobes(surface, n, flat, view, entering, scattered, deep) works everything out and keeps it; lobeValue and lobeDraw then
 * answer for that surface. Needs MICRO's uniforms: uLook.
 */
export const LOBES = (f) => `${MICRO(f)}
uniform sampler2D uLook;
vec4 lookRow(int row, float y, float x) {
  int j = min(14, int(y)), i = min(14, int(x));
  vec4 a = mix(texelFetch(uLook, ivec2(i, row + j), 0), texelFetch(uLook, ivec2(i + 1, row + j), 0), x - float(i));
  return mix(a, mix(texelFetch(uLook, ivec2(i, row + j + 1), 0), texelFetch(uLook, ivec2(i + 1, row + j + 1), 0), x - float(i)), y - float(j));
}
vec4 look(float rough, float mu, float eta) {
  float y = clamp(rough, 0.0, 1.0) * 15.0, x = sqrt(clamp(mu, 0.0, 1.0)) * 15.0;
  if (eta == 0.0) return lookRow(0, y, x);
  float u = (eta - 1.0) / (eta + 1.0), s = (sign(u) * pow(abs(u), 2.0 / 3.0) + 1.0) * 0.5 * float(${LOOK_STEPS - 1});
  int k = clamp(int(s), 1, ${LOOK_STEPS - 2});
  return mix(lookRow(k * 16, y, x), lookRow(k * 16 + 16, y, x), clamp(s - float(k), 0.0, 1.0));
}
/** How far over a rough clear surface reflects more than its least, 0…1, all directions together. */
float reflectShare(float rough, float mu, float eta) { return look(rough, mu, eta < 1.0 ? 1.0 / eta : eta).x; }
/** What one bounce among the mirrors has to be multiplied by to make up for the light that takes several. */
vec3 manyBounces(float rough, float mu, vec3 tone, float eta) {
  vec4 q = look(rough, mu, eta); float E = eta == 0.0 ? q.z : q.y, mean = eta == 0.0 ? q.w : q.z;
  return 1.0 + tone * mean / (1.0 - tone * (1.0 - mean)) * (1.0 - E) / E;
}
Facets facets(vec3 n, vec3 view, float ax, float ay, vec3 tangent, int kind) {
  Facets f; f.n = n; f.kind = kind;
  f.t = tangent - n * dot(n, tangent);
  f.t = normalize(length(f.t) > 1e-6 ? f.t : cross(abs(n.z) < 0.99 ? vec3(0, 0, 1) : vec3(1, 0, 0), n));
  f.b = cross(n, f.t);
  f.x = dot(view, f.t); f.y = dot(view, f.b); f.z = max(1e-5, dot(view, n));
  f.even = ax * ay <= 1e-8;
  f.ax = clamp(ax, 1e-3, 1.0); f.ay = clamp(ay, 1e-3, 1.0);
  f.own = lambda(kind, f.ax, f.ay, f.x, f.y, f.z);
  return f;
}
/** Light mirrored from view to l, for mirrors that take nothing, the cosine at the mirror, and how often drawMirror sends light there. */
float mirrored(Facets f, vec3 view, vec3 l, out float c, out float often) {
  c = often = 0.0; float z = dot(l, f.n);
  if (z <= 0.0) return 0.0;
  vec3 h = normalize(view + l);
  c = clamp(dot(h, view), 0.0, 1.0);
  float hx = dot(h, f.t), hy = dot(h, f.b), hz = dot(h, f.n);
  ${f.shirley ? `if (f.kind == SHIRLEY) {
    float nx = 2.0 / (f.ax * f.ax) - 2.0, ny = 2.0 / (f.ay * f.ay) - 2.0, e = hz < 1.0 ? (nx * hx * hx + ny * hy * hy) / max(1e-12, hx * hx + hy * hy) : 0.0;
    float k = z * sqrt((nx + 1.0) * (ny + 1.0)) * (hz > 0.0 ? pow(hz, e) : 0.0) / (8.0 * PI * max(1e-6, c * max(f.z, z)));
    often = f.even ? 1e30 : k * max(f.z, z) / z;
    return k;
  }` : ''}
  float D = density(f.kind, f.ax, f.ay, hx, hy, hz) / (4.0 * f.z);
  often = f.even ? 1e30 : ${f.beckmann ? 'f.kind == BECKMANN ? D * f.z * max(1e-6, abs(hz)) / max(1e-6, c) : ' : ''}D / (1.0 + f.own);
  return D / (1.0 + f.own + lambda(f.kind, f.ax, f.ay, dot(l, f.t), dot(l, f.b), z));
}
/** A small mirror, as it is seen. */
bool drawMirror(Facets f, vec3 view, out vec3 h, out float c, out float hz) {
  float r1 = rnd(), r2 = rnd();
  hz = 1.0; h = f.n; c = f.z;
  if (f.even) return true;
  vec3 m;
  ${f.beckmann || f.shirley ? `if (f.kind == GGX) m = seenMirror(f.ax, f.ay, vec3(f.x, f.y, f.z), r1, r2);
  else {
    float turn = 2.0 * PI * r1;
    if (f.kind == BECKMANN) { float k = sqrt(-log(max(1e-12, 1.0 - r2))); m = normalize(vec3(f.ax * k * cos(turn), f.ay * k * sin(turn), 1)); }
    else {
      float nx = 2.0 / (f.ax * f.ax) - 2.0, ny = 2.0 / (f.ay * f.ay) - 2.0, phi = atan(sqrt(nx + 1.0) * sin(turn), sqrt(ny + 1.0) * cos(turn)), cp = cos(phi), sp = sin(phi);
      float z = pow(1.0 - r2, 1.0 / (nx * cp * cp + ny * sp * sp + 1.0)), s = sqrt(max(0.0, 1.0 - z * z));
      m = vec3(s * cp, s * sp, z);
    }
  }` : 'm = seenMirror(f.ax, f.ay, vec3(f.x, f.y, f.z), r1, r2);'}
  c = m.x * f.x + m.y * f.y + m.z * f.z; hz = m.z;
  h = f.t * m.x + f.b * m.y + f.n * m.z;
  return c > 0.0;
}
/** The share of light that gets away from that mirror along d. */
float keeps(Facets f, float c, float hz, vec3 d) {
  if (f.even) return 1.0;
  float z = dot(d, f.n);
  ${f.shirley ? 'if (f.kind == SHIRLEY) return z > 0.0 ? z / max(1e-6, max(f.z, z)) : 0.0;' : ''}
  float other = lambda(f.kind, f.ax, f.ay, dot(d, f.t), dot(d, f.b), z);
  return ${f.beckmann ? 'f.kind == BECKMANN ? c / (f.z * max(1e-6, hz) * (1.0 + f.own + other)) : ' : ''}(1.0 + f.own) / (1.0 + f.own + other);
}
bool bend(vec3 view, vec3 h, float c, float eta, out vec3 d) { float s = 1.0 - (1.0 - c * c) / (eta * eta); d = h; if (s <= 0.0) return false; d = normalize(h * (c / eta - sqrt(s)) - view / eta); return true; }
/** A bumped normal turned back far enough that a mirror on it does not look into the surface. */
vec3 liftNormal(vec3 level, vec3 view, vec3 n) {
  float up = dot(view, level), R = 2.0 * dot(n, view) * dot(n, level) - up, least = min(0.9 * up, 0.01);
  if (up <= 0.0 || R >= least) return n;
  vec3 side = n - level * dot(n, level);
  if (length(side) < 1e-6) return n;
  vec3 X = normalize(side);
  float ix = dot(view, X), a = ix * ix + up * up, b = 2.0 * (a + up * least), c = (least + up) * (least + up), root = sqrt(max(0.0, b * b - 4.0 * a * c)), z2 = 0.25 * (ix < 0.0 ? b + root : b - root) / a;
  return X * sqrt(max(0.0, 1.0 - z2)) + level * sqrt(max(0.0, z2));
}
/** The other side of a clear body: what comes through it from l. */
float bentThrough(Facets f, vec3 view, vec3 l, float eta, out float c, out float often) {
  c = often = 0.0; float z = dot(l, f.n);
  if (z >= 0.0) return 0.0;
  vec3 sum = -(l * eta + view); float len = length(sum);
  if (len < 1e-6) return 0.0;
  vec3 h = sum / len, x = cross(h, f.n);
  float ci = dot(h, view), co = dot(h, l), hz = dot(h, f.n), s = hz < 0.0 ? -1.0 : 1.0;
  if (ci * s <= 0.0 || co * s >= 0.0) return 0.0;
  c = ci * s;
  float a = sqrt(f.ax * f.ay), D = density(f.kind, a, a, length(x), 0.0, abs(hz)) * (eta / len) * (eta / len) * abs(ci * co) / f.z;
  often = f.even ? 1e30 : ${f.beckmann || f.shirley ? 'f.kind != GGX ? D * f.z * max(1e-6, abs(hz)) / max(1e-6, c) : ' : ''}D / (1.0 + f.own);
  return D / (1.0 + f.own + lambda(f.kind, a, a, sqrt(max(0.0, 1.0 - z * z)), 0.0, z));
}
${f.sheen ? SHEEN(f) : ''}${f.hair ? HAIR : ''}${f.toon ? TOON : ''}${f.film ? FILM : ''}
${f.rough ? `float grooved(float A, float r, float mu) { float c = clamp(mu, 1e-4, 1.0), s = sqrt(1.0 - c * c); return A * (1.0 + (r / PI) * (s * (acos(c) - s * c) + (2.0 / 3.0) * ((s / c) * (1.0 - s * s * s) - s))); }
/** A rough diffuse that keeps its energy, against a plain one. */
vec3 roughDiffuse(vec3 color, float nl, float nv, float lv, float rough) {
  float r = clamp(rough, 0.0, 1.0), A = 1.0 / (1.0 + (0.5 - 2.0 / (3.0 * PI)) * r), t = lv - nl * nv;
  float once = A * (1.0 + r * (t > 0.0 ? t / max(1e-6, max(nl, nv)) : t)), mean = A * (1.0 + (2.0 / 3.0 - 28.0 / (15.0 * PI)) * r);
  float rest = mean < 1.0 - 1e-6 ? max(1e-7, 1.0 - grooved(A, r, nl)) * max(1e-7, 1.0 - grooved(A, r, nv)) / (1.0 - mean) : 0.0;
  return color * once + color * color * mean / (1.0 - color * (1.0 - mean)) * rest;
}` : ''}
float mean3(vec3 v) { return (v.x + v.y + v.z) / 3.0; }

const int STRAND = 0, TOONED = 1, SHEEN = 2, COAT = 3, THIN = 4, METAL = 5, GLASS = 6, SPEC = 7, UNDER = 8, MATTE = 9, LOBE_COUNT = 10;
const int CLASS_D = 0, CLASS_G = 1, CLASS_T = 2, CLASS_H = 3;
Surf S; vec3 Ln, Lflat, Lview, Lcover, Lw[LOBE_COUNT], Ltones[3]; float Lnv, Ltotal, Lpick[LOBE_COUNT]; bool Lbelow, Lenter;
Facets Lbody, Lclear, Lcoat; float Leta, Lreal0, LcoatEta, LcoatUp, LglassEta, LglassLeast; vec3 Lf0, LspecUp, LmetalUp, Ldip, Lthrough, LglassF0, LsheenN;
void addLobe(int slot, float pick, vec3 w, int tone, vec3 tint) { if (!(pick > 1e-7)) return; Lpick[slot] = pick; Ltotal += pick; Lw[slot] = w; Ltones[tone] += tint; }
/** On a bumped surface soft light fades where the smooth one turns away, instead of ending in a hard line. */
float fade(vec3 l) { float g = dot(Lflat, l) / max(1e-6, dot(Ln, l) * dot(Lflat, Ln)); return g >= 0.99999 ? 1.0 : g <= 0.0 ? 0.0 : g * (1.0 + g - g * g); }
${f.film ? `vec3 Lfilm[2];
/** What the film over the body (0) and over the clear one (1) reflects at these cosines; below nothing it is not asked. One place for all, for the sake of the compiler. */
void filmFor(float body, float clear_) {
  if (S.thinFilm <= 0.1) return;
  for (int k = 0; k < 2 * uOnce; k++) {
    float c = k == 0 ? body : clear_;
    if (c < 0.0) continue;
    vec3 tone = filmFresnel(S.thinFilm, k == 0 || Lenter ? S.thinFilmIor : S.thinFilmIor / max(1e-5, S.ior), k == 0 ? Leta : LglassEta, c);
    // Brought to the mirror colour the surface is said to have.
    if ((k == 0 || S.reflectTint.x < 0.0) && !all(greaterThanEqual(tone, vec3(1)))) { float real = k == 0 ? f0Of(Leta) : f0Of(LglassEta); if (real > 1e-5) tone = clamp(tone * (1.0 + ((k == 0 ? Lf0 : LglassF0) / real - 1.0) * clamp((tone - 1.0) / (real - 1.0), 0.0, 1.0)), 0.0, 1.0); }
    if (k == 0) Lfilm[0] = tone; else Lfilm[1] = tone;
  }
}` : ''}
vec3 coatF(float c) { return vec3(dielectricF(c, LcoatEta) * LcoatUp); }
vec3 specF(float c) {
  ${f.film ? 'if (S.thinFilm > 0.1) return Lfilm[0];' : ''}
  return Lf0 + (1.0 - Lf0) * clamp((dielectricF(c, Leta) - Lreal0) / max(1e-9, 1.0 - Lreal0), 0.0, 1.0);
}
${f.metal ? `${f.conductor ? `vec3 conductorF(float c) { float c2 = c * c; vec3 n = S.conductorN, t = n * n + S.conductorK * S.conductorK; return ((t * c2 - 2.0 * n * c + 1.0) / (t * c2 + 2.0 * n * c + 1.0) + (t - 2.0 * n * c + c2) / (t + 2.0 * n * c + c2)) / 2.0; }` : ''}
vec3 metalF(float c) {
  ${f.evenMirror ? 'if (S.evenMirror > 0.5) return S.baseColor * LmetalUp;' : ''}
  ${f.conductor ? 'if (S.conductorN.x >= 0.0) return conductorF(c) * LmetalUp;' : ''}
  vec3 b = clamp(S.baseColor, 0.0, 1.0); float m = clamp(1.0 - c, 0.0, 1.0), m5 = m * m * m * m * m;
  return clamp(b + (1.0 - b) * m5 - Ldip * c * m5 * m, 0.0, 1.0) * LmetalUp;
}` : ''}
${f.glass ? `/** The shares that come back and go on at a small mirror of a clear body. */
void glassF(float c, out vec3 R, out vec3 T) {
  float real = dielectricF(c, LglassEta);
  if (S.onlyRefract > 0.5) { R = vec3(0); T = real >= 1.0 ? vec3(0) : Lthrough; return; }
  R = LglassF0 + (1.0 - LglassF0) * clamp((real - LglassLeast) / max(1e-9, 1.0 - LglassLeast), 0.0, 1.0);
  ${f.film ? 'if (S.thinFilm > 0.1 && real < 1.0) R = Lfilm[1];' : ''}
  T = max(vec3(0), 1.0 - R) * Lthrough;
  if (S.reflectTint.x >= 0.0) R *= S.reflectTint;
}` : ''}
${f.rough ? 'vec3 matteAt(vec3 l, float c) { vec3 k = roughDiffuse(S.baseColor, c, Lnv, dot(l, Lview), S.diffuseRoughness); return vec3(S.baseColor.x > 0.0 ? k.x * Lw[MATTE].x / S.baseColor.x : 0.0, S.baseColor.y > 0.0 ? k.y * Lw[MATTE].y / S.baseColor.y : 0.0, S.baseColor.z > 0.0 ? k.z * Lw[MATTE].z / S.baseColor.z : 0.0); }' : ''}

void makeLobes(Surf s, vec3 n, vec3 level, vec3 view, bool entering, bool scattered, bool deep) {
  S = s; Ln = n; Lflat = level; Lview = view; Ltotal = 0.0; Lcover = vec3(1); Lbelow = false; Lenter = entering;
  for (int i = 0; i < LOBE_COUNT; i++) { Lpick[i] = 0.0; Lw[i] = vec3(0); }
  for (int i = 0; i < 3; i++) Ltones[i] = vec3(0);
  ${f.hair ? 'if (s.hair > 0.0) { addLobe(STRAND, 1.0, vec3(1), 1, s.baseColor); return; }' : ''}
  ${f.toon ? 'if (s.toon > 0.0) { addLobe(TOONED, 1.0, s.baseColor, 0, s.baseColor); return; }' : ''}
  float nv = dot(n, view); Lnv = nv;
  if (nv <= 0.0) return;
  vec3 W = vec3(1), base = s.baseColor, capped = clamp(base, 0.0, 1.0), up = liftNormal(level, view, n);
  float rough = clamp(s.roughness, 0.0, 1.0), a2 = rough * rough;
  int mirrors = int(s.mirrors), kind = max(1, mirrors); bool many = mirrors == 0;
  ${f.sheen ? `if (s.sheen > 0.0) {
    float held = clamp(s.coat, 0.0, 1.0);
    LsheenN = held > 0.0 && dot(s.coatNormal, s.coatNormal) > 0.0 ? normalize(mix(n, normalize(s.coatNormal), held)) : n;
    vec3 w = s.sheenTint * s.sheen;
    ${f.velvet ? 'if (s.velvet > 0.5) addLobe(SHEEN, mean3(w), w, 0, w); else' : ''} {
      ${f.fibre ? 'Fibres q = fibresOf(LsheenN, view, s.sheenRoughness); if (q.any) { vec3 all = w * q.albedo; addLobe(SHEEN, mean3(all), all, 0, all); W *= 1.0 - clamp(top(all), 0.0, 1.0); }' : ''}
    }
  }` : ''}
  ${f.coat ? `if (s.coat > 0.0 && entering) {
    vec3 cn = dot(s.coatNormal, s.coatNormal) > 0.0 ? normalize(s.coatNormal) : level;
    if (dot(cn, view) <= 0.0) cn = level;
    cn = liftNormal(level, view, cn);
    float eta = max(1.0, s.coatIor), r = clamp(s.coatRoughness, 0.0, 1.0), cv = max(1e-4, dot(cn, view)), f0 = f0Of(eta);
    float share = eta > 1.0001 ? f0 + (1.0 - f0) * reflectShare(r, cv, eta) : 0.0;
    LcoatEta = eta;
    if (share > 0.0) {
      LcoatUp = manyBounces(r, cv, vec3(meanF(eta)), 0.0).x;
      Lcoat = facets(cn, view, r * r, r * r, vec3(0), GGX);
      vec3 w = W * s.coat; addLobe(COAT, mean3(w) * share, w, 1, w * share);
    }
    W *= 1.0 - clamp(s.coat * share, 0.0, 1.0);
    // Through the coat and back, along the slanted way light takes in it.
    if (s.coatTint != vec3(1)) W *= 1.0 + (pow(max(vec3(0), s.coatTint), vec3(1.0 / sqrt(1.0 - (1.0 - cv * cv) / (eta * eta)))) - 1.0) * min(1.0, s.coat);
  }` : ''}
  Lcover = W;
  ${f.translucent ? 'if (s.translucent > 0.0) { vec3 w = W * s.translucent * base; addLobe(THIN, mean3(w), w, 2, w); Lbelow = Lpick[THIN] > 0.0; W *= 1.0 - s.translucent; }' : ''}
  float metallic = clamp(s.metallic, 0.0, 1.0), transmission = clamp(s.transmission, 0.0, 1.0), ax = a2, ay = a2;
  vec3 tangent = vec3(0);
  ${f.anisotropic ? `if (s.stretchBy > 0.0 || s.anisotropic > 0.0) {
    if (s.stretchBy > 0.0) { ax = a2 * s.stretchBy; ay = a2 / s.stretchBy; }
    else { float a = max(0.001, a2), k = sqrt(1.0 - 0.9 * min(1.0, s.anisotropic)); ax = min(1.0, a / k); ay = max(0.001, a * k); }
    vec3 around = normalize(cross(abs(n.z) < 0.999 ? vec3(0, 0, 1) : vec3(0, 1, 0), n)), t = dot(s.tangent, s.tangent) > 0.0 ? s.tangent : around;
    t -= n * dot(n, t); t = length(t) > 1e-6 ? normalize(t) : around;
    float turn = s.anisotropicRotation * 2.0 * PI;
    tangent = t * cos(turn) + cross(n, t) * sin(turn); ax = min(1.0, ax); ay = min(1.0, ay);
  }` : ''}
  Lbody = facets(up, view, ax, ay, tangent, kind);
  float bodyRough = sqrt(sqrt(Lbody.ax * Lbody.ay));
  bool lost = many && kind == GGX;
  ${f.metal ? `if (metallic > 0.0) {
    vec3 w = W * metallic, albedo, all = capped;
    Ldip = vec3(0); LmetalUp = vec3(1);
    const float F5 = 0.462664366;
    ${f.conductor ? `if (s.conductorN.x >= 0.0 && s.evenMirror < 0.5) {
      vec3 f0 = conductorF(1.0), dip = (7.0 / (F5 * (6.0 / 7.0))) * (f0 + (1.0 - f0) * F5 - conductorF(1.0 / 7.0));
      all = clamp(mix(f0, vec3(1), 1.0 / 21.0) - dip / 126.0, 0.0, 1.0);
    } else` : ''} if (s.evenMirror < 0.5) {
      vec3 edge = s.edgeTint.x >= 0.0 ? s.edgeTint : min(vec3(1), s.specularTint);
      Ldip = (capped + (1.0 - capped) * F5) * (7.0 / (F5 * (6.0 / 7.0))) * (1.0 - edge);
      all = clamp(mix(capped, vec3(1), 1.0 / 21.0) - Ldip / 126.0, 0.0, 1.0);
    }
    if (lost) LmetalUp = manyBounces(bodyRough, nv, all, 0.0);
    if (s.evenMirror > 0.5 || s.conductorN.x >= 0.0) albedo = metalF(nv) / (s.evenMirror > 0.5 ? vec3(1) : LmetalUp); else albedo = capped + (1.0 - capped) * reflectShare(bodyRough, nv, 1.5);
    addLobe(METAL, mean3(w * albedo), w, 1, w * albedo);
    W *= 1.0 - metallic;
  }` : ''}
  float ior = max(1e-5, s.ior), level_ = max(0.0, s.specular), plain = f0Of(ior) * 2.0 * level_, root = sqrt(clamp(plain, 0.0, 0.99)), asIor = (1.0 + root) / (1.0 - root);
  Leta = level_ == 0.5 ? ior : ior < 1.0 ? 1.0 / asIor : asIor; LglassEta = entering ? ior : 1.0 / ior;
  Lf0 = clamp(s.specularTint * plain, 0.0, 1.0); LglassLeast = f0Of(ior);
  LglassF0 = s.reflectTint.x >= 0.0 ? vec3(LglassLeast) : clamp(s.specularTint * LglassLeast, 0.0, 1.0);
  ${f.film ? `if (metallic < 1.0) filmFor(nv, ${f.glass ? 'transmission > 0.0 ? nv : -1.0' : '-1.0'});` : ''}
  ${f.glass ? `if (transmission > 0.0 && metallic < 1.0) {
    Lclear = facets(up, view, a2, a2, vec3(0), kind);
    Lthrough = s.throughTint.x >= 0.0 ? s.throughTint : sqrt(capped);
    vec3 w = W * transmission, R, T;
    if (lost && s.onlyRefract < 0.5 && abs(LglassEta - 1.0) > 1e-4) w *= manyBounces(rough, nv, Lthrough, LglassEta);
    glassF(nv, R, T);
    addLobe(GLASS, max(0.02, mean3(w * R) + mean3(w * T)), w, 2, w * T);
    Ltones[1] += w * R;
    W *= 1.0 - transmission;
  }` : ''}
  if (top(W) <= 1e-6) return;
  // The highlight of a clear body, and what it leaves for the colour below.
  bool filmed = ${f.film ? 's.thinFilm > 0.1' : 'false'};
  if (abs(Leta - 1.0) > 1e-5 || filmed) {
    Lreal0 = f0Of(Leta);
    vec3 albedo = filmed ? specF(nv) : Lf0 + (1.0 - Lf0) * reflectShare(bodyRough, nv, Leta);
    LspecUp = vec3(1);
    if (lost) LspecUp = manyBounces(bodyRough, nv, Lf0 + (1.0 - Lf0) * clamp((meanF(Leta) - Lreal0) / max(1e-9, 1.0 - Lreal0), 0.0, 1.0), 0.0);
    addLobe(SPEC, mean3(W * albedo), W, 1, W * albedo);
    W *= 1.0 - clamp(top(albedo), 0.0, 1.0);
  }
  vec3 rest = W * base;
  ${f.subsurface ? `if (s.subsurface > 0.0 && entering && !scattered && deep) {
    float share = clamp(s.subsurface, 0.0, 1.0); vec3 w = W * share;
    addLobe(UNDER, mean3(w * capped), w, 0, w * capped);
    rest *= 1.0 - share;
  }` : ''}
  if (top(rest) > 0.0) addLobe(MATTE, mean3(rest), rest, 0, rest);
}
/** How rough each lobe counts as: what is nearly a mirror finds lamps by itself. */
float roughOf(int slot) { return slot == COAT ? (Lcoat.even ? 0.0 : sqrt(sqrt(Lcoat.ax * Lcoat.ay))) : slot == METAL || slot == SPEC ? (Lbody.even ? 0.0 : sqrt(sqrt(Lbody.ax * Lbody.ay))) : slot == GLASS ? clamp(S.roughness, 0.0, 1.0) : 1.0; }
/** Lobes where no light is looked for: smooth mirrors (only what bounces there finds a lamp), and nearly smooth ones for a sun. */
bool unsought(int slot, bool disc) { float r = roughOf(slot); return r <= 0.01 || (disc && r <= 0.1); }
vec3 mirrorF(int slot, float c) { ${f.coat ? 'if (slot == COAT) return coatF(c);' : ''} ${f.metal ? 'if (slot == METAL) return metalF(c);' : ''} return specF(c) * LspecUp; }
/** What the lobes send of light from a direction. A sun in a mirror is left to the rays that bounce there.
 * \`chance\`: how often this way was picked to look for a light that such rays meet as well: each lobe's part is weighed against its own way of finding it.
 * \`rays\`: the kinds that meet the light; \`any\`: one of them is enough, as for things, so that what is thrown about evenly from below counts as either. */
float partOf(int slot, float often, float chance) { return chance > 0.0 ? shareOf(chance, Lpick[slot] / Ltotal * often) : 1.0; }
void lobeValue(vec3 l, bool any, bool disc, float chance, int rays, out vec3 diffuse, out vec3 gloss) {
  diffuse = gloss = vec3(0);
  bool soft_ = (rays & 2) != 0, shiny = (rays & 4) != 0, level = dot(l, Lflat) > 0.0;
  float often;
  ${f.hair ? 'if (S.hair > 0.0) { if (shiny) { gloss = hairValue(S, Ln, Lview, l, often); gloss *= partOf(STRAND, often, chance); } return; }' : ''}
  ${f.toon ? 'if (S.toon > 0.0) { if (soft_) diffuse = S.baseColor * toonValue(S, Ln, Lview, l) * fade(l) * partOf(TOONED, toonChance(S), chance); return; }' : ''}
  float nl = dot(l, Ln), c;
  ${f.sheen ? `if (soft_ && Lpick[SHEEN] > 0.0) {
    float k = ${f.velvet ? `S.velvet > 0.5 ? velvetValue(LsheenN, Lview, l, S.sheenRoughness) : ${f.fibre ? 'fibreValue(fibresOf(LsheenN, Lview, S.sheenRoughness), l)' : '0.0'}` : 'fibreValue(fibresOf(LsheenN, Lview, S.sheenRoughness), l)'};
    diffuse += Lw[SHEEN] * fade(l) * k * partOf(SHEEN, ${f.velvet ? 'S.velvet > 0.5 ? 0.5 / PI : ' : ''}level ? k : 0.0, chance);
  }` : ''}
  if (soft_ && nl > 0.0 && Lpick[MATTE] > 0.0) diffuse += ${f.rough ? '(S.diffuseRoughness > 0.0 ? matteAt(l, nl) : Lw[MATTE])' : 'Lw[MATTE]'} * nl / PI * fade(l) * partOf(MATTE, nl / PI, chance);
  ${f.translucent ? 'if ((soft_ || (any && (rays & 8) != 0)) && nl < 0.0 && Lpick[THIN] > 0.0) diffuse -= Lw[THIN] * nl / PI * partOf(THIN, -nl / PI, chance);' : ''}
  ${f.film ? `if (S.thinFilm > 0.1) {
    float at = clamp(dot(normalize(Lview + l), Lview), 0.0, 1.0);
    filmFor(Lpick[SPEC] > 0.0 ? at : -1.0, ${f.glass ? 'Lpick[GLASS] <= 0.0 ? -1.0 : dot(l, Lclear.n) > 0.0 ? at : abs(dot(normalize(l * LglassEta + Lview), Lview))' : '-1.0'});
  }` : ''}
  ${f.coat ? 'if (shiny && Lpick[COAT] > 0.0 && !unsought(COAT, disc)) { float k = mirrored(Lcoat, Lview, l, c, often); gloss += Lw[COAT] * coatF(c) * k * partOf(COAT, level ? often : 0.0, chance); }' : ''}
  if (shiny && (Lpick[METAL] > 0.0 || Lpick[SPEC] > 0.0) && !unsought(SPEC, disc)) { float k = mirrored(Lbody, Lview, l, c, often); if (!level) often = 0.0; if (k > 0.0) gloss += (${f.metal ? '(Lpick[METAL] > 0.0 ? Lw[METAL] * metalF(c) * partOf(METAL, often, chance) : vec3(0)) + ' : ''}(Lpick[SPEC] > 0.0 ? Lw[SPEC] * specF(c) * LspecUp * partOf(SPEC, often, chance) : vec3(0))) * k; }
  ${f.glass ? `if (Lpick[GLASS] > 0.0 && !unsought(GLASS, disc)) {
    vec3 R, T; float k = 0.0; bool over = dot(l, Lclear.n) > 0.0;
    if ((rays & (nl < 0.0 ? 8 : 4)) == 0) k = 0.0;
    else if (over) k = mirrored(Lclear, Lview, l, c, often);
    else if (abs(LglassEta - 1.0) > 1e-3) k = bentThrough(Lclear, Lview, l, LglassEta, c, often);
    if (k > 0.0) { glassF(c, R, T); gloss += Lw[GLASS] * (over ? R : T) * k * partOf(GLASS, level == over ? often * mean3(over ? R : T) / max(1e-12, mean3(R) + mean3(T)) : 0.0, chance); }
  }` : ''}
}`;

/** A way on from the surface makeLobes was given: one lobe, as often as it counts. */
export const DRAW = (f) => `
struct Next { bool ok, under, below, spread; vec3 d, weight; int kind, cls; float rough, chance; };
Next lobeDraw() {
  Next q; q.ok = q.under = q.below = q.spread = false; q.d = Ln; q.weight = vec3(0); q.kind = DIFFUSE; q.cls = CLASS_D; q.rough = 1.0; q.chance = 0.0;
  if (!(Ltotal > 0.0)) return q;
  float u = rnd() * Ltotal; int slot = -1;
  for (int i = 0; i < LOBE_COUNT; i++) { if (Lpick[i] <= 0.0) continue; slot = i; if (u < Lpick[i]) break; u -= Lpick[i]; }
  float k = Ltotal / Lpick[slot], c, hz; vec3 h;
  q.spread = true;
  ${f.hair ? 'if (slot == STRAND) { q.d = hairSample(S, Ln, Lview, q.weight, q.chance); q.ok = top(q.weight) > 0.0; q.kind = GLOSSY; q.cls = CLASS_H; q.spread = false; } else' : ''}
  ${f.toon ? 'if (slot == TOONED) { float z; q.d = toonSample(S, Ln, Lview, z); q.weight = S.baseColor * z * fade(q.d); q.chance = toonChance(S); q.ok = true; } else' : ''}
  ${f.sheen ? `if (slot == SHEEN) {
    ${f.velvet ? 'if (S.velvet > 0.5) { float z = rnd(); q.d = turned(LsheenN, z, 2.0 * PI * rnd()); q.weight = Lw[SHEEN] * velvetValue(LsheenN, Lview, q.d, S.sheenRoughness) * 2.0 * PI * fade(q.d); q.chance = 0.5 / PI; q.ok = true; }' : ''}
    ${f.velvet && f.fibre ? 'else' : ''} ${f.fibre ? '{ Fibres w = fibresOf(LsheenN, Lview, S.sheenRoughness); q.d = fibreDraw(w); q.chance = fibreValue(w, q.d); q.weight = Lw[SHEEN] * fade(q.d); q.ok = dot(q.d, Lflat) > 0.0; }' : ''}
  } else` : ''}
  ${f.translucent ? 'if (slot == THIN) { q.d = cosineDir(-Ln); q.weight = Lw[THIN]; q.chance = max(0.0, -dot(q.d, Ln)) / PI; q.ok = q.below = true; q.cls = CLASS_T; } else' : ''}
  ${f.subsurface ? 'if (slot == UNDER) { q.ok = q.under = true; q.weight = Lw[UNDER]; } else' : ''}
  if (slot == MATTE) { q.d = cosineDir(Ln); q.weight = ${f.rough ? '(S.diffuseRoughness > 0.0 ? matteAt(q.d, max(1e-4, dot(q.d, Ln))) : Lw[MATTE])' : 'Lw[MATTE]'} * fade(q.d); q.chance = max(0.0, dot(q.d, Ln)) / PI; q.ok = true; }
  ${f.glass ? `else if (slot == GLASS) {
    q.spread = false; q.cls = CLASS_T; q.rough = roughOf(GLASS); q.kind = GLOSSY;
    if (drawMirror(Lclear, Lview, h, c, hz)) {
      ${f.film ? 'filmFor(-1.0, c);' : ''}
      vec3 R, T; glassF(c, R, T);
      float r = mean3(R), t = mean3(T), back = r / max(1e-12, r + t);
      if (r + t > 0.0) {
        if (rnd() < back) { q.d = normalize(h * 2.0 * c - Lview); q.ok = dot(q.d, Lclear.n) > 0.0 && dot(q.d, Lflat) > 0.0; q.weight = Lw[GLASS] * R * keeps(Lclear, c, hz, q.d) / back; mirrored(Lclear, Lview, q.d, c, q.chance); q.chance *= back; }
        else { q.kind = TRANSMISSION; q.below = true; q.ok = bend(Lview, h, c, LglassEta, q.d) && dot(q.d, Lclear.n) < 0.0 && dot(q.d, Lflat) < 0.0; q.weight = Lw[GLASS] * T * keeps(Lclear, c, hz, q.d) / (1.0 - back); if (abs(LglassEta - 1.0) <= 1e-3) q.chance = 1e30; else { bentThrough(Lclear, Lview, q.d, LglassEta, c, q.chance); q.chance *= 1.0 - back; } }
      }
    }
  }` : ''}
  else {
    q.spread = false; q.cls = CLASS_G; q.kind = GLOSSY; q.rough = roughOf(slot);
    Facets m = Lbody; ${f.coat ? 'if (slot == COAT) m = Lcoat;' : ''}
    if (drawMirror(m, Lview, h, c, hz)) { ${f.film ? 'if (slot == SPEC) filmFor(c, -1.0);' : ''} q.d = normalize(h * 2.0 * c - Lview); q.ok = dot(q.d, m.n) > 0.0 && dot(q.d, Lflat) > 0.0; q.weight = Lw[slot] * mirrorF(slot, c) * keeps(m, c, hz, q.d); mirrored(m, Lview, q.d, c, q.chance); }
  }
  q.weight *= k; q.chance /= k;
  return q;
}`;
