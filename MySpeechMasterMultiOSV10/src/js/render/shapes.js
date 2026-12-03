// Preset shape geometry for MySpeechMaster (DOM-free).
//
// Shape ids are OOXML preset geometry names (written to PPTX as <a:prstGeom prst="id">).
// Adjustments (`adj`) are 0..1 fractions; their meaning is shape specific and documented next
// to each builder. Paths use element-local coordinates (0..w, 0..h); callout tips may lie
// outside that box on purpose.
//
// shapeGeometry(id, w, h, adj) -> {
//   d,        SVG path of the shape body (filled + stroked)
//   extra?,   [{ d, fill: 'darken'|'lighten'|'none' }] drawn on top (cube sides, can lid, ...)
//   text,     { x, y, w, h } text rectangle
//   noFill?,  true when `d` is an open outline that must only be stroked (brackets, braces, arc)
// }
import { actionButtonGeometry } from './actionButtons.js';   // show package: Action Buttons
import { OOXML_SHAPES } from './ooxmlShapes.data.js';   // package fillline: exact DrawingML presets
import { isOoxmlShape, ooxmlGeometry, ooxmlHandles, ooxmlDefaultAdj } from './ooxmlGeom.js';   // package fillline

export const SHAPES = [
  // basic
  { id: 'rect', cat: 'basic', ko: '직사각형', en: 'Rectangle' },
  { id: 'roundRect', cat: 'basic', ko: '둥근 사각형', en: 'Rounded Rectangle', adj: [0.1667] },
  { id: 'snip1Rect', cat: 'basic', ko: '한쪽 모서리가 잘린 사각형', en: 'Snip Single Corner Rectangle', adj: [0.1667] },
  { id: 'snip2SameRect', cat: 'basic', ko: '양쪽 모서리가 잘린 사각형', en: 'Snip Same Side Corner Rectangle', adj: [0.1667] },
  { id: 'round1Rect', cat: 'basic', ko: '한쪽 모서리가 둥근 사각형', en: 'Round Single Corner Rectangle', adj: [0.1667] },
  { id: 'round2SameRect', cat: 'basic', ko: '양쪽 모서리가 둥근 사각형', en: 'Round Same Side Corner Rectangle', adj: [0.1667] },
  { id: 'ellipse', cat: 'basic', ko: '타원', en: 'Oval' },
  { id: 'triangle', cat: 'basic', ko: '이등변 삼각형', en: 'Isosceles Triangle', adj: [0.5] },
  { id: 'rtTriangle', cat: 'basic', ko: '직각 삼각형', en: 'Right Triangle' },
  { id: 'parallelogram', cat: 'basic', ko: '평행 사변형', en: 'Parallelogram', adj: [0.25] },
  { id: 'trapezoid', cat: 'basic', ko: '사다리꼴', en: 'Trapezoid', adj: [0.25] },
  { id: 'diamond', cat: 'basic', ko: '다이아몬드', en: 'Diamond' },
  { id: 'pentagon', cat: 'basic', ko: '오각형', en: 'Pentagon' },
  { id: 'hexagon', cat: 'basic', ko: '육각형', en: 'Hexagon', adj: [0.25] },
  { id: 'heptagon', cat: 'basic', ko: '칠각형', en: 'Heptagon' },
  { id: 'octagon', cat: 'basic', ko: '팔각형', en: 'Octagon', adj: [0.2929] },
  { id: 'decagon', cat: 'basic', ko: '십각형', en: 'Decagon' },
  { id: 'dodecagon', cat: 'basic', ko: '십이각형', en: 'Dodecagon' },
  { id: 'pie', cat: 'basic', ko: '부분 원형', en: 'Partial Circle', adj: [0, 0.75] },
  { id: 'chord', cat: 'basic', ko: '현', en: 'Chord', adj: [0.125, 0.75] },
  { id: 'arc', cat: 'basic', ko: '호', en: 'Arc', adj: [0.75, 0] },
  { id: 'blockArc', cat: 'basic', ko: '막힌 원호', en: 'Block Arc', adj: [0.5, 0, 0.25] },
  { id: 'donut', cat: 'basic', ko: '도넛', en: 'Donut', adj: [0.25] },
  { id: 'noSmoking', cat: 'basic', ko: '금지 기호', en: '"No" Symbol', adj: [0.1875] },
  { id: 'plus', cat: 'basic', ko: '십자형', en: 'Cross', adj: [0.25] },
  { id: 'frame', cat: 'basic', ko: '액자', en: 'Frame', adj: [0.125] },
  { id: 'halfFrame', cat: 'basic', ko: '반 액자', en: 'Half Frame', adj: [0.3333, 0.3333] },
  { id: 'corner', cat: 'basic', ko: 'L 도형', en: 'L-Shape', adj: [0.5, 0.5] },
  { id: 'diagStripe', cat: 'basic', ko: '대각선 줄무늬', en: 'Diagonal Stripe', adj: [0.5] },
  { id: 'can', cat: 'basic', ko: '원통형', en: 'Can', adj: [0.25] },
  { id: 'cube', cat: 'basic', ko: '정육면체', en: 'Cube', adj: [0.25] },
  { id: 'bevel', cat: 'basic', ko: '빗면', en: 'Bevel', adj: [0.125] },
  { id: 'foldedCorner', cat: 'basic', ko: '모서리가 접힌 도형', en: 'Folded Corner', adj: [0.1667] },
  { id: 'smileyFace', cat: 'basic', ko: '웃는 얼굴', en: 'Smiley Face', adj: [0.8] },
  { id: 'heart', cat: 'basic', ko: '하트', en: 'Heart' },
  { id: 'lightningBolt', cat: 'basic', ko: '번개', en: 'Lightning Bolt' },
  { id: 'sun', cat: 'basic', ko: '해', en: 'Sun', adj: [0.25] },
  { id: 'moon', cat: 'basic', ko: '달', en: 'Moon', adj: [0.5] },
  { id: 'cloud', cat: 'basic', ko: '구름', en: 'Cloud' },
  { id: 'teardrop', cat: 'basic', ko: '눈물 방울', en: 'Teardrop', adj: [1] },
  { id: 'plaque', cat: 'basic', ko: '배지', en: 'Plaque', adj: [0.1667] },
  { id: 'bracketPair', cat: 'basic', ko: '양쪽 대괄호', en: 'Double Bracket', adj: [0.1667] },
  { id: 'bracePair', cat: 'basic', ko: '양쪽 중괄호', en: 'Double Brace', adj: [0.0833] },
  { id: 'leftBracket', cat: 'basic', ko: '왼쪽 대괄호', en: 'Left Bracket', adj: [0.0833] },
  { id: 'rightBracket', cat: 'basic', ko: '오른쪽 대괄호', en: 'Right Bracket', adj: [0.0833] },
  { id: 'leftBrace', cat: 'basic', ko: '왼쪽 중괄호', en: 'Left Brace', adj: [0.0833, 0.5] },
  { id: 'rightBrace', cat: 'basic', ko: '오른쪽 중괄호', en: 'Right Brace', adj: [0.0833, 0.5] },
  // arrows
  { id: 'rightArrow', cat: 'arrows', ko: '오른쪽 화살표', en: 'Right Arrow', adj: [0.5, 0.5] },
  { id: 'leftArrow', cat: 'arrows', ko: '왼쪽 화살표', en: 'Left Arrow', adj: [0.5, 0.5] },
  { id: 'upArrow', cat: 'arrows', ko: '위쪽 화살표', en: 'Up Arrow', adj: [0.5, 0.5] },
  { id: 'downArrow', cat: 'arrows', ko: '아래쪽 화살표', en: 'Down Arrow', adj: [0.5, 0.5] },
  { id: 'leftRightArrow', cat: 'arrows', ko: '왼쪽/오른쪽 화살표', en: 'Left-Right Arrow', adj: [0.5, 0.5] },
  { id: 'upDownArrow', cat: 'arrows', ko: '위쪽/아래쪽 화살표', en: 'Up-Down Arrow', adj: [0.5, 0.5] },
  { id: 'quadArrow', cat: 'arrows', ko: '네 방향 화살표', en: 'Quad Arrow', adj: [0.225, 0.225, 0.225] },
  { id: 'bentArrow', cat: 'arrows', ko: '굽은 화살표', en: 'Bent Arrow', adj: [0.25, 0.25] },
  { id: 'uturnArrow', cat: 'arrows', ko: 'U턴 화살표', en: 'U-Turn Arrow', adj: [0.25, 0.25] },
  { id: 'curvedRightArrow', cat: 'arrows', ko: '오른쪽으로 구부러진 화살표', en: 'Curved Right Arrow', adj: [0.2, 0.25] },
  { id: 'stripedRightArrow', cat: 'arrows', ko: '줄무늬가 있는 오른쪽 화살표', en: 'Striped Right Arrow', adj: [0.5, 0.5] },
  { id: 'notchedRightArrow', cat: 'arrows', ko: '톱니 모양의 오른쪽 화살표', en: 'Notched Right Arrow', adj: [0.5, 0.5] },
  { id: 'homePlate', cat: 'arrows', ko: '오각형 화살표', en: 'Pentagon Arrow', adj: [0.5] },
  { id: 'chevron', cat: 'arrows', ko: '갈매기형 수장', en: 'Chevron', adj: [0.5] },
  { id: 'rightArrowCallout', cat: 'arrows', ko: '오른쪽 화살표 설명선', en: 'Right Arrow Callout', adj: [0.65, 0.25, 0.25] },
  { id: 'circularArrow', cat: 'arrows', ko: '원형 화살표', en: 'Circular Arrow', adj: [0.2, 0.5] },
  // flowchart
  { id: 'flowChartProcess', cat: 'flowchart', ko: '순서도: 프로세스', en: 'Flowchart: Process' },
  { id: 'flowChartAlternateProcess', cat: 'flowchart', ko: '순서도: 대체 프로세스', en: 'Flowchart: Alternate Process' },
  { id: 'flowChartDecision', cat: 'flowchart', ko: '순서도: 판단', en: 'Flowchart: Decision' },
  { id: 'flowChartInputOutput', cat: 'flowchart', ko: '순서도: 데이터', en: 'Flowchart: Data' },
  { id: 'flowChartPredefinedProcess', cat: 'flowchart', ko: '순서도: 미리 정의된 프로세스', en: 'Flowchart: Predefined Process' },
  { id: 'flowChartDocument', cat: 'flowchart', ko: '순서도: 문서', en: 'Flowchart: Document' },
  { id: 'flowChartMultidocument', cat: 'flowchart', ko: '순서도: 다중 문서', en: 'Flowchart: Multidocument' },
  { id: 'flowChartTerminator', cat: 'flowchart', ko: '순서도: 단말', en: 'Flowchart: Terminator' },
  { id: 'flowChartPreparation', cat: 'flowchart', ko: '순서도: 준비', en: 'Flowchart: Preparation' },
  { id: 'flowChartManualInput', cat: 'flowchart', ko: '순서도: 수동 입력', en: 'Flowchart: Manual Input' },
  { id: 'flowChartManualOperation', cat: 'flowchart', ko: '순서도: 수동 연산', en: 'Flowchart: Manual Operation' },
  { id: 'flowChartConnector', cat: 'flowchart', ko: '순서도: 연결자', en: 'Flowchart: Connector' },
  { id: 'flowChartOffpageConnector', cat: 'flowchart', ko: '순서도: 페이지 연결자', en: 'Flowchart: Off-page Connector' },
  { id: 'flowChartPunchedCard', cat: 'flowchart', ko: '순서도: 카드', en: 'Flowchart: Card' },
  { id: 'flowChartMerge', cat: 'flowchart', ko: '순서도: 병합', en: 'Flowchart: Merge' },
  { id: 'flowChartExtract', cat: 'flowchart', ko: '순서도: 추출', en: 'Flowchart: Extract' },
  { id: 'flowChartMagneticDisk', cat: 'flowchart', ko: '순서도: 자기 디스크', en: 'Flowchart: Magnetic Disk' },
  { id: 'flowChartDelay', cat: 'flowchart', ko: '순서도: 지연', en: 'Flowchart: Delay' },
  { id: 'flowChartDisplay', cat: 'flowchart', ko: '순서도: 표시', en: 'Flowchart: Display' },
  { id: 'flowChartSort', cat: 'flowchart', ko: '순서도: 정렬', en: 'Flowchart: Sort' },
  { id: 'flowChartCollate', cat: 'flowchart', ko: '순서도: 대조', en: 'Flowchart: Collate' },
  { id: 'flowChartOr', cat: 'flowchart', ko: '순서도: 또는', en: 'Flowchart: Or' },
  { id: 'flowChartSummingJunction', cat: 'flowchart', ko: '순서도: 합계 연결자', en: 'Flowchart: Summing Junction' },
  // stars and banners
  { id: 'star4', cat: 'stars', ko: '포인트가 4개인 별', en: '4-Point Star', adj: [0.3] },
  { id: 'star5', cat: 'stars', ko: '포인트가 5개인 별', en: '5-Point Star', adj: [0.382] },
  { id: 'star6', cat: 'stars', ko: '포인트가 6개인 별', en: '6-Point Star', adj: [0.577] },
  { id: 'star7', cat: 'stars', ko: '포인트가 7개인 별', en: '7-Point Star', adj: [0.62] },
  { id: 'star8', cat: 'stars', ko: '포인트가 8개인 별', en: '8-Point Star', adj: [0.7] },
  { id: 'star10', cat: 'stars', ko: '포인트가 10개인 별', en: '10-Point Star', adj: [0.75] },
  { id: 'star12', cat: 'stars', ko: '포인트가 12개인 별', en: '12-Point Star', adj: [0.75] },
  { id: 'star16', cat: 'stars', ko: '포인트가 16개인 별', en: '16-Point Star', adj: [0.8] },
  { id: 'star24', cat: 'stars', ko: '포인트가 24개인 별', en: '24-Point Star', adj: [0.82] },
  { id: 'irregularSeal1', cat: 'stars', ko: '폭발 1', en: 'Explosion 1' },
  { id: 'irregularSeal2', cat: 'stars', ko: '폭발 2', en: 'Explosion 2' },
  { id: 'ribbon2', cat: 'stars', ko: '위쪽 리본', en: 'Ribbon: Tilted Up' },
  { id: 'ellipseRibbon2', cat: 'stars', ko: '위쪽 곡선 리본', en: 'Ribbon: Curved and Tilted Up' },
  { id: 'wave', cat: 'stars', ko: '물결', en: 'Wave', adj: [0.125] },
  { id: 'doubleWave', cat: 'stars', ko: '이중 물결', en: 'Double Wave', adj: [0.0625] },
  { id: 'verticalScroll', cat: 'stars', ko: '세로 두루마리', en: 'Scroll: Vertical', adj: [0.125] },
  { id: 'horizontalScroll', cat: 'stars', ko: '가로 두루마리', en: 'Scroll: Horizontal', adj: [0.125] },
  // callouts
  { id: 'wedgeRectCallout', cat: 'callouts', ko: '사각형 설명선', en: 'Rectangular Callout', adj: [0.36, 0.8] },
  { id: 'wedgeRoundRectCallout', cat: 'callouts', ko: '둥근 사각형 설명선', en: 'Rounded Rectangular Callout', adj: [0.36, 0.8] },
  { id: 'wedgeEllipseCallout', cat: 'callouts', ko: '타원형 설명선', en: 'Oval Callout', adj: [0.36, 0.8] },
  { id: 'cloudCallout', cat: 'callouts', ko: '구름 모양 설명선', en: 'Cloud Callout', adj: [0.36, 0.8] },
  // math
  { id: 'mathPlus', cat: 'math', ko: '더하기 기호', en: 'Plus Sign', adj: [0.235] },
  { id: 'mathMinus', cat: 'math', ko: '빼기 기호', en: 'Minus Sign', adj: [0.235] },
  { id: 'mathMultiply', cat: 'math', ko: '곱하기 기호', en: 'Multiplication Sign', adj: [0.235] },
  { id: 'mathDivide', cat: 'math', ko: '나누기 기호', en: 'Division Sign', adj: [0.235] },
  { id: 'mathEqual', cat: 'math', ko: '같음 기호', en: 'Equal', adj: [0.235, 0.118] },
  { id: 'mathNotEqual', cat: 'math', ko: '같지 않음 기호', en: 'Not Equal', adj: [0.235, 0.118] },
  // package fillline: the remaining DrawingML presets, drawn with their exact formulas (render/ooxmlGeom.js)
  ...Object.entries(OOXML_SHAPES).map(([id, d]) => ({ id, cat: d.cat, ko: d.ko, en: d.en, adj: ooxmlDefaultAdj(id), ooxml: true })),
];

