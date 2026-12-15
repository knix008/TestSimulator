// More shapes and stickers, in categories (the left panel's graphics tab shows them six to a row).
// Pure data: each generated shape carries `geo` (what render/graphics-more.js draws) and an optional
// `box` (its size before scaling, as fractions of the project's shorter side, or 'full' for the whole
// picture). Stickers carry either `emoji` (a character, drawn with the colour emoji font) or `anim`
// + `glyph` (a shape that moves). Ids are stored in projects: never rename or remove one.

const P = (id, ko, en, extra = {}) => ({ id, ko, en, ...extra });

// ───────────────────────── categories

export const SHAPE_CATEGORIES = [
  P('basic', '기본 도형', 'Basic shapes', { icon: 'shapes' }),
  P('polygons', '다각형·별', 'Polygons and stars', { icon: 'star' }),
  P('arrows', '화살표', 'Arrows', { icon: 'stArrows' }),
  P('callouts', '말풍선·배너', 'Callouts and banners', { icon: 'stCallouts' }),
  P('frames', '틀·배지', 'Frames and badges', { icon: 'badgeTool' }),
  P('symbols', '기호', 'Symbols', { icon: 'catSymbols' }),
];
export const STICKER_CATEGORIES = [
  P('smileys', '표정·사람', 'Smileys and people', { icon: 'emojiTool' }),
  P('nature', '동물·자연', 'Animals and nature', { icon: 'catNature' }),
  P('food', '음식', 'Food and drink', { icon: 'catFood' }),
  P('travel', '여행·장소', 'Travel and places', { icon: 'globe' }),
  P('objects', '활동·물건', 'Activities and objects', { icon: 'dice' }),
  P('signs', '기호·표지', 'Symbols and signs', { icon: 'tag' }),
  P('animated', '움직이는 스티커', 'Animated stickers', { icon: 'sparkles' }),
];

/** The category of each of the first shapes and stickers (defined in presets.js). */
export const BASE_CATEGORY = {
  rect: 'basic', rounded: 'basic', circle: 'basic', ellipse: 'basic', triangle: 'basic', diamond: 'basic', line: 'basic', ring: 'basic',
  star: 'polygons', hexagon: 'polygons', pentagon: 'polygons', burst: 'polygons',
  arrowRight: 'arrows', arrowLeft: 'arrows', arrowUp: 'arrows', arrowDown: 'arrows',
  speech: 'callouts', thought: 'callouts', banner: 'callouts', frame: 'frames',
  heart: 'symbols', check: 'symbols', cross: 'symbols', plus: 'symbols',
  subscribe: 'animated', like: 'animated', bell: 'animated', arrowBounce: 'animated', sparkle: 'animated', confetti: 'animated', hearts: 'animated', fire: 'animated',
  starBurst: 'animated', circleDraw: 'animated', underline: 'animated', new: 'animated', sale: 'animated', countdown: 'animated', progress: 'animated', rec: 'animated', loading: 'animated', pin: 'animated',
  emojiSmile: 'smileys', emojiLaugh: 'smileys', emojiWow: 'smileys', emojiLove: 'smileys', emojiCool: 'smileys', emojiParty: 'smileys', emojiThumbs: 'smileys', emojiClap: 'smileys',
  emojiFire: 'nature', emojiStar: 'nature', emojiRocket: 'travel', emojiHundred: 'signs', emojiCheck: 'signs', emojiMusic: 'signs',
};

const WIDE = [0.5, 0.28];
const TALL = [0.28, 0.5];
const DIRS = [['r', 0, '오른쪽', 'right'], ['dr', 45, '오른쪽 아래', 'down-right'], ['d', 90, '아래', 'down'], ['dl', 135, '왼쪽 아래', 'down-left'], ['l', 180, '왼쪽', 'left'], ['ul', 225, '왼쪽 위', 'up-left'], ['u', 270, '위', 'up'], ['ur', 315, '오른쪽 위', 'up-right']];
const SIDES4 = [['u', '위', 'up'], ['r', '오른쪽', 'right'], ['d', '아래', 'down'], ['l', '왼쪽', 'left']];
const CORNERS = [['tl', '왼쪽 위', 'top left'], ['tr', '오른쪽 위', 'top right'], ['br', '오른쪽 아래', 'bottom right'], ['bl', '왼쪽 아래', 'bottom left']];

// ───────────────────────── basic shapes

function basicShapes() {
  const out = [];
  const add = (id, ko, en, geo, box) => out.push(P(id, ko, en, { cat: 'basic', geo, box }));
  const aspects = [['s', [0.32, 0.32], '정사각', 'square'], ['w', WIDE, '가로', 'wide'], ['t', TALL, '세로', 'tall'], ['b', [0.6, 0.16], '띠', 'strip'], ['c', [0.16, 0.5], '기둥', 'column']];
  const radii = [[0, '사각형', 'Rectangle'], [0.12, '둥근 사각형', 'Rounded box'], [0.3, '부드러운 사각형', 'Soft box'], [0.5, '알약', 'Pill']];
  radii.forEach(([r, ko, en], ri) => aspects.forEach(([a, box, ako, aen]) => add(`box${ri}${a}`, `${ko} (${ako})`, `${en} (${aen})`, { g: 'rect', r }, box)));
  for (const [a, box, ako, aen] of aspects.slice(1)) add(`oval${a}`, `타원 (${ako})`, `Ellipse (${aen})`, { g: 'ellipse' }, box);
  for (const [d, ko, en] of SIDES4.slice(1)) add(`tri${d}`, `삼각형 (${ko})`, `Triangle (${en})`, { g: 'tri', dir: d });
  for (const [c, ko, en] of CORNERS) add(`rtri${c}`, `직각삼각형 (${ko})`, `Right triangle (${en})`, { g: 'rtri', corner: c });
  add('triWide', '납작 삼각형', 'Flat triangle', { g: 'tri', dir: 'u' }, WIDE);
  add('triWideD', '납작 역삼각형', 'Flat triangle down', { g: 'tri', dir: 'd' }, WIDE);
  add('triTall', '뾰족 삼각형', 'Tall triangle', { g: 'tri', dir: 'u' }, TALL);
  add('triTallD', '뾰족 역삼각형', 'Tall triangle down', { g: 'tri', dir: 'd' }, TALL);
  add('paraR', '평행사변형', 'Parallelogram', { g: 'para', skew: 0.25 }, WIDE);
  add('paraL', '평행사변형 (왼쪽)', 'Parallelogram left', { g: 'para', skew: -0.25 }, WIDE);
  add('paraRs', '기운 사각형', 'Slanted box', { g: 'para', skew: 0.2 });
  add('paraLs', '기운 사각형 (왼쪽)', 'Slanted box left', { g: 'para', skew: -0.2 });
  for (const [d, ko, en] of SIDES4) add(`trap${d}`, `사다리꼴 (${ko})`, `Trapezoid (${en})`, { g: 'trap', dir: d }, d === 'u' || d === 'd' ? WIDE : TALL);
  for (const [d, ko, en] of SIDES4) add(`half${d}`, `반원 (${ko})`, `Half circle (${en})`, { g: 'half', dir: d }, d === 'u' || d === 'd' ? [0.36, 0.18] : [0.18, 0.36]);
  for (const [c, ko, en] of CORNERS) add(`quarter${c}`, `사분원 (${ko})`, `Quarter circle (${en})`, { g: 'quarter', corner: c });
  for (const deg of [60, 90, 120, 135, 240, 270, 300]) add(`pie${deg}`, `부채꼴 ${deg}°`, `Pie ${deg}°`, { g: 'pie', deg });
  [[0.06, '가는', 'thin'], [0.12, '보통', 'medium'], [0.3, '굵은', 'thick']].forEach(([t, ko, en], i) => add(`ringT${i}`, `${ko} 고리`, `Ring (${en})`, { g: 'ring', t }));
  for (const [d, ko, en] of SIDES4) add(`arch${d}`, `반고리 (${ko})`, `Half ring (${en})`, { g: 'halfRing', dir: d }, d === 'u' || d === 'd' ? [0.36, 0.18] : [0.18, 0.36]);
  add('crescentL', '초승달 모양', 'Crescent', { g: 'crescent', flip: false });
  add('crescentR', '그믐달 모양', 'Crescent right', { g: 'crescent', flip: true });
  add('lensH', '렌즈 (가로)', 'Lens (wide)', { g: 'lens', vertical: false }, WIDE);
  add('lensV', '렌즈 (세로)', 'Lens (tall)', { g: 'lens', vertical: true }, TALL);
  const lines = [['lineThin', '가는 선', 'Thin line', { g: 'line', t: 0.06 }, [0.6, 0.1]], ['lineThick', '굵은 선', 'Thick line', { g: 'line', t: 0.5 }, [0.6, 0.1]],
    ['lineRound', '둥근 선', 'Rounded line', { g: 'line', t: 0.3, round: true }, [0.6, 0.1]], ['lineV', '세로선', 'Vertical line', { g: 'lineV', t: 0.3 }, [0.1, 0.6]],
    ['lineDash', '점선 (긴)', 'Dashed line', { g: 'dash', n: 5 }, [0.6, 0.1]], ['lineDots', '점선 (둥근)', 'Dotted line', { g: 'dots', n: 9 }, [0.6, 0.1]],
    ['lineDouble', '두 줄', 'Double line', { g: 'double' }, [0.6, 0.12]], ['lineDiag', '사선', 'Diagonal line', { g: 'diag', flip: false }], ['lineDiagB', '역사선', 'Back diagonal', { g: 'diag', flip: true }]];
  for (const [id, ko, en, geo, box] of lines) add(id, ko, en, geo, box);
  add('kite', '연', 'Kite', { g: 'kite', flip: false }, TALL);
  add('kiteD', '거꾸로 연', 'Kite down', { g: 'kite', flip: true }, TALL);
  add('squircle', '둥근 정사각', 'Squircle', { g: 'super', n: 4 });
  add('squircleSoft', '부푼 정사각', 'Soft squircle', { g: 'super', n: 2.8 });
  for (let i = 0; i < 6; i += 1) add(`blob${i}`, `물방울 덩어리 ${i + 1}`, `Blob ${i + 1}`, { g: 'blob', seed: i + 1 });
  add('wave', '물결 띠', 'Wave strip', { g: 'waveBand', n: 3 }, [0.6, 0.16]);
  add('waveTall', '물결 기둥', 'Wave column', { g: 'waveBand', n: 3, vertical: true }, [0.16, 0.6]);
  add('zigzag', '지그재그 띠', 'Zigzag strip', { g: 'zigzag', n: 8 }, [0.6, 0.12]);
  add('archDoor', '아치', 'Arch', { g: 'archDoor', flip: false }, TALL);
  add('archDoorD', '거꾸로 아치', 'Arch down', { g: 'archDoor', flip: true }, TALL);
  add('cylinder', '원기둥', 'Cylinder', { g: 'cylinder' }, TALL);
  add('cube', '정육면체', 'Cube', { g: 'cube' });
  add('cone', '원뿔', 'Cone', { g: 'cone' }, TALL);
  return out;
}

