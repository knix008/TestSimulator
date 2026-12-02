// Keynote-style shape library (package fillline): 300+ original silhouette shapes in 13
// categories, drawn in code from primitives on a 100 × 100 grid. DOM-free.
//
// A shape is a list of parts painted in order — filled outlines (all clockwise, so they unite under
// the non-zero rule) and cut-outs X(…) that remove what was painted before them. libraryThumb() draws it with an SVG mask; libraryPath() unites the
// parts into one evenodd outline (render/pathBool.js) for the inserted freeform.
import { flattenCmds, parsePath, booleanOp, ringsToBoxPath } from './pathBool.js';

const f = (v) => Math.round(v * 100) / 100;
const DEG = Math.PI / 180;
function cwPts(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length]; a += x1 * y2 - x2 * y1; }
  return a < 0 ? pts.slice().reverse() : pts;
}
// ── primitives (path strings, clockwise on screen) ──
const P = (pts) => `M${cwPts(pts).map(([x, y]) => `${f(x)} ${f(y)}`).join(' L')} Z`;
const E = (cx, cy, rx, ry) => `M${f(cx + rx)} ${f(cy)} A${f(rx)} ${f(ry)} 0 1 1 ${f(cx - rx)} ${f(cy)} A${f(rx)} ${f(ry)} 0 1 1 ${f(cx + rx)} ${f(cy)} Z`;
const C = (cx, cy, r) => E(cx, cy, r, r);
const R = (x, y, w, h, r = 0) => {
  if (!r) return P([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
  r = Math.min(r, w / 2, h / 2);
  return `M${f(x + r)} ${f(y)} L${f(x + w - r)} ${f(y)} A${f(r)} ${f(r)} 0 0 1 ${f(x + w)} ${f(y + r)} L${f(x + w)} ${f(y + h - r)} A${f(r)} ${f(r)} 0 0 1 ${f(x + w - r)} ${f(y + h)} L${f(x + r)} ${f(y + h)} A${f(r)} ${f(r)} 0 0 1 ${f(x)} ${f(y + h - r)} L${f(x)} ${f(y + r)} A${f(r)} ${f(r)} 0 0 1 ${f(x + r)} ${f(y)} Z`;
};
const RG = (cx, cy, n, r, rot = -90) => P(Array.from({ length: n }, (_, i) => [cx + r * Math.cos((rot + (360 * i) / n) * DEG), cy + r * Math.sin((rot + (360 * i) / n) * DEG)]));
const ST = (cx, cy, n, ro, ri, rot = -90) => P(Array.from({ length: n * 2 }, (_, i) => { const r = i % 2 ? ri : ro, a = (rot + (180 * i) / n) * DEG; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }));
/** A thick segment with round ends (capsule). */
const L = (x1, y1, x2, y2, w) => {
  const a = Math.atan2(y2 - y1, x2 - x1), r = w / 2, nx = -Math.sin(a) * r, ny = Math.cos(a) * r;
  return `M${f(x1 + nx)} ${f(y1 + ny)} L${f(x2 + nx)} ${f(y2 + ny)} A${f(r)} ${f(r)} 0 0 0 ${f(x2 - nx)} ${f(y2 - ny)} L${f(x1 - nx)} ${f(y1 - ny)} A${f(r)} ${f(r)} 0 0 0 ${f(x1 + nx)} ${f(y1 + ny)} Z`;
};
const fixL = (d) => { const pts = flattenCmds(parsePath(d), 2)[0]?.pts || []; return P(pts); };
const LL = (...a) => fixL(L(...a));
/** Thick polyline: capsules joined. */
const PL = (pts, w) => pts.slice(1).map((p, i) => LL(pts[i][0], pts[i][1], p[0], p[1], w));
/** Pie sector (degrees, clockwise from 3 o'clock). */
const SEC = (cx, cy, r, a0, a1) => { const pts = [[cx, cy]]; for (let a = a0; a <= a1 + 0.01; a += Math.max(2, (a1 - a0) / 40)) pts.push([cx + r * Math.cos(a * DEG), cy + r * Math.sin(a * DEG)]); return P(pts); };
/** Ring band between two radii over an angle range. */
const ARC = (cx, cy, r1, r2, a0, a1) => { const o = [], i = []; for (let a = a0; a <= a1 + 0.01; a += Math.max(2, (a1 - a0) / 40)) { o.push([cx + r2 * Math.cos(a * DEG), cy + r2 * Math.sin(a * DEG)]); i.unshift([cx + r1 * Math.cos(a * DEG), cy + r1 * Math.sin(a * DEG)]); } return P([...o, ...i]); };
const HEART = (cx, cy, s) => P(Array.from({ length: 64 }, (_, k) => { const t = (k / 64) * 2 * Math.PI; return [cx + s * 16 * Math.sin(t) ** 3 / 17, cy - (s * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))) / 17]; }));
const DROP = (cx, cy, r) => P([...Array.from({ length: 33 }, (_, k) => { const a = (-30 + (240 * k) / 32) * DEG; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }), [cx, cy - r * 2.1]]);
const LEAF = (cx, cy, l, w, rot = 0) => P(Array.from({ length: 40 }, (_, k) => { const t = (k / 40) * 2 * Math.PI; const x = (l / 2) * Math.cos(t), y = (w / 2) * Math.sin(t) * Math.abs(Math.cos(t / 2)) ** 0.3; const a = rot * DEG; return [cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)]; }));
const CLOUD = (cx, cy, s) => [C(cx - 0.5 * s, cy + 0.1 * s, 0.45 * s), C(cx, cy - 0.2 * s, 0.6 * s), C(cx + 0.55 * s, cy + 0.08 * s, 0.45 * s), R(cx - 0.9 * s, cy + 0.05 * s, 1.85 * s, 0.5 * s, 0.25 * s)];
const GEAR = (cx, cy, n, ro, ri) => P(Array.from({ length: n * 4 }, (_, i) => { const r = i % 4 < 2 ? ro : ri, a = ((360 * Math.floor(i / 2)) / (n * 2) + (i % 2 ? 360 / (n * 2) * 0.55 : 0) - 90) * DEG; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }));
const X = (d) => (Array.isArray(d) ? d.flat(Infinity).map((x) => ({ cut: x })) : { cut: d });
const flat = (a) => a.flat(Infinity);

const S = (id, cat, ko, en, parts, kw = '') => ({ id, cat, ko, en, kw, parts: flat([parts]) });

export const LIBRARY_CATS = [
  { id: 'objects', ko: '사물', en: 'Objects' }, { id: 'animals', ko: '동물', en: 'Animals' }, { id: 'nature', ko: '자연', en: 'Nature' },
  { id: 'symbols', ko: '기호', en: 'Symbols' }, { id: 'education', ko: '교육', en: 'Education' }, { id: 'arts', ko: '예술', en: 'Arts' },
  { id: 'science', ko: '과학', en: 'Science' }, { id: 'people', ko: '사람', en: 'People' }, { id: 'places', ko: '장소', en: 'Places' },
  { id: 'transportation', ko: '교통', en: 'Transportation' }, { id: 'work', ko: '업무', en: 'Work' }, { id: 'food', ko: '음식', en: 'Food' },
  { id: 'activities', ko: '활동', en: 'Activities' },
];

const person = (cx, sc = 1) => [C(cx, 22 * sc + 8, 9 * sc), R(cx - 12 * sc, 34 * sc + 6, 24 * sc, 32 * sc, 8 * sc), LL(cx - 6 * sc, 64 * sc + 6, cx - 7 * sc, 92, 9 * sc), LL(cx + 6 * sc, 64 * sc + 6, cx + 7 * sc, 92, 9 * sc)];
const car = (y = 0) => [R(8, 46 + y, 84, 22, 8), P([[24, 47 + y], [34, 30 + y], [66, 30 + y], [78, 47 + y]]), X(P([[30, 45 + y], [37, 34 + y], [48, 34 + y], [48, 45 + y]])), X(P([[52, 45 + y], [52, 34 + y], [64, 34 + y], [72, 45 + y]])), C(28, 70 + y, 10), C(72, 70 + y, 10), X(C(28, 70 + y, 4)), X(C(72, 70 + y, 4))];
const house = () => [P([[50, 10], [92, 46], [84, 46], [84, 90], [16, 90], [16, 46], [8, 46]]), X(R(42, 62, 16, 28)), X(R(24, 54, 12, 12)), X(R(64, 54, 12, 12))];
const tree = (cx = 50) => [C(cx, 34, 26), C(cx - 18, 48, 16), C(cx + 18, 48, 16), R(cx - 5, 55, 10, 37)];
const fish = () => [E(46, 50, 32, 18), P([[74, 50], [94, 32], [94, 68]]), X(C(28, 46, 3.5))];
const bird = () => [E(48, 54, 26, 16), C(70, 40, 11), P([[79, 38], [92, 41], [79, 44]]), P([[30, 50], [8, 34], [22, 58]]), X(C(73, 38, 2))];
const cup = () => [P([[20, 30], [70, 30], [64, 84], [26, 84]]), ARC(72, 52, 7, 14, -90, 90)];
const bottle = () => [R(42, 8, 16, 12, 2), P([[42, 20], [58, 20], [58, 30], [70, 42], [70, 92], [30, 92], [30, 42], [42, 30]])];
const book = () => [R(18, 14, 64, 74, 4), X(R(26, 22, 48, 6)), X(R(26, 34, 40, 4)), X(R(26, 42, 44, 4))];

