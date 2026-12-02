// Gradient maths and presets (package fillline). DOM-free.
import { hexToRgba, rgbaToHex } from '../core/colorModel.js';

/** The 24 named preset gradients of PowerPoint / Office (stops: [pos 0..1, colour]). */
export const PRESET_GRADIENTS = [
  ['earlySunset', '이른 일몰', 'Early Sunset', 90, [[0, '#000082'], [0.3, '#66008f'], [0.645, '#ba0066'], [0.9, '#ff0000'], [1, '#ff8200']]],
  ['lateSunset', '늦은 일몰', 'Late Sunset', 90, [[0, '#000000'], [0.5, '#000040'], [0.75, '#400040'], [0.89, '#8f0040'], [1, '#f27300']]],
  ['nightfall', '해질녘', 'Nightfall', 90, [[0, '#000000'], [0.39, '#0a128c'], [0.7, '#181cc7'], [1, '#7005d4']]],
  ['daybreak', '해돋이', 'Daybreak', 90, [[0, '#5e9eff'], [0.39, '#85c2ff'], [0.7, '#c4d6eb'], [1, '#ffebfa']]],
  ['horizon', '수평선', 'Horizon', 90, [[0, '#dcebf5'], [0.08, '#c8e0f0'], [0.5, '#9cc4e6'], [0.55, '#7aa4d0'], [0.67, '#3a6ea5'], [1, '#e6d8c4']]],
  ['desert', '사막', 'Desert', 90, [[0, '#fff3e0'], [0.2, '#ffe0b2'], [0.5, '#ffb74d'], [0.8, '#e88f2f'], [1, '#c76b22']]],
  ['ocean', '바다', 'Ocean', 90, [[0, '#03d4a8'], [0.25, '#21d6e0'], [0.75, '#0087e6'], [1, '#005cbf']]],
  ['calmWater', '잔잔한 물', 'Calm Water', 90, [[0, '#cce6ff'], [0.25, '#a3d1ff'], [0.5, '#7ab8f5'], [0.75, '#a3d1ff'], [1, '#cce6ff']]],
  ['fire', '불', 'Fire', 90, [[0, '#fff200'], [0.45, '#ff7a00'], [0.7, '#ff0300'], [1, '#4d0808']]],
  ['fog', '안개', 'Fog', 90, [[0, '#8488c4'], [0.53, '#d4deff'], [0.83, '#d4deff'], [1, '#96ab94']]],
  ['moss', '이끼', 'Moss', 90, [[0, '#ddebcf'], [0.5, '#9cb86e'], [1, '#156b13']]],
  ['peacock', '공작', 'Peacock', 90, [[0, '#3399ff'], [0.16, '#00ccff'], [0.47, '#9933ff'], [0.6, '#cc00ff'], [0.71, '#0099ff'], [0.81, '#33cccc'], [1, '#3399ff']]],
  ['wheat', '밀', 'Wheat', 90, [[0, '#fbeac7'], [0.18, '#fee7f2'], [0.36, '#fac77d'], [0.6, '#fba97d'], [0.82, '#fbd49c'], [1, '#fee7f2']]],
  ['parchment', '양피지', 'Parchment', 90, [[0, '#ffefd1'], [0.64, '#f0ebd5'], [1, '#d1c39f']]],
  ['mahogany', '마호가니', 'Mahogany', 90, [[0, '#d6b19c'], [0.3, '#d49e6c'], [0.7, '#a65528'], [1, '#663012']]],
  ['rainbow', '무지개', 'Rainbow', 90, [[0, '#a603ab'], [0.21, '#0819fb'], [0.35, '#1a8d48'], [0.52, '#ffff00'], [0.73, '#ee3f17'], [0.88, '#e81766'], [1, '#a603ab']]],
  ['rainbow2', '무지개 II', 'Rainbow II', 90, [[0, '#ff3399'], [0.25, '#ff6633'], [0.5, '#ffff00'], [0.75, '#01a78f'], [1, '#3366ff']]],
  ['gold', '금색', 'Gold', 90, [[0, '#e6dcac'], [0.12, '#e6d78a'], [0.3, '#c7ac4c'], [0.45, '#e6d78a'], [0.77, '#c7ac4c'], [1, '#e6dcac']]],
  ['gold2', '금색 II', 'Gold II', 90, [[0, '#fbe4ae'], [0.13, '#bd922a'], [0.21, '#bd922a'], [0.63, '#fbe4ae'], [0.67, '#bd922a'], [0.69, '#835e17'], [0.82, '#a28949'], [1, '#fae3b7']]],
  ['brass', '황동', 'Brass', 90, [[0, '#825600'], [0.13, '#ffa800'], [0.28, '#825600'], [0.42, '#ffa800'], [0.58, '#825600'], [0.72, '#ffa800'], [0.87, '#825600'], [1, '#ffa800']]],
  ['chrome', '크롬', 'Chrome', 90, [[0, '#ffffff'], [0.16, '#1f1f1f'], [0.18, '#ffffff'], [0.42, '#636363'], [0.53, '#cfcfcf'], [0.66, '#cfcfcf'], [0.76, '#1f1f1f'], [0.79, '#ffffff'], [1, '#7f7f7f']]],
  ['chrome2', '크롬 II', 'Chrome II', 90, [[0, '#cbcbcb'], [0.13, '#5f5f5f'], [0.21, '#5f5f5f'], [0.63, '#ffffff'], [0.67, '#b2b2b2'], [0.69, '#292929'], [0.82, '#777777'], [1, '#eaeaea']]],
  ['silver', '은색', 'Silver', 90, [[0, '#ffffff'], [0.07, '#e6e6e6'], [0.32, '#7d8496'], [0.47, '#e6e6e6'], [0.85, '#7d8496'], [1, '#ffffff']]],
  ['sapphire', '사파이어', 'Sapphire', 90, [[0, '#000082'], [0.13, '#0047ff'], [0.28, '#000082'], [0.42, '#0047ff'], [0.58, '#000082'], [0.72, '#0047ff'], [0.87, '#000082'], [1, '#0047ff']]],
].map(([id, ko, en, angle, stops]) => ({ id, ko, en, fill: { type: 'gradient', kind: 'linear', angle, rotWithShape: true, stops: stops.map(([pos, color]) => ({ pos, color })) } }));

