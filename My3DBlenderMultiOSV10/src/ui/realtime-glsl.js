// The shader side of the real-time renderer: what is added to three's own surface shaders so that light which comes by way of other surfaces
// (a screen-space trace, light probes, the world) and the shade in corners reach them. Places and directions are in view space unless a name ends in W.
//
// Everything the shaders look up lives in five textures: the picture and the depth of the pass before (rtColor, rtDepth), every sphere probe and the
// world as octahedral maps (rtProbes: a run of layers each, rougher and rougher, then one for diffuse light), the plane probes' mirrored pictures
// (rtPlanar, the distance of what is seen in alpha), and one table of numbers (rtData) with where the probes are and the baked light of the volumes.

export const DATA_WIDTH = 1024;
/** Rows of the table: spheres, planes and volumes from these rows on, one to a row; the baked light after them. */
export const ROWS = { sphere: 0, plane: 64, volume: 128, light: 192 };
export const GLOSS_LEVELS = 6;
/** Layers one probe takes: the glossy levels and the diffuse one. */
export const PROBE_LAYERS = GLOSS_LEVELS + 1;

/** The place of a direction on a square, and back; `octaDirection` takes places a little outside too, folded over the edge as the map continues. */
export const OCTA = `
vec2 octaPlace(vec3 d) {
  d /= abs(d.x) + abs(d.y) + abs(d.z);
  vec2 p = d.z >= 0.0 ? d.xy : (1.0 - abs(d.yx)) * vec2(d.x >= 0.0 ? 1.0 : -1.0, d.y >= 0.0 ? 1.0 : -1.0);
  return p * 0.5 + 0.5;
}
vec3 octaDirection(vec2 t) {
  if (t.x < 0.0) t = vec2(-t.x, 1.0 - t.y); else if (t.x > 1.0) t = vec2(2.0 - t.x, 1.0 - t.y);
  if (t.y < 0.0) t = vec2(1.0 - t.x, -t.y); else if (t.y > 1.0) t = vec2(1.0 - t.x, 2.0 - t.y);
  vec2 p = t * 2.0 - 1.0;
  vec3 d = vec3(p, 1.0 - abs(p.x) - abs(p.y));
  if (d.z < 0.0) d.xy = (1.0 - abs(d.yx)) * vec2(d.x >= 0.0 ? 1.0 : -1.0, d.y >= 0.0 ? 1.0 : -1.0);
  return normalize(d);
}`;

export const VERTEX_PARS = 'varying vec3 rtPlaceW;\nvarying vec2 rtUv;';
export const VERTEX_MAIN = `
{
  vec4 rtAt = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    rtAt = instanceMatrix * rtAt;
  #endif
  rtPlaceW = (modelMatrix * rtAt).xyz;
  rtUv = uv;
}`;