// ───────────────────────── polygons and stars

const POLY_KO = { 3: '삼각형', 4: '사각형', 5: '오각형', 6: '육각형', 7: '칠각형', 8: '팔각형', 9: '구각형', 10: '십각형', 11: '십일각형', 12: '십이각형' };
const POLY_EN = { 3: 'Triangle', 4: 'Square', 5: 'Pentagon', 6: 'Hexagon', 7: 'Heptagon', 8: 'Octagon', 9: 'Nonagon', 10: 'Decagon', 11: 'Hendecagon', 12: 'Dodecagon' };

function polygonShapes() {
  const out = [];
  const add = (id, ko, en, geo, box) => out.push(P(id, ko, en, { cat: 'polygons', geo, box }));
  for (let n = 3; n <= 12; n += 1) {
    if (n !== 5) add(`ngon${n}`, `${POLY_KO[n]} (꼭짓점 위)`, `${POLY_EN[n]} (point up)`, { g: 'ngon', n, flat: false });
    if (n !== 6) add(`ngon${n}f`, `${POLY_KO[n]} (변 위)`, `${POLY_EN[n]} (flat top)`, { g: 'ngon', n, flat: true });
  }
  for (let n = 3; n <= 12; n += 1) add(`ngon${n}r`, `둥근 ${POLY_KO[n]}`, `Rounded ${POLY_EN[n].toLowerCase()}`, { g: 'ngon', n, flat: n % 2 === 0, round: 0.22 });
  const ratios = [[0.25, '뾰족한', 'Sharp'], [0.45, '', ''], [0.62, '통통한', 'Plump']];
  for (let n = 3; n <= 12; n += 1) {
    ratios.forEach(([inner, ko, en], i) => add(`star${n}_${i}`, `${ko ? `${ko} ` : ''}별 ${n}각`, `${en ? `${en} ` : ''}${n}-point star`.replace(/^(\w)/, (c) => c.toUpperCase()), { g: 'star', n, inner }));
  }
  for (let n = 4; n <= 9; n += 1) add(`starRound${n}`, `둥근 별 ${n}각`, `Rounded ${n}-point star`, { g: 'star', n, inner: 0.5, round: 0.3 });
  for (const n of [12, 16, 20, 24, 32]) {
    for (const [inner, ko, en] of [[0.7, '', ''], [0.85, '잔', 'fine ']]) {
      if (n === 12 && inner === 0.7) continue;
      add(`burst${n}_${Math.round(inner * 100)}`, `${ko}터짐 ${n}`, `${en ? 'Fine burst' : 'Burst'} ${n}`, { g: 'star', n, inner });
    }
  }
  for (let n = 3; n <= 8; n += 1) add(`ngonRing${n}`, `${POLY_KO[n]} 테두리`, `${POLY_EN[n]} outline`, { g: 'ngonRing', n, t: 0.2 });
  for (let n = 4; n <= 8; n += 1) add(`starRing${n}`, `별 테두리 ${n}각`, `${n}-point star outline`, { g: 'starRing', n });
  for (const n of [4, 5, 6, 8]) add(`sparkle${n}`, `반짝 별 ${n}각`, `${n}-point sparkle`, { g: 'sparkle', n });
  for (let n = 3; n <= 8; n += 1) add(`armCross${n}`, `${n}갈래 십자`, `${n}-arm cross`, { g: 'arms', n, hw: n > 5 ? 0.11 : 0.15 });
  for (const n of [6, 8, 10, 12, 16]) add(`gear${n}`, `톱니 ${n}개`, `Gear ${n}`, { g: 'gear', n, hole: false });
  for (const n of [4, 6, 8]) add(`pinwheel${n}`, `바람개비 ${n}`, `Pinwheel ${n}`, { g: 'pinwheel', n });
  return out;
}

// ───────────────────────── arrows

function arrowShapes() {
  const out = [];
  const add = (id, ko, en, geo, box) => out.push(P(id, ko, en, { cat: 'arrows', geo, box }));
  const boxFor = (deg, long) => (deg % 90 ? undefined : long ? (deg % 180 ? TALL : WIDE) : undefined);
  for (const [d, deg, ko, en] of DIRS) if (deg % 90) add(`arrow_${d}`, `화살표 (${ko})`, `Arrow ${en}`, { g: 'arrow', style: 'block', deg }, boxFor(deg, true));
  const styles = [['slim', '가는 화살표', 'Slim arrow', true], ['wide', '큰 머리 화살표', 'Big-head arrow', true], ['chevron', '꺾쇠', 'Chevron', false],
    ['dchevron', '겹꺾쇠', 'Double chevron', false], ['notched', '홈 화살표', 'Notched arrow', true], ['tag', '오각 화살표', 'Pentagon arrow', true],
    ['line', '선 화살표', 'Line arrow', true], ['pointer', '포인터', 'Pointer', false], ['tchevron', '세겹 꺾쇠', 'Triple chevron', false]];
  for (const [style, ko, en, long] of styles) for (const [d, deg, dko, den] of DIRS) add(`arrow_${style}_${d}`, `${ko} (${dko})`, `${en} ${den}`, { g: 'arrow', style, deg }, boxFor(deg, long));
  const axes = [['h', 0, '좌우', 'left-right'], ['v', 90, '상하', 'up-down'], ['d1', 45, '대각', 'diagonal'], ['d2', 135, '역대각', 'back diagonal']];
  for (const [style, ko, en] of [['block', '양방향', 'Two-way'], ['slim', '가는 양방향', 'Slim two-way'], ['line', '선 양방향', 'Line two-way']]) {
    for (const [a, deg, ako, aen] of axes) add(`arrow2_${style}_${a}`, `${ko} (${ako})`, `${en} ${aen}`, { g: 'arrow', style, deg, double: true }, boxFor(deg, true));
  }
  for (const [d, ko, en] of SIDES4) add(`uturn_${d}`, `유턴 화살표 (${ko})`, `U-turn arrow ${en}`, { g: 'uturn', dir: d });
  add('circleCw', '시계 방향 화살표', 'Clockwise arrow', { g: 'circular', cw: true });
  add('circleCcw', '반시계 방향 화살표', 'Counterclockwise arrow', { g: 'circular', cw: false });
  for (const [d, ko, en] of SIDES4) add(`bend_${d}`, `굽은 화살표 (${ko})`, `Curved arrow ${en}`, { g: 'bend', dir: d });
  return out;
}

