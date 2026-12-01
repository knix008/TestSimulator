// Decorative items (package cliplib): badges & stamps, frames & borders, backgrounds,
// arrows & callouts, dividers & ornaments, stickers and one-colour icons (which can be inserted
// as editable shapes). Original artwork built from kit.js primitives.
import { svg, lg, rg, C, E, R, P, S, PG, L, G, T, starD, starPts, heartD, dropD, cloudD, polyD, circleD, rectD, rrectD, arcBandD, sliceD, gearD, raysD, waveD, rng, shade, mix, PAL } from './kit.js';

// ── one-colour glyphs (0..100 box, fill-rule evenodd: inner sub-paths are holes) ──
const ring = (cx, cy, r1, r2) => circleD(cx, cy, r2) + circleD(cx, cy, r1);
export const GLYPHS = {
  check: polyD([[12, 52], [26, 38], [42, 54], [76, 18], [90, 32], [42, 82]]),
  cross: polyD([[22, 10], [50, 38], [78, 10], [90, 22], [62, 50], [90, 78], [78, 90], [50, 62], [22, 90], [10, 78], [38, 50], [10, 22]]),
  plus: polyD([[40, 8], [60, 8], [60, 40], [92, 40], [92, 60], [60, 60], [60, 92], [40, 92], [40, 60], [8, 60], [8, 40], [40, 40]]),
  star: starD(50, 54, 46, 19),
  heart: heartD(6, 10, 88, 84),
  info: circleD(50, 50, 44) + circleD(50, 28, 7) + rrectD(43, 41, 14, 37, 3),
  warning: polyD([[50, 6], [96, 90], [4, 90]]) + rrectD(44, 34, 12, 30, 3) + circleD(50, 76, 6.5),
  question: circleD(50, 50, 44) + arcBandD(50, 38, 9, 18, 180, 450) + rectD(45, 56, 10, 9) + circleD(50, 76, 6),
  bulb: circleD(50, 38, 30) + rrectD(36, 72, 28, 8, 3) + rrectD(40, 84, 20, 8, 4),
  clock: ring(50, 50, 34, 44) + polyD([[46, 22], [54, 22], [54, 47], [72, 60], [67, 67], [46, 53]]),
  calendar: rrectD(8, 14, 84, 80, 10) + rectD(16, 38, 68, 48) + rectD(24, 46, 14, 12) + rectD(43, 46, 14, 12) + rectD(62, 46, 14, 12) + rectD(24, 64, 14, 12) + rectD(43, 64, 14, 12) + rrectD(24, 4, 10, 20, 4) + rrectD(66, 4, 10, 20, 4),
  phone: 'M30 8 Q38 6 42 14 L48 30 Q50 38 42 42 L38 46 Q44 60 54 62 L58 58 Q62 50 70 52 L86 58 Q94 62 92 70 L88 82 Q84 92 72 92 Q42 90 24 72 Q8 54 8 28 Q8 14 18 10Z',
  mail: rrectD(4, 18, 92, 64, 8) + polyD([[14, 28], [86, 28], [50, 56]]) + polyD([[12, 36], [42, 58], [12, 74]]) + polyD([[88, 36], [58, 58], [88, 74]]) + polyD([[20, 74], [46, 58], [50, 61], [54, 58], [80, 74]]),
  home: polyD([[50, 6], [96, 46], [84, 46], [84, 92], [62, 92], [62, 62], [38, 62], [38, 92], [16, 92], [16, 46], [4, 46]]),
  pin: 'M50 4 Q82 4 82 36 Q82 60 50 96 Q18 60 18 36 Q18 4 50 4Z' + circleD(50, 36, 13),
  search: ring(40, 40, 22, 34) + polyD([[64, 70], [70, 64], [94, 86], [86, 94]]),
  gear: gearD(50, 50, 46, 9, 0.2) + circleD(50, 50, 14),
  lock: arcBandD(50, 40, 20, 30, 180, 360) + rectD(20, 40, 10, 6) + rectD(70, 40, 10, 6) + rrectD(12, 46, 76, 50, 8) + circleD(50, 64, 7) + rectD(46, 66, 8, 16),
  user: circleD(50, 28, 22) + 'M8 94 Q8 56 50 56 Q92 56 92 94Z',
  cart: polyD([[2, 10], [18, 10], [24, 24], [96, 24], [86, 60], [32, 60], [34, 68], [88, 68], [88, 76], [28, 76], [14, 18], [2, 18]]) + circleD(36, 88, 8) + circleD(78, 88, 8),
  gift: rectD(8, 30, 84, 18) + rectD(14, 52, 72, 42) + 'M50 30 Q30 4 20 12 Q12 22 34 30Z M50 30 Q70 4 80 12 Q88 22 66 30Z' + rectD(44, 30, 12, 64),
  trophy: 'M22 6 H78 V36 Q78 64 50 64 Q22 64 22 36Z M18 12 V20 H10 Q10 40 22 44 V52 Q2 46 2 20 V12Z M82 12 V20 H90 Q90 40 78 44 V52 Q98 46 98 20 V12Z' + rectD(42, 64, 16, 14) + rrectD(24, 80, 52, 14, 3),
  flag: rrectD(10, 4, 8, 92, 3) + 'M22 8 Q40 2 56 10 Q72 18 92 10 V56 Q72 64 56 56 Q40 48 22 54Z',
  bell: 'M50 6 Q54 6 54 12 Q80 18 80 50 V68 L92 80 H8 L20 68 V50 Q20 18 46 12 Q46 6 50 6Z' + 'M38 86 H62 Q60 96 50 96 Q40 96 38 86Z',
  camera: rrectD(4, 24, 92, 66, 10) + rectD(32, 12, 36, 14) + circleD(50, 56, 22) + circleD(50, 56, 13) + circleD(82, 38, 5),
  music: circleD(27, 77, 12) + circleD(75, 69, 12) + polyD([[38, 69], [38, 18], [92, 6], [92, 61], [86, 61], [86, 22], [44, 32], [44, 69]]),
  cloud: cloudD(4, 18, 92, 66),
  sun: circleD(50, 50, 22) + raysD(50, 50, 28, 46, 10, 8),
  moon: 'M62 6 A44 44 0 1 0 94 70 A36 36 0 1 1 62 6Z',
  leaf: 'M10 90 Q6 26 90 10 Q94 74 26 84 Q40 60 64 36 Q36 54 18 90Z',
  bolt: polyD([[58, 2], [16, 56], [44, 56], [36, 98], [84, 38], [56, 38], [66, 2]]),
  play: circleD(50, 50, 44) + polyD([[40, 28], [72, 50], [40, 72]]),
  pause: circleD(50, 50, 44) + rectD(34, 28, 11, 44) + rectD(55, 28, 11, 44),
  download: polyD([[42, 6], [58, 6], [58, 44], [74, 44], [50, 70], [26, 44], [42, 44]]) + polyD([[6, 66], [16, 66], [16, 82], [84, 82], [84, 66], [94, 66], [94, 92], [6, 92]]),
  upload: polyD([[50, 6], [74, 32], [58, 32], [58, 66], [42, 66], [42, 32], [26, 32]]) + polyD([[6, 66], [16, 66], [16, 82], [84, 82], [84, 66], [94, 66], [94, 92], [6, 92]]),
  refresh: arcBandD(50, 54, 26, 38, -60, 210) + polyD([[64, 4], [92, 30], [58, 36]]),
  chat: 'M16 8 H84 Q96 8 96 20 V60 Q96 72 84 72 H44 L20 92 V72 H16 Q4 72 4 60 V20 Q4 8 16 8Z' + circleD(28, 40, 6) + circleD(50, 40, 6) + circleD(72, 40, 6),
  wifi: arcBandD(50, 86, 56, 68, 225, 315) + arcBandD(50, 86, 34, 46, 225, 315) + arcBandD(50, 86, 12, 24, 225, 315) + circleD(50, 86, 7),
  battery: rrectD(4, 26, 82, 48, 8) + rrectD(12, 34, 66, 32, 4) + rectD(18, 40, 14, 20) + rectD(36, 40, 14, 20) + rectD(54, 40, 14, 20) + rrectD(86, 40, 10, 20, 3),
  key: ring(28, 50, 10, 24) + polyD([[52, 44], [96, 44], [96, 58], [88, 58], [88, 70], [76, 70], [76, 58], [68, 58], [68, 66], [58, 66], [58, 56], [52, 56]]),
  bookmark: polyD([[20, 4], [80, 4], [80, 96], [50, 72], [20, 96]]),
  tag: polyD([[50, 4], [94, 4], [96, 50], [50, 96], [4, 50]]) + circleD(74, 26, 8),
  thumb: polyD([[4, 44], [22, 44], [22, 94], [4, 94]]) + 'M28 46 L46 40 L56 8 Q68 4 70 18 L66 38 L88 38 Q98 40 96 52 L88 86 Q84 94 74 94 H28Z',
  smile: circleD(50, 50, 44) + circleD(35, 40, 6) + circleD(65, 40, 6) + 'M28 58 Q50 84 72 58 Q50 70 28 58Z',
  target: circleD(50, 50, 46) + circleD(50, 50, 35) + circleD(50, 50, 24) + circleD(50, 50, 12),
  eye: 'M4 50 Q50 0 96 50 Q50 100 4 50Z' + circleD(50, 50, 20) + circleD(50, 50, 9),
  shield: 'M50 4 L90 18 Q90 72 50 96 Q10 72 10 18Z' + polyD([[28, 50], [36, 42], [46, 52], [66, 30], [74, 38], [46, 68]]),
  rocket: 'M50 4 Q78 22 74 62 L26 62 Q22 22 50 4Z' + circleD(50, 34, 9) + 'M26 46 L8 72 L26 68Z M74 46 L92 72 L74 68Z M38 66 H62 L50 94Z',
  document: 'M16 4 H62 L84 26 V96 H16Z' + polyD([[60, 8], [80, 28], [60, 28]]) + rectD(28, 42, 44, 7) + rectD(28, 56, 44, 7) + rectD(28, 70, 30, 7),
  chart: rectD(8, 60, 18, 34) + rectD(32, 40, 18, 54) + rectD(56, 22, 18, 72) + polyD([[78, 4], [96, 4], [96, 22]]) + polyD([[4, 50], [4, 42], [52, 14], [76, 6], [82, 12], [56, 22]]),
  people: circleD(30, 30, 14) + circleD(70, 30, 14) + 'M2 88 Q2 52 30 52 Q46 52 50 62 Q54 52 70 52 Q98 52 98 88Z',
};