/** Theme-coloured variations (Light / Dark × direction) of a theme colour, like PowerPoint's gallery. */
export function themeGradients(colorRef) {
  const v = (lm, lo) => `${colorRef};lumMod=${lm}${lo ? `;lumOff=${lo}` : ''}`;
  const light = [{ pos: 0, color: v(0.2, 0.8) }, { pos: 1, color: v(0.6, 0.4) }];
  const dark = [{ pos: 0, color: colorRef }, { pos: 1, color: v(0.5) }];
  const mk = (kind, angle, stops, focus) => ({ type: 'gradient', kind, angle, rotWithShape: true, stops, ...(focus ? { focus } : {}) });
  return [
    mk('linear', 135, light), mk('linear', 180, light), mk('linear', 225, light), mk('linear', 90, light), mk('radial', 0, light, { x: 0.5, y: 0.5 }),
    mk('linear', 135, dark), mk('linear', 180, dark), mk('linear', 225, dark), mk('linear', 90, dark), mk('radial', 0, dark, { x: 0.5, y: 0.5 }),
  ];
}

/** Sorted, clamped stops; at least two. */
export function normStops(stops) {
  const list = (stops || []).filter((s) => s && s.color).map((s) => ({ ...s, pos: Math.min(1, Math.max(0, Number.isFinite(s.pos) ? s.pos : 0)) })).sort((a, b) => a.pos - b.pos);
  if (!list.length) return [{ pos: 0, color: '#ffffff' }, { pos: 1, color: '#000000' }];
  if (list.length === 1) return [{ ...list[0], pos: 0 }, { ...list[0], pos: 1 }];
  return list;
}
/** Colour at a position (0..1) of resolved stops [{ pos, color: '#hex' }] — sRGB interpolation with alpha. */
export function colorAt(stops, pos) {
  const s = normStops(stops);
  if (pos <= s[0].pos) return s[0].color;
  if (pos >= s.at(-1).pos) return s.at(-1).color;
  for (let i = 1; i < s.length; i++) {
    if (pos <= s[i].pos) {
      const a = hexToRgba(s[i - 1].color) || { r: 0, g: 0, b: 0, a: 1 }, b = hexToRgba(s[i].color) || a;
      const t = (pos - s[i - 1].pos) / Math.max(1e-9, s[i].pos - s[i - 1].pos);
      return rgbaToHex({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t, a: a.a + (b.a - a.a) * t });
    }
  }
  return s.at(-1).color;
}
/** Inserts a stop at pos with the interpolated colour (PowerPoint "Add gradient stop"). Returns the new index. */
export function addStop(stops, pos, resolve = (c) => c) {
  const s = normStops(stops);
  const color = colorAt(s.map((x) => ({ ...x, color: resolve(x.color) })), pos);
  s.push({ pos, color });
  s.sort((a, b) => a.pos - b.pos);
  stops.length = 0; stops.push(...s);
  return s.findIndex((x) => x.pos === pos && x.color === color);
}

/**
 * Linear gradient line in a w × h box for a CSS angle (0 = to top, 90 = to right), as PowerPoint
 * with scaled="0": the line passes through the centre and spans the box's projection.
 */
export function linearVector(cssAngle, w, h) {
  const a = ((cssAngle - 90) * Math.PI) / 180;   // 0 = to the right, clockwise (screen)
  const dx = Math.cos(a), dy = Math.sin(a);
  const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
  return { x1: w / 2 - dx * half, y1: h / 2 - dy * half, x2: w / 2 + dx * half, y2: h / 2 + dy * half };
}
/** Radius (in box fractions) that reaches the farthest corner from the focus point. */
export function radialRadius(fx, fy) {
  return Math.hypot(Math.max(fx, 1 - fx), Math.max(fy, 1 - fy));
}
/** Focus presets of the radial / rectangular / path gradients (PowerPoint "Direction"). */
export const FOCUS_PRESETS = [
  { id: 'center', x: 0.5, y: 0.5 }, { id: 'tl', x: 0, y: 0 }, { id: 'tr', x: 1, y: 0 }, { id: 'bl', x: 0, y: 1 }, { id: 'br', x: 1, y: 1 },
];
