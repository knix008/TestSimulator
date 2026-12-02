// package designfile — theme parts of the Design tab (PowerPoint Design › Variants / Colors /
// Fonts / Effects / Background Styles). DOM-free (tests run in Node).
//
//   theme.colors   bg (lt1), text (dk1), title (dk2), bg2 (lt2), accent1..6, link (hlink), folLink (folHlink)
//   theme.fonts    heading / body = CSS stacks; latinHeading, latinBody, eaHeading, eaBody = the names
//   theme.effects  [subtle, moderate, intense] effect styles ({ shadow, glow, softEdge, reflection, format3d })
//   theme.colorSet / fontSet / effectSet = ids of the gallery entries (custom sets: 'custom:<id>')
//   theme.bgStyle  0 = the theme's own background, 1..12 = Background Styles gallery index
import { mix, luminance } from '../core/util.js';

/** The 12 theme colour slots (OOXML clrScheme order) ↔ the document theme's colour keys. */
export const SLOTS = [
  { slot: 'dk1', key: 'text', ko: '텍스트/배경 - 어둡게 1', en: 'Text/Background - Dark 1' },
  { slot: 'lt1', key: 'bg', ko: '텍스트/배경 - 밝게 1', en: 'Text/Background - Light 1' },
  { slot: 'dk2', key: 'title', ko: '텍스트/배경 - 어둡게 2', en: 'Text/Background - Dark 2' },
  { slot: 'lt2', key: 'bg2', ko: '텍스트/배경 - 밝게 2', en: 'Text/Background - Light 2' },
  { slot: 'accent1', key: 'accent1', ko: '강조 1', en: 'Accent 1' },
  { slot: 'accent2', key: 'accent2', ko: '강조 2', en: 'Accent 2' },
  { slot: 'accent3', key: 'accent3', ko: '강조 3', en: 'Accent 3' },
  { slot: 'accent4', key: 'accent4', ko: '강조 4', en: 'Accent 4' },
  { slot: 'accent5', key: 'accent5', ko: '강조 5', en: 'Accent 5' },
  { slot: 'accent6', key: 'accent6', ko: '강조 6', en: 'Accent 6' },
  { slot: 'hlink', key: 'link', ko: '하이퍼링크', en: 'Hyperlink' },
  { slot: 'folHlink', key: 'folLink', ko: '열어 본 하이퍼링크', en: 'Followed Hyperlink' },
];