export const FRAGMENT_PARS = `
precision highp sampler2DArray;
varying vec3 rtPlaceW;
varying vec2 rtUv;
uniform sampler2D rtColor, rtDepth, rtData;
uniform sampler2DArray rtProbes, rtPlanar;
uniform mat4 rtProjection;
uniform vec2 rtSize;
uniform float rtMain, rtMirror, rtCapture, rtSeed, rtJitter, rtRes;
uniform vec4 rtTrace;   // on, roughest surface, thickness, fade at the edges
uniform vec4 rtTrace2;  // steps, world seen in reflections, world as diffuse light, pictures to a blur level
uniform vec4 rtShade;   // corner shade on, its distance, contact shadows on, their distance
uniform vec4 rtShade2;  // contact thickness, corner shade directions, corner shade strength, -
uniform vec3 rtCount;   // spheres, planes, volumes
${OCTA}

// ── numbers that look random but are the same every time
float rtNoise(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec2 rtRandom(float k) { float n = rtNoise(gl_FragCoord.xy + 17.31 * k); return fract(vec2(n, rtNoise(gl_FragCoord.yx + 5.77 * k + 3.1)) + rtSeed * vec2(0.7548776662, 0.5698402910)); }

vec4 rtCell(int row, int x) { return texelFetch(rtData, ivec2(x, row), 0); }
vec3 rtInto(int row, vec4 p) { return vec3(dot(rtCell(row, 0), p), dot(rtCell(row, 1), p), dot(rtCell(row, 2), p)); }

// ── the picture before this one
float rtViewZ(float d) { float z = d * 2.0 - 1.0; return (rtProjection[3][2] - z * rtProjection[3][3]) / (z * rtProjection[2][3] - rtProjection[2][2]); }
float rtSceneZ(vec2 at) { return rtViewZ(texelFetch(rtDepth, ivec2(clamp(at, vec2(0.0), vec2(0.99999)) * rtSize), 0).r); }
vec3 rtScreen(vec3 p) { vec4 c = rtProjection * vec4(p, 1.0); return vec3(c.xy / c.w * 0.5 + 0.5, c.w); }
/** How wide one pixel is at a place. */
float rtPixel(vec3 p) { return (rtProjection[2][3] == 0.0 ? 1.0 : -p.z) * 2.0 / (rtProjection[1][1] * rtSize.y); }

/**
 * Follows a ray over the depth picture. Every step moves evenly on the screen; where the ray goes from in front of the surface to behind it, the crossing is
 * halved down, and counts if the ray is no deeper behind the surface there than the thickness. \`hit\`: place on the screen and how far along the ray.
 */
bool rtFollow(vec3 p, vec3 d, float reach, float steps, float thickness, float shift, out vec3 hit) {
  // Not past the near plane, nor out of the picture.
  if (rtProjection[2][3] != 0.0 && d.z > 0.0) reach = min(reach, (-p.z) / d.z * 0.98);
  vec3 q = p + d * reach;
  vec3 a = rtScreen(p), b = rtScreen(q);
  vec2 line = b.xy - a.xy;
  float end = 1.0;
  for (int k = 0; k < 2; k++) { if (line[k] > 1e-9) end = min(end, (1.0 - a[k]) / line[k]); else if (line[k] < -1e-9) end = min(end, -a[k] / line[k]); }
  if (end <= 0.0) return false;
  float n = clamp(ceil(length(line * rtSize) * end), 1.0, steps);
  float ka = 1.0 / a.z, kb = 1.0 / b.z, before = 0.0;
  for (float i = 0.0; i < n; i += 1.0) {
    float t = end * (i + shift) / n;
    float k = mix(ka, kb, t), z = mix(p.z * ka, q.z * kb, t) / k;
    float gap = rtSceneZ(a.xy + line * t) - z;
    float slack = 2e-4 * -z + 1e-5;
    if (gap > slack) {
      float lo = before, hi = t;
      for (int j = 0; j < 6; j++) {
        float m = (lo + hi) * 0.5, km = mix(ka, kb, m), zm = mix(p.z * ka, q.z * kb, m) / km;
        if (rtSceneZ(a.xy + line * m) - zm > slack) hi = m; else lo = m;
      }
      float kh = mix(ka, kb, hi), zh = mix(p.z * ka, q.z * kb, hi) / kh;
      if (rtSceneZ(a.xy + line * hi) - zh < thickness) { hit = vec3(a.xy + line * hi, hi * kb / kh * reach); return true; }
    }
    before = t;
  }
  return false;
}

/** A direction a rough mirror may send the view in, by the part of its small facets that can be seen. */
vec3 rtFacet(vec3 n, vec3 v, float rough, vec2 u) {
  float a = rough * rough;
  vec3 x = normalize(abs(n.z) < 0.9 ? cross(vec3(0.0, 0.0, 1.0), n) : cross(vec3(1.0, 0.0, 0.0), n)), y = cross(n, x);
  vec3 s = normalize(vec3(a * dot(v, x), a * dot(v, y), dot(v, n)));
  float len = dot(s.xy, s.xy);
  vec3 t1 = len > 1e-9 ? vec3(-s.y, s.x, 0.0) / sqrt(len) : vec3(1.0, 0.0, 0.0), t2 = cross(s, t1);
  float r = sqrt(u.x), phi = 6.2831853 * u.y, p1 = r * cos(phi), p2 = r * sin(phi), w = 0.5 * (1.0 + s.z);
  p2 = (1.0 - w) * sqrt(max(0.0, 1.0 - p1 * p1)) + w * p2;
  vec3 h = p1 * t1 + p2 * t2 + sqrt(max(0.0, 1.0 - p1 * p1 - p2 * p2)) * s;
  h = normalize(vec3(a * h.x, a * h.y, max(0.0, h.z)));
  return normalize(h.x * x + h.y * y + h.z * n);
}

/** What the trace finds the way a mirror looks: its light, and how much to make of it. */
vec4 rtReflected(vec3 p, vec3 n, vec3 v, float rough) {
  if (rtTrace.x < 0.5 || rough >= rtTrace.y) return vec4(0.0);
  vec3 h = rtJitter > 0.5 ? rtFacet(n, v, rough, rtRandom(1.0)) : n;
  vec3 d = reflect(-v, h);
  if (dot(d, n) <= 0.0) d = reflect(d, n);
  vec3 hit;
  if (!rtFollow(p + n * rtPixel(p) * 1.5, d, 1e3, rtTrace2.x, rtTrace.z, rtJitter > 0.5 ? rtRandom(2.0).x : 0.5, hit)) return vec4(0.0);
  vec2 edge = min(hit.xy, 1.0 - hit.xy);
  float w = rtTrace.w > 0.0 ? smoothstep(0.0, rtTrace.w, min(edge.x, edge.y)) : 1.0;
  w *= 1.0 - smoothstep(rtTrace.y * 0.75, rtTrace.y, rough);
  // One ray stands for the whole lobe: the rougher and the farther, the wider it reads.
  float level = 0.0;
  if (rtJitter < 0.5) level = log2(max(1.0, rough * rough * hit.z / rtPixel(p + d * hit.z)));
  return vec4(min(textureLod(rtColor, hit.xy, level).rgb, vec3(1e3)), w);
}

// ── probes
vec3 rtLayer(float layer, vec3 dW) { return textureLod(rtProbes, vec3((octaPlace(dW) * rtRes + 1.0) / (rtRes + 2.0), layer), 0.0).rgb; }
vec3 rtGloss(float first, vec3 dW, float rough) {
  float l = clamp(rough, 0.0, 1.0) * float(${GLOSS_LEVELS - 1}), b = floor(l);
  vec3 c = rtLayer(first + b, dW);
  return l > b ? mix(c, rtLayer(first + b + 1.0, dW), l - b) : c;
}

/** Where a ray leaves a ball of this radius, or a box of this half size, round the middle. */
float rtLeaves(vec3 p, vec3 d, float size, bool box) {
  if (box) { vec3 t = (vec3(size) - p * sign(d)) / max(abs(d), vec3(1e-9)); return max(0.0, min(t.x, min(t.y, t.z))); }
  float a = dot(d, d), b = dot(p, d), c = dot(p, p) - size * size;
  return (-b + sqrt(max(0.0, b * b - a * c))) / a;
}

vec3 rtSpheres(vec3 pW, vec3 dW, float rough) {
  vec3 sum = vec3(0.0);
  float rest = 1.0;
  for (int i = 0; i < int(rtCount.x) && rest > 0.001; i++) {
    int row = ${ROWS.sphere} + i;
    vec4 place = rtCell(row, 3), zone = rtCell(row, 4), more = rtCell(row, 5);
    vec3 p = rtInto(row, vec4(pW, 1.0)), q = abs(p);
    float far = (zone.x > 0.5 ? max(q.x, max(q.y, q.z)) : length(p)) / max(zone.y, 1e-6);
    float w = zone.z > 0.0 ? clamp((1.0 - far) / zone.z, 0.0, 1.0) : float(far <= 1.0);
    if (w <= 0.0) continue;
    // As seen from the probe: the ray goes on to the walls the probe is meant for, and the probe looks at that place.
    vec3 d = rtInto(row, vec4(dW, 0.0));
    float t = rtLeaves(p, d, more.x, zone.w > 0.5);
    vec3 look = mix(normalize(pW + dW * t - place.xyz), dW, rough * rough);
    sum += rtGloss(more.y, look, rough) * place.w * w * rest;
    rest *= 1.0 - w;
  }
  return sum + (rtTrace2.y > 0.5 ? rtGloss(0.0, dW, rough) * rest : vec3(0.0));
}

/** The plane probes: the mirrored picture at this very pixel, shifted where the surface is not flat, blurred where it is rough. */
vec3 rtMirrors(vec3 pW, vec3 nW, vec3 p, float rough, inout float rest) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < int(rtCount.y); i++) {
    int row = ${ROWS.plane} + i;
    vec4 axis = rtCell(row, 3), zone = rtCell(row, 4);
    vec3 q = rtInto(row, vec4(pW, 1.0));
    float side = max(abs(q.x), abs(q.y)), off = abs(dot(pW - rtCell(row, 5).xyz, axis.xyz));
    float w = float(side <= 1.0 + 1e-4) * (zone.y > 0.0 ? clamp((1.0 - off / max(zone.x, 1e-6)) / zone.y, 0.0, 1.0) : float(off <= zone.x));
    w *= smoothstep(zone.w, zone.z, dot(nW, axis.xyz));
    if (w <= 0.0) continue;
    vec2 at = gl_FragCoord.xy / rtSize;
    vec3 bend = mat3(viewMatrix) * (nW - axis.xyz);
    at += bend.xy * vec2(rtProjection[0][0], rtProjection[1][1]) * 0.5;
    vec4 c = textureLod(rtPlanar, vec3(at, axis.w), 0.0);
    float spread = rough * rough;
    if (spread > 1e-3) {
      float own = length(p), cone = spread * max(0.0, c.a - own) / max(1e-4, c.a) * rtProjection[1][1] * 0.5;
      float turn = rtJitter > 0.5 ? rtRandom(3.0).x : rtNoise(gl_FragCoord.xy);
      vec4 all = vec4(0.0);
      for (int k = 0; k < 24; k++) { float r = sqrt((float(k) + 0.5) / 24.0), a = (float(k) * 0.381966 + turn) * 6.2831853; all += textureLod(rtPlanar, vec3(at + cone * r * vec2(cos(a) * rtSize.y / rtSize.x, sin(a)), axis.w), 0.0); }
      c = all / 24.0;
    }
    sum += c.rgb * w * rest;
    rest *= 1.0 - w;
  }
  return sum;
}

/** Light that arrives on a surface from all round, from the volume probes and, outside them, the world. */
vec3 rtArriving(vec3 pW, vec3 nW) {
  vec3 sum = vec3(0.0);
  float rest = 1.0;
  for (int i = 0; i < int(rtCount.z) && rest > 0.001; i++) {
    int row = ${ROWS.volume} + i;
    vec3 q = rtInto(row, vec4(pW, 1.0)), far = abs(q);
    float outer = max(far.x, max(far.y, far.z));
    if (outer >= 1.0) continue;
    vec4 grid = rtCell(row, 3), how = rtCell(row, 4), cell = rtCell(row, 5);
    vec3 n = grid.xyz, a0 = rtCell(row, 6).xyz, a1 = rtCell(row, 7).xyz, a2 = rtCell(row, 8).xyz, own = (q * 0.5 + 0.5) * n - 0.5;
    // A little off the surface, so that the points behind a wall do not speak for its front.
    vec3 g = clamp(own + rtInto(row, vec4(nW, 0.0)) * 0.5 * n * how.y * cell.x, vec3(0.0), n - 1.0);
    vec3 b = min(floor(g), max(n - 2.0, 0.0)), f = g - b;
    vec4 s0 = vec4(0.0); vec3 sx = vec3(0.0), sy = vec3(0.0), sz = vec3(0.0);
    for (int k = 0; k < 8; k++) {
      vec3 o = vec3(k & 1, (k >> 1) & 1, (k >> 2) & 1), c = min(b + o, n - 1.0), tri = mix(1.0 - f, f, o);
      int at = int(grid.w) + (int(c.x) + int(n.x) * (int(c.y) + int(n.y) * int(c.z))) * 4;
      ivec2 where = ivec2(at % ${DATA_WIDTH}, ${ROWS.light} + at / ${DATA_WIDTH});
      vec4 c0 = texelFetch(rtData, where, 0);
      float w = tri.x * tri.y * tri.z * float(c0.a >= how.z);
      vec3 to = (c - own) * 2.0 / n;
      to = a0 * to.x + a1 * to.y + a2 * to.z;
      float facing = dot(to, to) > 1e-8 ? dot(normalize(to), nW) * 0.5 + 0.5 : 1.0;
      w *= mix(1.0, facing * facing + 0.05, how.w);
      if (w <= 0.0) continue;
      s0 += vec4(c0.rgb, 1.0) * w;
      sx += texelFetch(rtData, where + ivec2(1, 0), 0).rgb * w; sy += texelFetch(rtData, where + ivec2(2, 0), 0).rgb * w; sz += texelFetch(rtData, where + ivec2(3, 0), 0).rgb * w;
    }
    if (s0.a <= 1e-6) continue;
    float w = rest * (how.x > 0.0 ? smoothstep(0.0, how.x, 1.0 - outer) : 1.0);
    sum += max(vec3(0.0), 0.886227 * s0.rgb + 1.023328 * (sx * nW.x + sy * nW.y + sz * nW.z)) / s0.a * cell.w * w;
    rest -= w;
  }
  return sum + (rtTrace2.z > 0.5 ? rtLayer(float(${GLOSS_LEVELS}), nW) * 3.14159265 * rest : vec3(0.0));
}

// ── shade
/** How open a place is: the sky between the horizons that the depth picture shows, cosine weighted. */
float rtOpen(vec3 p, vec3 n, vec3 v) {
  float directions = rtShade2.y, sum = 0.0, reach = rtShade.y;
  float across = reach / rtPixel(p);
  if (across < 1.5) return 1.0;
  vec2 u = rtJitter > 0.5 ? rtRandom(4.0) : vec2(rtNoise(gl_FragCoord.xy), 0.5);
  if (rtJitter < 0.5) u.x = fract(u.x * 0.25);
  vec3 o = p + n * rtPixel(p);
  for (float s = 0.0; s < directions; s += 1.0) {
    float phi = 3.14159265 * (s + u.x) / directions;
    vec2 way = vec2(cos(phi), sin(phi));
    vec3 slice = vec3(way, 0.0), side = slice - v * dot(slice, v), axis = normalize(cross(slice, v));
    vec3 flat_ = n - axis * dot(n, axis);
    float len = length(flat_), lean = sign(dot(side, flat_)) * acos(clamp(dot(flat_, v) / max(len, 1e-5), -1.0, 1.0));
    vec2 horizon = vec2(cos(lean + 1.5707963), cos(lean - 1.5707963));
    for (int half_ = 0; half_ < 2; half_++) for (float i = 0.0; i < 6.0; i += 1.0) {
      float r = (i + u.y) / 6.0;
      vec2 at = rtScreen(p).xy + (half_ == 0 ? 1.0 : -1.0) * way * max(1.5, r * r * across) / rtSize;
      if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) continue;
      float z = rtSceneZ(at);
      vec2 ndc = at * 2.0 - 1.0;
      float w = rtProjection[2][3] == 0.0 ? 1.0 : -z;
      vec3 q = vec3((ndc.x * w - rtProjection[2][0] * z - rtProjection[3][0]) / rtProjection[0][0], (ndc.y * w - rtProjection[2][1] * z - rtProjection[3][1]) / rtProjection[1][1], z);
      vec3 to = q - o;
      float l = length(to), fade = clamp(1.0 - l / reach, 0.0, 1.0);
      if (fade <= 0.0) continue;
      horizon[half_] = max(horizon[half_], mix(horizon[half_], dot(to / l, v), min(1.0, fade * 2.0)));
    }
    float h1 = acos(clamp(horizon.x, -1.0, 1.0)), h2 = -acos(clamp(horizon.y, -1.0, 1.0));
    h1 = lean + clamp(h1 - lean, -1.5707963, 1.5707963); h2 = lean + clamp(h2 - lean, -1.5707963, 1.5707963);
    sum += len * 0.25 * ((cos(lean) + 2.0 * h1 * sin(lean) - cos(2.0 * h1 - lean)) + (cos(lean) + 2.0 * h2 * sin(lean) - cos(2.0 * h2 - lean)));
  }
  return mix(1.0, clamp(sum / directions, 0.0, 1.0), rtShade2.z);
}

/** A short trace towards a light, for the small shadows a shadow map is too coarse for. */
float rtContact(vec3 p, vec3 n, vec3 l) {
  if (rtMain < 0.5 || rtShade.z < 0.5 || dot(n, l) <= 0.0) return 1.0;
  vec3 hit;
  return rtFollow(p + n * rtPixel(p) * 2.0, l, rtShade.w, 32.0, rtShade2.x, rtJitter > 0.5 ? rtRandom(5.0).x : 0.5, hit) ? 0.0 : 1.0;
}
`;