export const LIBRARY = [
  // ── objects ──
  S('lamp', 'objects', '램프', 'Lamp', [P([[30, 10], [70, 10], [82, 44], [18, 44]]), R(46, 44, 8, 34), R(28, 80, 44, 10, 4)], 'light'),
  S('lightBulb', 'objects', '전구', 'Light Bulb', [C(50, 38, 26), P([[36, 56], [64, 56], [60, 74], [40, 74]]), R(39, 76, 22, 6, 2), R(41, 84, 18, 6, 3)], 'idea'),
  S('key', 'objects', '열쇠', 'Key', [C(28, 50, 18), X(C(28, 50, 8)), R(42, 45, 48, 10, 2), R(76, 55, 8, 12), R(64, 55, 6, 9)], 'lock'),
  S('lock', 'objects', '자물쇠', 'Lock', [R(20, 44, 60, 46, 6), ARC(50, 44, 14, 24, 180, 360), X(C(50, 62, 6)), X(R(47, 64, 6, 14))], 'secure'),
  S('umbrella', 'objects', '우산', 'Umbrella', [SEC(50, 50, 42, 180, 360), R(47, 48, 6, 34), ARC(40, 82, 4, 10, 0, 180)], 'rain'),
  S('scissors', 'objects', '가위', 'Scissors', [C(28, 72, 14), X(C(28, 72, 7)), C(72, 72, 14), X(C(72, 72, 7)), LL(34, 62, 66, 10, 8), LL(66, 62, 34, 10, 8)], 'cut'),
  S('glasses', 'objects', '안경', 'Glasses', [C(28, 52, 18), X(C(28, 52, 13)), C(72, 52, 18), X(C(72, 52, 13)), R(44, 46, 12, 5), LL(10, 50, 4, 38, 4), LL(90, 50, 96, 38, 4)], 'spectacles'),
  S('clock', 'objects', '시계', 'Clock', [C(50, 50, 42), X(C(50, 50, 35)), C(50, 50, 4), LL(50, 50, 50, 24, 5), LL(50, 50, 68, 58, 5)], 'time'),
  S('alarmClock', 'objects', '자명종', 'Alarm Clock', [C(50, 54, 34), X(C(50, 54, 27)), LL(50, 54, 50, 36, 5), LL(50, 54, 62, 60, 5), C(24, 20, 10), C(76, 20, 10), LL(30, 80, 22, 92, 6), LL(70, 80, 78, 92, 6)], 'time wake'),
  S('hourglass', 'objects', '모래시계', 'Hourglass', [R(20, 8, 60, 8, 3), R(20, 84, 60, 8, 3), P([[26, 16], [74, 16], [54, 50], [74, 84], [26, 84], [46, 50]])], 'time wait'),
  S('bell', 'objects', '종', 'Bell', [P([[50, 10], [62, 16], [70, 40], [72, 64], [84, 76], [16, 76], [28, 64], [30, 40], [38, 16]]), C(50, 84, 8)], 'notification'),
  S('gift', 'objects', '선물', 'Gift', [R(14, 38, 72, 16, 2), R(20, 54, 60, 38), X(R(46, 38, 8, 54)), E(38, 30, 12, 8), E(62, 30, 12, 8), X(E(38, 30, 6, 3)), X(E(62, 30, 6, 3))], 'present box'),
  S('balloon', 'objects', '풍선', 'Balloon', [E(50, 38, 26, 32), P([[44, 70], [56, 70], [50, 78]]), LL(50, 78, 46, 94, 3)], 'party'),
  S('candle', 'objects', '양초', 'Candle', [R(38, 40, 24, 50, 3), DROP(50, 26, 7), R(48, 32, 4, 8)], 'light'),
  S('chair', 'objects', '의자', 'Chair', [R(24, 8, 10, 82, 3), R(24, 48, 54, 10, 3), R(68, 56, 10, 34, 3), R(24, 8, 40, 10, 3)], 'furniture seat'),
  S('table', 'objects', '탁자', 'Table', [R(8, 34, 84, 10, 3), R(16, 44, 8, 46), R(76, 44, 8, 46)], 'furniture desk'),
  S('sofa', 'objects', '소파', 'Sofa', [R(16, 30, 68, 30, 8), R(6, 44, 18, 36, 6), R(76, 44, 18, 36, 6), R(18, 56, 64, 24, 4), R(12, 80, 6, 10), R(82, 80, 6, 10)], 'couch furniture'),
  S('bed', 'objects', '침대', 'Bed', [R(8, 30, 10, 60, 2), R(8, 56, 84, 20, 3), R(82, 50, 10, 40, 2), R(20, 46, 18, 10, 5)], 'sleep furniture'),
  S('cupObj', 'objects', '컵', 'Mug', cup(), 'coffee tea'),
  S('teapot', 'objects', '찻주전자', 'Teapot', [E(48, 58, 30, 26), R(36, 24, 24, 10, 4), C(48, 20, 5), P([[74, 50], [94, 32], [90, 30], [72, 44]]), ARC(20, 56, 8, 15, 90, 270)], 'tea'),
  S('vase', 'objects', '꽃병', 'Vase', [P([[38, 10], [62, 10], [60, 22], [76, 50], [66, 90], [34, 90], [24, 50], [40, 22]])], 'flowers'),
  S('magnet', 'objects', '자석', 'Magnet', [ARC(50, 44, 14, 34, 180, 360), R(16, 44, 20, 40), R(64, 44, 20, 40), X(R(16, 70, 20, 4)), X(R(64, 70, 20, 4))], 'attract'),
  S('anchor', 'objects', '닻', 'Anchor', [C(50, 16, 8), X(C(50, 16, 4)), R(47, 22, 6, 62), R(34, 30, 32, 6, 3), ARC(50, 58, 28, 34, 0, 180), P([[16, 60], [22, 50], [26, 62]]), P([[84, 60], [78, 50], [74, 62]])], 'boat sea'),
  S('camera', 'objects', '카메라', 'Camera', [R(10, 30, 80, 54, 8), R(34, 20, 32, 14, 4), X(C(50, 57, 18)), C(50, 57, 11), X(C(50, 57, 6)), X(R(70, 38, 12, 6, 2))], 'photo'),
  S('phone', 'objects', '휴대 전화', 'Mobile Phone', [R(30, 6, 40, 88, 8), X(R(34, 16, 32, 62)), X(C(50, 86, 3))], 'smartphone'),

  // ── animals ──
  S('cat', 'animals', '고양이', 'Cat', [E(50, 66, 26, 26), C(50, 36, 20), P([[32, 30], [34, 8], [46, 20]]), P([[68, 30], [66, 8], [54, 20]]), X(C(43, 34, 3)), X(C(57, 34, 3)), PL([[74, 76], [90, 70], [92, 52]], 6)], 'pet kitten'),
  S('dog', 'animals', '개', 'Dog', [E(50, 64, 30, 20), C(28, 38, 16), E(16, 36, 7, 14), R(24, 76, 8, 16, 3), R(64, 76, 8, 16, 3), LL(78, 56, 92, 42, 6), E(16, 44, 8, 6), X(C(30, 34, 3))], 'pet puppy'),
  S('fishA', 'animals', '물고기', 'Fish', fish(), 'sea'),
  S('birdA', 'animals', '새', 'Bird', bird(), 'fly'),
  S('rabbit', 'animals', '토끼', 'Rabbit', [E(50, 66, 24, 24), C(50, 38, 16), E(42, 14, 5, 16), E(58, 14, 5, 16), C(74, 74, 6), X(C(45, 36, 2.5)), X(C(55, 36, 2.5))], 'bunny'),
  S('turtle', 'animals', '거북', 'Turtle', [SEC(48, 60, 32, 180, 360), R(16, 58, 64, 6, 3), C(84, 54, 9), R(22, 62, 10, 12, 4), R(60, 62, 10, 12, 4), X(C(86, 52, 2))], 'slow sea'),
  S('butterfly', 'animals', '나비', 'Butterfly', [E(32, 34, 20, 18), E(68, 34, 20, 18), E(36, 66, 14, 14), E(64, 66, 14, 14), R(47, 24, 6, 56, 3), LL(50, 26, 40, 8, 3), LL(50, 26, 60, 8, 3)], 'insect'),
  S('bee', 'animals', '벌', 'Bee', [E(50, 58, 28, 20), X(R(38, 38, 6, 40)), X(R(54, 38, 6, 40)), E(40, 30, 12, 14), E(60, 30, 12, 14), P([[78, 58], [92, 56], [78, 62]])], 'insect honey'),
  S('snail', 'animals', '달팽이', 'Snail', [C(54, 46, 26), X(C(54, 46, 16)), C(54, 46, 9), R(12, 66, 76, 12, 6), LL(18, 66, 12, 40, 5), LL(24, 66, 26, 42, 5)], 'slow'),
  S('owl', 'animals', '부엉이', 'Owl', [E(50, 56, 30, 36), P([[22, 26], [30, 10], [40, 24]]), P([[78, 26], [70, 10], [60, 24]]), X(C(38, 40, 9)), X(C(62, 40, 9)), C(38, 40, 4), C(62, 40, 4)], 'bird night'),
  S('elephant', 'animals', '코끼리', 'Elephant', [E(54, 50, 34, 24), C(26, 40, 18), PL([[14, 46], [10, 66], [16, 82]], 9), R(34, 64, 12, 26, 3), R(66, 64, 12, 26, 3), E(36, 36, 12, 16)], 'zoo'),
  S('giraffe', 'animals', '기린', 'Giraffe', [E(58, 60, 26, 14), LL(38, 56, 26, 16, 10), E(24, 14, 10, 6), R(38, 66, 6, 26), R(72, 66, 6, 26), X(C(56, 58, 4)), X(C(66, 62, 3))], 'zoo tall'),
  S('horse', 'animals', '말', 'Horse', [E(54, 50, 28, 15), LL(30, 46, 18, 20, 12), E(14, 22, 10, 7), R(32, 56, 6, 34), R(44, 56, 6, 34), R(64, 56, 6, 34), R(74, 56, 6, 34), PL([[80, 44], [92, 60]], 5)], 'farm'),
  S('cow', 'animals', '소', 'Cow', [R(28, 34, 56, 32, 10), E(20, 40, 14, 12), R(32, 62, 8, 28), R(72, 62, 8, 28), P([[10, 30], [6, 20], [16, 28]]), X(C(56, 46, 6)), X(C(70, 54, 4))], 'farm milk'),
  S('pig', 'animals', '돼지', 'Pig', [E(52, 54, 32, 24), E(20, 52, 10, 9), X(C(17, 50, 2)), X(C(23, 50, 2)), P([[34, 34], [40, 22], [46, 32]]), R(34, 72, 8, 16), R(62, 72, 8, 16)], 'farm'),
  S('duck', 'animals', '오리', 'Duck', [E(52, 64, 32, 18), C(30, 34, 14), P([[16, 36], [4, 40], [16, 42]]), X(C(30, 30, 2.5))], 'bird pond'),
  S('penguin', 'animals', '펭귄', 'Penguin', [E(50, 58, 24, 34), C(50, 22, 14), X(E(50, 62, 15, 24)), P([[46, 26], [54, 26], [50, 32]]), E(40, 92, 8, 4), E(60, 92, 8, 4)], 'bird ice'),
  S('whale', 'animals', '고래', 'Whale', [E(44, 56, 36, 22), P([[78, 52], [94, 36], [90, 54], [96, 68], [78, 62]]), LL(40, 26, 36, 14, 3), LL(40, 26, 46, 14, 3), X(C(24, 54, 2.5))], 'sea'),
  S('octopus', 'animals', '문어', 'Octopus', [E(50, 34, 26, 24), ...[18, 32, 46, 60, 74].map((x, i) => PL([[x + 4, 52], [x + (i % 2 ? 6 : -2), 72], [x + 2, 90]], 6)), X(C(42, 34, 3)), X(C(58, 34, 3))], 'sea'),
  S('crab', 'animals', '게', 'Crab', [E(50, 58, 26, 16), ...[24, 30, 70, 76].map((x) => LL(x, 64, x + (x < 50 ? -10 : 10), 84, 4)), C(22, 28, 9), C(78, 28, 9), LL(30, 50, 24, 34, 5), LL(70, 50, 76, 34, 5), X(P([[18, 22], [22, 30], [28, 22]])), X(P([[72, 22], [78, 30], [82, 22]]))], 'sea'),
  S('frog', 'animals', '개구리', 'Frog', [E(50, 62, 32, 22), C(34, 38, 10), C(66, 38, 10), X(C(34, 38, 4)), X(C(66, 38, 4)), E(22, 84, 12, 5), E(78, 84, 12, 5)], 'pond'),
  S('mouse', 'animals', '쥐', 'Mouse', [E(54, 60, 26, 18), C(30, 50, 12), C(26, 34, 9), PL([[80, 62], [92, 54], [94, 40]], 3), X(C(26, 48, 2))], 'rodent'),
  S('fox', 'animals', '여우', 'Fox', [P([[20, 16], [36, 34], [64, 34], [80, 16], [76, 50], [50, 80], [24, 50]]), X(C(40, 48, 3)), X(C(60, 48, 3))], 'wild'),
  S('bear', 'animals', '곰', 'Bear', [C(50, 54, 32), C(24, 26, 11), C(76, 26, 11), X(C(39, 48, 4)), X(C(61, 48, 4)), X(E(50, 66, 10, 7))], 'wild teddy'),
  S('lion', 'animals', '사자', 'Lion', [ST(50, 50, 16, 44, 34, 0), X(C(50, 50, 26)), C(50, 50, 22), X(C(42, 46, 3)), X(C(58, 46, 3)), X(P([[46, 56], [54, 56], [50, 61]]))], 'wild king'),
  S('dinosaur', 'animals', '공룡', 'Dinosaur', [E(52, 58, 26, 16), PL([[34, 52], [24, 30], [20, 16]], 10), E(24, 14, 10, 7), P([[76, 56], [96, 70], [74, 66]]), R(38, 68, 8, 22, 2), R(60, 68, 8, 22, 2)], 'dino'),

  // ── nature ──
  S('treeA', 'nature', '나무', 'Tree', tree(), 'forest'),
  S('pine', 'nature', '전나무', 'Pine Tree', [P([[50, 6], [76, 40], [64, 40], [84, 68], [16, 68], [36, 40], [24, 40]]), R(44, 68, 12, 24)], 'christmas forest'),
  S('palm', 'nature', '야자나무', 'Palm Tree', [PL([[52, 92], [50, 60], [44, 30]], 8), LEAF(28, 26, 34, 12, 20), LEAF(62, 22, 34, 12, -20), LEAF(42, 16, 30, 10, -80), LEAF(66, 36, 28, 10, 40), LEAF(22, 38, 26, 10, -40)], 'beach tropical'),
  S('leafA', 'nature', '나뭇잎', 'Leaf', [LEAF(50, 50, 80, 44, -40), LL(18, 82, 30, 70, 4)], 'plant'),
  S('flower', 'nature', '꽃', 'Flower', [...[0, 72, 144, 216, 288].map((a) => C(50 + 18 * Math.cos((a - 90) * DEG), 36 + 18 * Math.sin((a - 90) * DEG), 13)), R(48, 50, 4, 42), LEAF(62, 72, 22, 10, -30)], 'plant blossom'),
  S('tulip', 'nature', '튤립', 'Tulip', [P([[30, 18], [40, 28], [50, 14], [60, 28], [70, 18], [70, 40], [60, 54], [40, 54], [30, 40]]), R(48, 54, 4, 38), LEAF(36, 76, 26, 10, 40)], 'plant spring'),
  S('rose', 'nature', '장미', 'Rose', [C(50, 32, 20), X(ARC(50, 32, 8, 11, 200, 340)), R(48, 50, 4, 42), LEAF(36, 70, 22, 10, 30), LEAF(64, 62, 22, 10, -30)], 'love'),
  S('cactus', 'nature', '선인장', 'Cactus', [R(40, 12, 20, 78, 10), R(18, 30, 12, 30, 6), R(18, 52, 26, 10, 5), R(70, 22, 12, 30, 6), R(56, 44, 26, 10, 5), R(28, 86, 44, 8, 2)], 'desert'),
  S('mushroom', 'nature', '버섯', 'Mushroom', [SEC(50, 50, 40, 180, 360), R(38, 50, 24, 38, 8), X(C(36, 34, 5)), X(C(60, 28, 6)), X(C(70, 42, 4))], 'forest'),
  S('sun', 'nature', '해', 'Sun', [C(50, 50, 22), ...Array.from({ length: 8 }, (_, i) => LL(50 + 30 * Math.cos(i * 45 * DEG), 50 + 30 * Math.sin(i * 45 * DEG), 50 + 44 * Math.cos(i * 45 * DEG), 50 + 44 * Math.sin(i * 45 * DEG), 6))], 'weather sunny'),
  S('moon', 'nature', '달', 'Crescent Moon', [C(46, 50, 38), X(C(64, 40, 32))], 'night'),
  S('star', 'nature', '별', 'Star', [ST(50, 52, 5, 44, 18)], 'night sky'),
  S('cloud', 'nature', '구름', 'Cloud', CLOUD(50, 54, 40), 'weather'),
  S('rain', 'nature', '비', 'Rain', [...CLOUD(50, 38, 34), DROP(30, 82, 6), DROP(50, 88, 6), DROP(70, 82, 6)], 'weather'),
  S('snowflake', 'nature', '눈송이', 'Snowflake', [...[0, 60, 120].map((a) => LL(50 - 42 * Math.cos(a * DEG), 50 - 42 * Math.sin(a * DEG), 50 + 42 * Math.cos(a * DEG), 50 + 42 * Math.sin(a * DEG), 6)), ...Array.from({ length: 6 }, (_, i) => { const a = i * 60 * DEG, x = 50 + 28 * Math.cos(a), y = 50 + 28 * Math.sin(a); return [LL(x, y, x + 10 * Math.cos(a + 0.8), y + 10 * Math.sin(a + 0.8), 4), LL(x, y, x + 10 * Math.cos(a - 0.8), y + 10 * Math.sin(a - 0.8), 4)]; })], 'winter cold'),
  S('lightning', 'nature', '번개', 'Lightning', [P([[56, 4], [22, 54], [46, 54], [36, 96], [78, 40], [54, 40], [68, 4]])], 'weather storm'),
  S('rainbow', 'nature', '무지개', 'Rainbow', [ARC(50, 76, 34, 44, 180, 360), ARC(50, 76, 22, 30, 180, 360), ARC(50, 76, 10, 18, 180, 360)], 'weather'),
  S('mountain', 'nature', '산', 'Mountains', [P([[4, 88], [36, 26], [56, 62], [70, 42], [96, 88]]), X(P([[30, 38], [36, 26], [44, 42], [38, 38]]))], 'landscape'),
  S('wave', 'nature', '파도', 'Wave', [P([...Array.from({ length: 41 }, (_, i) => [4 + i * 2.3, 54 - 14 * Math.sin((i / 40) * 4 * Math.PI)]), [96, 88], [4, 88]])], 'sea water'),
  S('dropA', 'nature', '물방울', 'Water Drop', [DROP(50, 62, 28)], 'water'),
  S('fire', 'nature', '불꽃', 'Flame', [P([[50, 6], [66, 30], [62, 40], [74, 34], [80, 58], [72, 82], [50, 94], [28, 82], [20, 58], [28, 40], [36, 50], [38, 30]])], 'hot'),
  S('acorn', 'nature', '도토리', 'Acorn', [E(50, 60, 20, 26), SEC(50, 40, 26, 180, 360), R(47, 6, 6, 10)], 'autumn'),
  S('clover', 'nature', '네잎클로버', 'Four-Leaf Clover', [HEART(50, 30, 22), ...[90, 180, 270].map(() => null).filter(Boolean), C(34, 40, 14), C(66, 40, 14), C(34, 60, 14), C(66, 60, 14), C(50, 30, 14), PL([[50, 60], [56, 92]], 5)], 'luck'),
  S('earth', 'nature', '지구', 'Globe', [C(50, 50, 42), X(P([[24, 28], [40, 22], [46, 36], [34, 46], [28, 62], [18, 50]])), X(P([[58, 20], [76, 26], [80, 44], [66, 52], [56, 40]])), X(P([[50, 62], [68, 64], [62, 82], [52, 78]]))], 'world planet'),

  // ── symbols ──
  S('heartA', 'symbols', '하트', 'Heart', [HEART(50, 52, 42)], 'love'),
  S('checkmark', 'symbols', '확인 표시', 'Checkmark', [PL([[14, 52], [38, 76], [86, 22]], 14)], 'ok yes done'),
  S('cross', 'symbols', 'X 표시', 'X Mark', [LL(18, 18, 82, 82, 14), LL(82, 18, 18, 82, 14)], 'no cancel'),
  S('plusA', 'symbols', '더하기', 'Plus', [R(40, 10, 20, 80, 4), R(10, 40, 80, 20, 4)], 'add'),
  S('minus', 'symbols', '빼기', 'Minus', [R(10, 40, 80, 20, 4)], 'subtract'),
  S('question', 'symbols', '물음표', 'Question Mark', [ARC(50, 32, 12, 26, 180, 400), PL([[50, 50], [50, 64]], 12), C(50, 84, 8)], 'help'),
  S('exclamation', 'symbols', '느낌표', 'Exclamation Mark', [P([[40, 8], [60, 8], [56, 66], [44, 66]]), C(50, 84, 9)], 'warning alert'),
  S('info', 'symbols', '정보', 'Information', [C(50, 50, 44), X(C(50, 26, 7)), X(R(43, 40, 14, 38, 3))], 'about'),
  S('warning', 'symbols', '경고', 'Warning', [P([[50, 6], [96, 90], [4, 90]]), X(P([[45, 34], [55, 34], [53, 64], [47, 64]])), X(C(50, 76, 5))], 'caution alert'),
  S('noEntry', 'symbols', '진입 금지', 'No Entry', [C(50, 50, 44), X(R(18, 42, 64, 16, 3))], 'stop forbidden'),
  S('peace', 'symbols', '평화', 'Peace', [C(50, 50, 44), X(C(50, 50, 36)), R(46, 10, 8, 80), LL(50, 52, 22, 78, 8), LL(50, 52, 78, 78, 8)], 'love'),
  S('yinYang', 'symbols', '음양', 'Yin Yang', [C(50, 50, 44), X(SEC(50, 50, 40, -90, 90)), C(50, 70, 20), X(C(50, 30, 20)), X(C(50, 70, 6)), C(50, 30, 6)], 'balance'),
  S('infinity', 'symbols', '무한대', 'Infinity', [C(30, 50, 20), X(C(30, 50, 11)), C(70, 50, 20), X(C(70, 50, 11))], 'forever'),
  S('recycle', 'symbols', '재활용', 'Recycle', [...[0, 120, 240].map((a) => { const r = (a - 90) * DEG; const x = 50 + 28 * Math.cos(r), y = 54 + 28 * Math.sin(r), x2 = 50 + 28 * Math.cos(r + 1.7), y2 = 54 + 28 * Math.sin(r + 1.7); return [LL(x, y, x2, y2, 10), P([[x2 + 10 * Math.cos(r + 1.7 + 1.57), y2 + 10 * Math.sin(r + 1.7 + 1.57)], [x2 + 12 * Math.cos(r + 1.7 + 3.4), y2 + 12 * Math.sin(r + 1.7 + 3.4)], [x2 - 10 * Math.cos(r + 1.7 + 1.57), y2 - 10 * Math.sin(r + 1.7 + 1.57)]])]; })], 'environment'),
  S('power', 'symbols', '전원', 'Power', [ARC(50, 54, 26, 36, -60, 240), R(45, 8, 10, 42, 4)], 'on off'),
  S('wifi', 'symbols', '무선 인터넷', 'Wi-Fi', [ARC(50, 82, 54, 64, 225, 315), ARC(50, 82, 34, 44, 225, 315), ARC(50, 82, 14, 24, 225, 315), C(50, 82, 6)], 'wireless signal'),
  S('location', 'symbols', '위치', 'Location Pin', [C(50, 38, 30), P([[24, 52], [76, 52], [50, 94]]), X(C(50, 38, 12))], 'map place'),
  S('home', 'symbols', '홈', 'Home', [P([[50, 8], [94, 48], [80, 48], [80, 90], [58, 90], [58, 64], [42, 64], [42, 90], [20, 90], [20, 48], [6, 48]])], 'house'),
  S('arrowCircle', 'symbols', '순환 화살표', 'Circular Arrow', [ARC(50, 50, 28, 40, 0, 290), P([[86, 40], [96, 62], [74, 60]])], 'refresh repeat'),
  S('music', 'symbols', '음표', 'Music Note', [E(30, 76, 16, 12), R(40, 14, 8, 62), P([[40, 14], [80, 6], [80, 22], [48, 30]]), E(72, 66, 16, 12), R(80, 14, 8, 54)], 'song'),
  S('at', 'symbols', '골뱅이', 'At Sign', [ARC(50, 50, 36, 44, 30, 360), C(50, 50, 22), X(C(50, 50, 12)), R(64, 30, 8, 34, 4)], 'email'),
  S('hashtag', 'symbols', '해시태그', 'Hashtag', [LL(38, 10, 30, 90, 9), LL(68, 10, 60, 90, 9), R(12, 30, 80, 10, 3), R(8, 60, 80, 10, 3)], 'number'),
  S('dollar', 'symbols', '달러', 'Dollar', [ARC(50, 34, 12, 22, 60, 290), ARC(50, 66, 12, 22, -120, 110), R(46, 4, 8, 92, 3)], 'money currency'),
  S('percent', 'symbols', '퍼센트', 'Percent', [C(26, 26, 14), X(C(26, 26, 7)), C(74, 74, 14), X(C(74, 74, 7)), LL(80, 14, 20, 86, 8)], 'ratio'),
  S('starBurst', 'symbols', '별 폭발', 'Starburst', [ST(50, 50, 12, 46, 32)], 'badge sale'),

  // ── education ──
  S('bookA', 'education', '책', 'Book', book(), 'read'),
  S('openBook', 'education', '펼친 책', 'Open Book', [P([[6, 24], [48, 30], [48, 86], [6, 80]]), P([[94, 24], [52, 30], [52, 86], [94, 80]])], 'read'),
  S('pencil', 'education', '연필', 'Pencil', [P([[20, 92], [26, 70], [76, 14], [90, 28], [36, 82]]), X(P([[20, 92], [24, 78], [32, 86]]))], 'write'),
  S('pen', 'education', '펜', 'Pen', [P([[30, 86], [24, 94], [26, 80], [70, 14], [80, 20], [36, 88]]), R(64, 6, 14, 10, 3)], 'write'),
  S('ruler', 'education', '자', 'Ruler', [R(6, 34, 88, 30, 3), ...[14, 24, 34, 44, 54, 64, 74, 84].map((x, i) => X(R(x, 34, 3, i % 2 ? 10 : 16)))], 'measure'),
  S('gradCap', 'education', '학사모', 'Graduation Cap', [P([[50, 16], [96, 38], [50, 60], [4, 38]]), P([[26, 50], [74, 50], [74, 72], [50, 80], [26, 72]]), R(84, 38, 4, 30), C(86, 70, 5)], 'school'),
  S('backpack', 'education', '책가방', 'Backpack', [R(24, 24, 52, 68, 14), ARC(50, 24, 8, 14, 180, 360), R(32, 56, 36, 26, 5), X(R(36, 62, 28, 3))], 'school bag'),
  S('apple', 'education', '사과', 'Apple', [C(38, 58, 26), C(62, 58, 26), R(48, 16, 4, 16, 2), LEAF(62, 20, 20, 8, -30)], 'teacher fruit'),
  S('chalkboard', 'education', '칠판', 'Chalkboard', [R(8, 12, 84, 58, 3), X(R(14, 18, 72, 46)), LL(22, 70, 14, 94, 5), LL(78, 70, 86, 94, 5)], 'school class'),
  S('globeEd', 'education', '지구본', 'Globe Stand', [C(50, 40, 30), X(R(20, 38, 60, 4)), ARC(50, 40, 34, 38, 20, 160), R(46, 76, 8, 10), R(30, 86, 40, 6, 3)], 'geography'),
  S('calculator', 'education', '계산기', 'Calculator', [R(22, 8, 56, 84, 6), X(R(28, 14, 44, 18, 2)), ...[0, 1, 2].flatMap((c) => [0, 1, 2, 3].map((r) => X(R(29 + c * 15, 38 + r * 13, 11, 9, 2))))], 'math'),
  S('abacus', 'education', '주판', 'Abacus', [R(10, 10, 80, 80, 4), X(R(16, 16, 68, 68)), ...[28, 44, 60, 76].flatMap((y) => [R(16, y - 1, 68, 2), C(30, y, 5), C(44, y, 5), C(64, y, 5)])], 'math count'),
  S('lightIdea', 'education', '아이디어', 'Idea', [C(50, 40, 24), P([[38, 58], [62, 58], [58, 72], [42, 72]]), R(41, 75, 18, 6, 2), ...[-150, -110, -70, -30].map((a) => LL(50 + 30 * Math.cos(a * DEG), 40 + 30 * Math.sin(a * DEG), 50 + 40 * Math.cos(a * DEG), 40 + 40 * Math.sin(a * DEG), 5))], 'think'),
  S('magnifier', 'education', '돋보기', 'Magnifying Glass', [C(40, 40, 30), X(C(40, 40, 22)), LL(62, 62, 90, 90, 12)], 'search find'),
  S('notebook', 'education', '공책', 'Notebook', [R(22, 8, 60, 84, 4), X(R(32, 18, 42, 64)), ...[16, 30, 44, 58, 72, 86].map((y) => C(22, y, 4))], 'notes'),
  S('paperclip', 'education', '클립', 'Paper Clip', [ARC(50, 26, 10, 18, 180, 360), ARC(50, 70, 10, 18, 0, 180), R(32, 26, 8, 44), R(60, 26, 8, 44), R(44, 30, 6, 32)], 'attach'),
  S('scroll', 'education', '두루마리', 'Diploma Scroll', [R(16, 30, 68, 40, 2), E(16, 50, 8, 20), E(84, 50, 8, 20), C(50, 78, 8), P([[46, 80], [42, 96], [50, 90], [58, 96], [54, 80]])], 'certificate'),
  S('atomEd', 'education', '원자', 'Atom', [C(50, 50, 8), ...[0, 60, 120].map((a) => { const pts = Array.from({ length: 48 }, (_, k) => { const t = (k / 48) * 2 * Math.PI; const x = 40 * Math.cos(t), y = 14 * Math.sin(t); return [50 + x * Math.cos(a * DEG) - y * Math.sin(a * DEG), 50 + x * Math.sin(a * DEG) + y * Math.cos(a * DEG)]; }); return PL([...pts, pts[0]], 4); })], 'science'),
  S('blocks', 'education', '블록', 'ABC Blocks', [R(8, 52, 40, 40, 3), R(52, 52, 40, 40, 3), R(30, 10, 40, 40, 3), X(P([[22, 84], [28, 60], [34, 84]])), X(R(66, 60, 12, 24, 4)), X(ARC(50, 30, 6, 12, 60, 300))], 'kids letters'),
  S('crayonEd', 'education', '크레파스', 'Crayon', [P([[40, 30], [50, 6], [60, 30]]), R(40, 30, 20, 62, 2), X(R(40, 44, 20, 4)), X(R(40, 76, 20, 4))], 'draw color'),
  S('owlEd', 'education', '지혜의 부엉이', 'Wise Owl', [E(50, 58, 28, 32), P([[24, 30], [30, 12], [40, 28]]), P([[76, 30], [70, 12], [60, 28]]), X(C(40, 44, 8)), X(C(60, 44, 8)), R(26, 86, 48, 6, 3)], 'wisdom'),
  S('trophyEd', 'education', '상', 'Award Ribbon', [C(50, 36, 26), X(C(50, 36, 18)), C(50, 36, 12), P([[34, 56], [26, 94], [40, 84], [48, 62]]), P([[66, 56], [74, 94], [60, 84], [52, 62]])], 'prize medal'),
  S('microscope', 'education', '현미경', 'Microscope', [LL(46, 14, 58, 52, 12), R(24, 84, 56, 8, 3), ARC(46, 62, 20, 28, 270, 450), R(30, 54, 30, 6, 2), R(52, 6, 10, 8, 2)], 'science lab'),
  S('sigma', 'education', '시그마', 'Sigma', [P([[20, 10], [82, 10], [82, 26], [72, 22], [44, 22], [62, 50], [44, 78], [72, 78], [82, 74], [82, 90], [20, 90], [44, 50]])], 'math sum'),

  // ── arts ──
  S('palette', 'arts', '팔레트', 'Palette', [E(50, 50, 44, 38), X(C(64, 68, 8)), X(C(30, 38, 6)), X(C(48, 26, 6)), X(C(68, 32, 6)), X(C(28, 60, 6))], 'paint color'),
  S('brush', 'arts', '붓', 'Paintbrush', [LL(80, 10, 46, 52, 8), P([[40, 48], [52, 58], [42, 80], [16, 92], [24, 66]])], 'paint'),
  S('easel', 'arts', '이젤', 'Easel', [R(20, 12, 60, 48, 2), X(R(26, 18, 48, 36)), LL(34, 60, 22, 94, 5), LL(66, 60, 78, 94, 5), LL(50, 60, 50, 90, 5)], 'paint canvas'),
  S('musicNotes', 'arts', '음표들', 'Music Notes', [E(24, 78, 12, 9), E(68, 70, 12, 9), R(30, 18, 6, 60), R(74, 10, 6, 60), P([[30, 18], [80, 10], [80, 22], [30, 30]])], 'song melody'),
  S('guitar', 'arts', '기타', 'Guitar', [C(36, 70, 22), C(52, 50, 16), X(C(40, 64, 7)), LL(54, 44, 86, 10, 7), R(80, 4, 14, 12, 3)], 'music'),
  S('piano', 'arts', '피아노', 'Piano Keys', [R(6, 20, 88, 60, 3), ...[17, 29, 41, 53, 65, 77].map((x) => X(R(x + 4, 20, 1.6, 60))), ...[18, 30, 54, 66, 78].map((x) => R(x, 20, 8, 34, 1))], 'music'),
  S('drum', 'arts', '드럼', 'Drum', [E(50, 34, 36, 12), R(14, 34, 72, 44), E(50, 78, 36, 12), X(E(50, 34, 30, 8)), LL(20, 20, 46, 4, 4), LL(80, 20, 54, 4, 4)], 'music'),
  S('trumpet', 'arts', '트럼펫', 'Trumpet', [R(14, 44, 58, 10, 3), P([[70, 49], [94, 30], [94, 68]]), R(30, 32, 6, 14), R(42, 32, 6, 14), R(54, 32, 6, 14), E(10, 49, 6, 8)], 'music'),
  S('mask', 'arts', '가면', 'Theatre Mask', [P([[14, 18], [86, 18], [84, 56], [50, 90], [16, 56]]), X(E(34, 40, 9, 6)), X(E(66, 40, 9, 6)), X(ARC(50, 56, 10, 16, 20, 160))], 'drama'),
  S('film', 'arts', '필름', 'Film Strip', [R(10, 8, 80, 84, 3), ...[14, 30, 46, 62, 78].flatMap((y) => [X(R(14, y, 8, 8, 1)), X(R(78, y, 8, 8, 1))]), X(R(28, 14, 44, 32)), X(R(28, 54, 44, 32))], 'movie cinema'),
  S('clapper', 'arts', '클래퍼보드', 'Clapperboard', [R(10, 40, 80, 50, 3), P([[10, 26], [86, 10], [90, 24], [14, 40]]), X(P([[26, 25], [36, 21], [42, 33], [32, 37]])), X(P([[50, 19], [60, 15], [66, 27], [56, 31]]))], 'movie'),
  S('microphone', 'arts', '마이크', 'Microphone', [R(36, 6, 28, 50, 14), ARC(50, 40, 22, 28, 0, 180), R(47, 68, 6, 16), R(32, 84, 36, 8, 3)], 'sing record'),
  S('headphones', 'arts', '헤드폰', 'Headphones', [ARC(50, 54, 34, 42, 180, 360), R(8, 52, 18, 32, 6), R(74, 52, 18, 32, 6)], 'music listen'),
  S('ballet', 'arts', '발레 슈즈', 'Ballet Shoe', [P([[12, 60], [30, 50], [70, 54], [90, 66], [84, 78], [20, 78]]), PL([[36, 52], [44, 20], [56, 6]], 3), PL([[44, 52], [56, 22], [70, 10]], 3)], 'dance'),
  S('camera2', 'arts', '필름 카메라', 'Film Camera', [R(8, 30, 84, 50, 6), X(C(50, 55, 16)), C(50, 55, 9), R(16, 22, 18, 10, 3), C(26, 44, 3)], 'photo'),
  S('sculpture', 'arts', '조각상', 'Bust', [C(50, 28, 18), P([[40, 44], [60, 44], [70, 70], [30, 70]]), R(24, 70, 52, 10, 2), R(30, 80, 40, 12, 2)], 'statue museum'),
  S('frameArt', 'arts', '액자', 'Picture Frame', [R(10, 10, 80, 80, 3), X(R(20, 20, 60, 60)), P([[24, 74], [44, 46], [56, 62], [64, 52], [76, 74]]), C(64, 34, 6)], 'picture gallery'),
  S('spotlight', 'arts', '스포트라이트', 'Spotlight', [P([[36, 8], [64, 8], [92, 88], [8, 88]]), X(P([[40, 14], [60, 14], [82, 82], [18, 82]])), E(50, 88, 42, 6)], 'stage'),
  S('ticket', 'arts', '입장권', 'Ticket', [R(6, 26, 88, 48, 4), X(C(6, 50, 8)), X(C(94, 50, 8)), ...[30, 38, 46, 54, 62, 70].map((y) => X(R(66, y - 1, 2, 4)))], 'event show'),
  S('violin', 'arts', '바이올린', 'Violin', [E(42, 66, 18, 22), E(42, 40, 14, 14), X(E(34, 58, 3, 8)), X(E(50, 58, 3, 8)), LL(46, 30, 74, 4, 5), LL(18, 92, 92, 18, 2)], 'music string'),
  S('quill', 'arts', '깃펜', 'Quill', [P([[86, 6], [64, 12], [40, 32], [24, 64], [32, 66], [56, 40], [78, 22]]), LL(28, 64, 14, 94, 3)], 'write poetry'),
  S('crown', 'arts', '왕관', 'Crown', [P([[10, 30], [30, 52], [50, 20], [70, 52], [90, 30], [82, 78], [18, 78]]), R(18, 80, 64, 10, 2)], 'king queen'),
  S('ribbonArt', 'arts', '리본', 'Bow', [P([[50, 50], [12, 24], [8, 50], [12, 76]]), P([[50, 50], [88, 24], [92, 50], [88, 76]]), C(50, 50, 10)], 'gift decoration'),
  S('fan', 'arts', '부채', 'Folding Fan', [SEC(50, 82, 70, 200, 340), X(SEC(50, 82, 16, 200, 340)), C(50, 82, 6)], 'asian'),
  S('popcorn', 'arts', '팝콘', 'Popcorn', [P([[24, 40], [76, 40], [68, 94], [32, 94]]), C(32, 34, 10), C(50, 28, 12), C(68, 34, 10), C(41, 22, 9), C(60, 20, 9), X(R(42, 46, 6, 44)), X(R(56, 46, 6, 44))], 'movie snack'),

  // ── science ──
  S('atom', 'science', '원자 모형', 'Atom Model', [C(50, 50, 9), ...[30, 90, 150].map((a) => { const pts = Array.from({ length: 48 }, (_, k) => { const tt = (k / 48) * 2 * Math.PI; const x = 42 * Math.cos(tt), y = 16 * Math.sin(tt); return [50 + x * Math.cos(a * DEG) - y * Math.sin(a * DEG), 50 + x * Math.sin(a * DEG) + y * Math.cos(a * DEG)]; }); return PL([...pts, pts[0]], 3.5); })], 'physics'),
  S('flask', 'science', '플라스크', 'Flask', [P([[40, 8], [60, 8], [60, 36], [88, 88], [12, 88], [40, 36]]), X(P([[30, 70], [70, 70], [80, 82], [20, 82]]))], 'chemistry lab'),
  S('testTube', 'science', '시험관', 'Test Tube', [R(38, 6, 24, 8, 2), R(41, 14, 18, 66), C(50, 80, 9), X(R(45, 48, 10, 30))], 'chemistry'),
  S('beaker', 'science', '비커', 'Beaker', [P([[22, 12], [78, 12], [74, 18], [74, 90], [26, 90], [26, 18]]), X(R(32, 18, 36, 34)), ...[60, 70, 80].map((y) => X(R(32, y, 12, 2)))], 'chemistry'),
  S('dna', 'science', 'DNA', 'DNA Helix', [...[0, 1].map((k) => PL(Array.from({ length: 21 }, (_, i) => [50 + 22 * Math.sin((i / 20) * 2 * Math.PI + k * Math.PI), 6 + i * 4.4]), 5)), ...[2, 6, 10, 14, 18].map((i) => R(50 - Math.abs(22 * Math.sin((i / 20) * 2 * Math.PI)), 6 + i * 4.4 - 1.5, 2 * Math.abs(22 * Math.sin((i / 20) * 2 * Math.PI)) + 0.1, 3))], 'biology gene'),
  S('rocket', 'science', '로켓', 'Rocket', [P([[50, 4], [64, 24], [64, 70], [36, 70], [36, 24]]), P([[36, 50], [20, 74], [36, 70]]), P([[64, 50], [80, 74], [64, 70]]), P([[42, 72], [58, 72], [50, 94]]), X(C(50, 34, 7))], 'space launch'),
  S('planet', 'science', '행성', 'Planet', [C(50, 50, 26), ARC(50, 50, 32, 38, -20, 200)], 'space saturn'),
  S('telescope', 'science', '망원경', 'Telescope', [P([[12, 46], [70, 18], [78, 34], [20, 62]]), LL(46, 46, 30, 92, 5), LL(46, 46, 62, 92, 5), R(70, 16, 12, 22, 3)], 'space astronomy'),
  S('satellite', 'science', '인공위성', 'Satellite', [R(40, 40, 20, 20, 3), R(4, 44, 30, 12), R(66, 44, 30, 12), X(R(17, 44, 2, 12)), X(R(80, 44, 2, 12)), LL(50, 40, 50, 22, 3), C(50, 18, 5)], 'space orbit'),
  S('magnetSci', 'science', '말굽자석', 'Horseshoe Magnet', [ARC(50, 54, 18, 36, 0, 180), R(14, 18, 22, 36), R(64, 18, 22, 36), X(R(14, 18, 22, 10)), X(R(64, 18, 22, 10))], 'physics'),
  S('gearSci', 'science', '톱니바퀴', 'Gear', [GEAR(50, 50, 10, 44, 34), X(C(50, 50, 14))], 'settings mechanics'),
  S('gears', 'science', '톱니바퀴들', 'Gears', [GEAR(36, 40, 8, 30, 22), X(C(36, 40, 8)), GEAR(70, 72, 7, 22, 15), X(C(70, 72, 6))], 'mechanics'),
  S('thermometer', 'science', '온도계', 'Thermometer', [R(40, 6, 20, 64, 10), C(50, 78, 16), X(R(46, 14, 8, 56, 4)), C(50, 78, 9), R(47, 40, 6, 36)], 'temperature'),
  S('battery', 'science', '배터리', 'Battery', [R(8, 28, 76, 44, 6), R(84, 40, 8, 20, 2), X(R(14, 34, 64, 32, 3)), R(18, 38, 18, 24), R(40, 38, 18, 24)], 'energy charge'),
  S('bolt', 'science', '전기', 'Electricity', [C(50, 50, 44), X(P([[56, 12], [30, 54], [48, 54], [40, 88], [70, 42], [52, 42], [62, 12]]))], 'power energy'),
  S('molecule', 'science', '분자', 'Molecule', [C(50, 50, 13), C(20, 24, 10), C(82, 28, 10), C(30, 82, 10), C(80, 78, 9), LL(50, 50, 20, 24, 5), LL(50, 50, 82, 28, 5), LL(50, 50, 30, 82, 5), LL(50, 50, 80, 78, 5)], 'chemistry'),
  S('microbe', 'science', '세균', 'Microbe', [C(50, 50, 26), ...Array.from({ length: 10 }, (_, i) => { const a = i * 36 * DEG; return [LL(50 + 26 * Math.cos(a), 50 + 26 * Math.sin(a), 50 + 40 * Math.cos(a), 50 + 40 * Math.sin(a), 4), C(50 + 42 * Math.cos(a), 50 + 42 * Math.sin(a), 5)]; }), X(C(42, 44, 5)), X(C(58, 58, 6))], 'virus biology'),
  S('brain', 'science', '뇌', 'Brain', [C(34, 40, 22), C(60, 34, 22), C(70, 58, 20), C(40, 62, 20), X(PL([[50, 20], [46, 40], [54, 56], [50, 78]], 3))], 'mind think'),
  S('compass', 'science', '나침반', 'Compass', [C(50, 50, 44), X(C(50, 50, 36)), P([[50, 18], [58, 50], [50, 82], [42, 50]]), X(P([[50, 50], [58, 50], [50, 82], [42, 50]]))], 'direction navigation'),
  S('wave2', 'science', '사인파', 'Sine Wave', [PL(Array.from({ length: 41 }, (_, i) => [6 + i * 2.2, 50 - 30 * Math.sin((i / 40) * 4 * Math.PI)]), 6)], 'signal physics'),
  S('prism', 'science', '프리즘', 'Prism', [P([[50, 14], [86, 80], [14, 80]]), X(P([[50, 30], [72, 70], [28, 70]])), LL(4, 54, 34, 48, 4)], 'light optics'),
  S('pill', 'science', '알약', 'Capsule', [LL(24, 76, 76, 24, 30), X(LL(49, 51, 51, 49, 2))], 'medicine health'),
  S('stethoscope', 'science', '청진기', 'Stethoscope', [ARC(42, 34, 16, 22, 0, 180), R(18, 10, 6, 26), R(60, 10, 6, 26), PL([[42, 56], [42, 72], [62, 84], [76, 76]], 5), C(78, 66, 10), X(C(78, 66, 5))], 'doctor health'),
  S('syringe', 'science', '주사기', 'Syringe', [P([[30, 62], [64, 28], [74, 38], [40, 72]]), LL(69, 33, 84, 18, 4), R(78, 8, 16, 6, 2), LL(32, 68, 12, 88, 3)], 'medicine vaccine'),

  // ── people ──
  S('personA', 'people', '사람', 'Person', person(50), 'human user'),
  S('twoPeople', 'people', '두 사람', 'Two People', [...person(32, 0.85), ...person(68, 0.85)], 'team pair'),
  S('group', 'people', '그룹', 'Group', [...person(22, 0.7), ...person(50, 0.9), ...person(78, 0.7)], 'team crowd'),
  S('user', 'people', '사용자', 'User', [C(50, 32, 20), SEC(50, 96, 40, 180, 360)], 'profile account'),
  S('face', 'people', '얼굴', 'Smiley Face', [C(50, 50, 44), X(C(36, 40, 6)), X(C(64, 40, 6)), X(ARC(50, 54, 18, 24, 20, 160))], 'happy emoji'),
  S('sadFace', 'people', '슬픈 얼굴', 'Sad Face', [C(50, 50, 44), X(C(36, 40, 6)), X(C(64, 40, 6)), X(ARC(50, 86, 18, 24, 210, 330))], 'unhappy emoji'),
  S('hand', 'people', '손', 'Raised Hand', [R(28, 44, 46, 46, 12), ...[30, 42, 54, 66].map((x, i) => R(x, 14 + Math.abs(1.5 - i) * 5, 9, 40, 4.5)), LL(30, 66, 14, 44, 10)], 'stop wave'),
  S('thumbsUp', 'people', '좋아요', 'Thumbs Up', [R(30, 44, 46, 42, 8), P([[30, 46], [44, 16], [54, 18], [52, 44]]), R(12, 46, 14, 40, 3)], 'like ok'),
  S('handshake', 'people', '악수', 'Handshake', [P([[4, 40], [26, 34], [50, 46], [74, 34], [96, 40], [96, 60], [74, 66], [52, 80], [40, 74], [26, 66], [4, 60]]), X(P([[44, 54], [56, 54], [60, 66], [48, 70]]))], 'deal agreement'),
  S('footprint', 'people', '발자국', 'Footprint', [E(50, 62, 18, 26), C(34, 26, 6), C(44, 20, 6), C(54, 20, 6), C(64, 24, 5), C(71, 32, 4)], 'walk step'),
  S('baby', 'people', '아기', 'Baby', [C(50, 34, 22), E(50, 78, 22, 16), C(50, 16, 4)], 'child infant'),
  S('family', 'people', '가족', 'Family', [...person(26, 0.85), ...person(74, 0.85), C(50, 58, 8), R(42, 66, 16, 18, 5)], 'parents child'),
  S('heartHands', 'people', '사랑하는 손', 'Heart Hands', [HEART(50, 40, 26), P([[14, 60], [34, 88], [50, 70], [66, 88], [86, 60], [76, 54], [50, 64], [24, 54]])], 'love care'),
  S('speech', 'people', '말풍선', 'Speech Bubble', [R(8, 10, 84, 60, 14), P([[24, 66], [20, 92], [44, 68]])], 'talk chat'),
  S('thought', 'people', '생각 풍선', 'Thought Bubble', [...CLOUD(54, 40, 36), C(22, 80, 7), C(12, 92, 4)], 'think idea'),
  S('silhouetteF', 'people', '여성', 'Woman', [C(50, 18, 11), P([[36, 34], [64, 34], [76, 74], [24, 74]]), R(40, 74, 7, 20), R(53, 74, 7, 20)], 'female'),
  S('silhouetteM', 'people', '남성', 'Man', [C(50, 18, 11), R(34, 32, 32, 36, 8), R(37, 64, 11, 30, 3), R(52, 64, 11, 30, 3)], 'male'),
  S('wheelchair', 'people', '휠체어', 'Wheelchair', [C(40, 14, 8), PL([[40, 26], [40, 54], [64, 54], [74, 80]], 9), C(44, 72, 20), X(C(44, 72, 13))], 'accessibility'),
  S('runner', 'people', '달리는 사람', 'Runner', [C(60, 14, 9), PL([[56, 26], [46, 54]], 10), PL([[46, 54], [60, 70], [56, 92]], 8), PL([[46, 54], [30, 70], [16, 70]], 8), PL([[54, 32], [70, 44], [82, 36]], 7), PL([[52, 32], [36, 34], [28, 44]], 7)], 'sport run'),
  S('crowd', 'people', '군중', 'Audience', [...[16, 38, 62, 84].map((x) => [C(x, 54, 9), SEC(x, 94, 18, 180, 360)]), ...[27, 50, 73].map((x) => [C(x, 30, 8), SEC(x, 66, 14, 180, 360)])], 'people'),
  S('teacherP', 'people', '선생님', 'Teacher', [...person(30, 0.9), R(54, 18, 40, 30, 2), X(R(58, 22, 32, 22)), LL(40, 44, 58, 30, 4)], 'presenter'),
  S('chef', 'people', '요리사', 'Chef', [CLOUD(50, 24, 18), R(36, 26, 28, 10), C(50, 46, 12), R(32, 60, 36, 32, 8)], 'cook'),
  S('astronaut', 'people', '우주 비행사', 'Astronaut', [C(50, 28, 20), X(R(38, 20, 24, 14, 6)), R(28, 48, 44, 32, 10), R(32, 78, 14, 16, 4), R(54, 78, 14, 16, 4), R(20, 50, 10, 26, 5), R(70, 50, 10, 26, 5)], 'space'),
  S('superhero', 'people', '영웅', 'Hero', [C(50, 16, 10), P([[34, 30], [66, 30], [86, 88], [50, 70], [14, 88]]), R(38, 30, 24, 40, 6)], 'cape power'),

  // ── places ──
  S('houseA', 'places', '집', 'House', house(), 'home'),
  S('building', 'places', '건물', 'Building', [R(24, 8, 52, 84, 2), ...[0, 1, 2, 3, 4, 5].flatMap((r) => [0, 1, 2].map((c) => X(R(30 + c * 15, 14 + r * 12, 10, 7)))), X(R(44, 80, 12, 12))], 'office city'),
  S('city', 'places', '도시', 'City Skyline', [R(6, 46, 18, 46), R(26, 26, 20, 66), R(48, 12, 16, 80), R(66, 36, 14, 56), R(82, 54, 12, 38), ...[30, 40, 50, 60, 70].map((y) => X(R(30, y, 12, 4))), ...[20, 32, 44, 56].map((y) => X(R(52, y, 8, 5)))], 'urban'),
  S('castle', 'places', '성', 'Castle', [P([[10, 92], [10, 34], [18, 34], [18, 42], [26, 42], [26, 34], [34, 34], [34, 46], [66, 46], [66, 34], [74, 34], [74, 42], [82, 42], [82, 34], [90, 34], [90, 92]]), R(38, 22, 24, 26), P([[36, 22], [50, 6], [64, 22]]), X(SEC(50, 92, 12, 180, 360)), X(R(38, 80, 24, 12))], 'kingdom'),
  S('church', 'places', '교회', 'Church', [P([[30, 92], [30, 46], [50, 26], [70, 46], [70, 92]]), R(47, 4, 6, 24), R(40, 10, 20, 6), X(SEC(50, 92, 9, 180, 360)), X(R(41, 80, 18, 12))], 'chapel'),
  S('school', 'places', '학교', 'School', [P([[10, 92], [10, 44], [50, 20], [90, 44], [90, 92]]), X(C(50, 46, 8)), X(R(42, 70, 16, 22)), X(R(18, 56, 12, 12)), X(R(70, 56, 12, 12)), R(49, 4, 3, 18), P([[52, 4], [66, 8], [52, 12]])], 'education'),
  S('hospital', 'places', '병원', 'Hospital', [R(14, 22, 72, 70, 3), X(R(44, 30, 12, 32)), X(R(34, 40, 32, 12)), X(R(42, 74, 16, 18))], 'health'),
  S('factory', 'places', '공장', 'Factory', [P([[6, 92], [6, 50], [28, 36], [28, 50], [50, 36], [50, 50], [72, 36], [72, 12], [84, 12], [84, 50], [94, 50], [94, 92]]), X(R(16, 66, 12, 10)), X(R(40, 66, 12, 10)), X(R(64, 66, 12, 10))], 'industry'),
  S('tent', 'places', '텐트', 'Tent', [P([[50, 10], [94, 88], [6, 88]]), X(P([[50, 46], [64, 88], [36, 88]]))], 'camping'),
  S('lighthouse', 'places', '등대', 'Lighthouse', [P([[40, 32], [60, 32], [66, 92], [34, 92]]), R(38, 18, 24, 14, 2), P([[36, 18], [50, 6], [64, 18]]), X(R(40, 50, 20, 6)), X(R(38, 70, 24, 6)), P([[62, 22], [94, 14], [94, 34]])], 'sea coast'),
  S('bridge', 'places', '다리', 'Bridge', [R(4, 52, 92, 8), ARC(50, 92, 34, 42, 180, 360), ...[22, 36, 64, 78].map((x) => R(x, 36, 4, 18)), R(8, 60, 6, 32), R(86, 60, 6, 32)], 'river'),
  S('tower', 'places', '탑', 'Tower', [P([[50, 4], [58, 30], [70, 92], [58, 92], [50, 64], [42, 92], [30, 92], [42, 30]]), R(38, 40, 24, 5), R(34, 62, 32, 5)], 'landmark paris'),
  S('pyramid', 'places', '피라미드', 'Pyramid', [P([[50, 12], [94, 86], [6, 86]]), X(P([[50, 12], [54, 86], [48, 86]]))], 'egypt'),
  S('windmill', 'places', '풍차', 'Windmill', [P([[40, 40], [60, 40], [66, 92], [34, 92]]), ...[45, 135, 225, 315].map((a) => P([[50, 36], [50 + 40 * Math.cos(a * DEG) + 6 * Math.cos((a + 90) * DEG), 36 + 40 * Math.sin(a * DEG) + 6 * Math.sin((a + 90) * DEG)], [50 + 40 * Math.cos(a * DEG), 36 + 40 * Math.sin(a * DEG)]])), C(50, 36, 5)], 'farm'),
  S('barn', 'places', '헛간', 'Barn', [P([[10, 92], [10, 40], [30, 18], [70, 18], [90, 40], [90, 92]]), X(R(34, 54, 32, 38)), LL(36, 56, 64, 90, 4), LL(64, 56, 36, 90, 4)], 'farm'),
  S('shop', 'places', '가게', 'Shop', [R(14, 40, 72, 52), P([[8, 22], [92, 22], [92, 40], [8, 40]]), X(R(22, 54, 22, 18)), X(R(54, 54, 20, 38)), ...[18, 34, 50, 66].map((x) => X(R(x, 22, 8, 18)))], 'store market'),
  S('stadium', 'places', '경기장', 'Stadium', [E(50, 60, 46, 30), X(E(50, 60, 32, 18)), R(46, 8, 3, 22), P([[49, 8], [60, 12], [49, 16]])], 'sport arena'),
  S('fountain', 'places', '분수', 'Fountain', [E(50, 82, 40, 10), R(44, 50, 12, 32), E(50, 50, 22, 6), PL([[50, 46], [50, 16]], 5), PL([[50, 18], [30, 40]], 4), PL([[50, 18], [70, 40]], 4)], 'park water'),
  S('bench', 'places', '벤치', 'Park Bench', [R(8, 30, 84, 10, 3), R(8, 46, 84, 10, 3), R(14, 56, 6, 32), R(80, 56, 6, 32), R(14, 40, 6, 6), R(80, 40, 6, 6)], 'park'),
  S('mountainHome', 'places', '오두막', 'Cabin', [P([[50, 14], [92, 52], [80, 52], [80, 90], [20, 90], [20, 52], [8, 52]]), R(64, 18, 10, 22), X(R(42, 64, 16, 26))], 'house wood'),
  S('igloo', 'places', '이글루', 'Igloo', [SEC(50, 84, 44, 180, 360), X(SEC(50, 84, 14, 180, 360)), ...[56, 70].map((y) => X(R(6, y, 88, 2)))], 'ice winter'),
  S('pagoda', 'places', '탑(동양)', 'Pagoda', [P([[10, 34], [50, 14], [90, 34]]), R(28, 34, 44, 14), P([[14, 58], [50, 42], [86, 58]]), R(30, 58, 40, 14), P([[18, 82], [50, 66], [82, 82]]), R(32, 82, 36, 10)], 'temple asia'),
  S('signpost', 'places', '이정표', 'Signpost', [R(46, 10, 8, 84), P([[18, 18], [76, 18], [88, 28], [76, 38], [18, 38]]), P([[82, 46], [24, 46], [12, 56], [24, 66], [82, 66]])], 'direction'),
  S('tentCircus', 'places', '서커스 천막', 'Circus Tent', [P([[50, 8], [92, 46], [86, 90], [14, 90], [8, 46]]), X(P([[50, 52], [62, 90], [38, 90]])), R(48, 0, 4, 10)], 'fun fair'),

  // ── transportation ──
  S('carA', 'transportation', '자동차', 'Car', car(), 'vehicle drive'),
  S('bus', 'transportation', '버스', 'Bus', [R(8, 18, 84, 58, 8), ...[14, 34, 54].map((x) => X(R(x, 26, 16, 18, 2))), X(R(74, 26, 12, 34, 2)), C(28, 78, 9), C(72, 78, 9)], 'public transport'),
  S('truck', 'transportation', '트럭', 'Truck', [R(6, 24, 56, 46, 3), P([[62, 36], [82, 36], [94, 52], [94, 70], [62, 70]]), X(P([[68, 42], [80, 42], [88, 54], [68, 54]])), C(24, 74, 10), C(78, 74, 10)], 'delivery'),
  S('bicycle', 'transportation', '자전거', 'Bicycle', [C(24, 66, 18), X(C(24, 66, 13)), C(76, 66, 18), X(C(76, 66, 13)), PL([[24, 66], [42, 36], [64, 36], [76, 66]], 4), PL([[42, 36], [50, 66], [64, 36]], 4), R(36, 28, 14, 5, 2), R(60, 26, 10, 5, 2)], 'bike cycle'),
  S('motorcycle', 'transportation', '오토바이', 'Motorcycle', [C(22, 70, 16), X(C(22, 70, 9)), C(78, 70, 16), X(C(78, 70, 9)), P([[30, 50], [70, 44], [78, 56], [60, 66], [36, 66]]), R(40, 38, 22, 8, 4), LL(68, 44, 74, 28, 5)], 'bike'),
  S('train', 'transportation', '기차', 'Train', [R(18, 10, 64, 70, 12), X(R(26, 20, 48, 26, 3)), X(C(32, 62, 5)), X(C(68, 62, 5)), LL(28, 82, 18, 94, 5), LL(72, 82, 82, 94, 5)], 'rail metro'),
  S('airplane', 'transportation', '비행기', 'Airplane', [P([[50, 4], [56, 16], [56, 40], [94, 58], [94, 66], [56, 56], [56, 80], [68, 90], [68, 96], [50, 90], [32, 96], [32, 90], [44, 80], [44, 56], [6, 66], [6, 58], [44, 40], [44, 16]])], 'flight travel'),
  S('helicopter', 'transportation', '헬리콥터', 'Helicopter', [E(44, 54, 24, 16), R(60, 50, 30, 6, 3), R(84, 42, 6, 18, 2), R(40, 34, 8, 8), R(10, 30, 68, 4, 2), R(26, 72, 40, 4, 2), X(SEC(40, 54, 12, 180, 270))], 'fly'),
  S('ship', 'transportation', '배', 'Ship', [P([[6, 60], [94, 60], [80, 86], [20, 86]]), R(26, 40, 44, 20, 2), R(36, 24, 12, 16), R(54, 28, 10, 12), ...[34, 46, 58].map((x) => X(C(x, 50, 3)))], 'boat sea cruise'),
  S('sailboat', 'transportation', '돛단배', 'Sailboat', [P([[10, 70], [90, 70], [76, 88], [24, 88]]), P([[50, 6], [50, 64], [16, 64]]), P([[56, 18], [86, 64], [56, 64]])], 'boat sea'),
  S('rocketT', 'transportation', '우주선', 'Spaceship', [E(50, 40, 14, 34), P([[36, 50], [20, 80], [36, 72]]), P([[64, 50], [80, 80], [64, 72]]), X(C(50, 34, 6)), P([[44, 74], [56, 74], [50, 96]])], 'space'),
  S('taxi', 'transportation', '택시', 'Taxi', [...car(6), R(42, 24, 16, 8, 2)], 'cab'),
  S('tractor', 'transportation', '트랙터', 'Tractor', [R(36, 30, 26, 30, 3), R(36, 50, 56, 14, 3), C(30, 70, 20), X(C(30, 70, 8)), C(80, 76, 12), X(C(80, 76, 5)), R(76, 30, 4, 20)], 'farm'),
  S('scooter', 'transportation', '킥보드', 'Scooter', [C(20, 80, 10), C(80, 80, 10), R(24, 72, 52, 6, 3), LL(74, 74, 64, 20, 6), R(54, 14, 22, 6, 3)], 'kick'),
  S('trafficLight', 'transportation', '신호등', 'Traffic Light', [R(32, 6, 36, 72, 8), X(C(50, 20, 8)), X(C(50, 42, 8)), X(C(50, 64, 8)), R(46, 78, 8, 16)], 'road signal'),
  S('fuel', 'transportation', '주유소', 'Fuel Pump', [R(18, 14, 44, 78, 4), X(R(24, 20, 32, 20, 2)), PL([[62, 30], [78, 40], [78, 72], [86, 72], [86, 34]], 5), R(10, 86, 60, 6, 2)], 'gas station'),
  S('road', 'transportation', '도로', 'Road', [P([[38, 6], [62, 6], [92, 94], [8, 94]]), ...[12, 34, 60].map((y, i) => X(R(48 - i, y, 4 + i * 2, 12 + i * 4)))], 'street highway'),
  S('anchorT', 'transportation', '항구', 'Harbor', [C(50, 14, 7), X(C(50, 14, 3)), R(47, 20, 6, 60), R(36, 28, 28, 5, 2), ARC(50, 58, 26, 32, 0, 180), R(4, 86, 92, 6, 2)], 'port'),
  S('balloonHot', 'transportation', '열기구', 'Hot Air Balloon', [C(50, 34, 30), P([[24, 48], [76, 48], [58, 72], [42, 72]]), R(40, 78, 20, 14, 2), LL(42, 72, 42, 78, 2), LL(58, 72, 58, 78, 2)], 'fly travel'),
  S('subway', 'transportation', '지하철', 'Subway', [R(16, 8, 68, 74, 14), X(R(24, 18, 22, 26, 3)), X(R(54, 18, 22, 26, 3)), X(C(32, 62, 5)), X(C(68, 62, 5)), P([[24, 82], [36, 82], [20, 96], [8, 96]]), P([[76, 82], [64, 82], [80, 96], [92, 96]])], 'metro rail'),
  S('cableCar', 'transportation', '케이블카', 'Cable Car', [LL(4, 14, 96, 26, 3), R(46, 18, 8, 16), R(24, 34, 52, 50, 6), X(R(30, 42, 18, 18, 2)), X(R(52, 42, 18, 18, 2))], 'gondola'),
  S('parking', 'transportation', '주차', 'Parking', [R(8, 8, 84, 84, 14), X(R(32, 22, 12, 56)), X(ARC(46, 40, 6, 18, -90, 90)), X(R(44, 22, 4, 12)), X(R(44, 46, 4, 12))], 'car park'),
  S('van', 'transportation', '승합차', 'Van', [P([[6, 26], [70, 26], [92, 48], [92, 74], [6, 74]]), X(P([[72, 32], [86, 48], [72, 48]])), X(R(14, 32, 20, 16, 2)), X(R(40, 32, 22, 16, 2)), C(26, 76, 10), C(74, 76, 10)], 'vehicle'),
  S('ambulance', 'transportation', '구급차', 'Ambulance', [P([[6, 24], [64, 24], [64, 36], [80, 36], [94, 52], [94, 74], [6, 74]]), X(R(26, 32, 8, 28)), X(R(16, 42, 28, 8)), C(26, 76, 10), C(74, 76, 10)], 'emergency'),

  // ── work ──
  S('briefcase', 'work', '서류 가방', 'Briefcase', [R(8, 28, 84, 58, 6), ARC(50, 28, 10, 16, 180, 360), X(R(8, 50, 84, 4)), R(44, 46, 12, 12, 2)], 'business job'),
  S('laptop', 'work', '노트북', 'Laptop', [R(18, 16, 64, 46, 4), X(R(24, 22, 52, 34)), P([[6, 66], [94, 66], [88, 78], [12, 78]])], 'computer'),
  S('monitor', 'work', '모니터', 'Desktop Computer', [R(8, 10, 84, 56, 4), X(R(14, 16, 72, 44)), R(44, 66, 12, 14), R(28, 80, 44, 8, 3)], 'screen'),
  S('keyboard', 'work', '키보드', 'Keyboard', [R(4, 30, 92, 40, 5), ...[0, 1, 2].flatMap((r) => Array.from({ length: 9 }, (_, c) => X(R(10 + c * 9.2, 36 + r * 9, 7, 6, 1)))), X(R(24, 62, 52, 4, 1))], 'type'),
  S('mouseW', 'work', '마우스', 'Computer Mouse', [R(28, 12, 44, 76, 22), X(R(49, 12, 2, 28)), X(R(28, 38, 44, 2))], 'click'),
  S('printer', 'work', '프린터', 'Printer', [R(24, 8, 52, 22, 2), R(8, 30, 84, 38, 6), R(24, 58, 52, 34, 2), X(R(30, 66, 40, 3)), X(R(30, 74, 30, 3)), X(C(80, 42, 4))], 'print'),
  S('folder', 'work', '폴더', 'Folder', [P([[6, 20], [38, 20], [46, 30], [94, 30], [94, 84], [6, 84]])], 'files'),
  S('document', 'work', '문서', 'Document', [P([[20, 6], [64, 6], [82, 24], [82, 94], [20, 94]]), X(P([[64, 6], [64, 24], [82, 24]])), ...[36, 48, 60, 72].map((y) => X(R(30, y, 42, 4)))], 'file paper'),
  S('clipboard', 'work', '클립보드', 'Clipboard', [R(18, 12, 64, 82, 6), X(R(26, 24, 48, 62)), R(36, 6, 28, 14, 4), ...[34, 48, 62].map((y) => R(32, y, 36, 4))], 'checklist'),
  S('calendar', 'work', '달력', 'Calendar', [R(10, 16, 80, 76, 6), X(R(16, 36, 68, 50)), R(26, 6, 8, 18, 3), R(66, 6, 8, 18, 3), ...[0, 1, 2].flatMap((r) => [0, 1, 2, 3].map((c) => R(22 + c * 15, 42 + r * 14, 10, 9, 1)))], 'date schedule'),
  S('envelope', 'work', '봉투', 'Envelope', [R(6, 20, 88, 60, 4), X(P([[10, 24], [90, 24], [50, 54]]))], 'mail email letter'),
  S('chartBar', 'work', '막대 차트', 'Bar Chart', [R(10, 52, 16, 38), R(32, 32, 16, 58), R(54, 42, 16, 48), R(76, 14, 16, 76), R(6, 90, 88, 4)], 'statistics graph'),
  S('chartPie', 'work', '원형 차트', 'Pie Chart', [SEC(46, 54, 38, -90, 200), SEC(54, 46, 38, 200, 270)], 'statistics graph'),
  S('chartLine', 'work', '꺾은선 차트', 'Line Chart', [R(8, 10, 5, 80), R(8, 86, 84, 5), PL([[18, 72], [38, 50], [56, 60], [84, 22]], 7), C(84, 22, 6)], 'trend growth'),
  S('target', 'work', '과녁', 'Target', [C(50, 50, 44), X(C(50, 50, 34)), C(50, 50, 24), X(C(50, 50, 14)), C(50, 50, 6)], 'goal aim'),
  S('trophy', 'work', '트로피', 'Trophy', [P([[26, 10], [74, 10], [72, 40], [56, 58], [44, 58], [28, 40]]), ARC(26, 26, 8, 14, 90, 270), ARC(74, 26, 8, 14, -90, 90), R(44, 58, 12, 16), R(30, 74, 40, 16, 3)], 'win award cup'),
  S('handshakeW', 'work', '협력', 'Partnership', [C(30, 30, 12), C(70, 30, 12), SEC(30, 80, 22, 180, 360), SEC(70, 80, 22, 180, 360), LL(30, 62, 70, 62, 8)], 'team'),
  S('presentation', 'work', '프레젠테이션', 'Presentation', [R(8, 10, 84, 54, 3), X(R(14, 16, 72, 42)), R(20, 40, 10, 14), R(36, 30, 10, 24), R(52, 22, 10, 32), R(47, 64, 6, 16), LL(50, 78, 30, 94, 5), LL(50, 78, 70, 94, 5)], 'slides meeting'),
  S('coins', 'work', '동전', 'Coins', [E(36, 74, 28, 10), R(8, 58, 56, 16), E(36, 58, 28, 10), X(E(36, 58, 22, 6)), E(66, 42, 26, 10), R(40, 28, 52, 14), E(66, 28, 26, 10)], 'money finance'),
  S('wallet', 'work', '지갑', 'Wallet', [R(8, 22, 84, 62, 8), X(R(60, 42, 34, 22, 6)), C(72, 53, 4)], 'money'),
  S('idea2', 'work', '전략', 'Strategy', [C(26, 26, 14), X(C(26, 26, 7)), C(74, 74, 14), PL([[38, 34], [62, 66]], 5), LL(70, 16, 86, 32, 6), LL(86, 16, 70, 32, 6)], 'plan'),
  S('rocketW', 'work', '시작', 'Launch', [P([[50, 6], [66, 26], [66, 64], [34, 64], [34, 26]]), P([[34, 44], [18, 70], [34, 64]]), P([[66, 44], [82, 70], [66, 64]]), X(C(50, 36, 7)), PL([[42, 72], [38, 90]], 5), PL([[58, 72], [62, 90]], 5)], 'startup'),
  S('puzzle', 'work', '퍼즐', 'Puzzle Piece', [R(14, 24, 62, 62, 4), C(45, 20, 10), C(80, 55, 10), X(C(14, 55, 9))], 'solution'),
  S('megaphone', 'work', '메가폰', 'Megaphone', [P([[18, 38], [74, 12], [74, 84], [18, 58]]), R(8, 38, 12, 20, 3), R(26, 58, 12, 24, 3)], 'announce marketing'),

  // ── food ──
  S('appleF', 'food', '사과', 'Apple', [C(36, 58, 26), C(64, 58, 26), R(48, 14, 4, 18, 2), LEAF(64, 22, 22, 10, -25)], 'fruit'),
  S('pear', 'food', '배', 'Pear', [C(50, 66, 26), C(50, 36, 16), R(48, 10, 4, 14, 2)], 'fruit'),
  S('banana', 'food', '바나나', 'Banana', [ARC(30, 20, 54, 72, 10, 80), R(74, 18, 6, 12, 2)], 'fruit'),
  S('cherry', 'food', '체리', 'Cherries', [C(30, 72, 16), C(68, 68, 16), PL([[30, 58], [50, 18], [68, 54]], 4), LEAF(58, 16, 20, 8, -20)], 'fruit'),
  S('grapes', 'food', '포도', 'Grapes', [...[[38, 30], [54, 30], [70, 30], [46, 44], [62, 44], [38, 58], [54, 58], [46, 72], [54, 86]].map(([x, y]) => C(x, y, 9)), R(52, 6, 4, 16, 2)], 'fruit'),
  S('strawberry', 'food', '딸기', 'Strawberry', [P([[18, 34], [82, 34], [74, 62], [50, 94], [26, 62]]), ST(50, 30, 5, 18, 6), ...[[36, 48], [56, 46], [46, 62], [62, 62], [50, 78], [34, 62]].map(([x, y]) => X(E(x, y, 1.6, 3)))], 'fruit berry'),
  S('watermelon', 'food', '수박', 'Watermelon', [SEC(50, 30, 44, 0, 180), X(SEC(50, 30, 36, 0, 180)), SEC(50, 30, 32, 0, 180), ...[[38, 44], [50, 52], [62, 44], [50, 38]].map(([x, y]) => X(E(x, y, 2, 3.5)))], 'fruit summer'),
  S('lemon', 'food', '레몬', 'Lemon', [E(50, 50, 38, 26), P([[10, 50], [4, 46], [4, 54]]), P([[90, 50], [96, 46], [96, 54]])], 'fruit citrus'),
  S('carrot', 'food', '당근', 'Carrot', [P([[30, 30], [70, 30], [50, 94]]), LEAF(42, 18, 24, 8, -70), LEAF(58, 18, 24, 8, -110), ...[44, 58, 72].map((y) => X(R(40, y, 10, 2)))], 'vegetable'),
  S('broccoli', 'food', '브로콜리', 'Broccoli', [C(34, 36, 16), C(56, 28, 18), C(70, 46, 14), C(46, 50, 16), P([[42, 56], [58, 56], [56, 92], [44, 92]])], 'vegetable'),
  S('corn', 'food', '옥수수', 'Corn', [E(50, 46, 16, 38), LEAF(30, 70, 40, 12, -60), LEAF(70, 70, 40, 12, -120), ...[24, 36, 48, 60].map((y) => X(R(38, y, 24, 2)))], 'vegetable'),
  S('egg', 'food', '달걀', 'Egg', [P(Array.from({ length: 48 }, (_, k) => { const tt = (k / 48) * 2 * Math.PI; return [50 + 30 * Math.cos(tt), 52 + 40 * Math.sin(tt) * (Math.sin(tt) < 0 ? 1 : 0.8) + (Math.sin(tt) < 0 ? 0 : 0)]; }))], 'breakfast'),
  S('friedEgg', 'food', '달걀 프라이', 'Fried Egg', [CLOUD(50, 54, 36), X(C(50, 50, 14)), C(50, 50, 10)], 'breakfast'),
  S('bread', 'food', '빵', 'Bread', [R(14, 40, 72, 48, 6), C(30, 40, 18), C(52, 34, 22), C(72, 40, 18)], 'bakery toast'),
  S('cheese', 'food', '치즈', 'Cheese', [P([[8, 76], [8, 46], [80, 22], [92, 46], [92, 76]]), X(C(30, 60, 6)), X(C(56, 54, 5)), X(C(72, 66, 7))], 'dairy'),
  S('pizza', 'food', '피자', 'Pizza Slice', [P([[50, 92], [12, 18], [88, 18]]), R(10, 10, 80, 10, 5), X(C(40, 36, 6)), X(C(60, 40, 5)), X(C(50, 62, 5))], 'fast food'),
  S('burger', 'food', '햄버거', 'Burger', [SEC(50, 42, 38, 180, 360), R(10, 46, 80, 8, 4), R(8, 56, 84, 8, 3), R(12, 66, 76, 18, 8)], 'fast food'),
  S('hotdog', 'food', '핫도그', 'Hot Dog', [R(6, 42, 88, 16, 8), R(14, 50, 72, 22, 10), PL([[18, 42], [30, 36], [42, 42], [54, 36], [66, 42], [78, 36]], 3)], 'fast food'),
  S('iceCream', 'food', '아이스크림', 'Ice Cream', [C(50, 34, 22), C(36, 44, 12), C(64, 44, 12), P([[32, 50], [68, 50], [50, 96]])], 'dessert cone'),
  S('cake', 'food', '케이크', 'Cake', [R(14, 50, 72, 40, 4), X(R(14, 64, 72, 4)), R(10, 88, 80, 6, 3), ...[30, 50, 70].map((x) => [R(x - 2, 32, 4, 18), DROP(x, 26, 4)])], 'birthday party dessert'),
  S('cupcake', 'food', '컵케이크', 'Cupcake', [P([[24, 54], [76, 54], [68, 92], [32, 92]]), CLOUD(50, 44, 26), C(50, 18, 6)], 'dessert'),
  S('donut', 'food', '도넛', 'Doughnut', [C(50, 50, 40), X(C(50, 50, 14))], 'dessert'),
  S('coffee', 'food', '커피', 'Coffee Cup', [...cup(), PL([[36, 22], [40, 12], [36, 4]], 3), PL([[52, 22], [56, 12], [52, 4]], 3)], 'drink cafe'),
  S('bottleF', 'food', '병', 'Bottle', bottle(), 'drink'),

  // ── activities ──
  S('soccer', 'activities', '축구공', 'Soccer Ball', [C(50, 50, 44), X(RG(50, 50, 5, 14)), ...[0, 72, 144, 216, 288].map((a) => X(RG(50 + 32 * Math.cos((a - 90) * DEG), 50 + 32 * Math.sin((a - 90) * DEG), 5, 9, a + 90)))], 'football sport'),
  S('basketball', 'activities', '농구공', 'Basketball', [C(50, 50, 44), X(R(6, 48, 88, 4)), X(R(48, 6, 4, 88)), X(ARC(4, 50, 24, 28, -70, 70)), X(ARC(96, 50, 24, 28, 110, 250))], 'sport'),
  S('tennis', 'activities', '테니스', 'Tennis Racket', [E(42, 36, 26, 30), X(E(42, 36, 20, 24)), ...[24, 32, 40, 48].map((y) => R(22, y, 40, 1.6)), ...[30, 38, 46, 54].map((x) => R(x, 12, 1.6, 48)), LL(58, 60, 84, 92, 8), C(84, 18, 8)], 'sport'),
  S('baseball', 'activities', '야구', 'Baseball', [C(50, 50, 42), X(ARC(10, 50, 28, 32, -60, 60)), X(ARC(90, 50, 28, 32, 120, 240))], 'sport'),
  S('golf', 'activities', '골프', 'Golf', [R(46, 8, 4, 76), P([[50, 8], [80, 18], [50, 28]]), E(48, 86, 30, 6), C(72, 76, 5)], 'sport flag'),
  S('dumbbell', 'activities', '아령', 'Dumbbell', [R(26, 44, 48, 12, 3), R(10, 28, 16, 44, 4), R(74, 28, 16, 44, 4), R(4, 36, 8, 28, 3), R(88, 36, 8, 28, 3)], 'fitness gym'),
  S('medal', 'activities', '메달', 'Medal', [P([[30, 6], [44, 6], [56, 40], [42, 40]]), P([[70, 6], [56, 6], [44, 40], [58, 40]]), C(50, 66, 26), X(ST(50, 66, 5, 16, 7))], 'award winner'),
  S('swimmer', 'activities', '수영', 'Swimming', [C(70, 34, 9), PL([[20, 54], [44, 46], [62, 50]], 9), PL([[44, 46], [56, 30], [72, 22]], 7), ...[0, 1].map((k) => PL(Array.from({ length: 21 }, (_, i) => [6 + i * 4.4, 72 + k * 14 - 4 * Math.sin(i * 0.9)]), 5))], 'sport water'),
  S('bike2', 'activities', '사이클', 'Cycling', [C(24, 70, 16), X(C(24, 70, 11)), C(76, 70, 16), X(C(76, 70, 11)), PL([[24, 70], [44, 46], [70, 46], [76, 70]], 4), C(56, 18, 8), PL([[54, 28], [48, 44], [60, 56]], 7), PL([[54, 30], [70, 40]], 6)], 'sport ride'),
  S('hiking', 'activities', '등산', 'Hiking', [C(46, 12, 8), PL([[46, 24], [42, 52]], 10), PL([[42, 52], [54, 70], [50, 92]], 8), PL([[42, 52], [30, 72], [24, 92]], 8), R(50, 22, 16, 26, 5), LL(30, 30, 18, 92, 3)], 'walk mountain'),
  S('fishing', 'activities', '낚시', 'Fishing', [LL(10, 90, 70, 10, 4), PL([[70, 10], [80, 40], [80, 66]], 2), ARC(76, 70, 2, 6, 0, 180), E(40, 86, 12, 6), P([[52, 86], [60, 80], [60, 92]])], 'hobby'),
  S('camping', 'activities', '캠프파이어', 'Campfire', [P([[50, 8], [64, 34], [60, 46], [70, 40], [72, 56], [50, 68], [28, 56], [32, 40], [40, 46], [36, 30]]), LL(14, 84, 86, 66, 8), LL(14, 66, 86, 84, 8)], 'fire outdoor'),
  S('gamepad', 'activities', '게임 패드', 'Game Controller', [R(10, 30, 80, 40, 20), X(R(22, 46, 18, 6)), X(R(28, 40, 6, 18)), X(C(66, 44, 4)), X(C(76, 54, 4))], 'video game play'),
  S('dice', 'activities', '주사위', 'Dice', [R(10, 10, 80, 80, 12), ...[[30, 30], [70, 30], [50, 50], [30, 70], [70, 70]].map(([x, y]) => X(C(x, y, 7)))], 'game board'),
  S('chess', 'activities', '체스', 'Chess Knight', [P([[30, 92], [30, 80], [40, 74], [38, 56], [24, 54], [22, 44], [40, 22], [52, 12], [58, 18], [66, 20], [76, 40], [72, 74], [80, 80], [80, 92]]), X(C(48, 30, 3))], 'game strategy'),
  S('cards', 'activities', '카드', 'Playing Cards', [P([[16, 22], [52, 14], [64, 74], [28, 82]]), R(44, 18, 40, 62, 4), X(HEART(64, 46, 14))], 'game poker'),
  S('kite', 'activities', '연', 'Kite', [P([[50, 6], [78, 36], [50, 70], [22, 36]]), PL([[50, 70], [44, 80], [54, 88], [46, 96]], 3)], 'wind play'),
  S('paint', 'activities', '그림 그리기', 'Painting', [R(10, 10, 56, 42, 3), X(R(16, 16, 44, 30)), LL(86, 30, 54, 80, 7), P([[50, 76], [58, 84], [44, 94]])], 'art hobby'),
  S('reading', 'activities', '독서', 'Reading', [C(50, 18, 10), P([[10, 48], [48, 56], [48, 90], [10, 82]]), P([[90, 48], [52, 56], [52, 90], [90, 82]])], 'book hobby'),
  S('music2', 'activities', '음악 감상', 'Listening', [ARC(50, 50, 32, 40, 180, 360), R(8, 48, 16, 30, 6), R(76, 48, 16, 30, 6), E(44, 78, 7, 5), R(48, 54, 3, 24)], 'headphones'),
  S('travel', 'activities', '여행', 'Travel Suitcase', [R(16, 28, 68, 62, 8), ARC(50, 28, 8, 14, 180, 360), X(R(30, 28, 4, 62)), X(R(66, 28, 4, 62)), C(28, 92, 4), C(72, 92, 4)], 'luggage trip'),
  S('photo', 'activities', '사진 찍기', 'Photography', [R(6, 28, 88, 56, 8), R(30, 18, 26, 12, 3), X(C(50, 56, 18)), C(50, 56, 10), C(80, 40, 4)], 'camera'),
  S('yoga', 'activities', '요가', 'Yoga', [C(50, 14, 9), PL([[50, 26], [50, 56]], 10), PL([[50, 34], [20, 20]], 6), PL([[50, 34], [80, 20]], 6), PL([[50, 56], [24, 76], [50, 82], [76, 76], [50, 56]], 7)], 'fitness meditation'),
  S('skate', 'activities', '스케이트보드', 'Skateboard', [R(8, 52, 84, 10, 5), C(24, 72, 8), C(76, 72, 8)], 'sport'),
];

