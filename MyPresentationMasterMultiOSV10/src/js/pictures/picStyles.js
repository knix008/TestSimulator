// Picture Styles (PowerPoint's 28-style gallery and a few Keynote frames) and the Picture
// Effects presets. A style only sets element fields that the renderer already draws:
// `line` (border, with `compound`), `mask` / `radius` (frame shape), and the element effects
// of Architecture.md › Extension: text (`shadow`, `glow`, `softEdge`, `reflection`,
// `format3d`, `rot3d`, drawn by render/textfx.js for every element type). DOM-free.
import { SHADOW_PRESETS, GLOW_SIZES, GLOW_COLORS, REFLECTION_PRESETS, SOFT_EDGE_SIZES, BEVELS, ROT3D_PRESETS } from '../render/textfx.js';

const PT = 96 / 72;
const px = (pt) => Math.round(pt * PT * 10) / 10;
const W = '#ffffff', K = '#000000', METAL = '#a6a6a6';
const SH = (dx, dy, blur, color = '#00000066') => ({ kind: 'outer', color, blur, dx, dy });
const BEV = (kind, w = 6, h = 6, material = 'plastic') => ({ bevel: { kind, w, h }, bevelB: null, depth: null, contour: null, material, lighting: 'threePt', lightAngle: 0 });

/** Fields a style may set; applying a style resets the others to "none". */
export const STYLE_FIELDS = ['line', 'mask', 'maskAdj', 'radius', 'shadow', 'glow', 'softEdge', 'reflection', 'format3d', 'rot3d'];

export const PICTURE_STYLES = [
  { id: 'simpleFrameWhite', ko: '단순형 프레임, 흰색', en: 'Simple Frame, White', line: { color: W, width: px(7) }, shadow: SH(2, 3, 6, '#00000055') },
  { id: 'bevelMatteWhite', ko: '입체 테두리, 흰색', en: 'Beveled Matte, White', line: { color: W, width: px(11) }, format3d: BEV('circle', 6, 6, 'matte'), shadow: SH(3, 4, 8) },
  { id: 'metalFrame', ko: '금속 프레임', en: 'Metal Frame', line: { color: METAL, width: px(9), compound: 'thickThin' }, format3d: BEV('angle', 5, 5, 'metal'), shadow: SH(2, 3, 6) },
  { id: 'dropShadowRect', ko: '그림자 사각형', en: 'Drop Shadow Rectangle', shadow: SH(7, 7, 14, '#00000080') },
  { id: 'roundedDiagWhite', ko: '대각선 방향 모서리 둥근 사각형, 흰색', en: 'Rounded Diagonal Corner, White', mask: 'round2DiagRect', maskAdj: [0.2, 0], line: { color: W, width: px(6) }, shadow: SH(3, 3, 7) },
  { id: 'snipDiagWhite', ko: '대각선 방향 모서리 잘린 사각형, 흰색', en: 'Snip Diagonal Corner, White', mask: 'snip2DiagRect', maskAdj: [0, 0.16], line: { color: W, width: px(6) }, shadow: SH(3, 3, 7) },
  { id: 'moderateFrameWhite', ko: '중간 프레임, 흰색', en: 'Moderate Frame, White', line: { color: W, width: px(12) }, shadow: SH(3, 4, 10, '#00000066') },
  { id: 'rotatedWhite', ko: '회전, 흰색', en: 'Rotated, White', line: { color: W, width: px(8) }, shadow: SH(4, 5, 9), rot3d: { preset: null, x: 0, y: 0, z: 355, persp: 0 } },
  { id: 'perspShadowWhite', ko: '원근감 그림자, 흰색', en: 'Perspective Shadow, White', line: { color: W, width: px(7) }, shadow: { ...SHADOW_PRESETS.perspective.find((p) => p.id === 'perspUR') } },
  { id: 'relaxedPerspWhite', ko: '완만한 원근감, 흰색', en: 'Relaxed Perspective, White', line: { color: W, width: px(7) }, rot3d: { preset: 'perspectiveRelaxed', x: 0, y: 309.6, z: 0, persp: 45 }, shadow: SH(0, 8, 12) },
  { id: 'softEdgeRect', ko: '부드러운 가장자리 사각형', en: 'Soft Edge Rectangle', softEdge: px(10) },
  { id: 'doubleFrameBlack', ko: '이중 프레임, 검정', en: 'Double Frame, Black', line: { color: K, width: px(6), compound: 'dbl' } },
  { id: 'thickMatteBlack', ko: '두꺼운 매트, 검정', en: 'Thick Matte, Black', line: { color: K, width: px(16), compound: 'thickThin' }, shadow: SH(2, 3, 6) },
  { id: 'simpleFrameBlack', ko: '단순형 프레임, 검정', en: 'Simple Frame, Black', line: { color: K, width: px(7) } },
  { id: 'bevelOvalBlack', ko: '입체 타원, 검정', en: 'Beveled Oval, Black', mask: 'ellipse', line: { color: K, width: px(9) }, format3d: BEV('circle', 7, 7, 'plastic'), shadow: SH(3, 4, 8) },
  { id: 'compoundFrameBlack', ko: '복합 프레임, 검정', en: 'Compound Frame, Black', line: { color: K, width: px(9), compound: 'tri' } },
  { id: 'centerShadowRect', ko: '가운데 그림자 사각형', en: 'Center Shadow Rectangle', shadow: SH(0, 0, 26, '#00000099') },
  { id: 'softEdgeOval', ko: '부드러운 가장자리 타원', en: 'Soft Edge Oval', mask: 'ellipse', softEdge: px(14) },
  { id: 'reflectedRoundedRect', ko: '반사된 둥근 사각형', en: 'Reflected Rounded Rectangle', radius: 24, reflection: { opacity: 0.45, gap: 2, size: 40 } },
  { id: 'reflectedBevelWhite', ko: '반사된 입체, 흰색', en: 'Reflected Bevel, White', line: { color: W, width: px(6) }, format3d: BEV('circle', 5, 5, 'plastic'), reflection: { opacity: 0.4, gap: 4, size: 35 } },
  { id: 'reflectedBevelBlack', ko: '반사된 입체, 검정', en: 'Reflected Bevel, Black', line: { color: K, width: px(6) }, format3d: BEV('circle', 5, 5, 'plastic'), reflection: { opacity: 0.4, gap: 4, size: 35 } },
  { id: 'metalRoundedRect', ko: '금속 둥근 사각형', en: 'Metal Rounded Rectangle', radius: 22, line: { color: METAL, width: px(8), compound: 'thinThick' }, format3d: BEV('circle', 6, 6, 'metal'), shadow: SH(2, 3, 6) },
  { id: 'metalOval', ko: '금속 타원', en: 'Metal Oval', mask: 'ellipse', line: { color: METAL, width: px(8), compound: 'thinThick' }, format3d: BEV('circle', 6, 6, 'metal'), shadow: SH(2, 3, 6) },
  { id: 'bevelRect', ko: '입체 사각형', en: 'Bevel Rectangle', format3d: BEV('circle', 8, 8, 'plastic'), shadow: SH(3, 4, 8) },
  { id: 'bevelPerspective', ko: '입체 원근감', en: 'Bevel Perspective', format3d: BEV('relaxedInset', 8, 8, 'plastic'), rot3d: { preset: 'perspectiveLeft', x: 20, y: 0, z: 0, persp: 45 }, shadow: SH(4, 6, 12) },
  { id: 'reflectedPerspRight', ko: '반사된 원근감 오른쪽', en: 'Reflected Perspective Right', rot3d: { preset: 'perspectiveRight', x: 340, y: 0, z: 0, persp: 45 }, reflection: { opacity: 0.4, gap: 2, size: 33 } },
  { id: 'bevelPerspLeftWhite', ko: '입체 원근감 왼쪽, 흰색', en: 'Bevel Perspective Left, White', line: { color: W, width: px(6) }, format3d: BEV('circle', 5, 5, 'plastic'), rot3d: { preset: 'perspectiveLeft', x: 20, y: 0, z: 0, persp: 45 }, shadow: SH(4, 6, 12) },
  { id: 'reflectedRoundedWhite', ko: '반사된 둥근 사각형, 흰색', en: 'Reflected Rounded Rectangle, White', radius: 22, line: { color: W, width: px(6) }, reflection: { opacity: 0.4, gap: 3, size: 35 } },
  { id: 'moderateFrameBlack', ko: '중간 프레임, 검정', en: 'Moderate Frame, Black', line: { color: K, width: px(12) }, shadow: SH(3, 4, 10) },
  { id: 'roundedRect', ko: '둥근 사각형', en: 'Rounded Rectangle', radius: 28 },
  { id: 'glowAccent', ko: '네온 테두리', en: 'Glow Frame', line: { color: 'theme:accent1', width: px(3) }, glow: { color: 'theme:accent1', size: px(11) } },
  { id: 'polaroid', ko: '인스턴트 사진(Keynote)', en: 'Instant Photo (Keynote)', line: { color: '#fbfbf8', width: px(13) }, shadow: SH(2, 6, 12, '#00000059'), rot3d: { preset: null, x: 0, y: 0, z: 3, persp: 0 } },
];

