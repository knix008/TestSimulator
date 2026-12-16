// Asset packs: titles, name bars, intros, outros, cards, badges, backgrounds, overlays, colour looks,
// transitions, music and sounds that belong together. A pack is written from a theme (pack-themes.js),
// one of its colour sets and a seed, so nothing is downloaded and nothing runs out: every month has new
// packs, and the same pack is always the same. Packs of the user's own (a made theme, or files with
// saved blocks and media) have the same shape. Pure.
import { Maker } from './blocks.js';
import { customGenerator } from './presets-backgrounds.js';
import { backgroundById, filterById, MUSIC, SHAPE_IDS, STICKERS, transitionById } from './presets.js';
import { musicById, soundById } from './presets-audio.js';
import { PACK_THEMES } from './pack-themes.js';
import { newId } from './project.js';

/** The first month that has packs. */
export const FIRST_MONTH = [2026, 1];
export const PACKS_A_MONTH = 9;
/** What a pack can hold, in the order it is shown. */
export const ITEM_KINDS = [['title', 'textTitle'], ['intro', 'clapper'], ['lower', 'user'], ['card', 'notes'], ['outro', 'flagEnd'], ['badge', 'stickers'], ['block', 'saveBlock'], ['background', 'railBackgrounds'], ['overlay', 'layers'], ['look', 'effects'], ['lut', 'lutFile'], ['transition', 'railTransitions'], ['music', 'music'], ['sound', 'volume'], ['media', 'railMedia']];