const BY_ID = new Map(LIBRARY.map((s) => [s.id, s]));
export const libraryShape = (id) => BY_ID.get(id) || null;

/** Search by Korean / English name, keywords or category. */
export function searchLibrary(q, cat = null) {
  const s = String(q || '').trim().toLowerCase();
  return LIBRARY.filter((x) => (!cat || x.cat === cat) && (!s || x.ko.includes(s) || x.en.toLowerCase().includes(s) || x.kw.includes(s) || x.cat.includes(s)));
}

/** Runs of consecutive parts of one kind: [{ cut, ds }]. */
function runs(item) {
  const out = [];
  for (const p of item.parts) {
    const cut = typeof p !== 'string';
    const d = cut ? p.cut : p;
    if (!d) continue;
    if (out.length && out.at(-1).cut === cut) out.at(-1).ds.push(d); else out.push({ cut, ds: [d] });
  }
  return out;
}

/** Gallery picture: the parts in order in an SVG mask (filled white, cut-outs black) — instant and exact. */
export function libraryThumb(item, size = 40, idPrefix = 'lt') {
  const id = `${idPrefix}-${item.id}`;
  const body = runs(item).map((r) => `<path d="${r.ds.join(' ')}" fill="${r.cut ? '#000' : '#fff'}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size}" height="${size}"><defs><mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">${body}</mask></defs><rect x="-5" y="-5" width="110" height="110" fill="currentColor" mask="url(#${id})"/></svg>`;
}

/** The shape as one evenodd outline: { d (0..1000 box), box (in the 100 grid) }. */
export function libraryPath(item) {
  const ring = (d) => ({ rings: flattenCmds(parsePath(d), 1.2).map((r) => r.pts), rule: 'nonzero' });
  let rings = [];
  for (const r of runs(item)) {
    for (let i = 0; i < r.ds.length; i += 29) {
      const batch = r.ds.slice(i, i + 29).map(ring);
      if (r.cut) { if (rings.length) rings = booleanOp([{ rings, rule: 'nonzero' }, ...batch], 'subtract'); }
      else rings = booleanOp(rings.length ? [{ rings, rule: 'nonzero' }, ...batch] : batch, 'union');
    }
  }
  return ringsToBoxPath(rings);
}