const I = (id, ko, en, kw, w, h, body, defs = '', extra = {}) => ({ id, ko, en, kw, svg: svg(w, h, body, defs), ...extra });

// ── badges & stamps ──
function badges() {
  const fit = (text, w, base) => Math.min(base, (w / Math.max(1, [...text].reduce((s, ch) => s + (/[가-힣]/.test(ch) ? 1.05 : 0.68), 0))));
  const burst = (text, c1, c2, sub = '') => P(starD(50, 50, 48, 40, 18), `url(#g)`, { stroke: shade(c2, -0.25), 'stroke-width': 1.6 }) + C(50, 50, 34, 'none', { stroke: '#fff', 'stroke-width': 1.6, 'stroke-dasharray': '3 3', opacity: 0.8 }) + T(50, sub ? 52 : 58, text, fit(text, 58, 22), '#fff', { stroke: shade(c2, -0.3), sw: 1.2 }) + (sub ? T(50, 68, sub, 10, '#fff', { weight: 700 }) : '');
  const ribbon = (text, c) => PG([[2, 40], [18, 40], [18, 70], [2, 70], [10, 55]], shade(c, -0.25)) + PG([[98, 40], [82, 40], [82, 70], [98, 70], [90, 55]], shade(c, -0.25)) + PG([[14, 34], [86, 34], [86, 64], [14, 64]], c) + PG([[14, 64], [18, 70], [18, 64]], shade(c, -0.45)) + PG([[86, 64], [82, 70], [82, 64]], shade(c, -0.45)) + T(50, 55, text, fit(text, 64, 18), '#fff');
  const stamp = (text, c, rot = -12, sub = '') => G(C(50, 50, 44, 'none', { stroke: c, 'stroke-width': 4 }) + C(50, 50, 36, 'none', { stroke: c, 'stroke-width': 1.6 }) + R(6, 40, 88, 22, '#fff') + R(6, 40, 88, 22, 'none', 0, { stroke: c, 'stroke-width': 2.4 }) + T(50, 58, text, fit(text, 76, 18), c) + (sub ? T(50, 32, sub, 8, c, { weight: 700, ls: 1 }) + T(50, 80, '★ ★ ★', 8, c) : P(starD(50, 28, 5, 2), c) + P(starD(50, 74, 5, 2), c)), { transform: `rotate(${rot} 50 50)`, opacity: 0.92 });
  const tagS = (text, c) => P('M8 50 L30 22 H90 Q94 22 94 26 V74 Q94 78 90 78 H30Z', c) + C(28, 50, 5, '#fff') + S('M28 50 Q14 30 4 32', '#94a3b8', 1.6) + T(62, 57, text, fit(text, 52, 20), '#fff');
  const rosette = (text, c, sub) => PG([[34, 60], [22, 96], [34, 88], [42, 98], [50, 62]], shade(c, -0.2)) + PG([[66, 60], [78, 96], [66, 88], [58, 98], [50, 62]], shade(c, -0.2)) + P(starD(50, 42, 40, 34, 20), c) + C(50, 42, 28, '#fff') + C(50, 42, 24, `url(#g)`) + T(50, sub ? 42 : 48, text, fit(text, 40, 16), '#fff') + (sub ? T(50, 55, sub, 8, '#fff', { weight: 700 }) : '');
  const pill = (text, c) => R(4, 32, 92, 36, c, 18) + R(8, 36, 84, 28, 'none', 14, { stroke: '#fff', 'stroke-width': 1.4, 'stroke-dasharray': '3 2' }) + T(50, 56, text, fit(text, 74, 18), '#fff');
  const shield = (text, c) => P('M50 4 L90 16 Q90 70 50 96 Q10 70 10 16Z', `url(#g)`, { stroke: shade(c, -0.3), 'stroke-width': 2 }) + P('M50 12 L82 22 Q82 66 50 86 Q18 66 18 22Z', 'none', { stroke: '#fff', 'stroke-width': 1.6, opacity: 0.7 }) + T(50, 58, text, fit(text, 50, 20), '#fff', { stroke: shade(c, -0.35), sw: 1 });
  const B = (id, ko, en, kw, body, c1, c2) => I(`${id}`, ko, en, `badge label stamp 배지 라벨 도장 ${kw}`, 100, 100, body, lg('g', [c1, c2]));
  return [
    B('new', 'NEW', 'NEW', 'new 신규 새로운', burst('NEW', '#ff8a5c', '#ef4444'), '#ff8a5c', '#ef4444'),
    B('sale', 'SALE', 'SALE', 'sale discount 세일 할인', burst('SALE', '#ffd23f', '#ff7a1a'), '#ffd23f', '#ff7a1a'),
    B('best', 'BEST', 'BEST', 'best top 베스트 최고', rosette('BEST', '#e8a317', 'CHOICE'), '#ffd84d', '#e8a317'),
    B('hot', 'HOT', 'HOT', 'hot popular 인기', burst('HOT', '#ff6fa8', '#d6245f'), '#ff6fa8', '#d6245f'),
    B('free', 'FREE', 'FREE', 'free 무료', ribbon('FREE', '#26b5a6'), '#4cbf73', '#26b5a6'),
    B('off50', '50% 할인', '50% OFF', 'discount sale 할인', burst('50%', '#ef5350', '#b8331f', 'OFF'), '#ef5350', '#b8331f'),
    B('top10', 'TOP 10', 'TOP 10', 'ranking 순위', shield('TOP 10', '#4a7fe0'), '#5aa9f0', '#4a7fe0'),
    B('vip', 'VIP', 'VIP', 'vip premium 프리미엄', shield('VIP', '#9b6fe0'), '#c79bff', '#7b3fc4'),
    B('first', '1등', '1st Place', 'winner first 1위 우승', rosette('1st', '#ef4444'), '#ff7a6b', '#d9302a'),
    B('new-ko', '신상품', 'New Arrival (KO)', 'new 신상 신제품', ribbon('신상품', '#ef4444'), '#ff7a6b', '#d9302a'),
    B('recommend', '추천', 'Recommended', 'recommend pick 추천', burst('추천', '#4cbf73', '#26875a'), '#4cbf73', '#26875a'),
    B('popular', '인기', 'Popular', 'popular hot 인기', pill('인기 ♥', '#ff6fa8'), '#ff6fa8', '#d6245f'),
    B('discount', '할인', 'Discount', 'discount sale 할인', tagS('할인', '#ef4444'), '#ff7a6b', '#d9302a'),
    B('free-ko', '무료', 'Free (KO)', 'free 공짜 무료', tagS('무료', '#26b5a6'), '#4cbf73', '#26b5a6'),
    B('done', '완료', 'Done Stamp', 'complete finished 완료 끝', stamp('완료', '#2f9e5a', -10, 'COMPLETE'), '#4cbf73', '#2f9e5a'),
    B('approved', '승인', 'Approved Stamp', 'approved ok 승인 결재', stamp('APPROVED', '#4a7fe0', -14), '#5aa9f0', '#4a7fe0'),
    B('urgent', '긴급', 'Urgent Stamp', 'urgent important 긴급 중요', stamp('긴급', '#ef4444', 12, 'URGENT'), '#ff7a6b', '#ef4444'),
    B('checked', '확인', 'Checked Stamp', 'checked confirmed 확인', stamp('확인', '#7b3fc4', -8, 'CHECKED'), '#c79bff', '#7b3fc4'),
    B('congrats', '축하', 'Congratulations', 'congrats celebration 축하', ribbon('축하해요', '#ff6fa8'), '#ff6fa8', '#d6245f'),
    B('thanks', '감사', 'Thank You', 'thanks gratitude 감사', ribbon('THANK YOU', '#4a7fe0'), '#5aa9f0', '#4a7fe0'),
    B('limited', '한정판', 'Limited Edition', 'limited special 한정', shield('한정판', '#ff7a1a'), '#ffb347', '#e0621a'),
    B('today', '오늘만', 'Today Only', 'today deal 오늘만 특가', pill('오늘만 특가', '#ff7a1a'), '#ffb347', '#e0621a'),
    B('ok', 'OK', 'OK', 'ok good 좋음', burst('OK', '#5aa9f0', '#2f6fb5'), '#5aa9f0', '#2f6fb5'),
    B('premium', '프리미엄', 'Premium', 'premium quality 프리미엄 품질', rosette('★', '#3a3f55', 'PREMIUM'), '#64748b', '#1e2433'),
  ];
}