export const SHAPE_CATS = [
  { id: 'basic', ko: '기본 도형', en: 'Basic Shapes' },
  { id: 'arrows', ko: '블록 화살표', en: 'Block Arrows' },
  { id: 'flowchart', ko: '순서도', en: 'Flowchart' },
  { id: 'stars', ko: '별 및 현수막', en: 'Stars and Banners' },
  { id: 'callouts', ko: '설명선', en: 'Callouts' },
  { id: 'math', ko: '수식 도형', en: 'Equation Shapes' },
];

const BY_ID = new Map(SHAPES.map((s) => [s.id, s]));

// ---------------------------------------------------------------------------------------------
// helpers

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const clamp01 = (v) => (Number.isFinite(v) ? clamp(v, 0, 1) : 0);
const fin = (v, d = 0) => (Number.isFinite(v) ? v : d);
const EPS = 1e-9;
const DEG = Math.PI / 180;

function fmt(v) {
  const r = Math.round(fin(v) * 100) / 100;
  return Object.is(r, -0) ? '0' : String(r);
}

/** Small path builder that keeps numbers so the path can be transformed (mirrored / rotated). */
class Path {
  constructor() { this.c = []; }
  M(x, y) { this.c.push(['M', x, y]); return this; }
  L(x, y) { this.c.push(['L', x, y]); return this; }
  C(a, b, c, d, x, y) { this.c.push(['C', a, b, c, d, x, y]); return this; }
  Q(a, b, x, y) { this.c.push(['Q', a, b, x, y]); return this; }
  /** Arc: A(rx, ry, large, sweep, x, y) or SVG order A(rx, ry, rotation(ignored, 0), large, sweep, x, y). */
  A(rx, ry, ...rest) {
    const [large, sweep, x, y] = rest.length >= 5 ? rest.slice(1) : rest;
    this.c.push(['A', rx, ry, large, sweep, x, y]);
    return this;
  }
  Z() { this.c.push(['Z']); return this; }
  poly(pts) { pts.forEach((p, i) => (i ? this.L(p[0], p[1]) : this.M(p[0], p[1]))); return this.Z(); }
  /** Full ellipse; clockwise on screen unless ccw. */
  ellipse(cx, cy, rx, ry, ccw = false) {
    const s = ccw ? 0 : 1;
    return this.M(cx + rx, cy).A(rx, ry, 0, s, cx - rx, cy).A(rx, ry, 0, s, cx + rx, cy).Z();
  }
  str(xf) {
    const out = [];
    for (const c of this.c) {
      const k = c[0];
      if (k === 'Z') { out.push('Z'); continue; }
      if (k === 'A') {
        let [, rx, ry, la, sw, x, y] = c;
        if (xf) {
          [x, y] = xf.p(x, y);
          if (xf.swap) [rx, ry] = [ry, rx];
          if (xf.mirror) sw = sw ? 0 : 1;
        }
        out.push(`A${fmt(Math.abs(fin(rx)))} ${fmt(Math.abs(fin(ry)))} 0 ${la ? 1 : 0} ${sw ? 1 : 0} ${fmt(x)} ${fmt(y)}`);
        continue;
      }
      const nums = [];
      for (let i = 1; i < c.length; i += 2) {
        let x = c[i], y = c[i + 1];
        if (xf) [x, y] = xf.p(x, y);
        nums.push(fmt(x), fmt(y));
      }
      out.push(k + nums.join(' '));
    }
    return out.join(' ');
  }
}

const poly = (pts) => new Path().poly(pts);
const T = (x, y, w, h) => ({ x, y, w: Math.max(0, w), h: Math.max(0, h) });
const H = (x, y, axis, index, toAdj) => ({ x, y, axis, index, toAdj });

/** Signed area (screen coords: positive = clockwise on screen). */
function area(pts) {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    s += x1 * y2 - x2 * y1;
  }
  return s / 2;
}
const cw = (pts) => (area(pts) < 0 ? pts.slice().reverse() : pts);

/** Fit unit-space points into the 0..w × 0..h box; returns points and the inverse mapping. */
function fitPts(pts, w, h) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const sx = w / Math.max(x1 - x0, EPS), sy = h / Math.max(y1 - y0, EPS);
  const map = (x, y) => [(x - x0) * sx, (y - y0) * sy];
  const inv = (px, py) => [px / Math.max(sx, EPS) + x0, py / Math.max(sy, EPS) + y0];
  return { pts: pts.map(([x, y]) => map(x, y)), map, inv };
}

function regular(n, startDeg) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (startDeg + (i * 360) / n) * DEG;
    pts.push([Math.cos(a), Math.sin(a)]);
  }
  return pts;
}

function lineX(p, u, q, v) {
  // intersection of p + s*u and q + t*v
  const den = u[0] * v[1] - u[1] * v[0];
  if (Math.abs(den) < EPS) return p.slice();
  const s = ((q[0] - p[0]) * v[1] - (q[1] - p[1]) * v[0]) / den;
  return [p[0] + s * u[0], p[1] + s * u[1]];
}

/** Corner rectangle: kinds [tl, tr, br, bl] each 'n' | 'r' (round) | 's' (snip) | 'c' (concave). */
function cornerRect(w, h, kinds, r) {
  const rr = kinds.map((k) => (k === 'n' ? 0 : r));
  const p = new Path();
  const seg = (k, rad, x, y) => {
    if (k === 'r' && rad > 0) p.A(rad, rad, 0, 1, x, y);
    else if (k === 'c' && rad > 0) p.A(rad, rad, 0, 0, x, y);
    else p.L(x, y);
  };
  p.M(rr[0], 0).L(w - rr[1], 0); seg(kinds[1], rr[1], w, rr[1]);
  p.L(w, h - rr[2]); seg(kinds[2], rr[2], w - rr[2], h);
  p.L(rr[3], h); seg(kinds[3], rr[3], 0, h - rr[3]);
  p.L(0, rr[0]); seg(kinds[0], rr[0], rr[0], 0);
  return p.Z();
}

const ell = (w, h) => new Path().ellipse(w / 2, h / 2, w / 2, h / 2);
const ellText = (w, h) => T(w * 0.1464, h * 0.1464, w * 0.7071, h * 0.7071);