const CS = (id, ko, en, hex) => {
  const v = hex.split(' ').map((x) => `#${x.toLowerCase()}`);
  return { id, ko, en, slots: Object.fromEntries(SLOTS.map((s, i) => [s.slot, v[i]])) };
};
// dk1 lt1 dk2 lt2 accent1..6 hlink folHlink (Office colour sets + a few Korean palettes)
export const COLOR_SETS = [
  CS('office', 'Office', 'Office', '000000 FFFFFF 44546A E7E6E6 4472C4 ED7D31 A5A5A5 FFC000 5B9BD5 70AD47 0563C1 954F72'),
  CS('office2023', 'Office 2023', 'Office 2023', '000000 FFFFFF 0E2841 E8E8E8 156082 E97132 196B24 0F9ED5 A02B93 4EA72E 467886 96607D'),
  CS('office2007', 'Office 2007 - 2010', 'Office 2007 - 2010', '000000 FFFFFF 1F497D EEECE1 4F81BD C0504D 9BBB59 8064A2 4BACC6 F79646 0000FF 800080'),
  CS('grayscale', '회색조', 'Grayscale', '000000 FFFFFF 000000 F8F8F8 DDDDDD B2B2B2 969696 808080 5F5F5F 4D4D4D 5F5F5F 919191'),
  CS('blueWarm', '따뜻한 파랑', 'Blue Warm', '000000 FFFFFF 242852 ACCBF9 4A66AC 629DD1 297FD5 7F8FA9 5AA2AE 9D90A0 9454C3 3EBBF0'),
  CS('blue', '파랑', 'Blue', '000000 FFFFFF 17406D DBEFF9 0F6FC6 009DD9 0BD0D9 10CF9B 7CCA62 A5C249 F49100 85DFD0'),
  CS('blue2', '파랑 II', 'Blue II', '000000 FFFFFF 335B74 DFE3E5 1CADE4 2683C6 27CED7 42BA97 3E8853 62A39F 6B9F25 B26B02'),
  CS('blueGreen', '청록', 'Blue Green', '000000 FFFFFF 373545 CEDBE6 3494BA 58B6C0 75BDA7 7A8C8E 84ACB6 2683C6 6B9F25 9F6715'),
  CS('green', '녹색', 'Green', '000000 FFFFFF 455F51 E3DED1 549E39 8AB833 C0CF3A 029676 4AB5C4 0989B1 6B9F25 BA6906'),
  CS('greenYellow', '연두', 'Green Yellow', '000000 FFFFFF 455F51 E3DED1 99CB38 63A537 37A76F 44C1A3 4EB3CF 51C3F9 EE7B08 977B2D'),
  CS('yellow', '노랑', 'Yellow', '000000 FFFFFF 39302A E5DEDB FFCA08 F8931D CE8D3E EC7016 E64823 9C6A6A 2998E3 7F723D'),
  CS('yellowOrange', '노랑 주황', 'Yellow Orange', '000000 FFFFFF 4E3B30 FBEEC9 F0A22E A5644E B58B80 C3986D A19574 C17529 AD1F1F FFC42F'),
  CS('orange', '주황', 'Orange', '000000 FFFFFF 637052 CCDDEA E48312 BD582C 865640 9B8357 C2BC80 94A088 2998E3 8C8C8C'),
  CS('orangeRed', '주황 빨강', 'Orange Red', '000000 FFFFFF 696464 E9E5DC D34817 9B2D1F A28E6A 956251 918485 855D5D CC9900 96A9A9'),
  CS('redOrange', '빨강 주황', 'Red Orange', '000000 FFFFFF 505046 EEECE1 E84C22 FFBD47 B64926 FF8427 CC9900 B22600 CC9900 666699'),
  CS('red', '빨강', 'Red', '000000 FFFFFF 323232 E5C243 A5300F D55816 E19825 B19C7D 7F5F52 B27D49 6B9F25 B26B02'),
  CS('redViolet', '빨강 보라', 'Red Violet', '000000 FFFFFF 454551 D8D9DC E32D91 C830CC 4EA6DC 4775E7 8971E1 D54773 6B9F25 8C8C8C'),
  CS('violet', '보라', 'Violet', '000000 FFFFFF 373545 DCD8DC AD84C6 8784C7 5D739A 6997AF 84ACB6 6F8183 69A020 8C8C8C'),
  CS('violet2', '보라 II', 'Violet II', '000000 FFFFFF 632E62 EAE5EB 92278F 9B57D3 755DD9 665EB8 45A5ED 5982DB 0066FF 666699'),
  CS('median', '중앙값', 'Median', '000000 FFFFFF 775F55 EBDDC3 94B6D2 DD8047 A5AB81 D8B25C 7BA79D 968C8C F7B615 704404'),
  CS('paper', '종이', 'Paper', '000000 FFFFFF 444D26 FEFAC9 A5B592 F3A447 E7BC29 D092A7 9C85C0 809EC2 8E58B6 7F6F6F'),
  CS('marquee', '마키', 'Marquee', '000000 FFFFFF 5E5E5E DDDDDD 418AB3 A6B727 F69200 838383 FEC306 DF5327 F59E00 B2B2B2'),
  CS('slipstream', '슬립스트림', 'Slipstream', '000000 FFFFFF 212745 B4DCFA 4E67C8 5ECCF3 A7EA52 5DCEAF FF8021 F14124 56C7AA 59A8D1'),
  CS('aspect', '측면', 'Aspect', '000000 FFFFFF 323232 E3DED1 F07F09 9F2936 1B587C 4E8542 604878 C19859 6B9F25 B26B02'),
  CS('dancheong', '단청', 'Dancheong', '1B1B1B FFFFFF 1F3B5A F3EAD7 C8102E 0F7B5F F2B705 1D4E89 E46C0A 6A2C70 1D4E89 6A2C70'),
  CS('hanok', '한옥', 'Hanok', '2B2118 FBF7EF 5B3A1E EFE4CF 8C5A2B 3F6B4E B8862B 7A3E2B 4E6E8E A35D3A 3F6B9A 7A4E6A'),
];

