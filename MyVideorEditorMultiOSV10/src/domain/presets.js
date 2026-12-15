// Everything the library offers, as data: filters (colour looks), effects, transitions, title styles,
// text animations, camera motions, picture-in-picture layouts, shapes and stickers, backgrounds,
// generated music and sound effects. Names are [Korean, English]. Pure.
import { withTextCategories } from './presets-text.js';
import { MORE_EFFECT_IDS, withEffects, withLooks, withTransitions } from './presets-looks.js';

import { EXTRA_BACKGROUNDS, EXTRA_OVERLAYS, FIRST_GRADIENT_NAMES, FIRST_SOLID_NAMES } from './presets-backgrounds.js';
import { MORE_SHAPES, MORE_STICKERS } from './presets-graphics.js';

const P = (id, ko, en, extra = {}) => ({ id, ko, en, ...extra });
export const nameOf = (item, language) => (item ? (language === 'en' ? item.en : item.ko) : '');

// ───────────────────────── filters (one look = colour adjustments, −100…100, plus optional tone)

export const FILTERS = withLooks([
  P('none', '없음', 'None', { adjust: {} }),
  P('vivid', '선명하게', 'Vivid', { adjust: { saturation: 35, contrast: 15 } }),
  P('warm', '따뜻하게', 'Warm', { adjust: { temperature: 35, saturation: 10 } }),
  P('cool', '차갑게', 'Cool', { adjust: { temperature: -35, tint: -5 } }),
  P('bw', '흑백', 'Black & white', { adjust: { saturation: -100, contrast: 10 } }),
  P('noir', '누아르', 'Noir', { adjust: { saturation: -100, contrast: 45, brightness: -10, vignette: 50 } }),
  P('sepia', '세피아', 'Sepia', { adjust: { saturation: -100 }, tone: [112, 66, 20], toneAmount: 0.55 }),
  P('vintage', '빈티지', 'Vintage', { adjust: { contrast: -15, saturation: -25, temperature: 20, fade: 35, vignette: 35, grain: 25 } }),
  P('retro', '레트로', 'Retro', { adjust: { saturation: -15, fade: 25, hue: -8 }, tone: [255, 170, 90], toneAmount: 0.18 }),
  P('film', '필름', 'Film', { adjust: { contrast: 10, fade: 15, grain: 35, temperature: 8 } }),
  P('cinematic', '시네마틱', 'Cinematic', { adjust: { contrast: 25, saturation: -10, shadows: -15 }, tone: [0, 120, 140], toneAmount: 0.12 }),
  P('tealOrange', '틸 & 오렌지', 'Teal & orange', { adjust: { contrast: 20, saturation: 15 }, split: { shadows: [0, 110, 130], highlights: [255, 150, 60] } }),
  P('dramatic', '드라마틱', 'Dramatic', { adjust: { contrast: 50, saturation: -20, vignette: 45, shadows: -20 } }),
  P('bright', '밝게', 'Bright', { adjust: { exposure: 25, highlights: -10, shadows: 20 } }),
  P('moody', '무드', 'Moody', { adjust: { exposure: -15, saturation: -25, contrast: 15, temperature: -10 } }),
  P('pastel', '파스텔', 'Pastel', { adjust: { contrast: -25, saturation: -10, fade: 30, brightness: 10 } }),
  P('summer', '여름', 'Summer', { adjust: { saturation: 25, temperature: 20, exposure: 10 } }),
  P('winter', '겨울', 'Winter', { adjust: { saturation: -20, temperature: -30, brightness: 8 } }),
  P('autumn', '가을', 'Autumn', { adjust: { temperature: 30, hue: -6, saturation: 15, contrast: 10 } }),
  P('forest', '숲', 'Forest', { adjust: { tint: -25, saturation: 10, contrast: 10 } }),
  P('rose', '로즈', 'Rose', { adjust: { tint: 30, temperature: 10 } }),
  P('cyber', '사이버', 'Cyber', { adjust: { contrast: 30, saturation: 40, hue: 20, tint: 25 } }),
  P('faded', '바랜 색', 'Faded', { adjust: { fade: 45, contrast: -20, saturation: -30 } }),
  P('chrome', '크롬', 'Chrome', { adjust: { contrast: 35, saturation: 25, highlights: 10 } }),
  P('dream', '몽환', 'Dreamy', { adjust: { brightness: 12, contrast: -20, fade: 20, saturation: 10 }, glow: 0.4 }),
  P('night', '야간', 'Night vision', { adjust: { saturation: -100, contrast: 30, grain: 40 }, tone: [40, 255, 90], toneAmount: 0.6 }),
  P('infrared', '적외선', 'Infrared', { adjust: { hue: 160, saturation: 30, contrast: 15 } }),
  P('comic', '만화', 'Comic', { adjust: { contrast: 60, saturation: 60 }, posterize: 6 }),
]);
export const FILTER_IDS = FILTERS.map((f) => f.id);
const FILTER_INDEX = new Map(FILTERS.map((f) => [f.id, f]));
export const filterById = (id) => FILTER_INDEX.get(id) ?? FILTERS[0];