/** Before three adds up the light that has bounced: what comes by way of probes, the screen and the world, and how open the place is. */
export const FRAGMENT_LIGHT = `
{
  vec3 rtN = normalize(normal), rtNW = normalize(rtN * mat3(viewMatrix));
  float rtRough = clamp(roughnessFactor, 0.0, 1.0);
  bool rtTop = rtMain > 0.5;
  float rtOpenness = rtTop && rtShade.x > 0.5 ? rtOpen(geometryPosition, rtN, geometryViewDir) : 1.0;
  iblIrradiance += rtArriving(rtPlaceW, rtNW) * rtOpenness;
  float rtNV = clamp(dot(rtN, geometryViewDir), 0.0, 1.0);
  float rtDim = rtOpenness >= 1.0 ? 1.0 : clamp(pow(rtNV + rtOpenness, exp2(-16.0 * rtRough - 1.0)) - 1.0 + rtOpenness, 0.0, 1.0);
  float rtRest = 1.0;
  vec3 rtMirrored = rtMirrors(rtPlaceW, rtNW, geometryPosition, rtRough, rtRest);
  vec3 rtLook = reflect(-geometryViewDir, rtN);
  if (rtTop && rtRest > 0.001) { vec4 c = rtReflected(geometryPosition, rtN, geometryViewDir, rtRough); rtMirrored += c.rgb * c.a * rtRest; rtRest *= 1.0 - c.a; }
  if (rtRest > 0.001) rtMirrored += rtSpheres(rtPlaceW, normalize(rtLook * mat3(viewMatrix)), rtRough) * rtRest * rtDim;
  radiance += rtMirrored;
  #ifdef USE_CLEARCOAT
    clearcoatRadiance += rtSpheres(rtPlaceW, normalize(reflect(-geometryViewDir, geometryClearcoatNormal) * mat3(viewMatrix)), material.clearcoatRoughness) * rtDim;
  #endif
}
`;

