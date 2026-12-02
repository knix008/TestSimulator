// Generates the exact OOXML preset geometry of the shapes MySpeechMaster draws with the
// DrawingML formula engine (src/js/render/ooxmlGeom.js):
//   src/js/render/ooxmlShapes.data.js   guide formulas, handles, text rectangle and paths
//   core/src/pptx/presets.rs            adjustment names and ranges (PPTX <a:avLst> ⇄ el.adj)
//
// Input: presetShapeDefinitions.xml (ECMA-376 Part 1, the copy LibreOffice ships in
// oox/source/drawingml/customshapes/presetShapeDefinitions.xml).
//   node scripts/gen-ooxml-shapes.mjs <path to presetShapeDefinitions.xml>
//
// el.adj of these shapes is normalised: adj[i] = (raw - lo) / (hi - lo) with the [lo, hi] range
// written next to each adjustment (raw = the OOXML value, 100000 = 100 %, angles in 60000ths of
// a degree). So el.adj stays 0..1 like every other preset (canvas handles, model tests).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = process.argv[2];
if (!src || !fs.existsSync(src)) { console.error('usage: node scripts/gen-ooxml-shapes.mjs <presetShapeDefinitions.xml>'); process.exit(1); }
const xml = fs.readFileSync(src, 'utf8');