// ───────────────────────── callouts and banners

function calloutShapes() {
  const out = [];
  const add = (id, ko, en, geo, box) => out.push(P(id, ko, en, { cat: 'callouts', geo, box }));
  const bodies = [['rect', '네모', 'square'], ['rounded', '둥근', 'rounded'], ['pill', '알약', 'pill'], ['ellipse', '타원', 'oval'], ['cloud', '구름', 'cloud'], ['jag', '외침', 'shout']];
  const tails = [['bl', '왼쪽 아래', 'bottom left'], ['bc', '아래', 'bottom'], ['br', '오른쪽 아래', 'bottom right'], ['tl', '왼쪽 위', 'top left'], ['tr', '오른쪽 위', 'top right'], ['l', '왼쪽', 'left'], ['r', '오른쪽', 'right']];
  for (const [body, bko, ben] of bodies) for (const [tail, tko, ten] of tails) add(`bubble_${body}_${tail}`, `${bko} 말풍선 (${tko})`, `${ben[0].toUpperCase()}${ben.slice(1)} bubble ${ten}`, { g: 'bubble', body, tail }, WIDE);
  for (const [tail, tko, ten] of tails.filter(([id]) => ['bl', 'br', 'tl', 'tr'].includes(id))) add(`thought_${tail}`, `생각 풍선 (${tko})`, `Thought bubble ${ten}`, { g: 'thought', tail }, WIDE);
  const ends = [['notch', '홈', 'notched'], ['point', '뾰족', 'pointed'], ['slant', '비스듬', 'slanted']];
  const sides = [['b', '양쪽', 'both ends'], ['l', '왼쪽', 'left end'], ['r', '오른쪽', 'right end']];
  for (const [end, eko, een] of ends) {
    for (const [side, sko, sen] of sides) {
      add(`ribbon_${end}_${side}`, `${eko} 띠 (${sko})`, `Ribbon ${een}, ${sen}`, { g: 'ribbon', end, side }, [0.6, 0.18]);
      add(`ribbon_${end}_${side}_t`, `${eko} 가는 띠 (${sko})`, `Thin ribbon ${een}, ${sen}`, { g: 'ribbon', end, side }, [0.6, 0.1]);
    }
  }
  add('flagWave', '물결 깃발', 'Wavy flag', { g: 'waveFlag', pole: false }, WIDE);
  add('flagWavePole', '깃대 물결 깃발', 'Wavy flag on pole', { g: 'waveFlag', pole: true }, WIDE);
  add('ribbonArchUp', '아치 띠', 'Arched ribbon', { g: 'archRibbon', up: true }, [0.6, 0.24]);
  add('ribbonArchDown', '처진 띠', 'Sagging ribbon', { g: 'archRibbon', up: false }, [0.6, 0.24]);
  for (const [side, ko, en] of [['l', '왼쪽', 'left'], ['r', '오른쪽', 'right']]) {
    add(`tag_${side}`, `꼬리표 (${ko})`, `Tag ${en}`, { g: 'tag', side, hole: false }, WIDE);
    add(`tag_${side}_hole`, `구멍 꼬리표 (${ko})`, `Tag with hole ${en}`, { g: 'tag', side, hole: true }, WIDE);
    add(`flagPole_${side}`, `깃대 깃발 (${ko})`, `Flag on pole ${en}`, { g: 'flagPole', side });
  }
  add('bookmark', '책갈피', 'Bookmark', { g: 'bookmark', notch: true }, [0.18, 0.4]);
  add('bookmarkPoint', '뾰족 책갈피', 'Pointed bookmark', { g: 'bookmark', notch: false }, [0.18, 0.4]);
  for (const [d, ko, en] of SIDES4) add(`pennant_${d}`, `삼각 깃발 (${ko})`, `Pennant ${en}`, { g: 'pennant', dir: d }, d === 'l' || d === 'r' ? WIDE : TALL);
  add('stepFirst', '첫 단계 띠', 'First step', { g: 'step', first: true }, WIDE);
  add('stepNext', '다음 단계 띠', 'Next step', { g: 'step', first: false }, WIDE);
  const thirds = [['slant', '비스듬 자막 띠', 'Slanted lower third'], ['round', '둥근 자막 띠', 'Rounded lower third'], ['tab', '탭 자막 띠', 'Tabbed lower third'],
    ['split', '나뉜 자막 띠', 'Split lower third'], ['under', '밑줄 자막 띠', 'Underlined lower third'], ['corner', '모서리 자막 띠', 'Cornered lower third']];
  for (const [style, ko, en] of thirds) add(`lower_${style}`, ko, en, { g: 'lowerThird', style }, [0.7, 0.16]);
  for (const [d, ko, en] of SIDES4) add(`arrowBox_${d}`, `화살 상자 (${ko})`, `Arrow box ${en}`, { g: 'arrowBox', dir: d }, d === 'l' || d === 'r' ? WIDE : TALL);
  add('signPost', '팻말', 'Signboard', { g: 'signPost', two: false });
  add('signPost2', '두 기둥 팻말', 'Signboard, two posts', { g: 'signPost', two: true });
  add('tabTop', '폴더 탭', 'Folder tab', { g: 'tab', bottom: false }, WIDE);
  add('tabBottom', '아래 탭', 'Bottom tab', { g: 'tab', bottom: true }, WIDE);
  for (const [c, ko, en] of CORNERS) add(`leader_${c}`, `지시선 상자 (${ko})`, `Leader box ${en}`, { g: 'leader', corner: c }, WIDE);
  return out;
}

// ───────────────────────── frames and badges