// ───────────────────────── effects (stack on a clip, each with an amount 0…1)

export const EFFECTS = withEffects([
  P('blur', '흐림', 'Blur', { icon: 'fxBlur', def: 0.4 }),
  P('sharpen', '선명', 'Sharpen', { icon: 'fxSharpen', def: 0.5 }),
  P('pixelate', '모자이크', 'Pixelate', { icon: 'fxPixelate', def: 0.4 }),
  P('glitch', '글리치', 'Glitch', { icon: 'fxGlitch', def: 0.5 }),
  P('rgbSplit', 'RGB 분리', 'RGB split', { icon: 'fxRgb', def: 0.4 }),
  P('vhs', 'VHS', 'VHS', { icon: 'fxVhs', def: 0.6 }),
  P('grain', '필름 입자', 'Film grain', { icon: 'fxGrain', def: 0.5 }),
  P('vignette', '비네트', 'Vignette', { icon: 'fxVignette', def: 0.5 }),
  P('glow', '빛 번짐', 'Glow', { icon: 'fxGlow', def: 0.5 }),
  P('invert', '반전', 'Invert', { icon: 'fxInvert', def: 1 }),
  P('posterize', '포스터', 'Posterize', { icon: 'fxPosterize', def: 0.5 }),
  P('edges', '윤곽선', 'Edges', { icon: 'fxEdges', def: 0.7 }),
  P('halftone', '망점', 'Halftone', { icon: 'fxHalftone', def: 0.5 }),
  P('mirror', '거울', 'Mirror', { icon: 'fxMirror', def: 1 }),
  P('kaleido', '만화경', 'Kaleidoscope', { icon: 'fxKaleido', def: 0.5 }),
  P('wave', '물결', 'Wave', { icon: 'fxWave', def: 0.4 }),
  P('fisheye', '어안', 'Fisheye', { icon: 'fxFisheye', def: 0.5 }),
  P('shake', '흔들림', 'Camera shake', { icon: 'fxShake', def: 0.4 }),
  P('pulse', '맥박 줌', 'Zoom pulse', { icon: 'fxPulse', def: 0.4 }),
  P('flicker', '깜박임', 'Flicker', { icon: 'fxFlicker', def: 0.4 }),
  P('scanlines', '주사선', 'Scan lines', { icon: 'fxScan', def: 0.5 }),
  P('duotone', '듀오톤', 'Duotone', { icon: 'fxDuotone', def: 1 }),
]);
/** Effects the shader draws (by number), and the ones that move the picture (drawn by the compositor). */
export const SHADER_EFFECTS = ['blur', 'sharpen', 'pixelate', 'glitch', 'rgbSplit', 'vhs', 'grain', 'vignette', 'glow', 'invert', 'posterize', 'edges', 'halftone', 'mirror', 'kaleido', 'wave', 'fisheye', 'flicker', 'scanlines', 'duotone'];
/** Effects with a shader of their own, run after the main one (render/effects-more.js). */
export const EXTRA_EFFECTS = MORE_EFFECT_IDS;
export const MOTION_EFFECTS = ['shake', 'pulse'];
export const effectById = (id) => EFFECTS.find((e) => e.id === id) ?? null;

