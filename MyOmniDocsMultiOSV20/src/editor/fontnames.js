// Fonts by the names documents give them. A system lists many Korean fonts under an English family
// without their weight, so the name in a document ("HY헤드라인M") finds nothing; and a font that is
// not here at all is stood in for by one of its kind, with the letter widths it has itself where they
// are known, so that lines break where they did.

/** The document's name (lower case) → the families it is listed as, the likeliest first. */
const LISTED = {
  'hy헤드라인m': ['HYHeadLine Medium', 'HYHeadLine'], 'hy견고딕': ['HYGothic-Extra', 'HYGothic Extra'], 'hy중고딕': ['HYGothic Medium', 'HYGothic'], 'hy견명조': ['HYMyeongJo-Extra', 'HYMyeongJo Extra'],
  'hy신명조': ['HYSinMyeongJo Medium', 'HYSinMyeongJo'], 'hy그래픽m': ['HYGraphic Medium', 'HYGraphic'], 'hy엽서m': ['HYPost Medium', 'HYPost'], 'hy엽서l': ['HYPost Light', 'HYPost'],
  'hy얕은샘물m': ['HYShortSamul Medium', 'HYShortSamul'], 'hy목각파임b': ['HYPMokGak Bold', 'HYPMokGak'], 'hy궁서b': ['HYGungSo Bold', 'HYGungSo'],
  휴먼옛체: ['Yet R'], 휴먼모음t: ['MoeumT R'], 휴먼매직체: ['Magic R'], 휴먼편지체: ['Pyunji R'], 휴먼둥근헤드라인: ['Headline R'], 휴먼엑스포: ['Expo M'], 휴먼아미체: ['Ami R'],
  새굴림: ['New Gulim'], 한컴고딕: ['Hancom Gothic'], '한컴 고딕': ['Hancom Gothic'], 함초롬바탕: ['HCR Batang'], 함초롬돋움: ['HCR Dotum'], 한컴돋움: ['Haansoft Dotum'], 한컴바탕: ['Haansoft Batang'],
  '맑은 고딕': ['Malgun Gothic'], 굴림: ['Gulim'], 굴림체: ['GulimChe'], 돋움: ['Dotum'], 돋움체: ['DotumChe'], 바탕: ['Batang'], 바탕체: ['BatangChe'], 궁서: ['Gungsuh'], 궁서체: ['GungsuhChe'],
  나눔고딕: ['NanumGothic'], 나눔명조: ['NanumMyeongjo'],
};
/** The families a font of this name may be listed as (its own name not among them). */
export const listedAs = (name) => LISTED[String(name).trim().toLowerCase()] ?? [];

const KINDS = [
  [/헤드라인|견고딕|태고딕|headline/i, "'HYHeadLine Medium', 'Headline R', 'NanumGothic ExtraBold', 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif"],
  [/굴림|gulim/i, "Gulim, '굴림', 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif"],
  [/돋움|dotum/i, "Dotum, '돋움', 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif"],
  [/[가-힣]|^hy|gothic/i, "'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif"],
];
/** The fonts without serifs that stand in for a missing one ('' where its name says nothing). */
export const plainKind = (name) => KINDS.find(([re]) => re.test(name))?.[1] ?? '';

// Widths in thousandths of the size, from '!' on; 0: not known.
const ROUND = [203, 500, 656, 503, 750, 769, 289, 312, 312, 500, 500, 269, 500, 269, 312, 500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 269, 269, 500, 500, 500, 429, 777, 660, 601, 640, 679, 625, 582, 703, 679, 257, 394, 644, 578, 781, 691, 714, 574, 687, 652, 496, 625, 675, 664, 933, 710, 671, 597, 320, 312, 320, 363, 500, 324, 507, 542, 484, 507, 523, 390, 515, 554, 250, 265, 523, 250, 796, 550, 511, 539, 539, 402, 410, 339, 539, 539, 722, 488, 511, 453, 292, 203, 292, 500];
const BOOK = [0, 416, 833, 0, 0, 0, 0, 500, 500, 500, 833, 291, 833, 291, 333, 583, 583, 583, 583, 583, 583, 583, 583, 583, 583, 333, 0, 833, 833, 833, 500, 1000, 750, 666, 666, 708, 666, 625, 708, 0, 375, 0, 750, 625, 916, 750, 708, 625, 0, 666, 625, 750, 750, 708, 0, 0, 666, 0, 500, 0, 500, 0, 500, 0, 500, 541, 500, 541, 541, 375, 541, 541, 291, 291, 541, 291, 833, 541, 541, 541, 541, 416, 500, 375, 541, 541, 791, 583, 583, 458, 0, 0, 0, 791];
const WIDTHS = { 휴먼명조: ROUND, 한컴바탕: BOOK };
// (The old text faces of .hwp files: their figures are half as wide as a syllable.)
const some = (figure, signs) => Array.from({ length: 94 }, (_, i) => { const c = String.fromCharCode(i + 33); return /[0-9]/.test(c) ? figure : signs[c] ?? 0; });
const HALF = some(500, { '(': 392, ')': 375, '.': 244, '<': 727, '~': 500, A: 795, B: 708 });
// (Syllables a little narrower than their size; it also stands in for the other one where that is missing.)
const SLIM = some(552, { '(': 320, ')': 320, '.': 316, '<': 543, '>': 543, A: 707, B: 606 });
const FACES = [[/^(한양|신명 )/, HALF], [/^(함초롬바탕|KoPub(World)? ?바탕체)/, SLIM]];
/** How wide a letter of the font is (ems), where the font is not here and this is known; else 0. */
export function widthOf(name, letter) {
  const table = WIDTHS[name] ?? FACES.find(([re]) => re.test(name))?.[1];
  if (!table) return 0;
  if (/[가-힣]/.test(letter)) return table === SLIM ? 0.97 : 1;
  return (table[letter.codePointAt(0) - 33] ?? 0) / 1000;
}