/** After the colour is out: the passes that keep something else in alpha. */
export const FRAGMENT_END = `
#ifdef OPAQUE
  if (rtCapture > 1.5) gl_FragColor.a = length(vViewPosition);
  else if (rtCapture > 0.5) gl_FragColor.a = gl_FrontFacing != (rtMirror > 0.5) ? 1.0 : 0.0;
#endif
`;

// ─────────────── pictures drawn over the whole frame

export const QUAD_VERTEX = 'out vec2 vAt; void main() { vAt = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }';

/** One layer of a probe's map from the cube around it: the mirror direction, a rough lobe, or (kind 2) all the light over a half. */
export const FILTER_FRAGMENT = `
precision highp float; precision highp samplerCube;
uniform samplerCube cube; uniform float res, rough, kind, cubeSize;
out vec4 outColor;
${OCTA}
float radical(uint b) { b = (b << 16u) | (b >> 16u); b = ((b & 0x55555555u) << 1u) | ((b & 0xAAAAAAAAu) >> 1u); b = ((b & 0x33333333u) << 2u) | ((b & 0xCCCCCCCCu) >> 2u); b = ((b & 0x0F0F0F0Fu) << 4u) | ((b & 0xF0F0F0F0u) >> 4u); b = ((b & 0x00FF00FFu) << 8u) | ((b & 0xFF00FF00u) >> 8u); return float(b) * 2.3283064365386963e-10; }
void main() {
  vec3 n = octaDirection((gl_FragCoord.xy - 1.0) / res);
  if (kind < 0.5) { outColor = vec4(min(textureLod(cube, n, 0.0).rgb, vec3(1e4)), 1.0); return; }
  vec3 x = normalize(abs(n.z) < 0.9 ? cross(vec3(0.0, 0.0, 1.0), n) : cross(vec3(1.0, 0.0, 0.0), n)), y = cross(n, x), sum = vec3(0.0);
  float total = 0.0, a = rough * rough, texel = 12.5663706 / (6.0 * cubeSize * cubeSize);
  const int COUNT = 96;
  for (int i = 0; i < COUNT; i++) {
    float u = (float(i) + 0.5) / float(COUNT), phi = 6.2831853 * radical(uint(i));
    vec3 d; float w, pdf;
    if (kind > 1.5) { float r = sqrt(u); d = vec3(r * cos(phi), r * sin(phi), sqrt(1.0 - u)); w = 1.0; pdf = d.z / 3.14159265; }
    else {
      float c = sqrt((1.0 - u) / (1.0 + (a * a - 1.0) * u)), s = sqrt(1.0 - c * c), k = c * c * (a * a - 1.0) + 1.0;
      vec3 h = vec3(s * cos(phi), s * sin(phi), c);
      d = vec3(2.0 * c * h.xy, 2.0 * c * c - 1.0); w = d.z; pdf = a * a / (3.14159265 * k * k) / 4.0;
    }
    if (d.z <= 0.0) continue;
    float level = max(0.0, 0.5 * log2(1.0 / (float(COUNT) * max(pdf, 1e-6)) / texel) + 1.0);
    sum += min(textureLod(cube, d.x * x + d.y * y + d.z * n, level).rgb, vec3(1e4)) * w; total += w;
  }
  outColor = vec4(sum / max(total, 1e-6), 1.0);
}`;

