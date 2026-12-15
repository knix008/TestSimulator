// The background library beyond the first few: solid colours, gradients, patterns, moving pictures,
// nature scenes and textures, and overlays, built from parts (a palette × a kind), plus the user's own
// backgrounds ("My backgrounds", kept in the settings). Every item is { id, ko, en, cat, generator,
// animated? }; render/backgrounds.js draws the generator kinds that are new here. Pure, no imports:
// presets.js adds these lists to BACKGROUNDS and OVERLAYS.

const P = (id, ko, en, extra = {}) => ({ id, ko, en, ...extra });
const HEX = /^#[0-9a-f]{6}$/i;

/** '#rrggbb' of a hue (0–360), saturation and lightness (0–100). */
export function hslHex(h, s, l) {
  const sat = s / 100;
  const lig = l / 100;
  const a = sat * Math.min(lig, 1 - lig);
  const f = (n) => {
    const k = (n + h / 30) % 12;
    const v = lig - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(v * 255).toString(16).padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/** The categories of the backgrounds tab, top to bottom (custom = the user's own). */
export const BACKGROUND_CATEGORIES = [
  { id: 'custom', glyph: 'bgCustom' },
  { id: 'solid', glyph: 'backgroundMenu' },
  { id: 'gradient', glyph: 'bgGradient' },
  { id: 'pattern', glyph: 'bgPattern' },
  { id: 'animated', glyph: 'animBokeh' },
  { id: 'nature', glyph: 'bgNature' },
  { id: 'overlay', glyph: 'overlays' },
];

/** Names of the first solid colours and gradients (presets.js: ids solid0…15 and gradient0…11). */
export const FIRST_SOLID_NAMES = [
  ['검정', 'Black'], ['흰색', 'White'], ['차콜', 'Charcoal'], ['토마토', 'Tomato'], ['귤색', 'Tangerine'], ['해바라기', 'Sunflower'], ['잔디', 'Grass'], ['터키옥', 'Turquoise'],
  ['하늘빛', 'Azure'], ['코발트', 'Cobalt'], ['자수정', 'Amethyst'], ['라즈베리', 'Raspberry'], ['벚꽃', 'Blossom'], ['얼음 하늘', 'Ice blue'], ['박하', 'Mint cream'], ['바닐라', 'Vanilla'],
];
export const FIRST_GRADIENT_NAMES = [
  ['복숭아 노을', 'Peach glow'], ['보라 바다', 'Purple sea'], ['청록 물결', 'Teal tide'], ['자홍 꽃', 'Fuchsia bloom'], ['맑은 하늘', 'Clear sky'], ['햇살', 'Sunshine'],
  ['초원', 'Meadow'], ['분홍 안개', 'Pink haze'], ['깊은 밤', 'Deep night'], ['열정', 'Passion'], ['제비꽃', 'Violet dusk'], ['살구', 'Apricot'],
];

// ───────────────────────── solid colours: 20 hues × 5 tones, and 4 greys

const HUES = [
  ['red', '빨강', 'red', 0, 78], ['coral', '산호색', 'coral', 12, 85], ['orange', '주황', 'orange', 27, 92], ['amber', '호박색', 'amber', 40, 95],
  ['yellow', '노랑', 'yellow', 52, 95], ['lime', '연두', 'lime', 82, 70], ['green', '초록', 'green', 130, 60], ['emerald', '에메랄드', 'emerald', 155, 70],
  ['teal', '청록', 'teal', 174, 70], ['cyan', '시안', 'cyan', 189, 85], ['sky', '하늘색', 'sky blue', 204, 85], ['blue', '파랑', 'blue', 222, 80],
  ['indigo', '남색', 'indigo', 240, 65], ['violet', '보라', 'violet', 262, 75], ['purple', '자주', 'purple', 282, 65], ['magenta', '자홍', 'magenta', 305, 70],
  ['pink', '분홍', 'pink', 330, 80], ['rose', '장미색', 'rose', 348, 80], ['brown', '갈색', 'brown', 24, 40], ['slate', '청회색', 'slate', 215, 22],
];
const TONES = [
  ['pale', '아주 연한 ', 'Pale ', 93, 0.9], ['light', '연한 ', 'Light ', 80, 1], ['base', '', '', 55, 1], ['deep', '진한 ', 'Deep ', 38, 1], ['dark', '어두운 ', 'Dark ', 20, 0.9],
];
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const SOLID_ITEMS = [
  ...HUES.flatMap(([id, ko, en, h, s]) => TONES.map(([tone, tko, ten, l, ks]) => {
    const color = hslHex(h, s * ks, l);
    return P(`solid-${id}-${tone}`, `${tko}${ko}`, tone === 'base' ? cap(en) : `${ten}${en}`, { cat: 'solid', generator: { kind: 'solid', colors: [color] } });
  })),
  P('solid-grey-light', '연회색', 'Light grey', { cat: 'solid', generator: { kind: 'solid', colors: ['#d1d5db'] } }),
  P('solid-grey', '회색', 'Grey', { cat: 'solid', generator: { kind: 'solid', colors: ['#9ca3af'] } }),
  P('solid-grey-dark', '진회색', 'Dark grey', { cat: 'solid', generator: { kind: 'solid', colors: ['#4b5563'] } }),
  P('solid-ink', '먹색', 'Ink', { cat: 'solid', generator: { kind: 'solid', colors: ['#121212'] } }),
];

// ───────────────────────── gradients: 36 palettes × 3 shapes

const PALETTES = [
  ['sunset', '노을', 'Sunset', ['#ff5f6d', '#ffc371', '#ffe29f']], ['ocean', '바다', 'Ocean', ['#2e3192', '#1bffff', '#d4fffe']],
  ['forest', '숲', 'Forest', ['#134e5e', '#71b280', '#d8f3dc']], ['peach', '복숭아', 'Peach', ['#ffecd2', '#fcb69f', '#ff8a80']],
  ['lavender', '라벤더', 'Lavender', ['#e0c3fc', '#8ec5fc', '#f5f3ff']], ['mint', '민트', 'Mint', ['#d4fc79', '#96e6a1', '#3bb78f']],
  ['fire', '불꽃', 'Fire', ['#f12711', '#f5af19', '#fff3b0']], ['ice', '얼음', 'Ice', ['#e6f7ff', '#a1c4fd', '#5b7fdb']],
  ['candy', '사탕', 'Candy', ['#ff9a9e', '#fecfef', '#a18cd1']], ['twilight', '황혼', 'Twilight', ['#0f0c29', '#302b63', '#ff6e7f']],
  ['dawn', '새벽', 'Dawn', ['#355c7d', '#6c5b7b', '#f8b195']], ['desert', '사막', 'Desert', ['#c79081', '#dfa579', '#f6e2b3']],
  ['lagoon', '석호', 'Lagoon', ['#43cea2', '#185a9d', '#0b2545']], ['berry', '베리', 'Berry', ['#8e2de2', '#da22ff', '#ff6fd8']],
  ['citrus', '시트러스', 'Citrus', ['#fdfc47', '#24fe41', '#0ba360']], ['neon', '네온', 'Neon', ['#12c2e9', '#c471ed', '#f64f59']],
  ['royal', '로열', 'Royal', ['#141e30', '#243b55', '#4b79a1']], ['autumn', '가을', 'Autumn', ['#dd5e89', '#f7bb97', '#8a4f1d']],
  ['spring', '봄', 'Spring', ['#a8e063', '#fbd786', '#f7797d']], ['cotton', '솜사탕', 'Cotton candy', ['#fbc2eb', '#a6c1ee', '#ffffff']],
  ['midnight', '한밤', 'Midnight', ['#000428', '#004e92', '#1b1b3a']], ['reef', '산호초', 'Coral reef', ['#ff7e5f', '#00c9a7', '#0081a7']],
  ['northern', '북쪽 하늘', 'Northern sky', ['#0b1d3a', '#25d5a0', '#7c3aed']], ['lemonade', '레모네이드', 'Lemonade', ['#fff1a8', '#ffd36e', '#ff9f68']],
  ['grape', '포도', 'Grape', ['#41295a', '#2f0743', '#a044ff']], ['roseGold', '로즈 골드', 'Rose gold', ['#f4c4b5', '#e8a598', '#b76e79']],
  ['steel', '강철', 'Steel', ['#bdc3c7', '#2c3e50', '#6b7b8c']], ['emerald', '에메랄드', 'Emerald', ['#00b09b', '#96c93d', '#064e3b']],
  ['cherry', '체리', 'Cherry', ['#eb3349', '#f45c43', '#5c0a1a']], ['sky', '하늘', 'Sky', ['#56ccf2', '#2f80ed', '#e0f2ff']],
  ['mango', '망고', 'Mango', ['#ffe259', '#ffa751', '#ff6a3d']], ['plum', '자두', 'Plum', ['#6a0572', '#ab83a1', '#f3d9fa']],
  ['sand', '모래', 'Sand', ['#e6dada', '#d6c4a8', '#a7907a']], ['galaxy', '은하', 'Galaxy', ['#1a2a6c', '#b21f1f', '#fdbb2d']],
  ['jade', '비취', 'Jade', ['#a8edea', '#5fc3a7', '#1e6f5c']], ['cocoa', '코코아', 'Cocoa', ['#3e2723', '#8d6e63', '#d7ccc8']],
];
const GRADIENT_SHAPES = [
  ['diag', '대각선', 'diagonal', { shape: 'linear', angle: 135 }], ['radial', '원형', 'radial', { shape: 'radial' }],
  ['vert', '세로', 'vertical', { shape: 'linear', angle: 90 }], ['horiz', '가로', 'horizontal', { shape: 'linear', angle: 0 }], ['conic', '회오리', 'swirl', { shape: 'conic', angle: 0 }],
];
const GRADIENT_ITEMS = PALETTES.flatMap(([id, ko, en, colors], i) => [GRADIENT_SHAPES[0], GRADIENT_SHAPES[1], GRADIENT_SHAPES[2 + (i % 3)]].map(([sid, sko, sen, extra]) => P(
  `gradient-${id}-${sid}`, `${ko} · ${sko}`, `${en} · ${sen}`,
  { cat: 'gradient', generator: { kind: 'gradient', colors: sid === 'diag' ? colors.slice(0, 2) : [...colors], ...extra } },
)));

// ───────────────────────── patterns: 20 kinds × 6 colour schemes

/** Pattern kinds (render/backgrounds.js draws one repeating cell of each). `angle` = the usual turn. */
export const PATTERN_KINDS = [
  P('stripes', '사선 줄무늬', 'Diagonal stripes', { angle: 45 }), P('hstripes', '가로 줄무늬', 'Horizontal stripes', { angle: 90 }),
  P('vstripes', '세로 줄무늬', 'Vertical stripes', { angle: 0 }), P('dots', '물방울', 'Polka dots', { angle: 0 }),
  P('checks', '체크', 'Checks', { angle: 0 }), P('gridlines', '모눈', 'Grid', { angle: 0 }),
  P('zigzag', '지그재그', 'Zigzag', { angle: 0 }), P('wavy', '물결무늬', 'Wavy lines', { angle: 0 }),
  P('hexagons', '육각형', 'Hexagons', { angle: 0 }), P('triangles', '삼각형', 'Triangles', { angle: 0 }),
  P('diamonds', '마름모', 'Diamonds', { angle: 0 }), P('plaid', '타탄 체크', 'Plaid', { angle: 0 }),
  P('target', '동심원', 'Concentric circles', { angle: 0 }), P('bricks', '벽돌', 'Bricks', { angle: 0 }),
  P('crosses', '십자', 'Crosses', { angle: 0 }), P('chevron', '갈매기', 'Chevron', { angle: 0 }),
  P('circles', '겹친 원', 'Overlapping circles', { angle: 0 }), P('starry', '별무늬', 'Stars', { angle: 0 }),
  P('hearts', '하트무늬', 'Hearts', { angle: 0 }), P('rings', '고리', 'Rings', { angle: 0 }),
];
export const PATTERN_IDS = PATTERN_KINDS.map((p) => p.id);
const PATTERN_SCHEMES = [
  ['mono', '흑백', 'Mono', ['#141414', '#f2f2f2']], ['mint', '민트', 'Mint', ['#d1fae5', '#10b981']], ['candy', '사탕', 'Candy', ['#ffe4ef', '#ec4899']],
  ['navy', '네이비', 'Navy', ['#0f1e3d', '#60a5fa']], ['sunny', '햇살', 'Sunny', ['#fff7d1', '#f59e0b']], ['retro', '레트로', 'Retro', ['#2a1b3d', '#ff6b6b']],
];
const PATTERN_ITEMS = PATTERN_KINDS.flatMap((k, i) => PATTERN_SCHEMES.map(([sid, sko, sen, colors], j) => P(
  `pattern-${k.id}-${sid}`, `${k.ko} · ${sko}`, `${k.en} · ${sen}`,
  { cat: 'pattern', generator: { kind: 'pattern', pattern: k.id, colors: [...colors], angle: k.angle, scale: [1, 0.7, 1.4][(i + j) % 3] } },
)));

// ───────────────────────── moving: the first generators in more palettes and paces, and new ones

/** Generators that move (the custom background editor offers them). The first ones are drawn by render/graphics.js. */
export const MOTION_KINDS = [
  P('flow', '흐르는 색', 'Colour flow'), P('aurora', '오로라', 'Aurora'), P('bokeh', '보케', 'Bokeh'), P('particles', '입자', 'Particles'),
  P('stars', '별 하늘', 'Starfield'), P('waves', '물결', 'Waves'), P('stripes', '줄무늬', 'Stripes'), P('grid', '격자', 'Retro grid'),
  P('confetti', '색종이', 'Confetti'), P('rays', '빛줄기', 'Light rays'), P('bubbles', '거품', 'Bubbles'),
  P('pulse', '맥박', 'Pulse'), P('orbs', '떠다니는 빛', 'Floating orbs'), P('spin', '회전 색', 'Colour spin'), P('tunnel', '터널', 'Tunnel'),
  P('fireflies', '반딧불', 'Fireflies'), P('ripples', '파문', 'Ripples'), P('lava', '라바 램프', 'Lava lamp'), P('equalizer', '이퀄라이저', 'Equalizer'),
];
export const MOTION_IDS = MOTION_KINDS.map((m) => m.id);
const NEW_MOTIONS = ['pulse', 'orbs', 'spin', 'tunnel', 'fireflies', 'ripples', 'lava', 'equalizer'];
const MOTION_PALETTES = [
  ['ocean', '바다', 'Ocean', '#04293a', '#0ea5e9', '#22d3ee', '#e0f7ff'], ['sunset', '노을', 'Sunset', '#2b0f2e', '#ff6b6b', '#ffb347', '#ffe8c2'],
  ['forest', '숲', 'Forest', '#0b2015', '#22c55e', '#a3e635', '#ecfccb'], ['neon', '네온', 'Neon', '#0a0020', '#ff2bd6', '#00e5ff', '#f5f3ff'],
  ['ember', '불씨', 'Ember', '#1a0500', '#f97316', '#ef4444', '#fde68a'], ['lavender', '라벤더', 'Lavender', '#1e1033', '#a78bfa', '#f0abfc', '#f5f3ff'],
  ['gold', '금빛', 'Gold', '#1c1400', '#f59e0b', '#fde047', '#fffbeb'], ['ice', '얼음', 'Ice', '#0b1120', '#93c5fd', '#e0f2fe', '#ffffff'],
];
/** A motion kind's colours from a palette (each kind reads its colours its own way). */
export function motionColors(kind, [dark, a, b, light]) {
  switch (kind) {
    case 'flow': return [a, b, light];
    case 'particles': case 'stars': case 'bubbles': return [dark, light];
    case 'stripes': return [a, dark];
    case 'confetti': return [dark, a, b, light, '#ffffff'];
    case 'rays': return [a, light];
    default: return [dark, a, b];
  }
}
const PACES = [[1, '', ''], [0.6, ' · 느리게', ' · slow'], [1.6, ' · 빠르게', ' · fast'], [1, '', '']];
const motionName = (kind) => MOTION_KINDS.find((m) => m.id === kind);
const ANIMATED_ITEMS = [
  ...MOTION_IDS.filter((k) => !NEW_MOTIONS.includes(k)).flatMap((kind, i) => [0, 1, 2, 3].map((j) => {
    const [pid, pko, pen, ...colors] = MOTION_PALETTES[(i + j * 2 + 1) % MOTION_PALETTES.length];
    const [speed, sko, sen] = PACES[j];
    const m = motionName(kind);
    return P(`moving-${kind}-${pid}${speed === 1 ? '' : `-${speed < 1 ? 'slow' : 'fast'}`}`, `${m.ko} · ${pko}${sko}`, `${m.en} · ${pen}${sen}`,
      { cat: 'animated', animated: true, generator: { kind, colors: motionColors(kind, colors), ...(speed === 1 ? {} : { speed }) } });
  })),
  ...NEW_MOTIONS.flatMap((kind) => MOTION_PALETTES.map(([pid, pko, pen, ...colors]) => {
    const m = motionName(kind);
    return P(`moving-${kind}-${pid}`, `${m.ko} · ${pko}`, `${m.en} · ${pen}`, { cat: 'animated', animated: true, generator: { kind, colors: motionColors(kind, colors) } });
  })),
];

// ───────────────────────── nature scenes (8 × 8 moods) and textures (7 × 8 tints)

const SCENES = [
  P('sky', '하늘', 'Sky', { animated: true }), P('sunset', '해넘이', 'Sundown', { animated: true }), P('ocean', '바다', 'Seascape', { animated: true }),
  P('mountains', '산맥', 'Mountains'), P('hills', '언덕', 'Hills'), P('dunes', '사구', 'Dunes'), P('forest', '숲', 'Forest'), P('city', '도시 야경', 'City skyline'),
];
// [top of the sky, horizon, far land, near land, light (sun, moon, windows)]
const MOODS = [
  ['dawn', '새벽', 'Dawn', ['#2b3a67', '#f6b38e', '#6b5b95', '#2e2a4f', '#ffe3b3']],
  ['morning', '아침', 'Morning', ['#7ec8f2', '#e8f6ff', '#7aa6c2', '#3d6b5c', '#fff6c9']],
  ['noon', '한낮', 'Noon', ['#1e88e5', '#bfe6ff', '#5c8f6b', '#2f6b3a', '#fffbe0']],
  ['afternoon', '오후', 'Afternoon', ['#4fa3d8', '#ffe2a8', '#8a9a6b', '#4b5d33', '#fff1b8']],
  ['dusk', '노을', 'Dusk', ['#3a1c71', '#ff9966', '#8e3b6b', '#2b1236', '#ffd27a']],
  ['night', '밤', 'Night', ['#050816', '#1b2a4e', '#18223d', '#0a0f1f', '#ffe9a8']],
  ['pastel', '파스텔', 'Pastel', ['#c9b6ff', '#ffd6e8', '#b8c8ff', '#9ad0c2', '#fff4d6']],
  ['cloudy', '흐린 날', 'Overcast', ['#4b5563', '#9ca3af', '#6b7280', '#374151', '#e5e7eb']],
];
const TEXTURES = [
  P('paper', '종이', 'Paper'), P('grain', '노이즈 질감', 'Noise'), P('linen', '리넨', 'Linen'), P('marble', '대리석', 'Marble'),
  P('watercolor', '수채화', 'Watercolour'), P('softBokeh', '흐린 빛망울', 'Soft bokeh'), P('terrazzo', '테라조', 'Terrazzo'),
];
// [base, ink]
const TINTS = [
  ['white', '흰색', 'White', ['#f8f7f2', '#cfcac0']], ['cream', '크림', 'Cream', ['#f5ecd7', '#c9ad7f']], ['grey', '회색', 'Grey', ['#a3a8b0', '#5f6670']],
  ['blue', '하늘', 'Blue', ['#dbeafe', '#6aa5f5']], ['pink', '분홍', 'Pink', ['#fde2e4', '#ec8fa7']], ['mint', '민트', 'Mint', ['#d7f7e8', '#4fc69a']],
  ['kraft', '크라프트', 'Kraft', ['#c8a27a', '#8a6440']], ['charcoal', '먹색', 'Charcoal', ['#1f2023', '#5a5e66']],
];
const NATURE_ITEMS = [
  ...SCENES.flatMap((s) => MOODS.map(([mid, mko, men, colors]) => P(`nature-${s.id}-${mid}`, `${s.ko} · ${mko}`, `${s.en} · ${men}`,
    { cat: 'nature', ...(s.animated ? { animated: true } : {}), generator: { kind: s.id, colors: [...colors] } }))),
  ...TEXTURES.flatMap((x) => TINTS.map(([tid, tko, ten, colors]) => P(`texture-${x.id}-${tid}`, `${x.ko} · ${tko}`, `${x.en} · ${ten}`,
    { cat: 'nature', generator: { kind: x.id, colors: [...colors] } }))),
];

// ───────────────────────── overlays: 14 kinds × 8 variants

const OVERLAY_TINTS = [
  ['white', '흰색', 'white', '#ffffff'], ['warm', '따뜻한 색', 'warm', '#ffb36b'], ['gold', '금빛', 'gold', '#ffd34d'], ['pink', '분홍', 'pink', '#ff7ab6'],
  ['blue', '파랑', 'blue', '#5aa9ff'], ['mint', '민트', 'mint', '#5ef0c0'], ['violet', '보라', 'violet', '#b48cff'], ['navy', '남색', 'navy', '#1e2a5a'],
];
const OVERLAY_KINDS = [
  P('vignette', '비네트', 'Vignette'), P('lightLeak', '빛 번짐', 'Light leak', { animated: true }), P('frame', '둥근 테두리', 'Rounded frame'),
  P('scanlines', '주사선', 'Scan lines', { animated: true }), P('filmGrain', '필름 입자', 'Film grain', { animated: true }), P('sparkles', '반짝이', 'Sparkles', { animated: true }),
  P('heartsFloat', '하트 비행', 'Rising hearts', { animated: true }), P('petals', '꽃잎', 'Petals', { animated: true }), P('bubblesUp', '비눗방울', 'Soap bubbles', { animated: true }),
  P('fog', '안개', 'Fog', { animated: true }), P('wash', '색 덮개', 'Colour wash'), P('confettiFall', '색종이 비', 'Falling confetti', { animated: true }),
  P('corners', '모서리 표시', 'Corner marks'), P('fire', '불꽃', 'Fire', { animated: true }), P('lightning', '번개', 'Lightning', { animated: true }), P('smoke', '연기', 'Smoke', { animated: true }),
];
const BAR_VARIANTS = [
  ['239', '2.39:1', 2.39, '#000000'], ['200', '2:1', 2, '#000000'], ['185', '1.85:1', 1.85, '#000000'], ['276', '2.76:1', 2.76, '#000000'],
  ['43', '4:3', 4 / 3, '#000000'], ['11', '1:1', 1, '#000000'], ['239w', '2.39:1', 2.39, '#ffffff'], ['185w', '1.85:1', 1.85, '#ffffff'],
];
const OVERLAY_ITEMS = [
  ...BAR_VARIANTS.map(([id, label, ratio, color]) => P(`overlay-bars-${id}`, `시네마 바 ${label}${color === '#ffffff' ? ' · 흰색' : ''}`, `Cinema bars ${label}${color === '#ffffff' ? ' · white' : ''}`,
    { cat: 'overlay', generator: { kind: 'bars', colors: [color], ratio } })),
  ...OVERLAY_KINDS.flatMap((k) => OVERLAY_TINTS.map(([tid, tko, ten, color], j) => {
    const next = OVERLAY_TINTS[(j + 3) % OVERLAY_TINTS.length][3];
    const colors = k.id === 'lightLeak' ? [color === '#1e2a5a' ? '#7c5cff' : color, next === '#1e2a5a' ? '#ff5f6d' : next] : k.id === 'confettiFall' ? [color, next, '#ffffff'] : [color];
    return P(`overlay-${k.id}-${tid}`, `${k.ko} · ${tko}`, `${k.en} · ${ten}`, { cat: 'overlay', ...(k.animated ? { animated: true } : {}), generator: { kind: k.id, colors } });
  })),
];

export const EXTRA_BACKGROUNDS = [...SOLID_ITEMS, ...GRADIENT_ITEMS, ...PATTERN_ITEMS, ...ANIMATED_ITEMS, ...NATURE_ITEMS];
export const EXTRA_OVERLAYS = OVERLAY_ITEMS;

/** The category of a library background (the first items carry none: they go by their generator). */
export function categoryOf(item, overlay = false) {
  if (overlay) return 'overlay';
  if (item.cat) return item.cat;
  const kind = item.generator?.kind;
  if (kind === 'solid') return 'solid';
  if (kind === 'linear' || kind === 'radial' || kind === 'gradient') return 'gradient';
  return item.animated ? 'animated' : 'nature';
}

/** The library's backgrounds and overlays by category: [{ id, glyph, items }] (no 'custom'). */
export function groupBackgrounds(backgrounds, overlays) {
  const groups = BACKGROUND_CATEGORIES.filter((c) => c.id !== 'custom').map((c) => ({ ...c, items: [] }));
  const byId = Object.fromEntries(groups.map((g) => [g.id, g]));
  for (const b of backgrounds) byId[categoryOf(b)]?.items.push(b);
  for (const b of overlays) byId.overlay.items.push(b);
  return groups;
}

// ───────────────────────── the user's own backgrounds

/** What a custom background can be. */
export const CUSTOM_TYPES = ['solid', 'linear', 'radial', 'pattern', 'animated'];
export const CUSTOM_MAX = 120;
export const CUSTOM_NAME_MAX = 40;
export const CUSTOM_LIMITS = { angle: [0, 360], scale: [0.4, 3], speed: [0, 3] };
/** How many colours each type uses. */
export const CUSTOM_COLOURS = { solid: 1, linear: 2, radial: 2, pattern: 2, animated: 3 };

const clampNum = (value, [min, max], fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const DEFAULT_COLOURS = ['#2563eb', '#f97316', '#22d3ee'];

/** A fresh custom background draft (the editor starts from this). */
export function defaultCustomBackground(type = 'linear') {
  const kind = CUSTOM_TYPES.includes(type) ? type : 'linear';
  return { id: '', name: '', type: kind, colors: [...DEFAULT_COLOURS], angle: 135, scale: 1, speed: kind === 'pattern' ? 0 : 1, pattern: 'dots', motion: 'aurora' };
}

/** The generator a custom background draws with (what a clip keeps, so it works without the saved item). */
export function customGenerator(item) {
  const d = { ...defaultCustomBackground(item?.type), ...(item ?? {}) };
  const n = CUSTOM_COLOURS[d.type] ?? 2;
  const colors = [...d.colors, ...DEFAULT_COLOURS].slice(0, n);
  switch (d.type) {
    case 'solid': return { kind: 'solid', colors };
    case 'linear': return { kind: 'gradient', shape: 'linear', colors, angle: d.angle };
    case 'radial': return { kind: 'gradient', shape: 'radial', colors };
    case 'pattern': return { kind: 'pattern', pattern: d.pattern, colors, angle: d.angle, scale: d.scale, ...(d.speed > 0 ? { speed: d.speed } : {}) };
    default: {
      // The editor's three colours become the kind's own colour list (dark, colour 1, colour 2).
      const [dark, a, b] = colors;
      return { kind: d.motion, colors: motionColors(d.motion, [dark, a, b, b]), speed: d.speed };
    }
  }
}

/** Checks and repairs one saved custom background; null when it cannot be used. */
export function normalizeCustomBackground(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' && /^custom-[a-z0-9-]{1,40}$/.test(raw.id) ? raw.id : null;
  if (!id) return null;
  const type = CUSTOM_TYPES.includes(raw.type) ? raw.type : null;
  if (!type) return null;
  const base = defaultCustomBackground(type);
  const colors = Array.isArray(raw.colors) ? raw.colors.filter((c) => typeof c === 'string' && HEX.test(c)).map((c) => c.toLowerCase()).slice(0, 3) : [];
  const item = {
    id,
    name: (typeof raw.name === 'string' ? raw.name.trim() : '').slice(0, CUSTOM_NAME_MAX),
    type,
    colors: [...colors, ...base.colors.slice(colors.length)],
    angle: Math.round(clampNum(raw.angle, CUSTOM_LIMITS.angle, base.angle)),
    scale: Math.round(clampNum(raw.scale, CUSTOM_LIMITS.scale, base.scale) * 100) / 100,
    speed: Math.round(clampNum(raw.speed, CUSTOM_LIMITS.speed, base.speed) * 100) / 100,
    pattern: PATTERN_IDS.includes(raw.pattern) ? raw.pattern : base.pattern,
    motion: MOTION_IDS.includes(raw.motion) ? raw.motion : base.motion,
  };
  item.generator = customGenerator(item);
  return item;
}

/** The saved list, repaired: valid items only, no repeated ids, at most CUSTOM_MAX. */
export function normalizeCustomBackgrounds(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const item = normalizeCustomBackground(raw);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
    if (out.length >= CUSTOM_MAX) break;
  }
  return out;
}

/** A new id for a custom background. */
export const newCustomId = (now = Date.now(), random = Math.random) => `custom-${now.toString(36)}-${Math.floor(random() * 1679616).toString(36).padStart(4, '0')}`;

/** Adds or replaces `item` (by id) in `list`; a new item goes to the front. Returns the new list. */
export function saveCustomBackground(list, item, fallbackName = '') {
  const fixed = normalizeCustomBackground({ ...item, name: item?.name?.trim() || fallbackName });
  if (!fixed) return normalizeCustomBackgrounds(list);
  const current = normalizeCustomBackgrounds(list);
  const at = current.findIndex((b) => b.id === fixed.id);
  if (at >= 0) current[at] = fixed;
  else current.unshift(fixed);
  return current.slice(0, CUSTOM_MAX);
}

export const removeCustomBackground = (list, id) => normalizeCustomBackgrounds(list).filter((b) => b.id !== id);

/** A custom background as a library item ({ id, ko, en, generator }), or null. */
export function customBackgroundById(list, id) {
  if (typeof id !== 'string' || !id.startsWith('custom-')) return null;
  const item = (Array.isArray(list) ? list : []).find((b) => b?.id === id);
  if (!item) return null;
  const fixed = normalizeCustomBackground(item);
  return fixed ? { id: fixed.id, ko: fixed.name, en: fixed.name, cat: 'custom', generator: fixed.generator, animated: fixed.type === 'animated' || (fixed.type === 'pattern' && fixed.speed > 0) } : null;
}
