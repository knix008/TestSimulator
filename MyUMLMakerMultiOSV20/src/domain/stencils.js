// The stencils of the left panel (Toolbox › Stencils): shapes drawn in the diagram's colour scheme,
// emoji, the icon library (iconlib.js) and the user's own pictures, each in folding groups, plus
// the input tools every diagram has (callout, sticky note, heading, list, table, code, badge,
// quote, divider, progress, rating) with the fields the Properties editor shows for them.
// Pure data plus helpers: a project stores only a shape's id, an emoji's characters or an icon's
// id, never drawing code, so a file from somebody else cannot put markup in the page.
import { ICON_GROUPS, libraryIcon } from './iconlib.js';

// ───────────────────────── geometry (box b → parts drawn in order; tones come from the colour scheme)

const r2 = (v) => Math.round(v * 100) / 100;
const X = (b, f) => r2(b.x + b.w * f);
const Y = (b, f) => r2(b.y + b.h * f);
/** A closed polygon through points given as fractions of the box. */
const poly = (b, points) => `M${points.map(([x, y]) => `${X(b, x)} ${Y(b, y)}`).join('L')}Z`;
/**
 * A path of M / L / C / Q / Z commands whose coordinates are fractions of the box:
 * ['M', .5, 1, 'C', 0, .6, 0, .2, .3, .1, 'Z'].
 */
function curve(b, list) {
  let axis = 0;
  return list.map((item) => {
    if (typeof item === 'string') { axis = 0; return item; }
    axis += 1;
    return axis % 2 ? X(b, item) : Y(b, item);
  }).join(' ');
}
/** An ellipse (two arcs) at fractions of the box. */
const ell = (b, cx, cy, rx, ry) => {
  const x = b.x + b.w * cx;
  const y = b.y + b.h * cy;
  const a = r2(b.w * rx);
  const c = r2(b.h * ry);
  return `M${r2(x - a)} ${r2(y)}A${a} ${c} 0 1 0 ${r2(x + a)} ${r2(y)}A${a} ${c} 0 1 0 ${r2(x - a)} ${r2(y)}Z`;
};
/** A star of `points` tips; `inner` is the inner radius as a share of the outer one. */
function star(points, inner, turn = -Math.PI / 2) {
  const list = [];
  for (let i = 0; i < points * 2; i += 1) {
    const r = i % 2 ? inner : 1;
    const a = turn + (i * Math.PI) / points;
    list.push([0.5 + 0.5 * r * Math.cos(a), 0.5 + 0.5 * r * Math.sin(a)]);
  }
  return list;
}
const flipX = (points) => points.map(([x, y]) => [1 - x, y]);
const swap = (points) => points.map(([x, y]) => [y, x]);
const flipY = (points) => points.map(([x, y]) => [x, 1 - y]);
/** A regular polygon of k corners, the first at the top. */
const ngon = (k, turn = -Math.PI / 2) => Array.from({ length: k }, (_, i) => { const a = turn + (i * 2 * Math.PI) / k; return [0.5 + 0.5 * Math.cos(a), 0.5 + 0.5 * Math.sin(a)]; });
/** Points turned by deg about the middle and shrunk by `scale`, so a diagonal still fits the box. */
const turned = (points, deg, scale = 0.72) => { const a = (deg * Math.PI) / 180; const c = Math.cos(a); const sn = Math.sin(a); return points.map(([x, y]) => [0.5 + ((x - 0.5) * c - (y - 0.5) * sn) * scale, 0.5 + ((x - 0.5) * sn + (y - 0.5) * c) * scale]); };
const CHEVRON = [[0, 0], [0.7, 0], [1, 0.5], [0.7, 1], [0, 1], [0.3, 0.5]];
const HOME_PLATE = [[0, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0, 1]];
const CROSS = [[0.4, 0], [0.6, 0], [0.6, 0.25], [0.85, 0.25], [0.85, 0.42], [0.6, 0.42], [0.6, 1], [0.4, 1], [0.4, 0.42], [0.15, 0.42], [0.15, 0.25], [0.4, 0.25]];
const BURST2 = [[0.46, 0], [0.58, 0.24], [0.8, 0.04], [0.78, 0.32], [1, 0.3], [0.84, 0.52], [1, 0.72], [0.74, 0.7], [0.78, 1], [0.56, 0.8], [0.4, 1], [0.34, 0.76], [0.08, 0.86], [0.18, 0.6], [0, 0.44], [0.24, 0.36], [0.12, 0.1], [0.38, 0.22]];

const ARROW_RIGHT = [[0, 0.25], [0.6, 0.25], [0.6, 0], [1, 0.5], [0.6, 1], [0.6, 0.75], [0, 0.75]];
const ARROW_BOTH = [[0, 0.5], [0.25, 0], [0.25, 0.25], [0.75, 0.25], [0.75, 0], [1, 0.5], [0.75, 1], [0.75, 0.75], [0.25, 0.75], [0.25, 1]];
const QUAD = [[0.5, 0], [0.68, 0.18], [0.58, 0.18], [0.58, 0.42], [0.82, 0.42], [0.82, 0.32], [1, 0.5], [0.82, 0.68], [0.82, 0.58], [0.58, 0.58], [0.58, 0.82], [0.68, 0.82], [0.5, 1], [0.32, 0.82], [0.42, 0.82], [0.42, 0.58], [0.18, 0.58], [0.18, 0.68], [0, 0.5], [0.18, 0.32], [0.18, 0.42], [0.42, 0.42], [0.42, 0.18], [0.32, 0.18]];
const EXPLOSION = [[0.5, 0], [0.6, 0.28], [0.86, 0.1], [0.76, 0.38], [1, 0.45], [0.78, 0.6], [0.92, 0.88], [0.62, 0.76], [0.52, 1], [0.4, 0.78], [0.12, 0.92], [0.24, 0.62], [0, 0.52], [0.22, 0.4], [0.06, 0.14], [0.36, 0.26]];

/** One part: d, the tone it is filled with ('main' | 'light' | 'dark' | 'none'), and fill-rule. */
const P = (d, tone = 'main', extra = {}) => ({ d, tone, ...extra });
const simple = (points) => (b) => [P(poly(b, points))];

/**
 * A shape: id, names, default size, geometry(b) → parts, the box its text goes in (fractions
 * x, y, w, h), and the outline lines meet (clip).
 */