/** The light round a point as first-order spherical harmonics, four pixels: the mean and the slope along x, y and z. Alpha: how much of what is seen is a front. */
export const GATHER_FRAGMENT = `
precision highp float; precision highp samplerCube;
uniform samplerCube cube; uniform float cubeSize, first;
out vec4 outColor;
void main() {
  int which = int(gl_FragCoord.x - first);
  vec4 sum = vec4(0.0); float all = 0.0;
  for (int f = 0; f < 6; f++) for (float j = 0.5; j < cubeSize; j += 1.0) for (float i = 0.5; i < cubeSize; i += 1.0) {
    float u = i / cubeSize * 2.0 - 1.0, v = j / cubeSize * 2.0 - 1.0;
    vec3 d = f == 0 ? vec3(1.0, v, u) : f == 1 ? vec3(-1.0, v, u) : f == 2 ? vec3(u, 1.0, v) : f == 3 ? vec3(u, -1.0, v) : f == 4 ? vec3(u, v, 1.0) : vec3(u, v, -1.0);
    float w = 1.0 / pow(dot(d, d), 1.5);
    d = normalize(d);
    vec4 c = textureLod(cube, d, 0.0);
    c.rgb = min(c.rgb, vec3(1e4));
    sum += vec4(c.rgb * (which == 0 ? 0.282095 : 0.488603 * d[which - 1]), c.a) * w; all += w;
  }
  outColor = vec4(sum.rgb * 12.5663706 / all, sum.a / all);
}`;