// ── frames & borders (160 × 120, transparent centre) ──
function frames() {
  const W = 160, H = 120;
  const hole = (b, r = 0) => (r ? rrectD(0, 0, W, H, r + b) + rrectD(b, b, W - 2 * b, H - 2 * b, r) : rectD(0, 0, W, H) + rectD(b, b, W - 2 * b, H - 2 * b));
  const band = (b, fill, r = 0, o = {}) => P(hole(b, r), fill, { 'fill-rule': 'evenodd', ...o });
  const along = (step, fn, m = 8) => { let out = ''; for (let x = m; x <= W - m; x += step) { out += fn(x, m) + fn(x, H - m); } for (let y = m + step; y <= H - m - step + 0.1; y += step) { out += fn(m, y) + fn(W - m, y); } return out; };
  const F = (id, ko, en, kw, body, defs = '') => I(id, ko, en, `frame border card letter 액자 테두리 카드 편지 ${kw}`, W, H, body, defs, { kind: 'frame' });
  const fl = (x, y, r, c, cc = PAL.amber) => Array.from({ length: 5 }, (_, i) => E(x, y - r * 0.6, r * 0.4, r * 0.6, c, { transform: `rotate(${i * 72} ${x} ${y})` })).join('') + C(x, y, r * 0.35, cc);
  const rnd = rng(77);
  return [
    F('double', '이중선 액자', 'Double Line Frame', 'simple classic 심플', band(4, PAL.ink, 4) + P(rrectD(9, 9, W - 18, H - 18, 3) + rrectD(11, 11, W - 22, H - 22, 2), PAL.ink, { 'fill-rule': 'evenodd' })),
    F('gold', '금색 액자', 'Gold Frame', 'gold luxury 금 고급', band(12, 'url(#g)') + P(rectD(10, 10, W - 20, H - 20) + rectD(13, 13, W - 26, H - 26), '#8a5a12', { 'fill-rule': 'evenodd' }) + [[6, 6], [W - 6, 6], [6, H - 6], [W - 6, H - 6]].map(([x, y]) => C(x, y, 7, '#fff0a0', { stroke: '#a86a00', 'stroke-width': 1.4 })).join(''), lg('g', ['#fff0a0', '#e8a317', '#fff0a0', '#c98a12'], 45)),
    F('polaroid', '폴라로이드', 'Instant Photo', 'photo polaroid 사진', P(rectD(0, 0, W, H) + rectD(10, 10, W - 20, H - 34), '#ffffff', { 'fill-rule': 'evenodd', stroke: '#d8dde6', 'stroke-width': 1 }) + T(W / 2, H - 10, 'memories', 11, '#64748b', { weight: 500, font: "'Segoe Script','Comic Sans MS',cursive" })),
    F('film', '필름', 'Film Strip', 'film movie 영화 필름', P(rectD(0, 0, W, H) + rectD(0, 18, W, H - 36), '#1e2433', { 'fill-rule': 'evenodd' }) + Array.from({ length: 11 }, (_, i) => R(6 + i * 14.4, 5, 8, 8, '#fff', 1.5) + R(6 + i * 14.4, H - 13, 8, 8, '#fff', 1.5)).join('')),
    F('dotted', '점선 테두리', 'Dotted Border', 'dots cute 점선', along(10, (x, y) => C(x, y, 3.4, PAL.pink), 8)),
    F('floral', '꽃 모서리', 'Floral Corners', 'flower spring 꽃 봄', band(2, '#ffb3d1', 6) + [[16, 16], [W - 16, 16], [16, H - 16], [W - 16, H - 16]].map(([x, y]) => E(x + (x < 80 ? 14 : -14), y, 8, 3.4, PAL.green, { transform: `rotate(${x < 80 ? 20 : -20} ${x} ${y})` }) + E(x, y + (y < 60 ? 14 : -14), 3.4, 8, PAL.green) + fl(x, y, 11, '#ff8dba')).join('')),
    F('vine', '덩굴 테두리', 'Leafy Vine', 'leaves nature 잎 자연', P(waveD(6, W - 6, 8, 3, 20), 'none', { stroke: '#2f9e5a', 'stroke-width': 2 }) + P(waveD(6, W - 6, H - 8, 3, 20), 'none', { stroke: '#2f9e5a', 'stroke-width': 2 }) + along(16, (x, y) => E(x, y, 4, 2.2, '#4cbf73', { transform: `rotate(${(x * 7 + y) % 90 - 45} ${x} ${y})` }), 8)),
    F('hearts', '하트 테두리', 'Hearts Border', 'love valentine 사랑 하트', along(14, (x, y) => P(heartD(x - 5, y - 5, 10, 9), (x + y) % 28 < 14 ? '#ff5c8d' : '#ff9fc0'), 8)),
    F('stars', '별 테두리', 'Stars Border', 'stars kids 별', along(14, (x, y) => P(starD(x, y, 6, 2.6), ['#ffc93c', '#5aa9f0', '#ff6fa8', '#4cbf73'][Math.round((x + y) / 14) % 4]), 8)),
    F('snow', '눈꽃 테두리', 'Snowflake Border', 'winter christmas 겨울 눈', band(14, 'url(#g)', 6) + along(18, (x, y) => S(`M${x - 4} ${y} H${x + 4} M${x - 2} ${y - 3.5} L${x + 2} ${y + 3.5} M${x + 2} ${y - 3.5} L${x - 2} ${y + 3.5}`, '#fff', 1.2), 7), lg('g', ['#5aa9f0', '#2f6fb5'])),
    F('lights', '전구 줄', 'Holiday Lights', 'christmas party 전구 파티', P(waveD(0, W, 6, 3, 16), 'none', { stroke: '#2f9e5a', 'stroke-width': 1.6 }) + P(waveD(0, W, H - 6, 3, 16), 'none', { stroke: '#2f9e5a', 'stroke-width': 1.6 }) + Array.from({ length: 10 }, (_, i) => E(8 + i * 16, 12, 3, 5, [PAL.red, PAL.amber, PAL.sky, PAL.green, PAL.pink][i % 5]) + E(8 + i * 16, H - 12, 3, 5, [PAL.sky, PAL.green, PAL.red, PAL.pink, PAL.amber][i % 5])).join('')),
    F('scallop', '물결 테두리', 'Scalloped Edge', 'cute lace 레이스', P(rectD(0, 0, W, H) + rectD(12, 12, W - 24, H - 24), '#fff4dc', { 'fill-rule': 'evenodd' }) + along(12, (x, y) => C(x, y, 6, '#fff4dc'), 6).replace(/fill="#fff4dc"/g, 'fill="#ffe2b8"') + P(rrectD(14, 14, W - 28, H - 28, 4) + rrectD(16, 16, W - 32, H - 32, 3), '#e8a960', { 'fill-rule': 'evenodd' })),
    F('stamp', '우표', 'Postage Stamp', 'stamp mail 우표 편지', P(rectD(0, 0, W, H) + rectD(12, 12, W - 24, H - 24), '#fff', { 'fill-rule': 'evenodd' }) + along(10, (x, y) => C(x, y, 3.4, '#c8d0dc'), 2) + P(rectD(12, 12, W - 24, H - 24) + rectD(14, 14, W - 28, H - 28), '#e5e7eb', { 'fill-rule': 'evenodd' })),
    F('wood', '나무 액자', 'Wooden Frame', 'wood rustic 나무', band(12, 'url(#g)') + S('M4 30 Q8 50 4 70 M156 40 Q152 60 156 80 M40 4 Q70 8 100 4 M60 116 Q90 112 120 116', '#7a4a2a', 1.4, { opacity: 0.6 }), lg('g', ['#c98b5a', '#8a5a3a'], 45)),
    F('chalk', '칠판 액자', 'Chalkboard Frame', 'school blackboard 칠판', band(10, '#8a5a3a') + P(rectD(10, 10, W - 20, H - 20) + rectD(16, 16, W - 32, H - 32), '#2f5d4a', { 'fill-rule': 'evenodd' }) + S('M20 106 H40', '#fff', 2)),
    F('neon', '네온 테두리', 'Neon Glow', 'neon party night 네온', P(rrectD(8, 8, W - 16, H - 16, 12) + rrectD(14, 14, W - 28, H - 28, 8), '#ff4fd8', { 'fill-rule': 'evenodd', opacity: 0.35 }) + P(rrectD(10, 10, W - 20, H - 20, 10) + rrectD(12, 12, W - 24, H - 24, 9), '#ff9ff0', { 'fill-rule': 'evenodd' })),
    F('wreath-ring', '원형 리스', 'Round Wreath', 'circle wreath 원형', Array.from({ length: 28 }, (_, i) => { const a = (i / 28) * Math.PI * 2, x = 80 + 50 * Math.cos(a), y = 60 + 50 * Math.sin(a); return E(x, y, 7, 3.4, i % 2 ? '#3fae66' : '#2a8f50', { transform: `rotate(${(a * 180) / Math.PI + 90} ${x} ${y})` }); }).join('') + [0, 1.2, 2.5, 3.8, 5].map((a) => C(80 + 52 * Math.cos(a), 60 + 52 * Math.sin(a), 3.4, PAL.red)).join('')),
    F('oval', '타원 액자', 'Oval Frame', 'oval vintage 빈티지', P(rectD(0, 0, W, H) + `M80 10 A66 50 0 1 0 80.01 10Z`, '#fff4dc', { 'fill-rule': 'evenodd' }) + E(80, 60, 66, 50, 'none', { stroke: '#c98b5a', 'stroke-width': 3 }) + E(80, 60, 71, 55, 'none', { stroke: '#e8c39e', 'stroke-width': 1.4 }) + [[10, 10], [150, 10], [10, 110], [150, 110]].map(([x, y]) => P(starD(x, y, 6, 2.4, 4), '#c98b5a')).join('')),
    F('hexagon', '육각 액자', 'Hexagon Frame', 'hexagon modern 육각형', P(polyD([[40, 4], [120, 4], [156, 60], [120, 116], [40, 116], [4, 60]]) + polyD([[44, 12], [116, 12], [146, 60], [116, 108], [44, 108], [14, 60]]), 'url(#g)', { 'fill-rule': 'evenodd' }), lg('g', ['#3ec6e0', '#9b6fe0'], 0)),
    F('ribbon-corners', '리본 모서리', 'Ribbon Corners', 'gift ribbon 리본', band(3, '#ff8dba') + [[0, 0, 0], [W, 0, 90], [W, H, 180], [0, H, 270]].map(([x, y, a]) => G(PG([[0, 30], [30, 0], [42, 0], [0, 42]], '#ff5c8d'), { transform: `translate(${x} ${y}) rotate(${a})` })).join('')),
    F('korean', '전통 문양', 'Traditional Pattern', 'korean traditional 전통 단청', band(12, '#2f6f5e') + Array.from({ length: 16 }, (_, i) => R(2 + i * 10, 2, 6, 8, [PAL.red, PAL.amber, '#fff', PAL.sky][i % 4], 1) + R(2 + i * 10, H - 10, 6, 8, [PAL.sky, '#fff', PAL.amber, PAL.red][i % 4], 1)).join('') + Array.from({ length: 10 }, (_, i) => R(2, 14 + i * 10, 8, 6, [PAL.red, PAL.amber, '#fff', PAL.sky][i % 4], 1) + R(W - 10, 14 + i * 10, 8, 6, [PAL.sky, '#fff', PAL.amber, PAL.red][i % 4], 1)).join('')),
    F('confetti', '색종이 테두리', 'Confetti Border', 'party celebration 파티', Array.from({ length: 70 }, (_, i) => { const side = i % 4, t = rnd(); const x = side < 2 ? t * W : side === 2 ? rnd() * 16 : W - rnd() * 16; const y = side === 0 ? rnd() * 16 : side === 1 ? H - rnd() * 16 : t * H; return R(x - 2, y - 3, 4, 6, [PAL.red, PAL.amber, PAL.green, PAL.sky, PAL.purple, PAL.pink][i % 6], 1, { transform: `rotate(${Math.round(rnd() * 180)} ${x.toFixed(1)} ${y.toFixed(1)})` }); }).join('')),
    F('balloons', '풍선 테두리', 'Balloon Border', 'birthday party 생일', [[14, 20], [146, 20], [14, 100], [146, 100], [40, 10], [120, 10]].map(([x, y], i) => E(x, y, 9, 11, [PAL.red, PAL.sky, PAL.amber, PAL.pink, PAL.green, PAL.purple][i]) + S(`M${x} ${y + 11} Q${x - 4} ${y + 20} ${x + 2} ${y + 26}`, '#94a3b8', 1)).join('') + P(waveD(30, 130, H - 6, 3, 12), 'none', { stroke: PAL.pink, 'stroke-width': 2 })),
    F('photo-corners', '사진 모서리', 'Photo Corners', 'album scrapbook 앨범', [[0, 0, 0], [W, 0, 90], [W, H, 180], [0, H, 270]].map(([x, y, a]) => G(PG([[0, 0], [26, 0], [0, 26]], '#2b2f3a'), { transform: `translate(${x} ${y}) rotate(${a})` })).join('')),
  ];
}