function frameShapes() {
  const out = [];
  const add = (id, ko, en, geo, box) => out.push(P(id, ko, en, { cat: 'frames', geo, box }));
  const thick = [[0.02, '가는', 'thin'], [0.04, '보통', 'medium'], [0.07, '굵은', 'thick']];
  thick.forEach(([t, ko, en], i) => add(`frameRect${i}`, `${ko} 화면 틀`, `Screen frame (${en})`, { g: 'frame', shape: 'rect', t }, 'full'));
  thick.forEach(([t, ko, en], i) => add(`frameRound${i}`, `${ko} 둥근 화면 틀`, `Rounded screen frame (${en})`, { g: 'frame', shape: 'rounded', t }, 'full'));
  const solo = [[0.04, '가는', 'thin'], [0.08, '보통', 'medium'], [0.14, '굵은', 'thick']];
  solo.forEach(([t, ko, en], i) => add(`frameCircle${i}`, `${ko} 원 틀`, `Circle frame (${en})`, { g: 'frame', shape: 'circle', t: t * 0.8 }));
  solo.forEach(([t, ko, en], i) => add(`frameOval${i}`, `${ko} 타원 틀`, `Oval frame (${en})`, { g: 'frame', shape: 'circle', t: t * 0.8 }, WIDE));
  solo.forEach(([t, ko, en], i) => add(`frameSquare${i}`, `${ko} 사각 틀`, `Square frame (${en})`, { g: 'frame', shape: 'rect', t }));
  solo.forEach(([t, ko, en], i) => add(`frameRoundSq${i}`, `${ko} 둥근 사각 틀`, `Rounded square frame (${en})`, { g: 'frame', shape: 'rounded', t }));
  for (const [n, ko, en] of [[6, '육각', 'Hexagon'], [8, '팔각', 'Octagon'], [4, '마름모', 'Diamond'], [3, '삼각', 'Triangle']]) {
    add(`frameNgon${n}`, `${ko} 틀`, `${en} frame`, { g: 'ngonRing', n, t: 0.12 });
    add(`frameNgon${n}b`, `${ko} 굵은 틀`, `${en} frame (thick)`, { g: 'ngonRing', n, t: 0.24 });
  }
  add('frameHeart', '하트 틀', 'Heart frame', { g: 'heartRing', t: 0.1 });
  add('frameHeartB', '하트 굵은 틀', 'Heart frame (thick)', { g: 'heartRing', t: 0.2 });
  add('framePill', '알약 틀', 'Pill frame', { g: 'frame', shape: 'pill', t: 0.08 }, WIDE);
  add('framePillB', '알약 굵은 틀', 'Pill frame (thick)', { g: 'frame', shape: 'pill', t: 0.16 }, WIDE);
  add('frameArch', '아치 틀', 'Arch frame', { g: 'frame', shape: 'arch', t: 0.08 }, TALL);
  add('frameArchB', '아치 굵은 틀', 'Arch frame (thick)', { g: 'frame', shape: 'arch', t: 0.16 }, TALL);
  add('frameDouble', '두 줄 화면 틀', 'Double screen frame', { g: 'doubleFrame', shape: 'rect' }, 'full');
  add('frameDoubleRound', '두 줄 둥근 화면 틀', 'Double rounded frame', { g: 'doubleFrame', shape: 'rounded' }, 'full');
  add('frameDoubleCircle', '두 줄 원 틀', 'Double circle frame', { g: 'doubleFrame', shape: 'circle' });
  [[0.02, '가는', 'thin'], [0.035, '보통', 'medium'], [0.06, '굵은', 'thick']].forEach(([t, ko, en], i) => add(`corners${i}`, `${ko} 모서리 표시`, `Corner marks (${en})`, { g: 'corners', t }, 'full'));
  add('brackets', '대괄호 틀', 'Bracket frame', { g: 'brackets', round: false }, 'full');
  add('bracketsRound', '둥근 괄호 틀', 'Round bracket frame', { g: 'brackets', round: true }, 'full');
  add('frameTicket', '표 모양 틀', 'Ticket frame', { g: 'frame', shape: 'ticket', t: 0.05 }, WIDE);
  add('frameFilm', '필름 틀', 'Film frame', { g: 'film' }, 'full');
  add('framePhoto', '사진 틀', 'Photo frame', { g: 'photoFrame' }, [0.3, 0.36]);
  add('frameScallop', '꽃 모양 틀', 'Scalloped frame', { g: 'scallopRing', n: 16 });
  add('frameScallopB', '꽃 모양 굵은 틀', 'Scalloped frame (thick)', { g: 'scallopRing', n: 12 });
  for (const n of [12, 16, 20, 24, 30, 36]) {
    add(`seal${n}`, `인증 배지 ${n}`, `Seal ${n}`, { g: 'seal', n, hole: false });
    add(`sealRing${n}`, `고리 인증 배지 ${n}`, `Ring seal ${n}`, { g: 'seal', n, hole: true });
  }
  for (const [s, ko, en] of [['classic', '방패', 'Shield'], ['pointed', '뾰족 방패', 'Pointed shield'], ['round', '둥근 방패', 'Round shield'], ['flat', '평평 방패', 'Flat-top shield']]) {
    add(`shield_${s}`, ko, en, { g: 'shield', style: s, hole: false }, [0.28, 0.32]);
    add(`shield_${s}_ring`, `${ko} 테두리`, `${en} outline`, { g: 'shield', style: s, hole: true }, [0.28, 0.32]);
  }
  add('rosette', '리본 배지', 'Rosette', { g: 'rosette', seal: false }, [0.28, 0.36]);
  add('rosetteSeal', '톱니 리본 배지', 'Seal rosette', { g: 'rosette', seal: true }, [0.28, 0.36]);
  add('medal', '메달', 'Medal', { g: 'medal', ring: false }, [0.28, 0.36]);
  add('medalRing', '고리 메달', 'Medal with ring', { g: 'medal', ring: true }, [0.28, 0.36]);
  for (const n of [8, 12, 16, 20]) add(`scallop${n}`, `물결 원 ${n}`, `Scalloped circle ${n}`, { g: 'scallop', n });
  add('badgeStar', '별 구멍 배지', 'Star badge', { g: 'cutBadge', cut: 'star' });
  add('badgeCheck', '체크 구멍 배지', 'Check badge', { g: 'cutBadge', cut: 'check' });
  add('badgeHeart', '하트 구멍 배지', 'Heart badge', { g: 'cutBadge', cut: 'heart' });
  add('badgeBanner', '띠 두른 배지', 'Badge with banner', { g: 'bannerBadge' }, [0.4, 0.32]);
  add('labelNotch', '모 깎은 이름표', 'Notched label', { g: 'notchLabel', concave: false }, WIDE);
  add('labelNotchSq', '모 깎은 네모', 'Notched square', { g: 'notchLabel', concave: false });
  add('plaque', '오목 모서리 패', 'Plaque', { g: 'notchLabel', concave: true }, WIDE);
  add('plaqueSq', '오목 모서리 네모', 'Square plaque', { g: 'notchLabel', concave: true });
  add('labelOct', '팔각 이름표', 'Octagon label', { g: 'octLabel' }, WIDE);
  add('ticket', '표', 'Ticket', { g: 'ticket', round: true }, WIDE);
  add('ticketTall', '세로 표', 'Tall ticket', { g: 'ticket', round: true }, TALL);
  add('stamp', '우표', 'Stamp', { g: 'stamp' }, [0.28, 0.32]);
  add('stampWide', '가로 우표', 'Wide stamp', { g: 'stamp' }, WIDE);
  for (const [c, ko, en] of CORNERS) add(`cornerRibbon_${c}`, `모서리 띠 (${ko})`, `Corner ribbon ${en}`, { g: 'cornerRibbon', corner: c });
  add('dogEar', '귀 접힌 종이', 'Folded corner', { g: 'dogEar' }, [0.28, 0.36]);
  add('dogEarWide', '귀 접힌 가로 종이', 'Folded corner, wide', { g: 'dogEar' }, WIDE);
  add('priceTag', '가격표', 'Price sticker', { g: 'priceTag' });
  add('hexBadgeRing', '육각 고리 배지', 'Hexagon ring badge', { g: 'nestBadge', n: 6 });
  add('octBadgeRing', '팔각 고리 배지', 'Octagon ring badge', { g: 'nestBadge', n: 8 });
  add('circleBadgeRing', '원 고리 배지', 'Circle ring badge', { g: 'nestBadge', n: 0 });
  for (const n of [10, 14, 18, 22, 26]) add(`gearRing${n}`, `톱니 고리 ${n}`, `Gear ring ${n}`, { g: 'gear', n, hole: true });
  add('frameStar', '별 틀', 'Star frame', { g: 'starRing', n: 5 });
  add('frameStar6', '육각 별 틀', 'Six-point star frame', { g: 'starRing', n: 6 });
  add('frameDots', '점 원 틀', 'Dotted circle frame', { g: 'dotRing', n: 24 });
  add('frameDashed', '끊어진 화면 틀', 'Dashed screen frame', { g: 'dashFrame', dots: false }, 'full');
  add('frameDotted', '점 화면 틀', 'Dotted screen frame', { g: 'dashFrame', dots: true }, 'full');
  return out;
}

// ───────────────────────── symbols