// Orientation transforms: shapes built in a canonical frame (length L along x, thickness T)
function orient(dir, w, h) {
  switch (dir) {
    case 'l': return { L: w, T: h, p: (x, y) => [w - x, y], inv: (x, y) => [w - x, y], mirror: true, swap: false };
    case 'u': return { L: h, T: w, p: (x, y) => [y, h - x], inv: (x, y) => [h - y, x], mirror: false, swap: true };
    case 'd': return { L: h, T: w, p: (x, y) => [y, x], inv: (x, y) => [y, x], mirror: true, swap: true };
    case 't': return { L: h, T: w, p: (x, y) => [y, x], inv: (x, y) => [y, x], mirror: true, swap: true }; // transpose
    default: return { L: w, T: h, p: (x, y) => [x, y], inv: (x, y) => [x, y], mirror: false, swap: false };
  }
}

function angPt(cx, cy, rx, ry, frac) {
  const a = frac * 2 * Math.PI;
  return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
}
function angOf(px, py, cx, cy, rx, ry) {
  const a = Math.atan2((py - cy) / Math.max(ry, EPS), (px - cx) / Math.max(rx, EPS));
  return ((a / (2 * Math.PI)) % 1 + 1) % 1;
}
const sweepOf = (s, e) => { const d = ((e - s) % 1 + 1) % 1; return d < 1e-6 ? 1 : d; };

// ---------------------------------------------------------------------------------------------
// builders: (w, h, a) -> { d: Path, extra?, text?, handles?, noFill?, xf? }

const B = {};

B.rect = (w, h) => ({ d: poly([[0, 0], [w, 0], [w, h], [0, h]]) });

function cornerShape(kinds, max = 0.5, handleAt = 'tl') {
  return (w, h, a) => {
    const m = Math.min(w, h), sm = Math.max(m, EPS);
    const r = clamp(a[0], 0, max) * m;
    const hx = handleAt === 'tr' ? w - r : r;
    const toAdj = handleAt === 'tr' ? (px) => (w - px) / sm : (px) => px / sm;
    const ins = r * 0.29;
    return { d: cornerRect(w, h, kinds, r), text: T(ins, ins, w - 2 * ins, h - 2 * ins), handles: [H(hx, 0, 'x', 0, toAdj)] };
  };
}
B.roundRect = cornerShape(['r', 'r', 'r', 'r']);
B.snip1Rect = cornerShape(['n', 's', 'n', 'n'], 0.5, 'tr');
B.snip2SameRect = cornerShape(['s', 's', 'n', 'n'], 0.5, 'tr');
B.round1Rect = cornerShape(['n', 'r', 'n', 'n'], 0.5, 'tr');
B.round2SameRect = cornerShape(['r', 'r', 'n', 'n'], 0.5, 'tr');
B.octagon = cornerShape(['s', 's', 's', 's']);
B.plaque = cornerShape(['c', 'c', 'c', 'c']);

B.ellipse = (w, h) => ({ d: ell(w, h), text: ellText(w, h) });

B.triangle = (w, h, a) => {
  const ax = clamp01(a[0]) * w;
  return { d: poly([[ax, 0], [w, h], [0, h]]), text: T(ax / 2, h / 2, w / 2, h / 2), handles: [H(ax, 0, 'x', 0, (px) => px / Math.max(w, EPS))] };
};
B.rtTriangle = (w, h) => ({ d: poly([[0, 0], [w, h], [0, h]]), text: T(w / 12, h * 7 / 12, w / 2, h / 3) });

B.parallelogram = (w, h, a) => {
  const m = Math.min(w, h), off = Math.min(clamp01(a[0]) * m, w);
  return {
    d: poly([[off, 0], [w, 0], [w - off, h], [0, h]]), text: T(off / 2, 0, w - off, h),
    handles: [H(off, 0, 'x', 0, (px) => px / Math.max(m, EPS))],
  };
};
B.trapezoid = (w, h, a) => {
  const m = Math.min(w, h), off = Math.min(clamp01(a[0]) * m, w / 2);
  return {
    d: poly([[off, 0], [w - off, 0], [w, h], [0, h]]), text: T(off / 2, 0, w - off, h),
    handles: [H(off, 0, 'x', 0, (px) => px / Math.max(m, EPS))],
  };
};
B.diamond = (w, h) => ({ d: poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]), text: T(w / 4, h / 4, w / 2, h / 2) });

function regularShape(n, start) {
  return (w, h) => {
    const f = fitPts(regular(n, start), w, h);
    return { d: poly(f.pts), text: T(w * 0.15, h * 0.18, w * 0.7, h * 0.64) };
  };
}
B.pentagon = regularShape(5, -90);
B.heptagon = regularShape(7, -90);
B.decagon = regularShape(10, 0);
B.dodecagon = regularShape(12, 15);

B.hexagon = (w, h, a) => {
  const m = Math.min(w, h), off = Math.min(clamp01(a[0]) * m, w / 2);
  return {
    d: poly([[off, 0], [w - off, 0], [w, h / 2], [w - off, h], [off, h], [0, h / 2]]), text: T(off / 2, h * 0.1, w - off, h * 0.8),
    handles: [H(off, 0, 'x', 0, (px) => px / Math.max(m, EPS))],
  };
};

function angleHandles(cx, cy, rx, ry, a, idx) {
  return idx.map((i) => {
    const [x, y] = angPt(cx, cy, rx, ry, clamp01(a[i]));
    return H(x, y, 'xy', i, (px, py) => angOf(px, py, cx, cy, rx, ry));
  });
}

B.pie = (w, h, a) => {
  const cx = w / 2, cy = h / 2, rx = w / 2, ry = h / 2;
  const s = clamp01(a[0]), e = clamp01(a[1]), sw = sweepOf(s, e);
  let d;
  if (sw >= 1) d = ell(w, h);
  else {
    const p0 = angPt(cx, cy, rx, ry, s), p1 = angPt(cx, cy, rx, ry, e);
    d = new Path().M(cx, cy).L(p0[0], p0[1]).A(rx, ry, sw > 0.5 ? 1 : 0, 1, p1[0], p1[1]).Z();
  }
  return { d, text: ellText(w, h), handles: angleHandles(cx, cy, rx, ry, a, [0, 1]) };
};
B.chord = (w, h, a) => {
  const cx = w / 2, cy = h / 2, rx = w / 2, ry = h / 2;
  const s = clamp01(a[0]), e = clamp01(a[1]), sw = sweepOf(s, e);
  let d;
  if (sw >= 1) d = ell(w, h);
  else {
    const p0 = angPt(cx, cy, rx, ry, s), p1 = angPt(cx, cy, rx, ry, e);
    d = new Path().M(p0[0], p0[1]).A(rx, ry, sw > 0.5 ? 1 : 0, 1, p1[0], p1[1]).Z();
  }
  return { d, text: ellText(w, h), handles: angleHandles(cx, cy, rx, ry, a, [0, 1]) };
};
B.arc = (w, h, a) => {
  const cx = w / 2, cy = h / 2, rx = w / 2, ry = h / 2;
  const s = clamp01(a[0]), e = clamp01(a[1]);
  let sw = sweepOf(s, e); if (sw >= 1) sw = 0.9999;
  const p0 = angPt(cx, cy, rx, ry, s), p1 = angPt(cx, cy, rx, ry, s + sw);
  const d = new Path().M(p0[0], p0[1]).A(rx, ry, sw > 0.5 ? 1 : 0, 1, p1[0], p1[1]);
  return { d, noFill: true, text: ellText(w, h), handles: angleHandles(cx, cy, rx, ry, a, [0, 1]) };
};
B.blockArc = (w, h, a) => {
  const cx = w / 2, cy = h / 2, rx = w / 2, ry = h / 2;
  const s = clamp01(a[0]), e = clamp01(a[1]), th = clamp(a[2], 0.02, 1);
  let sw = sweepOf(s, e); if (sw >= 1) sw = 0.9999;
  const irx = rx * (1 - th), iry = ry * (1 - th);
  const p0 = angPt(cx, cy, rx, ry, s), p1 = angPt(cx, cy, rx, ry, s + sw);
  const q1 = angPt(cx, cy, irx, iry, s + sw), q0 = angPt(cx, cy, irx, iry, s);
  const large = sw > 0.5 ? 1 : 0;
  const d = new Path().M(p0[0], p0[1]).A(rx, ry, large, 1, p1[0], p1[1]).L(q1[0], q1[1]).A(irx, iry, large, 0, q0[0], q0[1]).Z();
  const handles = angleHandles(cx, cy, rx, ry, a, [0, 1]);
  handles.push(H(q0[0], q0[1], 'xy', 2, (px, py) => 1 - Math.hypot((px - cx) / Math.max(rx, EPS), (py - cy) / Math.max(ry, EPS))));
  return { d, text: ellText(w, h), handles };
};

B.donut = (w, h, a) => {
  const m = Math.min(w, h), t = clamp(a[0], 0, 0.5) * m;
  const d = new Path().ellipse(w / 2, h / 2, w / 2, h / 2).ellipse(w / 2, h / 2, Math.max(w / 2 - t, 0), Math.max(h / 2 - t, 0), true);
  return { d, text: ellText(w, h), handles: [H(t, h / 2, 'x', 0, (px) => px / Math.max(m, EPS))] };
};

B.noSmoking = (w, h, a) => {
  const m = Math.min(w, h), t = clamp(a[0], 0.02, 0.45) * m;
  const cx = w / 2, cy = h / 2, rx = w / 2, ry = h / 2;
  // work in a unit circle scaled by (rx, ry)
  const ri = clamp(1 - t / Math.max(m / 2, EPS), 0.05, 0.98);
  const dd = (1 - ri) / 2; // bar half width (unit)
  const L = Math.sqrt(Math.max(ri * ri - dd * dd, 0));
  const S = Math.SQRT1_2;
  const n = [S, -S], tv = [S, S];
  const P = (u, v) => [cx + u * rx, cy + v * ry];
  const p = new Path().ellipse(cx, cy, rx, ry);
  for (const sg of [1, -1]) {
    const a1 = P(sg * (dd * n[0]) - sg * L * tv[0], sg * (dd * n[1]) - sg * L * tv[1]);
    const a2 = P(sg * (dd * n[0]) + sg * L * tv[0], sg * (dd * n[1]) + sg * L * tv[1]);
    p.M(a1[0], a1[1]).L(a2[0], a2[1]).A(ri * rx, ri * ry, 0, 0, a1[0], a1[1]).Z();
  }
  return { d: p, text: ellText(w, h), handles: [H(t, h / 2, 'x', 0, (px) => px / Math.max(m, EPS))] };
};

B.plus = (w, h, a) => {
  const m = Math.min(w, h), c = clamp(a[0], 0, 0.5) * m;
  return {
    d: poly([[c, 0], [w - c, 0], [w - c, c], [w, c], [w, h - c], [w - c, h - c], [w - c, h], [c, h], [c, h - c], [0, h - c], [0, c], [c, c]]),
    text: T(0, c, w, h - 2 * c), handles: [H(c, 0, 'x', 0, (px) => px / Math.max(m, EPS))],
  };
};

