// Presentation themes (the look of the slides, not of the app). Each one: colours, fonts,
// background and optional master decoration. Keynote-like names; all original designs.

const T = (id, ko, en, colors, fonts, background, decor = []) => ({ id, ko, en, colors, fonts, background, decor });
const solid = (color) => ({ type: 'solid', color });
const grad = (angle, ...stops) => ({ type: 'gradient', kind: 'linear', angle, stops: stops.map((c, i) => ({ pos: i / (stops.length - 1), color: c })) });
const rgrad = (...stops) => ({ type: 'gradient', kind: 'radial', angle: 0, stops: stops.map((c, i) => ({ pos: i / (stops.length - 1), color: c })) });

// decoration rectangles in fractions of the slide: [x, y, w, h, fill, shape?]
export const DECK_THEMES = [
  T('basic-white', '기본 흰색', 'Basic White',
    { bg: '#ffffff', text: '#1f2933', title: '#111827', accent1: '#2563eb', accent2: '#f97316', accent3: '#10b981', accent4: '#e11d48', accent5: '#8b5cf6', accent6: '#f59e0b', link: '#2563eb' },
    { heading: 'Segoe UI, Malgun Gothic, sans-serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, solid('#ffffff')),
  T('basic-black', '기본 검정', 'Basic Black',
    { bg: '#111111', text: '#e5e7eb', title: '#ffffff', accent1: '#60a5fa', accent2: '#fb923c', accent3: '#34d399', accent4: '#f472b6', accent5: '#a78bfa', accent6: '#fbbf24', link: '#93c5fd' },
    { heading: 'Segoe UI, Malgun Gothic, sans-serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, solid('#111111')),
  T('gradient-dusk', '해질녘 그라데이션', 'Dusk Gradient',
    { bg: '#1e1b4b', text: '#e0e7ff', title: '#ffffff', accent1: '#f472b6', accent2: '#818cf8', accent3: '#22d3ee', accent4: '#fbbf24', accent5: '#34d399', accent6: '#fb7185', link: '#c4b5fd' },
    { heading: 'Segoe UI Semibold, Malgun Gothic, sans-serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, grad(135, '#1e1b4b', '#6d28d9', '#db2777')),
  T('ocean', '바다', 'Ocean',
    { bg: '#0b3954', text: '#e0f2fe', title: '#ffffff', accent1: '#38bdf8', accent2: '#5eead4', accent3: '#facc15', accent4: '#f87171', accent5: '#a5b4fc', accent6: '#86efac', link: '#7dd3fc' },
    { heading: 'Georgia, Batang, serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, grad(180, '#0b3954', '#087e8b')),
  T('classic', '클래식', 'Classic',
    { bg: '#fbf7ef', text: '#3b3024', title: '#5a2e0e', accent1: '#8c5a2b', accent2: '#2f5d62', accent3: '#a4161a', accent4: '#5e548e', accent5: '#b08968', accent6: '#386641', link: '#8c5a2b' },
    { heading: 'Georgia, Batang, serif', body: 'Georgia, Batang, serif' }, solid('#fbf7ef'),
    [[0.04, 0.04, 0.92, 0.003, '#8c5a2b'], [0.04, 0.957, 0.92, 0.003, '#8c5a2b']]),
  T('slate', '슬레이트', 'Slate',
    { bg: '#334155', text: '#e2e8f0', title: '#f8fafc', accent1: '#38bdf8', accent2: '#f59e0b', accent3: '#4ade80', accent4: '#f43f5e', accent5: '#c084fc', accent6: '#2dd4bf', link: '#7dd3fc' },
    { heading: 'Segoe UI Semibold, Malgun Gothic, sans-serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, grad(160, '#475569', '#1e293b')),
  T('showroom', '쇼룸', 'Showroom',
    { bg: '#0a0a0a', text: '#d4d4d4', title: '#ffffff', accent1: '#facc15', accent2: '#ef4444', accent3: '#22c55e', accent4: '#3b82f6', accent5: '#e879f9', accent6: '#fb923c', link: '#fde047' },
    { heading: 'Arial Black, Malgun Gothic, sans-serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, rgrad('#3f3f46', '#0a0a0a')),
  T('fresh', '산뜻한 초록', 'Fresh Green',
    { bg: '#f0fdf4', text: '#14532d', title: '#166534', accent1: '#16a34a', accent2: '#0ea5e9', accent3: '#eab308', accent4: '#f97316', accent5: '#a855f7', accent6: '#14b8a6', link: '#15803d' },
    { heading: 'Segoe UI Semibold, Malgun Gothic, sans-serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, solid('#f0fdf4'),
    [[0, 0, 0.018, 1, '#16a34a']]),
  T('corporate', '비즈니스 파랑', 'Corporate Blue',
    { bg: '#ffffff', text: '#1e293b', title: '#0b3a75', accent1: '#0b5cad', accent2: '#00a3e0', accent3: '#7ab800', accent4: '#f2a900', accent5: '#d0021b', accent6: '#6d6e71', link: '#0b5cad' },
    { heading: 'Segoe UI Semibold, Malgun Gothic, sans-serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, solid('#ffffff'),
    [[0, 0, 1, 0.012, '#0b5cad'], [0, 0.955, 1, 0.045, '#0b3a75']]),
  T('sunset', '노을', 'Sunset',
    { bg: '#fff7ed', text: '#431407', title: '#9a3412', accent1: '#ea580c', accent2: '#db2777', accent3: '#ca8a04', accent4: '#7c3aed', accent5: '#0891b2', accent6: '#65a30d', link: '#c2410c' },
    { heading: 'Georgia, Batang, serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, grad(180, '#fff7ed', '#fed7aa')),
  T('mono', '모노크롬', 'Monochrome',
    { bg: '#f4f4f5', text: '#27272a', title: '#09090b', accent1: '#3f3f46', accent2: '#71717a', accent3: '#a1a1aa', accent4: '#18181b', accent5: '#52525b', accent6: '#d4d4d8', link: '#18181b' },
    { heading: 'Helvetica Neue, Arial, Malgun Gothic, sans-serif', body: 'Helvetica Neue, Arial, Malgun Gothic, sans-serif' }, solid('#f4f4f5')),
  T('neon', '네온', 'Neon',
    { bg: '#0f0524', text: '#e9d5ff', title: '#ffffff', accent1: '#22d3ee', accent2: '#f0abfc', accent3: '#a3e635', accent4: '#fb7185', accent5: '#facc15', accent6: '#818cf8', link: '#67e8f9' },
    { heading: 'Segoe UI Black, Malgun Gothic, sans-serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, grad(120, '#0f0524', '#2e1065', '#0f0524')),
  T('paper', '종이', 'Paper',
    { bg: '#f7f3e9', text: '#3f3a32', title: '#2a2520', accent1: '#c0392b', accent2: '#2980b9', accent3: '#27ae60', accent4: '#8e44ad', accent5: '#d35400', accent6: '#16a085', link: '#c0392b' },
    { heading: 'Georgia, Batang, serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, solid('#f7f3e9')),
  T('aurora', '오로라', 'Aurora',
    { bg: '#042f2e', text: '#ccfbf1', title: '#f0fdfa', accent1: '#2dd4bf', accent2: '#a78bfa', accent3: '#4ade80', accent4: '#f472b6', accent5: '#fde047', accent6: '#60a5fa', link: '#5eead4' },
    { heading: 'Segoe UI Semibold, Malgun Gothic, sans-serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, grad(200, '#042f2e', '#134e4a', '#312e81')),
  T('blush', '블러시', 'Blush',
    { bg: '#fdf2f8', text: '#500724', title: '#831843', accent1: '#db2777', accent2: '#9333ea', accent3: '#0d9488', accent4: '#f59e0b', accent5: '#2563eb', accent6: '#65a30d', link: '#be185d' },
    { heading: 'Georgia, Batang, serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, solid('#fdf2f8'),
    [[0.86, 0, 0.14, 1, '#fce7f3']]),
  T('chalkboard', '칠판', 'Chalkboard',
    { bg: '#1f3a2e', text: '#f1f5f9', title: '#fefce8', accent1: '#fde68a', accent2: '#93c5fd', accent3: '#fca5a5', accent4: '#bbf7d0', accent5: '#f5d0fe', accent6: '#fed7aa', link: '#fde68a' },
    { heading: 'Comic Sans MS, Malgun Gothic, cursive', body: 'Segoe Print, Malgun Gothic, sans-serif' }, solid('#1f3a2e'),
    [[0, 0, 1, 0.02, '#6b4f2a'], [0, 0.98, 1, 0.02, '#6b4f2a']]),
  // ── 17..40 ──
  T('midnight-gold', '미드나이트 골드', 'Midnight Gold',
    { bg: '#0f172a', text: '#e2e8f0', title: '#fcd34d', accent1: '#d4af37', accent2: '#60a5fa', accent3: '#f472b6', accent4: '#34d399', accent5: '#a78bfa', accent6: '#fb923c', link: '#fcd34d' },
    { heading: 'Georgia, Batang, serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, grad(160, '#0f172a', '#1e293b'),
    [[0.06, 0.93, 0.1, 0.005, '#d4af37']]),
  T('pastel-dream', '파스텔 드림', 'Pastel Dream',
    { bg: '#faf5ff', text: '#3b0764', title: '#6d28d9', accent1: '#a78bfa', accent2: '#f9a8d4', accent3: '#93c5fd', accent4: '#86efac', accent5: '#fde68a', accent6: '#fdba74', link: '#7c3aed' },
    { heading: 'Segoe UI Semibold, Malgun Gothic, sans-serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, grad(135, '#faf5ff', '#fdf2f8', '#eff6ff'),
    [[0, 0.975, 1, 0.025, '#e9d5ff']]),
  T('retro', '레트로 70', 'Retro 70s',
    { bg: '#fdf0d5', text: '#3d2b1f', title: '#9c2f12', accent1: '#e76f51', accent2: '#f4a261', accent3: '#e9c46a', accent4: '#2a9d8f', accent5: '#264653', accent6: '#bc6c25', link: '#9c2f12' },
    { heading: 'Rockwell, Georgia, Batang, serif', body: 'Trebuchet MS, Malgun Gothic, sans-serif' }, solid('#fdf0d5'),
    [[0, 0.925, 1, 0.017, '#e76f51'], [0, 0.948, 1, 0.017, '#f4a261'], [0, 0.971, 1, 0.017, '#e9c46a']]),
  T('minimal', '미니멀', 'Minimal',
    { bg: '#fafafa', text: '#404040', title: '#171717', accent1: '#262626', accent2: '#0ea5e9', accent3: '#a3a3a3', accent4: '#ef4444', accent5: '#737373', accent6: '#22c55e', link: '#0369a1' },
    { heading: 'Segoe UI Light, Malgun Gothic, sans-serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, solid('#fafafa')),
  T('forest', '숲', 'Forest',
    { bg: '#14281d', text: '#d8f3dc', title: '#ffffff', accent1: '#74c69d', accent2: '#e9c46a', accent3: '#b7e4c7', accent4: '#f4a261', accent5: '#95d5b2', accent6: '#40916c', link: '#95d5b2' },
    { heading: 'Georgia, Batang, serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, grad(180, '#1b4332', '#0b1d14')),
  T('cherry-blossom', '벚꽃', 'Cherry Blossom',
    { bg: '#fff5f7', text: '#4a2c34', title: '#b0305a', accent1: '#ec4899', accent2: '#fb7185', accent3: '#84cc16', accent4: '#f9a8d4', accent5: '#a855f7', accent6: '#f472b6', link: '#be185d' },
    { heading: 'Georgia, Batang, serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, grad(180, '#fff5f7', '#ffe4ec'),
    [[0.8, 0, 0.2, 0.012, '#f9a8d4']]),
  T('summer', '여름 바다', 'Summer Sea',
    { bg: '#f0fbff', text: '#0c4a6e', title: '#075985', accent1: '#06b6d4', accent2: '#f59e0b', accent3: '#10b981', accent4: '#f43f5e', accent5: '#3b82f6', accent6: '#facc15', link: '#0369a1' },
    { heading: 'Trebuchet MS, Malgun Gothic, sans-serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, grad(180, '#f0fbff', '#e0f7fa'),
    [[0, 0.965, 1, 0.035, '#bae6fd']]),
  T('autumn', '가을', 'Autumn',
    { bg: '#fbf3e4', text: '#4a2511', title: '#8b3a0f', accent1: '#c2410c', accent2: '#b45309', accent3: '#a16207', accent4: '#7f1d1d', accent5: '#65a30d', accent6: '#92400e', link: '#9a3412' },
    { heading: 'Georgia, Batang, serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, solid('#fbf3e4'),
    [[0, 0, 0.012, 1, '#c2410c']]),
  T('winter', '겨울 서리', 'Winter Frost',
    { bg: '#f1f7fc', text: '#1e3a5f', title: '#0f2a4a', accent1: '#3b82f6', accent2: '#06b6d4', accent3: '#94a3b8', accent4: '#6366f1', accent5: '#0ea5e9', accent6: '#f43f5e', link: '#1d4ed8' },
    { heading: 'Segoe UI Semibold, Malgun Gothic, sans-serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, grad(180, '#ffffff', '#dbeafe')),
  T('christmas', '크리스마스', 'Christmas',
    { bg: '#0f3d2e', text: '#f1f5f0', title: '#ffffff', accent1: '#dc2626', accent2: '#fbbf24', accent3: '#86efac', accent4: '#f87171', accent5: '#fef3c7', accent6: '#22c55e', link: '#fcd34d' },
    { heading: 'Georgia, Batang, serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, solid('#0f3d2e'),
    [[0, 0, 1, 0.014, '#dc2626'], [0, 0.986, 1, 0.014, '#dc2626']]),
  T('hanji', '한지', 'Hanji',
    { bg: '#f6efe1', text: '#2e2a24', title: '#8b1e1e', accent1: '#b91c1c', accent2: '#1e3a8a', accent3: '#047857', accent4: '#ca8a04', accent5: '#6b21a8', accent6: '#374151', link: '#8b1e1e' },
    { heading: 'Batang, Gungsuh, serif', body: 'Batang, Malgun Gothic, serif' }, grad(180, '#f6efe1', '#efe4cf'),
    [[0.025, 0.05, 0.003, 0.9, '#8b1e1e']]),
  T('high-contrast', '고대비', 'High Contrast',
    { bg: '#000000', text: '#ffffff', title: '#ffeb3b', accent1: '#ffeb3b', accent2: '#00e5ff', accent3: '#76ff03', accent4: '#ff4081', accent5: '#ffffff', accent6: '#ff9100', link: '#00e5ff' },
    { heading: 'Arial Black, Malgun Gothic, sans-serif', body: 'Arial, Malgun Gothic, sans-serif' }, solid('#000000')),
  T('tech-dark', '테크 다크', 'Tech Dark',
    { bg: '#0d1117', text: '#c9d1d9', title: '#f0f6fc', accent1: '#58a6ff', accent2: '#3fb950', accent3: '#d29922', accent4: '#f778ba', accent5: '#a371f7', accent6: '#39c5cf', link: '#58a6ff' },
    { heading: 'Cascadia Code, Consolas, Malgun Gothic, monospace', body: 'Segoe UI, Malgun Gothic, sans-serif' }, solid('#0d1117'),
    [[0, 0, 1, 0.006, '#58a6ff']]),
  T('startup', '스타트업', 'Startup',
    { bg: '#ffffff', text: '#1f2937', title: '#4c1d95', accent1: '#7c3aed', accent2: '#ec4899', accent3: '#06b6d4', accent4: '#f59e0b', accent5: '#10b981', accent6: '#6366f1', link: '#7c3aed' },
    { heading: 'Segoe UI Black, Malgun Gothic, sans-serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, solid('#ffffff'),
    [[0, 0, 0.01, 1, '#7c3aed'], [0.01, 0, 0.005, 1, '#ec4899']]),
  T('coral', '코랄', 'Coral',
    { bg: '#fff4f0', text: '#3f2a2a', title: '#b23a1d', accent1: '#f0603f', accent2: '#0f766e', accent3: '#f59e0b', accent4: '#6366f1', accent5: '#ec4899', accent6: '#84cc16', link: '#b23a1d' },
    { heading: 'Segoe UI Semibold, Malgun Gothic, sans-serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, solid('#fff4f0'),
    [[0.9, 0.9, 0.1, 0.1, '#ffd9cc']]),
  T('lavender', '라벤더', 'Lavender',
    { bg: '#f3f0ff', text: '#2e2650', title: '#4c3a9e', accent1: '#7c6cf0', accent2: '#e879f9', accent3: '#38bdf8', accent4: '#fbbf24', accent5: '#34d399', accent6: '#f472b6', link: '#5b4bd1' },
    { heading: 'Georgia, Batang, serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, solid('#f3f0ff'),
    [[0, 0.95, 1, 0.05, '#e0dbff']]),
  T('mint', '민트', 'Mint',
    { bg: '#effcf6', text: '#123c33', title: '#0f766e', accent1: '#14b8a6', accent2: '#22c55e', accent3: '#f97316', accent4: '#0ea5e9', accent5: '#eab308', accent6: '#e11d48', link: '#0f766e' },
    { heading: 'Segoe UI Semibold, Malgun Gothic, sans-serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, solid('#effcf6'),
    [[0, 0, 1, 0.01, '#14b8a6']]),
  T('navy-executive', '네이비 이그제큐티브', 'Navy Executive',
    { bg: '#ffffff', text: '#25313f', title: '#13294b', accent1: '#13294b', accent2: '#c9a227', accent3: '#4a6fa5', accent4: '#8d99ae', accent5: '#2a9d8f', accent6: '#e63946', link: '#1d4ed8' },
    { heading: 'Georgia, Batang, serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, solid('#ffffff'),
    [[0, 0, 0.022, 1, '#13294b'], [0.022, 0, 0.004, 1, '#c9a227']]),
  T('terracotta', '테라코타', 'Terracotta',
    { bg: '#f5ebe0', text: '#3e2c23', title: '#8f3418', accent1: '#c8553d', accent2: '#588b8b', accent3: '#f28f3b', accent4: '#8c5383', accent5: '#4f6d7a', accent6: '#e0a458', link: '#8f3418' },
    { heading: 'Palatino Linotype, Batang, serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, solid('#f5ebe0'),
    [[0, 0.97, 1, 0.03, '#c8553d']]),
  T('candy', '캔디', 'Candy',
    { bg: '#fffdf5', text: '#2d1b4e', title: '#c0177a', accent1: '#ff5ca8', accent2: '#29c7ff', accent3: '#ffcc00', accent4: '#7ed957', accent5: '#9b5de5', accent6: '#ff8a3d', link: '#c0177a' },
    { heading: 'Arial Rounded MT Bold, Malgun Gothic, sans-serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, solid('#fffdf5'),
    [[0, 0.975, 0.34, 0.025, '#ff5ca8'], [0.34, 0.975, 0.33, 0.025, '#29c7ff'], [0.67, 0.975, 0.33, 0.025, '#ffcc00']]),
  T('kids', '크레용', 'Crayon',
    { bg: '#fffbea', text: '#33270a', title: '#1d4ed8', accent1: '#ef4444', accent2: '#3b82f6', accent3: '#22c55e', accent4: '#f59e0b', accent5: '#a855f7', accent6: '#ec4899', link: '#1d4ed8' },
    { heading: 'Comic Sans MS, Malgun Gothic, cursive', body: 'Comic Sans MS, Malgun Gothic, sans-serif' }, solid('#fffbea'),
    [[0, 0, 1, 0.012, '#f59e0b'], [0, 0.988, 1, 0.012, '#22c55e']]),
  T('newspaper', '신문', 'Newspaper',
    { bg: '#f5f3ee', text: '#1a1a1a', title: '#000000', accent1: '#1a1a1a', accent2: '#b91c1c', accent3: '#525252', accent4: '#1e40af', accent5: '#737373', accent6: '#a16207', link: '#1e40af' },
    { heading: 'Times New Roman, Batang, serif', body: 'Times New Roman, Batang, serif' }, solid('#f5f3ee'),
    [[0.04, 0.03, 0.92, 0.004, '#000000'], [0.04, 0.04, 0.92, 0.0015, '#000000']]),
  T('royal', '로열 퍼플', 'Royal Purple',
    { bg: '#2a0a3d', text: '#eadcf5', title: '#f5d77a', accent1: '#f5d77a', accent2: '#c084fc', accent3: '#f472b6', accent4: '#60a5fa', accent5: '#34d399', accent6: '#fb923c', link: '#f5d77a' },
    { heading: 'Georgia, Batang, serif', body: 'Segoe UI, Malgun Gothic, sans-serif' }, grad(150, '#2a0a3d', '#4a148c')),
  T('blueprint', '청사진', 'Blueprint',
    { bg: '#123a6b', text: '#e6f0ff', title: '#ffffff', accent1: '#7fd1ff', accent2: '#ffd166', accent3: '#ffffff', accent4: '#9ae6b4', accent5: '#ff9f9f', accent6: '#c3b5ff', link: '#7fd1ff' },
    { heading: 'Consolas, Malgun Gothic, monospace', body: 'Segoe UI, Malgun Gothic, sans-serif' }, solid('#123a6b'),
    [[0, 0.25, 1, 0.002, '#ffffff1f'], [0, 0.5, 1, 0.002, '#ffffff1f'], [0, 0.75, 1, 0.002, '#ffffff1f'],
      [0.25, 0, 0.0012, 1, '#ffffff1f'], [0.5, 0, 0.0012, 1, '#ffffff1f'], [0.75, 0, 0.0012, 1, '#ffffff1f']]),
];

export const DEFAULT_DECK_THEME = 'basic-white';

export function deckTheme(id) {
  return DECK_THEMES.find((t) => t.id === id) || DECK_THEMES[0];
}

/** The theme object stored in a document (no decor — decor goes to the master). */
export function themeForDoc(id) {
  const t = deckTheme(id);
  return { id: t.id, name: t.en, colors: { ...t.colors }, fonts: { ...t.fonts }, background: JSON.parse(JSON.stringify(t.background)) };
}

// ── package designfile: theme Variants (Design › Variants) ──
// Four variants per deck theme, as PowerPoint offers them: 0 = the theme as designed; 1 = the
// accents in another order on a tinted background; 2 = the light / dark counterpart; 3 = an
// accent-coloured background. Each is { colors, background }.
const hx = (c) => { const m = /^#([0-9a-f]{6})/i.exec(c || ''); return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)) : [0, 0, 0]; };
const toHx = (r) => `#${r.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
const mixHx = (a, b, k) => { const A = hx(a), B = hx(b); return toHx(A.map((v, i) => v + (B[i] - v) * k)); };
const lum = (c) => { const [r, g, b] = hx(c).map((v) => v / 255); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export function themeVariants(id) {
  const t = id && typeof id === 'object' ? id : deckTheme(id);
  const c = t.colors;
  const dark = lum(c.bg) < 0.4;
  const v0 = { colors: { ...c }, background: JSON.parse(JSON.stringify(t.background)) };
  const rot = { ...c, accent1: c.accent2, accent2: c.accent3, accent3: c.accent4, accent4: c.accent5, accent5: c.accent6, accent6: c.accent1 };
  const tint = dark ? mixHx(c.bg, c.accent2, 0.18) : mixHx(c.bg, c.accent2, 0.1);
  const v1 = { colors: { ...rot, bg: tint }, background: { type: 'solid', color: tint } };
  const inv = dark
    ? { ...c, bg: '#f7f7f5', bg2: mixHx('#f7f7f5', c.accent1, 0.1), text: mixHx(c.bg, '#000000', 0.25), title: mixHx(c.bg, '#000000', 0.1), link: mixHx(c.link, '#000000', 0.35) }
    : { ...c, bg: mixHx(c.title, '#000000', 0.55), bg2: mixHx(c.title, '#000000', 0.35), text: '#f1f5f9', title: '#ffffff', link: mixHx(c.link, '#ffffff', 0.45) };
  const v2 = { colors: inv, background: { type: 'gradient', kind: 'linear', angle: 135, stops: [{ pos: 0, color: inv.bg }, { pos: 1, color: inv.bg2 }] } };
  const acc = mixHx(c.accent1, '#000000', lum(c.accent1) > 0.45 ? 0.45 : 0.15);
  const v3 = { colors: { ...c, bg: acc, bg2: mixHx(acc, '#000000', 0.3), text: '#ffffff', title: '#ffffff', accent1: c.accent2, accent2: c.accent3, link: mixHx(c.link, '#ffffff', 0.55) }, background: { type: 'gradient', kind: 'linear', angle: 160, stops: [{ pos: 0, color: acc }, { pos: 1, color: mixHx(acc, '#000000', 0.3) }] } };
  return [v0, v1, v2, v3];
}