function symbolShapes() {
  const out = [];
  const add = (id, ko, en, geo, box) => out.push(P(id, ko, en, { cat: 'symbols', geo, box }));
  const S = (id, ko, en, extra = {}, box) => add(`sym_${id}`, ko, en, { g: 'sym', kind: id, ...extra }, box);
  S('heartOutline', '하트 테두리', 'Heart outline'); S('heartOutlineB', '굵은 하트 테두리', 'Heart outline (thick)');
  S('heartTiltL', '기운 하트', 'Tilted heart'); S('heartTiltR', '오른쪽 기운 하트', 'Heart tilted right');
  S('hearts2', '두 하트', 'Two hearts'); S('heartBroken', '깨진 하트', 'Broken heart');
  S('checkThin', '가는 체크', 'Thin check'); S('checkBold', '굵은 체크', 'Bold check'); S('checkCircle', '원 체크', 'Check in circle'); S('checkSquare', '네모 체크', 'Check in square');
  S('xThin', '가는 엑스', 'Thin cross'); S('xBold', '굵은 엑스', 'Bold cross'); S('xCircle', '원 엑스', 'Cross in circle'); S('xSquare', '네모 엑스', 'Cross in square');
  S('plusThin', '가는 더하기', 'Thin plus'); S('plusBold', '굵은 더하기', 'Bold plus'); S('plusRound', '둥근 더하기', 'Rounded plus'); S('plusCircle', '원 더하기', 'Plus in circle');
  S('minus', '빼기', 'Minus'); S('minusBold', '굵은 빼기', 'Bold minus'); S('minusCircle', '원 빼기', 'Minus in circle');
  S('equals', '같음', 'Equals'); S('divide', '나누기', 'Divide'); S('percent', '퍼센트', 'Percent'); S('hash', '우물 정', 'Hash');
  S('play', '재생', 'Play'); S('playCircle', '원 재생', 'Play in circle'); S('pause', '일시정지', 'Pause'); S('pauseCircle', '원 일시정지', 'Pause in circle');
  S('ffwd', '빨리 감기', 'Fast forward'); S('rewind', '되감기', 'Rewind'); S('next', '다음', 'Next'); S('prev', '이전', 'Previous'); S('eject', '꺼내기', 'Eject');
  S('sun8', '해', 'Sun'); S('sun12', '빛나는 해', 'Bright sun'); S('sunRound', '둥근 햇살 해', 'Round-ray sun');
  S('moonL', '초승달', 'Crescent moon'); S('moonR', '그믐달', 'Waning moon');
  S('cloud1', '구름', 'Cloud'); S('cloud2', '뭉게구름', 'Puffy cloud'); S('cloudRain', '비구름', 'Rain cloud');
  S('bolt1', '번개', 'Lightning'); S('bolt2', '굵은 번개', 'Bold lightning'); S('drop', '물방울', 'Drop'); S('dropDown', '거꾸로 물방울', 'Upside-down drop');
  S('snowflake', '눈송이', 'Snowflake'); S('umbrella', '우산', 'Umbrella'); S('rainbow', '무지개', 'Rainbow', {}, [0.4, 0.22]);
  S('leaf1', '잎', 'Leaf'); S('leaf2', '기운 잎', 'Slanted leaf');
  for (const n of [4, 5, 6, 7, 8]) S(`flower${n}`, `꽃 ${n}잎`, `Flower ${n} petals`, { n });
  S('clover3', '세 잎 클로버', 'Three-leaf clover'); S('clover4', '네 잎 클로버', 'Four-leaf clover');
  S('tree', '나무', 'Tree', {}, TALL); S('flame', '불꽃', 'Flame', {}, TALL);
  S('house', '집', 'House'); S('pin', '위치 핀', 'Map pin', {}, TALL); S('magnifier', '돋보기', 'Magnifier'); S('lock', '자물쇠', 'Padlock');
  S('bell', '종', 'Bell'); S('power', '전원', 'Power'); S('bulb', '전구', 'Light bulb', {}, TALL);
  S('crown1', '왕관', 'Crown'); S('crown2', '뾰족 왕관', 'Spiky crown'); S('gem', '보석', 'Gem');
  S('note1', '음표', 'Music note'); S('note2', '이음 음표', 'Beamed notes'); S('person', '사람', 'Person'); S('eye', '눈', 'Eye', {}, WIDE);
  S('wifi', '무선 신호', 'Wireless signal'); S('signal', '신호 막대', 'Signal bars');
  [1, 2, 3, 4].forEach((level) => S(`battery${level}`, `배터리 ${level * 25}%`, `Battery ${level * 25}%`, { level }, WIDE));
  S('bullseye', '과녁', 'Target'); S('bullseye2', '큰 과녁', 'Bold target'); S('crosshair', '조준점', 'Crosshair'); S('infinity', '무한대', 'Infinity', {}, WIDE);
  S('hourglass', '모래시계', 'Hourglass', {}, TALL); S('peace', '평화', 'Peace');
  for (const n of [5, 6, 8]) S(`asterisk${n}`, `별표 ${n}`, `Asterisk ${n}`, { n });
  S('sparkleTrio', '반짝이 셋', 'Three sparkles');
  S('spade', '스페이드', 'Spade'); S('club', '클로버 무늬', 'Club'); S('flag', '깃발', 'Flag'); S('clock', '시계', 'Clock');
  S('envelope', '봉투', 'Envelope', {}, WIDE); S('arrowCircle', '원 화살표', 'Arrow in circle'); S('sparkleOne', '반짝', 'Sparkle');
  S('faceSmile', '웃는 얼굴', 'Smiling face'); S('faceSad', '슬픈 얼굴', 'Sad face'); S('faceWow', '놀란 얼굴', 'Surprised face');
  return out;
}

// ───────────────────────── emoji stickers ("character|Korean|English", one per line)

const SMILEYS = `😀|활짝 웃음|Grinning
😃|함박웃음|Big smile
😄|눈웃음|Smiling eyes
😁|이 드러낸 웃음|Beaming
😆|깔깔|Laughing
😅|식은땀 웃음|Sweat smile
🤣|데굴데굴|Rolling laugh
🙂|살짝 웃음|Slight smile
🙃|거꾸로 얼굴|Upside down
😉|윙크|Wink
😇|천사|Angel
🥰|하트 얼굴|Hearts face
😘|뽀뽀|Blowing a kiss
😗|쪽|Kissing
😋|맛있다|Yummy
😛|메롱|Tongue out
😜|윙크 메롱|Winking tongue
🤪|엉뚱|Zany
😝|찡긋 메롱|Squinting tongue
🤑|돈 얼굴|Money face
🤗|포옹|Hug
🤭|입 가림|Hand over mouth
🤫|쉿|Shush
🤔|생각 중|Thinking
🤐|입 지퍼|Zipped mouth
🤨|의심|Raised brow
😐|무표정|Neutral
😑|멍|Blank
😶|입 없음|No mouth
😏|능글|Smirk
😒|시큰둥|Unamused
🙄|눈 굴림|Eye roll
😬|어색|Grimace
😌|안도|Relieved
😔|시무룩|Pensive
😪|졸림|Sleepy
🤤|침 흘림|Drooling
😴|잠|Sleeping
😷|마스크|Mask
🤒|열남|Fever
🤕|다침|Hurt
🤢|메스꺼움|Nauseated
🤮|구토|Vomiting
🤧|재채기|Sneezing
🥵|더움|Hot face
🥶|추움|Cold face
🥴|어질|Woozy
😵|어지러움|Dizzy
🤯|머리 폭발|Mind blown
🤠|카우보이|Cowboy
🤓|공부벌레|Nerd
🧐|외알 안경|Monocle
😕|당황|Confused
😟|걱정|Worried
🙁|찡그림|Frown
😯|조용한 놀람|Hushed
😲|깜짝|Astonished
😳|홍당무|Flushed
🥺|애원|Pleading
😦|입 벌린 찡그림|Frowning
😧|괴로움|Anguished
😨|겁먹음|Fearful
😰|불안|Anxious
😥|서운|Sad but relieved
😢|눈물|Crying
😭|엉엉|Sobbing
😱|비명|Scream
😖|혼란|Confounded
😣|참음|Persevering
😞|실망|Disappointed
😓|진땀|Downcast sweat
😩|지침|Weary
😫|피곤|Tired
🥱|하품|Yawning
😤|씩씩|Huffing
😡|화남|Pouting
😠|부루퉁|Angry
🤬|욕설|Cursing
😈|장난 악마|Smiling devil
👿|화난 악마|Angry devil
💀|해골|Skull
💩|응가|Poop
🤡|광대|Clown
👻|유령|Ghost
👽|외계인|Alien
🤖|로봇|Robot
😺|웃는 고양이|Smiling cat
😻|하트 고양이|Heart-eyes cat
🙈|안 봐|See no evil
🙉|안 들어|Hear no evil
🙊|말 안 해|Speak no evil
👋|손 흔들기|Waving hand
👌|오케이|OK hand
✌️|브이|Victory
🤞|행운 손가락|Fingers crossed
🤟|사랑해 손|Love-you hand
🤘|록|Rock on
👈|왼쪽 가리킴|Pointing left
👉|오른쪽 가리킴|Pointing right
👆|위 가리킴|Pointing up
👇|아래 가리킴|Pointing down
👎|별로|Thumbs down
✊|주먹|Raised fist
👊|주먹 인사|Fist bump
🙌|만세|Raised hands
🙏|부탁|Folded hands
💪|힘|Flexed arm
👀|두 눈|Eyes`;