B.frame = (w, h, a) => {
  const m = Math.min(w, h), t = clamp(a[0], 0, 0.5) * m;
  const d = poly([[0, 0], [w, 0], [w, h], [0, h]]).poly([[t, t], [t, h - t], [w - t, h - t], [w - t, t]]);
  return { d, text: T(t, t, w - 2 * t, h - 2 * t), handles: [H(t, 0, 'x', 0, (px) => px / Math.max(m, EPS))] };
};
B.halfFrame = (w, h, a) => {
  const m = Math.min(w, h);
  const t1 = Math.min(clamp01(a[0]) * m, h), t2 = Math.min(clamp01(a[1]) * m, w);
  const d = poly([[0, 0], [w, 0], [w * (1 - t1 / Math.max(h, EPS)), t1], [t2, t1], [t2, h * (1 - t2 / Math.max(w, EPS))], [0, h]]);
  return {
    d, handles: [H(w / 2, t1, 'y', 0, (px, py) => py / Math.max(m, EPS)), H(t2, h / 2, 'x', 1, (px) => px / Math.max(m, EPS))],
  };
};
B.corner = (w, h, a) => {
  const m = Math.min(w, h);
  const t1 = Math.min(clamp01(a[0]) * m, h), t2 = Math.min(clamp01(a[1]) * m, w);
  return {
    d: poly([[0, 0], [t2, 0], [t2, h - t1], [w, h - t1], [w, h], [0, h]]), text: T(0, h - t1, w, t1),
    handles: [H(w, h - t1, 'y', 0, (px, py) => (h - py) / Math.max(m, EPS)), H(t2, 0, 'x', 1, (px) => px / Math.max(m, EPS))],
  };
};
B.diagStripe = (w, h, a) => {
  const f = clamp(a[0], 0, 1);
  return {
    d: poly([[0, h * f], [w * f, 0], [w, 0], [0, h]]), text: T(w * f / 2, 0, w * (1 - f / 2) / 2, h / 2),
    handles: [H(w * f, 0, 'x', 0, (px) => px / Math.max(w, EPS))],
  };
};

B.can = (w, h, a) => {
  const m = Math.min(w, h), ry = Math.min(clamp01(a[0]) * m, h) / 2, rx = w / 2;
  const d = new Path().M(0, ry).L(0, h - ry).A(rx, ry, 0, 0, w, h - ry).L(w, ry).A(rx, ry, 0, 0, 0, ry).Z();
  const lid = new Path().ellipse(w / 2, ry, rx, ry);
  return {
    d, extra: [{ d: lid, fill: 'lighten' }], text: T(0, 2 * ry, w, h - 3 * ry),
    handles: [H(w / 2, 2 * ry, 'y', 0, (px, py) => py / Math.max(m, EPS))],
  };
};
B.cube = (w, h, a) => {
  const m = Math.min(w, h), k = clamp(a[0], 0, 1) * m;
  const d = poly([[0, k], [k, 0], [w, 0], [w, h - k], [w - k, h], [0, h]]);
  return {
    d, extra: [
      { d: poly([[0, k], [k, 0], [w, 0], [w - k, k]]), fill: 'lighten' },
      { d: poly([[w - k, k], [w, 0], [w, h - k], [w - k, h]]), fill: 'darken' },
    ],
    text: T(0, k, w - k, h - k), handles: [H(0, k, 'y', 0, (px, py) => py / Math.max(m, EPS))],
  };
};
B.bevel = (w, h, a) => {
  const m = Math.min(w, h), t = clamp(a[0], 0, 0.5) * m;
  return {
    d: poly([[0, 0], [w, 0], [w, h], [0, h]]),
    extra: [
      { d: poly([[0, 0], [w, 0], [w - t, t], [t, t]]), fill: 'lighten' },
      { d: poly([[0, 0], [t, t], [t, h - t], [0, h]]), fill: 'lighten' },
      { d: poly([[w, 0], [w, h], [w - t, h - t], [w - t, t]]), fill: 'darken' },
      { d: poly([[0, h], [t, h - t], [w - t, h - t], [w, h]]), fill: 'darken' },
    ],
    text: T(t, t, w - 2 * t, h - 2 * t), handles: [H(t, h / 2, 'x', 0, (px) => px / Math.max(m, EPS))],
  };
};
B.foldedCorner = (w, h, a) => {
  const m = Math.min(w, h), f = clamp(a[0], 0, 0.5) * m;
  return {
    d: poly([[0, 0], [w, 0], [w, h - f], [w - f, h], [0, h]]),
    extra: [{ d: poly([[w - f, h], [w - f * 0.8, h - f * 0.8], [w, h - f]]), fill: 'darken' }],
    text: T(0, 0, w, h - f), handles: [H(w - f, h, 'x', 0, (px) => (w - px) / Math.max(m, EPS))],
  };
};
B.smileyFace = (w, h, a) => {
  const s = clamp01(a[0]);
  const my = h * 0.72, bend = (s - 0.5) * 2 * h * 0.18; // control point offset
  const eyes = new Path().ellipse(w * 0.35, h * 0.38, w * 0.055, h * 0.055).ellipse(w * 0.65, h * 0.38, w * 0.055, h * 0.055);
  const mouth = new Path().M(w * 0.3, my - bend / 2).Q(w * 0.5, my + bend * 1.5, w * 0.7, my - bend / 2);
  return {
    d: ell(w, h), extra: [{ d: eyes, fill: 'darken' }, { d: mouth, fill: 'none' }], text: ellText(w, h),
    handles: [H(w / 2, my + bend * 0.5, 'y', 0, (px, py) => 0.5 + (py - my) / Math.max(h * 0.18, EPS))],
  };
};
B.heart = (w, h) => {
  const X = (v) => v * w, Y = (v) => v * h;
  const d = new Path().M(X(0.5), Y(0.22))
    .C(X(0.42), Y(0.04), X(0.1), Y(-0.02), X(0.03), Y(0.24))
    .C(X(-0.03), Y(0.48), X(0.25), Y(0.7), X(0.5), Y(1))
    .C(X(0.75), Y(0.7), X(1.03), Y(0.48), X(0.97), Y(0.24))
    .C(X(0.9), Y(-0.02), X(0.58), Y(0.04), X(0.5), Y(0.22)).Z();
  return { d, text: T(w * 0.2, h * 0.2, w * 0.6, h * 0.45) };
};
B.lightningBolt = (w, h) => {
  const pts = [[0.36, 0], [0.7, 0], [0.54, 0.34], [0.82, 0.34], [0.2, 1], [0.36, 0.52], [0.12, 0.52]];
  return { d: poly(pts.map(([x, y]) => [x * w, y * h])), text: T(w * 0.3, h * 0.35, w * 0.4, h * 0.3) };
};
B.sun = (w, h, a) => {
  const k = clamp(a[0], 0.125, 0.375);
  const rc = 1 - 2 * k; // circle radius (unit)
  const cx = w / 2, cy = h / 2, rx = w / 2, ry = h / 2;
  const P = (r, deg) => [cx + r * rx * Math.cos(deg * DEG), cy + r * ry * Math.sin(deg * DEG)];
  const p = new Path().ellipse(cx, cy, rc * rx, rc * ry);
  const rb = rc + 0.1, hw = 11;
  for (let i = 0; i < 8; i++) {
    const ang = i * 45;
    p.poly([P(rb, ang - hw), P(1, ang), P(rb, ang + hw)]);
  }
  return {
    d: p, text: T(cx - rc * rx * 0.7, cy - rc * ry * 0.7, rc * rx * 1.4, rc * ry * 1.4),
    handles: [H(cx - rc * rx, cy, 'x', 0, (px) => (1 - (cx - px) / Math.max(rx, EPS)) / 2)],
  };
};
B.moon = (w, h, a) => {
  const f = clamp(a[0], 0, 0.875);
  const d = new Path().M(w, 0).A(w, h / 2, 0, 0, 0, w, h).A(w - f * w, h / 2, 0, 0, 1, w, 0).Z();
  return { d, text: T(w * f * 0.25, h * 0.25, w * f * 0.6, h * 0.5), handles: [H(f * w, h / 2, 'x', 0, (px) => px / Math.max(w, EPS))] };
};

// cloud outline in the unit box (circle bumps between points on an ellipse)
const CLOUD_PTS = (() => {
  const jit = [0, 6, -4, 5, -3, 4, -6, 3, -2, 5];
  const rj = [1, 0.94, 1.02, 0.96, 1, 0.95, 1.02, 0.94, 1, 0.97];
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const ang = (-90 + i * 36 + jit[i]) * DEG;
    pts.push([0.5 + 0.41 * rj[i] * Math.cos(ang), 0.5 + 0.38 * rj[i] * Math.sin(ang)]);
  }
  return pts;
})();
function cloudPath(w, h, ox = 0, oy = 0, p = new Path()) {
  const pts = CLOUD_PTS;
  p.M(ox + pts[0][0] * w, oy + pts[0][1] * h);
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const r = Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.56;
    p.A(r * w, r * h, 0, 1, ox + b[0] * w, oy + b[1] * h);
  }
  return p.Z();
}
B.cloud = (w, h) => ({ d: cloudPath(w, h), text: T(w * 0.2, h * 0.25, w * 0.6, h * 0.5) });

B.teardrop = (w, h, a) => {
  const f = clamp01(a[0]);
  const rx = w / 2, ry = h / 2;
  const tip = [w / 2 + f * w / 2, h / 2 - f * h / 2];
  const d = new Path().M(w / 2, 0).L(tip[0], tip[1]).L(w, h / 2).A(rx, ry, 0, 0, 1, w / 2, h).A(rx, ry, 0, 0, 1, 0, h / 2).A(rx, ry, 0, 0, 1, w / 2, 0).Z();
  return { d, text: ellText(w, h), handles: [H(tip[0], tip[1], 'x', 0, (px) => (px - w / 2) / Math.max(w / 2, EPS))] };
};

B.bracketPair = (w, h, a) => {
  const m = Math.min(w, h), r = clamp(a[0], 0, 0.5) * m;
  const d = new Path().M(r, h).A(r, r, 0, 0, 1, 0, h - r).L(0, r).A(r, r, 0, 0, 1, r, 0)
    .M(w - r, 0).A(r, r, 0, 0, 1, w, r).L(w, h - r).A(r, r, 0, 0, 1, w - r, h);
  const ins = r * 0.29;
  return { d, noFill: true, text: T(ins, ins, w - 2 * ins, h - 2 * ins), handles: [H(0, r, 'y', 0, (px, py) => py / Math.max(m, EPS))] };
};
function braceLeft(p, w, h, r, my, x0 = 0) {
  // one "{" occupying x0..x0+2r
  p.M(x0 + 2 * r, 0).A(r, r, 0, 0, 0, x0 + r, r).L(x0 + r, my - r).A(r, r, 0, 0, 1, x0, my)
    .A(r, r, 0, 0, 1, x0 + r, my + r).L(x0 + r, h - r).A(r, r, 0, 0, 0, x0 + 2 * r, h);
  return p;
}
B.bracePair = (w, h, a) => {
  const r = Math.min(clamp01(a[0]) * Math.min(w, h), h / 4, w / 4);
  const p = braceLeft(new Path(), w, h, r, h / 2);
  // right brace = mirrored left brace
  p.M(w - 2 * r, 0).A(r, r, 0, 0, 1, w - r, r).L(w - r, h / 2 - r).A(r, r, 0, 0, 0, w, h / 2)
    .A(r, r, 0, 0, 0, w - r, h / 2 + r).L(w - r, h - r).A(r, r, 0, 0, 1, w - 2 * r, h);
  return {
    d: p, noFill: true, text: T(2 * r, r, w - 4 * r, h - 2 * r),
    handles: [H(r, 0, 'x', 0, (px) => px / Math.max(Math.min(w, h), EPS))],
  };
};
B.leftBracket = (w, h, a) => {
  const r = Math.min(clamp(a[0], 0, 0.5) * h, h / 2);
  const d = new Path().M(w, 0).A(w, r, 0, 0, 0, 0, r).L(0, h - r).A(w, r, 0, 0, 0, w, h);
  return { d, noFill: true, text: T(w, 0, 0, h), handles: [H(0, r, 'y', 0, (px, py) => py / Math.max(h, EPS))] };
};
B.rightBracket = (w, h, a) => ({ ...B.leftBracket(w, h, a), xf: orient('l', w, h), text: T(0, 0, 0, h) });
B.leftBrace = (w, h, a) => {
  let my = clamp01(a[1]) * h;
  const r = Math.min(clamp01(a[0]) * h, h / 4);
  my = clamp(my, 2 * r, h - 2 * r);
  const rx = w / 2;
  const d = new Path().M(w, 0).A(rx, r, 0, 0, 0, rx, r).L(rx, my - r).A(rx, r, 0, 0, 1, 0, my)
    .A(rx, r, 0, 0, 1, rx, my + r).L(rx, h - r).A(rx, r, 0, 0, 0, w, h);
  return {
    d, noFill: true, text: T(w, 0, 0, h),
    handles: [H(rx, r, 'y', 0, (px, py) => py / Math.max(h, EPS)), H(0, my, 'y', 1, (px, py) => py / Math.max(h, EPS))],
  };
};
B.rightBrace = (w, h, a) => ({ ...B.leftBrace(w, h, a), xf: orient('l', w, h), text: T(0, 0, 0, h) });

