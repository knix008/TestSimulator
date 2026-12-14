// Emoticons (faces, animal faces) and hands & hearts for the image library (package cliplib).
// Original artwork: a face is composed from eyes, brows, mouth and extras on a shaded disc.
import { svg, rg, lg, C, E, R, P, S, PG, L, G, T, starD, heartD, dropD, cloudD, polyD, shade, PAL } from './kit.js';

const INK = '#4a2a12';
const FACES = {
  yellow: ['#fff3a6', '#ffd23f', '#e8a317'], red: ['#ffb3a3', '#f2604a', '#b8331f'], green: ['#dff7b8', '#9bd65a', '#5e9a2c'],
  blue: ['#d6efff', '#79c3f2', '#2f84c4'], purple: ['#e6ccff', '#a774e6', '#6b3aa8'], pink: ['#ffe0ec', '#ff96bf', '#d1588a'],
  orange: ['#ffe0b0', '#ffa94d', '#d9740d'], white: ['#ffffff', '#eef1f7', '#a9b3c7'], gray: ['#eef1f5', '#b8c0cc', '#7b8594'],
};

// ── eyes (left eye at 36, right at 64; y = 44) ──
const dotEye = (x, y = 44, s = 1) => E(x, y, 4.6 * s, 6.6 * s, INK) + C(x + 1.4 * s, y - 2.4 * s, 1.6 * s, '#fff');
const arcUp = (x, y = 45) => S(`M${x - 7} ${y + 2} Q${x} ${y - 7} ${x + 7} ${y + 2}`, INK, 3.6);
const arcDown = (x, y = 43) => S(`M${x - 7} ${y - 1} Q${x} ${y + 6} ${x + 7} ${y - 1}`, INK, 3.6);
const wideEye = (x, y = 43, px = 0, py = 0, rx = 8, ry = 10) => E(x, y, rx, ry, '#fff', { stroke: INK, 'stroke-width': 2 }) + C(x + px, y + py, 4, INK) + C(x + px + 1.3, y + py - 1.5, 1.3, '#fff');
const heartEye = (x, y = 43) => P(heartD(x - 9, y - 8, 18, 16), '#ff3d6b', { stroke: '#c81e4a', 'stroke-width': 1.2 }) + E(x - 3.5, y - 3.5, 2.6, 1.8, '#fff', { opacity: 0.8 });
const starEye = (x, y = 43) => P(starD(x, y, 10, 4.4), '#ffb300', { stroke: '#a85a00', 'stroke-width': 1.5, 'stroke-linejoin': 'round' });
const xEye = (x, y = 44) => S(`M${x - 5} ${y - 5} L${x + 5} ${y + 5} M${x + 5} ${y - 5} L${x - 5} ${y + 5}`, INK, 3.6);
const spiralEye = (x, y = 44) => S(`M${x} ${y} m-1 0 a1.5 1.5 0 1 1 3 0 a3 3 0 1 1 -6 0 a4.6 4.6 0 1 1 9.2 0 a6.2 6.2 0 1 1 -12.4 0`, INK, 2.2);
const flatEye = (x, y = 45) => S(`M${x - 7} ${y} L${x + 7} ${y}`, INK, 3.6);
const chevL = (x, y = 44) => S(`M${x - 6} ${y - 6} L${x + 5} ${y} L${x - 6} ${y + 6}`, INK, 3.6);
const chevR = (x, y = 44) => S(`M${x + 6} ${y - 6} L${x - 5} ${y} L${x + 6} ${y + 6}`, INK, 3.6);
const halfEye = (x, y = 45) => E(x, y + 1.5, 6, 4, INK) + S(`M${x - 8} ${y - 1} L${x + 8} ${y - 1}`, INK, 3);
const shinyEye = (x, y = 43) => E(x, y, 8.5, 10, INK) + C(x + 2.6, y - 3.6, 3.4, '#fff') + C(x - 2.8, y + 3.6, 1.6, '#fff') + E(x, y + 9.5, 7, 2, '#7ec8ff', { opacity: 0.7 });
const moneyEye = (x, y = 44) => T(x, y + 6.5, '$', 19, '#1f9d55', { weight: 900, stroke: '#0f5c31', sw: 0.8 });
const EYES = {
  dot: () => dotEye(36) + dotEye(64),
  small: () => dotEye(36, 45, 0.75) + dotEye(64, 45, 0.75),
  happy: () => arcUp(36) + arcUp(64),
  closed: () => arcDown(36) + arcDown(64),
  wink: () => dotEye(36) + arcUp(64),
  winkL: () => arcUp(36) + dotEye(64),
  heart: () => heartEye(35) + heartEye(65),
  star: () => starEye(35) + starEye(65),
  x: () => xEye(36) + xEye(64),
  spiral: () => spiralEye(35) + spiralEye(65),
  wide: () => wideEye(35, 42) + wideEye(65, 42),
  roll: () => wideEye(36, 42, 0, -5) + wideEye(64, 42, 0, -5),
  side: () => wideEye(36, 43, 3.5, 0, 7, 8) + wideEye(64, 43, 3.5, 0, 7, 8),
  flat: () => flatEye(36) + flatEye(64),
  half: () => halfEye(36) + halfEye(64),
  squint: () => chevL(36) + chevR(64),
  shiny: () => shinyEye(35) + shinyEye(65),
  money: () => moneyEye(35) + moneyEye(65),
  crazy: () => wideEye(35, 42, 1, 2, 10, 12) + dotEye(65, 44, 0.7),
  sun: () => P('M20 36 Q36 31 50 37 Q64 31 80 36 L78 47 Q66 54 55 46 L45 46 Q34 54 22 47Z', '#22252e') + E(31, 39.5, 5, 2.2, '#fff', { opacity: 0.35 }) + E(69, 39.5, 5, 2.2, '#fff', { opacity: 0.35 }),
  nerd: () => dotEye(36, 44, 0.8) + dotEye(64, 44, 0.8) + C(36, 44, 10, 'none', { stroke: '#2b2f3a', 'stroke-width': 3 }) + C(64, 44, 10, 'none', { stroke: '#2b2f3a', 'stroke-width': 3 }) + S('M46 43 Q50 40 54 43 M26 42 L16 39 M74 42 L84 39', '#2b2f3a', 3),
  mono: () => dotEye(36) + C(64, 44, 10, '#fff', { opacity: 0.25, stroke: '#c8a032', 'stroke-width': 2.4 }) + dotEye(64) + S('M72 52 Q76 62 70 72', '#c8a032', 1.6),
  tri: () => PG([[28, 48], [36, 36], [44, 48]], '#5a2a00') + PG([[56, 48], [64, 36], [72, 48]], '#5a2a00'),
  robot: () => R(27, 37, 18, 12, '#2ee6ff', 3, { stroke: '#11526b', 'stroke-width': 2 }) + R(55, 37, 18, 12, '#2ee6ff', 3, { stroke: '#11526b', 'stroke-width': 2 }),
  alien: () => P('M22 44 Q24 32 40 40 Q42 50 30 52 Q22 52 22 44Z', '#1b1d2a') + P('M78 44 Q76 32 60 40 Q58 50 70 52 Q78 52 78 44Z', '#1b1d2a'),
  tearjoy: () => arcUp(36) + arcUp(64) + P(dropD(22, 48, 9, 14), '#5ab8ff') + P(dropD(69, 48, 9, 14), '#5ab8ff'),
};
// ── brows ──
const BROWS = {
  sad: () => S('M27 33 L41 29 M73 33 L59 29', INK, 3),
  worried: () => S('M28 31 Q34 27 42 30 M72 31 Q66 27 58 30', INK, 3),
  angry: () => S('M26 30 L43 37 M74 30 L57 37', INK, 3.6),
  raised: () => S('M28 30 Q35 24 42 29 M58 31 Q65 31 72 32', INK, 3),
  up: () => S('M28 30 Q35 25 42 30 M58 30 Q65 25 72 30', INK, 3),
};
// ── mouths ──
const MOUTHS = {
  smile: () => S('M34 63 Q50 77 66 63', INK, 3.6),
  small: () => S('M41 66 Q50 72 59 66', INK, 3.4),
  big: () => P('M30 60 Q50 88 70 60Z', '#6b2410') + P('M37 74 Q50 84 63 74 Q50 70 37 74Z', '#ff6f6f') + P('M31.5 61 L68.5 61 L66 65.5 L34 65.5Z', '#fff'),
  grin: () => R(30, 59, 40, 17, '#fff', 8, { stroke: INK, 'stroke-width': 2.6 }) + S('M31 67.5 L69 67.5 M40 59.5 L40 75.5 M50 59.5 L50 75.5 M60 59.5 L60 75.5', INK, 1.6),
  laugh: () => P('M28 58 L72 58 Q72 86 50 86 Q28 86 28 58Z', '#6b2410') + P('M37 78 Q50 72 63 78 Q58 86 50 86 Q42 86 37 78Z', '#ff6f6f') + R(29, 58, 42, 6, '#fff', 2),
  flat: () => S('M37 67 L63 67', INK, 3.6),
  o: () => E(50, 68, 5.5, 6.5, '#6b2410'),
  bigO: () => E(50, 69, 9, 12, '#6b2410') + E(50, 75, 5, 4, '#ff6f6f'),
  frown: () => S('M36 72 Q50 61 64 72', INK, 3.6),
  sadO: () => P('M36 74 Q50 58 64 74Z', '#6b2410'),
  wavy: () => S('M34 68 Q39 63 44 68 T54 68 T64 68', INK, 3.2),
  tongue: () => S('M35 62 Q50 74 65 62', INK, 3.4) + P('M44 67 L58 67 L58 76 Q58 82 51 82 Q44 82 44 76Z', '#ff6f8a', { stroke: '#c43c5a', 'stroke-width': 1.6 }) + L(51, 70, 51, 77, '#c43c5a', 1.4),
  kiss: () => S('M46 60 Q55 63 48 67 Q56 70 46 74', INK, 3.2),
  smirk: () => S('M38 68 Q52 70 64 60', INK, 3.6),
  grimace: () => R(29, 61, 42, 13, '#fff', 5, { stroke: INK, 'stroke-width': 2.4 }) + S('M30 67.5 L70 67.5 M37 61.5 L37 73.5 M44 61.5 L44 73.5 M51 61.5 L51 73.5 M58 61.5 L58 73.5 M65 61.5 L65 73.5', INK, 1.4),
  zip: () => S('M32 67 L68 67', INK, 3) + S('M36 63 L36 71 M42 63 L42 71 M48 63 L48 71 M54 63 L54 71 M60 63 L60 71', INK, 1.6) + R(63, 63, 8, 8, '#c0c6d2', 1.5, { stroke: INK, 'stroke-width': 1.2 }),
  wail: () => P('M32 78 Q50 52 68 78 Q50 72 32 78Z', '#6b2410'),
  yawn: () => E(50, 70, 8, 11, '#6b2410') + E(50, 76, 5, 3.5, '#ff6f6f'),
  cat: () => S('M38 64 Q44 71 50 64 Q56 71 62 64', INK, 3.2),
  side: () => S('M40 68 Q52 74 62 64', INK, 3.4),
  drool: () => S('M34 63 Q50 75 66 63', INK, 3.4) + P(dropD(58, 66, 7, 12), '#7fd3ff'),
  buck: () => S('M33 62 Q50 76 67 62', INK, 3.4) + R(44, 64, 6, 7, '#fff', 1, { stroke: INK, 'stroke-width': 1.2 }) + R(50, 64, 6, 7, '#fff', 1, { stroke: INK, 'stroke-width': 1.2 }),
  whistle: () => C(56, 67, 4.5, 'none', { stroke: INK, 'stroke-width': 3 }),
  dead: () => S('M36 67 L64 67', INK, 3.4) + P('M50 67 L60 67 L60 74 Q60 79 55 79 Q50 79 50 74Z', '#ff6f8a', { stroke: '#c43c5a', 'stroke-width': 1.4 }),
  teeth: () => R(33, 62, 34, 10, '#fff', 4, { stroke: INK, 'stroke-width': 2.6 }) + L(34, 67, 66, 67, INK, 1.4),
  pout: () => S('M42 69 Q50 64 58 69', INK, 3.2),
  none: () => '',
};