const S = (id, ko, en, geometry, { w = 100, h = 80, text = [0.1, 0.1, 0.8, 0.8], clip = 'rect' } = {}) => ({ id, ko, en, geometry, size: { w, h }, text, clip });

export const SHAPE_GROUPS = [
  { id: 'basic', ko: '기본 도형', en: 'Basic Shapes', shapes: [
    S('rectangle', '사각형', 'Rectangle', simple([[0, 0], [1, 0], [1, 1], [0, 1]]), { w: 110, h: 70 }),
    S('roundedRectangle', '둥근 사각형', 'Rounded Rectangle', (b) => { const r = r2(Math.min(b.w, b.h) * 0.18); return [P(`M${r2(b.x + r)} ${b.y}H${r2(b.x + b.w - r)}Q${r2(b.x + b.w)} ${b.y} ${r2(b.x + b.w)} ${r2(b.y + r)}V${r2(b.y + b.h - r)}Q${r2(b.x + b.w)} ${r2(b.y + b.h)} ${r2(b.x + b.w - r)} ${r2(b.y + b.h)}H${r2(b.x + r)}Q${b.x} ${r2(b.y + b.h)} ${b.x} ${r2(b.y + b.h - r)}V${r2(b.y + r)}Q${b.x} ${b.y} ${r2(b.x + r)} ${b.y}Z`)]; }, { w: 110, h: 70 }),
    S('circle', '원', 'Circle', (b) => [P(ell(b, 0.5, 0.5, 0.5, 0.5))], { w: 80, h: 80, text: [0.15, 0.15, 0.7, 0.7], clip: 'ellipse' }),
    S('triangle', '삼각형', 'Triangle', simple([[0.5, 0], [1, 1], [0, 1]]), { text: [0.22, 0.45, 0.56, 0.5] }),
    S('rightTriangle', '직각 삼각형', 'Right Triangle', simple([[0, 0], [1, 1], [0, 1]]), { text: [0.05, 0.5, 0.55, 0.45] }),
    S('diamond', '마름모', 'Diamond', simple([[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]]), { w: 110, h: 80, text: [0.25, 0.25, 0.5, 0.5], clip: 'diamond' }),
    S('pentagon', '오각형', 'Pentagon', simple([[0.5, 0], [1, 0.38], [0.81, 1], [0.19, 1], [0, 0.38]]), { w: 90, h: 86, text: [0.18, 0.3, 0.64, 0.6] }),
    S('hexagon', '육각형', 'Hexagon', simple([[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]]), { w: 110, h: 80, text: [0.18, 0.1, 0.64, 0.8] }),
    S('octagon', '팔각형', 'Octagon', simple([[0.3, 0], [0.7, 0], [1, 0.3], [1, 0.7], [0.7, 1], [0.3, 1], [0, 0.7], [0, 0.3]]), { w: 90, h: 90 }),
    S('parallelogram', '평행사변형', 'Parallelogram', simple([[0.2, 0], [1, 0], [0.8, 1], [0, 1]]), { w: 120, h: 70, text: [0.2, 0.1, 0.6, 0.8] }),
    S('trapezoid', '사다리꼴', 'Trapezoid', simple([[0.2, 0], [0.8, 0], [1, 1], [0, 1]]), { w: 120, h: 70, text: [0.18, 0.1, 0.64, 0.8] }),
    S('plus', '더하기', 'Plus', simple([[0.33, 0], [0.67, 0], [0.67, 0.33], [1, 0.33], [1, 0.67], [0.67, 0.67], [0.67, 1], [0.33, 1], [0.33, 0.67], [0, 0.67], [0, 0.33], [0.33, 0.33]]), { w: 80, h: 80, text: [0.33, 0.33, 0.34, 0.34] }),
    S('donut', '도넛', 'Donut', (b) => [P(`${ell(b, 0.5, 0.5, 0.5, 0.5)}${ell(b, 0.5, 0.5, 0.28, 0.28)}`, 'main', { evenodd: true })], { w: 80, h: 80, text: [0.25, 0.3, 0.5, 0.4], clip: 'ellipse' }),
    S('arch', '반원', 'Half Circle', (b) => [P(`M${b.x} ${r2(b.y + b.h)}A${r2(b.w / 2)} ${b.h} 0 0 1 ${r2(b.x + b.w)} ${r2(b.y + b.h)}Z`)], { w: 110, h: 55, text: [0.2, 0.35, 0.6, 0.6] }),
    S('frame', '액자', 'Frame', (b) => [P(`${poly(b, [[0, 0], [1, 0], [1, 1], [0, 1]])}${poly(b, [[0.12, 0.15], [0.12, 0.85], [0.88, 0.85], [0.88, 0.15]])}`, 'main', { evenodd: true })], { w: 110, h: 80, text: [0.14, 0.17, 0.72, 0.66] }),
    S('heptagon', '칠각형', 'Heptagon', simple(ngon(7)), { w: 90, h: 88, text: [0.18, 0.2, 0.64, 0.6] }),
  ] },
  { id: 'stars', ko: '별·폭발', en: 'Stars & Bursts', shapes: [
    S('star4', '4각 별', '4-Point Star', simple(star(4, 0.38)), { w: 80, h: 80, text: [0.3, 0.3, 0.4, 0.4] }),
    S('star5', '5각 별', '5-Point Star', simple(star(5, 0.42)), { w: 86, h: 82, text: [0.3, 0.38, 0.4, 0.34] }),
    S('star6', '6각 별', '6-Point Star', simple(star(6, 0.56)), { w: 84, h: 84, text: [0.25, 0.3, 0.5, 0.4] }),
    S('star8', '8각 별', '8-Point Star', simple(star(8, 0.7)), { w: 88, h: 88, text: [0.2, 0.25, 0.6, 0.5] }),
    S('seal', '인장', 'Seal', simple(star(16, 0.84)), { w: 90, h: 90, text: [0.18, 0.22, 0.64, 0.56] }),
    S('explosion', '폭발', 'Explosion', simple(EXPLOSION), { w: 110, h: 100, text: [0.25, 0.3, 0.5, 0.4] }),
    S('star7', '7각 별', '7-Point Star', simple(star(7, 0.5)), { w: 86, h: 86, text: [0.28, 0.32, 0.44, 0.36] }),
    S('star12', '12각 별', '12-Point Star', simple(star(12, 0.76)), { w: 90, h: 90, text: [0.2, 0.25, 0.6, 0.5] }),
    S('sparkle', '반짝임', 'Sparkle', simple(star(4, 0.2)), { w: 80, h: 80, text: [0.38, 0.4, 0.24, 0.2] }),
    S('burst', '터짐', 'Burst', simple(star(10, 0.62, -Math.PI / 2 + 0.2)), { w: 100, h: 96, text: [0.24, 0.3, 0.52, 0.4] }),
    S('star3', '3각 별', '3-Point Star', simple(star(3, 0.32)), { w: 86, h: 80, text: [0.36, 0.42, 0.28, 0.22] }),
    S('star10', '10각 별', '10-Point Star', simple(star(10, 0.55)), { w: 88, h: 88, text: [0.26, 0.3, 0.48, 0.4] }),
    S('star16', '16각 별', '16-Point Star', simple(star(16, 0.66)), { w: 90, h: 90, text: [0.22, 0.26, 0.56, 0.48] }),
    S('star24', '24각 별', '24-Point Star', simple(star(24, 0.86)), { w: 92, h: 92, text: [0.18, 0.22, 0.64, 0.56] }),
    S('compassStar', '나침반 별', 'Compass Star', simple(star(8, 0.3)), { w: 86, h: 86, text: [0.36, 0.4, 0.28, 0.2] }),
    S('explosion2', '폭발 2', 'Explosion 2', simple(BURST2), { w: 110, h: 100, text: [0.26, 0.32, 0.48, 0.36] }),
  ] },
  { id: 'arrows', ko: '화살표', en: 'Block Arrows', shapes: [
    S('arrowRight', '오른쪽 화살표', 'Right Arrow', simple(ARROW_RIGHT), { w: 120, h: 60, text: [0.04, 0.25, 0.7, 0.5] }),
    S('arrowLeft', '왼쪽 화살표', 'Left Arrow', simple(flipX(ARROW_RIGHT)), { w: 120, h: 60, text: [0.26, 0.25, 0.7, 0.5] }),
    S('arrowUp', '위쪽 화살표', 'Up Arrow', simple(flipY(swap(ARROW_RIGHT))), { w: 60, h: 120, text: [0.25, 0.3, 0.5, 0.6] }),
    S('arrowDown', '아래쪽 화살표', 'Down Arrow', simple(swap(ARROW_RIGHT)), { w: 60, h: 120, text: [0.25, 0.04, 0.5, 0.6] }),
    S('arrowLeftRight', '양쪽 화살표', 'Left-Right Arrow', simple(ARROW_BOTH), { w: 140, h: 60, text: [0.2, 0.25, 0.6, 0.5] }),
    S('arrowUpDown', '위아래 화살표', 'Up-Down Arrow', simple(swap(ARROW_BOTH)), { w: 60, h: 140, text: [0.25, 0.2, 0.5, 0.6] }),
    S('chevron', '갈매기형', 'Chevron', simple([[0, 0], [0.7, 0], [1, 0.5], [0.7, 1], [0, 1], [0.3, 0.5]]), { w: 120, h: 60, text: [0.3, 0.1, 0.45, 0.8] }),
    S('homePlate', '오각형 화살표', 'Pentagon Arrow', simple([[0, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0, 1]]), { w: 130, h: 60, text: [0.05, 0.1, 0.72, 0.8] }),
    S('notchedArrow', '홈 화살표', 'Notched Arrow', simple([[0, 0.25], [0.6, 0.25], [0.6, 0], [1, 0.5], [0.6, 1], [0.6, 0.75], [0, 0.75], [0.12, 0.5]]), { w: 120, h: 60, text: [0.14, 0.25, 0.6, 0.5] }),
    S('quadArrow', '네 방향 화살표', 'Quad Arrow', simple(QUAD), { w: 100, h: 100, text: [0.42, 0.42, 0.16, 0.16] }),
    S('chevronLeft', '왼쪽 갈매기형', 'Left Chevron', simple(flipX(CHEVRON)), { w: 120, h: 60, text: [0.25, 0.1, 0.45, 0.8] }),
    S('chevronUp', '위쪽 갈매기형', 'Up Chevron', simple(flipY(swap(CHEVRON))), { w: 60, h: 120, text: [0.1, 0.3, 0.8, 0.45] }),
    S('chevronDown', '아래쪽 갈매기형', 'Down Chevron', simple(swap(CHEVRON)), { w: 60, h: 120, text: [0.1, 0.25, 0.8, 0.45] }),
    S('homePlateLeft', '왼쪽 오각형 화살표', 'Left Pentagon Arrow', simple(flipX(HOME_PLATE)), { w: 130, h: 60, text: [0.23, 0.1, 0.72, 0.8] }),
    S('stripedArrow', '줄무늬 화살표', 'Striped Arrow', (b) => [P(poly(b, [[0, 0.25], [0.05, 0.25], [0.05, 0.75], [0, 0.75]]), 'dark'), P(poly(b, [[0.09, 0.25], [0.15, 0.25], [0.15, 0.75], [0.09, 0.75]]), 'dark'), P(poly(b, [[0.2, 0.25], [0.66, 0.25], [0.66, 0], [1, 0.5], [0.66, 1], [0.66, 0.75], [0.2, 0.75]]))], { w: 130, h: 60, text: [0.22, 0.25, 0.5, 0.5] }),
    S('arrowUpRight', '오른쪽 위 화살표', 'Up-Right Arrow', simple(turned(ARROW_RIGHT, -45, 0.92)), { w: 90, h: 90, text: [0.3, 0.35, 0.4, 0.3] }),
  ] },
  { id: 'symbols', ko: '기호', en: 'Symbols', shapes: [
    S('heart', '하트', 'Heart', (b) => [P(curve(b, ['M', 0.5, 1, 'C', 0.05, 0.7, -0.05, 0.25, 0.25, 0.06, 'C', 0.4, -0.02, 0.5, 0.1, 0.5, 0.2, 'C', 0.5, 0.1, 0.6, -0.02, 0.75, 0.06, 'C', 1.05, 0.25, 0.95, 0.7, 0.5, 1, 'Z']))], { w: 90, h: 82, text: [0.2, 0.22, 0.6, 0.4] }),
    S('cloud', '구름', 'Cloud', (b) => [P(curve(b, ['M', 0.25, 0.88, 'C', 0.04, 0.88, -0.02, 0.6, 0.15, 0.52, 'C', 0.05, 0.3, 0.25, 0.14, 0.4, 0.25, 'C', 0.46, 0.04, 0.76, 0.04, 0.79, 0.26, 'C', 0.96, 0.22, 1.03, 0.46, 0.91, 0.56, 'C', 1.03, 0.76, 0.86, 0.92, 0.71, 0.88, 'Z']))], { w: 130, h: 86, text: [0.18, 0.34, 0.66, 0.44] }),
    S('lightning', '번개', 'Lightning', simple([[0.55, 0], [0.15, 0.55], [0.45, 0.55], [0.35, 1], [0.85, 0.4], [0.55, 0.4], [0.7, 0]]), { w: 70, h: 100, text: [0.3, 0.4, 0.4, 0.2] }),
    S('moon', '달', 'Moon', (b) => [P(curve(b, ['M', 0.62, 0, 'C', 0.25, 0.05, 0.04, 0.28, 0.04, 0.5, 'C', 0.04, 0.8, 0.3, 1, 0.6, 1, 'C', 0.8, 1, 0.95, 0.9, 1, 0.8, 'C', 0.6, 0.86, 0.34, 0.66, 0.34, 0.4, 'C', 0.34, 0.2, 0.46, 0.08, 0.62, 0, 'Z']))], { w: 80, h: 90, text: [0.1, 0.35, 0.3, 0.3] }),
    S('sun', '해', 'Sun', (b) => [...Array.from({ length: 8 }, (_, i) => { const a = (i * Math.PI) / 4; const c = Math.cos(a); const s = Math.sin(a); const side = [-s * 0.08, c * 0.08]; return P(poly(b, [[0.5 + c * 0.36 + side[0], 0.5 + s * 0.36 + side[1]], [0.5 + c * 0.5, 0.5 + s * 0.5], [0.5 + c * 0.36 - side[0], 0.5 + s * 0.36 - side[1]]]), 'dark'); }), P(ell(b, 0.5, 0.5, 0.3, 0.3))], { w: 90, h: 90, text: [0.25, 0.3, 0.5, 0.4], clip: 'ellipse' }),
    S('checkMark', '체크', 'Check Mark', simple([[0, 0.55], [0.15, 0.4], [0.38, 0.62], [0.85, 0.08], [1, 0.24], [0.38, 0.92]]), { w: 90, h: 80, text: [0.35, 0.7, 0.3, 0.2] }),
    S('xMark', 'X 표시', 'X Mark', simple([[0.15, 0], [0.5, 0.35], [0.85, 0], [1, 0.15], [0.65, 0.5], [1, 0.85], [0.85, 1], [0.5, 0.65], [0.15, 1], [0, 0.85], [0.35, 0.5], [0, 0.15]]), { w: 80, h: 80, text: [0.4, 0.42, 0.2, 0.16] }),
    S('noSymbol', '금지', 'No Symbol', (b) => [P(`${ell(b, 0.5, 0.5, 0.5, 0.5)}${ell(b, 0.5, 0.5, 0.36, 0.36)}`, 'main', { evenodd: true }), P(poly(b, [[0.2, 0.27], [0.27, 0.2], [0.8, 0.73], [0.73, 0.8]]), 'dark')], { w: 80, h: 80, text: [0.3, 0.3, 0.4, 0.4], clip: 'ellipse' }),
    S('drop', '물방울', 'Drop', (b) => [P(curve(b, ['M', 0.5, 0, 'C', 0.62, 0.22, 0.95, 0.46, 0.95, 0.68, 'C', 0.95, 0.9, 0.75, 1, 0.5, 1, 'C', 0.25, 1, 0.05, 0.9, 0.05, 0.68, 'C', 0.05, 0.46, 0.38, 0.22, 0.5, 0, 'Z']))], { w: 76, h: 96, text: [0.18, 0.5, 0.64, 0.36] }),
    S('smiley', '웃는 얼굴', 'Smiley', (b) => [P(ell(b, 0.5, 0.5, 0.5, 0.5)), P(ell(b, 0.34, 0.38, 0.06, 0.08), 'dark'), P(ell(b, 0.66, 0.38, 0.06, 0.08), 'dark'), P(curve(b, ['M', 0.28, 0.6, 'Q', 0.5, 0.84, 0.72, 0.6]), 'none')], { w: 80, h: 80, text: [0.2, 0.86, 0.6, 0.12], clip: 'ellipse' }),
    S('minus', '빼기', 'Minus', simple([[0, 0.34], [1, 0.34], [1, 0.66], [0, 0.66]]), { w: 90, h: 40, text: [0.05, 0.1, 0.9, 0.8] }),
    S('equals', '같음', 'Equals', (b) => [P(poly(b, [[0, 0.1], [1, 0.1], [1, 0.4], [0, 0.4]])), P(poly(b, [[0, 0.6], [1, 0.6], [1, 0.9], [0, 0.9]]))], { w: 90, h: 60, text: [0.05, 0.1, 0.9, 0.3] }),
    S('cross', '십자가', 'Cross', simple(CROSS), { w: 70, h: 100, text: [0.4, 0.27, 0.2, 0.14] }),
    S('infinity', '무한', 'Infinity', (b) => [P(curve(b, ['M', 0.5, 0.5, 'C', 0.32, 0.12, 0, 0.1, 0, 0.5, 'C', 0, 0.9, 0.32, 0.88, 0.5, 0.5, 'C', 0.68, 0.12, 1, 0.1, 1, 0.5, 'C', 1, 0.9, 0.68, 0.88, 0.5, 0.5, 'Z']))], { w: 110, h: 56, text: [0.1, 0.35, 0.3, 0.3] }),
    S('plusCircle', '더하기 원', 'Plus Circle', (b) => [P(ell(b, 0.5, 0.5, 0.5, 0.5)), P(poly(b, [[0.42, 0.2], [0.58, 0.2], [0.58, 0.42], [0.8, 0.42], [0.8, 0.58], [0.58, 0.58], [0.58, 0.8], [0.42, 0.8], [0.42, 0.58], [0.2, 0.58], [0.2, 0.42], [0.42, 0.42]]), 'light')], { w: 80, h: 80, text: [0.3, 0.82, 0.4, 0.12], clip: 'ellipse' }),
    S('pin', '위치 핀', 'Map Pin', (b) => [P(`${curve(b, ['M', 0.5, 1, 'C', 0.22, 0.66, 0.04, 0.48, 0.04, 0.32, 'C', 0.04, 0.12, 0.24, 0, 0.5, 0, 'C', 0.76, 0, 0.96, 0.12, 0.96, 0.32, 'C', 0.96, 0.48, 0.78, 0.66, 0.5, 1, 'Z'])}${ell(b, 0.5, 0.32, 0.16, 0.13)}`, 'main', { evenodd: true })], { w: 70, h: 100, text: [0.2, 0.52, 0.6, 0.16] }),
  ] },
  { id: 'objects', ko: '입체·사물', en: '3D & Objects', shapes: [
    S('cube', '정육면체', 'Cube', (b) => [P(poly(b, [[0, 0.25], [0.75, 0.25], [0.75, 1], [0, 1]])), P(poly(b, [[0, 0.25], [0.25, 0], [1, 0], [0.75, 0.25]]), 'light'), P(poly(b, [[0.75, 0.25], [1, 0], [1, 0.75], [0.75, 1]]), 'dark')], { w: 100, h: 100, text: [0.04, 0.3, 0.67, 0.66] }),
    S('cylinder', '원기둥', 'Cylinder', (b) => [P(curve(b, ['M', 0, 0.12, 'L', 0, 0.88, 'C', 0, 1.04, 1, 1.04, 1, 0.88, 'L', 1, 0.12, 'C', 1, 0.28, 0, 0.28, 0, 0.12, 'Z'])), P(curve(b, ['M', 0, 0.12, 'C', 0, -0.04, 1, -0.04, 1, 0.12, 'C', 1, 0.28, 0, 0.28, 0, 0.12, 'Z']), 'light')], { w: 90, h: 110, text: [0.08, 0.3, 0.84, 0.56] }),
    S('cone', '원뿔', 'Cone', (b) => [P(curve(b, ['M', 0.5, 0, 'L', 1, 0.86, 'C', 1, 1.03, 0, 1.03, 0, 0.86, 'Z'])), P(curve(b, ['M', 0, 0.86, 'C', 0, 0.72, 1, 0.72, 1, 0.86]), 'none')], { w: 90, h: 100, text: [0.25, 0.45, 0.5, 0.3] }),
    S('pyramid', '피라미드', 'Pyramid', (b) => [P(poly(b, [[0.5, 0], [0, 0.85], [0.58, 1]])), P(poly(b, [[0.5, 0], [0.58, 1], [1, 0.8]]), 'dark')], { w: 100, h: 90, text: [0.18, 0.55, 0.36, 0.3] }),
    S('document', '문서', 'Document', (b) => [P(curve(b, ['M', 0, 0, 'L', 1, 0, 'L', 1, 0.85, 'C', 0.75, 0.7, 0.25, 1.05, 0, 0.88, 'Z']))], { w: 110, h: 80, text: [0.08, 0.08, 0.84, 0.7] }),
    S('folder', '폴더', 'Folder', (b) => [P(poly(b, [[0, 0.04], [0.34, 0.04], [0.42, 0.18], [0, 0.18]]), 'light'), P(poly(b, [[0, 0.18], [1, 0.18], [1, 1], [0, 1]]))], { w: 110, h: 84, text: [0.08, 0.26, 0.84, 0.66] }),
    S('banner', '리본 배너', 'Ribbon Banner', (b) => [P(poly(b, [[0, 0.3], [0.2, 0.3], [0.2, 1], [0, 1], [0.08, 0.65]]), 'dark'), P(poly(b, [[1, 0.3], [0.8, 0.3], [0.8, 1], [1, 1], [0.92, 0.65]]), 'dark'), P(poly(b, [[0.1, 0], [0.9, 0], [0.9, 0.72], [0.1, 0.72]]))], { w: 150, h: 60, text: [0.12, 0.04, 0.76, 0.64] }),
    S('tag', '태그', 'Tag', (b) => [P(`${poly(b, [[0, 0.5], [0.25, 0], [1, 0], [1, 1], [0.25, 1]])}${ell(b, 0.2, 0.5, 0.045, 0.09)}`, 'main', { evenodd: true })], { w: 120, h: 56, text: [0.3, 0.1, 0.66, 0.8] }),
    S('flag', '깃발', 'Flag', (b) => [P(poly(b, [[0.04, 0], [0.1, 0], [0.1, 1], [0.04, 1]]), 'dark'), P(curve(b, ['M', 0.1, 0.04, 'C', 0.4, -0.06, 0.6, 0.16, 1, 0.06, 'L', 1, 0.6, 'C', 0.6, 0.7, 0.4, 0.48, 0.1, 0.58, 'Z']))], { w: 100, h: 100, text: [0.16, 0.1, 0.8, 0.44] }),
    S('shield', '방패', 'Shield', (b) => [P(curve(b, ['M', 0.5, 0, 'L', 1, 0.15, 'L', 1, 0.45, 'C', 1, 0.75, 0.75, 0.92, 0.5, 1, 'C', 0.25, 0.92, 0, 0.75, 0, 0.45, 'L', 0, 0.15, 'Z']))], { w: 86, h: 100, text: [0.14, 0.2, 0.72, 0.5] }),
    S('prism', '삼각기둥', 'Prism', (b) => [P(poly(b, [[0, 1], [0.3, 0.2], [0.6, 1]])), P(poly(b, [[0.3, 0.2], [0.7, 0], [1, 0.8], [0.6, 1]]), 'dark')], { w: 110, h: 90, text: [0.12, 0.6, 0.36, 0.3] }),
    S('sphere', '구', 'Sphere', (b) => [P(ell(b, 0.5, 0.5, 0.5, 0.5)), P(ell(b, 0.36, 0.32, 0.16, 0.1), 'light')], { w: 84, h: 84, text: [0.18, 0.45, 0.64, 0.3], clip: 'ellipse' }),
    S('slab', '판', 'Slab', (b) => [P(poly(b, [[0, 0.4], [0.85, 0.4], [0.85, 1], [0, 1]])), P(poly(b, [[0, 0.4], [0.15, 0], [1, 0], [0.85, 0.4]]), 'light'), P(poly(b, [[0.85, 0.4], [1, 0], [1, 0.6], [0.85, 1]]), 'dark')], { w: 130, h: 60, text: [0.04, 0.44, 0.78, 0.52] }),
    S('noteFold', '접힌 메모', 'Folded Note', (b) => [P(poly(b, [[0, 0], [1, 0], [1, 0.76], [0.76, 1], [0, 1]])), P(poly(b, [[1, 0.76], [0.76, 0.76], [0.76, 1]]), 'dark')], { w: 100, h: 90, text: [0.08, 0.08, 0.84, 0.66] }),
    S('gear', '톱니바퀴', 'Gear', (b) => [P(`${poly(b, star(10, 0.8))}${ell(b, 0.5, 0.5, 0.18, 0.18)}`, 'main', { evenodd: true })], { w: 90, h: 90, text: [0.3, 0.78, 0.4, 0.14], clip: 'ellipse' }),
    S('battery', '배터리', 'Battery', (b) => [P(poly(b, [[0, 0.1], [0.9, 0.1], [0.9, 0.9], [0, 0.9]])), P(poly(b, [[0.9, 0.32], [1, 0.32], [1, 0.68], [0.9, 0.68]]), 'dark'), P(poly(b, [[0.06, 0.22], [0.58, 0.22], [0.58, 0.78], [0.06, 0.78]]), 'light')], { w: 120, h: 60, text: [0.06, 0.22, 0.52, 0.56] }),
  ] },
];