// ---- arrows (built pointing right in a canonical L × T frame, then oriented)

function arrowShape(dir) {
  return (w, h, a) => {
    const xf = orient(dir, w, h), L = xf.L, Tt = xf.T;
    const m = Math.min(L, Tt), sm = Math.max(m, EPS);
    const sh = clamp01(a[0]) * Tt, hl = Math.min(clamp01(a[1]) * m, L);
    const y0 = Tt / 2 - sh / 2, y1 = Tt / 2 + sh / 2;
    const d = poly([[0, y0], [L - hl, y0], [L - hl, 0], [L, Tt / 2], [L - hl, Tt], [L - hl, y1], [0, y1]]);
    return {
      d, xf, text: T(0, y0, L - hl / 2, sh),
      handles: [
        H(L - hl, y0, 'y', 0, (px, py) => (Tt / 2 - py) * 2 / Math.max(Tt, EPS)),
        H(L - hl, 0, 'x', 1, (px) => (L - px) / sm),
      ],
    };
  };
}
B.rightArrow = arrowShape('r');
B.leftArrow = arrowShape('l');
B.upArrow = arrowShape('u');
B.downArrow = arrowShape('d');

function doubleArrow(dir) {
  return (w, h, a) => {
    const xf = orient(dir, w, h), L = xf.L, Tt = xf.T;
    const m = Math.min(L, Tt), sm = Math.max(m, EPS);
    const sh = clamp01(a[0]) * Tt, hl = Math.min(clamp01(a[1]) * m, L / 2);
    const y0 = Tt / 2 - sh / 2, y1 = Tt / 2 + sh / 2;
    const d = poly([[0, Tt / 2], [hl, 0], [hl, y0], [L - hl, y0], [L - hl, 0], [L, Tt / 2], [L - hl, Tt], [L - hl, y1], [hl, y1], [hl, Tt]]);
    return {
      d, xf, text: T(hl / 2, y0, L - hl, sh),
      handles: [
        H(L - hl, y0, 'y', 0, (px, py) => (Tt / 2 - py) * 2 / Math.max(Tt, EPS)),
        H(L - hl, 0, 'x', 1, (px) => (L - px) / sm),
      ],
    };
  };
}
B.leftRightArrow = doubleArrow('r');
B.upDownArrow = doubleArrow('u');

B.quadArrow = (w, h, a) => {
  const m = Math.min(w, h), sm = Math.max(m, EPS), cx = w / 2, cy = h / 2;
  let hw = Math.min(clamp01(a[1]) * m, cx, cy);
  const s = Math.min(clamp01(a[0]) * m / 2, hw);
  const hl = Math.max(0, Math.min(clamp01(a[2]) * m, cx - s, cy - s));
  hw = Math.max(hw, s);
  const d = poly([
    [cx, 0], [cx + hw, hl], [cx + s, hl], [cx + s, cy - s], [w - hl, cy - s], [w - hl, cy - hw], [w, cy],
    [w - hl, cy + hw], [w - hl, cy + s], [cx + s, cy + s], [cx + s, h - hl], [cx + hw, h - hl], [cx, h],
    [cx - hw, h - hl], [cx - s, h - hl], [cx - s, cy + s], [hl, cy + s], [hl, cy + hw], [0, cy],
    [hl, cy - hw], [hl, cy - s], [cx - s, cy - s], [cx - s, hl], [cx - hw, hl],
  ]);
  return {
    d, text: T(cx - s, cy - s, 2 * s, 2 * s),
    handles: [
      H(cx + s, (hl + cy - s) / 2, 'x', 0, (px) => (px - cx) * 2 / sm),
      H(cx + hw, hl, 'x', 1, (px) => (px - cx) / sm),
      H(cx - hw, hl, 'y', 2, (px, py) => py / sm),
    ],
  };
};

B.bentArrow = (w, h, a) => {
  const m = Math.min(w, h), sm = Math.max(m, EPS);
  let t = clamp01(a[0]) * m;
  t = Math.min(t, h / 2, w / 2);
  const hw = t; // head half width
  const hl = Math.min(clamp01(a[1]) * m, w - t);
  const y0 = hw - t / 2, y1 = hw + t / 2;
  let ro = Math.min(t * 1.5, h - y0, w - hl);
  ro = Math.max(ro, 0);
  const ri = Math.max(0, ro - t);
  const d = new Path().M(0, h).L(0, y0 + ro).A(ro, ro, 0, 0, 1, ro, y0).L(w - hl, y0).L(w - hl, 0).L(w, hw)
    .L(w - hl, 2 * hw).L(w - hl, y1).L(t + ri, y1);
  if (ri > 0) d.A(ri, ri, 0, 0, 0, t, y1 + ri); else d.L(t, y1);
  d.L(t, h).Z();
  return {
    d, text: T(0, y1, t, h - y1),
    handles: [H(t, h, 'x', 0, (px) => px / sm), H(w - hl, 0, 'x', 1, (px) => (w - px) / sm)],
  };
};

B.uturnArrow = (w, h, a) => {
  const m = Math.min(w, h), sm = Math.max(m, EPS);
  const t = Math.min(clamp01(a[0]) * m, w / 4, h / 3);
  const hw = t;
  const xc = w - hw;
  const rxo = (xc + t / 2) / 2, rxi = Math.max(rxo - t, 0);
  const ryo = Math.max(Math.min(rxo, h * 0.45), t), ryi = Math.max(ryo - t, 0);
  const ry = ryo;
  const hl = Math.max(0, Math.min(clamp01(a[1]) * m, h - ry));
  const d = new Path().M(0, h).L(0, ry).A(rxo, ryo, 0, 0, 1, xc + t / 2, ry).L(xc + t / 2, h - hl).L(w, h - hl).L(xc, h)
    .L(w - 2 * hw, h - hl).L(xc - t / 2, h - hl).L(xc - t / 2, ry).A(rxi, ryi, 0, 0, 0, t, ry).L(t, h).Z();
  return {
    d, text: T(0, ry, t, h - ry),
    handles: [H(t, h, 'x', 0, (px) => px / sm), H(w, h - hl, 'y', 1, (px, py) => (h - py) / sm)],
  };
};

B.curvedRightArrow = (w, h, a) => {
  const m = Math.min(w, h), sm = Math.max(m, EPS);
  const hl = Math.min(clamp01(a[1]) * m, w * 0.6);
  const W = w - hl;
  const t = Math.min(clamp01(a[0]) * m, W / 2, h / 4);
  const hw = t;
  const cy = (h - hw + t / 2) / 2;
  const rxo = W, ryo = cy, rxi = Math.max(W - t, 0), ryi = Math.max(cy - t, 0);
  const d = new Path().M(W, 0).A(rxo, ryo, 0, 0, 0, W, 2 * cy).L(W, h).L(w, h - hw).L(W, h - 2 * hw).L(W, 2 * cy - t)
    .A(rxi, ryi, 0, 0, 1, W, t).Z();
  return {
    d, text: T(0, h * 0.3, t, h * 0.4),
    handles: [H(0 + t, cy, 'x', 0, (px) => px / sm), H(W, h - 2 * hw, 'x', 1, (px) => (w - px) / sm)],
  };
};