// ── backgrounds (160 × 90 = 16:9) ──
function backgrounds() {
  const W = 160, H = 90;
  const B = (id, ko, en, kw, body, defs = '') => I(id, ko, en, `background wallpaper 배경 ${kw}`, W, H, body, defs, { kind: 'bg' });
  const full = (fill) => R(0, 0, W, H, fill);
  const rnd = rng(42);
  const dots = (c, r, step) => { let o = ''; for (let y = step / 2; y < H; y += step) for (let x = ((y / step) % 2) * step / 2 + step / 2; x < W; x += step) o += C(x, y, r, c); return o; };
  return [
    B('sky-grad', '하늘 그라데이션', 'Sky Gradient', 'blue calm 하늘', full('url(#g)'), lg('g', ['#7fc8ff', '#e8f6ff'])),
    B('sunset-grad', '노을 그라데이션', 'Sunset Gradient', 'warm orange 노을', full('url(#g)'), lg('g', ['#5b5fd6', '#ff7a8a', '#ffc56b'])),
    B('mint-grad', '민트 그라데이션', 'Mint Gradient', 'fresh green 민트', full('url(#g)'), lg('g', ['#c8f7e8', '#7fe0c8'], 45)),
    B('dark-grad', '어두운 그라데이션', 'Night Gradient', 'dark navy 어두운', full('url(#g)'), rg('g', ['#2c3466', '#12162b'], 0.3, 0.2, 1)),
    B('polka', '물방울 무늬', 'Polka Dots', 'dots pattern 도트', full('#ffe7ef') + dots('#ffb3cb', 3.4, 16)),
    B('stripes', '줄무늬', 'Stripes', 'stripe pattern 스트라이프', full('#eaf4ff') + Array.from({ length: 22 }, (_, i) => P(polyD([[i * 16 - 90, 90], [i * 16 - 82, 90], [i * 16 + 8, 0], [i * 16, 0]]), '#cfe4ff')).join('')),
    B('waves', '물결', 'Waves', 'sea ocean 파도 바다', full('#e6f6ff') + [70, 54, 38].map((y, i) => P(`${waveD(0, W, y, 6, 40)} V${H} H0Z`, ['#bfe6ff', '#8cd0f5', '#5aa9f0'][2 - i], { opacity: 0.9 })).reverse().join('')),
    B('bokeh', '보케', 'Bokeh Lights', 'bokeh light 빛망울', full('url(#g)') + Array.from({ length: 22 }, (_, i) => C(rnd() * W, rnd() * H, 4 + rnd() * 12, ['#ff6fa8', '#ffd23f', '#3ec6e0', '#c79bff'][i % 4], { opacity: (0.25 + rnd() * 0.35).toFixed(2) })).join(''), lg('g', ['#1e1b4b', '#3b1f5a'])),
    B('triangles', '삼각 패턴', 'Low-Poly Triangles', 'geometric modern 기하학', (() => { let o = ''; const s = 20; for (let y = 0; y < H; y += s) for (let x = -s; x < W + s; x += s) { const k = ((x + y) / s) % 5; o += PG([[x, y], [x + s, y], [x + s / 2, y + s]], mix('#4a7fe0', '#3ec6e0', (k / 5 + rnd() * 0.2) % 1)) + PG([[x + s / 2, y + s], [x + s, y], [x + s * 1.5, y + s]], mix('#5b5fd6', '#4a7fe0', rnd())); } return o; })()),
    B('hex', '벌집 패턴', 'Honeycomb', 'hexagon pattern 육각', full('#fff6dc') + (() => { let o = ''; const r = 10; for (let row = 0; row < 7; row++) for (let col = 0; col < 11; col++) { const x = col * r * 1.75 + (row % 2) * r * 0.87, y = row * r * 1.5; o += P(polyD(Array.from({ length: 6 }, (_, i) => [x + r * Math.cos(((i * 60 + 30) * Math.PI) / 180), y + r * Math.sin(((i * 60 + 30) * Math.PI) / 180)])), 'none', { stroke: '#ffd27a', 'stroke-width': 1.4 }); } return o; })()),
    B('confetti-bg', '색종이 배경', 'Confetti', 'party celebration 파티 축하', full('#fffaf0') + Array.from({ length: 90 }, (_, i) => { const x = rnd() * W, y = rnd() * H; return R(x, y, 3, 5, [PAL.red, PAL.amber, PAL.green, PAL.sky, PAL.purple, PAL.pink][i % 6], 1, { transform: `rotate(${Math.round(rnd() * 180)} ${x.toFixed(1)} ${y.toFixed(1)})` }); }).join('')),
    B('starry', '별밤', 'Starry Night', 'stars night 별 밤하늘', full('url(#g)') + Array.from({ length: 60 }, () => C(rnd() * W, rnd() * H * 0.9, rnd() * 0.9 + 0.3, '#fff', { opacity: (0.5 + rnd() * 0.5).toFixed(2) })).join('') + P(starD(120, 20, 4, 1.4, 4), '#fff') + P(starD(30, 30, 3, 1, 4), '#fff') + C(140, 16, 7, '#fff7c2'), lg('g', ['#0b1033', '#2c3a7a'])),
    B('mountains-bg', '산 풍경', 'Mountain Landscape', 'nature landscape 풍경 산', full('url(#g)') + C(124, 22, 9, '#fff3c2') + PG([[0, 90], [0, 54], [36, 28], [70, 58], [104, 26], [160, 62], [160, 90]], '#8aa8d8') + PG([[0, 90], [0, 70], [40, 48], [86, 74], [126, 50], [160, 72], [160, 90]], '#5b7fb8') + R(0, 80, W, 10, '#3e6f6a'), lg('g', ['#ffd9b8', '#b8d8ff'])),
    B('meadow', '초원', 'Green Meadow', 'spring field 초원 봄', full('url(#s)') + P('M0 60 Q40 44 80 56 T160 52 V90 H0Z', '#7cd16b') + P('M0 72 Q50 60 100 72 T160 70 V90 H0Z', '#4cbf73') + P(cloudD(20, 10, 34, 16), '#fff') + P(cloudD(96, 18, 28, 12), '#fff') + Array.from({ length: 14 }, (_, i) => C(8 + i * 11, 78 + (i % 3) * 3, 2, ['#fff', '#ffd23f', '#ff8dba'][i % 3])).join(''), lg('s', ['#8cd0ff', '#e6f6ff'])),
    B('ocean', '바다', 'Ocean', 'sea beach summer 바다 여름', full('url(#s)') + R(0, 46, W, 44, 'url(#o)') + C(126, 26, 12, '#fff3c2') + S(waveD(0, W, 58, 2, 20), '#fff', 1.2, { opacity: 0.6 }) + S(waveD(10, W, 70, 2, 26), '#fff', 1.2, { opacity: 0.5 }), lg('s', ['#ffd9a0', '#bfe6ff']) + lg('o', ['#3ec6e0', '#1e5fae'])),
    B('blossom-bg', '벚꽃 배경', 'Cherry Blossoms', 'spring sakura 봄 벚꽃', full('#fff0f5') + S('M0 10 Q40 30 70 20 Q100 10 120 30', '#7a4a2a', 3) + Array.from({ length: 40 }, () => { const x = rnd() * W, y = rnd() * H; return P(heartD(x, y, 5, 5), ['#ffc2d8', '#ff9fc0', '#ffd6e5'][Math.floor(rnd() * 3)], { transform: `rotate(${Math.round(rnd() * 360)} ${(x + 2.5).toFixed(1)} ${(y + 2.5).toFixed(1)})` }); }).join('')),
    B('autumn', '가을 배경', 'Autumn Leaves', 'fall leaves 가을 단풍', full('url(#g)') + Array.from({ length: 26 }, () => { const x = rnd() * W, y = rnd() * H; return P(starD(x, y, 5 + rnd() * 3, 2.4, 5), ['#ff9f43', '#ef5350', '#ffc93c', '#c0602a'][Math.floor(rnd() * 4)], { transform: `rotate(${Math.round(rnd() * 72)} ${x.toFixed(1)} ${y.toFixed(1)})` }); }).join(''), lg('g', ['#fff1dc', '#ffd9a8'])),
    B('snow-bg', '눈 내리는 밤', 'Snowy Night', 'winter christmas 겨울 눈', full('url(#g)') + P('M0 76 Q40 66 80 74 T160 70 V90 H0Z', '#fff') + Array.from({ length: 60 }, () => C(rnd() * W, rnd() * H * 0.85, 0.8 + rnd() * 1.6, '#fff', { opacity: 0.85 })).join(''), lg('g', ['#1f3a6b', '#5a7fb8'])),
    B('xmas-bg', '크리스마스 배경', 'Christmas', 'christmas holiday 성탄', full('#b8202e') + Array.from({ length: 30 }, (_, i) => { const x = (i % 6) * 28 + 10 + (Math.floor(i / 6) % 2) * 14, y = Math.floor(i / 6) * 18 + 8; return (i % 2 ? P(starD(x, y, 4, 1.7), '#ffd23f', { opacity: 0.7 }) : S(`M${x - 4} ${y} H${x + 4} M${x} ${y - 4} V${y + 4}`, '#fff', 1, { opacity: 0.6 })); }).join('') + R(0, 78, W, 12, '#2f9e5a')),
    B('newyear-bg', '새해 배경', 'New Year Night', 'new year fireworks 새해 불꽃', full('url(#g)') + [[30, 30, '#ffd23f'], [100, 24, '#ff6fa8'], [140, 50, '#3ec6e0'], [60, 60, '#7cd16b']].map(([x, y, c]) => Array.from({ length: 12 }, (_, i) => { const a = (i * 30 * Math.PI) / 180; return L(x + 4 * Math.cos(a), y + 4 * Math.sin(a), x + 14 * Math.cos(a), y + 14 * Math.sin(a), c, 1.4); }).join('')).join(''), lg('g', ['#120a33', '#3a1f6b'])),
    B('paper', '크라프트지', 'Kraft Paper', 'paper texture 종이', full('#e3c59a') + Array.from({ length: 50 }, () => C(rnd() * W, rnd() * H, rnd() * 1.6 + 0.3, '#c9a577', { opacity: 0.5 })).join('') + R(0, 0, W, H, 'url(#v)'), rg('v', [[0.6, '#000', 0], [1, '#5a3418', 0.25]], 0.5, 0.5, 0.75)),
    B('grid', '모눈종이', 'Grid Paper', 'grid notebook 모눈 노트', full('#fbfdff') + Array.from({ length: 17 }, (_, i) => L(i * 10, 0, i * 10, H, '#d6e6ff', i % 5 ? 0.6 : 1.2)).join('') + Array.from({ length: 10 }, (_, i) => L(0, i * 10, W, i * 10, '#d6e6ff', i % 5 ? 0.6 : 1.2)).join('')),
    B('chalkboard-bg', '칠판 배경', 'Chalkboard', 'school class 칠판 교실', full('url(#g)') + R(0, 0, W, H, 'none', 0, { stroke: '#8a5a3a', 'stroke-width': 8 }) + Array.from({ length: 12 }, () => S(`M${(rnd() * W).toFixed(1)} ${(rnd() * H).toFixed(1)} q8 -3 16 0`, '#fff', 0.6, { opacity: 0.15 })).join(''), lg('g', ['#3c6e55', '#264d3c'])),
    B('watercolor', '수채화', 'Watercolor', 'artistic soft 수채화', full('#fffdf8') + [[30, 30, 34, '#ffb3d1'], [110, 24, 40, '#bfe6ff'], [70, 70, 38, '#c8f2c0'], [140, 76, 26, '#ffe7a0']].map(([x, y, r, c]) => C(x, y, r, c, { opacity: 0.55 })).join('')),
  ];
}