export const STENCIL_SHAPES = SHAPE_GROUPS.flatMap((group) => group.shapes.map((shape) => ({ ...shape, group: group.id })));
const SHAPE_BY_ID = new Map(STENCIL_SHAPES.map((shape) => [shape.id, shape]));
/** A shape by id; an unknown id (a file from a newer version) draws as a rectangle. */
export const stencilShape = (id) => SHAPE_BY_ID.get(id) ?? SHAPE_BY_ID.get('rectangle');
export const isStencilShape = (id) => SHAPE_BY_ID.has(id);

// ───────────────────────── tones: the scheme's fill, lighter and darker

/** Lighter (amount > 0) or darker (amount < 0) hex colour; anything else is returned as it is. */
export function tint(color, amount) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(color ?? '').trim()) ?? /^#?([0-9a-f]{3})$/i.exec(String(color ?? '').trim());
  if (!m) return color;
  const hex = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
  const v = parseInt(hex, 16);
  const ch = (c) => Math.max(0, Math.min(255, Math.round(amount < 0 ? c * (1 + amount) : c + (255 - c) * amount)));
  return `#${((1 << 24) + (ch(v >> 16) << 16) + (ch((v >> 8) & 255) << 8) + ch(v & 255)).toString(16).slice(1)}`;
}

