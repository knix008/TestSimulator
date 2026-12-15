// More colour looks, picture effects and transitions, in categories. Looks are recipes (a family's
// adjustments with a tint); effects are small shaders (render/effects-more.js) and transitions are
// families with parameters (render/transitions-more.js). Names are [Korean, English]. Pure.
const P = (id, ko, en, extra = {}) => ({ id, ko, en, ...extra });
const categories = (list) => list.map(([id, ko, en, icon]) => P(id, ko, en, { icon }));

// ───────────────────────── colour looks: 10 families × 14 tints

export const LOOK_CATEGORIES = categories([
  ['basic', '기본', 'Basic', 'filters'], ['cinema', '영화', 'Cinema', 'clapper'], ['analog', '아날로그 필름', 'Analog film', 'filmStrip'], ['portrait', '인물', 'Portrait', 'user'],
  ['landscape', '풍경', 'Landscape', 'picture'], ['food', '음식', 'Food', 'sun'], ['mono', '단색', 'Monochrome', 'fxDuotone'], ['split', '두 색', 'Split tone', 'fxInvert'],
  ['soft', '부드러운 빛', 'Soft light', 'fxGlow'], ['bold', '강렬한 색', 'Bold colour', 'fxPulse'], ['night', '밤과 도시', 'Night & city', 'moon'],
]);

const TINTS = [
  ['amber', '호박', 'Amber', [255, 176, 66]], ['rose', '장미', 'Rose', [240, 112, 140]], ['sky', '하늘', 'Sky', [92, 170, 240]], ['mint', '민트', 'Mint', [92, 214, 170]],
  ['violet', '보라', 'Violet', [150, 112, 232]], ['olive', '올리브', 'Olive', [142, 148, 70]], ['copper', '구리', 'Copper', [196, 112, 62]], ['navy', '남색', 'Navy', [40, 64, 128]],
  ['coral', '산호', 'Coral', [255, 122, 92]], ['teal', '청록', 'Teal', [20, 140, 148]], ['lemon', '레몬', 'Lemon', [240, 222, 90]], ['plum', '자두', 'Plum', [128, 52, 104]],
  ['sand', '모래', 'Sand', [214, 188, 146]], ['steel', '강철', 'Steel', [112, 132, 152]],
];
const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
const opposite = (c) => c.map((v) => 255 - v);
/** A tint as temperature and tint adjustments. */
const lean = ([r, g, b], k) => ({ temperature: Math.round(((r - b) / 255) * 40 * k), tint: Math.round(((g - (r + b) / 2) / 255) * 40 * k) });
const FAMILIES = {
  cinema: (c, i) => ({ adjust: { contrast: 18 + (i % 4) * 6, saturation: -18 + (i % 5) * 5, shadows: -18, highlights: 6, vignette: i % 3 ? 0 : 25 }, split: { shadows: mix(opposite(c), [0, 40, 60], 0.5), highlights: c }, tone: c, toneAmount: 0.16 }),
  analog: (c, i) => ({ adjust: { contrast: -8 + (i % 4) * 6, saturation: -14, fade: 14 + (i % 3) * 9, grain: 18 + (i % 4) * 7, ...lean(c, 0.5) }, tone: c, toneAmount: 0.24 }),
  portrait: (c, i) => ({ adjust: { exposure: 6 + (i % 3) * 3, contrast: -6, saturation: 4, highlights: -8, shadows: 14, ...lean(c, 0.9) }, tone: c, toneAmount: 0.1, glow: 0.12 + (i % 3) * 0.08 }),
  landscape: (c, i) => ({ adjust: { contrast: 14, saturation: 18 + (i % 4) * 6, sharpen: 22, shadows: 10, ...lean(c, 1) }, tone: c, toneAmount: 0.15 }),
  food: (c, i) => ({ adjust: { exposure: 10, contrast: 10, saturation: 22 + (i % 3) * 5, temperature: 12 + (i % 4) * 4, highlights: -6 }, tone: c, toneAmount: 0.16 }),
  mono: (c) => ({ adjust: { saturation: -100, contrast: 14 }, tone: c, toneAmount: 0.62 }),
  split: (c, i) => ({ adjust: { contrast: 12, saturation: -35 + (i % 3) * 10 }, split: { shadows: opposite(c), highlights: c }, tone: c, toneAmount: 0.3 }),
  soft: (c, i) => ({ adjust: { contrast: -18, brightness: 8, fade: 16 + (i % 4) * 5, ...lean(c, 1) }, tone: c, toneAmount: 0.18, glow: 0.3 + (i % 3) * 0.12 }),
  bold: (c, i) => ({ adjust: { contrast: 34, saturation: 42 + (i % 4) * 6, ...lean(c, 1.4) }, tone: c, toneAmount: 0.17, ...(i % 4 === 3 ? { posterize: 9 } : {}) }),
  night: (c, i) => ({ adjust: { exposure: -14, contrast: 24, saturation: 12, shadows: -12, vignette: 22 + (i % 3) * 8 }, split: { shadows: mix(c, [6, 10, 40], 0.7), highlights: c }, tone: c, toneAmount: 0.2 }),
};
/** `originals`: the first looks, which keep their ids and stand in "basic". */
export const withLooks = (originals) => [
  ...originals.map((f) => ({ ...f, cat: 'basic' })),
  ...LOOK_CATEGORIES.slice(1).flatMap((cat) => TINTS.map(([tid, ko, en, colour], i) => P(`${cat.id}-${tid}`, `${cat.ko} · ${ko}`, `${cat.en} · ${en}`, { cat: cat.id, ...FAMILIES[cat.id](colour, i) }))),
];