// ── extras ──
const BLUSH = (op = 0.55) => E(25, 58, 7, 4, '#ff7a9c', { opacity: op }) + E(75, 58, 7, 4, '#ff7a9c', { opacity: op });
const heartSmall = (x, y, s, c = '#ff3d6b') => P(heartD(x, y, s, s * 0.9), c, { stroke: shade(c, -0.25), 'stroke-width': 1 });
const sparkle = (x, y, s, c = '#ffc400') => P(`M${x} ${y - s} Q${x + s * 0.18} ${y - s * 0.18} ${x + s} ${y} Q${x + s * 0.18} ${y + s * 0.18} ${x} ${y + s} Q${x - s * 0.18} ${y + s * 0.18} ${x - s} ${y} Q${x - s * 0.18} ${y - s * 0.18} ${x} ${y - s}Z`, c);
const note = (x, y, c = '#7b5cff') => E(x, y, 4.2, 3.2, c, { transform: `rotate(-20 ${x} ${y})` }) + R(x + 3, y - 15, 2.2, 15, c) + P(`M${x + 5.2} ${y - 15} Q${x + 12} ${y - 12} ${x + 10} ${y - 6} Q${x + 9} ${y - 10} ${x + 5.2} ${y - 10}Z`, c);
const EXTRAS = {
  blush: () => BLUSH(),
  blush2: () => BLUSH(0.85),
  tear: () => P(dropD(25, 50, 8, 13), '#5ab8ff', { stroke: '#2a7cc0', 'stroke-width': 1 }),
  tears: () => P('M28 49 Q24 70 30 90 L36 90 Q32 70 35 49Z', '#6fc4ff', { opacity: 0.9 }) + P('M72 49 Q76 70 70 90 L64 90 Q68 70 65 49Z', '#6fc4ff', { opacity: 0.9 }),
  sweat: () => P(dropD(76, 16, 11, 17), '#7fd3ff', { stroke: '#2a8bd0', 'stroke-width': 1.2 }) + E(79, 28, 1.6, 2.6, '#fff', { opacity: 0.8 }),
  hearts: () => heartSmall(4, 10, 16) + heartSmall(80, 4, 13, '#ff6fa8') + heartSmall(84, 70, 12),
  heart1: () => heartSmall(66, 56, 14),
  zzz: () => T(80, 24, 'Z', 16, '#5b6cff', { weight: 900 }) + T(90, 12, 'z', 11, '#5b6cff', { weight: 900 }) + T(70, 34, 'z', 9, '#5b6cff', { weight: 900 }),
  bubble: () => C(62, 74, 6, '#bfe6ff', { opacity: 0.9, stroke: '#5aa9f0', 'stroke-width': 1.2 }) + C(60, 72, 1.6, '#fff'),
  thermo: () => G(R(62, 58, 7, 30, '#fff', 3.5, { stroke: '#8a94a6', 'stroke-width': 1.5 }) + R(64, 70, 3, 14, '#ef4444') + C(65.5, 87, 5, '#ef4444', { stroke: '#8a94a6', 'stroke-width': 1.5 }), { transform: 'rotate(-35 65 72)' }),
  bandage: () => G(R(56, 18, 30, 11, '#f5d2a8', 4, { stroke: '#c99b68', 'stroke-width': 1.2 }) + R(66, 18, 10, 11, '#e8bf8f') + C(69, 22, 0.9, '#c99b68') + C(73, 25, 0.9, '#c99b68'), { transform: 'rotate(35 71 23)' }),
  mask: () => P('M24 56 Q50 50 76 56 L74 76 Q50 90 26 76Z', '#e8f4ff', { stroke: '#9fb4cc', 'stroke-width': 1.6 }) + S('M30 63 Q50 59 70 63 M30 70 Q50 67 70 70', '#b6c8dd', 1.4) + S('M24 58 L10 50 M76 58 L90 50', '#9fb4cc', 2),
  snow: () => S('M83 14 L83 32 M75 18 L91 28 M75 28 L91 18', '#4aa3ff', 2.4),
  fire: () => P('M74 30 Q70 16 80 4 Q80 14 88 16 Q96 24 90 34 Q84 40 76 36Z', '#ff7a1a') + P('M79 32 Q77 24 82 18 Q83 24 87 26 Q90 32 84 35Z', '#ffd23f'),
  steam: () => P(cloudD(2, 4, 26, 16), '#e6e9ef', { stroke: '#a9b3c7', 'stroke-width': 1.2 }) + P(cloudD(72, 4, 26, 16), '#e6e9ef', { stroke: '#a9b3c7', 'stroke-width': 1.2 }),
  party: () => PG([[34, 14], [52, -2], [58, 22]], '#7b5cff', { transform: 'rotate(-18 46 12)' }) + C(49, -1, 4, '#ffd23f', { transform: 'rotate(-18 46 12)' }) + R(10, 20, 4, 8, '#ff6fa8', 1, { transform: 'rotate(30 12 24)' }) + R(82, 14, 4, 8, '#3ec6e0', 1, { transform: 'rotate(-30 84 18)' }) + C(88, 34, 2.5, '#ffc93c') + C(14, 40, 2.5, '#4cbf73') + R(70, 4, 4, 7, '#4cbf73', 1),
  halo: () => E(50, 7, 22, 6, 'none', { stroke: '#ffc400', 'stroke-width': 4 }),
  horns: () => P('M18 26 Q10 8 22 2 Q20 14 30 20Z', '#c0262d') + P('M82 26 Q90 8 78 2 Q80 14 70 20Z', '#c0262d'),
  cowboy: () => P('M8 22 Q50 34 92 22 Q86 30 50 32 Q14 30 8 22Z', '#8a4b22') + P('M26 24 Q28 2 50 4 Q72 2 74 24 Q50 30 26 24Z', '#a86b45') + P('M27 20 Q50 26 73 20 L74 24 Q50 30 26 24Z', '#5a2e12'),
  crown: () => P('M24 20 L28 0 L39 12 L50 -2 L61 12 L72 0 L76 20Z', '#ffc400', { stroke: '#b77d00', 'stroke-width': 1.6, 'stroke-linejoin': 'round' }) + C(50, 13, 3, '#ef4444') + C(36, 15, 2.2, '#3ec6e0') + C(64, 15, 2.2, '#3ec6e0'),
  grad: () => PG([[50, -2], [90, 10], [50, 22], [10, 10]], '#2b2f3a') + P('M28 15 L28 24 Q50 32 72 24 L72 15 L50 22Z', '#3b4152') + S('M88 11 L88 26', '#ffc400', 2) + C(88, 28, 3, '#ffc400'),
  santa: () => P('M14 26 Q30 -4 62 4 Q86 10 94 34 L84 34 Q76 18 62 16 Q36 14 22 30Z', '#e53935') + R(10, 22, 66, 11, '#fff', 5.5, { transform: 'rotate(-6 43 27)' }) + C(91, 36, 6.5, '#fff'),
  headphones: () => S('M14 50 Q14 6 50 6 Q86 6 86 50', '#3b4152', 5) + R(6, 42, 14, 24, '#7b5cff', 6) + R(80, 42, 14, 24, '#7b5cff', 6),
  notes: () => note(86, 30) + note(10, 26, '#ff6fa8'),
  bulb: () => C(84, 14, 11, '#ffe066', { stroke: '#e0a800', 'stroke-width': 1.6 }) + R(79, 24, 10, 7, '#a7b0c0', 2) + S('M80 14 Q84 9 88 14', '#e0a800', 1.6) + S('M70 4 L66 0 M98 4 L100 0 M84 -2 L84 -2', '#ffc400', 2),
  sparkles: () => sparkle(12, 14, 8) + sparkle(88, 20, 7, '#ff6fa8') + sparkle(86, 80, 6, '#3ec6e0'),
  question: () => T(88, 30, '?', 28, '#4a7fe0', { weight: 900, stroke: '#fff', sw: 2 }),
  exclaim: () => T(88, 30, '!', 30, '#ef4444', { weight: 900, stroke: '#fff', sw: 2 }),
  hand: () => P('M28 96 Q22 80 30 72 L46 70 Q54 70 52 76 L40 78 Q48 82 44 90 Q40 96 28 96Z', '#ffd23f', { stroke: '#c48a12', 'stroke-width': 1.6 }) + S('M40 78 L52 82', '#c48a12', 1.4),
  mustache: () => P('M50 60 Q42 54 34 58 Q28 62 24 58 Q26 68 36 66 Q44 66 50 62 Q56 66 64 66 Q74 68 76 58 Q72 62 66 58 Q58 54 50 60Z', '#5a3418'),
  bow: () => P('M50 12 L34 2 Q28 12 34 22Z', '#ff4f8b') + P('M50 12 L66 2 Q72 12 66 22Z', '#ff4f8b') + C(50, 12, 4.5, '#d62f6a'),
  flower: () => C(16, 20, 6, '#ff8dc0') + C(24, 14, 6, '#ff8dc0') + C(24, 26, 6, '#ff8dc0') + C(32, 20, 6, '#ff8dc0') + C(24, 20, 4, '#ffd23f') + P('M70 12 Q76 4 82 12 Q76 18 70 12Z', '#7cd16b'),
  puff: () => P(cloudD(66, 60, 26, 14), '#ffffff', { stroke: '#c5cddb', 'stroke-width': 1.2, opacity: 0.95 }),
  snot: () => P(dropD(46, 52, 7, 11), '#9ee3ff', { opacity: 0.9 }),
  cross: () => S('M74 10 L90 26 M90 10 L74 26', '#ef4444', 3.4),
  check: () => C(85, 17, 12, '#4cbf73') + S('M79 17 L84 22 L92 12', '#fff', 3),
  sun: () => '',
  brow: () => BROWS.raised(),
};