/** The colours of a shape's parts from the drawing style { fill, line } and whether the scheme is dark. */
export function shapeTones(fill, line, dark = false) {
  return { main: fill, light: tint(fill, dark ? 0.22 : 0.55), dark: tint(fill, dark ? -0.45 : -0.22), none: 'none', line };
}

const HEX = /^#([0-9a-f]{6})$/i;
/** `a` moved `amount` (0…1) of the way to `b`; anything not #rrggbb is returned as `a`. */
export function mixHex(a, b, amount) {
  const x = HEX.exec(String(a ?? ''));
  const y = HEX.exec(String(b ?? ''));
  if (!x || !y) return a;
  const p = parseInt(x[1], 16);
  const q = parseInt(y[1], 16);
  const ch = (shift) => Math.round(((p >> shift) & 255) * (1 - amount) + ((q >> shift) & 255) * amount);
  return `#${((1 << 24) + (ch(16) << 16) + (ch(8) << 8) + ch(0)).toString(16).slice(1)}`;
}

/**
 * A shape in the colour scheme: its fill tinted with the scheme's accent (lighter and darker
 * tones for the faces of a cube, the top of a cylinder …), its outline a deeper accent.
 */
export function accentTones(fill, accent, line, dark = false) {
  if (!HEX.test(String(fill ?? '')) || !HEX.test(String(accent ?? ''))) return shapeTones(fill, line, dark);
  return {
    main: mixHex(fill, accent, dark ? 0.2 : 0.32),
    light: mixHex(fill, accent, dark ? 0.32 : 0.14),
    dark: mixHex(fill, accent, dark ? 0.08 : 0.58),
    none: 'none',
    line: HEX.test(String(line ?? '')) ? mixHex(accent, line, dark ? 0.35 : 0.45) : line,
  };
}