// ── arrows & callouts ──
function arrows() {
  const A = (id, ko, en, kw, body, defs = '', w = 100, h = 100) => I(id, ko, en, `arrow callout 화살표 말풍선 ${kw}`, w, h, body, defs);
  const blockR = polyD([[6, 34], [60, 34], [60, 14], [94, 50], [60, 86], [60, 66], [6, 66]]);
  const bubble = (fill, st) => P('M14 8 H86 Q96 8 96 18 V58 Q96 68 86 68 H40 L20 90 L24 68 H14 Q4 68 4 58 V18 Q4 8 14 8Z', fill, { stroke: st, 'stroke-width': 2.4, 'stroke-linejoin': 'round' });
  return [
    A('right', '오른쪽 화살표', 'Right Arrow', 'right next 오른쪽 다음', P(blockR, 'url(#g)'), lg('g', ['#5aa9f0', '#4a7fe0'], 0)),
    A('left', '왼쪽 화살표', 'Left Arrow', 'left back 왼쪽 이전', P(blockR, 'url(#g)', { transform: 'rotate(180 50 50)' }), lg('g', ['#ff9f43', '#ef5350'], 0)),
    A('up', '위쪽 화살표', 'Up Arrow', 'up increase 위 증가', P(blockR, 'url(#g)', { transform: 'rotate(-90 50 50)' }), lg('g', ['#7cd16b', '#26b5a6'], 0)),
    A('down', '아래쪽 화살표', 'Down Arrow', 'down decrease 아래 감소', P(blockR, 'url(#g)', { transform: 'rotate(90 50 50)' }), lg('g', ['#c79bff', '#7b3fc4'], 0)),
    A('both', '양방향 화살표', 'Two-Way Arrow', 'exchange both 양방향 교환', P(polyD([[4, 50], [30, 22], [30, 38], [70, 38], [70, 22], [96, 50], [70, 78], [70, 62], [30, 62], [30, 78]]), 'url(#g)'), lg('g', ['#3ec6e0', '#9b6fe0'], 0)),
    A('curve', '곡선 화살표', 'Curved Arrow', 'curve turn 곡선', S('M14 84 Q14 24 70 24', '#ef5350', 10) + PG([[66, 6], [94, 24], [66, 42]], '#ef5350')),
    A('uturn', '유턴 화살표', 'U-Turn Arrow', 'return back 되돌아가기', S('M70 88 V40 Q70 14 46 14 Q22 14 22 40 V60', PAL.teal, 10) + PG([[6, 56], [38, 56], [22, 84]], PAL.teal)),
    A('cycle', '순환 화살표', 'Cycle Arrows', 'cycle repeat loop 순환 반복', P(arcBandD(50, 50, 28, 40, 200, 330), PAL.green) + PG([[86, 24], [94, 52], [66, 44]], PAL.green) + P(arcBandD(50, 50, 28, 40, 20, 150), PAL.blue) + PG([[14, 76], [6, 48], [34, 56]], PAL.blue)),
    A('chevrons', '셰브런', 'Chevrons', 'next forward 진행 단계', [PAL.sky, PAL.blue, PAL.indigo].map((c, i) => PG([[6 + i * 30, 20], [24 + i * 30, 20], [44 + i * 30, 50], [24 + i * 30, 80], [6 + i * 30, 80], [26 + i * 30, 50]], c)).join('')),
    A('process', '단계 화살표', 'Process Steps', 'process step 단계 절차', [PAL.blue, PAL.teal, PAL.green].map((c, i) => PG([[2 + i * 32, 32], [28 + i * 32, 32], [38 + i * 32, 50], [28 + i * 32, 68], [2 + i * 32, 68], [12 + i * 32, 50]], c) + T(18 + i * 32, 55, String(i + 1), 12, '#fff')).join('')),
    A('hand-drawn', '손그림 화살표', 'Sketch Arrow', 'sketch doodle 손그림 낙서', S('M8 70 Q30 30 60 46 Q78 56 88 30', PAL.ink, 4) + S('M74 28 L89 29 L86 44', PAL.ink, 4)),
    A('target-arrow', '목표 화살표', 'Arrow to Target', 'goal aim 목표', C(72, 50, 24, PAL.red) + C(72, 50, 16, '#fff') + C(72, 50, 8, PAL.red) + S('M6 50 H70', PAL.ink, 4) + PG([[70, 50], [58, 42], [58, 58]], PAL.ink) + PG([[6, 50], [0, 42], [12, 42], [16, 50], [12, 58], [0, 58]], PAL.amber)),
    A('bubble-round', '말풍선', 'Speech Bubble', 'speech talk 대화 말풍선', bubble('#fff', PAL.ink)),
    A('bubble-color', '컬러 말풍선', 'Colour Speech Bubble', 'speech chat 채팅', bubble('url(#g)', '#2f6fb5') + C(30, 38, 5, '#fff') + C(50, 38, 5, '#fff') + C(70, 38, 5, '#fff'), lg('g', ['#7fc8ff', '#4a7fe0'])),
    A('thought', '생각 풍선', 'Thought Bubble', 'think idea 생각', P(cloudD(6, 6, 88, 62), '#fff', { stroke: PAL.ink, 'stroke-width': 2.4 }) + C(26, 78, 6, '#fff', { stroke: PAL.ink, 'stroke-width': 2.4 }) + C(14, 92, 4, '#fff', { stroke: PAL.ink, 'stroke-width': 2.4 })),
    A('shout', '외침 풍선', 'Shout Bubble', 'shout exclaim 외침 강조', P(starD(50, 48, 48, 34, 14), '#ffe066', { stroke: '#e0621a', 'stroke-width': 2.4, 'stroke-linejoin': 'round' }) + T(50, 58, 'WOW!', 22, '#e0621a')),
    A('oval-bubble', '타원 말풍선', 'Oval Bubble', 'speech round 둥근', P('M50 8 Q96 8 96 40 Q96 70 52 72 L30 92 L34 70 Q4 64 4 40 Q4 8 50 8Z', '#ffe7ef', { stroke: '#ff6fa8', 'stroke-width': 2.4 })),
    A('rect-callout', '사각 설명선', 'Rectangle Callout', 'note label 설명', R(4, 8, 92, 56, '#fff7c2', 4, { stroke: '#e0a800', 'stroke-width': 2.4 }) + PG([[60, 62], [80, 92], [76, 62]], '#fff7c2', { stroke: '#e0a800', 'stroke-width': 2.4 }) + R(61, 60, 14, 6, '#fff7c2') + R(14, 20, 50, 5, '#e0a800', 2, { opacity: 0.6 }) + R(14, 32, 70, 5, '#e0a800', 2, { opacity: 0.4 }) + R(14, 44, 40, 5, '#e0a800', 2, { opacity: 0.4 })),
    A('whisper', '속삭임 풍선', 'Whisper Bubble', 'whisper quiet 속삭임', P('M14 8 H86 Q96 8 96 18 V58 Q96 68 86 68 H40 L20 90 L24 68 H14 Q4 68 4 58 V18 Q4 8 14 8Z', '#fff', { stroke: PAL.slate, 'stroke-width': 2.4, 'stroke-dasharray': '6 5' })),
    A('pointer', '포인터', 'Pointer', 'click cursor 클릭 커서', P('M28 8 L28 80 L44 66 L56 92 L68 86 L56 62 L78 62Z', '#fff', { stroke: PAL.ink, 'stroke-width': 3, 'stroke-linejoin': 'round' })),
    A('label-left', '이름표', 'Name Label', 'label tag 라벨 이름표', P('M4 50 L22 24 H92 Q96 24 96 28 V72 Q96 76 92 76 H22Z', PAL.teal) + C(22, 50, 5, '#fff') + R(36, 44, 46, 5, '#fff', 2, { opacity: 0.8 }) + R(36, 54, 30, 4, '#fff', 2, { opacity: 0.6 })),
    A('numbered', '번호 원', 'Number Circles', 'numbered list 번호', [PAL.blue, PAL.green, PAL.orange].map((c, i) => C(18 + i * 32, 50, 15, c) + T(18 + i * 32, 56, String(i + 1), 16, '#fff')).join('') + S('M34 50 H36 M66 50 H68', PAL.slate, 3)),
    A('quote', '인용 부호', 'Quotation Marks', 'quote 인용', P('M8 56 Q8 20 40 14 L42 24 Q26 30 26 44 H40 V80 H8Z M54 56 Q54 20 86 14 L88 24 Q72 30 72 44 H86 V80 H54Z', 'url(#g)'), lg('g', ['#c79bff', '#7b3fc4'])),
    A('callout-line', '지시선', 'Leader Line Callout', 'annotation 주석 지시선', C(16, 82, 7, PAL.red) + S('M16 82 L44 40 H92', PAL.red, 3) + R(44, 18, 50, 20, '#fff', 4, { stroke: PAL.red, 'stroke-width': 2.4 }) + R(52, 25, 34, 5, PAL.red, 2, { opacity: 0.6 })),
  ];
}

