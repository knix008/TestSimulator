// The drawing of the land with WebGL 2. Sizes are in shares of the land's longer side, so that a
// yard and a continent are the same to the graphics card; z is up, x east, y north.
const LAND = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uniform sampler2D uH; uniform ivec2 uN; uniform vec2 uHalf; uniform float uUp, uInv; uniform mat4 uM;
const int P = PATCH_SIDE;
out vec2 vUv; out float vH; out vec3 vP;
void main() {
  // The land is laid out of equal squares; those at the far edges fold what hangs over.
  int across = (uN.x - 2) / P + 1;
  ivec2 c = min(ivec2(gl_VertexID % (P + 1), gl_VertexID / (P + 1)) + P * ivec2(gl_InstanceID % across, gl_InstanceID / across), uN - 1);
  vH = texelFetch(uH, c, 0).r;
  vUv = vec2(c) / vec2(uN - 1);
  vP = vec3((vUv.x * 2.0 - 1.0) * uHalf.x, (1.0 - vUv.y * 2.0) * uHalf.y, vH * uUp * uInv);
  gl_Position = uM * vec4(vP, 1.0);
}`;
/** Light that all things share: the sun with its shadow, the sky, the haze. */
const LIGHT = `
uniform vec3 uSun, uSunC, uSkyC, uGroundC, uHaze, uEye; uniform float uForce, uFog;
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }
vec3 lit(vec3 base, vec3 n, float sun, float open) {
  float d = max(dot(n, uSun), 0.0) * sun;
  vec3 sky = mix(uGroundC, uSkyC, n.z * 0.5 + 0.5) * open;
  vec3 l = uSunC * d + sky;
  return base * mix(vec3(1.0), l, uForce);
}
vec3 film(vec3 c, vec3 p) {
  float f = 1.0 - exp(-max(length(p - uEye) - 1.0, 0.0) * uFog);
  c = mix(c, uHaze, f);
  c = c / (1.0 + max(c - 0.8, 0.0));
  return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
}`;
const LAND_F = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
in vec2 vUv; in float vH; in vec3 vP; out vec4 o;
uniform sampler2D uMap, uGrad, uDark, uSky, uHeat, uRamp; uniform vec2 uTexel;
uniform float uUp, uSoft, uMode, uStep, uBold, uSeen, uMost, uLow, uHigh, uLines, uHasMap; uniform vec2 uGrid, uSize; uniform vec3 uGridC;
${LIGHT}
float line(float v, float w) { float d = fwidth(v); float f = abs(fract(v - 0.5) - 0.5) / max(d, 1e-7); return clamp(w - f + 0.5, 0.0, 1.0) * smoothstep(0.6, 0.25, d); }
void main() {
  vec2 at = vUv * (1.0 - uTexel) + uTexel * 0.5;
  vec2 g = texture(uGrad, at).rg;
  vec3 n = normalize(vec3(-g * uUp, 1.0));
  float sun = 1.0 - smoothstep(-uSoft, uSoft, texture(uDark, at).r);
  // The face itself may look away from the true sun although the raised one does not.
  float open = texture(uSky, at).r;
  vec3 c;
  float s = length(g);
  int mode = int(uMode + 0.5);
  if (mode == 0) c = uHasMap > 0.5 ? lin(texture(uMap, vUv).rgb) : vec3(0.55, 0.56, 0.52);
  else if (mode == 1) c = lin(texture(uRamp, vec2(clamp((vH - uLow) / max(uHigh - uLow, 1.0), 0.0, 1.0), 0.125)).rgb);
  else if (mode == 2) c = lin(texture(uRamp, vec2(clamp(degrees(atan(s)) / 60.0, 0.0, 1.0), 0.375)).rgb);
  else if (mode == 3) { float a = atan(-g.x, -g.y) / 6.2831853; c = s < 0.02 ? vec3(0.6) : 0.35 + 0.35 * cos(6.2831853 * (a - vec3(0.0, 0.3333, 0.6667))); }
  else if (mode == 4) c = lin(texture(uRamp, vec2(clamp(texture(uHeat, at).r / max(uMost, 0.001), 0.0, 1.0), 0.625)).rgb);
  else c = vec3(0.72, 0.70, 0.66);
  if (uSeen > 0.5) c = mix(c * 0.3, mix(c, vec3(0.15, 0.85, 0.3), 0.35), step(0.5, texture(uHeat, at).g));
  c = lit(c, n, sun, open);
  if (uLines > 0.5) {
    float a = line(vH / uStep, 0.1) * 0.6; float b = line(vH / uBold, 0.6) * 0.8;
    float dark = mode == 0 || mode == 4 ? 1.0 : 0.0;
    c = mix(c, mix(vec3(0.16, 0.07, 0.02), vec3(1.0, 0.93, 0.75), step(dot(c, vec3(0.33)), 0.12)), max(a, b) * (0.75 + 0.25 * dark));
  }
  if (uGrid.x > 0.0) {
    vec2 m = vP.xy * uSize.x;
    vec2 f = vec2(line(m.x / uGrid.x, 0.6), line(m.y / uGrid.x, 0.6)), k = vec2(line(m.x / uGrid.y, 1.0), line(m.y / uGrid.y, 1.0));
    c = mix(c, uGridC, max(max(f.x, f.y) * 0.35, max(k.x, k.y) * 0.7));
  }
  o = vec4(film(c, vP), 1.0);
}`;
/** The cut sides, like a piece of cake: soil above, rock below. */
const SIDE = `#version 300 es
precision highp float; layout(location=0) in vec3 a; layout(location=1) in vec3 n; uniform mat4 uM; uniform float uUp, uInv, uBase; out vec3 vP; out vec3 vN; out float vD; out float vW;
void main() { float top = a.z * uUp * uInv; vP = vec3(a.xy, n.z > 0.5 ? top : uBase); vD = top; vW = n.z; vN = vec3(n.xy, 0.0); gl_Position = uM * vec4(vP, 1.0); }`;
const SIDE_F = `#version 300 es
precision highp float; in vec3 vP; in vec3 vN; in float vD; out vec4 o; uniform float uSea; uniform float uDepth;
${LIGHT}
void main() {
  float d = vD - vP.z;
  float w = sin(vP.x * 37.0 + vP.y * 31.0) * 0.0012 + sin(vP.x * 91.0 - vP.y * 83.0) * 0.0006;
  float k = fract((vP.z + w) / uDepth * 4.5);
  vec3 rock = mix(vec3(0.36, 0.26, 0.19), vec3(0.47, 0.36, 0.26), smoothstep(0.1, 0.5, k) - smoothstep(0.6, 0.95, k));
  vec3 c = d < uDepth * 0.035 ? vec3(0.17, 0.12, 0.07) : rock;
  float l = 0.62 + 0.38 * max(dot(vN, normalize(vec3(0.5, -0.8, 0.3))), 0.0);
  float day = 0.25 + 0.75 * smoothstep(-0.1, 0.25, uSun.z);
  o = vec4(film(c * l * day, vP), 1.0);
}`;
const WATER = `#version 300 es
precision highp float; layout(location=0) in vec3 a; layout(location=1) in vec3 n; uniform mat4 uM; uniform float uSea, uBase; out vec3 vP; out vec3 vN; out vec2 vUv; uniform vec2 uHalf;
void main() { vP = vec3(a.xy, a.z > 0.5 ? uSea : uBase); vN = n; vUv = vec2(a.x / uHalf.x * 0.5 + 0.5, 0.5 - a.y / uHalf.y * 0.5); gl_Position = uM * vec4(vP, 1.0); }`;
const WATER_F = `#version 300 es
precision highp float; precision highp sampler2D; in vec3 vP; in vec3 vN; in vec2 vUv; out vec4 o; uniform sampler2D uH, uDark; uniform float uUp, uInv, uSea, uSoft, uBase, uShallow;
${LIGHT}
void main() {
  float h = texture(uH, vUv).r * uUp * uInv;
  float deep = uSea - h;
  if (vN.z > 0.5 ? deep < 0.0 : vP.z < h) discard;
  float k = 1.0 - exp(-deep * 130.0);
  // At the shore the ground shines through.
  float shore = vN.z > 0.5 ? smoothstep(0.0, uShallow * uUp * uInv, deep) : 1.0;
  vec3 v = normalize(uEye - vP);
  float sun = 1.0 - smoothstep(-uSoft, uSoft, texture(uDark, vUv).r);
  vec3 c = mix(vec3(0.05, 0.30, 0.36), vec3(0.01, 0.07, 0.16), k);
  c = lit(c, vec3(0.0, 0.0, 1.0), sun, 1.0);
  if (vN.z > 0.5) { vec3 r = reflect(-v, vec3(0.0, 0.0, 1.0)); float s = pow(max(dot(r, uSun), 0.0), 220.0); c += uSunC * s * 0.5 * sun * uForce; c = mix(c, uSkyC * 0.55, pow(1.0 - max(v.z, 0.0), 4.0) * 0.6); }
  o = vec4(film(c, vP), (vN.z > 0.5 ? mix(0.45, 0.88, k) : 0.55) * shore);
}`;
const TOWN = `#version 300 es
precision highp float; layout(location=0) in vec4 a; layout(location=1) in vec3 b; layout(location=2) in vec4 c; uniform mat4 uM; uniform float uUp, uInv, uScale; uniform vec2 uHalf;
out vec3 vP; out vec3 vN; out float vA; out vec2 vUv, vMap; out float vU; flat out vec3 vC, vS;
void main() {
  vP = vec3(a.xy * uInv, (a.z * uUp + a.w) * uInv);
  vN = b.xy == vec2(0.0) ? vec3(0.0, 0.0, 1.0) : vec3(b.xy, sqrt(max(0.0, 1.0 - dot(b.xy, b.xy))));
  vA = a.w; vU = c.x; vS = c.yzw;
  // A wall asks for the shadow a step before it, where no house stands.
  vec2 p = (a.xy + b.xy * uScale) * uInv;
  vUv = vec2(p.x / uHalf.x * 0.5 + 0.5, 0.5 - p.y / uHalf.y * 0.5);
  vMap = vec2(a.x * uInv / uHalf.x * 0.5 + 0.5, 0.5 - a.y * uInv / uHalf.y * 0.5);
  vC = vec3(floor(b.z / 65536.0), mod(floor(b.z / 256.0), 256.0), mod(b.z, 256.0)) / 255.0;
  gl_Position = uM * vec4(vP, 1.0);
}`;
/** Roofs wear the photo from above. No map has pictures of walls: storeys and windows are drawn to fit
 *  the size of each wall. All edges are averaged over the pixel, so that nothing flickers from afar. */