/** One emoticon face. */
function face({ color = 'yellow', eyes = 'dot', brows = null, mouth = 'smile', extras = [], under = [], rot = 0, shape = 'circle' }, uid) {
  const [hi, mid, edge] = FACES[color];
  const defs = rg(`f${uid}`, [[0, hi], [0.62, mid], [1, shade(mid, -0.08)]], 0.42, 0.36, 0.7);
  let base;
  if (shape === 'alien') base = P('M50 6 Q90 6 88 46 Q84 80 50 94 Q16 80 12 46 Q10 6 50 6Z', `url(#f${uid})`, { stroke: edge, 'stroke-width': 2.4 });
  else if (shape === 'robot') base = R(12, 12, 76, 78, `url(#f${uid})`, 16, { stroke: edge, 'stroke-width': 2.4 }) + L(50, 12, 50, 2, edge, 3) + C(50, 3, 4, '#ef4444');
  else if (shape === 'ghost') base = P('M14 92 L14 46 Q14 8 50 8 Q86 8 86 46 L86 92 L74 84 L62 92 L50 84 L38 92 L26 84Z', `url(#f${uid})`, { stroke: edge, 'stroke-width': 2.4 });
  else if (shape === 'pumpkin') base = E(32, 54, 20, 36, mid, { stroke: edge, 'stroke-width': 2 }) + E(68, 54, 20, 36, mid, { stroke: edge, 'stroke-width': 2 }) + E(50, 54, 22, 38, `url(#f${uid})`, { stroke: edge, 'stroke-width': 2 }) + R(46, 10, 8, 10, '#5e9a2c', 2);
  else base = C(50, 52, 43, `url(#f${uid})`, { stroke: edge, 'stroke-width': 2.4 });
  const shine = shape === 'circle' ? E(35, 24, 13, 6.5, '#fff', { opacity: 0.38, transform: 'rotate(-24 35 24)' }) : '';
  const body = (under.map((x) => EXTRAS[x]()).join('')) + base + shine + (brows ? BROWS[brows]() : '') + EYES[eyes]() + MOUTHS[mouth]() + extras.map((x) => EXTRAS[x]()).join('');
  return svg(100, 100, rot ? G(body, { transform: `rotate(${rot} 50 52)` }) : body, defs);
}