const FS = (id, ko, en, latinHeading, latinBody, eaHeading = '맑은 고딕', eaBody = eaHeading, generic = 'sans-serif') => ({ id, ko, en, latinHeading, latinBody, eaHeading, eaBody, generic });
// heading / body (Latin) + East Asian (Korean) faces
export const FONT_SETS = [
  FS('office', 'Office', 'Office', 'Calibri Light', 'Calibri'),
  FS('office2007', 'Office 2007 - 2010', 'Office 2007 - 2010', 'Cambria', 'Calibri'),
  FS('calibri', 'Calibri', 'Calibri', 'Calibri', 'Calibri'),
  FS('arial', 'Arial', 'Arial', 'Arial', 'Arial', '굴림', '굴림'),
  FS('corbel', 'Corbel', 'Corbel', 'Corbel', 'Corbel'),
  FS('candara', 'Candara', 'Candara', 'Candara', 'Candara'),
  FS('franklin', 'Franklin Gothic', 'Franklin Gothic', 'Franklin Gothic Medium', 'Franklin Gothic Book'),
  FS('centuryGothic', 'Century Gothic', 'Century Gothic', 'Century Gothic', 'Century Gothic'),
  FS('twCen', 'Tw Cen MT', 'Tw Cen MT', 'Tw Cen MT', 'Tw Cen MT'),
  FS('cambria', 'Cambria', 'Cambria', 'Cambria', 'Cambria', '바탕', '바탕', 'serif'),
  FS('georgia', 'Georgia', 'Georgia', 'Georgia', 'Georgia', '바탕', '바탕', 'serif'),
  FS('garamond', 'Garamond', 'Garamond', 'Garamond', 'Garamond', '바탕', '바탕', 'serif'),
  FS('constantia', 'Constantia-Franklin Gothic', 'Constantia-Franklin Gothic', 'Constantia', 'Franklin Gothic Book', '바탕', '맑은 고딕', 'serif'),
  FS('trebuchet', 'Trebuchet MS', 'Trebuchet MS', 'Trebuchet MS', 'Trebuchet MS'),
  FS('gillSans', 'Gill Sans MT', 'Gill Sans MT', 'Gill Sans MT', 'Gill Sans MT'),
  FS('palatino', 'Palatino Linotype', 'Palatino Linotype', 'Palatino Linotype', 'Palatino Linotype', '바탕', '바탕', 'serif'),
  FS('rockwell', 'Rockwell', 'Rockwell', 'Rockwell', 'Rockwell', '바탕', '맑은 고딕', 'serif'),
  FS('segoe', 'Segoe UI', 'Segoe UI', 'Segoe UI Semibold', 'Segoe UI'),
  FS('timesArial', 'Times New Roman-Arial', 'Times New Roman-Arial', 'Times New Roman', 'Arial', '바탕', '돋움', 'serif'),
  FS('consolas', 'Consolas', 'Consolas', 'Consolas', 'Consolas', 'D2Coding', 'D2Coding', 'monospace'),
  FS('verdana', 'Verdana', 'Verdana', 'Verdana', 'Verdana'),
  FS('bookAntiqua', 'Book Antiqua-Century Gothic', 'Book Antiqua-Century Gothic', 'Book Antiqua', 'Century Gothic', '바탕', '맑은 고딕', 'serif'),
  FS('tahoma', 'Tahoma', 'Tahoma', 'Tahoma', 'Tahoma', '돋움', '돋움'),
  // Korean pairs
  FS('malgun', '맑은 고딕', 'Malgun Gothic', 'Malgun Gothic', 'Malgun Gothic', '맑은 고딕', '맑은 고딕'),
  FS('nanum', '나눔고딕-나눔명조', 'Nanum Gothic-Nanum Myeongjo', 'NanumGothic', 'NanumMyeongjo', '나눔고딕', '나눔명조'),
  FS('batangDotum', '바탕-돋움', 'Batang-Dotum', 'Batang', 'Dotum', '바탕', '돋움', 'serif'),
  FS('gulim', '굴림', 'Gulim', 'Gulim', 'Gulim', '굴림', '굴림'),
  FS('hcr', '함초롬바탕-함초롬돋움', 'HCR Batang-HCR Dotum', 'HCR Batang', 'HCR Dotum', '함초롬바탕', '함초롬돋움', 'serif'),
  FS('noto', 'Noto Sans KR-Noto Serif KR', 'Noto Sans KR-Noto Serif KR', 'Noto Sans KR', 'Noto Serif KR', 'Noto Sans KR', 'Noto Serif KR'),
  FS('gungsuh', '궁서-바탕', 'Gungsuh-Batang', 'Gungsuh', 'Batang', '궁서', '바탕', 'serif'),
];