// ───────────────────────── transitions (between two neighbouring clips on one track)

export const TRANSITIONS = withTransitions([
  P('crossfade', '교차 디졸브', 'Cross fade', { icon: 'trCross' }),
  P('fadeBlack', '검은색 페이드', 'Fade to black', { icon: 'trBlack' }),
  P('fadeWhite', '흰색 페이드', 'Fade to white', { icon: 'trWhite' }),
  P('wipeLeft', '왼쪽 닦기', 'Wipe left', { icon: 'trWipeL' }),
  P('wipeRight', '오른쪽 닦기', 'Wipe right', { icon: 'trWipeR' }),
  P('wipeUp', '위로 닦기', 'Wipe up', { icon: 'trWipeU' }),
  P('wipeDown', '아래로 닦기', 'Wipe down', { icon: 'trWipeD' }),
  P('slideLeft', '왼쪽 밀어내기', 'Slide left', { icon: 'trSlideL' }),
  P('slideRight', '오른쪽 밀어내기', 'Slide right', { icon: 'trSlideR' }),
  P('slideUp', '위로 밀어내기', 'Slide up', { icon: 'trSlideU' }),
  P('slideDown', '아래로 밀어내기', 'Slide down', { icon: 'trSlideD' }),
  P('coverLeft', '왼쪽 덮기', 'Cover left', { icon: 'trCover' }),
  P('zoomIn', '확대', 'Zoom in', { icon: 'trZoomIn' }),
  P('zoomOut', '축소', 'Zoom out', { icon: 'trZoomOut' }),
  P('circleOpen', '원 열기', 'Circle open', { icon: 'trCircle' }),
  P('circleClose', '원 닫기', 'Circle close', { icon: 'trCircleClose' }),
  P('diagonal', '대각선 닦기', 'Diagonal wipe', { icon: 'trDiagonal' }),
  P('barnDoor', '문 열기', 'Barn doors', { icon: 'trDoors' }),
  P('clock', '시계 닦기', 'Clock wipe', { icon: 'trClock' }),
  P('blur', '흐림 전환', 'Blur', { icon: 'trBlur' }),
  P('spin', '회전', 'Spin', { icon: 'trSpin' }),
  P('flash', '플래시', 'Flash', { icon: 'trFlash' }),
  P('glitch', '글리치 전환', 'Glitch', { icon: 'trGlitch' }),
  P('pixelate', '모자이크 전환', 'Pixelate', { icon: 'trPixel' }),
  P('blinds', '블라인드', 'Blinds', { icon: 'trBlinds' }),
  P('heart', '하트', 'Heart', { icon: 'trHeart' }),
  P('checker', '바둑판', 'Checkerboard', { icon: 'trChecker' }),
]);
export const TRANSITION_IDS = TRANSITIONS.map((tr) => tr.id);
const TRANSITION_INDEX = new Map(TRANSITIONS.map((tr) => [tr.id, tr]));
export const transitionById = (id) => TRANSITION_INDEX.get(id) ?? TRANSITIONS[0];

// ───────────────────────── text: title styles and animations

/** Title styles: what a new text gets (the text editor can change every field afterwards). The original
 * twenty come first; presets-text.js puts them in categories and adds the rest of the library. */