/** Patch for a style (every style field present, null = none). */
export function stylePatch(st) {
  const p = { line: { color: '#000000', width: 0, dash: 'solid' }, mask: null, maskAdj: null, radius: 0, shadow: null, glow: null, softEdge: 0, reflection: null, format3d: null, rot3d: null };
  for (const k of STYLE_FIELDS) if (st[k] !== undefined) p[k] = JSON.parse(JSON.stringify(st[k]));
  if (st.line) p.line = { dash: 'solid', ...p.line };
  return p;
}

// ── Picture Effects presets (menus) ──
export const EFFECT_PRESETS = [
  { id: 'preset1', shadow: SH(3, 4, 8), format3d: null },
  { id: 'preset2', shadow: SH(0, 4, 8), format3d: BEV('circle', 5, 5) },
  { id: 'preset3', shadow: null, format3d: BEV('relaxedInset', 6, 6) },
  { id: 'preset4', shadow: SH(4, 5, 10), format3d: BEV('softRound', 8, 8) },
  { id: 'preset5', shadow: SH(0, 0, 18, '#00000088'), format3d: BEV('angle', 4, 4) },
  { id: 'preset6', shadow: SH(5, 6, 12), format3d: BEV('convex', 8, 8) },
  { id: 'preset7', shadow: null, format3d: BEV('slope', 8, 8, 'metal') },
  { id: 'preset8', shadow: SH(3, 4, 8), format3d: BEV('artDeco', 8, 8) },
  { id: 'preset9', glow: { color: 'theme:accent1', size: px(8) }, format3d: BEV('circle', 5, 5) },
  { id: 'preset10', reflection: { opacity: 0.45, gap: 0, size: 40 }, format3d: BEV('circle', 5, 5) },
  { id: 'preset11', shadow: SH(0, 6, 10), rot3d: { preset: 'perspectiveRelaxed', x: 0, y: 309.6, z: 0, persp: 45 } },
  { id: 'preset12', softEdge: px(5), shadow: null, format3d: BEV('riblet', 6, 6) },
];
export { SHADOW_PRESETS, GLOW_SIZES, GLOW_COLORS, REFLECTION_PRESETS, SOFT_EDGE_SIZES, BEVELS, ROT3D_PRESETS };