// [id, ko, en, keywords, spec]
const FACE_LIST = [
  ['smile', '미소', 'Smile', 'happy 행복 웃음 기쁨', { eyes: 'dot', mouth: 'smile', extras: ['blush'] }],
  ['grin', '활짝 웃음', 'Big Grin', 'happy 행복 이', { eyes: 'dot', mouth: 'grin' }],
  ['laugh', '크게 웃음', 'Laugh', 'lol 하하 웃음', { eyes: 'happy', mouth: 'laugh' }],
  ['joy', '기쁨의 눈물', 'Tears of Joy', 'lol 웃겨 ㅋㅋ', { eyes: 'tearjoy', mouth: 'laugh' }],
  ['rofl', '데굴데굴', 'Rolling Laugh', 'lol 빵 터짐', { eyes: 'tearjoy', mouth: 'laugh', rot: -28 }],
  ['wink', '윙크', 'Wink', 'flirt 장난', { eyes: 'wink', mouth: 'smile', extras: ['blush'] }],
  ['wink-tongue', '메롱 윙크', 'Wink with Tongue', 'tease 장난 메롱', { eyes: 'wink', mouth: 'tongue' }],
  ['shy', '수줍음', 'Shy', 'blush 부끄러움', { eyes: 'happy', mouth: 'small', extras: ['blush2'] }],
  ['love', '하트 눈', 'Heart Eyes', 'love 사랑 반함', { eyes: 'heart', mouth: 'big' }],
  ['kiss', '뽀뽀', 'Kiss', 'love 키스 사랑', { eyes: 'winkL', mouth: 'kiss', extras: ['heart1'] }],
  ['kiss-closed', '눈 감고 뽀뽀', 'Kissing', 'love 사랑 쪽', { eyes: 'closed', mouth: 'kiss', extras: ['blush'] }],
  ['star', '반짝 눈', 'Star-Struck', 'wow 감동 스타', { eyes: 'star', mouth: 'big' }],
  ['cool', '멋짐', 'Cool', 'sunglasses 선글라스 쿨', { eyes: 'sun', mouth: 'smirk' }],
  ['nerd', '공부벌레', 'Nerd', 'glasses 안경 공부', { eyes: 'nerd', mouth: 'buck' }],
  ['thinking', '생각 중', 'Thinking', 'hmm 고민 생각', { eyes: 'side', brows: 'raised', mouth: 'flat', extras: ['hand'] }],
  ['neutral', '무표정', 'Neutral', 'meh 그냥', { eyes: 'dot', mouth: 'flat' }],
  ['blank', '멍', 'Expressionless', 'blank 멍함', { eyes: 'flat', mouth: 'flat' }],
  ['eyeroll', '눈 굴림', 'Eye Roll', 'annoyed 짜증 어이없음', { eyes: 'roll', mouth: 'flat' }],
  ['smirk', '능글', 'Smirk', 'sly 음흉', { eyes: 'half', mouth: 'smirk' }],
  ['relieved', '안도', 'Relieved', 'calm 평온 다행', { eyes: 'closed', mouth: 'smile', extras: ['blush'] }],
  ['sleepy', '졸림', 'Sleepy', 'tired 피곤 졸려', { eyes: 'closed', mouth: 'o', extras: ['bubble'] }],
  ['sleeping', '잠', 'Sleeping', 'sleep zzz 잠 쿨쿨', { eyes: 'closed', mouth: 'o', extras: ['zzz'] }],
  ['yawn', '하품', 'Yawning', 'tired 하품 피곤', { eyes: 'closed', mouth: 'yawn', extras: ['tear'] }],
  ['drool', '군침', 'Drooling', 'yummy 맛있겠다', { eyes: 'happy', mouth: 'drool' }],
  ['sick', '아픔', 'Sick', 'ill 아파 병', { color: 'green', eyes: 'half', mouth: 'wavy', extras: ['sweat'] }],
  ['fever', '열남', 'Fever', 'thermometer 체온 감기', { eyes: 'small', brows: 'worried', mouth: 'frown', extras: ['thermo', 'blush'] }],
  ['hurt', '다침', 'Hurt', 'bandage 반창고 부상', { eyes: 'dot', brows: 'sad', mouth: 'frown', extras: ['bandage'] }],
  ['mask', '마스크', 'Face Mask', 'mask 방역 감기', { eyes: 'dot', mouth: 'none', extras: ['mask'] }],
  ['nauseous', '메스꺼움', 'Nauseous', 'sick 속 울렁', { color: 'green', eyes: 'squint', mouth: 'wavy' }],
  ['cold', '추움', 'Freezing', 'cold 추위 겨울', { color: 'blue', eyes: 'wide', mouth: 'grimace', extras: ['snow'] }],
  ['hot', '더움', 'Hot', 'heat 더위 여름', { color: 'orange', eyes: 'half', mouth: 'tongue', extras: ['sweat'] }],
  ['dizzy', '어지러움', 'Dizzy', 'dizzy 빙글', { eyes: 'spiral', mouth: 'o' }],
  ['party', '파티', 'Party', 'celebrate 축하 생일', { eyes: 'happy', mouth: 'laugh', extras: ['party'] }],
  ['cowboy', '카우보이', 'Cowboy', 'western 모자', { eyes: 'dot', mouth: 'grin', extras: ['cowboy'] }],
  ['monocle', '외알 안경', 'Monocle', 'curious 신사', { eyes: 'mono', brows: 'raised', mouth: 'flat' }],
  ['confused', '혼란', 'Confused', 'puzzled 헷갈림', { eyes: 'dot', brows: 'raised', mouth: 'wavy', extras: ['question'] }],
  ['worried', '걱정', 'Worried', 'anxious 불안 걱정', { eyes: 'dot', brows: 'worried', mouth: 'frown' }],
  ['sad', '슬픔', 'Sad', 'unhappy 우울', { eyes: 'small', brows: 'sad', mouth: 'frown' }],
  ['disappointed', '실망', 'Disappointed', 'down 실망 낙심', { eyes: 'closed', brows: 'sad', mouth: 'frown' }],
  ['crying', '눈물', 'Crying', 'tear 울음 슬픔', { eyes: 'dot', brows: 'sad', mouth: 'frown', extras: ['tear'] }],
  ['sobbing', '엉엉', 'Sobbing', 'cry 통곡 울음', { eyes: 'squint', mouth: 'wail', extras: ['tears'] }],
  ['fearful', '겁먹음', 'Fearful', 'scared 무서움', { color: 'blue', eyes: 'wide', brows: 'worried', mouth: 'sadO', extras: ['sweat'] }],
  ['scream', '비명', 'Screaming', 'horror 공포 으악', { color: 'white', eyes: 'wide', mouth: 'bigO', extras: ['exclaim'] }],
  ['surprised', '놀람', 'Surprised', 'wow 놀라움', { eyes: 'wide', mouth: 'o' }],
  ['astonished', '깜짝', 'Astonished', 'shock 충격 헉', { eyes: 'wide', brows: 'up', mouth: 'bigO' }],
  ['flushed', '당황', 'Flushed', 'embarrassed 민망', { eyes: 'wide', mouth: 'small', extras: ['blush2'] }],
  ['pleading', '부탁해요', 'Pleading', 'please 제발 애교', { eyes: 'shiny', brows: 'worried', mouth: 'pout' }],
  ['angry', '화남', 'Angry', 'mad 화 짜증', { eyes: 'dot', brows: 'angry', mouth: 'frown' }],
  ['rage', '분노', 'Rage', 'furious 격분', { color: 'red', eyes: 'dot', brows: 'angry', mouth: 'grimace', extras: ['steam'] }],
  ['grumpy', '뾰로통', 'Grumpy', 'pout 삐짐', { eyes: 'half', brows: 'angry', mouth: 'pout' }],
  ['devil', '악마', 'Devil', 'evil 장난꾸러기', { color: 'purple', under: ['horns'], eyes: 'dot', brows: 'angry', mouth: 'smirk' }],
  ['angel', '천사', 'Angel', 'innocent 착함 천사', { eyes: 'closed', mouth: 'smile', extras: ['halo', 'blush'] }],
  ['money', '돈', 'Money Eyes', 'rich 돈 부자', { eyes: 'money', mouth: 'grin' }],
  ['zipped', '입 다물기', 'Zipped Mouth', 'secret 비밀 쉿', { eyes: 'dot', mouth: 'zip' }],
  ['grimace', '이 악물기', 'Grimacing', 'awkward 어색', { eyes: 'dot', mouth: 'grimace' }],
  ['sweat-smile', '진땀', 'Sweat Smile', 'nervous 민망 땀', { eyes: 'happy', mouth: 'big', extras: ['sweat'] }],
  ['upside', '거꾸로', 'Upside-Down', 'silly 장난', { eyes: 'dot', mouth: 'smile', rot: 180 }],
  ['hmm', '흠', 'Hmm', 'doubt 의심', { eyes: 'half', brows: 'raised', mouth: 'side' }],
  ['tongue', '메롱', 'Tongue Out', 'playful 장난', { eyes: 'dot', mouth: 'tongue' }],
  ['squint-tongue', '찡긋 메롱', 'Squinting Tongue', 'playful 장난', { eyes: 'squint', mouth: 'tongue' }],
  ['squint-laugh', '깔깔', 'Squinting Laugh', 'lol 깔깔', { eyes: 'squint', mouth: 'laugh' }],
  ['zany', '엉뚱', 'Zany', 'crazy 엉뚱 미침', { eyes: 'crazy', mouth: 'tongue' }],
  ['sparkle', '반짝반짝', 'Sparkling', 'shine 반짝 행복', { eyes: 'happy', mouth: 'big', extras: ['sparkles'] }],
  ['idea', '아이디어', 'Idea', 'bulb 전구 생각', { eyes: 'dot', mouth: 'smile', extras: ['bulb'] }],
  ['graduate', '졸업', 'Graduate', 'graduation 졸업 학사모', { eyes: 'happy', mouth: 'big', extras: ['grad'] }],
  ['king', '왕', 'King', 'crown 왕관 최고', { eyes: 'dot', mouth: 'smile', extras: ['crown'] }],
  ['santa', '산타', 'Santa', 'christmas 크리스마스', { eyes: 'happy', mouth: 'laugh', extras: ['santa'] }],
  ['music', '음악 감상', 'Listening', 'music 음악 헤드폰', { eyes: 'closed', mouth: 'smile', extras: ['headphones', 'notes'] }],
  ['in-love', '사랑에 빠짐', 'In Love', 'love 사랑 하트', { eyes: 'closed', mouth: 'smile', extras: ['blush', 'hearts'] }],
  ['excited', '신남', 'Excited', 'yay 신남 야호', { eyes: 'happy', brows: 'up', mouth: 'laugh', extras: ['exclaim'] }],
  ['shocked', '충격', 'Shocked', 'omg 헉', { color: 'blue', eyes: 'wide', brows: 'up', mouth: 'bigO', extras: ['exclaim'] }],
  ['frozen', '꽁꽁', 'Frozen', 'ice 얼음', { color: 'blue', eyes: 'flat', mouth: 'teeth', extras: ['snow'] }],
  ['on-fire', '열정', 'On Fire', 'passion 열정 불', { color: 'orange', eyes: 'dot', brows: 'angry', mouth: 'grin', extras: ['fire'] }],
  ['ghost', '유령', 'Ghost', 'boo 할로윈', { color: 'white', shape: 'ghost', eyes: 'dot', mouth: 'o' }],
  ['robot', '로봇', 'Robot', 'bot 로봇 AI', { color: 'gray', shape: 'robot', eyes: 'robot', mouth: 'teeth' }],
  ['alien', '외계인', 'Alien', 'ufo 외계', { color: 'green', shape: 'alien', eyes: 'alien', mouth: 'small' }],
  ['pumpkin', '호박', 'Jack-o’-Lantern', 'halloween 할로윈', { color: 'orange', shape: 'pumpkin', eyes: 'tri', mouth: 'none', extras: [] }],
  ['serious', '진지', 'Serious', 'focus 집중', { eyes: 'dot', brows: 'angry', mouth: 'flat' }],
  ['proud', '뿌듯', 'Proud', 'smug 의기양양', { eyes: 'closed', brows: 'up', mouth: 'smirk' }],
  ['sigh', '한숨', 'Sigh', 'phew 휴', { eyes: 'closed', brows: 'sad', mouth: 'o', extras: ['puff'] }],
  ['tired', '지침', 'Tired', 'exhausted 피곤', { eyes: 'half', brows: 'sad', mouth: 'wavy' }],
  ['bored', '심심', 'Bored', 'boring 지루', { eyes: 'half', mouth: 'flat' }],
  ['suspicious', '의심', 'Suspicious', 'doubt 수상', { eyes: 'side', brows: 'angry', mouth: 'flat' }],
  ['silly', '익살', 'Silly', 'goofy 익살', { eyes: 'crazy', mouth: 'grin' }],
  ['beam', '함박웃음', 'Beaming', 'happy 행복', { eyes: 'happy', mouth: 'big', extras: ['blush'] }],
  ['touched', '감동', 'Touched', 'moved 감동 고마움', { eyes: 'shiny', mouth: 'smile', extras: ['blush'] }],
  ['mustache', '콧수염', 'Mustache', 'gentleman 아저씨', { eyes: 'dot', mouth: 'small', extras: ['mustache'] }],
  ['bow', '리본', 'Bow', 'cute 귀여움 리본', { eyes: 'dot', mouth: 'smile', extras: ['bow', 'blush'] }],
  ['flower', '꽃 장식', 'Flower', 'spring 봄 꽃', { eyes: 'closed', mouth: 'smile', extras: ['flower', 'blush'] }],
  ['dead', '기절', 'Knocked Out', 'ko 뻗음', { eyes: 'x', mouth: 'dead' }],
  ['hungry', '배고픔', 'Hungry', 'food 배고파', { eyes: 'shiny', mouth: 'drool' }],
  ['yum', '냠냠', 'Yummy', 'delicious 맛있다', { eyes: 'happy', mouth: 'tongue', extras: ['blush'] }],
  ['whistle', '휘파람', 'Whistling', 'innocent 모른 척', { eyes: 'closed', mouth: 'whistle', extras: ['notes'] }],
  ['sniffle', '훌쩍', 'Sniffling', 'cold 감기 콧물', { eyes: 'half', brows: 'sad', mouth: 'pout', extras: ['snot'] }],
  ['ok', '좋아요', 'All Good', 'ok check 확인 좋음', { eyes: 'happy', mouth: 'smile', extras: ['check'] }],
  ['no', '안 돼요', 'No Way', 'no 거절 안돼', { eyes: 'dot', brows: 'angry', mouth: 'pout', extras: ['cross'] }],
];