const TOWN_F = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; in vec3 vP; in vec3 vN; in float vA; in vec2 vUv, vMap; in float vU; flat in vec3 vC, vS; out vec4 o;
uniform sampler2D uDark, uMap; uniform float uSoft, uNight, uSkin, uPhoto;
${LIGHT}
float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1097)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.13); }
float part(float x, float a, float b) { return floor(x) * (b - a) + clamp(fract(x) - a, 0.0, b - a); }
/** How much of a pixel, w wide, lies between a and b of each whole step of x. */
float bars(float x, float a, float b, float w) { w = max(w, 0.0005); return clamp((part(x + w * 0.5, a, b) - part(x - w * 0.5, a, b)) / w, 0.0, 1.0); }
vec3 pick(int kind, float r) {
  int i = int(r * 6.0);
  if (kind == 0) return vec3[6](vec3(.74, .52, .40), vec3(.90, .85, .74), vec3(.93, .92, .89), vec3(.74, .72, .68), vec3(.84, .70, .52), vec3(.66, .44, .36))[i];
  if (kind == 1) return vec3[6](vec3(.70, .47, .37), vec3(.88, .82, .71), vec3(.80, .78, .74), vec3(.64, .60, .56), vec3(.90, .88, .84), vec3(.77, .62, .48))[i];
  if (kind == 2) return vec3[6](vec3(.91, .88, .82), vec3(.86, .80, .70), vec3(.80, .83, .85), vec3(.90, .81, .70), vec3(.84, .86, .82), vec3(.78, .72, .67))[i];
  if (kind == 3) return vec3[6](vec3(.74, .76, .78), vec3(.70, .63, .56), vec3(.60, .64, .68), vec3(.84, .78, .69), vec3(.52, .55, .59), vec3(.80, .80, .78))[i];
  if (kind == 4) return vec3[6](vec3(.38, .53, .64), vec3(.30, .43, .54), vec3(.42, .57, .59), vec3(.25, .33, .42), vec3(.50, .61, .68), vec3(.36, .46, .48))[i];
  return vec3[6](vec3(.80, .81, .81), vec3(.68, .72, .76), vec3(.86, .83, .76), vec3(.62, .64, .65), vec3(.76, .70, .62), vec3(.88, .88, .87))[i];
}
void main() {
  float sun = 1.0 - smoothstep(-uSoft, uSoft, texture(uDark, vUv).r - vA);
  bool roof = vS.x < -0.5; vec3 n = normalize(vN); float top = vS.y;
  // The inside of a parapet looks the other way; what hangs in the air is seen from below.
  if (!roof && dot(n, uEye - vP) < 0.0) n.xy = -n.xy;
  if (vS.x < -5.5) {
    // Bridges, walls, masts: plain things; a deck wears the photo, a lamp burns at night.
    if (vS.x > -6.5 && dot(n, uEye - vP) < 0.0) n = -n;
    if (vS.x < -8.5) {
      // A fence is mostly holes: bars close by, from afar a veil.
      float w = max(fwidth(vU), 0.001), k = max(bars(vU / 0.16, 0.0, 0.2, w / 0.16), max(bars(vU / 2.5, 0.0, 0.03, w / 2.5), smoothstep(0.12, 0.08, abs(fract(vA / 1.3) - 0.5) * 1.3)));
      if (k < fract(52.9829 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711, 0.00584)))) * 0.98 + 0.01) discard;
    }
    vec3 c = lin(vC); if (vS.x < -6.5 && vS.x > -7.5 && uPhoto > 0.5 && uSkin > 0.5) c = mix(c, lin(texture(uMap, vMap).rgb), 0.6);
    c = lit(c, n, sun, 1.0); if (vS.x < -7.5 && vS.x > -8.5) c += vec3(1.0, 0.72, 0.38) * uNight * 2.0;
    o = vec4(film(c, vP), 1.0); return;
  }
  float own = mod(vS.z, 10.0); int kind = int(own); float r = fract(own) / 0.99;
  float open = roof ? 1.0 : 0.55 + 0.45 * clamp(vA / 25.0, 0.0, 1.0);
  if (uSkin < 0.5) { o = vec4(film(lit(lin(vC) * (roof ? 1.0 : 0.85), n, sun, open), vP), 1.0); return; }
  float grey0 = dot(vC, vec3(0.3, 0.6, 0.1)); vec3 wall = lin(vS.z > 19.5 ? vC : vS.z > 9.5 ? mix(vec3(grey0), vC, 0.55) : pick(kind, fract(r * 7.31)) * (0.92 + 0.14 * fract(r * 23.7)));
  if (kind == 6) { o = vec4(film(lit(wall, n, sun, open), vP), 1.0); return; }
  if (roof) {
    int code = int(-vS.x + 0.5); bool own0 = code == 3 || code == 4, pitched = code == 2 || code == 4; float r1 = fract(r * 17.3);
    if (code == 5) { o = vec4(film(lit(wall * 0.45, n, 0.0, 0.5), vP), 1.0); return; }
    // Courses of tiles run across the slope.
    float w = max(fwidth(vU), 0.001); float course = pitched ? 1.0 - 0.16 * bars(vU / 0.42, 0.0, 0.34, w / 0.42) : 1.0;
    vec3 tile = vec3[6](vec3(.44, .24, .18), vec3(.30, .31, .34), vec3(.36, .27, .22), vec3(.25, .28, .33), vec3(.52, .32, .23), vec3(.38, .38, .38))[int(r1 * 6.0)];
    if (own0 || kind == 6) { o = vec4(film(lit(lin(vC) * course, n, sun, open), vP), 1.0); return; }
    vec3 flatRoof = mix(lin(vec3(0.62, 0.61, 0.58)), wall, 0.35) * (0.8 + 0.3 * fract(r * 41.3));
    if (pitched) flatRoof = lin(tile) * (0.85 + 0.3 * r);
    vec3 c = flatRoof;
    if (uPhoto > 0.5 && vS.z < 19.5) {
      // From above a tower leans over its neighbours: its roof in the photo is somebody else's. Of it only the tone is taken.
      vec3 tone = textureLod(uMap, vMap, 5.0).rgb; float lean = smoothstep(18.0, 50.0, top);
      c = mix(lin(texture(uMap, vMap).rgb) * 1.12 + 0.01, mix(flatRoof, lin(tone), 0.35), lean);
    }
    c *= course * (1.0 + 0.05 * (hash(floor(vMap * 4096.0)) - 0.5));
    o = vec4(film(lit(c, n, sun, open), vP), 1.0); return;
  }
  float len = vS.x;
  // Storeys and bays come out even on every wall.
  float high = kind == 5 ? 6.0 : kind == 2 ? 2.9 : kind > 2 ? 3.9 : 3.1; float broad = kind == 5 ? 7.0 : kind == 4 ? 1.7 : kind == 3 ? 2.9 : kind == 2 ? 3.6 : 3.0;
  float floors = max(1.0, floor(top / high + 0.5)), bays = max(1.0, floor(len / broad + 0.5));
  float y = (top - vA) / top * floors, x = vU / max(len, 0.01) * bays;
  float wx = fwidth(x) * 0.8, wy = fwidth(y) * 0.8;
  float near = smoothstep(1.2, 0.35, max(wx, wy)); vec2 cell = floor(vec2(x, y)) + floor(own * 977.0);
  float a = mix(0.5, hash(cell), near), b = mix(0.5, hash(cell + 51.7), near);
  float ground = (kind == 1 || kind == 3 || kind == 4) && floors > 1.5 ? smoothstep(-0.5 * wy, 0.5 * wy, y - floors + 1.0) : 0.0;
  float glass; vec3 c = wall;
  float ends = smoothstep(0.9, 0.5, min(vU, len - vU)) * step(6.0, len);
  if (kind == 4) {
    // A curtain of glass: thin posts, a band at each floor, darker storeys for machines.
    glass = bars(x, 0.05, 0.95, wx) * bars(y, 0.16, 1.0, wy);
    c = wall * 1.5 + 0.06; float plant = step(hash(vec2(floor(y / 14.0), own * 91.0)), 0.5) * bars(y / 14.0, 0.0, 0.085, wy / 14.0) * step(14.0, floors); glass *= 1.0 - plant; c *= 1.0 - 0.55 * plant;
  } else if (kind == 3) {
    glass = (r > 0.5 ? 1.0 : bars(x, 0.14, 0.86, wx)) * bars(y, 0.30, 0.86, wy) * (1.0 - ends);
    c *= 1.0 - 0.10 * bars(x / 4.0, 0.0, 0.06, wx / 4.0);
  } else if (kind == 2) {
    // Flats: every second bay a balcony, in shade behind its slab.
    float balcony = bars(x * 0.5, 0.5, 1.0, wx * 0.5);
    glass = mix(bars(x, 0.26, 0.74, wx) * bars(y, 0.30, 0.72, wy), bars(x, 0.06, 0.94, wx) * bars(y, 0.20, 0.64, wy), balcony) * (1.0 - ends);
    c *= 1.0 - 0.16 * balcony; c = mix(c, c * 1.22, bars(y, 0.88, 1.0, wy) * balcony);
  } else if (kind == 5) { glass = bars(x, 0.10, 0.90, wx) * bars(y, 0.22, 0.48, wy); c *= 0.93 + 0.07 * bars(vU * 0.8, 0.0, 0.5, fwidth(vU) * 0.8); }
  else glass = bars(x, 0.30, 0.72, wx) * bars(y, 0.30, 0.74, wy);
  // A gable above the eaves is plain.
  if (len < 1.5) glass = 0.0;
  glass *= 1.0 - step(top + 0.02, vA);
  // Shop windows and entrances below; a border under the roof.
  glass = mix(glass, bars(x * 0.5, 0.06, 0.94, wx * 0.5) * step(2.5, len), ground);
  float rim = (1.0 - smoothstep(0.7, 1.1, top - vA)) * step(7.0, top); glass *= 1.0 - rim; c = mix(c, c * 1.12, rim);
  c *= 0.95 + 0.08 * hash(floor(vec2(vU, vA) * 0.45) + own) * near;
  c *= 1.0 - 0.18 * smoothstep(3.0, 0.0, vA);
  c = lit(c, n, sun, open);
  // Panes: dark rooms behind a picture of the sky, and the sun in some of them.
  vec3 v = normalize(uEye - vP), h = reflect(-v, n); float f = 0.10 + 0.72 * pow(1.0 - max(dot(v, n), 0.0), 3.0); if (kind == 4) f = 0.16 + 0.62 * f;
  vec3 sky = mix(uGroundC, mix(uSkyC * 1.35, uSkyC, clamp(h.z, 0.0, 1.0)), smoothstep(-0.12, 0.10, h.z + (a - 0.5) * 0.10));
  // The sky in a pane is greyer than the sky, and each tower has glass of its own.
  float grey = dot(sky, vec3(0.3, 0.5, 0.2)); sky = mix(vec3(grey), sky, 0.45) * (kind == 4 ? mix(vec3(0.82), mix(vec3(0.80, 0.95, 0.96), vec3(1.02, 0.92, 0.78), fract(own * 37.0)), 0.8) * (0.62 + 0.5 * fract(own * 53.0)) : vec3(0.9));
  vec3 room = (kind == 4 ? wall * 0.34 : vec3(0.030, 0.036, 0.044)) * (0.55 + 0.9 * a) * (uSkyC * open + uSunC * max(dot(n, uSun), 0.0) * sun * 0.7);
  vec3 pane = mix(room, sky, f) + uSunC * pow(max(dot(h, uSun), 0.0), 90.0) * sun * (0.4 + a);
  // Lights go on one by one.
  float much = (kind == 4 ? 0.30 : 0.42) * (0.6 + 0.8 * fract(own * 71.0)); float lamp = uNight * mix(much * 0.8, step(1.0 - much * uNight, b), near);
  pane += mix(vec3(1.0, 0.66, 0.30), vec3(0.98, 0.94, 0.86), kind > 2 ? 0.5 * a : 0.1 * a) * lamp * (0.45 + 0.4 * a);
  c = mix(c, pane, glass);
  o = vec4(film(c, vP), 1.0);
}`;
/** One tree for all: a trunk and a crown of six sides, drawn where each one stands. `a`: angle in
 *  sixths, level (0…3 of the crown, 4 and 5 of the trunk). */
const TREE = `#version 300 es
precision highp float; layout(location=0) in vec2 a; layout(location=1) in vec4 b; layout(location=2) in vec3 c; uniform mat4 uM; uniform float uUp, uInv; uniform vec2 uHalf;
out vec3 vP; out vec3 vN; out float vA; out vec2 vUv, vMap; flat out vec3 vT; out vec3 vL;
void main() {
  int l = int(a.y + 0.5), kind = int(c.y + 0.5); float w = (a.x + c.z * 6.0) * 1.0471976; vec2 d = vec2(cos(w), sin(w));
  // How high and how wide each ring is: leaves, needles, a bush.
  vec2 s = kind == 1 ? vec2[4](vec2(0.14, 0.0), vec2(0.17, 1.0), vec2(0.55, 0.52), vec2(1.0, 0.0))[min(l, 3)] : kind == 2 ? vec2[4](vec2(0.0, 0.6), vec2(0.35, 1.0), vec2(0.8, 0.75), vec2(1.0, 0.0))[min(l, 3)] : vec2[4](vec2(0.24, 0.15), vec2(0.45, 1.0), vec2(0.80, 0.78), vec2(1.0, 0.0))[min(l, 3)];
  float r = c.x * s.y, z = b.w * s.x; vec3 n = normalize(vec3(d * (kind == 1 ? 1.0 : s.y + 0.1), kind == 1 ? 0.35 : float(l) * 1.1 - 1.5));
  if (l > 3) { r = b.w * 0.022; z = l == 4 ? 0.0 : b.w * 0.34; n = vec3(d, 0.0); }
  // No two crowns are the same.
  else r *= 0.86 + 0.28 * fract(sin(a.x * 12.9 + a.y * 78.2 + c.z * 437.0) * 4375.5);
  vL = vec3(d * r, z); vP = vec3((b.xy + d * r) * uInv, (b.z * uUp + z) * uInv); vN = n; vA = z; vT = vec3(l > 3 ? 3.0 : c.y, c.z, c.x);
  vec2 p = b.xy * uInv; vUv = vec2(p.x / uHalf.x * 0.5 + 0.5, 0.5 - p.y / uHalf.y * 0.5); vMap = vUv;
  gl_Position = uM * vec4(vP, 1.0);
}`;
const TREE_F = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; in vec3 vP; in vec3 vN; in float vA; in vec2 vUv, vMap; flat in vec3 vT; in vec3 vL; out vec4 o;
uniform sampler2D uDark, uMap; uniform float uSoft, uPhoto;
${LIGHT}
float hash(vec3 p) { p = fract(p * vec3(0.1031, 0.1097, 0.0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z * 7.13); }
float puff(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y), mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
void main() {
  float sun = 1.0 - smoothstep(-uSoft, uSoft, texture(uDark, vUv).r - vA - 1.0);
  vec3 n = normalize(vN); float r = vT.y;
  if (vT.x > 2.5) { o = vec4(film(lit(vec3(0.085, 0.06, 0.04), n, sun * 0.6, 0.6), vP), 1.0); return; }
  vec3 c = vT.x > 0.5 && vT.x < 1.5 ? mix(vec3(0.030, 0.075, 0.032), vec3(0.055, 0.105, 0.040), r) : mix(vec3(0.055, 0.125, 0.030), vec3(0.125, 0.185, 0.048), r);
  // In the photo the trees have the green of their place and season.
  if (uPhoto > 0.5) { vec3 t = pow(textureLod(uMap, vMap, 2.0).rgb, vec3(2.2)); float g = dot(t, vec3(0.3, 0.6, 0.1)); c = mix(c, t * 0.09 / max(g, 0.03), 0.3 * step(max(t.r, t.b) * 0.9, t.g)); }
  // Clumps of leaves, as far as they are larger than a pixel.
  vec3 q = vL * 1.6 + r * 91.0; float w = length(fwidth(vL)) * 1.6; float f = mix(puff(q), 0.5, smoothstep(0.5, 1.6, w)) * 0.65 + mix(puff(q * 2.7), 0.5, smoothstep(0.2, 0.6, w)) * 0.35;
  n = normalize(n + (f - 0.5) * vec3(0.9, -0.7, 0.9)); c *= (0.45 + 1.1 * f) * (0.78 + 0.44 * fract(r * 57.3));
  o = vec4(film(lit(c, n, sun * 0.85 + 0.0, 0.62 + 0.38 * clamp(n.z + 0.3, 0.0, 1.0)), vP), 1.0);
}`;
/** Lines of an even width on the screen: one box for each piece. */
const LINE = `#version 300 es
precision highp float; layout(location=0) in vec3 a; layout(location=1) in vec3 b; layout(location=2) in vec4 c; uniform mat4 uM; uniform float uUp, uInv, uFree, uLift, uWide; uniform vec2 uPx; out vec4 vC;
void main() {
  vec3 s = uFree > 0.5 ? vec3(1.0) : vec3(1.0, 1.0, uUp * uInv);
  vec4 p = uM * vec4(a * s + vec3(0.0, 0.0, uLift), 1.0), q = uM * vec4(b * s + vec3(0.0, 0.0, uLift), 1.0);
  float e = 0.0005;
  if (p.w < e && q.w < e) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (p.w < e) p = mix(p, q, (e - p.w) / (q.w - p.w)); else if (q.w < e) q = mix(q, p, (e - q.w) / (p.w - q.w));
  vec2 d = (q.xy / q.w - p.xy / p.w) * uPx; d = length(d) < 1e-4 ? vec2(1.0, 0.0) : normalize(d);
  vec2 n = vec2(-d.y, d.x); int k = gl_VertexID;
  vec4 v = k < 2 ? p : q;
  v.xy += (n * (k % 2 == 0 ? 1.0 : -1.0) + d * (k < 2 ? -0.5 : 0.5)) * uWide / uPx * v.w;
  v.z -= 0.0012 * v.w * (1.0 - uFree);
  gl_Position = v; vC = c;
}`;
const LINE_F = `#version 300 es
precision mediump float; in vec4 vC; out vec4 o; void main() { o = vC; }`;
const SKY = `#version 300 es
precision highp float; out vec2 v; void main() { v = vec2(gl_VertexID % 2, gl_VertexID / 2) * 4.0 - 1.0; gl_Position = vec4(v, 0.99999, 1.0); }`;
const SKY_F = `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform mat4 uBack; uniform vec3 uEye, uSun, uTop, uRim, uGlow; uniform float uStars;
float h(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
void main() {
  vec4 q = uBack * vec4(v, 1.0, 1.0); vec3 d = normalize(q.xyz / q.w - uEye);
  float u = d.z; vec3 c = mix(uRim, uTop, pow(clamp(u, 0.0, 1.0), 0.45));
  float a = max(dot(d, uSun), 0.0);
  c += uGlow * (pow(a, 6.0) * 0.28 + pow(a, 60.0) * 0.35) * smoothstep(-0.25, 0.05, uSun.z);
  if (uSun.z > -0.02) c = mix(c, vec3(1.0, 0.97, 0.85), smoothstep(0.99955, 0.99985, a));
  if (u < 0.0) c = mix(c, mix(uRim, vec3(dot(uRim, vec3(0.3333))), 0.6) * vec3(0.80, 0.86, 0.94), smoothstep(0.0, -0.35, u));
  if (uStars > 0.0 && u > 0.0) { vec3 k = floor(d * 170.0); c += step(0.9975, h(k)) * uStars * (0.4 + 0.6 * h(k + 7.0)); }
  c += (h(vec3(gl_FragCoord.xy, 1.0)) - 0.5) / 255.0;
  o = vec4(c, 1.0);
}`;