// [id, category, Korean, English]
export const LIST = [
  ['snip2DiagRect', 'basic', '대각선 방향의 모서리가 잘린 사각형', 'Snip Diagonal Corner Rectangle'],
  ['snipRoundRect', 'basic', '잘리고 둥근 한쪽 모서리 사각형', 'Snip and Round Single Corner Rectangle'],
  ['round2DiagRect', 'basic', '대각선 방향의 모서리가 둥근 사각형', 'Round Diagonal Corner Rectangle'],
  ['nonIsoscelesTrapezoid', 'basic', '부등변 사다리꼴', 'Non-Isosceles Trapezoid'],
  ['pieWedge', 'basic', '부채꼴', 'Pie Wedge'],
  ['funnel', 'basic', '깔때기', 'Funnel'],
  ['gear6', 'basic', '톱니바퀴 6', 'Gear 6'],
  ['gear9', 'basic', '톱니바퀴 9', 'Gear 9'],
  ['cornerTabs', 'basic', '모서리 탭', 'Corner Tabs'],
  ['plaqueTabs', 'basic', '배지 탭', 'Plaque Tabs'],
  ['squareTabs', 'basic', '사각형 탭', 'Square Tabs'],
  ['chartPlus', 'basic', '차트: 더하기', 'Chart Plus'],
  ['chartStar', 'basic', '차트: 별', 'Chart Star'],
  ['chartX', 'basic', '차트: X', 'Chart X'],
  ['leftRightUpArrow', 'arrows', '왼쪽/오른쪽/위쪽 화살표', 'Left-Right-Up Arrow'],
  ['leftUpArrow', 'arrows', '왼쪽/위쪽 화살표', 'Left-Up Arrow'],
  ['bentUpArrow', 'arrows', '위쪽으로 굽은 화살표', 'Bent-Up Arrow'],
  ['curvedLeftArrow', 'arrows', '왼쪽으로 구부러진 화살표', 'Curved Left Arrow'],
  ['curvedUpArrow', 'arrows', '위쪽으로 구부러진 화살표', 'Curved Up Arrow'],
  ['curvedDownArrow', 'arrows', '아래쪽으로 구부러진 화살표', 'Curved Down Arrow'],
  ['downArrowCallout', 'arrows', '아래쪽 화살표 설명선', 'Down Arrow Callout'],
  ['leftArrowCallout', 'arrows', '왼쪽 화살표 설명선', 'Left Arrow Callout'],
  ['upArrowCallout', 'arrows', '위쪽 화살표 설명선', 'Up Arrow Callout'],
  ['leftRightArrowCallout', 'arrows', '왼쪽/오른쪽 화살표 설명선', 'Left-Right Arrow Callout'],
  ['upDownArrowCallout', 'arrows', '위쪽/아래쪽 화살표 설명선', 'Up-Down Arrow Callout'],
  ['quadArrowCallout', 'arrows', '네 방향 화살표 설명선', 'Quad Arrow Callout'],
  ['leftCircularArrow', 'arrows', '왼쪽 원형 화살표', 'Left Circular Arrow'],
  ['leftRightCircularArrow', 'arrows', '양쪽 원형 화살표', 'Left-Right Circular Arrow'],
  ['swooshArrow', 'arrows', '휘어진 화살표', 'Swoosh Arrow'],
  ['flowChartInternalStorage', 'flowchart', '순서도: 내부 저장소', 'Flowchart: Internal Storage'],
  ['flowChartPunchedTape', 'flowchart', '순서도: 천공 테이프', 'Flowchart: Punched Tape'],
  ['flowChartOnlineStorage', 'flowchart', '순서도: 저장 데이터', 'Flowchart: Stored Data'],
  ['flowChartOfflineStorage', 'flowchart', '순서도: 오프라인 저장소', 'Flowchart: Offline Storage'],
  ['flowChartMagneticTape', 'flowchart', '순서도: 순차적 액세스 저장소', 'Flowchart: Sequential Access Storage'],
  ['flowChartMagneticDrum', 'flowchart', '순서도: 직접 액세스 저장소', 'Flowchart: Direct Access Storage'],
  ['star32', 'stars', '포인트가 32개인 별', '32-Point Star'],
  ['ribbon', 'stars', '아래쪽 리본', 'Ribbon: Tilted Down'],
  ['ellipseRibbon', 'stars', '아래쪽 곡선 리본', 'Ribbon: Curved and Tilted Down'],
  ['leftRightRibbon', 'stars', '왼쪽/오른쪽 리본', 'Ribbon: Left and Right'],
  ['callout1', 'callouts', '설명선: 선(테두리 없음)', 'Callout: Line (No Border)'],
  ['callout2', 'callouts', '설명선: 꺾인 선(테두리 없음)', 'Callout: Bent Line (No Border)'],
  ['callout3', 'callouts', '설명선: 이중 꺾인 선(테두리 없음)', 'Callout: Double Bent Line (No Border)'],
  ['borderCallout1', 'callouts', '설명선: 선', 'Callout: Line'],
  ['borderCallout2', 'callouts', '설명선: 꺾인 선', 'Callout: Bent Line'],
  ['borderCallout3', 'callouts', '설명선: 이중 꺾인 선', 'Callout: Double Bent Line'],
  ['accentCallout1', 'callouts', '설명선: 강조선', 'Callout: Line with Accent Bar'],
  ['accentCallout2', 'callouts', '설명선: 꺾인 선과 강조선', 'Callout: Bent Line with Accent Bar'],
  ['accentCallout3', 'callouts', '설명선: 이중 꺾인 선과 강조선', 'Callout: Double Bent Line with Accent Bar'],
  ['accentBorderCallout1', 'callouts', '설명선: 강조선과 테두리', 'Callout: Line with Border and Accent Bar'],
  ['accentBorderCallout2', 'callouts', '설명선: 꺾인 선, 강조선, 테두리', 'Callout: Bent Line with Border and Accent Bar'],
  ['accentBorderCallout3', 'callouts', '설명선: 이중 꺾인 선, 강조선, 테두리', 'Callout: Double Bent Line with Border and Accent Bar'],
];

// ── a tiny XML reader (the file is plain, attribute values have no '>') ──
function parse(text) {
  const rootN = { name: '#root', attrs: {}, kids: [] };
  const stack = [rootN];
  const re = /<(\/?)([A-Za-z0-9_:]+)([^>]*?)(\/?)>/g;
  let m;
  while ((m = re.exec(text))) {
    const [, close, name, rest, self] = m;
    if (name.startsWith('?') || name.startsWith('!')) continue;
    if (close) { stack.pop(); continue; }
    const attrs = {};
    for (const a of rest.matchAll(/([A-Za-z0-9_:]+)="([^"]*)"/g)) attrs[a[1]] = a[2];
    const n = { name, attrs, kids: [] };
    stack.at(-1).kids.push(n);
    if (!self) stack.push(n);
  }
  return rootN;
}
const doc = parse(xml.replace(/<\?xml[^>]*>/, ''));
const top = doc.kids[0];
const byName = new Map(top.kids.map((k) => [k.name, k]));
const kid = (n, name) => n?.kids.find((k) => k.name === name);