const BASE_TEXT_STYLES = [
  P('plain', '기본 제목', 'Plain title', { text: { size: 110, weight: 700, color: '#ffffff', shadow: true } }),
  P('bold', '굵은 제목', 'Bold title', { text: { size: 150, weight: 900, color: '#ffffff', shadow: true, upper: true, letterSpacing: 2 } }),
  P('subtitle', '부제', 'Subtitle', { text: { size: 64, weight: 500, color: '#f0f0f0', shadow: true } }),
  P('outline', '외곽선', 'Outline', { text: { size: 140, weight: 900, color: 'rgba(0,0,0,0)', stroke: '#ffffff', strokeWidth: 5, shadow: false, upper: true } }),
  P('banner', '배너', 'Banner', { text: { size: 84, weight: 800, color: '#ffffff', box: '#e5484d', boxPadding: 0.45, boxRadius: 0.1, shadow: false } }),
  P('lowerThird', '하단 자막 바', 'Lower third', { text: { size: 56, weight: 700, color: '#111111', box: '#ffffff', boxPadding: 0.5, boxRadius: 0.15, shadow: false, align: 'left', width: 0.5 }, transform: { x: 0.3, y: 0.82 } }),
  P('neon', '네온', 'Neon', { text: { size: 120, weight: 700, color: '#ffffff', stroke: '#ff3ecf', strokeWidth: 3, shadow: true, shadowColor: '#ff3ecf' } }),
  P('glow', '빛나는 글자', 'Glow', { text: { size: 120, weight: 800, color: '#fff7c2', shadow: true, shadowColor: '#ffbf00' } }),
  P('typewriter', '타자기', 'Typewriter', { text: { size: 72, weight: 500, font: '"Courier New", monospace', color: '#ffffff', shadow: false }, animIn: 'typewriter' }),
  P('quote', '인용', 'Quote', { text: { size: 70, weight: 400, italic: true, color: '#ffffff', shadow: true, font: 'Georgia, serif' } }),
  P('tag', '태그', 'Tag', { text: { size: 52, weight: 800, color: '#ffffff', box: '#2563eb', boxPadding: 0.5, boxRadius: 0.5, shadow: false, upper: true } }),
  P('caption', '자막', 'Caption', { text: { size: 56, weight: 600, color: '#ffffff', box: '#000000', boxOpacity: 0.6, boxPadding: 0.35, boxRadius: 0.15, shadow: false }, transform: { y: 0.88 } }),
  P('kinetic', '키네틱', 'Kinetic', { text: { size: 160, weight: 900, color: '#ffde00', shadow: true, upper: true }, animIn: 'pop', animOut: 'zoomOut' }),
  P('minimal', '미니멀', 'Minimal', { text: { size: 60, weight: 300, color: '#ffffff', letterSpacing: 12, upper: true, shadow: false } }),
  P('handwritten', '손글씨', 'Handwritten', { text: { size: 110, weight: 400, font: '"Segoe Script", "Comic Sans MS", cursive', color: '#ffffff', shadow: true } }),
  P('retro', '레트로', 'Retro', { text: { size: 130, weight: 900, color: '#ffcc00', stroke: '#d2006e', strokeWidth: 6, shadow: true, shadowColor: '#3b0a68', upper: true } }),
  P('countdown', '카운트다운', 'Countdown', { text: { content: '3', size: 360, weight: 900, color: '#ffffff', shadow: true }, animIn: 'zoomIn' }),
  P('callout', '말풍선 글', 'Callout', { text: { size: 60, weight: 700, color: '#111111', box: '#ffde00', boxPadding: 0.5, boxRadius: 0.35, shadow: false } }),
  P('cinema', '영화 제목', 'Cinema title', { text: { size: 120, weight: 400, font: 'Georgia, "Times New Roman", serif', color: '#f3e3c3', letterSpacing: 8, upper: true, shadow: true }, animIn: 'fade', animOut: 'fade' }),
  P('social', '소셜 강조', 'Social', { text: { size: 90, weight: 900, color: '#ffffff', stroke: '#000000', strokeWidth: 8, shadow: false } }),
];
export const TEXT_STYLES = withTextCategories(BASE_TEXT_STYLES);
const TEXT_STYLE_MAP = new Map(TEXT_STYLES.map((s) => [s.id, s]));
export const textStyleById = (id) => TEXT_STYLE_MAP.get(id) ?? TEXT_STYLES[0];