/** Colours for heights, slopes and hours, from left to right. */
const RAMPS = [
  ['#2f6b3c', '#5f9a4b', '#a5bf63', '#e3d68a', '#d3a763', '#a8774b', '#8b6a5a', '#b9b1ad', '#ffffff'],
  ['#3f9b53', '#a5cf5b', '#f6e25a', '#f59b36', '#dd4a2c', '#96203a', '#4b1545'],
  ['#24306e', '#3a5fb0', '#4ea7c4', '#8ccf8c', '#f2e04e', '#f59a2e', '#e2472b'],
];
export const rampCss = (i) => `linear-gradient(90deg, ${RAMPS[i].join(', ')})`;
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

// ───────────── matrices, columns first
export const mul = (a, b) => { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
export function look(eye, at, up) { const z = unit(sub(eye, at)); const x = unit(cross(up, z)); const y = cross(z, x); return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]); }
export function lens(fov, aspect, near, far) { const f = 1 / Math.tan(fov * Math.PI / 360); return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]); }
export function inverse(m) {
  const o = new Float64Array(16); const a = Array.from(m);
  const b = [a[0] * a[5] - a[1] * a[4], a[0] * a[6] - a[2] * a[4], a[0] * a[7] - a[3] * a[4], a[1] * a[6] - a[2] * a[5], a[1] * a[7] - a[3] * a[5], a[2] * a[7] - a[3] * a[6], a[8] * a[13] - a[9] * a[12], a[8] * a[14] - a[10] * a[12], a[8] * a[15] - a[11] * a[12], a[9] * a[14] - a[10] * a[13], a[9] * a[15] - a[11] * a[13], a[10] * a[15] - a[11] * a[14]];
  const d = b[0] * b[11] - b[1] * b[10] + b[2] * b[9] + b[3] * b[8] - b[4] * b[7] + b[5] * b[6];
  const r = [a[5] * b[11] - a[6] * b[10] + a[7] * b[9], a[2] * b[10] - a[1] * b[11] - a[3] * b[9], a[13] * b[5] - a[14] * b[4] + a[15] * b[3], a[10] * b[4] - a[9] * b[5] - a[11] * b[3], a[6] * b[8] - a[4] * b[11] - a[7] * b[7], a[0] * b[11] - a[2] * b[8] + a[3] * b[7], a[14] * b[2] - a[12] * b[5] - a[15] * b[1], a[8] * b[5] - a[10] * b[2] + a[11] * b[1], a[4] * b[10] - a[5] * b[8] + a[7] * b[6], a[1] * b[8] - a[0] * b[10] - a[3] * b[6], a[12] * b[4] - a[13] * b[2] + a[15] * b[0], a[9] * b[2] - a[8] * b[4] - a[11] * b[0], a[5] * b[7] - a[4] * b[9] - a[6] * b[6], a[0] * b[9] - a[1] * b[7] + a[2] * b[6], a[13] * b[1] - a[12] * b[3] - a[14] * b[0], a[8] * b[3] - a[9] * b[1] + a[10] * b[0]];
  for (let i = 0; i < 16; i++) o[i] = r[i] / d;
  return o;
}
export const apply = (m, [x, y, z]) => { const w = m[3] * x + m[7] * y + m[11] * z + m[15]; return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w, (m[1] * x + m[5] * y + m[9] * z + m[13]) / w, (m[2] * x + m[6] * y + m[10] * z + m[14]) / w, w]; };