B.stripedRightArrow = (w, h, a) => {
  const m = Math.min(w, h), sm = Math.max(m, EPS);
  const sh = clamp01(a[0]) * h, y0 = h / 2 - sh / 2, y1 = h / 2 + sh / 2;
  const sw = Math.min(m * 0.0625, w / 16);
  const x0 = sw * 4;
  const hl = Math.min(clamp01(a[1]) * m, w - x0);
  const d = poly([[0, y0], [sw, y0], [sw, y1], [0, y1]]).poly([[sw * 2, y0], [sw * 3, y0], [sw * 3, y1], [sw * 2, y1]])
    .poly([[x0, y0], [w - hl, y0], [w - hl, 0], [w, h / 2], [w - hl, h], [w - hl, y1], [x0, y1]]);
  return {
    d, text: T(x0, y0, w - x0 - hl / 2, sh),
    handles: [H(w - hl, y0, 'y', 0, (px, py) => (h / 2 - py) * 2 / Math.max(h, EPS)), H(w - hl, 0, 'x', 1, (px) => (w - px) / sm)],
  };
};
B.notchedRightArrow = (w, h, a) => {
  const m = Math.min(w, h), sm = Math.max(m, EPS);
  const sh = clamp01(a[0]) * h, y0 = h / 2 - sh / 2, y1 = h / 2 + sh / 2;
  const hl = Math.min(clamp01(a[1]) * m, w);
  const n = Math.min(sh * hl / Math.max(h, EPS), w - hl);
  const d = poly([[0, y0], [w - hl, y0], [w - hl, 0], [w, h / 2], [w - hl, h], [w - hl, y1], [0, y1], [n, h / 2]]);
  return {
    d, text: T(n, y0, w - n - hl / 2, sh),
    handles: [H(w - hl, y0, 'y', 0, (px, py) => (h / 2 - py) * 2 / Math.max(h, EPS)), H(w - hl, 0, 'x', 1, (px) => (w - px) / sm)],
  };
};
B.homePlate = (w, h, a) => {
  const m = Math.min(w, h), p = Math.min(clamp01(a[0]) * m, w);
  return {
    d: poly([[0, 0], [w - p, 0], [w, h / 2], [w - p, h], [0, h]]), text: T(0, 0, w - p / 2, h),
    handles: [H(w - p, 0, 'x', 0, (px) => (w - px) / Math.max(m, EPS))],
  };
};
B.chevron = (w, h, a) => {
  const m = Math.min(w, h), p = Math.min(clamp01(a[0]) * m, w / 2);
  return {
    d: poly([[0, 0], [w - p, 0], [w, h / 2], [w - p, h], [0, h], [p, h / 2]]), text: T(p, 0, w - 2 * p, h),
    handles: [H(w - p, 0, 'x', 0, (px) => (w - px) / Math.max(m, EPS))],
  };
};
B.rightArrowCallout = (w, h, a) => {
  const m = Math.min(w, h), sm = Math.max(m, EPS);
  const bw = clamp(a[0], 0.1, 1) * w;
  const hl = Math.min(clamp01(a[2]) * m, w - bw);
  const sh = clamp01(a[1]) * h;
  const hw = Math.max(sh / 2, h * 0.35);
  const cy = h / 2;
  const d = poly([[0, 0], [bw, 0], [bw, cy - sh / 2], [w - hl, cy - sh / 2], [w - hl, cy - hw], [w, cy], [w - hl, cy + hw],
    [w - hl, cy + sh / 2], [bw, cy + sh / 2], [bw, h], [0, h]]);
  return {
    d, text: T(0, 0, bw, h),
    handles: [
      H(bw, h, 'x', 0, (px) => px / Math.max(w, EPS)),
      H(w - hl, cy - sh / 2, 'y', 1, (px, py) => (cy - py) * 2 / Math.max(h, EPS)),
      H(w - hl, cy - hw, 'x', 2, (px) => (w - px) / sm),
    ],
  };
};
B.circularArrow = (w, h, a) => {
  const tt = clamp(a[0], 0.05, 0.4);
  const sweepDeg = clamp(a[1], 0.08, 0.9) * 360;
  const cx = w / 2, cy = h / 2, rx = w / 2, ry = h / 2;
  const Rm = 1 - tt, ro = Rm + tt / 2, ri = Rm - tt / 2;
  const a1 = 180, a2 = 180 + sweepDeg, headDeg = clamp(tt * 90, 8, 30);
  const P = (r, deg) => [cx + r * rx * Math.cos(deg * DEG), cy + r * ry * Math.sin(deg * DEG)];
  const large = sweepDeg > 180 ? 1 : 0;
  const s0 = P(ro, a1), s1 = P(ro, a2), h0 = P(Rm + tt, a2), tip = P(Rm, a2 + headDeg), h1 = P(Rm - tt, a2), e0 = P(ri, a2), e1 = P(ri, a1);
  const d = new Path().M(s0[0], s0[1]).A(ro * rx, ro * ry, large, 1, s1[0], s1[1]).L(h0[0], h0[1]).L(tip[0], tip[1])
    .L(h1[0], h1[1]).L(e0[0], e0[1]).A(ri * rx, ri * ry, large, 0, e1[0], e1[1]).Z();
  const hp = P(ri, a1);
  return {
    d, text: T(cx - ri * rx * 0.7, cy - ri * ry * 0.7, ri * rx * 1.4, ri * ry * 1.4),
    handles: [
      H(hp[0], hp[1], 'x', 0, (px) => (1 - (cx - px) / Math.max(rx, EPS)) / 1.5),
      H(s1[0], s1[1], 'xy', 1, (px, py) => ((angOf(px, py, cx, cy, rx, ry) - 0.5 + 1) % 1)),
    ],
  };
};

// ---- flowchart

const rel = (w, h, pts) => pts.map(([x, y]) => [x * w, y * h]);
B.flowChartProcess = B.rect;
B.flowChartAlternateProcess = (w, h) => {
  const r = Math.min(w, h) * 0.1667;
  return { d: cornerRect(w, h, ['r', 'r', 'r', 'r'], r), text: T(r * 0.29, r * 0.29, w - r * 0.58, h - r * 0.58) };
};
B.flowChartDecision = B.diamond;
B.flowChartInputOutput = (w, h) => ({ d: poly(rel(w, h, [[0.2, 0], [1, 0], [0.8, 1], [0, 1]])), text: T(w * 0.2, 0, w * 0.6, h) });
B.flowChartPredefinedProcess = (w, h) => ({
  d: poly([[0, 0], [w, 0], [w, h], [0, h]]),
  extra: [{ d: new Path().M(w / 8, 0).L(w / 8, h).M(w * 7 / 8, 0).L(w * 7 / 8, h), fill: 'none' }],
  text: T(w / 8, 0, w * 3 / 4, h),
});
function docPath(w, h, x0 = 0, y0 = 0) {
  const X = (v) => x0 + v * w, Y = (v) => y0 + v * h;
  return new Path().M(X(0), Y(0)).L(X(1), Y(0)).L(X(1), Y(0.83))
    .C(X(0.72), Y(0.67), X(0.42), Y(1.08), X(0), Y(0.92)).Z();
}
B.flowChartDocument = (w, h) => ({ d: docPath(w, h), text: T(0, 0, w, h * 0.8) });
B.flowChartMultidocument = (w, h) => {
  const o = Math.min(w, h) * 0.08;
  const fw = w - 2 * o, fh = h - 2 * o;
  const back = (k) => {
    // visible L-shaped strip of a back page offset by k*o
    const x0 = k * o, y0 = 2 * o - k * o;
    return poly([[x0, y0], [x0 + fw, y0], [x0 + fw, y0 + fh * 0.8], [x0 + fw - o, y0 + fh * 0.8], [x0 + fw - o, y0 + o], [x0, y0 + o]]);
  };
  return {
    d: docPath(fw, fh, 0, 2 * o),
    extra: [{ d: back(2), fill: 'lighten' }, { d: back(1), fill: 'lighten' }],
    text: T(0, 2 * o, fw, fh * 0.8),
  };
};
B.flowChartTerminator = (w, h) => {
  const r = Math.min(w, h) / 2;
  return { d: cornerRect(w, h, ['r', 'r', 'r', 'r'], r), text: T(r * 0.3, 0, w - r * 0.6, h) };
};
B.flowChartPreparation = (w, h) => ({ d: poly(rel(w, h, [[0.2, 0], [0.8, 0], [1, 0.5], [0.8, 1], [0.2, 1], [0, 0.5]])), text: T(w * 0.2, 0, w * 0.6, h) });
B.flowChartManualInput = (w, h) => ({ d: poly(rel(w, h, [[0, 0.2], [1, 0], [1, 1], [0, 1]])), text: T(0, h * 0.2, w, h * 0.8) });
B.flowChartManualOperation = (w, h) => ({ d: poly(rel(w, h, [[0, 0], [1, 0], [0.8, 1], [0.2, 1]])), text: T(w * 0.2, 0, w * 0.6, h) });
B.flowChartConnector = B.ellipse;
B.flowChartOffpageConnector = (w, h) => ({ d: poly(rel(w, h, [[0, 0], [1, 0], [1, 0.8], [0.5, 1], [0, 0.8]])), text: T(0, 0, w, h * 0.8) });
B.flowChartPunchedCard = (w, h) => ({ d: poly(rel(w, h, [[0.2, 0], [1, 0], [1, 1], [0, 1], [0, 0.2]])), text: T(0, h * 0.2, w, h * 0.8) });
B.flowChartMerge = (w, h) => ({ d: poly(rel(w, h, [[0, 0], [1, 0], [0.5, 1]])), text: T(w / 4, 0, w / 2, h / 2) });
B.flowChartExtract = (w, h) => ({ d: poly(rel(w, h, [[0.5, 0], [1, 1], [0, 1]])), text: T(w / 4, h / 2, w / 2, h / 2) });
B.flowChartMagneticDisk = (w, h) => {
  const g = B.can(w, h, [Math.min(h / 3, w) / Math.max(Math.min(w, h), EPS)]);
  return { d: g.d, extra: [{ d: new Path().M(0, g.text.y / 2).A(w / 2, g.text.y / 2, 0, 0, 0, w, g.text.y / 2), fill: 'none' }], text: g.text };
};
B.flowChartDelay = (w, h) => ({
  d: new Path().M(0, 0).L(w / 2, 0).A(w / 2, h / 2, 0, 0, 1, w / 2, h).L(0, h).Z(), text: T(0, h * 0.15, w * 0.85, h * 0.7),
});
B.flowChartDisplay = (w, h) => ({
  d: new Path().M(0, h / 2).L(w / 6, 0).L(w * 5 / 6, 0).A(w / 6, h / 2, 0, 0, 1, w * 5 / 6, h).L(w / 6, h).Z(), text: T(w / 6, 0, w * 2 / 3, h),
});
B.flowChartSort = (w, h) => ({ ...B.diamond(w, h), extra: [{ d: new Path().M(0, h / 2).L(w, h / 2), fill: 'none' }] });
B.flowChartCollate = (w, h) => ({ d: new Path().poly([[0, 0], [w, 0], [w / 2, h / 2]]).poly([[w / 2, h / 2], [w, h], [0, h]]), text: T(w / 4, h / 4, w / 2, h / 2) });
B.flowChartOr = (w, h) => ({ d: ell(w, h), extra: [{ d: new Path().M(w / 2, 0).L(w / 2, h).M(0, h / 2).L(w, h / 2), fill: 'none' }], text: ellText(w, h) });
B.flowChartSummingJunction = (w, h) => {
  const k = 0.5 - 0.3536;
  return {
    d: ell(w, h), text: ellText(w, h),
    extra: [{ d: new Path().M(w * k, h * k).L(w * (1 - k), h * (1 - k)).M(w * (1 - k), h * k).L(w * k, h * (1 - k)), fill: 'none' }],
  };
};

// ---- stars, seals, ribbons, waves, scrolls

function starShape(n) {
  return (w, h, a) => {
    const ratio = clamp(a[0], 0.05, 0.95);
    const pts = [];
    for (let i = 0; i < 2 * n; i++) {
      const ang = (-90 + (i * 180) / n) * DEG, r = i % 2 ? ratio : 1;
      pts.push([r * Math.cos(ang), r * Math.sin(ang)]);
    }
    // fit using the outer points only so the inner radius never changes the scale
    const outer = pts.filter((_, i) => i % 2 === 0);
    const f = fitPts(outer, w, h);
    const all = pts.map(([x, y]) => f.map(x, y));
    const hp = all[1];
    const k = ratio * 0.62;
    const tl = f.map(-k, -k), br = f.map(k, k);
    return {
      d: poly(all), text: T(tl[0], tl[1], br[0] - tl[0], br[1] - tl[1]),
      handles: [H(hp[0], hp[1], 'xy', 0, (px, py) => { const [ux, uy] = f.inv(px, py); return Math.hypot(ux, uy); })],
    };
  };
}
for (const n of [4, 5, 6, 7, 8, 10, 12, 16, 24]) B[`star${n}`] = starShape(n);

const SEAL1 = [[10800, 5800], [14522, 0], [14155, 5325], [18380, 4457], [16702, 7315], [21097, 8137], [17607, 10475], [21600, 13290],
  [16837, 12942], [18145, 18095], [14020, 14457], [13247, 19737], [10532, 14935], [8485, 21600], [7715, 15627], [4762, 17617],
  [5667, 13937], [135, 14587], [3722, 11775], [0, 8615], [4627, 7617], [370, 2295], [7312, 6320], [8352, 2295]];
const SEAL2 = [[11462, 4342], [14790, 0], [14525, 5777], [18007, 3172], [16380, 6532], [21600, 6645], [16985, 9402], [18270, 11290],
  [16380, 12310], [18877, 15632], [14640, 14350], [14942, 17370], [12180, 15935], [11612, 18842], [9872, 17370], [8700, 19712],
  [7527, 18125], [4917, 21600], [4805, 18240], [1285, 17825], [3330, 15370], [0, 12877], [3935, 11592], [1172, 8270],
  [5372, 7817], [4502, 3625], [8550, 6382], [9722, 1887]];
