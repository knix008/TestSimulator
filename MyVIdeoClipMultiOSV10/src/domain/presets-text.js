// The text style library: six categories (titles, subtitles, lower thirds, social, decorative,
// quotes and handwriting), each a list of looks × colours. Every look is plain data for the text
// model (render/textdraw.js draws it). The first styles of each category are the original ones,
// whose ids projects, samples and templates already use. Names are [Korean, English]. Pure.

const P = (id, ko, en, extra = {}) => ({ id, ko, en, ...extra });

/** How many styles each category holds: a multiple of 6 so the panel's rows are always full. */
export const TEXT_CATEGORY_SIZE = 102;

export const TEXT_CATEGORIES = [
  P('titles', '제목', 'Titles', { icon: 'textTitle' }),
  P('subtitles', '부제·자막', 'Subtitles & captions', { icon: 'textSubtitle' }),
  P('lowerThirds', '하단 자막·이름표', 'Lower thirds & name tags', { icon: 'textLowerThird' }),
  P('social', '소셜·행동 유도', 'Social & call to action', { icon: 'share' }),
  P('decorative', '장식', 'Decorative', { icon: 'sparkles' }),
  P('quotes', '인용·손글씨', 'Quotes & handwriting', { icon: 'quoteTool' }),
];
export const TEXT_CATEGORY_IDS = TEXT_CATEGORIES.map((c) => c.id);

/** The category of each original style. */
const ORIGINAL_CATEGORY = {
  plain: 'titles', bold: 'titles', kinetic: 'titles', cinema: 'titles', countdown: 'titles', minimal: 'titles',
  subtitle: 'subtitles', caption: 'subtitles', typewriter: 'subtitles',
  lowerThird: 'lowerThirds', banner: 'lowerThirds', tag: 'lowerThirds',
  social: 'social', callout: 'social',
  outline: 'decorative', neon: 'decorative', glow: 'decorative', retro: 'decorative',
  quote: 'quotes', handwritten: 'quotes',
};

/** Text fields a style may add beyond the basic model; a new style clears the ones it does not set. */
export const TEXT_EXTRA_KEYS = ['gradient', 'stroke2', 'stroke2Width', 'boxStroke', 'boxStrokeWidth', 'shadowX', 'shadowY', 'shadowBlur', 'depth', 'depthColor'];

// The font families offered in the text editor (presets.js FONTS), so the editor shows the right one.
const SANS = '"Segoe UI", "Noto Sans KR", sans-serif';
const SERIF = 'Georgia, "Times New Roman", serif';
const MONO = '"Courier New", monospace';
const IMPACT = 'Impact, "Arial Black", sans-serif';
const SCRIPT = '"Segoe Script", "Comic Sans MS", cursive';
const MYUNGJO = '"Batang", "AppleMyungjo", serif';

// Colours: main (the text or the box), deep (a dark partner), light (a pale partner), ink (text on a main box).
const C = (id, ko, en, main, deep, light, ink) => ({ id, ko, en, main, deep, light, ink });
const COLOURS = {
  white: C('White', '흰색', 'White', '#ffffff', '#1e293b', '#cbd5e1', '#111827'),
  yellow: C('Yellow', '노랑', 'Yellow', '#ffd60a', '#3a2e00', '#fff3a3', '#111111'),
  orange: C('Orange', '주황', 'Orange', '#ff8a1f', '#5a2306', '#ffd2a8', '#1c0a00'),
  red: C('Red', '빨강', 'Red', '#ff3b47', '#4c0510', '#ffb3b8', '#ffffff'),
  pink: C('Pink', '분홍', 'Pink', '#ff5fb0', '#4f0a33', '#ffd0e8', '#ffffff'),
  purple: C('Purple', '보라', 'Purple', '#a35cff', '#22084a', '#e2ccff', '#ffffff'),
  blue: C('Blue', '파랑', 'Blue', '#2f7bff', '#071b45', '#bcd6ff', '#ffffff'),
  sky: C('Sky', '하늘', 'Sky blue', '#3cc8ff', '#062c40', '#c9f0ff', '#062c40'),
  mint: C('Mint', '민트', 'Mint', '#2ee6c0', '#053b33', '#c4fff1', '#053b33'),
  green: C('Green', '초록', 'Green', '#2ecc5b', '#062b14', '#c2f5d1', '#ffffff'),
  gold: C('Gold', '금색', 'Gold', '#f2c14e', '#3d2a00', '#fff0c2', '#2b1d00'),
  cream: C('Cream', '크림', 'Cream', '#f6e7c8', '#3b2f2f', '#fffaf0', '#3b2f2f'),
  black: C('Black', '검정', 'Black', '#16181d', '#000000', '#9ca3af', '#ffffff'),
};
const pick = (...keys) => keys.map((k) => COLOURS[k]);