// ── dividers & ornaments (200 × 40) ──
function dividers() {
  const W = 200, H = 40;
  const D = (id, ko, en, kw, body, defs = '') => I(id, ko, en, `divider ornament line 구분선 장식 ${kw}`, W, H, body, defs, { kind: 'divider' });
  const sides = (c, w = 2, gap = 20) => L(8, 20, 100 - gap, 20, c, w) + L(100 + gap, 20, 192, 20, c, w);
  return [
    D('diamond', '다이아 구분선', 'Diamond Divider', 'elegant 우아', sides(PAL.ink, 1.6) + PG([[100, 10], [110, 20], [100, 30], [90, 20]], PAL.ink) + C(80, 20, 2.4, PAL.ink) + C(120, 20, 2.4, PAL.ink)),
    D('heart', '하트 구분선', 'Heart Divider', 'love 사랑', sides('#ff6fa8', 2, 16) + P(heartD(90, 11, 20, 18), '#ff5c8d')),
    D('star', '별 구분선', 'Star Divider', 'stars 별', sides(PAL.amber, 2, 30) + P(starD(100, 20, 10, 4.2), PAL.amber) + P(starD(80, 20, 5, 2), PAL.amber) + P(starD(120, 20, 5, 2), PAL.amber)),
    D('flourish', '꽃장식 구분선', 'Flourish', 'swirl classic 클래식', S('M100 20 Q84 6 70 14 Q60 22 70 28 Q78 30 78 22 M100 20 Q116 6 130 14 Q140 22 130 28 Q122 30 122 22 M70 20 H10 M130 20 H190', '#8a5a3a', 1.8) + C(100, 20, 3, '#8a5a3a')),
    D('dots', '점 구분선', 'Dotted Line', 'dots 점선', Array.from({ length: 19 }, (_, i) => C(10 + i * 10, 20, i % 3 === 1 ? 3.4 : 2, [PAL.blue, PAL.teal, PAL.green][i % 3])).join('')),
    D('leaves', '잎 구분선', 'Leaf Garland', 'nature leaves 잎', S('M8 20 Q100 34 192 20', '#2f9e5a', 1.6) + Array.from({ length: 12 }, (_, i) => { const x = 18 + i * 15, y = 20 + Math.sin(((x - 8) / 184) * Math.PI) * 7; return E(x, y - 4, 5, 2.4, i % 2 ? '#4cbf73' : '#7cd16b', { transform: `rotate(${i % 2 ? -30 : 30} ${x} ${y})` }); }).join('')),
    D('wave', '물결 구분선', 'Wavy Line', 'wave 물결', S(waveD(8, 192, 20, 7, 24), PAL.sky, 3)),
    D('zigzag', '지그재그', 'Zigzag', 'zigzag 지그재그', S(polyD(Array.from({ length: 24 }, (_, i) => [8 + i * 8, i % 2 ? 12 : 28]), false), PAL.orange, 3)),
    D('scissors', '절취선', 'Cut Line', 'cut coupon 쿠폰 절취', S('M30 20 H192', PAL.slate, 1.6, { 'stroke-dasharray': '6 5' }) + G(C(10, 12, 4, 'none', { stroke: PAL.slate, 'stroke-width': 2 }) + C(10, 28, 4, 'none', { stroke: PAL.slate, 'stroke-width': 2 }) + S('M13 14 L28 24 M13 26 L28 16', PAL.slate, 2))),
    D('laurel', '월계수', 'Laurel', 'award honor 월계수 수상', [-1, 1].map((s) => Array.from({ length: 6 }, (_, i) => E(100 + s * (14 + i * 11), 20 - (i % 2 ? 5 : -5) * 0.6, 6, 2.6, '#c9a227', { transform: `rotate(${s * (i % 2 ? -25 : 25)} ${100 + s * (14 + i * 11)} 20)` })).join('')).join('') + C(100, 20, 4, '#c9a227')),
    D('gradient-bar', '그라데이션 바', 'Gradient Bar', 'modern bar 막대', R(8, 16, 184, 8, 'url(#g)', 4), lg('g', ['#ff6fa8', '#ffd23f', '#3ec6e0'], 0)),
    D('double', '이중선', 'Double Rule', 'classic rule 이중선', L(8, 16, 192, 16, PAL.ink, 2.4) + L(8, 24, 192, 24, PAL.ink, 1)),
    D('bead', '구슬 구분선', 'Bead Line', 'beads 구슬', L(8, 20, 192, 20, '#cbd5e1', 1.2) + [40, 70, 100, 130, 160].map((x, i) => C(x, 20, i === 2 ? 7 : 4.6, [PAL.purple, PAL.pink, PAL.amber, PAL.pink, PAL.purple][i])).join('')),
    D('snow', '눈꽃 구분선', 'Snowflake Divider', 'winter 겨울', sides('#5aa9f0', 1.6, 18) + [0, 60, 120].map((a) => G(L(100, 8, 100, 32, '#5aa9f0', 2.4), { transform: `rotate(${a} 100 20)` })).join('')),
    D('flower', '꽃 구분선', 'Flower Divider', 'flower spring 꽃', sides('#ff8dba', 1.6, 22) + Array.from({ length: 6 }, (_, i) => E(100, 12, 3.6, 7, '#ff8dba', { transform: `rotate(${i * 60} 100 20)` })).join('') + C(100, 20, 4, PAL.amber)),
    D('arrowline', '화살표 선', 'Arrow Line', 'direction 방향', L(8, 20, 184, 20, PAL.blue, 3) + PG([[192, 20], [178, 12], [178, 28]], PAL.blue) + C(10, 20, 4, PAL.blue)),
    D('ribbon', '리본 띠', 'Ribbon Band', 'banner 띠', PG([[4, 10], [20, 10], [20, 30], [4, 30], [10, 20]], shade(PAL.red, -0.2)) + PG([[196, 10], [180, 10], [180, 30], [196, 30], [190, 20]], shade(PAL.red, -0.2)) + R(16, 8, 168, 24, PAL.red, 2)),
    D('stitch', '바느질 선', 'Stitched Line', 'sewing craft 바느질', S('M8 20 H192', '#a86b45', 2.4, { 'stroke-dasharray': '8 5' })),
    D('pixels', '픽셀 구분선', 'Pixel Line', 'game retro 픽셀 레트로', Array.from({ length: 23 }, (_, i) => R(8 + i * 8, 16 + (i % 3 === 0 ? -4 : i % 3 === 1 ? 0 : 4), 6, 6, [PAL.green, PAL.sky, PAL.purple][i % 3])).join('')),
    D('music', '음표 구분선', 'Music Divider', 'music notes 음악', S('M8 20 H192', PAL.indigo, 1.2) + [40, 80, 120, 160].map((x, i) => E(x, 24, 5, 3.6, PAL.indigo) + R(x + 3.6, 8, 1.8, 16, PAL.indigo) + (i % 2 ? P(`M${x + 5.4} 8 Q${x + 12} 12 ${x + 10} 18`, 'none', { stroke: PAL.indigo, 'stroke-width': 1.6 }) : '')).join('')),
    D('sun', '해 구분선', 'Sun Divider', 'sun summer 해 여름', sides(PAL.amber, 2, 20) + P(raysD(100, 20, 8, 14, 12, 8), PAL.amber) + C(100, 20, 7, PAL.orange)),
    D('korean-cloud', '구름 문양', 'Cloud Motif', 'korean traditional 전통 구름', sides('#2f6f5e', 1.6, 26) + S('M78 24 Q78 12 88 12 Q96 12 96 20 Q96 26 90 26 Q86 26 86 22 M122 24 Q122 12 112 12 Q104 12 104 20 Q104 26 110 26 Q114 26 114 22', '#2f6f5e', 2.4)),
    D('dash-color', '색 점선', 'Colour Dashes', 'colourful dash 컬러', Array.from({ length: 12 }, (_, i) => R(8 + i * 15.5, 17, 11, 6, [PAL.red, PAL.orange, PAL.amber, PAL.green, PAL.sky, PAL.purple][i % 6], 3)).join('')),
    D('fleuron', '꽃무늬 장식', 'Fleuron', 'ornament classic 장식', sides('#8a5a3a', 1.2, 24) + P('M100 6 Q108 14 100 20 Q92 14 100 6Z M100 34 Q108 26 100 20 Q92 26 100 34Z M86 20 Q94 12 100 20 Q94 28 86 20Z M114 20 Q106 12 100 20 Q106 28 114 20Z', '#8a5a3a')),
  ];
}