B.irregularSeal1 = (w, h) => ({ d: poly(SEAL1.map(([x, y]) => [x / 21600 * w, y / 21600 * h])), text: T(w * 0.25, h * 0.33, w * 0.5, h * 0.34) });
B.irregularSeal2 = (w, h) => ({ d: poly(SEAL2.map(([x, y]) => [x / 21600 * w, y / 21600 * h])), text: T(w * 0.25, h * 0.33, w * 0.5, h * 0.34) });

const RIB_OUT = [[0.2, 0], [0.8, 0], [0.8, 0.25], [1, 0.25], [0.9, 0.625], [1, 1], [0.7, 1], [0.7, 0.75], [0.3, 0.75], [0.3, 1],
  [0, 1], [0.1, 0.625], [0, 0.25], [0.2, 0.25]];
const RIB_FOLDS = [[[0.7, 0.75], [0.8, 0.75], [0.7, 1]], [[0.3, 0.75], [0.2, 0.75], [0.3, 1]]];
const RIB_LINES = [[[0.2, 0.25], [0.2, 0.75], [0.3, 0.75]], [[0.8, 0.25], [0.8, 0.75], [0.7, 0.75]]];
function ribbon(w, h, warp) {
  const tr = (pts) => {
    // subdivide each edge so a warp bends straight lines
    if (!warp) return pts.map(([x, y]) => [x * w, y * h]);
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      for (let k = 0; k < 6; k++) {
        const t = k / 6, x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
        out.push(warp(x, y));
      }
    }
    return out;
  };
  const trOpen = (pts) => pts.map(([x, y]) => (warp ? warp(x, y) : [x * w, y * h]));
  const lines = new Path();
  for (const l of RIB_LINES) trOpen(l).forEach((p, i) => (i ? lines.L(p[0], p[1]) : lines.M(p[0], p[1])));
  const folds = new Path();
  for (const f of RIB_FOLDS) folds.poly(tr(f));
  const tl = warp ? warp(0.2, 0.05) : [0.2 * w, 0];
  return {
    d: poly(tr(RIB_OUT)), extra: [{ d: folds, fill: 'darken' }, { d: lines, fill: 'none' }],
    text: T(0.2 * w, tl[1], 0.6 * w, 0.62 * h),
  };
}
B.ribbon2 = (w, h) => ribbon(w, h, null);
B.ellipseRibbon2 = (w, h) => ribbon(w, h, (x, y) => [x * w, (y * 0.75 + 0.25 * (2 * x - 1) * (2 * x - 1)) * h]);

B.wave = (w, h, a) => {
  const A = clamp(a[0], 0, 0.2) * h, k = A * 3.46;
  const d = new Path().M(0, A).C(w / 3, A - k, w * 2 / 3, A + k, w, A).L(w, h - A)
    .C(w * 2 / 3, h - A + k, w / 3, h - A - k, 0, h - A).Z();
  return { d, text: T(0, 2 * A, w, h - 4 * A), handles: [H(0, A, 'y', 0, (px, py) => py / Math.max(h, EPS))] };
};
B.doubleWave = (w, h, a) => {
  const A = clamp(a[0], 0, 0.125) * h, k = A * 3.46;
  const d = new Path().M(0, A).C(w / 6, A - k, w / 3, A + k, w / 2, A).C(w * 2 / 3, A - k, w * 5 / 6, A + k, w, A).L(w, h - A)
    .C(w * 5 / 6, h - A + k, w * 2 / 3, h - A - k, w / 2, h - A).C(w / 3, h - A + k, w / 6, h - A - k, 0, h - A).Z();
  return { d, text: T(0, 2 * A, w, h - 4 * A), handles: [H(0, A, 'y', 0, (px, py) => py / Math.max(h, EPS))] };
};

function hScroll(w, h, a) {
  const m = Math.min(w, h), s = Math.min(clamp(a[0], 0, 0.25) * m, w / 3, h / 3);
  const r = s / 2;
  const d = new Path().M(r, 0).L(w - r, 0);
  if (r > 0) d.A(r, r, 0, 0, 1, w - r, s); else d.L(w - r, s);
  d.L(w - r, h).L(r, h);
  if (r > 0) d.A(r, r, 0, 0, 1, r, h - s); else d.L(r, h - s);
  d.Z();
  const lines = new Path().M(r, s).L(w - r, s).M(r, h - s).L(w - r, h - s);
  const curls = new Path().ellipse(r, h - r, r / 2, r / 2).ellipse(w - r, r, r / 2, r / 2);
  return {
    d, extra: [{ d: lines, fill: 'none' }, { d: curls, fill: 'darken' }],
    text: T(r + s * 0.25, s * 1.25, w - 2 * r - s * 0.5, h - s * 2.5),
    handles: [H(0, h - s, 'y', 0, (px, py) => (h - py) / Math.max(m, EPS))],
  };
}
B.horizontalScroll = hScroll;
B.verticalScroll = (w, h, a) => ({ ...hScroll(h, w, a), xf: orient('t', w, h) });

// ---- callouts (tip position: adj[0], adj[1] map 0..1 -> -1..2 of the box size)

const tipOf = (a, w, h) => [(clamp01(a[0]) * 3 - 1) * w, (clamp01(a[1]) * 3 - 1) * h];
const tipHandle = (tip, w, h) => ({
  ...H(tip[0], tip[1], 'xy', 0, (px) => (px / Math.max(w, EPS) + 1) / 3),
  index2: 1, toAdj2: (px, py) => (py / Math.max(h, EPS) + 1) / 3,
});
function tipSide(tip, w, h) {
  const [tx, ty] = tip;
  if (tx >= 0 && tx <= w && ty >= 0 && ty <= h) return null;
  const dx = (tx - w / 2) / Math.max(w, EPS), dy = (ty - h / 2) / Math.max(h, EPS);
  return Math.abs(dy) >= Math.abs(dx) ? (dy > 0 ? 'b' : 't') : (dx > 0 ? 'r' : 'l');
}
function wedgeRect(w, h, r, tip) {
  const side = tipSide(tip, w, h);
  const [tx, ty] = tip;
  const along = (len, pos) => {
    const bw = Math.min(len * 0.2, Math.max(len - 2 * r, 0));
    const c = clamp(pos, r + bw / 2, Math.max(len - r - bw / 2, r + bw / 2));
    return [c - bw / 2, c + bw / 2];
  };
  const p = new Path().M(r, 0);
  if (side === 't') { const [b0, b1] = along(w, tx); p.L(b0, 0).L(tx, ty).L(b1, 0); }
  p.L(w - r, 0); if (r > 0) p.A(r, r, 0, 0, 1, w, r);
  if (side === 'r') { const [b0, b1] = along(h, ty); p.L(w, b0).L(tx, ty).L(w, b1); }
  p.L(w, h - r); if (r > 0) p.A(r, r, 0, 0, 1, w - r, h);
  if (side === 'b') { const [b0, b1] = along(w, tx); p.L(b1, h).L(tx, ty).L(b0, h); }
  p.L(r, h); if (r > 0) p.A(r, r, 0, 0, 1, 0, h - r);
  if (side === 'l') { const [b0, b1] = along(h, ty); p.L(0, b1).L(tx, ty).L(0, b0); }
  p.L(0, r); if (r > 0) p.A(r, r, 0, 0, 1, r, 0);
  return p.Z();
}
B.wedgeRectCallout = (w, h, a) => {
  const tip = tipOf(a, w, h);
  return { d: wedgeRect(w, h, 0, tip), text: T(0, 0, w, h), handles: [tipHandle(tip, w, h)] };
};
B.wedgeRoundRectCallout = (w, h, a) => {
  const tip = tipOf(a, w, h), r = Math.min(w, h) * 0.1667;
  return { d: wedgeRect(w, h, r, tip), text: T(r * 0.29, r * 0.29, w - r * 0.58, h - r * 0.58), handles: [tipHandle(tip, w, h)] };
};
B.wedgeEllipseCallout = (w, h, a) => {
  const tip = tipOf(a, w, h);
  const cx = w / 2, cy = h / 2, rx = w / 2, ry = h / 2;
  const nx = (tip[0] - cx) / Math.max(rx, EPS), ny = (tip[1] - cy) / Math.max(ry, EPS);
  let d;
  if (Math.hypot(nx, ny) <= 1) d = ell(w, h);
  else {
    const th = Math.atan2(ny, nx), dl = 12 * DEG;
    const p0 = [cx + rx * Math.cos(th + dl), cy + ry * Math.sin(th + dl)], p1 = [cx + rx * Math.cos(th - dl), cy + ry * Math.sin(th - dl)];
    d = new Path().M(p0[0], p0[1]).A(rx, ry, 1, 1, p1[0], p1[1]).L(tip[0], tip[1]).Z();
  }
  return { d, text: ellText(w, h), handles: [tipHandle(tip, w, h)] };
};
B.cloudCallout = (w, h, a) => {
  const tip = tipOf(a, w, h), m = Math.min(w, h);
  const p = cloudPath(w, h);
  const cx = w / 2, cy = h / 2;
  const fr = [0, 0.16, 0.36], rr = [0.04, 0.065, 0.095];
  for (let i = 0; i < 3; i++) {
    const x = tip[0] + (cx - tip[0]) * fr[i], y = tip[1] + (cy - tip[1]) * fr[i];
    const nd = Math.hypot((x - cx) / Math.max(w * 0.45, EPS), (y - cy) / Math.max(h * 0.42, EPS));
    if (nd > 1) p.ellipse(x, y, rr[i] * m * 1.2, rr[i] * m);
  }
  return { d: p, text: T(w * 0.2, h * 0.25, w * 0.6, h * 0.5), handles: [tipHandle(tip, w, h)] };
};
function calloutStart(tip, w, h) {
  const side = tipSide(tip, w, h) || 'b';
  const [tx, ty] = tip;
  if (side === 't') return [clamp(tx, 0, w), 0];
  if (side === 'b') return [clamp(tx, 0, w), h];
  if (side === 'l') return [0, clamp(ty, 0, h)];
  return [w, clamp(ty, 0, h)];
}
B.borderCallout1 = (w, h, a) => {
  const tip = tipOf(a, w, h), s = calloutStart(tip, w, h);
  return {
    d: B.rect(w, h).d, extra: [{ d: new Path().M(s[0], s[1]).L(tip[0], tip[1]), fill: 'none' }],
    text: T(0, 0, w, h), handles: [tipHandle(tip, w, h)],
  };
};
B.accentCallout1 = (w, h, a) => {
  const tip = tipOf(a, w, h);
  const g = Math.min(6, w * 0.05);
  const ax = tip[0] < w / 2 ? -g : w + g;
  const sy = h * 0.2;
  return {
    d: B.rect(w, h).d,
    extra: [{ d: new Path().M(ax, 0).L(ax, h).M(ax, sy).L(tip[0], tip[1]), fill: 'none' }],
    text: T(0, 0, w, h), handles: [tipHandle(tip, w, h)],
  };
};

// ---- math