export const ANIMATIONS = [
  P('none', '없음', 'None'),
  P('fade', '페이드', 'Fade'),
  P('slideUp', '위로 올라오기', 'Slide up'),
  P('slideDown', '아래로 내려오기', 'Slide down'),
  P('slideLeft', '왼쪽에서', 'From the left'),
  P('slideRight', '오른쪽에서', 'From the right'),
  P('zoomIn', '확대되며', 'Zoom in'),
  P('zoomOut', '축소되며', 'Zoom out'),
  P('pop', '튀어나오기', 'Pop'),
  P('bounce', '통통 튀기', 'Bounce'),
  P('drop', '떨어지기', 'Drop'),
  P('spin', '회전', 'Spin'),
  P('blur', '흐림 걷히기', 'Blur'),
  P('wipe', '닦아내기', 'Wipe'),
  P('typewriter', '타자기', 'Typewriter'),
  P('flicker', '깜박이며', 'Flicker'),
];
export const ANIMATION_IDS = ANIMATIONS.map((a) => a.id);

/** Slow camera moves over a whole clip (pictures and video). */
export const MOTIONS = [
  P('none', '없음', 'None'),
  P('zoomIn', '천천히 확대', 'Slow zoom in'),
  P('zoomOut', '천천히 축소', 'Slow zoom out'),
  P('panLeft', '왼쪽으로 이동', 'Pan left'),
  P('panRight', '오른쪽으로 이동', 'Pan right'),
  P('panUp', '위로 이동', 'Pan up'),
  P('panDown', '아래로 이동', 'Pan down'),
  P('kenBurns', '켄 번스', 'Zoom and pan'),
];

/** Picture-in-picture places: transform x, y (centre) and scale of the clip. */
export const LAYOUTS = [
  P('full', '전체 화면', 'Full frame', { transform: { x: 0.5, y: 0.5, scale: 1, fit: 'fill' }, icon: 'layoutFull' }),
  P('fit', '맞춤', 'Fit', { transform: { x: 0.5, y: 0.5, scale: 1, fit: 'fit' }, icon: 'layoutFit' }),
  P('topLeft', '왼쪽 위', 'Top left', { transform: { x: 0.2, y: 0.22, scale: 0.32 }, icon: 'layoutTL' }),
  P('topRight', '오른쪽 위', 'Top right', { transform: { x: 0.8, y: 0.22, scale: 0.32 }, icon: 'layoutTR' }),
  P('bottomLeft', '왼쪽 아래', 'Bottom left', { transform: { x: 0.2, y: 0.78, scale: 0.32 }, icon: 'layoutBL' }),
  P('bottomRight', '오른쪽 아래', 'Bottom right', { transform: { x: 0.8, y: 0.78, scale: 0.32 }, icon: 'layoutBR' }),
  P('leftHalf', '왼쪽 절반', 'Left half', { transform: { x: 0.25, y: 0.5, scale: 1, fit: 'fill' }, crop: { l: 0.25, r: 0.25 }, icon: 'layoutLeft' }),
  P('rightHalf', '오른쪽 절반', 'Right half', { transform: { x: 0.75, y: 0.5, scale: 1, fit: 'fill' }, crop: { l: 0.25, r: 0.25 }, icon: 'layoutRight' }),
];

// ───────────────────────── graphics: shapes and stickers (drawn by render/graphics.js)

const BASE_SHAPES = [
  P('rect', '사각형', 'Rectangle'), P('rounded', '둥근 사각형', 'Rounded box'), P('circle', '원', 'Circle'), P('ellipse', '타원', 'Ellipse'),
  P('triangle', '삼각형', 'Triangle'), P('diamond', '마름모', 'Diamond'), P('star', '별', 'Star'), P('heart', '하트', 'Heart'),
  P('arrowRight', '오른쪽 화살표', 'Arrow right'), P('arrowLeft', '왼쪽 화살표', 'Arrow left'), P('arrowUp', '위 화살표', 'Arrow up'), P('arrowDown', '아래 화살표', 'Arrow down'),
  P('line', '선', 'Line'), P('ring', '고리', 'Ring'), P('speech', '말풍선', 'Speech bubble'), P('thought', '생각 풍선', 'Thought bubble'),
  P('check', '체크', 'Check'), P('cross', '엑스', 'Cross'), P('plus', '더하기', 'Plus'), P('burst', '폭발', 'Burst'),
  P('hexagon', '육각형', 'Hexagon'), P('pentagon', '오각형', 'Pentagon'), P('banner', '띠', 'Ribbon'), P('frame', '틀', 'Frame'),
];
/** The first shapes, then the generated ones (presets-graphics.js; the panel shows them by category). */
export const SHAPES = [...BASE_SHAPES, ...MORE_SHAPES];
export const SHAPE_IDS = SHAPES.map((s) => s.id);