// ── the formula evaluator (same rules as src/js/render/ooxmlGeom.js; used to find adj ranges) ──
const BUILTIN = (w, h) => {
  const ss = Math.min(w, h), ls = Math.max(w, h);
  const v = { w, h, l: 0, t: 0, r: w, b: h, hc: w / 2, vc: h / 2, ss, ls, cd2: 10800000, cd4: 5400000, cd8: 2700000, '3cd4': 16200000, '3cd8': 8100000, '5cd8': 13500000, '7cd8': 18900000 };
  for (const d of [2, 3, 4, 5, 6, 8, 10, 12, 32]) { v[`wd${d}`] = w / d; v[`hd${d}`] = h / d; v[`ssd${d}`] = ss / d; }
  return v;
};
const RAD = Math.PI / 10800000;
function evalGuides(def, w, h, av) {
  const v = BUILTIN(w, h);
  def.av.forEach(([n], i) => { v[n] = av[i]; });
  const val = (x) => (x in v ? v[x] : Number(x));
  for (const [n, f] of def.gd) {
    const p = f.trim().split(/\s+/), op = p[0], a = val(p[1]), b = val(p[2]), c = val(p[3]);
    let r;
    switch (op) {
      case '*/': r = (a * b) / c; break;
      case '+-': r = a + b - c; break;
      case '+/': r = (a + b) / c; break;
      case '?:': r = a > 0 ? b : c; break;
      case 'abs': r = Math.abs(a); break;
      case 'at2': r = Math.atan2(b, a) / RAD; break;
      case 'cat2': r = a * Math.cos(Math.atan2(c, b)); break;
      case 'sat2': r = a * Math.sin(Math.atan2(c, b)); break;
      case 'cos': r = a * Math.cos(b * RAD); break;
      case 'sin': r = a * Math.sin(b * RAD); break;
      case 'tan': r = a * Math.tan(b * RAD); break;
      case 'max': r = Math.max(a, b); break;
      case 'min': r = Math.min(a, b); break;
      case 'mod': r = Math.sqrt(a * a + b * b + c * c); break;
      case 'pin': r = b < a ? a : b > c ? c : b; break;
      case 'sqrt': r = Math.sqrt(a); break;
      case 'val': r = a; break;
      default: throw new Error(`formula ${op}`);
    }
    v[n] = r;
  }
  return v;
}