const barPts = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
B.mathPlus = (w, h, a) => {
  const m = Math.min(w, h), t = clamp(a[0], 0.02, 0.6) * m;
  const hx = w * 0.4, hy = h * 0.4, cx = w / 2, cy = h / 2, q = t / 2;
  const d = poly([[cx - q, cy - hy], [cx + q, cy - hy], [cx + q, cy - q], [cx + hx, cy - q], [cx + hx, cy + q], [cx + q, cy + q],
    [cx + q, cy + hy], [cx - q, cy + hy], [cx - q, cy + q], [cx - hx, cy + q], [cx - hx, cy - q], [cx - q, cy - q]]);
  return { d, text: T(cx - hx, cy - q, 2 * hx, t), handles: [H(cx - hx, cy - q, 'y', 0, (px, py) => (cy - py) * 2 / Math.max(m, EPS))] };
};
B.mathMinus = (w, h, a) => {
  const t = clamp(a[0], 0.02, 1) * h, hx = w * 0.4, cx = w / 2, cy = h / 2;
  return {
    d: poly(barPts(cx - hx, cy - t / 2, cx + hx, cy + t / 2)), text: T(cx - hx, cy - t / 2, 2 * hx, t),
    handles: [H(cx - hx, cy - t / 2, 'y', 0, (px, py) => (cy - py) * 2 / Math.max(h, EPS))],
  };
};
B.mathMultiply = (w, h, a) => {
  const m = Math.min(w, h), q = clamp(a[0], 0.02, 0.5) * m / 2;
  const c = [w / 2, h / 2];
  const ends = [[w * 0.9, h * 0.9], [w * 0.1, h * 0.9], [w * 0.1, h * 0.1], [w * 0.9, h * 0.1]];
  const arms = ends.map((e) => {
    const dx = e[0] - c[0], dy = e[1] - c[1], L = Math.max(Math.hypot(dx, dy), EPS);
    const u = [dx / L, dy / L], v = [-u[1], u[0]];
    return { e, u, v, ang: Math.atan2(dy, dx) };
  }).sort((p, q2) => p.ang - q2.ang);
  const pts = [];
  arms.forEach((A, i) => {
    const N = arms[(i + 1) % arms.length];
    pts.push([A.e[0] - A.v[0] * q, A.e[1] - A.v[1] * q], [A.e[0] + A.v[0] * q, A.e[1] + A.v[1] * q]);
    // inner corner between this arm's +v edge and the next arm's -v edge
    pts.push(lineX([c[0] + A.v[0] * q, c[1] + A.v[1] * q], A.u, [c[0] - N.v[0] * q, c[1] - N.v[1] * q], N.u));
  });
  return { d: poly(pts), text: T(w * 0.3, h * 0.3, w * 0.4, h * 0.4), handles: [H(w * 0.9 - q, h * 0.9, 'x', 0, (px) => (w * 0.9 - px) * 2 / Math.max(m, EPS))] };
};
B.mathDivide = (w, h, a) => {
  const t = clamp(a[0], 0.02, 0.5) * h, hx = w * 0.4, cx = w / 2, cy = h / 2;
  const gap = h * 0.06;
  const r = Math.max(0, Math.min(w * 0.11, h * 0.11, (h / 2 - t / 2 - gap) / 2));
  const off = t / 2 + gap + r;
  const d = poly(barPts(cx - hx, cy - t / 2, cx + hx, cy + t / 2)).ellipse(cx, cy - off, r, r).ellipse(cx, cy + off, r, r);
  return { d, text: T(cx - hx, cy - t / 2, 2 * hx, t), handles: [H(cx - hx, cy - t / 2, 'y', 0, (px, py) => (cy - py) * 2 / Math.max(h, EPS))] };
};
function equalBars(w, h, a) {
  let t = clamp(a[0], 0.02, 0.5) * h, g = clamp(a[1], 0, 0.5) * h;
  if (2 * t + g > h * 0.96) { const k = h * 0.96 / (2 * t + g); t *= k; g *= k; }
  const hx = w * 0.4, cx = w / 2, cy = h / 2;
  return { t, g, hx, cx, cy, p: poly(barPts(cx - hx, cy - g / 2 - t, cx + hx, cy - g / 2)).poly(barPts(cx - hx, cy + g / 2, cx + hx, cy + g / 2 + t)) };
}
B.mathEqual = (w, h, a) => {
  const e = equalBars(w, h, a);
  return {
    d: e.p, text: T(e.cx - e.hx, e.cy - e.g / 2 - e.t, 2 * e.hx, 2 * e.t + e.g),
    handles: [
      H(e.cx - e.hx, e.cy - e.g / 2 - e.t, 'y', 0, (px, py) => (e.cy - e.g / 2 - py) / Math.max(h, EPS)),
      H(e.cx + e.hx, e.cy - e.g / 2, 'y', 1, (px, py) => (e.cy - py) * 2 / Math.max(h, EPS)),
    ],
  };
};
B.mathNotEqual = (w, h, a) => {
  const e = equalBars(w, h, a);
  const top = [e.cx + w * 0.1, h * 0.04], bot = [e.cx - w * 0.1, h * 0.96], q = e.t / 2;
  e.p.poly(cw([[top[0] - q, top[1]], [top[0] + q, top[1]], [bot[0] + q, bot[1]], [bot[0] - q, bot[1]]]));
  return { d: e.p, text: T(e.cx - e.hx, e.cy - e.g / 2 - e.t, 2 * e.hx, 2 * e.t + e.g), handles: [] };
};

// ---------------------------------------------------------------------------------------------
// public API

function resolveAdj(def, adj) {
  const d = (def && def.adj) || [];
  const out = d.slice();
  if (Array.isArray(adj)) adj.forEach((v, i) => { if (Number.isFinite(v)) out[i] = v; });
  return out.map((v) => clamp01(v));
}

function build(id, w, h, adj) {
  w = Math.max(0, fin(+w, 0)); h = Math.max(0, fin(+h, 0));
  const def = BY_ID.get(id);
  const fn = (def && B[id]) || B.rect;
  const a = resolveAdj(def, adj);
  const g = fn(w, h, a);
  return { g, w, h };
}

/** SVG geometry of a preset shape. Unknown ids fall back to a rectangle. */
export function shapeGeometry(id, w, h, adj) {
  if (typeof id === 'string' && id.startsWith('actionButton')) return actionButtonGeometry(id, w, h);   // show package
  if (isOoxmlShape(id)) return ooxmlShapeGeometry(id, w, h, adj);   // package fillline
  const { g, w: W, h: H2 } = build(id, w, h, adj);
  const xf = g.xf || null;
  const out = { d: g.d.str(xf) };
  if (g.extra && g.extra.length) out.extra = g.extra.map((x) => ({ d: x.d.str(xf), fill: x.fill }));
  let t = g.text || T(0, 0, W, H2);
  if (xf) {
    const [x0, y0] = xf.p(t.x, t.y), [x1, y1] = xf.p(t.x + t.w, t.y + t.h);
    t = T(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
  }
  // keep the text rectangle inside the shape box and finite
  const x = clamp(fin(t.x), 0, W), y = clamp(fin(t.y), 0, H2);
  out.text = { x, y, w: clamp(fin(t.w), 0, W - x), h: clamp(fin(t.h), 0, H2 - y) };
  if (g.noFill) out.noFill = true;
  return out;
}

/**
 * Adjustment handles of a preset shape.
 * Each handle: { x, y, axis: 'x'|'y'|'xy', index, toAdj(px, py) -> 0..1 }.
 * Two-value handles (callout tips) also carry { index2, toAdj2 } for the second adjustment.
 */
export function adjHandles(id, w, h, adj) {
  if (isOoxmlShape(id)) return ooxmlHandles(id, w, h, adj).map((hd) => ({ ...hd, toAdj: (px, py) => clamp01(hd.toAdj(px, py)), ...(hd.toAdj2 ? { toAdj2: (px, py) => clamp01(hd.toAdj2(px, py)) } : {}) }));   // package fillline
  const { g } = build(id, w, h, adj);
  const xf = g.xf || null;
  return (g.handles || []).map((hd) => {
    const [x, y] = xf ? xf.p(hd.x, hd.y) : [hd.x, hd.y];
    let axis = hd.axis;
    if (xf && xf.swap && axis !== 'xy') axis = axis === 'x' ? 'y' : 'x';
    const wrap = (f) => (px, py) => {
      const [cx, cy] = xf ? xf.inv(fin(px), fin(py)) : [fin(px), fin(py)];
      return clamp01(f(cx, cy));
    };
    const out = { x: fin(x), y: fin(y), axis, index: hd.index, toAdj: wrap(hd.toAdj) };
    if (hd.toAdj2) { out.index2 = hd.index2; out.toAdj2 = wrap(hd.toAdj2); }
    return out;
  });
}

/** Small preview `<svg>` for galleries (stroke currentColor, translucent fill). */
export function shapeIconSvg(id, size = 24) {
  const def = BY_ID.get(id);
  const cat = def ? def.cat : 'basic';
  let bw = 20, bh = 20, ox = 2, oy = 2;
  if (cat === 'callouts') { bw = 18; bh = 12; ox = 4; oy = 2; }
  else if (/^(leftRightArrow|rightArrow|leftArrow|stripedRightArrow|notchedRightArrow|homePlate|chevron|rightArrowCallout|flowChart(Process|AlternateProcess|Terminator|Document|Multidocument|PredefinedProcess|InputOutput|Preparation|Display|PunchedCard|ManualInput|ManualOperation)|wave|doubleWave|horizontalScroll|ribbon2|ellipseRibbon2|mathMinus|mathEqual|mathNotEqual|bevel|roundRect|rect|snip1Rect|snip2SameRect|round1Rect|round2SameRect|plaque|frame|foldedCorner|bracketPair|bracePair|parallelogram|trapezoid|hexagon)$/.test(id)) {
    bw = 20; bh = 14; ox = 2; oy = 5;
  } else if (/^(upArrow|downArrow|upDownArrow|verticalScroll|leftBracket|rightBracket|leftBrace|rightBrace|can|flowChartMagneticDisk)$/.test(id)) {
    bw = 12; bh = 20; ox = 6; oy = 2;
  }
  const g = shapeGeometry(id, bw, bh, def && def.adj);
  const fill = g.noFill ? 'none' : 'currentColor';
  const extra = (g.extra || []).map((x) => `<path d="${x.d}" fill="${x.fill === 'none' ? 'none' : 'currentColor'}" fill-opacity="${x.fill === 'darken' ? 0.45 : x.fill === 'lighten' ? 0.05 : 0}"/>`).join('');
  const sz = typeof size === 'number' ? size : String(size).replace(/"/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round">`
    + `<g transform="translate(${ox} ${oy})"><path d="${g.d}" fill="${fill}" fill-opacity="0.18"/>${extra}</g></svg>`;
}

// package fillline: formula-engine presets → the shapeGeometry contract (+ `layers`, every DrawingML path
// with its own fill mode and stroke flag; `extra` keeps the shaded / outline-only paths for older readers)
function ooxmlShapeGeometry(id, w, h, adj) {
  const g = ooxmlGeometry(id, w, h, adj);
  const W = Math.max(0, fin(+w, 0)), H2 = Math.max(0, fin(+h, 0));
  const main = g.layers.find((l) => l.fill === 'norm');
  const out = { d: g.d, layers: g.layers };
  const extra = g.layers.filter((l) => l !== main && l.fill !== 'norm').map((l) => ({ d: l.d, fill: /^darken/.test(l.fill) ? 'darken' : /^lighten/.test(l.fill) ? 'lighten' : 'none' }));
  if (extra.length) out.extra = extra;
  if (!main) out.noFill = true;
  const x = clamp(fin(g.text.x), 0, W), y = clamp(fin(g.text.y), 0, H2);
  out.text = { x, y, w: clamp(fin(g.text.w), 0, W - x), h: clamp(fin(g.text.h), 0, H2 - y) };
  return out;
}

/** Look up shape metadata. */
export function shapeInfo(id) { return BY_ID.get(id) || null; }