/** Stickers: ready-made animated graphics (id, name, what they draw). */
const BASE_STICKERS = [
  P('subscribe', '구독 버튼', 'Subscribe button'), P('like', '좋아요', 'Like'), P('bell', '알림 종', 'Bell'), P('arrowBounce', '통통 화살표', 'Bouncing arrow'),
  P('sparkle', '반짝이', 'Sparkles'), P('confetti', '색종이', 'Confetti'), P('hearts', '하트 날리기', 'Floating hearts'), P('fire', '불꽃', 'Fire'),
  P('starBurst', '별 터짐', 'Star burst'), P('circleDraw', '원 그리기', 'Circle draw'), P('underline', '밑줄 긋기', 'Underline'), P('new', 'NEW 딱지', 'NEW badge'),
  P('sale', '할인 딱지', 'Sale badge'), P('countdown', '카운트다운', 'Countdown'), P('progress', '진행 막대', 'Progress bar'), P('rec', '녹화 표시', 'REC dot'),
  P('loading', '로딩 원', 'Loading spinner'), P('pin', '위치 핀', 'Location pin'), P('emojiSmile', '웃음', 'Smile'), P('emojiLaugh', '폭소', 'Laugh'),
  P('emojiWow', '놀람', 'Wow'), P('emojiLove', '사랑', 'Love'), P('emojiCool', '멋짐', 'Cool'), P('emojiParty', '축하', 'Party'),
  P('emojiThumbs', '최고', 'Thumbs up'), P('emojiClap', '박수', 'Clap'), P('emojiFire', '핫', 'Hot'), P('emojiHundred', '100점', 'Hundred'),
  P('emojiRocket', '로켓', 'Rocket'), P('emojiStar', '별', 'Star'), P('emojiCheck', '확인', 'Check mark'), P('emojiMusic', '음표', 'Music note'),
];
export const STICKERS = [...BASE_STICKERS, ...MORE_STICKERS];
export const STICKER_EMOJI = {
  emojiSmile: '😊', emojiLaugh: '😂', emojiWow: '😮', emojiLove: '😍', emojiCool: '😎', emojiParty: '🥳', emojiThumbs: '👍', emojiClap: '👏',
  emojiFire: '🔥', emojiHundred: '💯', emojiRocket: '🚀', emojiStar: '⭐', emojiCheck: '✅', emojiMusic: '🎵',
};

// ───────────────────────── backgrounds (generated clips: colours, gradients, moving pictures)