// ───────────────────────── emoji (eight groups of 40: every row of the panel's eight columns full)

const E = (id, ko, en, list) => ({ id, ko, en, emoji: list });
export const EMOJI_GROUPS = [
  E('smileys', '표정', 'Smileys', ['😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '😉', '😊', '😇', '🥰', '😍', '🤩', '😘', '😋', '😎', '🤓', '🥳', '😏', '😌', '😴', '🤔', '🤗', '🤭', '😮', '😢', '😭', '😡', '😐', '😑', '😶', '🙄', '😬', '😷', '🤒', '🤯', '😱', '🥺']),
  E('people', '사람·손', 'People & Hands', ['👍', '👎', '👏', '🙌', '🤝', '🙏', '💪', '✌️', '🤞', '👋', '👌', '☝️', '👀', '🧠', '👶', '🧒', '👩', '👨', '🧓', '👩‍💻', '👨‍🍳', '👩‍🎨', '🧑‍🏫', '🧑‍🚀', '🧑‍⚕️', '🧑‍🔬', '🧑‍🔧', '🧑‍💼', '🙋', '🤷', '🤚', '✋', '🖐️', '👊', '✊', '🤙', '👆', '👇', '👈', '👉']),
  E('nature', '자연·동물', 'Nature & Animals', ['🌸', '🌼', '🌻', '🌹', '🌷', '🍀', '🌿', '🌴', '🌵', '🍁', '🍂', '🌈', '☀️', '🌙', '⭐', '🌟', '⚡', '🔥', '❄️', '🌊', '🐶', '🐱', '🐻', '🐼', '🦊', '🐰', '🦁', '🐯', '🐸', '🐧', '🐨', '🐮', '🐷', '🐵', '🦄', '🐝', '🦋', '🐢', '🐬', '🐳']),
  E('food', '음식', 'Food & Drink', ['🍎', '🍓', '🍒', '🍑', '🍋', '🍉', '🍇', '🥑', '🍕', '🍔', '🍟', '🌮', '🍣', '🍜', '🍝', '🥐', '🍞', '🧁', '🍰', '🎂', '🍩', '🍪', '🍫', '🍦', '☕', '🍵', '🧋', '🍹', '🍷', '🍺', '🍌', '🍍', '🥝', '🥕', '🌽', '🥦', '🍄', '🧀', '🥚', '🥗']),
  E('activity', '활동', 'Activities', ['🎉', '🎊', '🎈', '🎁', '🎀', '🏆', '🥇', '🎯', '⚽', '🏀', '⚾', '🎾', '🏐', '🎮', '🎲', '🧩', '🎨', '🎬', '🎤', '🎧', '🎸', '🎹', '🎷', '🎺', '🥁', '📚', '✏️', '🖌️', '🏃', '🧘', '🏈', '🏓', '🏸', '⛳', '🎳', '🏊', '🚴', '🎻', '🎭', '🎪']),
  E('travel', '여행·장소', 'Travel & Places', ['🚗', '🚕', '🚌', '🚲', '🛵', '🚀', '✈️', '🚢', '🏠', '🏢', '🏫', '🏥', '🏰', '🗼', '🗽', '⛰️', '🏖️', '🏕️', '🗺️', '🧳', '⛱️', '🎡', '🎢', '🌍', '🚆', '🚇', '🚁', '⛵', '🏛️', '🌉', '🚓', '🚑', '🚒', '🚜', '🏍️', '🛴', '🚂', '🗻', '🏝️', '🏟️']),
  E('objects', '사물', 'Objects', ['💡', '📱', '💻', '⌚', '📷', '🎥', '📞', '📧', '📦', '📌', '📎', '✂️', '🔑', '🔒', '🛒', '💰', '💳', '📈', '📊', '📅', '⏰', '🔔', '📣', '💬', '❤️', '🧡', '💛', '💚', '💙', '💜', '🖥️', '⌨️', '🖨️', '🔋', '🔌', '💾', '📁', '📝', '🔍', '🔧']),
  E('symbols', '기호', 'Symbols', ['✅', '❌', '⭕', '❗', '❓', '💯', '🆕', '🆓', '🔝', '🔴', '✨', '💫', '💥', '💢', '♻️', '⚠️', '➡️', '⬅️', '⬆️', '⬇️', '🔺', '🔻', '🔶', '🔷', '🟥', '🟧', '🟨', '🟩', '🟦', '🟪', '⬛', '⬜', '🔵', '🟢', '🟡', '🟣', '🟠', '✔️', '➕', '➖']),
];
export const ALL_EMOJI = EMOJI_GROUPS.flatMap((group) => group.emoji);

/** At most this many characters (a family emoji joins several); never markup. */
export const EMOJI_MAX = 16;
export const cleanEmoji = (value) => [...String(value ?? '').replace(/[<>&"'\u0000-\u001f]/g, '').trim()].slice(0, EMOJI_MAX).join('');

// ───────────────────────── input tools: view types and the fields the Properties editor shows

/** Colours a sticky note or a badge can take: 'theme' follows the colour scheme, the rest are hues. */
export const TINTS = ['theme', 'yellow', 'orange', 'pink', 'purple', 'blue', 'green', 'gray'];
export const TINT_HUES = { yellow: 50, orange: 28, pink: 335, purple: 270, blue: 210, green: 135, gray: 220 };
export const CALLOUT_STYLES = ['rect', 'round', 'oval', 'cloud', 'line', 'pill', 'cut', 'shout'];
export const CALLOUT_POINTERS = ['bottomLeft', 'bottom', 'bottomRight', 'left', 'right', 'top', 'none'];
export const LIST_STYLES = ['bullet', 'number', 'check', 'dash', 'letter'];
export const LINE_KINDS = ['solid', 'dash', 'dot', 'double'];
export const HEADING_LEVELS = ['1', '2', '3'];

/**
 * view type → [[field, kind, options]]: kind 'select' (options: values), 'check', 'number'
 * ({ min, max, step }), 'text' ({ max }). Labels: vf.<field>, options: vf.<field>.<value>.
 */
export const VIEW_FIELDS = {
  ShapeView: [['stencil', 'shape']],
  EmojiView: [['emoji', 'text', { max: EMOJI_MAX }]],
  CalloutView: [['calloutStyle', 'select', CALLOUT_STYLES], ['pointer', 'select', CALLOUT_POINTERS]],
  StickyView: [['tint', 'select', TINTS]],
  HeadingView: [['level', 'select', HEADING_LEVELS], ['rule', 'check']],
  ListView: [['listStyle', 'select', LIST_STYLES]],
  TableView: [['headerRow', 'check'], ['headerColumn', 'check']],
  CodeView: [['lineNumbers', 'check']],
  BadgeView: [['tint', 'select', TINTS]],
  QuoteView: [['cite', 'text', { max: 120 }]],
  DividerView: [['lineKind', 'select', LINE_KINDS]],
  ProgressView: [['progress', 'number', { min: 0, max: 100, step: 5 }], ['showPercent', 'check']],
  RatingView: [['rating', 'number', { min: 0, max: 10, step: 0.5 }], ['outOf', 'number', { min: 3, max: 10, step: 1 }]],
};

/** The fields' starting values, and a starting text in each language (the tool gives these to a new view). */
export const INPUT_DEFAULTS = {
  ShapeView: { view: { stencil: 'rectangle' }, ko: '', en: '' },
  EmojiView: { view: { emoji: '😀' }, ko: '', en: '' },
  CalloutView: { view: { calloutStyle: 'round', pointer: 'bottomLeft' }, ko: '말풍선', en: 'Callout' },
  StickyView: { view: { tint: 'yellow' }, ko: '메모를 입력하세요', en: 'Write a note' },
  HeadingView: { view: { level: '1', rule: true }, ko: '제목', en: 'Heading' },
  ListView: { view: { listStyle: 'bullet' }, ko: '첫째 항목\n둘째 항목\n셋째 항목', en: 'First item\nSecond item\nThird item' },
  TableView: { view: { headerRow: true, headerColumn: false }, ko: '이름 | 값 | 비고\n가 | 1 | \n나 | 2 | ', en: 'Name | Value | Note\nA | 1 | \nB | 2 | ' },
  CodeView: { view: { lineNumbers: true }, ko: 'function hello() {\n  return "hi";\n}', en: 'function hello() {\n  return "hi";\n}' },
  BadgeView: { view: { tint: 'blue' }, ko: '새 기능', en: 'New' },
  QuoteView: { view: { cite: '' }, ko: '인용할 글', en: 'A quotation' },
  DividerView: { view: { lineKind: 'solid' }, ko: '', en: '' },
  ProgressView: { view: { progress: 60, showPercent: true }, ko: '진행률', en: 'Progress' },
  RatingView: { view: { rating: 4, outOf: 5 }, ko: '', en: '' },
};

/** The input tools of every diagram's toolbox, in order. */
export const INPUT_TOOLS = ['CalloutView', 'StickyView', 'HeadingView', 'ListView', 'TableView', 'CodeView', 'BadgeView', 'QuoteView', 'DividerView', 'ProgressView', 'RatingView', 'EmojiView', 'ShapeView'];

/** A field's value made safe: a known option, a number in range, a short text, or a boolean. */
export function cleanViewField(type, field, value) {
  const spec = (VIEW_FIELDS[type] ?? []).find(([key]) => key === field);
  if (!spec) return undefined;
  const [, kind, options] = spec;
  if (kind === 'check') return value === true || value === 'true' || value === 'on';
  if (kind === 'number') {
    const number = Number(value);
    if (!Number.isFinite(number)) return options.min;
    return Math.max(options.min, Math.min(options.max, Math.round(number / options.step) * options.step));
  }
  if (kind === 'select') return options.includes(String(value)) ? String(value) : options[0];
  if (kind === 'shape') return isStencilShape(String(value)) ? String(value) : 'rectangle';
  if (field === 'emoji') return cleanEmoji(value);
  return String(value ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, options?.max ?? 200);
}

// ───────────────────────── the stencil items of the panel and the tools they make

/** The panel's sections: { id, kind, ko, en, items: [{ id, ko, en }] } (the user's pictures are added by the page). */
export function stencilSections() {
  return [
    { id: 'shapes', ko: '도형', en: 'Shapes', groups: [
      ...SHAPE_GROUPS.map((group) => ({ id: `shapes:${group.id}`, ko: group.ko, en: group.en, items: group.shapes.map((shape) => ({ id: `shape:${shape.id}`, ko: shape.ko, en: shape.en })) })),
      { id: 'shapes:callouts', ko: '말풍선', en: 'Callouts', items: CALLOUT_STYLES.map((style) => ({ id: `callout:${style}`, ko: CALLOUT_NAMES[style][0], en: CALLOUT_NAMES[style][1] })) },
    ] },
    { id: 'emoji', ko: '이모티콘', en: 'Emoji', groups: EMOJI_GROUPS.map((group) => ({ id: `emoji:${group.id}`, ko: group.ko, en: group.en, items: group.emoji.map((char) => ({ id: `emoji:${char}`, ko: char, en: char })) })) },
    { id: 'icons', ko: '아이콘', en: 'Icons', groups: ICON_GROUPS.map((group) => ({ id: `icons:${group.id}`, ko: group.ko, en: group.en, items: group.icons.map((item) => ({ id: `icon:${item.id}`, ko: item.ko, en: item.en })) })) },
  ];
}
const CALLOUT_NAMES = { pill: ['알약 말풍선', 'Pill Callout'], cut: ['모서리 깎은 말풍선', 'Cut-Corner Callout'], shout: ['외침 말풍선', 'Shout Callout'], rect: ['사각 말풍선', 'Rectangle Callout'], round: ['둥근 말풍선', 'Rounded Callout'], oval: ['타원 말풍선', 'Oval Callout'], cloud: ['생각 풍선', 'Thought Bubble'], line: ['선 말풍선', 'Line Callout'] };

/**
 * The node tool a stencil item places: `shape:<id>`, `callout:<style>`, `emoji:<chars>`,
 * `icon:<id>`, or `mine:<id>` with the user's picture { src } (myIcons: the stored list).
 */
export function stencilTool(id, { language = 'en', myIcons = [] } = {}) {
  const at = String(id ?? '').indexOf(':');
  if (at < 0) return null;
  const kind = id.slice(0, at);
  const value = id.slice(at + 1);
  const tool = (type, view, size, ko, en) => ({ id: `stencil:${id}`, type, kind: 'node', icon: 'stencils', ko, en, attrs: {}, view, size });
  if (kind === 'shape') {
    if (!isStencilShape(value)) return null;
    const shape = stencilShape(value);
    return tool('ShapeView', { stencil: shape.id, text: '' }, { ...shape.size }, shape.ko, shape.en);
  }
  if (kind === 'callout') {
    if (!CALLOUT_STYLES.includes(value)) return null;
    return tool('CalloutView', { calloutStyle: value, pointer: 'bottomLeft', text: language === 'ko' ? '말풍선' : 'Callout' }, { w: 150, h: 90 }, ...CALLOUT_NAMES[value]);
  }
  if (kind === 'emoji') {
    const emoji = cleanEmoji(value);
    return emoji ? tool('EmojiView', { emoji, text: '' }, { w: 56, h: 56 }, emoji, emoji) : null;
  }
  if (kind === 'icon') {
    const item = libraryIcon(value);
    return item ? tool('IconView', { iconId: item.id, src: '' }, { w: 48, h: 48 }, item.ko, item.en) : null;
  }
  if (kind === 'mine') {
    const item = myIcons.find((entry) => entry.id === value);
    return item ? tool('IconView', { iconId: item.id, src: item.src }, { w: 64, h: 64 }, item.name, item.name) : null;
  }
  return null;
}

/** Does an item match a search? (names in both languages, the group's names, the emoji itself). */
export function stencilMatches(item, group, query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return true;
  return `${item.ko} ${item.en} ${group.ko} ${group.en}`.toLowerCase().includes(q);
}
