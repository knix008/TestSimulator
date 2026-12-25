// The ways the 3D view can show the building: shaded, as bones, drawn by hand, by night …
import * as THREE from './vendor/three/three.module.js';
import { L } from './i18n.js';
import { esc, closeMenu } from './ui.js';

// What stands between the lit colour `c` of a point and the screen. Known there: y (how light it is),
// N (the way the face looks), W (where it is, in metres), rim (0 seen from the front … 1 along the face).
const HATCH = 'float hatch(vec2 p, float a, float gap, float wide) { float s = sin(a), k = cos(a); vec2 q = vec2(k * p.x + s * p.y, k * p.y - s * p.x); q.y += sin(q.x * 0.045 + floor(q.y / gap) * 2.4) * 0.9; return 1.0 - smoothstep(wide, wide + 0.9, abs(mod(q.y, gap) - gap * 0.5)); }\n';
const NOISE = 'float grain(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); vec4 a = vec4(0.0); float s = 0.0; for (int k = 0; k < 8; k++) { vec3 o = vec3(float(k & 1), float((k >> 1) & 1), float(k >> 2)); vec3 w = mix(1.0 - f, f, o); s += w.x * w.y * w.z * fract(sin(dot(i + o, vec3(12.99, 78.23, 37.72))) * 43758.55); } return s; }\n';
const PENCIL = 'float d = max(max(smoothstep(0.93, 0.74, y) * hatch(F, 0.78, 7.0, 0.35) * 0.5, smoothstep(0.76, 0.55, y) * hatch(F, 0.98, 5.0, 0.55) * 0.7), smoothstep(0.52, 0.3, y) * hatch(F, -0.7, 4.5, 0.6) * 0.8);';
const SKY = { sun: [0xfff3dc, 2.6], sky: [0xdfeeff, 0x9a9486, 1.7] };
// White paper takes the light softly: a wall away from the sun is hatched, one towards it is not.
const PAPER = { sun: [0xffffff, 1.75], sky: [0xffffff, 0x9a9a9a, 1.05] };
const GREY = { sun: [0xe8eef4, 0.5], sky: [0xe6ebf0, 0xa9a9a6, 2.5] };

/**
 * paint: one colour for all; flat: no light; lines: [colour, how strong], own: the colour of the page's lines;
 * fine: furniture gets lines too; wild: lines as a hand draws them; back: colours of the background from top to
 * bottom; light; shadow; see: how much of the faces is left; finish: see above.
 */