export const COPY_FRAGMENT = 'precision highp float; uniform sampler2D from; in vec2 vAt; out vec4 outColor; void main() { outColor = texture(from, vAt); }';
/** The picture so far and one more, as their mean. */
export const MEAN_FRAGMENT = 'precision highp float; uniform sampler2D from, before; uniform float share; out vec4 outColor; void main() { ivec2 p = ivec2(gl_FragCoord.xy); vec4 a = texelFetch(from, p, 0); outColor = share >= 1.0 ? a : mix(texelFetch(before, p, 0), a, share); }';

/** The world behind everything: its plain colour, the map of its tree, or (`exact`) what the tree says at this very pixel. */
export const worldFragment = () => `
uniform mat4 unproject, toWorld; uniform float shown, distance_, ortho, mapped, exact; uniform vec3 plain; uniform sampler2D around, own;
in vec2 vAt; out vec4 outColor;
#define gl_FragColor outColor
${OCTA}
void main() {
  vec4 q = unproject * vec4(vAt * 2.0 - 1.0, 1.0, 1.0), at = exact > 0.5 ? texelFetch(own, ivec2(gl_FragCoord.xy), 0) : vec4(0.0);
  vec3 d = normalize(ortho > 0.5 ? -toWorld[2].xyz : mat3(toWorld) * (q.xyz / q.w));
  float n = float(textureSize(around, 0).x);
  gl_FragColor = vec4(at.a > 0.5 ? at.rgb : mapped > 0.5 ? textureLod(around, (octaPlace(d) * (n - 2.0) + 1.0) / n, 0.0).rgb : plain, distance_ > 0.0 ? distance_ : shown);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