const SOLIDS = ['#000000', '#ffffff', '#1f2937', '#e5484d', '#f97316', '#facc15', '#22c55e', '#14b8a6', '#0ea5e9', '#2563eb', '#7c3aed', '#db2777', '#fde2e4', '#e0f2fe', '#dcfce7', '#fef3c7'];
const GRADIENTS = [
  ['#ff7e5f', '#feb47b'], ['#6a11cb', '#2575fc'], ['#43cea2', '#185a9d'], ['#f953c6', '#b91d73'], ['#00c6ff', '#0072ff'], ['#f7971e', '#ffd200'],
  ['#11998e', '#38ef7d'], ['#fc5c7d', '#6a82fb'], ['#0f2027', '#2c5364'], ['#ee0979', '#ff6a00'], ['#8e2de2', '#4a00e0'], ['#ffecd2', '#fcb69f'],
];
export const BACKGROUNDS = [
  ...SOLIDS.map((color, i) => P(`solid${i}`, ...(FIRST_SOLID_NAMES[i] ?? ['단색', 'Solid colour']), { generator: { kind: 'solid', colors: [color] } })),
  ...GRADIENTS.map((colors, i) => P(`gradient${i}`, ...(FIRST_GRADIENT_NAMES[i] ?? ['그라데이션', 'Gradient']), { generator: { kind: i % 3 === 2 ? 'radial' : 'linear', colors, angle: [135, 90, 45][i % 3] } })),
  P('flow', '흐르는 색', 'Colour flow', { generator: { kind: 'flow', colors: ['#6a11cb', '#2575fc', '#ff6a88'] }, animated: true }),
  P('aurora', '오로라', 'Aurora', { generator: { kind: 'aurora', colors: ['#0b1d3a', '#25d5a0', '#7c3aed'] }, animated: true }),
  P('bokeh', '보케', 'Bokeh', { generator: { kind: 'bokeh', colors: ['#1a1033', '#ffcf6e', '#ff7aa8'] }, animated: true }),
  P('particles', '입자', 'Particles', { generator: { kind: 'particles', colors: ['#0a0f1f', '#7dd3fc'] }, animated: true }),
  P('stars', '별 하늘', 'Starfield', { generator: { kind: 'stars', colors: ['#03040b', '#ffffff'] }, animated: true }),
  P('waves', '물결', 'Waves', { generator: { kind: 'waves', colors: ['#0f172a', '#38bdf8', '#818cf8'] }, animated: true }),
  P('stripes', '줄무늬', 'Stripes', { generator: { kind: 'stripes', colors: ['#facc15', '#111827'] }, animated: true }),
  P('grid', '격자', 'Retro grid', { generator: { kind: 'grid', colors: ['#12002e', '#ff2bd6', '#00e5ff'] }, animated: true }),
  P('confetti', '색종이', 'Confetti', { generator: { kind: 'confetti', colors: ['#ffffff', '#f43f5e', '#22c55e', '#3b82f6', '#facc15'] }, animated: true }),
  P('rays', '빛줄기', 'Light rays', { generator: { kind: 'rays', colors: ['#ff9a00', '#ffe29f'] }, animated: true }),
  P('noise', 'TV 노이즈', 'TV static', { generator: { kind: 'noise', colors: ['#000000', '#ffffff'] }, animated: true }),
  P('bubbles', '거품', 'Bubbles', { generator: { kind: 'bubbles', colors: ['#06283d', '#47b5ff'] }, animated: true }),
  ...EXTRA_BACKGROUNDS, // presets-backgrounds.js: more colours, gradients, patterns, moving pictures, nature and textures
];
/** Overlays: see-through pictures laid on top of the video. */
export const OVERLAYS = [
  P('vignetteOverlay', '비네트', 'Vignette', { generator: { kind: 'vignette', colors: ['#000000'] } }),
  P('letterbox', '시네마 바', 'Letterbox', { generator: { kind: 'letterbox', colors: ['#000000'] } }),
  P('lightLeak', '빛 번짐', 'Light leak', { generator: { kind: 'lightLeak', colors: ['#ff6b00', '#ff2f92'] }, animated: true }),
  P('dust', '먼지', 'Film dust', { generator: { kind: 'dust', colors: ['#ffffff'] }, animated: true }),
  P('snow', '눈', 'Snow', { generator: { kind: 'snow', colors: ['#ffffff'] }, animated: true }),
  P('rain', '비', 'Rain', { generator: { kind: 'rain', colors: ['#cfe8ff'] }, animated: true }),
  P('frameBorder', '테두리', 'Border', { generator: { kind: 'border', colors: ['#ffffff'] } }),
  P('recFrame', '캠코더 화면', 'Camcorder', { generator: { kind: 'camcorder', colors: ['#ffffff', '#ff3b30'] }, animated: true }),
  ...EXTRA_OVERLAYS,
];
const BACKGROUND_INDEX = new Map([...OVERLAYS, ...BACKGROUNDS].map((b) => [b.id, b]));
export const backgroundById = (id) => BACKGROUND_INDEX.get(id) ?? null;