// ───────────────────────── picture effects

export const EFFECT_CATEGORIES = categories([
  ['basic', '기본', 'Basic', 'effects'], ['lens', '렌즈와 빛', 'Lens & light', 'fxGlow'], ['retro', '옛 화면', 'Old screens', 'fxVhs'], ['art', '그림체', 'Drawn', 'fxEdges'], ['warp', '모양 바꾸기', 'Distort', 'fxWave'], ['motion', '움직임', 'Moving', 'fxShake'],
]);
const E = (cat) => ([id, ko, en, icon, def = 0.5]) => P(id, ko, en, { icon, def, cat });
const MORE_EFFECTS = [
  ...[['tiltShift', '틸트 시프트', 'Tilt shift', 'fxBlur', 0.6], ['radialBlur', '방사형 흐림', 'Radial blur', 'trZoomIn'], ['motionBlurH', '가로 움직임 흐림', 'Motion blur', 'trSlideL'], ['spinBlur', '회전 흐림', 'Spin blur', 'trSpin'],
    ['bokehBlur', '빛망울 흐림', 'Bokeh blur', 'animBokeh'], ['softFocus', '소프트 포커스', 'Soft focus', 'fxGlow'], ['lensFlare', '렌즈 플레어', 'Lens flare', 'trFlash'], ['lightLeaks', '빛샘', 'Light leaks', 'sun'],
    ['godRays', '빛줄기', 'Light rays', 'fxFlicker'], ['starGlow', '별빛 번짐', 'Star glow', 'sparkles'], ['anamorphic', '가로 빛줄기', 'Anamorphic streaks', 'lineTool'], ['chromaEdge', '색 번짐 가장자리', 'Lens colour fringes', 'fxRgb']].map(E('lens')),
  ...[['crt', '브라운관', 'CRT screen', 'tv', 0.7], ['lcd', 'LCD 점', 'LCD pixels', 'fxPixelate'], ['gameboy', '휴대 게임기', 'Handheld console', 'fxPixelate', 1], ['oldFilm', '낡은 필름', 'Old film', 'filmStrip', 0.7], ['badSignal', '신호 불량', 'Bad signal', 'fxGlitch'],
    ['interlaced', '비월 주사', 'Interlaced', 'deinterlace'], ['dither', '디더링', 'Dither', 'fxGrain', 1], ['thermal', '열화상', 'Thermal camera', 'fxDuotone', 1], ['nightScope', '야간 투시경', 'Night scope', 'moon', 1], ['xray', '엑스레이', 'X-ray', 'fxInvert', 1]].map(E('retro')),
  ...[['pencil', '연필 소묘', 'Pencil sketch', 'penDraw', 1], ['ink', '펜화', 'Ink drawing', 'fxEdges', 1], ['oil', '유화', 'Oil painting', 'formatPainter', 0.7], ['watercolour', '수채화', 'Watercolour', 'formatPainter', 0.8], ['cartoon', '만화', 'Cartoon', 'stickers', 0.9],
    ['popArt', '팝 아트', 'Pop art', 'fxPosterize', 1], ['mosaicTiles', '타일 모자이크', 'Tiles', 'fxPixelate'], ['hexTiles', '육각 타일', 'Hexagon tiles', 'fxKaleido'], ['stainedGlass', '스테인드글라스', 'Stained glass', 'fxKaleido'], ['crosshatch', '빗금', 'Crosshatch', 'fxEdges', 0.9],
    ['emboss', '양각', 'Emboss', 'fxSharpen', 0.8], ['neonEdges', '네온 윤곽', 'Neon edges', 'fxEdges', 0.9], ['asciiDots', '점 행렬', 'Dot matrix', 'fxHalftone', 0.8], ['threshold', '흑백 판화', 'Block print', 'fxInvert']].map(E('art')),
  ...[['swirl', '소용돌이', 'Swirl', 'trSpin'], ['bulge', '볼록', 'Bulge', 'fxFisheye'], ['pinch', '오목', 'Pinch', 'trCircleClose'], ['ripple', '물결 파문', 'Ripple', 'fxWave'], ['mirrorV', '위아래 거울', 'Vertical mirror', 'fxMirror', 1], ['mirrorFour', '네 방향 거울', 'Four-way mirror', 'fxKaleido', 1],
    ['tileRepeat', '되풀이', 'Repeat', 'collage', 0.4], ['glassBlocks', '유리 블록', 'Glass blocks', 'fxPixelate'], ['frosted', '젖빛 유리', 'Frosted glass', 'fxBlur'], ['shear', '기울이기', 'Slant', 'trDiagonal'], ['tunnel', '터널', 'Tunnel', 'trCircle'], ['heatHaze', '아지랑이', 'Heat haze', 'fxWave']].map(E('warp')),
  ...[['strobe', '섬광', 'Strobe', 'fxFlicker'], ['rgbWave', '색 물결', 'Colour wave', 'fxRgb'], ['hueCycle', '색 순환', 'Colour cycle', 'fxDuotone', 0.6], ['rainGlass', '비 오는 창', 'Rain on glass', 'fxWave'], ['underwater', '물속', 'Underwater', 'fxWave'],
    ['breathe', '숨 쉬기', 'Breathing', 'fxPulse'], ['sway', '흔들의자', 'Sway', 'fxShake'], ['scanSweep', '훑는 빛', 'Sweeping light', 'fxScan']].map(E('motion')),
];
export const MORE_EFFECT_IDS = MORE_EFFECTS.map((x) => x.id);
const EFFECT_PLACE = { shake: 'motion', pulse: 'motion', flicker: 'motion', mirror: 'warp', kaleido: 'warp', wave: 'warp', fisheye: 'warp', vhs: 'retro', scanlines: 'retro', grain: 'retro', glitch: 'retro', halftone: 'art', edges: 'art', posterize: 'art', glow: 'lens', vignette: 'lens' };
export const withEffects = (originals) => [...originals.map((x) => ({ ...x, cat: EFFECT_PLACE[x.id] ?? 'basic' })), ...MORE_EFFECTS];