// ── animal faces ──
function animal(spec, uid) {
  const { head, ear = 'round', earIn = '#ffb3c6', muzzle = null, nose = '#3a2a24', extra = '', eye = 'dot', mouth = 'cat', earC = head, cheeks = true, top = '' } = spec;
  const dark = shade(head, -0.3);
  const defs = rg(`a${uid}`, [[0, shade(head, 0.25)], [0.7, head], [1, shade(head, -0.06)]], 0.42, 0.38, 0.7);
  let ears = '';
  const st = { stroke: dark, 'stroke-width': 2 };
  if (ear === 'round') ears = C(22, 22, 13, earC, st) + C(78, 22, 13, earC, st) + C(22, 22, 7, earIn) + C(78, 22, 7, earIn);
  if (ear === 'pointy') ears = PG([[12, 40], [18, 4], [42, 22]], earC, st) + PG([[88, 40], [82, 4], [58, 22]], earC, st) + PG([[18, 34], [21, 13], [35, 24]], earIn) + PG([[82, 34], [79, 13], [65, 24]], earIn);
  if (ear === 'long') ears = E(34, 14, 8, 22, earC, st) + E(66, 14, 8, 22, earC, st) + E(34, 15, 4, 16, earIn) + E(66, 15, 4, 16, earIn);
  if (ear === 'floppy') ears = P('M16 26 Q2 40 8 64 Q16 66 22 52 Z', earC, st) + P('M84 26 Q98 40 92 64 Q84 66 78 52 Z', earC, st);
  if (ear === 'side') ears = E(10, 50, 10, 8, earC, st) + E(90, 50, 10, 8, earC, st) + E(10, 50, 5, 4, earIn) + E(90, 50, 5, 4, earIn);
  if (ear === 'big') ears = E(14, 48, 16, 24, earC, st) + E(86, 48, 16, 24, earC, st) + E(14, 48, 10, 17, earIn) + E(86, 48, 10, 17, earIn);
  if (ear === 'horn') ears = P('M24 22 Q18 6 26 0 Q30 10 34 18Z', '#f3e3c3', st) + P('M76 22 Q82 6 74 0 Q70 10 66 18Z', '#f3e3c3', st) + E(12, 40, 10, 6, earC, st) + E(88, 40, 10, 6, earC, st);
  const headEl = spec.headShape ? spec.headShape(`url(#a${uid})`, st) : C(50, 54, 38, `url(#a${uid})`, st);
  const eyes = eye === 'dot' ? dotEye(37, 50, 0.85) + dotEye(63, 50, 0.85) : eye === 'big' ? wideEye(37, 48, 0, 1, 9, 10) + wideEye(63, 48, 0, 1, 9, 10) : eye === 'happy' ? arcUp(37, 51) + arcUp(63, 51) : eye;
  const mz = muzzle ? E(50, 68, 17, 12, muzzle) : '';
  const mouthEl = mouth === 'cat' ? S('M42 70 Q46 75 50 70 Q54 75 58 70', INK, 2.6) : mouth === 'smile' ? S('M42 70 Q50 77 58 70', INK, 2.6) : mouth;
  const noseEl = nose ? E(50, 63, 4.5, 3.4, nose) : '';
  return svg(100, 100, ears + headEl + top + mz + extra + eyes + noseEl + mouthEl + (cheeks ? E(26, 64, 6, 3.5, '#ff7a9c', { opacity: 0.45 }) + E(74, 64, 6, 3.5, '#ff7a9c', { opacity: 0.45 }) : ''), defs);
}
const ANIMAL_LIST = [
  ['cat', '고양이', 'Cat', '야옹 냥이 pet', { head: '#ffb75e', ear: 'pointy', extra: S('M14 60 L30 63 M14 68 L30 67 M86 60 L70 63 M86 68 L70 67', '#8a5a2a', 1.6) + S('M44 22 L46 30 M50 20 L50 30 M56 22 L54 30', '#d9822b', 3) }],
  ['dog', '강아지', 'Dog', '멍멍 puppy pet', { head: '#e8c39e', ear: 'floppy', earC: '#a86b45', muzzle: '#fff4e6', mouth: 'smile', extra: E(66, 42, 10, 9, '#a86b45', { opacity: 0.6 }) }],
  ['bear', '곰', 'Bear', '곰돌이 teddy', { head: '#b07a4f', ear: 'round', earIn: '#e8c39e', muzzle: '#e8c39e', mouth: 'smile', cheeks: false }],
  ['panda', '판다', 'Panda', '대나무 china', { head: '#ffffff', ear: 'round', earC: '#2b2f3a', earIn: '#2b2f3a', extra: E(36, 50, 9, 11, '#2b2f3a', { transform: 'rotate(25 36 50)' }) + E(64, 50, 9, 11, '#2b2f3a', { transform: 'rotate(-25 64 50)' }), eye: C(37, 50, 3.5, '#fff') + C(63, 50, 3.5, '#fff') + C(37.5, 50, 2, INK) + C(62.5, 50, 2, INK), mouth: 'smile' }],
  ['rabbit', '토끼', 'Rabbit', '토끼 bunny 깡총', { head: '#f4f1f8', ear: 'long', mouth: 'cat', extra: R(46, 72, 8, 6, '#fff', 1, { stroke: '#c8c3d6', 'stroke-width': 1 }) }],
  ['fox', '여우', 'Fox', '여우 숲', { head: '#ff8a3d', ear: 'pointy', earIn: '#fff1e0', extra: P('M14 56 Q30 56 50 82 Q70 56 86 56 Q86 86 50 92 Q14 86 14 56Z', '#fff4e6'), mouth: 'smile' }],
  ['pig', '돼지', 'Pig', '꿀꿀 돼지', { head: '#ffb3c6', ear: 'pointy', earIn: '#ff8fb0', nose: null, mouth: 'smile', extra: E(50, 64, 11, 8, '#ff8fb0', { stroke: '#e0668c', 'stroke-width': 1.6 }) + E(46, 64, 2, 3, '#c24a72') + E(54, 64, 2, 3, '#c24a72') }],
  ['frog', '개구리', 'Frog', '개굴 green', { head: '#7cd16b', ear: 'none', nose: null, cheeks: true, headShape: (f, st) => E(50, 60, 40, 32, f, st) + C(32, 32, 14, f, st) + C(68, 32, 14, f, st), eye: C(32, 32, 9, '#fff') + C(68, 32, 9, '#fff') + C(32, 33, 5, INK) + C(68, 33, 5, INK) + C(33.5, 31, 1.6, '#fff') + C(69.5, 31, 1.6, '#fff'), mouth: S('M30 66 Q50 82 70 66', INK, 3) }],
  ['monkey', '원숭이', 'Monkey', '원숭이 바나나', { head: '#9a6440', ear: 'side', earIn: '#f1c9a5', extra: P('M24 56 Q24 36 40 38 Q50 44 60 38 Q76 36 76 56 Q76 86 50 88 Q24 86 24 56Z', '#f1c9a5'), mouth: 'smile', cheeks: false }],
  ['lion', '사자', 'Lion', '사자 king 왕', { head: '#ffc75e', ear: 'round', earIn: '#ffb03b', under: '', headShape: (f, st) => P(polyD(Array.from({ length: 28 }, (_, i) => { const a = (i / 28) * Math.PI * 2, r = i % 2 ? 46 : 38; return [50 + r * Math.cos(a), 54 + r * Math.sin(a)]; })), '#d9822b') + C(50, 54, 32, f, st), muzzle: '#fff1d6', mouth: 'smile' }],
  ['tiger', '호랑이', 'Tiger', '호랑이 어흥', { head: '#ffa43a', ear: 'round', earIn: '#fff1e0', muzzle: '#fff4e6', mouth: 'smile', extra: S('M50 18 L50 28 M42 20 L44 28 M58 20 L56 28 M14 50 L24 52 M14 58 L24 58 M86 50 L76 52 M86 58 L76 58', '#3a2a24', 3) }],
  ['mouse', '생쥐', 'Mouse', '쥐 찍찍', { head: '#c3c8d4', ear: 'big', earIn: '#ffb3c6', mouth: 'cat', nose: '#ff7a9c', extra: S('M16 62 L32 64 M16 70 L32 68 M84 62 L68 64 M84 70 L68 68', '#6b7280', 1.4) }],
  ['koala', '코알라', 'Koala', '코알라 호주', { head: '#a9b3c0', ear: 'big', earIn: '#eef1f5', nose: null, mouth: 'smile', extra: E(50, 62, 8, 10, '#3a3f55') }],
  ['chick', '병아리', 'Chick', '삐약 병아리 봄', { head: '#ffe066', ear: 'none', nose: null, mouth: PG([[42, 64], [58, 64], [50, 74]], '#ff9f43', { stroke: '#d9740d', 'stroke-width': 1.4 }), top: P('M46 18 Q50 6 54 18 Q58 8 60 20', '#e8b400', { stroke: '#c48a12', 'stroke-width': 1.2 }) }],
  ['penguin', '펭귄', 'Penguin', '펭귄 남극', { head: '#2f3a52', ear: 'none', nose: null, extra: P('M50 34 Q30 30 24 52 Q22 80 50 88 Q78 80 76 52 Q70 30 50 34Z', '#ffffff'), mouth: PG([[42, 62], [58, 62], [50, 70]], '#ff9f43', { stroke: '#d9740d', 'stroke-width': 1.2 }) }],
  ['owl', '부엉이', 'Owl', '부엉이 밤 지혜', { head: '#a86b45', ear: 'pointy', earIn: '#7a4a2a', nose: null, cheeks: false, eye: C(36, 48, 12, '#fff', { stroke: '#e0a800', 'stroke-width': 3 }) + C(64, 48, 12, '#fff', { stroke: '#e0a800', 'stroke-width': 3 }) + C(36, 49, 5, INK) + C(64, 49, 5, INK), mouth: PG([[45, 60], [55, 60], [50, 70]], '#ffb300'), extra: S('M36 76 l4 4 l4 -4 M48 78 l4 4 l4 -4 M60 76 l4 4 l4 -4', '#7a4a2a', 2) }],
  ['cow', '소', 'Cow', '소 음메 우유', { head: '#ffffff', ear: 'horn', earC: '#ffffff', nose: null, extra: E(30, 40, 10, 8, '#3a3f55') + E(70, 34, 7, 6, '#3a3f55') + E(50, 70, 20, 13, '#ffc2d1') + E(43, 70, 2.5, 3, '#c24a72') + E(57, 70, 2.5, 3, '#c24a72'), mouth: '', cheeks: false }],
  ['unicorn', '유니콘', 'Unicorn', '유니콘 무지개 꿈', { head: '#ffffff', ear: 'pointy', earIn: '#ffc2e0', top: P('M42 22 L50 -4 L58 22Z', '#ffd23f', { stroke: '#d9a300', 'stroke-width': 1.2 }) + S('M45 14 L55 10 M44 18 L56 14', '#d9a300', 1.2) + P('M58 20 Q76 14 86 30 Q78 28 74 34 Q70 26 60 28Z', '#c79bff') + P('M60 24 Q72 22 78 34 Q72 34 70 40 Q66 32 62 32Z', '#7fd3ff'), mouth: 'smile' }],
  ['hamster', '햄스터', 'Hamster', '햄찌 귀여움', { head: '#f4b671', ear: 'round', earIn: '#ffc2d1', extra: E(50, 72, 26, 18, '#fff4e6'), mouth: 'cat', nose: '#ff7a9c' }],
  ['raccoon', '너구리', 'Raccoon', '너구리 숲', { head: '#a9b3c0', ear: 'pointy', earIn: '#5b6372', extra: P('M18 50 Q34 38 50 50 Q66 38 82 50 Q72 60 50 56 Q28 60 18 50Z', '#3a3f55') + E(50, 70, 14, 10, '#f1f3f7'), eye: C(37, 50, 3.6, '#fff') + C(63, 50, 3.6, '#fff') + C(37, 50, 2.2, INK) + C(63, 50, 2.2, INK), mouth: 'smile' }],
  ['wolf', '늑대', 'Wolf', '늑대 아우', { head: '#8f9bb0', ear: 'pointy', earIn: '#d7dce6', extra: P('M20 58 Q36 54 50 86 Q64 54 80 58 Q78 86 50 92 Q22 86 20 58Z', '#eef1f5'), mouth: 'smile' }],
  ['sheep', '양', 'Sheep', '양 메에 구름', { head: '#fff6e8', ear: 'side', earC: '#4a3f3a', earIn: '#6b5a52', top: [20, 32, 44, 56, 68, 80].map((x, i) => C(x, 22 + (i % 2) * 4, 10, '#ffffff', { stroke: '#d9cfc2', 'stroke-width': 1.4 })).join(''), mouth: 'smile' }],
  ['elephant', '코끼리', 'Elephant', '코끼리 코', { head: '#9fb3cc', ear: 'big', earC: '#8aa1bd', earIn: '#ffc2d1', nose: null, mouth: '', extra: P('M44 58 Q44 86 30 90 Q36 94 46 88 Q56 80 56 58Z', '#9fb3cc', { stroke: '#6f85a3', 'stroke-width': 1.6 }) + S('M34 66 Q38 70 42 66 M58 66 Q62 70 66 66', INK, 2) }],
  ['octopus', '문어', 'Octopus', '문어 바다', { head: '#ff7aa2', ear: 'none', nose: null, headShape: (f, st) => [14, 30, 46, 62, 78].map((x) => P(`M${x} 64 Q${x - 2} 92 ${x + 6} 94 Q${x + 12} 92 ${x + 10} 64Z`, '#ff5c8d', st)).join('') + E(50, 46, 36, 34, f, st), mouth: 'smile', extra: C(66, 26, 4, '#fff', { opacity: 0.6 }) }],
];