// ───────────────────────── generated music and sound effects (media/synth.js makes the sound)

export const MUSIC = [
  P('upbeat', '경쾌한 팝', 'Upbeat pop', { bpm: 118, key: 'C', mood: 'major', style: 'pop', seconds: 32 }),
  P('chill', '느긋한 로파이', 'Chill lo-fi', { bpm: 78, key: 'A', mood: 'minor', style: 'lofi', seconds: 32 }),
  P('corporate', '프레젠테이션', 'Presentation', { bpm: 100, key: 'G', mood: 'major', style: 'corporate', seconds: 32 }),
  P('ambient', '잔잔한 앰비언트', 'Ambient pad', { bpm: 60, key: 'D', mood: 'major', style: 'ambient', seconds: 40 }),
  P('epic', '웅장한', 'Epic', { bpm: 90, key: 'D', mood: 'minor', style: 'epic', seconds: 32 }),
  P('electro', '일렉트로', 'Electro', { bpm: 128, key: 'F', mood: 'minor', style: 'electro', seconds: 30 }),
  P('happy', '행복한 우쿨렐레 느낌', 'Happy pluck', { bpm: 112, key: 'F', mood: 'major', style: 'pluck', seconds: 32 }),
  P('suspense', '긴장감', 'Suspense', { bpm: 70, key: 'E', mood: 'minor', style: 'suspense', seconds: 32 }),
  P('piano', '서정적 피아노', 'Gentle piano', { bpm: 72, key: 'C', mood: 'major', style: 'piano', seconds: 36 }),
  P('retro', '8비트', '8-bit', { bpm: 140, key: 'C', mood: 'major', style: 'chiptune', seconds: 28 }),
];
export const SOUNDS = [
  P('whoosh', '휙', 'Whoosh', { seconds: 0.8 }), P('pop', '뽁', 'Pop', { seconds: 0.25 }), P('click', '딸깍', 'Click', { seconds: 0.12 }), P('ding', '딩', 'Ding', { seconds: 1.4 }),
  P('chime', '차임', 'Chime', { seconds: 2 }), P('boom', '쿵', 'Boom', { seconds: 1.6 }), P('rise', '상승음', 'Riser', { seconds: 2.5 }), P('drop', '하강음', 'Drop', { seconds: 1.2 }),
  P('beep', '삐', 'Beep', { seconds: 0.4 }), P('applause', '박수 소리', 'Applause', { seconds: 3 }), P('typing', '타자 소리', 'Typing', { seconds: 2 }), P('shutter', '셔터', 'Camera shutter', { seconds: 0.35 }),
  P('notify', '알림음', 'Notification', { seconds: 0.9 }), P('heartbeat', '심장 소리', 'Heartbeat', { seconds: 2 }), P('laser', '레이저', 'Laser', { seconds: 0.5 }), P('coin', '코인', 'Coin', { seconds: 0.6 }),
];

/** Fonts offered for text (the system's own come later from the font list). */
export const FONTS = [
  ['', 'System'], ['"Segoe UI", "Noto Sans KR", sans-serif', 'Sans'], ['Georgia, "Times New Roman", serif', 'Serif'], ['"Courier New", monospace', 'Mono'],
  ['Impact, "Arial Black", sans-serif', 'Impact'], ['"Segoe Script", "Comic Sans MS", cursive', 'Script'], ['"Malgun Gothic", "Apple SD Gothic Neo", sans-serif', '고딕'], ['"Batang", "AppleMyungjo", serif', '명조'],
];

/** The colours offered first in the text and shape editors. */
export const SWATCHES = ['#ffffff', '#000000', '#e5484d', '#f97316', '#facc15', '#22c55e', '#14b8a6', '#0ea5e9', '#2563eb', '#7c3aed', '#db2777', '#6b7280'];