// theme effect styles: [subtle, moderate, intense]
const sh = (blur, dist, alpha = 0x40, color = '#000000') => ({ kind: 'outer', color: `${color}${alpha.toString(16).padStart(2, '0')}`, blur, dx: 0, dy: dist });
const bevel = (kind, w = 6, h = 6, material = 'plastic', lighting = 'threePt') => ({ bevel: { kind, w, h }, bevelB: null, depth: null, contour: null, material, lighting, lightAngle: 0 });
const E = (id, ko, en, styles) => ({ id, ko, en, styles });
export const EFFECT_SETS = [
  E('office', 'Office', 'Office', [{}, {}, { shadow: sh(8, 3, 0x63) }]),
  E('office2007', 'Office 2007 - 2010', 'Office 2007 - 2010', [{ shadow: sh(5, 3, 0x59) }, { shadow: sh(5, 3, 0x59) }, { shadow: sh(5, 3, 0x59), format3d: bevel('circle', 8, 8) }]),
  E('subtleSolids', '미묘한 단색', 'Subtle Solids', [{}, {}, { shadow: sh(5, 2, 0x50) }]),
  E('bandedEdge', '띠 모양 가장자리', 'Banded Edge', [{}, { format3d: bevel('angle', 4, 4) }, { format3d: bevel('riblet', 8, 6, 'warmMatte') }]),
  E('smokeyGlass', '연기 유리', 'Smokey Glass', [{ shadow: sh(4, 2, 0x33) }, { shadow: sh(10, 4, 0x4d), softEdge: 0 }, { shadow: sh(16, 6, 0x66), format3d: bevel('softRound', 10, 6, 'translucentPowder') }]),
  E('glowEdge', '네온 가장자리', 'Glow Edge', [{ glow: { color: 'theme:accent1', size: 4 } }, { glow: { color: 'theme:accent1', size: 8 } }, { glow: { color: 'theme:accent1', size: 14 } }]),
  E('grungy', '거친 질감', 'Grungy', [{ shadow: sh(2, 2, 0x55) }, { shadow: sh(4, 3, 0x66), softEdge: 2 }, { shadow: sh(6, 4, 0x80), softEdge: 4 }]),
  E('topShadow', '위쪽 그림자', 'Top Shadow', [{ shadow: { kind: 'outer', color: '#00000033', blur: 6, dx: 0, dy: -3 } }, { shadow: { kind: 'outer', color: '#0000004d', blur: 10, dx: 0, dy: -4 } }, { shadow: { kind: 'outer', color: '#00000066', blur: 14, dx: 0, dy: -6 } }]),
  E('inset', '안쪽', 'Inset', [{ shadow: { kind: 'inner', color: '#00000040', blur: 4, dx: 0, dy: 2 } }, { shadow: { kind: 'inner', color: '#00000059', blur: 6, dx: 0, dy: 3 } }, { shadow: { kind: 'inner', color: '#00000080', blur: 10, dx: 0, dy: 4 }, format3d: bevel('slope', 6, 4) }]),
  E('milkGlass', '우윳빛 유리', 'Milk Glass', [{ shadow: sh(6, 2, 0x30) }, { shadow: sh(8, 3, 0x40), format3d: bevel('softRound', 6, 4, 'softEdge') }, { shadow: sh(12, 5, 0x55), format3d: bevel('convex', 10, 6, 'softEdge') }]),
  E('frostedGlass', '반투명 유리', 'Frosted Glass', [{ softEdge: 1 }, { shadow: sh(6, 2, 0x33), softEdge: 2 }, { shadow: sh(10, 4, 0x4d), format3d: bevel('relaxedInset', 8, 4, 'translucentPowder') }]),
  E('reflection', '반사', 'Reflection', [{}, { reflection: { opacity: 0.3, gap: 2, size: 30 } }, { reflection: { opacity: 0.45, gap: 2, size: 50 }, shadow: sh(6, 3, 0x40) }]),
  E('riblet', '리블렛', 'Riblet', [{ shadow: sh(3, 2, 0x40) }, { format3d: bevel('riblet', 4, 4) }, { shadow: sh(6, 3, 0x59), format3d: bevel('riblet', 8, 8, 'metal') }]),
  E('glossy', '광택', 'Glossy', [{ shadow: sh(4, 2, 0x40) }, { shadow: sh(6, 3, 0x40), format3d: bevel('circle', 6, 6, 'plastic', 'balanced') }, { shadow: sh(10, 4, 0x59), format3d: bevel('circle', 12, 10, 'plastic', 'brightRoom') }]),
  E('extremeShadow', '극단 그림자', 'Extreme Shadow', [{ shadow: sh(6, 6, 0x59) }, { shadow: sh(12, 10, 0x66) }, { shadow: sh(20, 16, 0x80) }]),
];