const NATURE = `🐶|강아지|Puppy
🐱|고양이|Cat
🐭|생쥐|Mouse
🐹|햄스터|Hamster
🐰|토끼|Rabbit
🦊|여우|Fox
🐻|곰|Bear
🐼|판다|Panda
🐨|코알라|Koala
🐯|호랑이|Tiger
🦁|사자|Lion
🐮|소|Cow
🐷|돼지|Pig
🐸|개구리|Frog
🐵|원숭이|Monkey
🐔|닭|Chicken
🐧|펭귄|Penguin
🐦|새|Bird
🐤|병아리|Chick
🦆|오리|Duck
🦅|독수리|Eagle
🦉|부엉이|Owl
🦇|박쥐|Bat
🐺|늑대|Wolf
🐗|멧돼지|Boar
🐴|말|Horse
🦄|유니콘|Unicorn
🐝|꿀벌|Honeybee
🐛|애벌레|Caterpillar
🦋|나비|Butterfly
🐌|달팽이|Snail
🐞|무당벌레|Ladybug
🐜|개미|Ant
🕷️|거미|Spider
🦂|전갈|Scorpion
🐢|거북|Turtle
🐍|뱀|Snake
🦎|도마뱀|Lizard
🦖|공룡|Dinosaur
🦕|목긴 공룡|Long-neck dinosaur
🐙|문어|Octopus
🦑|오징어|Squid
🦐|새우|Shrimp
🦀|게|Crab
🐡|복어|Blowfish
🐠|열대어|Tropical fish
🐟|물고기|Fish
🐬|돌고래|Dolphin
🐳|고래|Whale
🦈|상어|Shark
🐊|악어|Crocodile
🐆|표범|Leopard
🦓|얼룩말|Zebra
🦍|고릴라|Gorilla
🐘|코끼리|Elephant
🦛|하마|Hippo
🦏|코뿔소|Rhino
🐪|낙타|Camel
🦒|기린|Giraffe
🦘|캥거루|Kangaroo
🐑|양|Sheep
🐐|염소|Goat
🦌|사슴|Deer
🐓|수탉|Rooster
🦃|칠면조|Turkey
🦚|공작|Peacock
🦜|앵무새|Parrot
🦢|백조|Swan
🦩|홍학|Flamingo
🕊️|비둘기|Dove
🦝|너구리|Raccoon
🦦|수달|Otter
🦥|나무늘보|Sloth
🐿️|다람쥐|Chipmunk
🦔|고슴도치|Hedgehog
🐾|발자국|Paw prints
🐉|용|Dragon
🌵|선인장|Cactus
🌲|상록수|Evergreen
🌳|나무|Tree
🌴|야자수|Palm tree
🌱|새싹|Seedling
🌿|허브|Herb
☘️|세 잎 클로버|Shamrock
🍀|네 잎 클로버|Four-leaf clover
🍁|단풍|Maple leaf
🍂|낙엽|Fallen leaves
🍃|날리는 잎|Leaves in wind
🍄|버섯|Mushroom
🌾|벼|Rice plant
💐|꽃다발|Bouquet
🌷|튤립|Tulip
🌹|장미|Rose
🥀|시든 꽃|Wilted flower
🌺|무궁화 닮은 꽃|Hibiscus
🌸|벚꽃|Blossom
🌼|들꽃|Daisy
🌻|해바라기|Sunflower
🌞|해님|Sun with face
🌝|보름달 얼굴|Full moon face
🌙|초승달|Crescent moon
🌎|지구|Earth
💫|어질 별|Dizzy star
🌟|빛나는 별|Glowing star
✨|반짝|Sparkles
⚡|번개|Lightning
☄️|혜성|Comet
🌈|무지개|Rainbow
☀️|해|Sun
⛅|구름 낀 해|Sun behind cloud
☁️|구름|Cloud
🌧️|비|Rain
⛈️|뇌우|Thunderstorm
❄️|눈송이|Snowflake
☃️|눈사람|Snowman
🌊|파도|Wave
💧|물방울|Droplet
☔|우산과 비|Umbrella in rain`;

const FOOD = `🍏|풋사과|Green apple
🍎|사과|Apple
🍐|배|Pear
🍊|귤|Tangerine
🍋|레몬|Lemon
🍌|바나나|Banana
🍉|수박|Watermelon
🍇|포도|Grapes
🍓|딸기|Strawberry
🍈|멜론|Melon
🍒|체리|Cherries
🍑|복숭아|Peach
🥭|망고|Mango
🍍|파인애플|Pineapple
🥥|코코넛|Coconut
🥝|키위|Kiwi fruit
🍅|토마토|Tomato
🍆|가지|Eggplant
🥑|아보카도|Avocado
🥦|브로콜리|Broccoli
🥬|잎채소|Leafy greens
🥒|오이|Cucumber
🌶️|고추|Hot pepper
🌽|옥수수|Corn
🥕|당근|Carrot
🧄|마늘|Garlic
🧅|양파|Onion
🥔|감자|Potato
🍠|고구마|Sweet potato
🥐|크루아상|Croissant
🥯|베이글|Bagel
🍞|식빵|Bread
🥖|바게트|Baguette
🥨|프레첼|Pretzel
🧀|치즈|Cheese
🥚|달걀|Egg
🍳|달걀 프라이|Fried egg
🧈|버터|Butter
🥞|팬케이크|Pancakes
🧇|와플|Waffle
🥓|베이컨|Bacon
🥩|고기|Steak
🍗|닭다리|Drumstick
🍖|뼈 고기|Meat on bone
🌭|핫도그|Hot dog
🍔|햄버거|Burger
🍟|감자튀김|Fries
🍕|피자|Pizza
🥪|샌드위치|Sandwich
🌮|타코|Taco
🌯|랩|Wrap
🥙|피타|Pita
🧆|팔라펠|Falafel
🥗|샐러드|Salad
🥘|전골|Shallow pan
🍝|스파게티|Spaghetti
🍜|라면|Noodles
🍲|찌개|Stew
🍛|카레|Curry rice
🍣|초밥|Sushi
🍱|도시락|Lunch box
🥟|만두|Dumpling
🍤|새우튀김|Fried shrimp
🍙|주먹밥|Rice ball
🍚|밥|Cooked rice
🍘|쌀과자|Rice cracker
🍥|어묵|Fish cake
🥠|포춘 쿠키|Fortune cookie
🍢|꼬치|Skewer
🍡|경단|Dango
🍧|빙수|Shaved ice
🍨|아이스크림|Ice cream
🍦|소프트콘|Soft serve
🥧|파이|Pie
🧁|컵케이크|Cupcake
🍰|조각 케이크|Cake slice
🎂|생일 케이크|Birthday cake
🍮|푸딩|Pudding
🍭|막대 사탕|Lollipop
🍬|사탕|Candy
🍫|초콜릿|Chocolate
🍿|팝콘|Popcorn
🍩|도넛|Doughnut
🍪|쿠키|Cookie
🌰|밤|Chestnut
🥜|땅콩|Peanuts
🍯|꿀|Honey
🥛|우유|Milk
🍼|젖병|Baby bottle
☕|커피|Hot drink
🍵|녹차|Green tea
🧃|주스 팩|Juice box
🥤|음료 컵|Cup with straw
🍶|술병|Rice wine
🍺|맥주|Beer
🍻|건배|Cheers
🥂|잔 부딪치기|Clinking glasses
🍷|와인|Wine
🥃|위스키 잔|Tumbler
🍸|칵테일|Cocktail
🍹|열대 음료|Tropical drink
🧊|얼음|Ice cube
🥄|숟가락|Spoon
🍴|포크와 나이프|Fork and knife
🍽️|접시|Place setting
🥣|그릇|Bowl
🥡|포장 상자|Takeout box
🥢|젓가락|Chopsticks
🧂|소금|Salt`;