/** Steps of one square of the land, and numbers that go to the card at once (6 MB). */
const PATCH = 128;
const PIECE = 1.5 * 2 ** 20;
export class Painter {
  constructor(canvas) {
    const g = this.g = canvas.getContext('webgl2', { antialias: true, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    if (!g) throw new Error('WebGL 2 is missing');
    this.canvas = canvas;
    // Shares of heights between two points need this; without it the nearest one serves.
    this.smooth = Boolean(g.getExtension('OES_texture_float_linear'));
    this.fine = g.getExtension('EXT_texture_filter_anisotropic');
    this.most = g.getParameter(g.MAX_TEXTURE_SIZE);
    this.p = { land: this.program(LAND.replace('PATCH_SIDE', PATCH), LAND_F), side: this.program(SIDE, SIDE_F), water: this.program(WATER, WATER_F), town: this.program(TOWN, TOWN_F), tree: this.program(TREE, TREE_F), line: this.program(LINE, LINE_F), sky: this.program(SKY, SKY_F) };
    this.t = {};
    this.empty = g.createVertexArray();
    this.lines = new Map();
    this.ramp();
    this.put('map', 1, 1, g.RGBA8, g.RGBA, g.UNSIGNED_BYTE, new Uint8Array([140, 142, 132, 255]), g.LINEAR);
    this.put('heat', 1, 1, g.RG16F, g.RG, g.FLOAT, new Float32Array([0, 1]), g.LINEAR);
    this.hasMap = false;
  }
  program(v, f) {
    const g = this.g;
    const p = g.createProgram();
    for (const [kind, text] of [[g.VERTEX_SHADER, v], [g.FRAGMENT_SHADER, f]]) {
      const s = g.createShader(kind);
      g.shaderSource(s, text); g.compileShader(s);
      if (!g.getShaderParameter(s, g.COMPILE_STATUS) && !g.isContextLost()) throw new Error(g.getShaderInfoLog(s));
      g.attachShader(p, s);
    }
    g.linkProgram(p);
    if (!g.getProgramParameter(p, g.LINK_STATUS) && !g.isContextLost()) throw new Error(g.getProgramInfoLog(p));
    const u = {};
    for (let i = g.getProgramParameter(p, g.ACTIVE_UNIFORMS) ?? 0; i--;) { const a = g.getActiveUniform(p, i); u[a.name] = [g.getUniformLocation(p, a.name), a.type]; }
    return { p, u };
  }
  put(name, w, h, inner, format, type, data, filter, mips = false) {
    const g = this.g;
    const t = this.t[name] ??= g.createTexture();
    g.bindTexture(g.TEXTURE_2D, t);
    g.pixelStorei(g.UNPACK_ALIGNMENT, 1);
    g.texImage2D(g.TEXTURE_2D, 0, inner, w, h, 0, format, type, data);
    if (mips) { g.generateMipmap(g.TEXTURE_2D); if (this.fine) g.texParameterf(g.TEXTURE_2D, this.fine.TEXTURE_MAX_ANISOTROPY_EXT, 8); }
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, mips ? g.LINEAR_MIPMAP_LINEAR : filter);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, filter);
    for (const s of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, s, g.CLAMP_TO_EDGE);
  }
  ramp() {
    const d = new Uint8Array(256 * 4 * 4);
    RAMPS.forEach((r, k) => { const c = r.map(hex); for (let i = 0; i < 256; i++) { const f = i / 255 * (c.length - 1); const a = Math.min(c.length - 2, Math.floor(f)); for (let j = 0; j < 3; j++) d[(k * 256 + i) * 4 + j] = c[a][j] + (c[a + 1][j] - c[a][j]) * (f - a); d[(k * 256 + i) * 4 + 3] = 255; } });
    this.put('ramp', 256, 4, this.g.RGBA8, this.g.RGBA, this.g.UNSIGNED_BYTE, d, this.g.LINEAR);
  }