export const colorSetById = (id, custom = []) => COLOR_SETS.find((s) => s.id === id) || custom.find((s) => s.id === id) || null;
export const fontSetById = (id, custom = []) => FONT_SETS.find((s) => s.id === id) || custom.find((s) => s.id === id) || null;
export const effectSetById = (id) => EFFECT_SETS.find((s) => s.id === id) || null;

const isDark = (c) => luminance(c || '#ffffff') < 0.35;
const clone = (o) => JSON.parse(JSON.stringify(o));

/** Theme colours of a colour set. A theme with a dark background keeps it dark (lt/dk swapped), as
 *  PowerPoint does for a dark background style. */
export function colorsFromSet(set, { dark = false } = {}) {
  const s = set.slots;
  const c = { accent1: s.accent1, accent2: s.accent2, accent3: s.accent3, accent4: s.accent4, accent5: s.accent5, accent6: s.accent6, link: s.hlink, folLink: s.folHlink };
  if (dark) Object.assign(c, { bg: s.dk2 === s.dk1 ? '#1f1f1f' : s.dk2, bg2: mix(s.dk2, '#000000', 0.35), text: s.lt1, title: s.lt2 });
  else Object.assign(c, { bg: s.lt1, bg2: s.lt2, text: s.dk1, title: s.dk2 });
  return c;
}
/** The 12 slots of a theme (for Customize Colors). */
export function slotsOfTheme(theme) {
  const c = theme?.colors || {};
  const out = {};
  for (const s of SLOTS) out[s.slot] = c[s.key] || (s.key === 'bg2' ? mix(c.bg || '#ffffff', c.text || '#000000', 0.08) : s.key === 'folLink' ? mix(c.link || '#0563c1', '#954f72', 0.65) : '#000000');
  return out;
}

/** Apply a colour set (gallery entry or custom set) to a theme in place. */
export function applyColorSet(theme, set) {
  const dark = isDark(theme.colors?.bg);
  const oldBg = theme.colors?.bg;
  theme.colors = { ...theme.colors, ...colorsFromSet(set, { dark }) };
  theme.colorSet = set.id;
  recolorBackground(theme, oldBg);
  return theme;
}
/** After the colours changed: a solid background follows the new background colour; gradients are
 *  rebuilt from the theme colours; a Background Style is recomputed. */
function recolorBackground(theme, oldBg) {
  if (theme.bgStyle) { theme.background = backgroundStyleFill(theme, theme.bgStyle); return; }
  const bg = theme.background;
  if (!bg || bg.type === 'solid' || bg.type === 'none') theme.background = { type: 'solid', color: theme.colors.bg };
  else if (bg.type === 'gradient') {
    const n = bg.stops.length;
    bg.stops = bg.stops.map((s, i) => ({ ...s, color: mix(theme.colors.bg, theme.colors.bg2 || theme.colors.title, n > 1 ? (i / (n - 1)) * 0.9 : 0) }));
  } else if (bg.type === 'dynamic') bg.colors = [theme.colors.accent1, theme.colors.accent2, theme.colors.bg];
  void oldBg;
}