const out = {};
const rust = [];
for (const [id, cat, ko, en] of LIST) {
  const n = byName.get(id);
  if (!n) throw new Error(`no ${id}`);
  const av = (kid(n, 'avLst')?.kids || []).map((g) => [g.attrs.name, Number(g.attrs.fmla.replace(/^val\s+/, ''))]);
  const gd = (kid(n, 'gdLst')?.kids || []).map((g) => [g.attrs.name, g.attrs.fmla]);
  const ah = (kid(n, 'ahLst')?.kids || []).map((a) => {
    const pos = kid(a, 'pos').attrs;
    const at = a.attrs;
    return a.name === 'ahXY'
      ? { k: 'xy', x: at.gdRefX || null, y: at.gdRefY || null, minX: at.minX, maxX: at.maxX, minY: at.minY, maxY: at.maxY, px: pos.x, py: pos.y }
      : { k: 'polar', r: at.gdRefR || null, a: at.gdRefAng || null, minR: at.minR, maxR: at.maxR, minA: at.minAng, maxA: at.maxAng, px: pos.x, py: pos.y };
  });
  const rc = kid(n, 'rect')?.attrs;
  const rect = rc ? [rc.l, rc.t, rc.r, rc.b] : ['l', 't', 'r', 'b'];
  const paths = (kid(n, 'pathLst')?.kids || []).map((p) => {
    const cmds = [];
    for (const c of p.kids) {
      const pts = c.kids.filter((k) => k.name === 'pt').flatMap((k) => [k.attrs.x, k.attrs.y]);
      if (c.name === 'moveTo') cmds.push(['M', ...pts]);
      else if (c.name === 'lnTo') cmds.push(['L', ...pts]);
      else if (c.name === 'cubicBezTo') cmds.push(['C', ...pts]);
      else if (c.name === 'quadBezTo') cmds.push(['Q', ...pts]);
      else if (c.name === 'arcTo') cmds.push(['A', c.attrs.wR, c.attrs.hR, c.attrs.stAng, c.attrs.swAng]);
      else if (c.name === 'close') cmds.push(['Z']);
    }
    const o = { cmds };
    if (p.attrs.w) o.w = Number(p.attrs.w);
    if (p.attrs.h) o.h = Number(p.attrs.h);
    if (p.attrs.fill && p.attrs.fill !== 'norm') o.fill = p.attrs.fill;
    if (p.attrs.stroke === 'false') o.stroke = false;
    return o;
  });
  const def = { av, gd };
  // adjustment ranges: the handle's min / max (guides evaluated over many aspect ratios), else 0..100000
  const rng = av.map(([name, dflt]) => {
    let lo = Math.min(0, dflt), hi = Math.max(100000, dflt), angle = false, unbounded = false;
    for (const a of ah) {
      const pairs = a.k === 'xy' ? [[a.x, a.minX, a.maxX], [a.y, a.minY, a.maxY]] : [[a.r, a.minR, a.maxR], [a.a, a.minA, a.maxA]];
      pairs.forEach(([ref, mn, mx], j) => {
        if (ref !== name) return;
        if (a.k === 'polar' && j === 1) angle = true;
        let L = Infinity, H = -Infinity;
        for (const [w, h] of [[1000, 1000], [1000, 100], [100, 1000], [1000, 300], [300, 1000], [1000, 600], [600, 1000], [1000, 50], [50, 1000]]) {
          const vv = evalGuides(def, w, h, av.map((x) => x[1]));
          const num = (s) => (s in vv ? vv[s] : Number(s));
          L = Math.min(L, num(mn)); H = Math.max(H, num(mx));
        }
        if (Math.abs(L) >= 2e9 || Math.abs(H) >= 2e9) unbounded = true;
        else { lo = Math.min(dflt, L); hi = Math.max(dflt, H); }
      });
    }
    if (angle) { lo = Math.min(0, dflt); hi = Math.max(21600000, dflt); }
    else if (unbounded) { lo = Math.min(-200000, dflt); hi = Math.max(300000, dflt); }
    if (hi - lo < 1) hi = lo + 100000;
    return [Math.round(lo), Math.round(hi)];
  });
  out[id] = { cat, ko, en, av, rng, gd, ah: ah.map((a) => (a.k === 'xy' ? { x: a.x, y: a.y, px: a.px, py: a.py } : { r: a.r, a: a.a, px: a.px, py: a.py })), rect, paths };
  rust.push(`        "${id}" => &[${av.map(([nm], i) => `("${nm}", ${rng[i][0]}.0, ${rng[i][1]}.0)`).join(', ')}],`);
}

const js = `// GENERATED by scripts/gen-ooxml-shapes.mjs from ECMA-376 presetShapeDefinitions.xml — do not edit.
// Exact DrawingML geometry of the presets drawn by the formula engine (render/ooxmlGeom.js).
// av: [name, default raw]   rng: [lo, hi] raw range of el.adj[i] (adj = (raw - lo) / (hi - lo))
// gd: [name, formula]       ah: handles (x / y / r / a = adjustment names, px / py = position guides)
// rect: text rectangle guides  paths: [{ w?, h?, fill?, stroke?, cmds }]
export const OOXML_SHAPES = ${JSON.stringify(out)};
`;
fs.writeFileSync(path.join(root, 'src', 'js', 'render', 'ooxmlShapes.data.js'), js);
const rs = `//! GENERATED by scripts/gen-ooxml-shapes.mjs — do not edit.
//! The presets whose \`adj\` is normalised: adj[i] = (raw - lo) / (hi - lo) (see Architecture.md, Extension: fillline).

/// (avLst name, lo, hi) of each adjustment of a formula-engine preset.
pub fn preset_adj(prst: &str) -> Option<&'static [(&'static str, f64, f64)]> {
    Some(match prst {
${rust.join('\n')}
        _ => return None,
    })
}
`;
fs.writeFileSync(path.join(root, 'core', 'src', 'pptx', 'presets.rs'), rs);
console.log(`wrote ${LIST.length} shapes (${(js.length / 1024).toFixed(1)} KB)`);