const TRAVEL = `🚗|자동차|Car
🚕|택시|Taxi
🚙|레저 차|Utility car
🚌|버스|Bus
🚎|무궤도 전차|Trolleybus
🏎️|경주차|Racing car
🚓|경찰차|Police car
🚑|구급차|Ambulance
🚒|소방차|Fire engine
🚐|승합차|Minibus
🚚|트럭|Truck
🚛|화물차|Lorry
🚜|트랙터|Tractor
🛵|스쿠터|Scooter
🏍️|오토바이|Motorcycle
🚲|자전거|Bicycle
🛴|킥보드|Kick scooter
🚨|경광등|Siren light
🚇|지하철|Metro
🚆|기차|Train
🚄|고속열차|Fast train
🚂|증기기관차|Locomotive
🚃|객차|Railway car
🚋|전차|Tram car
🚝|모노레일|Monorail
🚠|케이블카|Cable car
🚡|곤돌라|Aerial tramway
✈️|비행기|Airplane
🛫|이륙|Departure
🛬|착륙|Arrival
🛩️|경비행기|Small plane
🚁|헬리콥터|Helicopter
🛸|비행접시|Flying saucer
🛰️|인공위성|Satellite
🚤|쾌속정|Speedboat
⛵|돛단배|Sailboat
🛶|카누|Canoe
🚢|여객선|Ship
⛴️|페리|Ferry
⚓|닻|Anchor
⛽|주유기|Fuel pump
🚧|공사 중|Construction
🚦|신호등|Traffic light
🚏|버스 정류장|Bus stop
🗺️|세계 지도|World map
🧭|나침반|Compass
🏔️|설산|Snowy mountain
⛰️|산|Mountain
🌋|화산|Volcano
🏕️|캠핑|Camping
🏖️|해변|Beach
🏜️|사막|Desert
🏝️|섬|Island
🏞️|국립공원|National park
🏟️|경기장|Stadium
🏛️|고전 건물|Classical building
🏗️|건설 현장|Building construction
🏘️|주택가|Houses
🏠|집|House
🏡|정원 있는 집|House with garden
🏢|사무실 건물|Office building
🏣|우체국|Post office
🏥|병원|Hospital
🏦|은행|Bank
🏨|호텔|Hotel
🏪|편의점|Convenience store
🏫|학교|School
🏬|백화점|Department store
🏭|공장|Factory
🏯|성곽|Castle tower
🏰|성|Castle
💒|결혼식장|Wedding chapel
🗼|탑|Tower
🗽|동상|Statue
⛪|교회|Church
🕌|사원|Mosque
⛩️|신사 문|Shrine gate
⛲|분수|Fountain
⛺|텐트|Tent
🌁|안개|Foggy
🌃|밤 도시|Night city
🏙️|도시|Cityscape
🌄|산 위 일출|Sunrise over mountains
🌅|일출|Sunrise
🌆|노을 도시|City at dusk
🌇|해 질 녘|Sunset
🌉|밤 다리|Bridge at night
🎠|회전목마|Carousel horse
🎡|관람차|Ferris wheel
🎢|롤러코스터|Roller coaster
💈|이발소 기둥|Barber pole
🎪|서커스 천막|Circus tent
🗿|석상|Stone head
🧳|여행 가방|Luggage
🌐|경선 지구본|Globe with meridians
🌍|지구 (아프리카)|Globe (Africa)
🌏|지구 (아시아)|Globe (Asia)
🛤️|철길|Railway track
🛣️|고속도로|Motorway
🚥|가로 신호등|Horizontal traffic light
🛎️|호출 벨|Bellhop bell
🎑|달맞이|Moon viewing
🚀|로켓|Rocket`;

const OBJECTS = `⚽|축구공|Soccer ball
🏀|농구공|Basketball
🏈|미식축구공|Football
⚾|야구공|Baseball
🥎|소프트볼|Softball
🎾|테니스공|Tennis
🏐|배구공|Volleyball
🏉|럭비공|Rugby
🥏|원반|Flying disc
🎱|당구공|Pool ball
🏓|탁구|Ping pong
🏸|배드민턴|Badminton
🏒|하키|Ice hockey
🏑|필드하키|Field hockey
🏏|크리켓|Cricket
⛳|골프|Golf
🏹|활과 화살|Bow and arrow
🎣|낚시|Fishing
🥊|권투 장갑|Boxing glove
🥋|도복|Martial arts
🎽|운동 셔츠|Running shirt
⛸️|스케이트|Ice skate
🎿|스키|Skis
🛷|썰매|Sled
🥌|컬링 스톤|Curling stone
🎯|다트|Bullseye
🎮|게임 패드|Game controller
🕹️|조이스틱|Joystick
🎲|주사위|Dice
🧩|퍼즐|Puzzle piece
🧸|곰 인형|Teddy bear
♟️|체스 말|Chess pawn
🎭|가면|Masks
🎨|팔레트|Palette
🎬|슬레이트|Clapper board
🎤|마이크|Microphone
🎧|헤드폰|Headphones
🎼|악보|Musical score
🎹|건반|Keyboard
🥁|드럼|Drum
🎷|색소폰|Saxophone
🎺|트럼펫|Trumpet
🎸|기타|Guitar
🎻|바이올린|Violin
🎉|파티 폭죽|Party popper
🎊|색종이 공|Confetti ball
🎈|풍선|Balloon
🎁|선물|Gift
🎀|리본|Ribbon
🎗️|기념 리본|Reminder ribbon
🎟️|입장권|Admission ticket
🏆|트로피|Trophy
🏅|메달|Medal
🥇|금메달|Gold medal
🥈|은메달|Silver medal
🥉|동메달|Bronze medal
🎄|장식 트리|Holiday tree
🎃|호박 등|Pumpkin lantern
🎆|불꽃놀이|Fireworks
🎇|불꽃 막대|Sparkler
🧨|폭죽|Firecracker
🎐|풍경|Wind chime
🎏|잉어 깃발|Carp streamer
🎎|인형|Dolls
📷|카메라|Camera
📹|캠코더|Video camera
🎥|영화 카메라|Movie camera
📺|텔레비전|Television
📻|라디오|Radio
💻|노트북|Laptop
🖥️|모니터|Desktop computer
⌨️|키보드|Computer keyboard
🖱️|마우스|Computer mouse
📱|휴대폰|Mobile phone
☎️|전화기|Telephone
🔋|배터리|Battery
🔌|플러그|Plug
💡|전구|Light bulb
🔦|손전등|Flashlight
🕯️|양초|Candle
📚|책|Books
📖|펼친 책|Open book
📝|메모|Memo
✏️|연필|Pencil
🖊️|펜|Pen
🖌️|붓|Paintbrush
🖍️|크레용|Crayon
📌|압정|Pushpin
📎|클립|Paperclip
✂️|가위|Scissors
📏|자|Ruler
📐|삼각자|Set square
📅|달력|Calendar
📈|상승 그래프|Chart rising
📉|하락 그래프|Chart falling
📊|막대그래프|Bar chart
📦|상자|Package
✉️|편지 봉투|Envelope
📮|우체통|Postbox
🔑|열쇠|Key
🔒|자물쇠|Lock
🔨|망치|Hammer
🔧|렌치|Wrench
⚙️|톱니바퀴|Gear
🧲|자석|Magnet
🔬|현미경|Microscope
🔭|망원경|Telescope
💊|알약|Pill
💉|주사기|Syringe
🧪|시험관|Test tube
⏰|자명종|Alarm clock
⌛|모래시계|Hourglass
💰|돈주머니|Money bag
💎|보석|Gem stone
👑|왕관|Crown
🎩|중절모|Top hat
👓|안경|Glasses
🕶️|선글라스|Sunglasses
👕|티셔츠|T-shirt
👗|원피스|Dress
👟|운동화|Sneaker
👜|손가방|Handbag
🎒|책가방|Backpack
☂️|우산|Umbrella`;