export const MODES = {
  shaded: { group: 'model', ko: '음영과 선', en: 'Shaded with lines', lines: ['own', 0.55], sky: true, shadow: true },
  plain: { group: 'model', ko: '음영', en: 'Shaded', sky: true, shadow: true },
  real: { group: 'model', ko: '사실적', en: 'Realistic', sky: true, shadow: true, real: true, light: { sun: [0xffefd2, 3.6], sky: [0xcfe2ff, 0x8d8676, 0.7] } },
  flat: { group: 'model', ko: '단색', en: 'Even colours', flat: true, lines: ['own', 0.7], fine: true },
  white: { group: 'model', ko: '흰 모형', en: 'White model', paint: 0xf4f3ef, lines: ['own', 0.55], cast: true },
  clay: { group: 'model', ko: '점토 모형', en: 'Clay model', paint: 0xcf9470, back: [0xf3ebe3, 0xe2d5c8], shadow: true, light: { sun: [0xfff0e0, 2.2], sky: [0xfff6ee, 0xb59a88, 1.9] } },
  line: { group: 'lines', ko: '숨은선', en: 'Hidden line', flat: true, paint: 0xffffff, lines: ['own', 0.8], fine: true },
  wire: { group: 'lines', ko: '와이어프레임', en: 'Wireframe', lines: ['bright', 0.8], fine: true, none: true },
  xray: { group: 'lines', ko: '투시', en: 'See-through', see: 0.25, lines: ['own', 0.55] },
  frame: { group: 'lines', ko: '뼈대 (엑스레이)', en: 'Bones (X-ray)', bones: 0xf08a3c, back: [0x0f1c2e, 0x1b3049], lines: [0x86b7e8, 0.16], see: 0.2, dark: true, finish: 'c = vec3(0.5, 0.72, 0.95); a = 0.035 + 0.22 * rim * rim;' },
  rays: { group: 'lines', ko: '엑스선 사진', en: 'X-ray picture', back: [0x03070d, 0x071320], see: 0.2, add: true, dark: true, finish: 'c = vec3(0.55, 0.84, 1.0) * (0.05 + 0.5 * rim * rim); a = 1.0;' },
  sketch: { group: 'hand', ko: '연필 스케치', en: 'Pencil sketch', paint: 0xffffff, lines: [0x3b3a3a, 0.62], fine: true, wild: 2, light: PAPER, back: [0xfcf9f2, 0xf6f1e6], shadow: true, finish: `${PENCIL} c = mix(vec3(0.985, 0.972, 0.945), vec3(0.27, 0.27, 0.29), d);` },
  crayon: { group: 'hand', ko: '색연필', en: 'Coloured pencil', lines: [0x4a4038, 0.5], fine: true, wild: 1, back: [0xfcf9f2, 0xf6f1e6], shadow: true, finish: 'float d = 0.34 + 0.4 * hatch(F, 0.85, 4.0, 0.7) + smoothstep(0.6, 0.25, y) * 0.35 * hatch(F, -0.6, 5.0, 0.8); c = mix(vec3(0.985, 0.972, 0.945), c * 0.92, min(d, 0.95));' },
  ink: { group: 'hand', ko: '펜화', en: 'Pen and ink', paint: 0xffffff, lines: [0x0a0a0c, 0.95], fine: true, wild: 1, light: PAPER, back: [0xffffff, 0xffffff], shadow: true, finish: 'float d = max(max(step(y, 0.8) * hatch(F, 0.78, 6.0, 0.3), step(y, 0.62) * hatch(F, -0.78, 6.0, 0.3)), step(y, 0.42) * hatch(F, 0.0, 4.0, 0.5)); c = mix(vec3(1.0), vec3(0.04), d);' },
  water: { group: 'hand', ko: '수채화', en: 'Watercolour', lines: [0x5a5148, 0.34], wild: 1, back: [0xf4f8fa, 0xfbf7ee], shadow: true, finish: 'float n = grain(W * 1.3) * 0.6 + grain(W * 5.0) * 0.4; float t = floor(y * 4.0 + n) / 4.0; c = c / max(y, 0.08) * mix(y, t, 0.7); c = mix(vec3(dot(c, vec3(0.33))), c, 1.25); c = mix(vec3(0.99, 0.98, 0.95), c, 0.5 + 0.34 * n);' },
  toon: { group: 'hand', ko: '만화', en: 'Cartoon', lines: [0x14161a, 1], fine: true, back: [0xbfe3fb, 0xeaf7ff], shadow: true, finish: 'c = c / max(y, 0.05) * (y > 0.62 ? max(y, 0.86) : y > 0.36 ? 0.6 : 0.36); c = mix(vec3(dot(c, vec3(0.33))), c, 1.4);' },
  blue: { group: 'hand', ko: '청사진', en: 'Blueprint', flat: true, paint: 0x1d4f97, lines: [0xe6f1ff, 0.85], fine: true, dark: true, back: [0x1a4789, 0x1a4789] },
  day: { group: 'time', ko: '맑은 낮', en: 'Clear day', back: [0x4f9be6, 0xbfdcf5, 0xe9eee9], shadow: true, light: { sun: [0xfff6e2, 3.3], sky: [0xcfe5ff, 0x9a9486, 1.5] } },
  dusk: { group: 'time', ko: '노을', en: 'Sunset', back: [0x2c3a6e, 0xb8617a, 0xf5a35f, 0x6e5148], shadow: true, way: [-0.8, -0.42, 0.24], light: { sun: [0xff9a4d, 3.6], sky: [0x8f86c4, 0x7a5a50, 1.1] } },
  night: { group: 'time', ko: '밤 (야간)', en: 'Night', back: [0x050a1a, 0x0d1935, 0x1d2b4c, 0x0b0f18], stars: true, shadow: true, dark: true, lamps: true, light: { sun: [0x9db7ff, 0.42], sky: [0x3d5488, 0x1a1c26, 0.55] } },
  cloudy: { group: 'time', ko: '흐린 날', en: 'Overcast', back: [0x9eabb6, 0xc8d0d6, 0xd7dad8], light: GREY },
  snow: { group: 'time', ko: '눈 덮인 날', en: 'Under snow', back: [0xb7c3cf, 0xe3e9ee, 0xf4f6f8], shadow: true, light: { sun: [0xf2f6ff, 1.5], sky: [0xe9f0f8, 0xc3ccd6, 2] }, finish: 'float s = smoothstep(0.35, 0.62, N.z + 0.16 * (grain(W * 2.2) - 0.5)); c = mix(c, vec3(0.93, 0.955, 0.985) * mix(0.72, 1.04, smoothstep(0.1, 0.75, y)), s);' },
  levels: { group: 'study', ko: '층별 색', en: 'Colour by storey', lines: ['own', 0.5], cast: true, bands: true, paint: 0xffffff },
  sides: { group: 'study', ko: '향별 색', en: 'Colour by direction', lines: ['own', 0.5], paint: 0xffffff, finish: 'float h = degrees(atan(N.x, N.y)); vec3 k = N.z > 0.7 ? vec3(0.8, 0.82, 0.85) : N.z < -0.7 ? vec3(0.5, 0.52, 0.56) : abs(h) < 45.0 ? vec3(0.33, 0.56, 0.9) : abs(h) > 135.0 ? vec3(0.95, 0.5, 0.3) : h > 0.0 ? vec3(0.98, 0.8, 0.32) : vec3(0.62, 0.42, 0.82); c = k * (0.55 + 0.5 * y);' },
  depth: { group: 'study', ko: '거리', en: 'Distance', flat: true, paint: 0xffffff, lines: ['own', 0.3], fine: true, back: [0xf2f5f8, 0xf2f5f8], finish: 'float t = clamp((distance(cameraPosition, W) - uNear) / (uFar - uNear), 0.0, 1.0); c = mix(vec3(0.1, 0.17, 0.3), vec3(0.9, 0.93, 0.96), t);' },
};
export const STYLES = Object.entries(MODES).map(([id, m]) => [id, m.ko, m.en]);
export const lightOf = (k) => k.light ?? SKY;
const GROUPS = [['model', '모형', 'Model'], ['lines', '선과 투시', 'Lines and X-ray'], ['hand', '손그림', 'Drawn by hand'], ['time', '시간과 날씨', 'Time and weather'], ['study', '분석', 'Study']];
const STOREYS = [[0.36, 0.6, 0.86], [0.95, 0.62, 0.28], [0.42, 0.74, 0.5], [0.86, 0.42, 0.5], [0.6, 0.5, 0.82], [0.95, 0.82, 0.4], [0.36, 0.74, 0.76], [0.72, 0.56, 0.44]];
const near = { uNear: { value: 1 }, uFar: { value: 100 } };
/** From where to where the colours of the distance reach. */
export const reach = (a, b) => { near.uNear.value = a; near.uFar.value = b; };