// ── stickers (glyph in a coloured circle) and one-colour icons ──
const STICKERS = [
  ['check', '확인', 'Check', 'ok done 완료', '#4cbf73'], ['cross', '취소', 'Cancel', 'no wrong 틀림', '#ef5350'], ['star', '별', 'Star', 'favourite 즐겨찾기', '#ffb300'], ['heart', '하트', 'Heart', 'love like 좋아요', '#ff5c8d'],
  ['info', '정보', 'Info', 'information 안내', '#4a7fe0'], ['warning', '주의', 'Warning', 'caution alert 경고', '#ff9f43'], ['question', '질문', 'Question', 'help faq 도움말', '#9b6fe0'], ['bulb', '아이디어', 'Idea', 'tip 팁', '#ffc400'],
  ['clock', '시간', 'Time', 'schedule 시계', '#26b5a6'], ['calendar', '일정', 'Calendar', 'date 날짜', '#ef5350'], ['phone', '전화', 'Phone', 'call contact 연락', '#4cbf73'], ['mail', '메일', 'Mail', 'email 이메일', '#5aa9f0'],
  ['home', '홈', 'Home', 'house 집', '#ff7a6b'], ['pin', '위치', 'Location', 'map place 장소', '#ef4444'], ['search', '검색', 'Search', 'find 찾기', '#5b5fd6'], ['gear', '설정', 'Settings', 'options 옵션', '#64748b'],
  ['lock', '보안', 'Security', 'lock secure 잠금', '#3a3f55'], ['user', '사용자', 'User', 'person profile 프로필', '#3ec6e0'], ['cart', '장바구니', 'Cart', 'shopping 쇼핑', '#ff9f43'], ['gift', '선물', 'Gift', 'present 이벤트', '#ff6fa8'],
  ['trophy', '우승', 'Trophy', 'award 수상', '#e8a317'], ['flag', '깃발', 'Flag', 'goal milestone 목표', '#ef5350'], ['bell', '알림', 'Notification', 'alert bell 알림', '#ffb300'], ['thumb', '좋아요', 'Like', 'thumbs up 추천', '#4a7fe0'],
];
const MONO = [
  ['camera', '카메라', 'Camera', 'photo 사진'], ['music', '음악', 'Music', 'note 음표'], ['cloud', '구름', 'Cloud', 'weather 날씨'], ['sun', '해', 'Sun', 'weather 날씨'],
  ['moon', '달', 'Moon', 'night 밤'], ['leaf', '잎', 'Leaf', 'eco 친환경'], ['bolt', '번개', 'Lightning', 'power energy 전기'], ['play', '재생', 'Play', 'video start 시작'],
  ['pause', '일시정지', 'Pause', 'stop 멈춤'], ['download', '내려받기', 'Download', 'save 저장'], ['upload', '올리기', 'Upload', 'share 업로드'], ['refresh', '새로 고침', 'Refresh', 'reload sync 동기화'],
  ['chat', '대화', 'Chat', 'message 메시지'], ['wifi', '와이파이', 'Wi-Fi', 'network 네트워크'], ['battery', '배터리', 'Battery', 'power 전원'], ['key', '열쇠', 'Key', 'password 비밀번호'],
  ['bookmark', '책갈피', 'Bookmark', 'save 저장'], ['tag', '태그', 'Tag', 'price label 가격'], ['smile', '웃는 얼굴', 'Smile', 'happy 행복'], ['target', '과녁', 'Target', 'goal 목표'],
  ['eye', '눈', 'Eye', 'view see 보기'], ['shield', '방패', 'Shield', 'protect safe 보호'], ['rocket', '로켓', 'Rocket', 'launch 출시'], ['document', '문서', 'Document', 'file page 파일'],
];
export const MONO_COLOR = '#3a3f55';
function stickers() {
  return STICKERS.map(([g, ko, en, kw, c]) => I(`st-${g}`, `${ko} 스티커`, `${en} Sticker`, `sticker circle icon 스티커 아이콘 ${kw}`, 100, 100,
    E(50, 92, 30, 5, '#1e2433', { opacity: 0.14 }) + C(50, 48, 44, `url(#g)`) + C(50, 48, 44, 'none', { stroke: '#fff', 'stroke-width': 3, opacity: 0.9 }) + E(38, 22, 20, 9, '#fff', { opacity: 0.22, transform: 'rotate(-20 38 22)' }) +
    P(GLYPHS[g], '#fff', { 'fill-rule': 'evenodd', transform: 'translate(25 23) scale(0.5)' }), lg('g', [shade(c, 0.25), c, shade(c, -0.12)])));
}
function monoIcons() {
  return MONO.map(([g, ko, en, kw]) => I(`mono-${g}`, ko, en, `icon single colour editable shape 아이콘 단색 도형 ${kw}`, 100, 100,
    P(GLYPHS[g], MONO_COLOR, { 'fill-rule': 'evenodd' }), '', { mono: { d: GLYPHS[g], color: MONO_COLOR } }));
}

export const DECOR = { badges, frames, backgrounds, arrows, dividers, stickers, monoIcons };