const SIGNS = `❤️|빨간 하트|Red heart
🧡|주황 하트|Orange heart
💛|노란 하트|Yellow heart
💚|초록 하트|Green heart
💙|파란 하트|Blue heart
💜|보라 하트|Purple heart
🖤|검은 하트|Black heart
🤍|흰 하트|White heart
🤎|갈색 하트|Brown heart
💔|깨진 하트|Broken heart
❣️|하트 느낌표|Heart exclamation
💕|두 하트|Two hearts
💞|도는 하트|Revolving hearts
💓|두근 하트|Beating heart
💗|커지는 하트|Growing heart
💖|반짝 하트|Sparkling heart
💘|화살 하트|Heart with arrow
💝|리본 하트|Heart with ribbon
💟|하트 장식|Heart decoration
💌|연애편지|Love letter
💋|입술 자국|Kiss mark
💢|분노 표시|Anger symbol
💬|말풍선|Speech balloon
💭|생각 풍선|Thought balloon
🗯️|외침 풍선|Shout bubble
💤|쿨쿨|Zzz
💦|땀방울|Sweat drops
💨|휙|Dash
💣|폭탄|Bomb
💥|쾅|Collision
✔️|체크|Check
☑️|체크 상자|Check box
❌|엑스|Cross mark
❎|엑스 버튼|Cross button
➕|더하기|Plus
➖|빼기|Minus
➗|나누기|Divide
✖️|곱하기|Multiply
♾️|무한|Infinity
‼️|느낌표 둘|Double exclamation
⁉️|느낌표 물음표|Exclamation question
❓|물음표|Question
❔|흰 물음표|White question
❗|느낌표|Exclamation
❕|흰 느낌표|White exclamation
⚠️|경고|Warning
🚫|금지|Prohibited
⛔|진입 금지|No entry
📛|이름표|Name badge
📵|휴대폰 금지|No phones
🚭|금연|No smoking
♻️|재활용|Recycling
✳️|별표|Asterisk
❇️|반짝 표시|Sparkle mark
✴️|팔각 별|Eight-point star
⭕|동그라미|Hollow circle
🔴|빨간 원|Red circle
🟠|주황 원|Orange circle
🟡|노란 원|Yellow circle
🟢|초록 원|Green circle
🔵|파란 원|Blue circle
🟣|보라 원|Purple circle
⚫|검은 원|Black circle
⚪|흰 원|White circle
🟥|빨간 네모|Red square
🟧|주황 네모|Orange square
🟨|노란 네모|Yellow square
🟩|초록 네모|Green square
🟦|파란 네모|Blue square
🟪|보라 네모|Purple square
🔶|주황 마름모|Orange diamond
🔷|파란 마름모|Blue diamond
🔺|빨간 세모|Red triangle
🔻|빨간 역세모|Red triangle down
💠|점 마름모|Diamond with dot
🔘|라디오 버튼|Radio button
▶️|재생|Play
⏸️|일시정지|Pause
⏹️|정지|Stop
⏺️|녹화|Record
⏩|빨리 감기|Fast forward
⏪|되감기|Rewind
⏭️|다음|Next track
⏮️|이전|Previous track
🔀|섞기|Shuffle
🔁|반복|Repeat
🔂|한 곡 반복|Repeat one
🔼|위 버튼|Up button
🔽|아래 버튼|Down button
⬆️|위 화살표|Up arrow
⬇️|아래 화살표|Down arrow
⬅️|왼쪽 화살표|Left arrow
➡️|오른쪽 화살표|Right arrow
↗️|오른쪽 위|Up-right arrow
↘️|오른쪽 아래|Down-right arrow
↙️|왼쪽 아래|Down-left arrow
↖️|왼쪽 위|Up-left arrow
↔️|좌우|Left-right arrow
↕️|상하|Up-down arrow
🔄|새로 고침|Refresh
🆕|새것|NEW button
🆗|오케이 버튼|OK button
🆒|멋짐 버튼|COOL button
🆓|무료|FREE button
🆙|업 버튼|UP button
🆘|구조 요청|SOS button
🔝|맨 위|TOP arrow
🔜|곧|SOON arrow
🎶|음표들|Music notes
🔔|종|Bell
🔕|무음 종|Bell off
📢|확성기|Loudspeaker
📣|메가폰|Megaphone
🔇|음소거|Muted
🔊|큰 소리|Loud speaker
💲|달러|Dollar sign
ℹ️|정보|Information
☮️|평화|Peace
☯️|음양|Yin yang
⚛️|원자|Atom
☢️|방사능|Radioactive
☣️|생물 위험|Biohazard
🛑|멈춤 표지|Stop sign
🏁|결승 깃발|Chequered flag
🚩|삼각 깃발|Triangular flag
🏳️|흰 깃발|White flag
🏴|검은 깃발|Black flag`;

const emojiId = (ch) => `e${[...ch].map((c) => c.codePointAt(0)).filter((cp) => cp !== 0xfe0f && cp !== 0x20e3).map((cp) => cp.toString(16)).join('_')}`;

function emojiStickers(text, cat) {
  return text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const [emoji, ko, en] = line.split('|');
    return P(emojiId(emoji), ko, en, { cat, emoji });
  });
}

// ───────────────────────── animated stickers (a shape that moves)

const ANIMS = [['spin', '회전', 'Spinning'], ['pulse', '두근', 'Pulsing'], ['bounce', '통통', 'Bouncing'], ['swing', '흔들', 'Swinging'], ['blink', '깜빡', 'Blinking'], ['float', '둥실', 'Floating']];
const GLYPHS = [['star', '별', 'star', '#facc15'], ['heart', '하트', 'heart', '#e5484d'], ['sparkle4', '반짝 별', 'sparkle', '#fde047'], ['check', '체크', 'check', '#22c55e'],
  ['cross', '엑스', 'cross', '#ef4444'], ['plus', '더하기', 'plus', '#3b82f6'], ['ring', '고리', 'ring', '#a855f7'], ['arrowRight', '화살표', 'arrow', '#f97316'],
  ['sym_sun8', '해', 'sun', '#f59e0b'], ['sym_moonL', '달', 'moon', '#fde68a'], ['sym_bolt1', '번개', 'lightning', '#facc15'], ['sym_note1', '음표', 'note', '#ec4899'],
  ['sym_flower6', '꽃', 'flower', '#f472b6'], ['diamond', '마름모', 'diamond', '#06b6d4']];

function animatedStickers() {
  const out = [];
  for (const [glyph, gko, gen, color] of GLYPHS) {
    for (const [anim, ako, aen] of ANIMS) out.push(P(`anim_${anim}_${glyph.replace(/^sym_/, '')}`, `${gko} ${ako}`, `${aen} ${gen}`, { cat: 'animated', anim, glyph, color }));
  }
  return out;
}

// ───────────────────────── every category ends on a full row of six

export const ROW = 6;

/** Cuts each category's generated items so that it, with its first items, fills whole rows. */
function fitRows(items, base) {
  const counts = {};
  for (const cat of Object.values(BASE_CATEGORY)) if (base.has(cat)) counts[cat] = (counts[cat] ?? 0) + 1;
  const byCat = new Map();
  for (const item of items) {
    if (!byCat.has(item.cat)) byCat.set(item.cat, []);
    byCat.get(item.cat).push(item);
  }
  const out = [];
  for (const [cat, list] of byCat) {
    const first = counts[cat] ?? 0;
    const total = Math.floor((first + list.length) / ROW) * ROW;
    out.push(...list.slice(0, total - first));
  }
  return out;
}

const SHAPE_CAT_IDS = new Set(SHAPE_CATEGORIES.map((c) => c.id));
const STICKER_CAT_IDS = new Set(STICKER_CATEGORIES.map((c) => c.id));

export const MORE_SHAPES = fitRows([...basicShapes(), ...polygonShapes(), ...arrowShapes(), ...calloutShapes(), ...frameShapes(), ...symbolShapes()], SHAPE_CAT_IDS);
export const MORE_STICKERS = fitRows([
  ...emojiStickers(SMILEYS, 'smileys'), ...emojiStickers(NATURE, 'nature'), ...emojiStickers(FOOD, 'food'), ...emojiStickers(TRAVEL, 'travel'),
  ...emojiStickers(OBJECTS, 'objects'), ...emojiStickers(SIGNS, 'signs'), ...animatedStickers(),
], STICKER_CAT_IDS);

/** id → generated shape or sticker (what the renderer reads). */
export const MORE_SHAPE_BY_ID = new Map(MORE_SHAPES.map((s) => [s.id, s]));
export const MORE_STICKER_BY_ID = new Map(MORE_STICKERS.map((s) => [s.id, s]));

/** The items of `list` (shapes or stickers) in their categories, in order. */
export function graphicGroups(list, categories) {
  const groups = categories.map((c) => ({ ...c, items: [] }));
  const byId = new Map(groups.map((g) => [g.id, g]));
  for (const item of list) byId.get(item.cat ?? BASE_CATEGORY[item.id])?.items.push(item);
  return groups;
}