/** The material of `m` ({ color, rough, metal, opacity }) in a mode. levels: heights in metres. */
export function materialOf(mode, id, m, levels) {
  const k = MODES[mode];
  if (k.none) return new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  const see = k.see ?? m.opacity;
  const lit = k.lamps && id === 'glass';
  const base = { color: k.paint ?? m.color, transparent: see < 1 && !lit, opacity: lit ? 1 : see, depthWrite: see >= 1 || lit, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };
  if (k.add) base.blending = THREE.AdditiveBlending;
  if (k.bones || k.add) base.side = THREE.DoubleSide;
  const o = k.flat ? new THREE.MeshBasicMaterial(base)
    : new THREE.MeshStandardMaterial({ ...base, roughness: k.paint ? 0.9 : m.rough, metalness: k.paint ? 0 : m.metal * (k.real ? 0.9 : 0.5), emissive: id === 'lamp' && !k.paint ? 0xffe6a0 : lit ? 0xffb452 : 0, emissiveIntensity: k.lamps ? (lit ? 0.85 : 1.6) : 0.5 });
  let finish = k.finish;
  // Behind some of the windows it is dark.
  if (lit) finish = 'float h = fract(sin(dot(floor(W / vec3(3.1, 3.1, 3.2)), vec3(12.98, 78.23, 37.71))) * 43758.5); c = h < 0.34 ? vec3(0.07, 0.1, 0.17) + 0.12 * rim : c * (0.72 + 0.4 * h);';
  if (k.bands) finish = `vec3 k = vec3(${STOREYS[0]}); ${levels.slice(1, 60).map((z, i) => `if (W.z > ${z.toFixed(3)}) k = vec3(${STOREYS[(i + 1) % STOREYS.length]});`).join(' ')} c = k * (0.45 + 0.6 * y);`;
  if (finish) {
    o.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, near);
      s.vertexShader = `varying vec3 vWhere;\n${s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvWhere = (inverse(viewMatrix) * mvPosition).xyz;')}`;
      s.fragmentShader = `varying vec3 vWhere;\nuniform float uNear, uFar;\n${HATCH}${NOISE}${s.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>
        { vec3 c = gl_FragColor.rgb; float a = gl_FragColor.a; float y = dot(c, vec3(0.299, 0.587, 0.114)); vec3 W = vWhere; vec2 F = gl_FragCoord.xy;
          vec3 N = normalize(cross(dFdx(W), dFdy(W))); float rim = 1.0 - abs(dot(N, normalize(cameraPosition - W)));
          ${finish}
          gl_FragColor = vec4(c, a); }`)}`;
    };
    o.customProgramCacheKey = () => finish;
  }
  return o;
}

/** Lines ([x, y, z, x, y, z, …] in mm) drawn by hand: a little beside, a little too long, and `times` over. */
export function wild(from, times) {
  let seed = 7;
  const any = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  const out = new Float32Array(from.length * 2 * times);
  let at = 0;
  for (let t = 0; t < times; t++) {
    for (let i = 0; i < from.length; i += 6) {
      const d = [from[i + 3] - from[i], from[i + 4] - from[i + 1], from[i + 5] - from[i + 2]];
      const long = Math.hypot(...d) || 1;
      const off = Math.min(long * 0.02, 26);
      const past = Math.min(long * 0.05, 130) / long;
      const p = (u, k) => [0, 1, 2].map((q) => from[i + q] + d[q] * u + any() * off * k);
      const [a, b, c] = [p(-past * (0.5 + any()), 1), p(0.5 + any() * 0.3, 1.6), p(1 + past * (0.5 + any()), 1)];
      out.set(a, at); out.set(b, at + 3); out.set(b, at + 6); out.set(c, at + 9);
      at += 12;
    }
  }
  return out;
}

/** The background of a mode as a picture: colours from top to bottom, by night with stars and the moon. */
export function backdrop(colours, stars) {
  const c = document.createElement('canvas');
  [c.width, c.height] = stars ? [1600, 900] : [4, 256];
  const g = c.getContext('2d');
  const s = g.createLinearGradient(0, 0, 0, c.height);
  colours.forEach((v, i) => s.addColorStop(i / Math.max(1, colours.length - 1), `#${new THREE.Color(v).getHexString()}`));
  g.fillStyle = s;
  g.fillRect(0, 0, c.width, c.height);
  if (stars) {
    let n = 11;
    const any = () => { n = (n * 16807) % 2147483647; return n / 2147483647; };
    for (let i = 0; i < 420; i++) { const y = any() ** 1.4 * 560; g.fillStyle = `rgba(255,255,${200 + Math.round(any() * 55)},${(0.25 + any() * 0.7) * (1 - y / 620)})`; g.beginPath(); g.arc(any() * 1600, y, 0.5 + any() * 0.9, 0, 7); g.fill(); }
    const glow = g.createRadialGradient(1290, 150, 20, 1290, 150, 150);
    glow.addColorStop(0, 'rgba(220,230,255,.4)'); glow.addColorStop(1, 'rgba(220,230,255,0)');
    g.fillStyle = glow; g.fillRect(1100, 0, 400, 340);
    g.fillStyle = '#eef2ff'; g.beginPath(); g.arc(1290, 150, 27, 0, 7); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ───────────── choosing one

// Background, roof, front, side, windows, lines and what else is drawn, for the small house on a card.
const CARD = {
  shaded: ['#d7e8f7', '#a8584a', '#efe9dc', '#cfc7b6', '#8fc0dd', '#39424e'], plain: ['#d7e8f7', '#a8584a', '#efe9dc', '#cfc7b6', '#8fc0dd', ''], real: ['#9ccaf2', '#7d3b30', '#fff4dd', '#a99b83', '#4f8fb8', '', 'shadow'], flat: ['#eef1f5', '#c0604e', '#f2dfb2', '#f2dfb2', '#7fb8dc', '#39424e'],
  white: ['#e6e9ed', '#ffffff', '#f7f6f2', '#dcdbd6', '#cfcfca', '#5a6470'], clay: ['#eee3d8', '#c98a66', '#dca383', '#b57a5a', '#9c6448', ''], line: ['#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#1f2731'], wire: ['#eef2f6', 'none', 'none', 'none', 'none', '#2b5fae', 'wire'],
  xray: ['#eef2f6', '#a8584a55', '#c9bfa655', '#a99f8655', '#8fc0dd55', '#39424e', 'wire'], frame: ['#13243a', '#86b7e822', '#86b7e822', '#86b7e822', 'none', '#86b7e866', 'bones'], rays: ['#050c16', '#8fd2ff55', '#8fd2ff38', '#8fd2ff55', '#c8ebff88', '#8fd2ff66'], sketch: ['#fbf8f0', 'url(#h1)', '#fffdf7', 'url(#h2)', 'url(#h2)', '#4a4948', 'wild'],
  crayon: ['#fbf8f0', '#d58a72', '#f5e6bf', '#e2cf9b', '#a9cfe4', '#6b5a4c', 'wild'], ink: ['#ffffff', 'url(#h3)', '#ffffff', 'url(#h1)', '#111', '#000', 'wild'], water: ['#f7f6ee', '#e0a294', '#f6ecd2', '#d8d2be', '#b3d5e6', '#a3968a88'], toon: ['#a9dcfb', '#ee4f3a', '#ffe38a', '#e6b84c', '#49b3f2', '#101216', 'thick'], blue: ['#1a4789', '#1d4f97', '#1d4f97', '#1d4f97', '#1d4f97', '#e6f1ff'],
  day: ['#6db0ee', '#a8584a', '#fff6e2', '#cdbf9f', '#8fc0dd', '', 'sun'], dusk: ['#e8875f', '#6d3440', '#ffb47c', '#7c5568', '#ffe0a0', '', 'low'], night: ['#0d1935', '#1c2440', '#2c3a62', '#1d2746', '#ffc75c', '', 'stars'], cloudy: ['#b7c1c9', '#8d6860', '#d8d6d0', '#b9b7b0', '#93a9b6', '', 'cloud'], snow: ['#d5dee7', '#ffffff', '#dcd6ca', '#bfb8aa', '#8fb0c4', '#8b97a5', 'snow'],
  levels: ['#eef1f5', '#f29e47', '#5c99db', '#4a80ba', '#dfeaf7', '#39424e', 'storey'], sides: ['#eef1f5', '#ccd1d9', '#f2804d', '#f2c04a', '#ffffff88', '#39424e'], depth: ['#f2f5f8', '#5f7391', '#2f4566', '#93a4bb', '#1a2b4d', '#ffffff55'],
};
const HATCHES = '<defs><pattern id="h1" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="4" fill="#fffdf7"/><path d="M0 0v4" stroke="#555" stroke-width="1.200"/></pattern><pattern id="h2" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(60)"><rect width="3" height="3" fill="#fffdf7"/><path d="M0 0v3" stroke="#777" stroke-width=".8"/></pattern><pattern id="h3" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="4" fill="#fff"/><path d="M0 0v4M0 0h4" stroke="#000"/></pattern></defs>';
export function card(id) {
  const [back, roof, front, side, glass, line, more = ''] = CARD[id];
  const st = line ? `stroke="${line}" stroke-width="${more === 'thick' ? 2.2 : 1.1}" stroke-linejoin="round"` : '';
  const two = more === 'storey';
  return `<svg viewBox="0 0 96 60" aria-hidden="true">${HATCHES}<rect width="96" height="60" fill="${back}"/>${{
    sun: '<circle cx="80" cy="12" r="6" fill="#fff3b0"/>', low: '<circle cx="12" cy="38" r="8" fill="#ffd27a"/>', stars: '<circle cx="79" cy="12" r="5" fill="#eef2ff"/><path d="M12 9h1M26 5h1M40 11h1M58 6h1M66 16h1M8 22h1M90 26h1" stroke="#fff" stroke-width="1.500"/>', cloud: '<path d="M62 14a5 5 0 0 1 9-3 5 5 0 0 1 9 3 4 4 0 0 1 0 6H63a3 3 0 0 1-1-6z" fill="#eef1f3"/>', snow: '<path d="M12 10h1M26 6h1M60 8h1M74 14h1M88 7h1M16 26h1M84 28h1" stroke="#fff" stroke-width="2.500"/><path d="M0 52h96v8H0z" fill="#fff"/>', shadow: '<path d="M68 50 88 44 74 38z" fill="#0004"/>',
  }[more] ?? ''}<g ${st}><path d="M18 30 48 38v16L18 45z" fill="${front}"/><path d="M48 38 78 28v15L48 54z" fill="${side}"/>${two ? '<path d="M18 37.500 48 46v8L18 45z" fill="#4fa866"/><path d="M48 46l30-10.500V43L48 54z" fill="#3f8a53"/>' : ''}<path d="M14 30 32 14 64 9 48 39z" fill="${roof}"/><path d="M64 9 82 28 48 39z" fill="${roof}" fill-opacity=".8"/><path d="m24 36 7 2v6l-7-2zM36 39l7 2v6l-7-2zM56 40l7-2.300v6L56 46zM68 36l6-2v6l-6 2z" fill="${glass}"/></g>${more === 'wire' ? `<path d="M18 45 48 36 78 43M48 36V20M18 30l30-10 30 8" fill="none" stroke="${line}" stroke-width=".8" stroke-opacity=".6"/>` : ''}${more === 'bones' ? '<path d="M18 30v15M33 34v15M48 38v16M63 33v15M78 28v15M18 30l30 8 30-10M18 37l30 9 30-10M18 30 32 14l32-5 14 19M48 38 64 9" fill="none" stroke="#f08a3c" stroke-width="2.200" stroke-linejoin="round"/>' : ''}${more === 'wild' ? `<path d="M15 29 50 39M47 36v20M16 46l33 9M46 55l34-13M12 31 34 13M30 15l36-7" fill="none" stroke="${line}" stroke-width=".7"/>` : ''}</svg>`;
}

/** All of them, as cards under the button. */
export function gallery(app, at) {
  closeMenu();
  document.querySelector('#modes')?.remove();
  const box = document.createElement('div');
  box.id = 'modes';
  box.setAttribute('role', 'menu');
  box.innerHTML = GROUPS.map(([g, ko, en]) => `<h3>${L(ko, en)}</h3><div>${Object.entries(MODES).filter((x) => x[1].group === g).map(([id, m]) => `<button type="button" role="menuitemradio" aria-checked="${app.s.style === id}" class="${app.s.style === id ? 'on' : ''}" data-mode="${id}" title="${esc(L(m.ko, m.en))}">${card(id)}<span>${esc(L(m.ko, m.en))}</span></button>`).join('')}</div>`).join('');
  document.body.append(box);
  const r = at?.getBoundingClientRect() ?? { left: 60, bottom: 90 };
  box.style.left = `${Math.max(6, Math.min(r.left, innerWidth - box.offsetWidth - 6))}px`;
  box.style.top = `${Math.max(6, Math.min(r.bottom + 4, innerHeight - box.offsetHeight - 6))}px`;
  const shut = () => { box.remove(); removeEventListener('pointerdown', out, true); removeEventListener('keydown', esc2, true); };
  const out = (e) => { if (!box.contains(e.target)) shut(); };
  const esc2 = (e) => {
    const all = [...box.querySelectorAll('button')];
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 6, ArrowUp: -6 }[e.key];
    if (e.key === 'Escape') { e.stopPropagation(); shut(); } else if (step) { e.preventDefault(); e.stopPropagation(); all[Math.max(0, Math.min(all.length - 1, all.indexOf(document.activeElement) + step))].focus(); }
  };
  addEventListener('pointerdown', out, true);
  addEventListener('keydown', esc2, true);
  box.onclick = (e) => { const b = e.target.closest('[data-mode]'); if (b) { shut(); app.run(`style-${b.dataset.mode}`); } };
  (box.querySelector('.on') ?? box.querySelector('button')).focus();
}