const q = (f) => (/[\s,]/.test(f) || /[^\x20-\x7e]/.test(f) ? `"${f.replace(/"/g, '')}"` : f);
/** CSS font stack: Latin face, East Asian face, generic family. */
export function fontStack(latin, ea, generic = 'sans-serif') {
  const parts = [latin, ea].filter(Boolean).map(q);
  if (ea && !/Malgun|맑은/.test(ea)) parts.push('"Malgun Gothic"');
  parts.push(generic);
  return [...new Set(parts)].join(', ');
}
/** Apply a font set to a theme in place. */
export function applyFontSet(theme, set) {
  const gen = set.generic || 'sans-serif';
  theme.fonts = {
    ...theme.fonts,
    latinHeading: set.latinHeading, latinBody: set.latinBody, eaHeading: set.eaHeading || '', eaBody: set.eaBody || '',
    heading: fontStack(set.latinHeading, set.eaHeading, gen), body: fontStack(set.latinBody, set.eaBody, gen === 'monospace' ? 'monospace' : 'sans-serif'),
  };
  theme.fontSet = set.id;
  return theme;
}
/** Latin / East Asian names of a theme's fonts (stacks of older documents are split). */
export function fontNames(theme) {
  const f = theme?.fonts || {};
  const first = (stack) => String(stack || '').split(',')[0].trim().replace(/^["']|["']$/g, '');
  const ea = (stack) => String(stack || '').split(',').map((x) => x.trim().replace(/^["']|["']$/g, '')).find((x) => /[^\x20-\x7e]|Malgun|Gulim|Dotum|Batang|Nanum|Gungsuh|Noto Sans KR/.test(x)) || '';
  return { latinHeading: f.latinHeading || first(f.heading), latinBody: f.latinBody || first(f.body), eaHeading: f.eaHeading ?? ea(f.heading), eaBody: f.eaBody ?? ea(f.body) };
}

/** Apply an effect set: theme.effects = its three styles. */
export function applyEffectSet(theme, set) {
  theme.effects = clone(set.styles);
  theme.effectSet = set.id;
  return theme;
}
/** Effect style n (1..3) of a theme (null = none), colours resolved later by the renderer. */
export function themeEffect(theme, n) {
  const list = theme?.effects;
  if (!Array.isArray(list) || !(n >= 1 && n <= 3)) return null;
  return list[n - 1] || {};
}
/** Write effect style `effectRef` of the theme into an element (shadow / glow / soft edge / reflection / 3-D). */
export function applyThemeEffectTo(e, theme) {
  const fx = themeEffect(theme, e.effectRef);
  if (!fx) return false;
  e.shadow = fx.shadow ? clone(fx.shadow) : null;
  e.glow = fx.glow ? clone(fx.glow) : null;
  e.softEdge = fx.softEdge || 0;
  e.reflection = fx.reflection ? clone(fx.reflection) : null;
  if (e.type === 'shape' || e.type === 'freeform' || e.type === 'text') e.format3d = fx.format3d ? clone(fx.format3d) : null;
  return true;
}

// ── Background Styles (12): columns lt1 · lt2 · dk2 · dk1, rows solid · subtle gradient · intense gradient ──
export const BG_STYLE_KEYS = ['bg', 'bg2', 'title', 'text'];
export function backgroundStyleFill(theme, n) {
  const c = theme.colors || {};
  const i = Math.max(1, Math.min(12, n | 0)) - 1;
  const base = c[BG_STYLE_KEYS[i % 4]] || (i % 4 < 2 ? '#ffffff' : '#000000');
  const row = Math.floor(i / 4);
  if (row === 0) return { type: 'solid', color: base };
  const dark = isDark(base);
  if (row === 1) return { type: 'gradient', kind: 'linear', angle: 90, stops: [{ pos: 0, color: dark ? mix(base, '#ffffff', 0.16) : base }, { pos: 1, color: dark ? base : mix(base, '#000000', 0.12) }] };
  return { type: 'gradient', kind: 'radial', angle: 0, stops: [{ pos: 0, color: mix(base, '#ffffff', dark ? 0.25 : 0.0) }, { pos: 0.6, color: base }, { pos: 1, color: mix(base, '#000000', dark ? 0.55 : 0.3) }] };
}
export function applyBackgroundStyle(theme, n) {
  theme.bgStyle = n;
  theme.background = n ? backgroundStyleFill(theme, n) : { type: 'solid', color: theme.colors.bg };
  return theme;
}

/** Custom colour set from 12 slot values (Customize Colors). */
export function customColorSet(name, slots, id = null) {
  return { id: id || `custom:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, ko: name, en: name, custom: true, slots: { ...slots } };
}
export function customFontSet(name, f, id = null) {
  return { id: id || `custom:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, ko: name, en: name, custom: true, latinHeading: f.latinHeading, latinBody: f.latinBody, eaHeading: f.eaHeading || '', eaBody: f.eaBody || '', generic: f.generic || 'sans-serif' };
}

/** Theme normalisation (older files): new keys get their defaults. */
export function normalizeThemeParts(theme) {
  if (!theme || typeof theme !== 'object') return theme;
  theme.variant ??= 0;
  theme.colorSet ??= null; theme.fontSet ??= null; theme.effectSet ??= null;
  theme.bgStyle ??= 0;
  if (theme.effects !== undefined && !Array.isArray(theme.effects)) theme.effects = null;
  theme.effects ??= null;
  return theme;
}