// ───────────────────────── transitions

export const TRANSITION_CATEGORIES = categories([
  ['basic', '기본', 'Basic', 'trCross'], ['fade', '색과 빛', 'Fades & light', 'trFlash'], ['shape', '모양', 'Shapes', 'trHeart'], ['wipe', '닦기', 'Wipes', 'trWipeL'], ['move', '움직임', 'Movement', 'trSlideL'], ['pattern', '무늬', 'Patterns', 'trChecker'], ['distort', '왜곡', 'Distortion', 'trGlitch'],
]);
const T = (cat) => ([id, ko, en, icon, fam, params = {}]) => P(id, ko, en, { icon, cat, fam, params });
const SHAPES = [['diamond', '마름모', 'Diamond'], ['star', '별', 'Star'], ['hexagon', '육각형', 'Hexagon'], ['triangle', '삼각형', 'Triangle'], ['cross', '십자', 'Cross'], ['flower', '꽃', 'Flower'], ['square', '사각형', 'Square'], ['gear', '톱니', 'Gear'], ['drop', '물방울', 'Drop'], ['cloud', '구름', 'Cloud'], ['bolt', '번개', 'Bolt']];
const DIRS = [['Left', '왼쪽', 'left', [-1, 0], 'L'], ['Right', '오른쪽', 'right', [1, 0], 'R'], ['Up', '위쪽', 'up', [0, -1], 'U'], ['Down', '아래쪽', 'down', [0, 1], 'D']];
const DIAGS = [['UpLeft', '왼쪽 위', 'up left', [-1, -1]], ['UpRight', '오른쪽 위', 'up right', [1, -1]], ['DownLeft', '왼쪽 아래', 'down left', [-1, 1]], ['DownRight', '오른쪽 아래', 'down right', [1, 1]]];
const COLOURS = [['Red', '빨강', 'red', '#e5484d'], ['Blue', '파랑', 'blue', '#2563eb'], ['Gold', '금빛', 'gold', '#f5c451'], ['Pink', '분홍', 'pink', '#f472b6'], ['Green', '초록', 'green', '#22c55e'], ['Violet', '보라', 'violet', '#7c3aed']];
const MORE_TRANSITIONS = [
  ...[...COLOURS.map(([id, ko, en, color]) => [`fade${id}`, `${ko} 페이드`, `Fade through ${en}`, 'trBlack', 'colour', { color }]),
    ['fadeGrey', '흑백 페이드', 'Fade through grey', 'trWhite', 'grey'], ['burn', '필름 타기', 'Film burn', 'trFlash', 'burn'], ['lightSweep', '빛 쓸기', 'Light sweep', 'trFlash', 'sweep'], ['doubleFlash', '두 번 플래시', 'Double flash', 'trFlash', 'doubleFlash'],
    ['additive', '빛 더하기', 'Additive dissolve', 'trCross', 'additive'], ['dipBlur', '흐리며 페이드', 'Blurred fade', 'trBlur', 'dipBlur']].map(T('fade')),
  ...[...SHAPES.flatMap(([id, ko, en]) => [[`${id}Open`, `${ko} 열기`, `${en} open`, 'trCircle', 'shape', { shape: id, open: true }], [`${id}Close`, `${ko} 닫기`, `${en} close`, 'trCircleClose', 'shape', { shape: id, open: false }]]),
    ['heartClose', '하트 닫기', 'Heart close', 'trHeart', 'shape', { shape: 'heart', open: false }], ['ringsOpen', '겹고리 열기', 'Rings', 'trCircle', 'rings'], ['spinStar', '도는 별', 'Spinning star', 'trSpin', 'shape', { shape: 'star', open: true, turn: 1 }], ['spinSquare', '도는 사각형', 'Spinning square', 'trSpin', 'shape', { shape: 'square', open: true, turn: 1 }]].map(T('shape')),
  ...[...DIRS.map(([id, ko, en, d, k]) => [`soft${id}`, `${ko} 부드러운 닦기`, `Soft wipe ${en}`, `trWipe${k}`, 'soft', { d }]), ...DIAGS.map(([id, ko, en, d]) => [`soft${id}`, `${ko} 부드러운 닦기`, `Soft wipe ${en}`, 'trDiagonal', 'soft', { d }]),
    ['clockBack', '시계 거꾸로', 'Counter-clockwise', 'trClock', 'clock', { parts: 1, back: true }], ['clockTwo', '두 바늘 시계', 'Two-hand clock', 'trClock', 'clock', { parts: 2 }], ['clockFour', '네 바늘 시계', 'Four-hand clock', 'trClock', 'clock', { parts: 4 }], ['fan', '부채', 'Fan', 'trClock', 'fan'],
    ['barnVertical', '위아래 문', 'Horizontal doors', 'trDoors', 'doors', { vertical: true, open: true }], ['doorsClose', '문 닫기', 'Closing doors', 'trDoors', 'doors', { open: false }], ['doorsCloseV', '위아래 문 닫기', 'Closing shutters', 'trDoors', 'doors', { vertical: true, open: false }],
    ['zigzagWipe', '지그재그 닦기', 'Zigzag wipe', 'trWipeR', 'edge', { kind: 'zigzag' }], ['waveWipe', '물결 닦기', 'Wave wipe', 'trWipeR', 'edge', { kind: 'wave' }], ['tornWipe', '찢어진 종이', 'Torn paper', 'trWipeR', 'edge', { kind: 'torn' }]].map(T('wipe')),
  ...[...DIRS.slice(1).map(([id, ko, en, d]) => [`cover${id}`, `${ko} 덮기`, `Cover ${en}`, 'trCover', 'cover', { d }]), ...DIRS.map(([id, ko, en, d]) => [`reveal${id}`, `${ko}으로 걷기`, `Reveal ${en}`, 'trCover', 'reveal', { d }]), ...DIAGS.map(([id, ko, en, d]) => [`slide${id}`, `${ko} 밀어내기`, `Slide ${en}`, 'trSlideL', 'slide', { d }]),
    ...DIRS.map(([id, ko, en, d, k]) => [`whip${id}`, `${ko} 휙 넘기기`, `Whip ${en}`, `trSlide${k}`, 'whip', { d }]), ...DIRS.slice(0, 2).map(([id, ko, en, d]) => [`cube${id}`, `${ko} 상자 돌리기`, `Cube ${en}`, 'trSpin', 'cube', { d }]), ['flipH', '가로 뒤집기', 'Flip', 'trSpin', 'flip'], ['flipV', '세로 뒤집기', 'Flip over', 'trSpin', 'flip', { vertical: true }],
    ['swap', '자리 바꾸기', 'Swap', 'trCross', 'swap'], ['bounceIn', '튀며 들어오기', 'Bounce in', 'trSlideD', 'bounce'], ['squeezeH', '가로 누르기', 'Squeeze', 'trSlideR', 'squeeze'], ['squeezeV', '세로 누르기', 'Press down', 'trSlideD', 'squeeze', { vertical: true }],
    ['splitHalves', '반으로 갈라지기', 'Split halves', 'trDoors', 'halves'], ['splitHalvesV', '위아래로 갈라지기', 'Split up and down', 'trDoors', 'halves', { vertical: true }], ['zoomThrough', '뚫고 지나가기', 'Zoom through', 'trZoomIn', 'zoomThrough'], ['photoDrop', '사진 떨어뜨리기', 'Photo drop', 'trCover', 'photo']].map(T('move')),
  ...[['blindsV', '세로 블라인드', 'Vertical blinds', 'trBlinds', 'blinds', { n: 12, vertical: true }], ['blindsWide', '넓은 블라인드', 'Wide blinds', 'trBlinds', 'blinds', { n: 5 }], ['stairs', '계단', 'Stairs', 'trBlinds', 'stairs'], ['combH', '빗', 'Comb', 'trBlinds', 'comb'], ['combV', '세로 빗', 'Vertical comb', 'trBlinds', 'comb', { vertical: true }],
    ['randomBlocks', '무작위 조각', 'Random blocks', 'trPixel', 'blocks', { n: 12 }], ['randomBlocksSmall', '작은 무작위 조각', 'Small random blocks', 'trPixel', 'blocks', { n: 28 }], ['randomBars', '무작위 막대', 'Random bars', 'trBlinds', 'bars'], ['randomBarsV', '무작위 세로 막대', 'Random columns', 'trBlinds', 'bars', { vertical: true }],
    ['spiralBlocks', '나선 조각', 'Spiral blocks', 'trChecker', 'spiral'], ['diamonds', '마름모 무늬', 'Diamond grid', 'trChecker', 'grid', { shape: 'diamond' }], ['dots', '점무늬', 'Dots', 'trChecker', 'grid', { shape: 'circle' }], ['hearts', '하트 무늬', 'Heart grid', 'trHeart', 'grid', { shape: 'heart' }], ['starsGrid', '별 무늬', 'Star grid', 'trChecker', 'grid', { shape: 'star' }]].map(T('pattern')),
  ...[['ripplePass', '물결 지나가기', 'Ripple', 'fxWave', 'ripple'], ['swirlPass', '소용돌이', 'Swirl', 'trSpin', 'swirl'], ['shakeCut', '흔들며 넘기기', 'Shake', 'fxShake', 'shake'], ['rgbCut', '색 갈라짐', 'Colour split', 'fxRgb', 'rgb'], ['stretchCut', '늘어나기', 'Stretch', 'trZoomOut', 'stretch'],
    ['scanCut', '주사선 전환', 'Scan lines', 'fxScan', 'scan'], ['zoomBlur', '확대 흐림', 'Zoom blur', 'trZoomIn', 'zoomBlur'], ['tvOff', 'TV 끄기', 'TV off', 'tv', 'tvOff'], ['meltDown', '흘러내리기', 'Melt', 'trSlideD', 'melt']].map(T('distort')),
];
const TRANSITION_PLACE = { fadeBlack: 'fade', fadeWhite: 'fade', flash: 'fade', circleOpen: 'shape', circleClose: 'shape', heart: 'shape', wipeLeft: 'wipe', wipeRight: 'wipe', wipeUp: 'wipe', wipeDown: 'wipe', diagonal: 'wipe', barnDoor: 'wipe', clock: 'wipe', blinds: 'pattern', checker: 'pattern', glitch: 'distort', pixelate: 'distort', slideLeft: 'move', slideRight: 'move', slideUp: 'move', slideDown: 'move', coverLeft: 'move', spin: 'move' };
export const withTransitions = (originals) => [...originals.map((x) => ({ ...x, cat: TRANSITION_PLACE[x.id] ?? 'basic' })), ...MORE_TRANSITIONS];