// A look: [id, ko, en, (colour) => { text, transform?, animIn?, animOut? }].
const L = (id, ko, en, make) => ({ id, ko, en, make });

const LOWER = { x: 0.3, y: 0.82 };
const lower = (extra = {}) => ({ align: 'left', width: 0.5, ...extra });

const LOOKS = {
  titles: {
    colours: pick('white', 'yellow', 'red', 'sky', 'purple', 'gold'),
    looks: [
      L('Heavy', '굵은 제목', 'Heavy title', (c) => ({ text: { size: 150, weight: 900, color: c.main, upper: true, letterSpacing: 2, shadow: true }, animIn: 'pop' })),
      L('Serif', '세리프 제목', 'Serif title', (c) => ({ text: { size: 120, weight: 400, font: SERIF, color: c.main, letterSpacing: 4, shadow: true }, animIn: 'fade' })),
      L('Wide', '넓은 자간 제목', 'Wide-spaced title', (c) => ({ text: { size: 80, weight: 300, color: c.main, upper: true, letterSpacing: 18, shadow: false }, animIn: 'blur' })),
      L('Impact', '임팩트 제목', 'Poster title', (c) => ({ text: { size: 160, weight: 400, font: IMPACT, color: c.main, upper: true, stroke: c.deep, strokeWidth: 3, shadow: true }, animIn: 'zoomIn' })),
      L('Drop', '그림자 제목', 'Drop-shadow title', (c) => ({ text: { size: 140, weight: 900, color: c.main, shadow: true, shadowColor: c.deep, shadowBlur: 0, shadowX: 0.05, shadowY: 0.06 }, animIn: 'slideUp' })),
      L('Gradient', '그라데이션 제목', 'Gradient title', (c) => ({ text: { size: 140, weight: 900, color: c.light, gradient: c.main, shadow: true }, animIn: 'zoomIn' })),
      L('Double', '이중 외곽선 제목', 'Double-outline title', (c) => ({ text: { size: 140, weight: 900, color: '#ffffff', stroke: c.main, strokeWidth: 5, stroke2: c.deep, stroke2Width: 4, shadow: false, upper: true }, animIn: 'pop' })),
      L('Boxed', '상자 제목', 'Boxed title', (c) => ({ text: { size: 110, weight: 800, color: c.ink, box: c.main, boxPadding: 0.35, boxRadius: 0.08, shadow: false, upper: true }, animIn: 'wipe' })),
      L('Framed', '테두리 제목', 'Framed title', (c) => ({ text: { size: 110, weight: 700, color: c.main, box: 'rgba(0,0,0,0.35)', boxStroke: c.main, boxStrokeWidth: 2.5, boxPadding: 0.45, boxRadius: 0.05, shadow: false, letterSpacing: 4, upper: true }, animIn: 'fade' })),
      L('Slanted', '기울임 제목', 'Slanted title', (c) => ({ text: { size: 140, weight: 900, italic: true, color: c.main, shadow: true, upper: true }, animIn: 'slideRight', animOut: 'slideLeft' })),
      L('Tech', '기술 제목', 'Tech title', (c) => ({ text: { size: 100, weight: 700, font: MONO, color: c.main, letterSpacing: 4, shadow: true, shadowColor: c.main }, animIn: 'typewriter' })),
      L('Stacked', '입체 제목', '3D title', (c) => ({ text: { size: 150, weight: 900, color: c.main, depth: 0.06, depthColor: c.deep, shadow: false, upper: true }, animIn: 'drop' })),
      L('Cinematic', '시네마 제목', 'Cinematic title', (c) => ({ text: { size: 110, weight: 400, font: MYUNGJO, color: c.main, letterSpacing: 10, upper: true, shadow: true }, animIn: 'fade', animOut: 'fade' })),
      L('Pop', '팝 제목', 'Pop title', (c) => ({ text: { size: 160, weight: 900, color: c.main, stroke: '#111111', strokeWidth: 6, shadow: false }, animIn: 'bounce', animOut: 'zoomOut' })),
      L('Underlined', '밑줄 제목', 'Underlined title', (c) => ({ text: { size: 120, weight: 800, color: c.main, underline: true, shadow: true }, animIn: 'wipe' })),
      L('Glowing', '빛 제목', 'Glowing title', (c) => ({ text: { size: 130, weight: 800, color: '#ffffff', shadow: true, shadowColor: c.main, shadowBlur: 0.4, shadowY: 0 }, animIn: 'blur' })),
    ],
  },
  subtitles: {
    colours: pick('white', 'yellow', 'mint', 'pink', 'orange', 'sky'),
    looks: [
      L('Clean', '깔끔한 부제', 'Clean subtitle', (c) => ({ text: { size: 64, weight: 500, color: c.main, shadow: true } })),
      L('Glass', '반투명 자막', 'Translucent caption', (c) => ({ text: { size: 56, weight: 600, color: c.main, box: '#000000', boxOpacity: 0.6, boxPadding: 0.35, boxRadius: 0.15, shadow: false }, transform: { y: 0.88 } })),
      L('Solid', '색 상자 자막', 'Colour-box caption', (c) => ({ text: { size: 56, weight: 700, color: c.ink, box: c.main, boxPadding: 0.35, boxRadius: 0.12, shadow: false }, transform: { y: 0.88 } })),
      L('Outlined', '외곽선 자막', 'Outlined caption', (c) => ({ text: { size: 60, weight: 800, color: c.main, stroke: '#000000', strokeWidth: 6, shadow: false }, transform: { y: 0.86 } })),
      L('Marker', '형광펜 자막', 'Highlighter caption', (c) => ({ text: { size: 56, weight: 700, color: '#111111', box: c.main, boxPadding: 0.18, boxRadius: 0.04, shadow: false }, transform: { y: 0.86 }, animIn: 'wipe' })),
      L('Pill', '알약 자막', 'Pill caption', (c) => ({ text: { size: 52, weight: 600, color: '#ffffff', box: c.deep, boxOpacity: 0.85, boxPadding: 0.4, boxRadius: 0.6, shadow: false }, transform: { y: 0.88 } })),
      L('Serif', '세리프 부제', 'Serif subtitle', (c) => ({ text: { size: 64, weight: 400, italic: true, font: SERIF, color: c.main, shadow: true } })),
      L('Typed', '타자기 자막', 'Typed caption', (c) => ({ text: { size: 56, weight: 500, font: MONO, color: c.main, box: '#000000', boxOpacity: 0.5, boxPadding: 0.3, boxRadius: 0.05, shadow: false }, transform: { y: 0.86 }, animIn: 'typewriter' })),
      L('Spaced', '자간 부제', 'Spaced subtitle', (c) => ({ text: { size: 48, weight: 400, color: c.main, upper: true, letterSpacing: 8, shadow: true }, animIn: 'blur' })),
      L('Karaoke', '노래방 자막', 'Karaoke caption', (c) => ({ text: { size: 66, weight: 800, color: '#ffffff', stroke: c.main, strokeWidth: 4, stroke2: '#000000', stroke2Width: 3, shadow: false }, transform: { y: 0.86 }, animIn: 'wipe' })),
      L('Top', '위쪽 자막', 'Top caption', (c) => ({ text: { size: 54, weight: 600, color: c.main, box: '#000000', boxOpacity: 0.55, boxPadding: 0.35, boxRadius: 0.15, shadow: false }, transform: { y: 0.12 }, animIn: 'slideDown', animOut: 'fade' })),
      L('Framed', '테두리 자막', 'Framed caption', (c) => ({ text: { size: 54, weight: 600, color: '#ffffff', box: '#000000', boxOpacity: 0.45, boxStroke: c.main, boxStrokeWidth: 2, boxPadding: 0.4, boxRadius: 0.2, shadow: false }, transform: { y: 0.86 } })),
      L('Drop', '그림자 자막', 'Drop-shadow caption', (c) => ({ text: { size: 60, weight: 800, color: c.main, shadow: true, shadowColor: '#000000', shadowBlur: 0, shadowX: 0.04, shadowY: 0.06 }, transform: { y: 0.86 } })),
      L('Small', '작은 부제', 'Small subtitle', (c) => ({ text: { size: 42, weight: 300, color: c.main, letterSpacing: 2, shadow: true } })),
      L('Double', '이중 외곽선 자막', 'Double-outline caption', (c) => ({ text: { size: 60, weight: 900, color: c.main, stroke: '#ffffff', strokeWidth: 3, stroke2: '#000000', stroke2Width: 4, shadow: false }, transform: { y: 0.86 } })),
      L('Gradient', '그라데이션 부제', 'Gradient subtitle', (c) => ({ text: { size: 66, weight: 800, color: '#ffffff', gradient: c.main, shadow: true } })),
      L('News', '뉴스 자막', 'News caption', (c) => ({ text: { size: 50, weight: 800, color: c.ink, box: c.main, boxPadding: 0.3, boxRadius: 0, upper: true, shadow: false }, transform: { y: 0.9 }, animIn: 'slideRight', animOut: 'slideLeft' })),
    ],
  },
  lowerThirds: {
    colours: pick('blue', 'red', 'green', 'purple', 'orange', 'black'),
    looks: [
      L('Card', '카드 이름표', 'Name card', (c) => ({ text: lower({ size: 56, weight: 700, color: c.main === '#16181d' ? '#111111' : c.main, box: '#ffffff', boxPadding: 0.5, boxRadius: 0.15, shadow: false }), transform: LOWER, animIn: 'slideRight', animOut: 'slideLeft' })),
      L('Bar', '색 막대', 'Colour bar', (c) => ({ text: lower({ size: 56, weight: 700, color: c.ink, box: c.main, boxPadding: 0.45, boxRadius: 0.06, shadow: false }), transform: LOWER, animIn: 'wipe', animOut: 'fade' })),
      L('Outlined', '테두리 하단 바', 'Outlined bar', (c) => ({ text: lower({ size: 54, weight: 700, color: '#ffffff', box: '#000000', boxOpacity: 0.55, boxStroke: c.main === '#16181d' ? '#ffffff' : c.main, boxStrokeWidth: 2.5, boxPadding: 0.45, boxRadius: 0.1, shadow: false }), transform: LOWER, animIn: 'slideRight' })),
      L('Pill', '알약 이름표', 'Pill name tag', (c) => ({ text: lower({ size: 50, weight: 700, color: c.ink, box: c.main, boxPadding: 0.45, boxRadius: 0.6, shadow: false }), transform: LOWER, animIn: 'pop' })),
      L('Square', '각진 이름표', 'Square tag', (c) => ({ text: lower({ size: 46, weight: 800, color: c.ink, box: c.main, boxPadding: 0.4, boxRadius: 0, upper: true, letterSpacing: 4, shadow: false }), transform: LOWER, animIn: 'slideUp' })),
      L('Glass', '유리 이름표', 'Glass tag', (c) => ({ text: lower({ size: 52, weight: 600, color: '#ffffff', box: c.main, boxOpacity: 0.45, boxPadding: 0.45, boxRadius: 0.25, shadow: true }), transform: LOWER, animIn: 'blur' })),
      L('Underline', '밑줄 이름', 'Underlined name', (c) => ({ text: lower({ size: 58, weight: 800, color: c.main === '#16181d' ? '#ffffff' : c.light, underline: true, shadow: true }), transform: LOWER, animIn: 'wipe' })),
      L('Serif', '세리프 이름표', 'Serif name tag', (c) => ({ text: lower({ size: 58, weight: 400, font: SERIF, color: '#ffffff', box: c.main, boxOpacity: 0.85, boxPadding: 0.4, boxRadius: 0.05, shadow: false }), transform: LOWER, animIn: 'fade' })),
      L('Raised', '입체 이름', 'Raised name', (c) => ({ text: lower({ size: 64, weight: 900, color: '#ffffff', upper: true, shadow: true, shadowColor: c.main === '#16181d' ? '#000000' : c.main, shadowBlur: 0, shadowX: 0.05, shadowY: 0.05 }), transform: LOWER, animIn: 'slideUp' })),
      L('News', '뉴스 하단 바', 'News bar', (c) => ({ text: lower({ size: 52, weight: 900, color: c.ink, box: c.main, boxPadding: 0.35, boxRadius: 0, upper: true, width: 0.8, shadow: false }), transform: { x: 0.45, y: 0.86 }, animIn: 'slideRight', animOut: 'slideLeft' })),
      L('Right', '오른쪽 이름표', 'Right name tag', (c) => ({ text: { size: 54, weight: 700, color: c.ink, box: c.main, boxPadding: 0.45, boxRadius: 0.15, align: 'right', width: 0.5, shadow: false }, transform: { x: 0.7, y: 0.82 }, animIn: 'slideLeft', animOut: 'slideRight' })),
      L('Corner', '왼쪽 위 라벨', 'Top-left label', (c) => ({ text: lower({ size: 44, weight: 700, color: c.ink, box: c.main, boxPadding: 0.4, boxRadius: 0.2, width: 0.4, shadow: false }), transform: { x: 0.24, y: 0.1 }, animIn: 'slideDown' })),
      L('Code', '코드 라벨', 'Code label', (c) => ({ text: lower({ size: 46, weight: 600, font: MONO, color: c.main === '#16181d' ? '#e5e7eb' : c.light, box: '#0b0f17', boxOpacity: 0.85, boxPadding: 0.4, boxRadius: 0.1, shadow: false }), transform: LOWER, animIn: 'typewriter' })),
      L('Place', '장소 표시', 'Place label', (c) => ({ text: lower({ size: 52, weight: 600, italic: true, color: '#ffffff', box: c.main, boxOpacity: 0.7, boxPadding: 0.4, boxRadius: 0.5, shadow: false }), transform: LOWER, animIn: 'fade' })),
      L('Outline', '외곽선 이름', 'Outlined name', (c) => ({ text: lower({ size: 64, weight: 900, color: '#ffffff', stroke: c.main === '#16181d' ? '#000000' : c.main, strokeWidth: 5, shadow: false }), transform: LOWER, animIn: 'pop' })),
      L('Neon', '네온 하단 바', 'Neon bar', (c) => ({ text: lower({ size: 54, weight: 700, color: c.light, box: '#05060a', boxOpacity: 0.85, boxStroke: c.main === '#16181d' ? '#9ca3af' : c.main, boxStrokeWidth: 2, boxPadding: 0.45, boxRadius: 0.3, shadow: true, shadowColor: c.main === '#16181d' ? '#ffffff' : c.main }), transform: LOWER, animIn: 'flicker' })),
      L('Gradient', '그라데이션 이름', 'Gradient name', (c) => ({ text: lower({ size: 62, weight: 900, color: '#ffffff', gradient: c.main === '#16181d' ? '#9ca3af' : c.main, shadow: true }), transform: LOWER, animIn: 'slideRight' })),
    ],
  },
  social: {
    colours: pick('red', 'pink', 'yellow', 'blue', 'green', 'purple'),
    looks: [
      L('Punch', '소셜 강조', 'Social punch', (c) => ({ text: { size: 96, weight: 900, color: c.main, stroke: '#000000', strokeWidth: 8, shadow: false }, animIn: 'pop' })),
      L('Subscribe', '구독 버튼 글', 'Subscribe pill', (c) => ({ text: { size: 60, weight: 800, color: c.ink, box: c.main, boxPadding: 0.45, boxRadius: 0.6, upper: true, shadow: false }, transform: { y: 0.82 }, animIn: 'bounce' })),
      L('Hashtag', '해시태그', 'Hashtag', (c) => ({ text: { size: 64, weight: 800, color: c.main, box: '#ffffff', boxPadding: 0.4, boxRadius: 0.5, shadow: false }, animIn: 'pop' })),
      L('Sticker', '스티커 글', 'Sticker text', (c) => ({ text: { size: 80, weight: 900, color: c.main, box: '#ffffff', boxPadding: 0.3, boxRadius: 0.2, stroke: '#ffffff', strokeWidth: 2, shadow: true, upper: true }, transform: { rotation: -6 }, animIn: 'pop' })),
      L('Big', '큰 외곽선', 'Big outline', (c) => ({ text: { size: 150, weight: 900, color: '#ffffff', stroke: c.main, strokeWidth: 7, shadow: false, upper: true }, animIn: 'zoomIn' })),
      L('Action', '행동 버튼', 'Call to action', (c) => ({ text: { size: 64, weight: 800, color: c.ink, box: c.main, boxPadding: 0.5, boxRadius: 0.25, shadow: true }, transform: { y: 0.75 }, animIn: 'bounce' })),
      L('Swipe', '위로 밀기', 'Swipe up', (c) => ({ text: { size: 56, weight: 700, color: '#ffffff', upper: true, letterSpacing: 6, shadow: true, shadowColor: c.main }, transform: { y: 0.86 }, animIn: 'slideUp' })),
      L('Comment', '댓글 풍선', 'Comment bubble', (c) => ({ text: { size: 56, weight: 600, color: '#111111', box: '#ffffff', boxStroke: c.main, boxStrokeWidth: 3, boxPadding: 0.45, boxRadius: 0.4, shadow: true }, animIn: 'pop' })),
      L('Trending', '인기 강조', 'Trending', (c) => ({ text: { size: 120, weight: 900, color: c.main, upper: true, shadow: true, shadowColor: '#000000', shadowBlur: 0, shadowX: 0.06, shadowY: 0.06 }, animIn: 'drop' })),
      L('Price', '가격표', 'Price tag', (c) => ({ text: { size: 120, weight: 900, color: c.ink, box: c.main, boxPadding: 0.3, boxRadius: 0.15, shadow: true }, animIn: 'zoomIn' })),
      L('Number', '숫자 강조', 'Big number', (c) => ({ text: { size: 220, weight: 900, color: c.main, stroke: '#ffffff', strokeWidth: 4, shadow: true }, animIn: 'zoomIn', animOut: 'zoomOut' })),
      L('Glitch', '이중 외곽선 강조', 'Double-outline punch', (c) => ({ text: { size: 110, weight: 900, color: '#ffffff', stroke: c.main, strokeWidth: 5, stroke2: '#00e5ff', stroke2Width: 3, shadow: false, upper: true }, animIn: 'flicker' })),
      L('Hype', '그라데이션 강조', 'Gradient punch', (c) => ({ text: { size: 120, weight: 900, color: '#ffffff', gradient: c.main, stroke: '#000000', strokeWidth: 4, shadow: false, upper: true }, animIn: 'pop' })),
      L('Badge', '작은 딱지', 'Small badge', (c) => ({ text: { size: 40, weight: 800, color: c.ink, box: c.main, boxPadding: 0.4, boxRadius: 0.3, upper: true, letterSpacing: 3, shadow: false }, transform: { x: 0.85, y: 0.12 }, animIn: 'pop' })),
      L('Live', '라이브 표시', 'Live badge', (c) => ({ text: { size: 46, weight: 900, color: '#ffffff', box: c.main, boxPadding: 0.35, boxRadius: 0.12, upper: true, letterSpacing: 4, shadow: false }, transform: { x: 0.12, y: 0.1 }, animIn: 'flicker' })),
      L('Tilted', '기울어진 배너', 'Tilted banner', (c) => ({ text: { size: 80, weight: 900, color: c.ink, box: c.main, boxPadding: 0.35, boxRadius: 0.05, upper: true, shadow: true }, transform: { rotation: 5 }, animIn: 'slideLeft' })),
      L('Question', '질문 상자', 'Question box', (c) => ({ text: { size: 58, weight: 700, color: '#111111', box: '#ffffff', boxPadding: 0.6, boxRadius: 0.3, boxStroke: c.main, boxStrokeWidth: 5, shadow: true }, animIn: 'pop' })),
    ],
  },
  decorative: {
    colours: pick('pink', 'sky', 'gold', 'green', 'orange', 'purple'),
    looks: [
      L('Neon', '네온', 'Neon', (c) => ({ text: { size: 120, weight: 700, color: '#ffffff', stroke: c.main, strokeWidth: 3, shadow: true, shadowColor: c.main }, animIn: 'flicker' })),
      L('Glow', '빛나는 글자', 'Glow', (c) => ({ text: { size: 120, weight: 800, color: c.light, shadow: true, shadowColor: c.main, shadowBlur: 0.3, shadowY: 0 } })),
      L('Hollow', '외곽선만', 'Hollow', (c) => ({ text: { size: 140, weight: 900, color: 'rgba(0,0,0,0)', stroke: c.main, strokeWidth: 5, shadow: false, upper: true } })),
      L('HollowDouble', '이중 외곽선만', 'Double hollow', (c) => ({ text: { size: 140, weight: 900, color: 'rgba(0,0,0,0)', stroke: '#ffffff', strokeWidth: 3, stroke2: c.main, stroke2Width: 4, shadow: false, upper: true } })),
      L('Retro', '레트로', 'Retro', (c) => ({ text: { size: 130, weight: 900, color: c.main, stroke: c.deep, strokeWidth: 6, shadow: true, shadowColor: '#3b0a68', upper: true } })),
      L('Extruded', '입체 3D', '3D block', (c) => ({ text: { size: 140, weight: 900, color: c.main, depth: 0.08, depthColor: c.deep, shadow: true, upper: true }, animIn: 'drop' })),
      L('Long', '긴 그림자', 'Long shadow', (c) => ({ text: { size: 130, weight: 900, color: '#ffffff', depth: 0.12, depthColor: c.main, shadow: false, upper: true }, animIn: 'slideUp' })),
      L('Metal', '금속 광택', 'Shiny metal', (c) => ({ text: { size: 130, weight: 900, color: '#ffffff', gradient: c.main, stroke: c.deep, strokeWidth: 2, shadow: true, upper: true } })),
      L('Candy', '사탕 글자', 'Candy', (c) => ({ text: { size: 130, weight: 900, color: c.light, gradient: c.main, stroke: '#ffffff', strokeWidth: 5, shadow: true }, animIn: 'bounce' })),
      L('Comic', '만화 글자', 'Comic', (c) => ({ text: { size: 140, weight: 400, font: IMPACT, color: c.main, stroke: '#111111', strokeWidth: 5, shadow: true, shadowColor: '#111111', shadowBlur: 0, shadowX: 0.05, shadowY: 0.05, upper: true }, animIn: 'pop' })),
      L('Stamp', '도장', 'Stamp', (c) => ({ text: { size: 100, weight: 900, color: c.main, boxStroke: c.main, boxStrokeWidth: 4, boxPadding: 0.3, boxRadius: 0.1, upper: true, letterSpacing: 4, shadow: false }, transform: { rotation: -8 }, animIn: 'zoomOut' })),
      L('Dreamy', '몽환 글자', 'Dreamy', (c) => ({ text: { size: 110, weight: 300, italic: true, color: '#ffffff', gradient: c.main, letterSpacing: 8, shadow: true, shadowColor: c.main }, animIn: 'blur' })),
      L('Stencil', '스텐실', 'Stencil', (c) => ({ text: { size: 110, weight: 900, font: MONO, color: c.main, upper: true, letterSpacing: 10, shadow: false } })),
      L('TwoTone', '두 색 글자', 'Two-tone', (c) => ({ text: { size: 140, weight: 900, color: c.main, gradient: c.deep, shadow: false, stroke: '#ffffff', strokeWidth: 2, upper: true } })),
      L('Embossed', '양각', 'Embossed', (c) => ({ text: { size: 130, weight: 900, color: c.main, shadow: true, shadowColor: 'rgba(255,255,255,0.65)', shadowBlur: 0, shadowX: -0.02, shadowY: -0.02, stroke: c.deep, strokeWidth: 1.5 } })),
      L('Flicker', '깜박이는 네온', 'Flickering neon', (c) => ({ text: { size: 110, weight: 400, font: SCRIPT, color: '#ffffff', stroke: c.main, strokeWidth: 2.5, shadow: true, shadowColor: c.main, shadowBlur: 0.35, shadowY: 0 }, animIn: 'flicker' })),
      L('Badge', '휘장 글자', 'Emblem', (c) => ({ text: { size: 90, weight: 400, font: SERIF, color: c.light, box: c.deep, boxStroke: c.main, boxStrokeWidth: 3, boxPadding: 0.5, boxRadius: 0.5, upper: true, letterSpacing: 6, shadow: true } })),
    ],
  },
  quotes: {
    colours: pick('white', 'cream', 'pink', 'sky', 'gold', 'mint'),
    looks: [
      L('Serif', '인용', 'Quote', (c) => ({ text: { size: 70, weight: 400, italic: true, font: SERIF, color: c.main, shadow: true } })),
      L('Script', '손글씨', 'Handwriting', (c) => ({ text: { size: 110, weight: 400, font: SCRIPT, color: c.main, shadow: true } })),
      L('ScriptLine', '밑줄 손글씨', 'Underlined handwriting', (c) => ({ text: { size: 96, weight: 400, font: SCRIPT, color: c.main, underline: true, shadow: true }, animIn: 'wipe' })),
      L('Paper', '종이 인용', 'Paper quote', (c) => ({ text: { size: 60, weight: 400, italic: true, font: SERIF, color: '#3b2f2f', box: c.main === '#ffffff' ? '#fffaf0' : c.light, boxPadding: 0.6, boxRadius: 0.08, shadow: false }, animIn: 'fade' })),
      L('Bold', '큰 인용', 'Bold quote', (c) => ({ text: { size: 90, weight: 800, font: SERIF, color: c.main, shadow: true }, animIn: 'slideUp' })),
      L('Typed', '타자기 인용', 'Typed quote', (c) => ({ text: { size: 60, weight: 400, font: MONO, color: c.main, shadow: false }, animIn: 'typewriter' })),
      L('Elegant', '우아한 문구', 'Elegant line', (c) => ({ text: { size: 56, weight: 400, font: SERIF, color: c.main, upper: true, letterSpacing: 10, shadow: false }, animIn: 'blur' })),
      L('Signature', '서명', 'Signature', (c) => ({ text: { size: 80, weight: 400, font: SCRIPT, color: c.main, align: 'right', width: 0.5, shadow: false }, transform: { x: 0.7, y: 0.75 }, animIn: 'wipe' })),
      L('Chalk', '분필 글씨', 'Chalk', (c) => ({ text: { size: 90, weight: 400, font: SCRIPT, color: c.light, shadow: true, shadowColor: 'rgba(255,255,255,0.5)', shadowBlur: 0.08, shadowY: 0 } })),
      L('Marker', '마커 글씨', 'Marker', (c) => ({ text: { size: 100, weight: 700, font: SCRIPT, color: c.main, stroke: '#1f1f1f', strokeWidth: 4, shadow: false }, animIn: 'pop' })),
      L('Note', '메모 카드', 'Note card', (c) => ({ text: { size: 64, weight: 400, font: SCRIPT, color: '#1f2937', box: '#ffffff', boxStroke: c.main, boxStrokeWidth: 3, boxPadding: 0.55, boxRadius: 0.12, shadow: true } })),
      L('Poem', '시 구절', 'Poem', (c) => ({ text: { size: 58, weight: 300, font: MYUNGJO, color: c.main, lineHeight: 1.7, letterSpacing: 2, shadow: true }, animIn: 'fade', animOut: 'fade' })),
      L('Sticky', '붙임 쪽지', 'Sticky note', (c) => ({ text: { size: 64, weight: 400, font: SCRIPT, color: '#2b2b2b', box: c.main === '#ffffff' ? '#fff59d' : c.light, boxPadding: 0.6, boxRadius: 0.02, shadow: true }, transform: { rotation: -3 }, animIn: 'drop' })),
      L('Calligraphy', '캘리그래피', 'Calligraphy', (c) => ({ text: { size: 120, weight: 400, font: SCRIPT, color: '#ffffff', gradient: c.main, shadow: true } })),
      L('Diary', '일기', 'Diary', (c) => ({ text: { size: 56, weight: 300, italic: true, font: MONO, color: c.main, lineHeight: 1.5, shadow: true }, animIn: 'typewriter' })),
      L('Framed', '테두리 인용', 'Framed quote', (c) => ({ text: { size: 64, weight: 400, italic: true, font: SERIF, color: c.main, boxStroke: c.main, boxStrokeWidth: 2, boxPadding: 0.6, boxRadius: 0.05, shadow: true } })),
      L('GlowScript', '빛나는 손글씨', 'Glowing handwriting', (c) => ({ text: { size: 110, weight: 400, font: SCRIPT, color: '#ffffff', shadow: true, shadowColor: c.main, shadowBlur: 0.35, shadowY: 0 }, animIn: 'blur' })),
    ],
  },
};

const PREFIX = { titles: 'title', subtitles: 'sub', lowerThirds: 'lower', social: 'social', decorative: 'deco', quotes: 'quote' };

/** The generated styles of one category (looks × colours), at most `count`. */
function generated(cat, count) {
  const { colours, looks } = LOOKS[cat];
  const out = [];
  for (const look of looks) {
    for (const c of colours) {
      if (out.length >= count) return out;
      const made = look.make(c);
      out.push(P(`${PREFIX[cat]}${look.id}${c.id}`, `${look.ko} · ${c.ko}`, `${look.en} · ${c.en}`, { cat, ...made }));
    }
  }
  return out;
}

/** The whole library: the original styles first in their categories, then the generated ones; every category has TEXT_CATEGORY_SIZE. */
export function withTextCategories(base) {
  const out = [];
  for (const cat of TEXT_CATEGORY_IDS) {
    const originals = base.filter((s) => (ORIGINAL_CATEGORY[s.id] ?? 'titles') === cat).map((s) => ({ ...s, cat }));
    out.push(...originals, ...generated(cat, TEXT_CATEGORY_SIZE - originals.length));
  }
  return out;
}