/** A repeatable random stream from a string. */
function stream(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  let s = h >>> 0 || 1;
  const next = () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  for (let i = 0; i < 6; i += 1) next();
  return next;
}
const pick = (r, list) => list[Math.floor(r() * list.length)];
export const shuffled = (r, list) => { const a = [...list]; for (let i = a.length - 1; i > 0; i -= 1) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

// ───────────────────────── colours

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const light = (hex) => { const [r, g, b] = rgb(hex).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
/** The colour of `list` that reads best on `ground`. */
const best = (ground, list) => [...list].sort((a, b) => contrast(b, ground) - contrast(a, ground))[0];

const FONTS = {
  sans: { title: '"Segoe UI", "Noto Sans KR", sans-serif', weight: 800 }, gothic: { title: '"Malgun Gothic", "Apple SD Gothic Neo", sans-serif', weight: 800 },
  serif: { title: 'Georgia, "Times New Roman", serif', weight: 600 }, batang: { title: '"Batang", "AppleMyungjo", serif', weight: 700 },
  script: { title: '"Segoe Script", "Comic Sans MS", cursive', weight: 600 }, impact: { title: 'Impact, "Arial Black", sans-serif', weight: 500 }, mono: { title: '"Courier New", monospace', weight: 700 },
};
export const PACK_FONTS = Object.keys(FONTS);

// ───────────────────────── designs: each draws one block from the pack's colours, words and shapes
// `k`: { dark, a, b, light, title (font), say(word index), shape(n), emoji(n), anim(n), back(m, seconds) }.

const words = (k, text, o = {}) => ({ font: k.title, weight: k.weight, shadow: false, ...o, content: text });
/** A text of the pack's own font (Maker.text reads its looks from a style; "plain" adds nothing). */
const say = (m, k, text, start, duration, o = {}) => { const { content, ...rest } = words(k, text, o); return m.text('plain', content, start, duration, rest); };

const TITLES = [
  ['굵은 그림자', 'Bold shadow', (m, k) => { say(m, k, k.say(0), 0, 4, { size: 150, color: k.light, shadow: true, shadowColor: k.dark, shadowBlur: 0, shadowX: 0.05, shadowY: 0.06, animIn: k.anim(0) }); }],
  ['상자 안 제목', 'Boxed', (m, k) => { m.box(0.5, 0.5, 0.64, 0.26, k.a, 0, 4, { animIn: 'wipe' }); say(m, k, k.say(0), 0.25, 3.75, { size: 112, width: 0.6, color: k.on(k.a), animIn: 'slideUp' }); }],
  ['두 줄 막대', 'Two bars', (m, k) => { m.box(0.5, 0.45, 0.66, 0.16, k.a, 0, 4, { animIn: 'slideLeft' }); m.box(0.5, 0.6, 0.46, 0.1, k.dark, 0.2, 3.8, { animIn: 'slideRight' }); say(m, k, k.say(0), 0.3, 3.7, { y: 0.45, size: 92, width: 0.62, color: k.on(k.a) }); say(m, k, k.say(1), 0.5, 3.5, { y: 0.6, size: 42, width: 0.44, weight: 600, color: k.light }); }],
  ['외곽선 제목', 'Outlined', (m, k) => { say(m, k, k.say(0), 0, 4, { size: 150, color: k.light, stroke: k.a, strokeWidth: 5, stroke2: k.dark, stroke2Width: 4, animIn: k.anim(1) }); }],
  ['도형 위 제목', 'On a shape', (m, k) => { m.box(0.5, 0.48, 0.46, 0.46 * m.wide, k.a, 0, 4, { kind: k.shape(0), animIn: 'zoomIn' }); m.box(0.5, 0.5, 0.58, 0.17, k.dark, 0.2, 3.8, { animIn: 'wipe', opacity: 0.92 }); say(m, k, k.say(0), 0.35, 3.65, { size: 92, width: 0.54, color: k.light, animIn: 'fade' }); }],
  ['밑줄 긋기', 'Underlined', (m, k) => { say(m, k, k.say(0), 0, 4, { y: 0.47, size: 122, color: k.light, shadow: true, animIn: 'slideUp' }); m.box(0.5, 0.59, 0.4, 0.014, k.a, 0.3, 3.7, { kind: 'rounded', animIn: 'wipe' }); say(m, k, k.say(1), 0.6, 3.4, { y: 0.655, size: 42, weight: 500, color: k.light, shadow: true }); }],
  ['틀 안 제목', 'Framed', (m, k) => { m.box(0.5, 0.5, 0.62, 0.38, k.dark, 0, 4, { animIn: 'fade', opacity: 0.55 }); m.box(0.5, 0.5, 0.58, 0.33, '', 0.1, 3.9, { stroke: k.a, strokeWidth: 5, animIn: 'zoomIn' }); say(m, k, k.say(0), 0.35, 3.65, { y: 0.47, size: 96, width: 0.54, color: k.light }); say(m, k, k.say(1), 0.6, 3.4, { y: 0.585, size: 38, width: 0.5, weight: 500, color: k.accent(k.dark) }); }],
  ['그라데이션 제목', 'Gradient', (m, k) => { say(m, k, k.say(0), 0, 4, { size: 152, color: k.light, gradient: k.a, stroke: k.dark, strokeWidth: 2.5, shadow: true, animIn: 'zoomIn' }); }],
  ['알약 제목', 'Pill', (m, k) => { m.box(0.5, 0.5, 0.6, 0.2, k.light, 0, 4, { kind: 'rounded', animIn: 'pop' }); say(m, k, k.say(0), 0.2, 3.8, { size: 88, width: 0.55, color: k.ink }); m.sticker(k.emoji(0), 0.4, 3.6, { x: 0.82, y: 0.385, scale: 0.42, animIn: 'bounce' }); }],
  ['입체 제목', 'Raised', (m, k) => { say(m, k, k.say(0), 0, 4, { size: 156, color: k.a, depth: 0.07, depthColor: k.dark, stroke: k.light, strokeWidth: 2, animIn: 'drop' }); }],
];
const LOWERS = [
  ['색 막대', 'Colour bar', (m, k) => { m.box(0.25, 0.83, 0.42, 0.14, k.a, 0, 5, { animIn: 'wipe' }); m.box(0.035, 0.83, 0.012, 0.14, k.b, 0, 5, { animIn: 'slideUp' }); k.name(m, 0.255, 0.803, 0.872, k.on(k.a)); }],
  ['흰 카드', 'White card', (m, k) => { m.box(0.25, 0.83, 0.42, 0.16, k.light, 0, 5, { kind: 'rounded', animIn: 'slideUp' }); m.box(0.085, 0.83, 0.07, 0.07 * m.wide, k.a, 0.15, 4.85, { kind: k.shape(1), animIn: 'pop' }); k.name(m, 0.29, 0.8, 0.868, k.ink, 0.32); }],
  ['겹친 막대', 'Stacked bars', (m, k) => { m.box(0.23, 0.8, 0.38, 0.09, k.dark, 0, 5, { animIn: 'slideLeft' }); m.box(0.19, 0.88, 0.3, 0.06, k.a, 0.15, 4.85, { animIn: 'slideLeft' }); m.text('plain', k.person(m), 0.3, 4.7, { font: k.title, x: 0.23, y: 0.8, size: 50, align: 'left', width: 0.35, weight: 800, color: k.light, shadow: false, animIn: 'fade' }); m.text('plain', k.role(m), 0.4, 4.6, { x: 0.19, y: 0.88, size: 30, align: 'left', width: 0.27, weight: 600, color: k.on(k.a), shadow: false, animIn: 'fade' }); }],
  ['밑줄', 'Line', (m, k) => { k.name(m, 0.27, 0.79, 0.885, k.light, 0.4, true); m.box(0.2, 0.838, 0.26, 0.008, k.a, 0.2, 4.8, { animIn: 'wipe' }); }],
  ['도형 이름표', 'Shape tag', (m, k) => { m.box(0.11, 0.82, 0.12, 0.12 * m.wide, k.a, 0, 5, { kind: k.shape(0), animIn: 'spin' }); m.sticker(k.emoji(1), 0.25, 4.75, { x: 0.11, y: 0.82, scale: 0.38 }); k.name(m, 0.37, 0.79, 0.86, k.light, 0.38, true); }],
  ['오른쪽 이름표', 'Right side', (m, k) => { m.box(0.76, 0.83, 0.42, 0.14, k.dark, 0, 5, { animIn: 'slideRight', opacity: 0.9 }); m.box(0.972, 0.83, 0.008, 0.14, k.a, 0.1, 4.9, { animIn: 'slideDown' }); k.name(m, 0.755, 0.803, 0.872, k.light, 0.38, false, 'right'); }],
];
const INTROS = [
  ['도형 인트로', 'Shape intro', (m, k) => { k.back(m, 5); m.box(0.5, 0.5, 0.52, 0.52 * m.wide, k.a, 0.1, 4.9, { kind: k.shape(0), animIn: 'spin', layer: 2 }); m.box(0.5, 0.5, 0.7, 0.22, k.dark, 0.5, 4.5, { animIn: 'wipe', opacity: 0.94 }); say(m, k, k.say(0), 0.8, 4.2, { size: 118, width: 0.66, color: k.light, animIn: 'slideUp' }); say(m, k, k.say(1), 1.3, 3.7, { y: 0.69, size: 46, weight: 500, color: k.light, shadow: true }); }],
  ['그림 인트로', 'Picture intro', (m, k) => { k.back(m, 5); [[0.16, 0.24], [0.84, 0.24], [0.16, 0.78], [0.84, 0.78]].forEach(([x, y], i) => m.sticker(k.emoji(i), 0.2 + i * 0.2, 4.8 - i * 0.2, { x, y, scale: 0.75, animIn: 'bounce' })); say(m, k, k.say(0), 0.6, 4.4, { size: 140, color: k.light, stroke: k.dark, strokeWidth: 4, animIn: 'pop' }); }],
  ['커튼 인트로', 'Curtain intro', (m, k) => { m.box(0.25, 0.5, 0.52, 1.04, k.a, 0, 5, { animIn: 'slideRight', layer: 0 }); m.box(0.75, 0.5, 0.52, 1.04, k.b, 0, 5, { animIn: 'slideLeft', layer: 0 }); m.box(0.5, 0.5, 0.74, 0.34, k.dark, 0.5, 4.5, { animIn: 'zoomIn' }); say(m, k, k.say(0), 0.8, 4.2, { y: 0.47, size: 112, width: 0.68, color: k.light }); say(m, k, k.say(1), 1.1, 3.9, { y: 0.59, size: 42, width: 0.6, weight: 500, color: k.accent(k.dark) }); }],
  ['줄 인트로', 'Striped intro', (m, k) => { k.back(m, 5); for (let i = 0; i < 5; i += 1) m.box(0.5, 0.1 + i * 0.2, 1.04, 0.19, [k.a, k.b, k.dark][i % 3], 0.1 * i, 1.6, { animIn: i % 2 ? 'slideLeft' : 'slideRight', animOut: i % 2 ? 'slideRight' : 'slideLeft', layer: 6 }); say(m, k, k.say(0), 1.4, 3.6, { size: 150, color: k.light, shadow: true, shadowColor: k.dark, animIn: 'zoomIn', layer: 4 }); }],
];
const OUTROS = [
  ['끝인사', 'Goodbye', (m, k) => { k.back(m, 5); m.sticker(k.emoji(0), 0.2, 4.8, { y: 0.27, scale: 0.9, animIn: 'bounce' }); say(m, k, k.say(2), 0.4, 4.6, { y: 0.54, size: 108, color: k.light, stroke: k.dark, strokeWidth: 3, animIn: 'slideUp' }); m.box(0.5, 0.66, 0.2, 0.01, k.light, 0.7, 4.3, { animIn: 'wipe' }); say(m, k, m.say('내 채널 이름', 'My channel'), 0.9, 4.1, { y: 0.74, size: 46, weight: 600, color: k.light, shadow: true }); }],
  ['다음 영상', 'Watch next', (m, k) => { k.back(m, 8); say(m, k, k.say(2), 0.2, 7.8, { y: 0.14, size: 78, color: k.light, shadow: true, animIn: 'slideDown' }); for (const [i, x] of [0.27, 0.73].entries()) m.box(x, 0.52, 0.4, 0.4, k.dark, 0.4 + i * 0.2, 7.6 - i * 0.2, { kind: 'rounded', stroke: i ? k.b : k.a, strokeWidth: 8, animIn: 'pop', opacity: 0.8 }); m.sticker('subscribe', 1, 7, { y: 0.88, scale: 0.8 }); }],
];
const CARDS = [
  ['점 세 개', 'Three points', (m, k) => { k.back(m, 6); m.box(0.5, 0.5, 0.78, 0.74, k.dark, 0.1, 5.9, { kind: 'rounded', animIn: 'zoomIn', opacity: 0.92 }); say(m, k, k.say(1), 0.3, 5.7, { y: 0.24, size: 66, width: 0.7, color: k.accent(k.dark) }); for (let i = 0; i < 3; i += 1) { m.box(0.19, 0.42 + i * 0.15, 0.04, 0.04 * m.wide, [k.a, k.b, k.light][i], 0.6 + i * 0.4, 5.4 - i * 0.4, { kind: k.shape(i), animIn: 'pop' }); m.text('plain', m.say(`${['첫', '두', '세'][i]} 번째 내용을 쓰세요`, `Write point ${i + 1} here`), 0.7 + i * 0.4, 5.3 - i * 0.4, { x: 0.53, y: 0.42 + i * 0.15, size: 46, width: 0.58, align: 'left', weight: 600, color: k.light, shadow: false, animIn: 'slideLeft' }); } }],
  ['말풍선', 'Quote', (m, k) => { k.back(m, 5); m.box(0.5, 0.47, 0.72, 0.5, k.light, 0.1, 4.9, { kind: 'bubble_rounded_bl', animIn: 'pop' }); say(m, k, m.say('마음에 남는 한마디를\n여기에 적으세요', 'Write the words\nthat stay with you'), 0.4, 4.6, { y: 0.44, size: 68, width: 0.62, color: k.ink, animIn: 'fade' }); m.sticker(k.emoji(2), 0.6, 4.4, { x: 0.15, y: 0.84, scale: 0.7, animIn: 'bounce' }); }],
  ['숫자', 'Number', (m, k) => { k.back(m, 4); m.box(0.5, 0.45, 0.4, 0.4 * m.wide, k.dark, 0, 4, { kind: k.shape(1), animIn: 'zoomIn', opacity: 0.9 }); say(m, k, '100', 0.3, 3.7, { y: 0.45, size: 210, width: 0.4, color: k.accent(k.dark), animIn: 'bounce' }); say(m, k, k.say(1), 0.7, 3.3, { y: 0.87, size: 58, color: k.light, shadow: true }); }],
];
const BADGES = [
  ['도장', 'Seal', (m, k) => { m.box(0.5, 0.5, 0.2, 0.2 * m.wide, k.a, 0, 4, { kind: 'seal20', animIn: 'spin' }); m.box(0.5, 0.5, 0.16, 0.16 * m.wide, '', 0.1, 3.9, { kind: 'ellipse', stroke: k.on(k.a), strokeWidth: 3, animIn: 'zoomIn' }); m.sticker(k.emoji(0), 0.2, 3.8, { scale: 0.6 }); }],
  ['리본', 'Ribbon', (m, k) => { m.box(0.5, 0.5, 0.34, 0.13, k.a, 0, 4, { kind: 'ribbon_notch_b', animIn: 'wipe' }); say(m, k, k.say(2), 0.25, 3.75, { size: 42, width: 0.26, y: 0.49, color: k.on(k.a), weight: 700 }); }],
  ['그림 원', 'Picture disc', (m, k) => { m.box(0.5, 0.5, 0.18, 0.18 * m.wide, k.dark, 0, 4, { kind: 'ellipse', stroke: k.b, strokeWidth: 8, animIn: 'pop' }); m.sticker(k.emoji(1), 0.2, 3.8, { scale: 0.75, animIn: 'bounce' }); }],
  ['도형과 그림', 'Shape and picture', (m, k) => { m.box(0.5, 0.5, 0.2, 0.2 * m.wide, k.b, 0, 4, { kind: k.shape(0), animIn: 'zoomIn' }); m.sticker(k.emoji(2), 0.2, 3.8, { scale: 0.7, animIn: 'drop' }); }],
  ['말풍선 그림', 'Bubble', (m, k) => { m.box(0.5, 0.5, 0.24, 0.2 * m.wide, k.light, 0, 4, { kind: 'bubble_cloud_bl', animIn: 'pop' }); m.sticker(k.emoji(3), 0.2, 3.8, { y: 0.48, scale: 0.62 }); }],
  ['터짐', 'Burst', (m, k) => { m.box(0.5, 0.5, 0.24, 0.24 * m.wide, k.a, 0, 4, { kind: 'burst16_70', animIn: 'pop' }); say(m, k, m.say('최고!', 'WOW!'), 0.15, 3.85, { size: 62, width: 0.2, color: k.on(k.a), animIn: 'bounce' }); }],
];
const DESIGNS = { title: TITLES, lower: LOWERS, intro: INTROS, outro: OUTROS, card: CARDS, badge: BADGES };
const COUNTS = { title: 6, intro: 2, lower: 4, card: 2, outro: 1, badge: 5 };
const ANIMS = ['pop', 'zoomIn', 'slideUp', 'bounce', 'drop', 'blur', 'wipe', 'flicker'];
const FAMILIES = ['overlay-vignette', 'overlay-lightLeak', 'overlay-frame', 'overlay-sparkles', 'overlay-filmGrain'];

const themes = new Map(PACK_THEMES.map((x) => [x.id, x]));
export const themeById = (id) => themes.get(id) ?? null;
const real = (list, ok, fallback) => { const good = list.filter(ok); return good.length ? good : fallback; };
const shapeIds = new Set(SHAPE_IDS);
const stickerIds = new Set(STICKERS.map((s) => s.id));
/** A sticker of the library, or any emoji by its code ("e1f338"; render/graphics-more.js draws both). */
const isSticker = (id) => stickerIds.has(id) || /^e(1f[0-9a-f]{3}|2[0-9a-f]{3})$/.test(id);

/** A pack from a theme and a seed: its name, colours and items. `spec`: a theme of the user's own. */
export function makePack(theme, seed, { id = `${theme.id}-${seed}`, palette = null } = {}) {
  const r = stream(`pack:${theme.id}:${seed}`);
  const pal = palette ?? theme.pals[typeof seed === 'number' ? seed % theme.pals.length : Math.floor(r() * theme.pals.length)];
  const [pko, pen, dark, a, b, lightOne] = pal;
  const swap = r() < 0.35;
  const colours = { dark, a: swap ? b : a, b: swap ? a : b, light: lightOne };
  const items = [];
  const add = (kind, ko, en, o) => items.push({ id: `${kind}${items.filter((i) => i.kind === kind).length + 1}`, kind, ko, en, ...o });
  for (const [kind, n] of Object.entries(COUNTS)) for (const i of shuffled(r, DESIGNS[kind].map((_, x) => x)).slice(0, n)) add(kind, DESIGNS[kind][i][0], DESIGNS[kind][i][1], { design: i, seed: Math.floor(r() * 1e6) });
  const { dark: d, a: x, b: y, light: l } = colours;
  const angle = Math.round(r() * 8) * 45;
  add('background', '그라데이션', 'Gradient', { generator: customGenerator({ type: 'linear', colors: [x, y], angle }) });
  add('background', '깊은 그라데이션', 'Deep gradient', { generator: customGenerator({ type: 'radial', colors: [x, d] }) });
  theme.motions.forEach((motion, i) => add('background', `움직이는 배경 ${i + 1}`, `Moving ${i + 1}`, { generator: customGenerator({ type: 'animated', motion, colors: [d, x, y], speed: [1, 0.7, 1.2][i % 3] }) }));
  theme.patterns.slice(0, 3).forEach((pattern, i) => add('background', `무늬 ${i + 1}`, `Pattern ${i + 1}`, { generator: customGenerator({ type: 'pattern', pattern, colors: [[l, x], [d, y], [x, l]][i], scale: [1, 0.7, 1.4][i], angle: pattern === 'stripes' ? 45 : 0, speed: 0 }) }));
  for (const family of shuffled(r, FAMILIES).slice(0, 3)) { const of = backgroundById(`${family}-${pick(r, ['white', 'warm', 'gold', 'pink', 'blue', 'mint', 'violet', 'navy'])}`); if (of) add('overlay', of.ko, of.en, { generator: { ...of.generator } }); }
  theme.looks.filter((f) => filterById(f)?.id === f).forEach((filter, i) => { const f = filterById(filter); add('look', f.ko, f.en, { filter, amount: [1, 0.8, 0.65][i % 3] }); });
  theme.trans.filter((id2) => transitionById(id2)?.id === id2).forEach((id2) => { const tr = transitionById(id2); add('transition', tr.ko, tr.en, { transition: id2, icon: tr.icon }); });
  for (let i = 0; i < 3; i += 1) { const genre = theme.genres[i % theme.genres.length]; const track = musicById(`new:${genre}:${theme.id}-${seed}-${i}`) ?? MUSIC[0]; add('music', track.ko, track.en, { music: track.id, bpm: track.bpm, seconds: track.seconds }); }
  theme.sounds.filter((s) => soundById(s)).forEach((s) => { const so = soundById(s); add('sound', so.ko, so.en, { sound: s, seconds: so.seconds }); });
  return { id, theme, seed, ko: theme.ko, en: theme.en, pko, pen, colours, items };
}

/** The drawing board of a pack's designs: its colours, words, shapes and pictures in this item's order. */
function kitOf(pack, item) {
  const r = stream(`item:${pack.id}:${item.id}:${item.seed ?? 0}`);
  const { theme, colours: { dark, a, b, light: l } } = pack;
  const shapes = shuffled(r, real(theme.shapes, (s) => shapeIds.has(s), ['rounded', 'ellipse']));
  const emoji = shuffled(r, real(theme.emoji, isSticker, ['sparkle', 'starBurst']));
  const anims = shuffled(r, ANIMS);
  const motion = pick(r, theme.motions);
  const look = FONTS[theme.font] ?? FONTS.sans;
  const k = {
    dark, a, b, light: l, title: look.title, weight: look.weight, ink: best(l, [dark, '#111827']),
    on: (ground) => best(ground, [l, dark, '#ffffff', '#111111']),
    accent: (ground) => best(ground, [a, b]),
    shape: (n) => shapes[n % shapes.length], emoji: (n) => emoji[n % emoji.length], anim: (n) => anims[n % anims.length],
    back: (m, seconds) => m.add('background', 0, seconds, 0, { generator: customGenerator({ type: 'animated', motion, colors: [dark, a, b], speed: 1 }) }),
    person: (m) => m.say('홍길동', 'Alex Kim'), role: (m) => m.say('직책 또는 설명', 'Role or description'),
  };
  k.name = (m, x, y1, y2, color, width = 0.38, shadow = false, align = 'left') => {
    m.text('plain', k.person(m), 0.3, 4.7, { font: k.title, x, y: y1, size: 54, align, width, weight: 800, color, shadow, animIn: align === 'left' ? 'slideLeft' : 'slideRight' });
    m.text('plain', k.role(m), 0.45, 4.55, { x, y: y2, size: 32, align, width, weight: 500, color, shadow, animIn: 'fade' });
  };
  return k;
}

/** The clips of an item for a project of this size: { duration, clips (with layers), media }, or null when it is no block. */
export function packBlock(pack, item, { language = 'ko', width = 1920, height = 1080 } = {}) {
  const design = DESIGNS[item.kind]?.[item.design];
  const m = new Maker({ language, width, height, media: [] });
  if (design) {
    const k = kitOf(pack, item);
    k.say = (n) => { const w = pack.theme.words[n]; return language === 'en' ? w[1] : w[0]; };
    design[2](m, k);
  } else if (item.kind === 'background' || item.kind === 'overlay') m.add('background', 0, 5, 0, { generator: { ...item.generator }, name: language === 'en' ? item.en : item.ko });
  else return null;
  return m.done();
}

// ───────────────────────── the shelf: what there is this month, and before

const monthIndex = ([y, m]) => y * 12 + m - 1;
/** [[year, month] …] from this month back to the first. */
export function monthsUntil(now = new Date()) {
  const last = Math.max(monthIndex([now.getFullYear(), now.getMonth() + 1]), monthIndex(FIRST_MONTH));
  const out = [];
  for (let i = last; i >= monthIndex(FIRST_MONTH); i -= 1) out.push([Math.floor(i / 12), (i % 12) + 1]);
  return out;
}

/** Themes that belong to their months only. */
const ONLY_IN_SEASON = new Set(['blossom', 'summer', 'autumn', 'winter', 'yearend', 'newyear', 'moon', 'spooky']);
/** The packs that came out in a month: themes in season first, then others in turn. */
export function packsOfMonth(year, month) {
  const n = monthIndex([year, month]);
  const season = shuffled(stream(`season:${n}`), PACK_THEMES.filter((x) => x.months?.includes(month))).sort((x, y) => ONLY_IN_SEASON.has(y.id) - ONLY_IN_SEASON.has(x.id)).slice(0, 4);
  // The others take turns: all of them come round in four months, in another order every time.
  const others = shuffled(stream(`round:${Math.floor(n / 4)}`), PACK_THEMES.filter((x) => !ONLY_IN_SEASON.has(x.id)));
  const rest = Array.from({ length: others.length }, (_, i) => others[((n % 4) * 6 + i) % others.length]).filter((x) => !season.includes(x)).slice(0, PACKS_A_MONTH - season.length);
  return [...season, ...rest].map((x) => makePack(x, n));
}

/** One pack by its id ("blossom-24315"), or null. */
export function packById(id) {
  const [, theme, seed] = /^([a-z]+)-(\d{1,6})$/.exec(String(id)) ?? [];
  return themes.has(theme) ? makePack(themes.get(theme), Number(seed)) : null;
}
/** A pack of every theme that is always there. */
export const everydayPacks = () => PACK_THEMES.map((x, i) => makePack(x, i + 1));

// ───────────────────────── packs of the user's own

const HEX = /^#[0-9a-f]{6}$/i;
const line = (v, max = 60) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').trim().slice(0, max);
/** A made theme as it is kept: checked and repaired; null when it cannot be used. */
export function normalizeMade(raw) {
  const base = themes.get(raw?.base);
  if (!base || !/^my-[a-z0-9-]{1,40}$/.test(raw.id ?? '') || !line(raw.name)) return null;
  const colors = Array.isArray(raw.colors) ? raw.colors.slice(0, 4) : [];
  if (colors.length !== 4 || !colors.every((c) => HEX.test(c))) return null;
  const said = Array.isArray(raw.words) ? raw.words.slice(0, 3).map((w) => line(w)) : [];
  return {
    id: raw.id, name: line(raw.name), base: base.id, colors: colors.map((c) => c.toLowerCase()), seed: Math.max(0, Math.min(999999, Math.round(Number(raw.seed) || 0))),
    font: PACK_FONTS.includes(raw.font) ? raw.font : base.font, words: [0, 1, 2].map((i) => said[i] || ''),
    emoji: (Array.isArray(raw.emoji) ? raw.emoji : []).filter(isSticker).slice(0, 8),
  };
}
export function packOfMade(raw) {
  const made = normalizeMade(raw);
  if (!made) return null;
  const base = themes.get(made.base);
  const theme = { ...base, id: made.id, ko: made.name, en: made.name, font: made.font, emoji: made.emoji.length ? made.emoji : base.emoji, words: made.words.map((w, i) => (w ? [w, w] : i ? base.words[i] : [made.name, made.name])) };
  return { ...makePack(theme, made.seed, { id: made.id, palette: ['', '', ...made.colors] }), made };
}
/** An id for a pack of the user's own: "my-…" (a recipe) or "file-…" (from a file). */
export const newPackId = (kind) => `${kind}-${newId('k').replace(/[^a-z0-9]/gi, '').toLowerCase()}`;
/** The sticker id of an emoji character ("🌸" → "e1f338"), or null. */
export function stickerOfEmoji(char) { const id = `e${[...String(char)][0]?.codePointAt(0).toString(16)}`; return isSticker(id) ? id : null; }

// ───────────────────────── packs thought up by an AI

/** The JSON object in an AI's answer; undefined when there is none. */
export function readIdea(text) {
  const s = String(text ?? '');
  try { return JSON.parse(s.slice(s.indexOf('{'), s.lastIndexOf('}') + 1)); } catch { return undefined; }
}
/** An AI's idea as a recipe: what is missing or unreadable comes from the theme it is closest to. Null when it is no idea. */
export function ideaToMade(idea, topic = '', seed = Math.floor(Math.random() * 100000)) {
  if (!idea || typeof idea !== 'object') return null;
  const theme = themes.get(idea.base) ?? PACK_THEMES[0];
  const own = Object.values(makePack(theme, seed).colours);
  const colors = [0, 1, 2, 3].map((i) => (HEX.test(idea.colors?.[i] ?? '') ? idea.colors[i] : own[i]));
  // Letters are light on dark: a pair that cannot be read is replaced.
  if (contrast(colors[0], colors[3]) < 5) { colors[0] = own[0]; colors[3] = own[3]; }
  const list = (v) => (Array.isArray(v) ? v : []);
  return normalizeMade({ id: newPackId('my'), name: String(idea.name || topic).slice(0, 60), base: theme.id, colors, font: idea.font, words: list(idea.words), seed, emoji: list(idea.emoji).map(stickerOfEmoji).filter(Boolean) });
}