// ── hands & hearts ──
const SKIN = '#ffc86b', SKD = '#c48a12';
const hand = (body) => svg(100, 100, G(body, { fill: SKIN, stroke: SKD, 'stroke-width': 2.2, 'stroke-linejoin': 'round' }));
const HANDS = [
  ['thumbs-up', '최고', 'Thumbs Up', 'like good 좋아요 엄지', hand('<path d="M30 46 L44 46 L54 18 Q62 14 64 24 L60 42 L80 42 Q88 44 86 52 Q90 58 84 62 Q88 68 82 72 Q84 80 76 82 L44 82 L30 82Z"/><rect x="14" y="44" width="16" height="42" rx="3" fill="#4a7fe0" stroke="#2c56a8"/>')],
  ['thumbs-down', '별로', 'Thumbs Down', 'dislike bad 싫어요', hand('<g transform="rotate(180 50 52)"><path d="M30 46 L44 46 L54 18 Q62 14 64 24 L60 42 L80 42 Q88 44 86 52 Q90 58 84 62 Q88 68 82 72 Q84 80 76 82 L44 82 L30 82Z"/><rect x="14" y="44" width="16" height="42" rx="3" fill="#ef5350" stroke="#b8331f"/></g>')],
  ['clap', '박수', 'Clapping', 'applause 박수 축하', hand('<g transform="rotate(-18 34 56)"><path d="M22 92 Q16 80 18 62 L18 30 Q18 22 25 22 Q32 22 32 30 L32 50 L34 22 Q34 14 41 14 Q48 14 47 22 L46 50 L50 30 Q51 24 57 25 Q62 27 60 34 L54 70 Q50 92 30 94Z"/></g><g transform="rotate(18 66 56)"><path d="M78 92 Q84 80 82 62 L82 30 Q82 22 75 22 Q68 22 68 30 L68 50 L66 22 Q66 14 59 14 Q52 14 53 22 L54 50 L50 30 Q49 24 43 25 Q38 27 40 34 L46 70 Q50 92 70 94Z"/></g><path d="M50 4 V12 M38 8 L42 14 M62 8 L58 14" fill="none" stroke="#ffc400" stroke-width="3" stroke-linecap="round"/>')],
  ['wave', '안녕', 'Waving Hand', 'hello hi bye 인사', hand('<path d="M28 84 Q16 66 22 46 L30 30 Q34 24 38 30 L36 44 L42 18 Q46 12 50 18 L48 42 L56 14 Q60 8 64 14 L58 44 L68 22 Q72 16 76 22 L66 54 Q76 50 80 58 L68 76 Q54 94 28 84Z"/><path d="M80 20 Q88 26 86 36 M86 12 Q96 22 94 36" fill="none" stroke="#4a7fe0" stroke-width="3" stroke-linecap="round"/>')],
  ['ok-hand', 'OK', 'OK Hand', 'ok 좋아 확인', hand('<path d="M34 88 Q22 74 26 56 L30 42 Q26 30 36 28 Q46 28 48 40 Q52 34 58 36 L60 22 Q62 14 68 16 Q72 18 72 26 L70 44 L76 26 Q80 20 84 26 L78 54 Q74 80 54 88Z"/><circle cx="40" cy="44" r="7" fill="#fff" stroke="#c48a12"/>')],
  ['victory', '브이', 'Victory', 'peace v 승리 평화', hand('<path d="M32 88 Q22 72 28 56 L38 50 L30 14 Q30 8 36 8 Q42 8 44 16 L50 44 L58 12 Q62 6 68 8 Q72 12 70 18 L62 50 Q74 52 72 62 L68 76 Q58 94 32 88Z"/>')],
  ['fist', '주먹', 'Raised Fist', 'power 힘 파이팅', hand('<path d="M26 50 Q24 34 36 34 L66 34 Q78 34 78 46 L78 64 Q78 86 56 88 L40 88 Q26 86 26 70Z"/><path d="M36 34 L36 50 M48 34 L48 50 M60 34 L60 50 M26 54 Q40 50 50 58" fill="none"/>')],
  ['point-up', '가리키기', 'Pointing Up', 'point index 위 주목 집게손가락', hand('<path d="M30 52 L30 14 Q30 6 37 6 Q44 6 44 14 L44 46 L72 46 Q82 46 82 56 L82 74 Q82 92 62 92 L46 92 Q28 92 28 74Z"/><path d="M44 56 Q60 54 78 57 M44 66 Q60 64 80 67 M46 76 Q60 74 78 77" fill="none"/><path d="M28 62 Q16 58 16 68 Q18 78 32 80 L44 80 Q50 76 44 70Z"/>')],
  ['pray', '감사', 'Folded Hands', 'thanks please 감사 기도', hand('<path d="M50 20 Q44 14 40 22 L30 58 Q26 72 34 82 L46 92 L50 92Z"/><path d="M50 20 Q56 14 60 22 L70 58 Q74 72 66 82 L54 92 L50 92Z"/><path d="M24 18 L20 10 M30 12 L30 4 M76 18 L80 10 M70 12 L70 4" fill="none" stroke="#ffc400" stroke-width="3" stroke-linecap="round"/>')],
  ['muscle', '힘', 'Flexed Biceps', 'strong 근육 파이팅', hand('<path d="M8 90 L8 72 Q8 58 24 56 L42 54 Q42 40 46 30 L50 16 Q52 8 60 8 L74 10 Q84 12 82 22 L78 30 Q74 36 66 34 L64 50 Q84 50 90 66 Q94 86 72 90Z"/><path d="M50 18 L62 20 M48 26 L60 28 M56 64 Q66 56 78 64" fill="none"/>')],
  ['handshake', '악수', 'Handshake', 'deal partner 협력 거래', svg(100, 100, P('M6 40 L30 34 L50 44 L70 34 L94 40 L94 66 L74 70 L56 84 Q48 90 40 82 L22 68 L6 66Z', SKIN, { stroke: SKD, 'stroke-width': 2.2, 'stroke-linejoin': 'round' }) + S('M50 44 L36 58 Q42 64 50 56 L58 50 M44 70 L52 62 M50 76 L58 68 M38 64 L46 56', SKD, 2.2) + R(0, 36, 12, 34, '#4a7fe0', 2) + R(88, 36, 12, 34, '#26b5a6', 2))],
  ['rock-on', '록 손짓', 'Rock On', 'rock music concert 락 공연 콘서트', hand('<path d="M20 30 Q14 22 22 18 Q30 16 34 26 L44 46 L62 44 L72 18 Q76 10 84 14 Q88 18 86 26 L78 58 Q74 82 52 84 Q32 86 28 68Z"/><path d="M44 46 L44 60 M54 45 L54 60 M64 46 L64 60" fill="none"/>')],
];
const heartItem = (id, ko, en, kw, body, defs = '') => [id, ko, en, kw, svg(100, 100, body, defs)];
const HEARTS = [
  heartItem('heart-red', '빨간 하트', 'Red Heart', 'love 사랑', P(heartD(8, 12, 84, 80), 'url(#h1)') + E(30, 30, 10, 6, '#fff', { opacity: 0.5, transform: 'rotate(-30 30 30)' }), lg('h1', ['#ff6b81', '#e8193c'])),
  heartItem('heart-pink', '분홍 하트', 'Pink Heart', 'love 사랑 귀여움', P(heartD(8, 12, 84, 80), 'url(#h1)') + E(30, 30, 10, 6, '#fff', { opacity: 0.55, transform: 'rotate(-30 30 30)' }), lg('h1', ['#ffb3d1', '#ff5c9d'])),
  heartItem('heart-sparkle', '반짝 하트', 'Sparkling Heart', 'love shine 반짝', P(heartD(12, 16, 76, 72), 'url(#h1)') + sparkle(16, 14, 9, '#ffd23f') + sparkle(86, 22, 7, '#ffd23f') + sparkle(82, 80, 6, '#fff'), lg('h1', ['#ff8fc4', '#ff3d8b'])),
  heartItem('heart-arrow', '큐피드 하트', 'Heart with Arrow', 'cupid valentine 발렌타인', S('M8 84 L92 14', '#a86b45', 4) + PG([[92, 14], [78, 16], [88, 26]], '#a86b45') + P(heartD(16, 18, 68, 64), 'url(#h1)') + S('M40 58 L8 84', '#a86b45', 4) + P('M8 84 L4 74 L12 78Z M8 84 L18 88 L14 80Z', '#ffc93c'), lg('h1', ['#ff6b81', '#e8193c'])),
  heartItem('heart-broken', '깨진 하트', 'Broken Heart', 'sad breakup 이별', P(heartD(8, 12, 84, 80), 'url(#h1)', { transform: '' }) + P('M50 25 L42 42 L56 54 L44 70 L50 88', 'none', { stroke: '#fff', 'stroke-width': 4, 'stroke-linejoin': 'round' }), lg('h1', ['#ff6b81', '#c8102e'])),
  heartItem('heart-ribbon', '리본 하트', 'Heart with Ribbon', 'gift love 선물', P(heartD(8, 14, 84, 80), 'url(#h1)') + R(46, 14, 8, 78, '#ffd23f', 0, { transform: '' }) + P('M50 20 L34 8 Q28 18 36 26Z M50 20 L66 8 Q72 18 64 26Z', '#ffd23f', { stroke: '#d9a300', 'stroke-width': 1.4 }), lg('h1', ['#ff8fb0', '#f0386b'])),
  heartItem('heart-double', '두 하트', 'Two Hearts', 'love couple 커플', P(heartD(4, 26, 58, 54), 'url(#h1)') + P(heartD(40, 10, 54, 50), 'url(#h2)', { stroke: '#fff', 'stroke-width': 2.5 }), lg('h1', ['#ff6b81', '#e8193c']) + lg('h2', ['#ffb3d1', '#ff5c9d'])),
  heartItem('heart-beat', '두근두근', 'Beating Heart', 'pulse love 설렘', P(heartD(18, 20, 64, 60), 'url(#h1)') + S('M8 30 Q2 50 10 64 M92 30 Q98 50 90 64', '#ff6b81', 3) + S('M14 36 Q10 50 16 58 M86 36 Q90 50 84 58', '#ffb3c6', 2.5), lg('h1', ['#ff6b81', '#e8193c'])),
  heartItem('heart-rainbow', '무지개 하트', 'Rainbow Heart', 'pride rainbow 무지개', P(heartD(8, 12, 84, 80), 'url(#h1)'), lg('h1', [[0, '#ff5a5f'], [0.2, '#ff9f43'], [0.4, '#ffd23f'], [0.6, '#4cbf73'], [0.8, '#4a7fe0'], [1, '#9b6fe0']], 90)),
  heartItem('heart-gold', '황금 하트', 'Golden Heart', 'gold precious 금', P(heartD(8, 12, 84, 80), 'url(#h1)', { stroke: '#b77d00', 'stroke-width': 2 }) + E(30, 30, 10, 6, '#fff', { opacity: 0.6, transform: 'rotate(-30 30 30)' }), lg('h1', ['#fff0a8', '#ffc400', '#d99400'])),
  heartItem('heart-hands', '손 하트', 'Heart Hands', 'love finger heart 손하트', P('M50 86 L20 54 Q8 40 18 28 Q28 18 40 26 L50 34 L60 26 Q72 18 82 28 Q92 40 80 54Z', 'none', { stroke: SKD, 'stroke-width': 10, 'stroke-linejoin': 'round' }) + P('M50 86 L20 54 Q8 40 18 28 Q28 18 40 26 L50 34 L60 26 Q72 18 82 28 Q92 40 80 54Z', 'none', { stroke: SKIN, 'stroke-width': 7, 'stroke-linejoin': 'round' }) + P(heartD(34, 36, 32, 28), '#ff3d6b')),
  heartItem('heart-mail', '러브레터', 'Love Letter', 'letter mail 편지 고백', R(10, 26, 80, 56, '#fff8ef', 4, { stroke: '#d9b38c', 'stroke-width': 2 }) + P('M10 28 L50 58 L90 28', '#fff', { stroke: '#d9b38c', 'stroke-width': 2, 'stroke-linejoin': 'round' }) + P(heartD(38, 46, 24, 22), '#ff3d6b')),
];

export function emoticonItems() {
  const out = [];
  FACE_LIST.forEach(([id, ko, en, kw, spec], i) => out.push({ id: `emo-${id}`, ko, en, kw: `emoticon emoji face 이모티콘 얼굴 ${kw}`, svg: face(spec, i) }));
  ANIMAL_LIST.forEach(([id, ko, en, kw, spec], i) => out.push({ id: `emo-${id}`, ko, en, kw: `emoticon animal 이모티콘 동물 ${kw}`, svg: animal(spec, i) }));
  return out;
}
export function handHeartItems() {
  return [...HANDS, ...HEARTS].map(([id, ko, en, kw, s]) => ({ id: `hh-${id}`, ko, en, kw: `hand heart 손 하트 ${kw}`, svg: s }));
}
export { face as _face };