  heights(nx, ny, z) { const g = this.g; this.put('h', nx, ny, g.R32F, g.RED, g.FLOAT, z, this.smooth ? g.LINEAR : g.NEAREST); }
  /** A new land. `slopes`: rise to the east and to the north for each point. */
  land({ nx, ny, z, slopes, w, h }) {
    const g = this.g;
    this.n = [nx, ny];
    this.size = Math.max(w, h);
    this.half = [w / this.size / 2, h / this.size / 2];
    this.heights(nx, ny, z);
    this.put('grad', nx, ny, g.RG16F, g.RG, g.FLOAT, slopes, g.LINEAR);
    this.put('dark', nx, ny, g.R16F, g.RED, g.FLOAT, new Float32Array(nx * ny).fill(-100), g.LINEAR);
    this.put('sky', 1, 1, g.R8, g.RED, g.UNSIGNED_BYTE, new Uint8Array([255]), g.LINEAR);
    this.put('heat', 1, 1, g.RG16F, g.RG, g.FLOAT, new Float32Array([0, 1]), g.LINEAR);
    this.patches = (Math.floor((nx - 2) / PATCH) + 1) * (Math.floor((ny - 2) / PATCH) + 1);
    if (!this.corners) {
      const ix = new Uint16Array(PATCH * PATCH * 6); const r = PATCH + 1;
      let k = 0;
      for (let j = 0; j < PATCH; j++) for (let i = 0; i < PATCH; i++) { const a = j * r + i; ix[k++] = a; ix[k++] = a + r; ix[k++] = a + r + 1; ix[k++] = a; ix[k++] = a + r + 1; ix[k++] = a + 1; }
      this.landVao ??= g.createVertexArray();
      g.bindVertexArray(this.landVao);
      this.landIx ??= g.createBuffer();
      g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, this.landIx);
      g.bufferData(g.ELEMENT_ARRAY_BUFFER, ix, g.STATIC_DRAW);
      g.bindVertexArray(null);
      this.corners = ix.length;
    }
    const [a, b] = this.half;
    const x = (i) => (i / (nx - 1) * 2 - 1) * a; const y = (j) => (1 - j / (ny - 1) * 2) * b;
    const side = [];
    const wall = (count, at, n) => { for (let i = 0; i < count - 1; i++) { const [p, q] = [at(i), at(i + 1)]; for (const [v, t] of [[p, 1], [q, 1], [q, 0], [p, 1], [q, 0], [p, 0]]) side.push(...v, ...n, t); } };
    wall(nx, (i) => [x(i), y(0), z[i]], [0, 1]); wall(nx, (i) => [x(i), y(ny - 1), z[(ny - 1) * nx + i]], [0, -1]);
    wall(ny, (j) => [x(0), y(j), z[j * nx]], [-1, 0]); wall(ny, (j) => [x(nx - 1), y(j), z[j * nx + nx - 1]], [1, 0]);
    this.sideN = this.buffer('side', new Float32Array(side), [3, 3]) / 6;
    const q = [[-a, -b], [a, -b], [a, b], [-a, b]];
    const sea = [];
    for (const i of [0, 1, 2, 0, 2, 3]) sea.push(...q[i], 1, 0, 0, 1);
    for (let i = 0; i < 4; i++) { const [p, r] = [q[i], q[(i + 1) % 4]]; const n = [[0, -1], [1, 0], [0, 1], [-1, 0]][i]; for (const [v, t] of [[p, 1], [r, 1], [r, 0], [p, 1], [r, 0], [p, 0]]) sea.push(...v, t, ...n, 0); }
    this.seaN = this.buffer('sea', new Float32Array(sea), [3, 3]) / 6;
    this.townN = 0; this.treeN = 0;
  }
  /** Numbers for a vertex array, `parts` wide each. Answers how many there are. */
  buffer(name, data, parts, each = 0, index = null) {
    const g = this.g;
    const o = this[`${name}Vao`] ??= g.createVertexArray();
    const b = this[`${name}Buf`] ??= g.createBuffer();
    g.bindVertexArray(o);
    g.bindBuffer(g.ARRAY_BUFFER, b);
    g.bufferData(g.ARRAY_BUFFER, data, g.STATIC_DRAW);
    const stride = parts.reduce((a, v) => a + v, 0) * 4;
    let at = 0;
    parts.forEach((n, i) => { g.enableVertexAttribArray(i); g.vertexAttribPointer(i, n, g.FLOAT, false, stride, at); g.vertexAttribDivisor(i, each); at += n * 4; });
    if (index) { const x = this[`${name}Ix`] ??= g.createBuffer(); g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, x); g.bufferData(g.ELEMENT_ARRAY_BUFFER, index, g.STATIC_DRAW); }
    g.bindVertexArray(null);
    return data.length;
  }
  map(picture) { const g = this.g; if (!picture) { this.hasMap = false; return; } this.hasMap = true; g.bindTexture(g.TEXTURE_2D, this.t.map); this.put('map', picture.width, picture.height, g.RGBA8, g.RGBA, g.UNSIGNED_BYTE, picture, g.LINEAR, true); }
  dark(d) { const g = this.g; this.put('dark', ...this.n, g.R16F, g.RED, g.FLOAT, d, g.LINEAR); }
  open(w, h, d) { const g = this.g; this.put('sky', w, h, g.R8, g.RED, g.UNSIGNED_BYTE, d, g.LINEAR); }
  /** Hours or energy, and what is seen from a place (0…255). */
  heat(hours, seen) {
    const g = this.g;
    if (!hours && !seen) { this.put('heat', 1, 1, g.RG16F, g.RG, g.FLOAT, new Float32Array([0, 1]), g.LINEAR); return; }
    const n = this.n[0] * this.n[1];
    const d = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { d[i * 2] = hours ? hours[i] : 0; d[i * 2 + 1] = seen ? seen[i] / 255 : 1; }
    this.put('heat', ...this.n, g.RG16F, g.RG, g.FLOAT, d, g.LINEAR);
  }
  /** The houses. A big city is a hundred megabytes: it goes to the graphics card in pieces, some with
   *  each picture, while the houses from before still stand. `still`: whether they are wanted. */
  async town(v, ix, still = () => true) {
    if (!ix.length) { this.townN = 0; return; }
    const g = this.g; const made = [g.createBuffer(), g.createBuffer()];
    g.bindVertexArray(null);
    for (const [buffer, data] of [[made[0], v], [made[1], ix]]) {
      // Filled as a plain buffer; an index buffer may not change its kind later.
      const kind = data === ix ? g.ELEMENT_ARRAY_BUFFER : g.ARRAY_BUFFER;
      g.bindBuffer(kind, buffer); g.bufferData(kind, data.byteLength, g.STATIC_DRAW);
      for (let at = 0; at < data.length; at += PIECE) {
        g.bindVertexArray(null); g.bindBuffer(kind, buffer);
        g.bufferSubData(kind, at * 4, data, at, Math.min(PIECE, data.length - at));
        if (data.length > PIECE) await new Promise((go) => { const t = setTimeout(go, 50); requestAnimationFrame(() => { clearTimeout(t); setTimeout(go); }); });
        if (!still()) { for (const b of made) g.deleteBuffer(b); return; }
      }
    }
    const vao = g.createVertexArray();
    g.bindVertexArray(vao); g.bindBuffer(g.ARRAY_BUFFER, made[0]);
    [4, 3, 4].reduce((at, n, i) => { g.enableVertexAttribArray(i); g.vertexAttribPointer(i, n, g.FLOAT, false, 44, at); return at + n * 4; }, 0);
    g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, made[1]); g.bindVertexArray(null);
    for (const b of this.townBufs ?? []) g.deleteBuffer(b);
    if (this.townVao) g.deleteVertexArray(this.townVao);
    Object.assign(this, { townVao: vao, townBufs: made, townN: ix.length });
  }
  /** Trees: seven numbers for each (things.rs). */
  trees(v) {
    const g = this.g; this.treeN = v.length / 7; if (!this.treeN) return;
    this.treeVao ??= g.createVertexArray(); this.treeBufs ??= [g.createBuffer(), g.createBuffer()];
    const ring = (i, l, m) => [i, l, i + 1, l, i + 1, m, i, l, i + 1, m, i, m]; const t = [];
    for (let i = 0; i < 6; i++) { t.push(...ring(i, 0, 1), ...ring(i, 1, 2), i, 2, i + 1, 2, i, 3); if (i % 2) t.push(i - 1, 4, i + 1, 4, i + 1, 5, i - 1, 4, i + 1, 5, i - 1, 5); }
    this.treeV = t.length / 2;
    g.bindVertexArray(this.treeVao);
    g.bindBuffer(g.ARRAY_BUFFER, this.treeBufs[0]); g.bufferData(g.ARRAY_BUFFER, new Float32Array(t), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 8, 0);
    g.bindBuffer(g.ARRAY_BUFFER, this.treeBufs[1]); g.bufferData(g.ARRAY_BUFFER, v, g.STATIC_DRAW);
    for (const [i, n, at] of [[1, 4, 0], [2, 3, 16]]) { g.enableVertexAttribArray(i); g.vertexAttribPointer(i, n, g.FLOAT, false, 28, at); g.vertexAttribDivisor(i, 1); }
    g.bindVertexArray(null);
  }
  /** pieces: [x, y, z, x, y, z, r, g, b, a] in shares (z in metres unless `free`). */
  line(name, pieces, { wide = 3, free = false, over = false } = {}) {
    if (!pieces.length) { this.lines.delete(name); return; }
    this.buffer(`line-${name}`, new Float32Array(pieces), [3, 3, 4], 1);
    this.lines.set(name, { n: pieces.length / 10, wide, free, over });
  }

  use({ p, u }, values) {
    const g = this.g;
    g.useProgram(p);
    let unit = 0;
    for (const [k, [at, type]] of Object.entries(u)) {
      const v = values[k];
      if (type === g.SAMPLER_2D) { g.activeTexture(g.TEXTURE0 + unit); g.bindTexture(g.TEXTURE_2D, this.t[v]); g.uniform1i(at, unit++); continue; }
      if (v === undefined) throw new Error(`no value for ${k}`);
      if (type === g.FLOAT) g.uniform1f(at, v); else if (type === g.FLOAT_VEC2) g.uniform2fv(at, v); else if (type === g.FLOAT_VEC3) g.uniform3fv(at, v); else if (type === g.INT_VEC2) g.uniform2iv(at, v); else g.uniformMatrix4fv(at, false, v);
    }
  }
  /** One picture. `s`: matrices, light and looks (view3d.js). */
  draw(s) {
    const g = this.g;
    const { width: w, height: h } = this.canvas;
    g.viewport(0, 0, w, h);
    g.clearColor(...s.back, 1);
    g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
    g.disable(g.CULL_FACE); g.disable(g.BLEND);
    if (s.sky) { g.disable(g.DEPTH_TEST); g.bindVertexArray(this.empty); this.use(this.p.sky, s); g.drawArrays(g.TRIANGLES, 0, 3); }
    g.enable(g.DEPTH_TEST); g.depthFunc(g.LEQUAL); g.depthMask(true);
    if (this.n) {
      const v = { uH: 'h', uMap: 'map', uGrad: 'grad', uDark: 'dark', uSky: 'sky', uHeat: 'heat', uRamp: 'ramp', uN: this.n, uHalf: this.half, uInv: 1 / this.size, uSize: [this.size, this.size], uTexel: [1 / this.n[0], 1 / this.n[1]], uHasMap: this.hasMap ? 1 : 0, uPx: [w / 2, h / 2], ...s };
      g.bindVertexArray(this.landVao); this.use(this.p.land, v); g.drawElementsInstanced(g.TRIANGLES, this.corners, g.UNSIGNED_SHORT, 0, this.patches);
      if (s.block) { g.bindVertexArray(this.sideVao); this.use(this.p.side, v); g.drawArrays(g.TRIANGLES, 0, this.sideN); }
      if (this.townN && s.town) { g.bindVertexArray(this.townVao); this.use(this.p.town, v); g.drawElements(g.TRIANGLES, this.townN, g.UNSIGNED_INT, 0); }
      if (this.treeN && s.things) { g.bindVertexArray(this.treeVao); this.use(this.p.tree, v); g.drawArraysInstanced(g.TRIANGLES, 0, this.treeV, this.treeN); }
      g.enable(g.BLEND); g.blendFunc(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA);
      const stroke = (over) => { for (const [name, l] of this.lines) { if (l.over !== over) continue; if (over) g.disable(g.DEPTH_TEST); g.bindVertexArray(this[`line-${name}Vao`]); this.use(this.p.line, { ...v, uFree: l.free ? 1 : 0, uLift: l.free ? 0 : 0.0006, uWide: l.wide * s.ratio / 2 }); g.drawArraysInstanced(g.TRIANGLE_STRIP, 0, 4, l.n); g.enable(g.DEPTH_TEST); } };
      stroke(false);
      if (s.water) { g.depthMask(false); g.bindVertexArray(this.seaVao); this.use(this.p.water, v); g.drawArrays(g.TRIANGLES, 0, s.block ? this.seaN : 6); g.depthMask(true); }
      stroke(true);
      g.disable(g.BLEND);
    }
    g.bindVertexArray(null);
  }
  stop() { this.g.getExtension('WEBGL_lose_context')?.loseContext(); }
}
