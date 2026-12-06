// More of Part Design: the involute gear and the roller-chain sprocket (flat profiles to pad), the shaft wizard
// (a stepped shaft from a table of lengths and diameters, with its bending analysis and charts), the sub-shape
// binder (synchronized, frozen or detached; relative or absolute placement), split by a plane, and the body
// tools: set tip (new features go in after it), insert before, move a feature to another body, move it after
// another feature, and migrate loose features into a body.
import { defineType, P, typeOf } from '../core/types.js';
import { codeError } from '../core/document.js';
import { polygonFace, revolveProfileXZ, brepText, shapeFromBrepText } from '../core/geom.js';
import { placeShape, frameOf, vnorm, vdot, vcross, IDENTITY, compose, inverse, isIdentity } from '../core/placement.js';
import { defineCommand } from './registry.js';
import { extendWorkbench } from './parity-util.js';
import { L, solidFeature, combine, isSolidFeature, addFeature, activeBody, bodyOf, sizeAround, baseShape } from './partdesign-core.js';
import { faceFrame } from './sketcher.js';
import { shapeKind } from './part.js';
import { addSeries } from './plot-lib.js';

const lab = (map) => Object.fromEntries(Object.entries(map).map(([k, [ko, en]]) => [k, { ko, en }]));
const IN = 25.4;

// ───────────────────────── involute gear

/** A flat face minus others (faces have no boolean methods of their own). */
function faceCut(R, a, b) {
  const oc = R.getOC();
  const args = new oc.NCollection_List_TopoDS_Shape(); args.Append(a.wrapped);
  const tools = new oc.NCollection_List_TopoDS_Shape(); for (const t of [b].flat()) tools.Append(t.wrapped);
  const op = new oc.BRepAlgoAPI_Cut(); op.SetArguments(args); op.SetTools(tools); op.Build(new oc.Message_ProgressRange());
  if (op.HasErrors()) { op.delete(); throw codeError('kernel', 'cut'); }
  const out = R.cast(op.Shape()); op.delete();
  const faces = out.faces ?? [];
  return faces.length === 1 ? faces[0] : out;
}

const inv = (a) => Math.tan(a) - a;

/**
 * One flank of an involute gear tooth cut by a standard basic rack (ISO 53 / DIN 867 profile): module m, teeth z,
 * pressure angle (degrees), addendum / dedendum coefficients, profile shift x and the rack's tip radius
 * `rootFillet`·m (0.38 m by default: the gear's root fillet). The fillet is the exact envelope of the rack tip
 * circle (a trochoid offset), so it meets the involute tangentially; with few teeth the fillet cuts into the
 * involute (undercut) and the flank switches to the involute where the two cross. `headFillet`·m rounds the
 * corner between the involute and the tip circle with an arc tangent to both.
 *
 * Coordinates are polar about the gear centre: R and β, the angle from the tooth's centre line to the flank
 * (the flank at angle −β of a tooth centred on +X). Returns the evaluators and the radii of the joins.
 */
export function gearFlank({ teeth = 26, module: m = 2.5, pressureAngle = 20, addendum = 1, dedendum = 1.25, shift: x = 0, rootFillet = 0.38, headFillet = 0 } = {}) {
  const z = Math.max(3, Math.round(teeth));
  const alpha = (pressureAngle * Math.PI) / 180;
  const r = (m * z) / 2; const rb = r * Math.cos(alpha);
  const ra = r + m * (addendum + x); const hf = dedendum * m;
  const rf = Math.max(1e-3, r + x * m - hf);
  // The rack tip circle: tangent to the rack's tip line and to its flank (clamped so the two tip circles of one
  // rack tooth do not overlap).
  const rhoMax = Math.max(0, ((Math.PI * m) / 4 - hf * Math.tan(alpha)) * Math.cos(alpha) / (1 - Math.sin(alpha)));
  const rho = Math.max(0, Math.min(rootFillet * m, rhoMax));
  const yc = -hf + rho; const xc = (Math.PI * m) / 4 + yc * Math.tan(alpha) - rho / Math.cos(alpha);
  const half = Math.PI / z;
  // Half the tooth's angle at the base circle (tooth thickness at the pitch circle m(π/2 + 2x tan α)).
  const psi = Math.PI / (2 * z) + (2 * x * Math.tan(alpha)) / z + inv(alpha);
  /** The involute: β at radius R (R ≥ rb). */
  const involuteBeta = (R) => psi - inv(Math.acos(Math.min(1, rb / R)));
  /**
   * The root fillet at the rack tip circle's normal angle θ ∈ [−90°, −α]: the rack has rolled by φ so that the
   * contact normal passes the pitch point; → { R, beta }.
   */
  const filletAt = (th) => {
    const ax = xc + rho * Math.cos(th); const ay = yc + rho * Math.sin(th);
    const phi = (xc - (x * m + yc) * (Math.cos(th) / Math.sin(th))) / r;
    const u = ax - r * phi; const v = r + x * m + ay;
    const gx = u * Math.cos(phi) + v * Math.sin(phi); const gy = -u * Math.sin(phi) + v * Math.cos(phi);
    return { R: Math.hypot(gx, gy), beta: half - Math.atan2(gx, gy) };
  };
  const thEnd = -alpha;
  // Undercut: the fillet first cuts into the involute (smaller β), then crosses it; the flank follows the fillet
  // to the crossing and the involute after it.
  const cut = (th) => { const p = filletAt(th); return p.R >= rb ? involuteBeta(p.R) - p.beta : null; };
  let joinTheta = thEnd; let undercut = false;
  const N = 200; let prev = null; let prevTh = null;
  for (let i = 0; i <= N; i++) {
    const th = -Math.PI / 2 + ((thEnd + Math.PI / 2) * i) / N;
    const d = cut(th);
    if (d == null) { prev = null; continue; }
    if (d > 1e-9) undercut = true;
    if (prev != null && prev > 1e-9 && d <= 1e-9) {
      let lo = prevTh; let hi = th;
      for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2; if ((cut(mid) ?? 1) > 0) lo = mid; else hi = mid; }
      joinTheta = (lo + hi) / 2;
      break;
    }
    prev = d; prevTh = th;
  }
  // The classic condition too: the rack's straight flank reaches below the interference point (r sin²α under the
  // rolling line); just past it the fillet stays a hair (≈1e-5 m) off the involute's cusp instead of crossing it.
  if (hf - rho * (1 - Math.sin(alpha)) - x * m > r * Math.sin(alpha) ** 2 + 1e-9) undercut = true;
  const join = filletAt(joinTheta);
  const formRadius = Math.max(rb, join.R);
  // The head fillet: an arc of radius ρh tangent to the involute and the tip circle.
  let rhoH = Math.max(0, headFillet * m);
  const invPoint = (R) => { const b = involuteBeta(R); return [R * Math.cos(-b), R * Math.sin(-b)]; };
  const invTangent = (R) => { const h = 1e-6 * Math.max(1, R); const p = invPoint(R + h); const q = invPoint(R - h); const t = [p[0] - q[0], p[1] - q[1]]; const l = Math.hypot(...t); return [t[0] / l, t[1] / l]; };
  let head = null;
  for (let tries = 0; rhoH > 1e-9 && tries < 30; tries++, rhoH /= 1.5) {
    const centre = (R) => { const p = invPoint(R); const t = invTangent(R); return [p[0] - rhoH * t[1], p[1] + rhoH * t[0]]; };
    const g = (R) => Math.hypot(...centre(R)) - (ra - rhoH);
    let lo = formRadius; let hi = ra;
    if (!(g(lo) < 0 && g(hi) > 0)) continue;
    for (let k = 0; k < 80; k++) { const mid = (lo + hi) / 2; if (g(mid) < 0) lo = mid; else hi = mid; }
    const R = (lo + hi) / 2; const c = centre(R);
    const tipBeta = -Math.atan2(c[1], c[0]);
    if (tipBeta <= 1e-6) continue; // the two head fillets of a tooth would overlap: smaller
    head = { R, centre: c, radius: rhoH, tipBeta };
    break;
  }
  return { teeth: z, half, pitchRadius: r, baseRadius: rb, tipRadius: ra, rootRadius: rf, rootFilletRadius: rho, headFilletRadius: head ? head.radius : 0,
    undercut, joinTheta, formRadius, involuteBeta, filletAt, head, rootArcBeta: half - xc / r };
}

/**
 * The outline of an involute spur gear in its plane (z = 0), counter-clockwise: teeth z, module m, pressure angle
 * (degrees), addendum / dedendum coefficients, profile shift x, root fillet and head fillet coefficients (× m).
 * `steps` points per flank.
 */
export function involuteGearPoints({ teeth = 26, module: m = 2.5, pressureAngle = 20, addendum = 1, dedendum = 1.25, shift = 0, rootFillet = 0.38, headFillet = 0, steps = 12 } = {}) {
  const g = gearFlank({ teeth, module: m, pressureAngle, addendum, dedendum, shift, rootFillet, headFillet });
  const z = g.teeth; const half = g.half;
  // One flank from the middle of the tooth space (β = π/z) to the middle of the tooth (β = 0): [R, β] pairs.
  const fl = [];
  const arcSteps = Math.max(2, Math.round(steps / 3));
  const b0 = g.rootArcBeta;
  for (let k = 0; k < arcSteps; k++) fl.push([g.rootRadius, half + ((b0 - half) * k) / arcSteps]);
  // The root fillet (with a sharp rack tip, the trochoid of its corner).
  for (let k = 0; k <= steps; k++) { const p = g.filletAt(-Math.PI / 2 + ((g.joinTheta + Math.PI / 2) * k) / steps); fl.push([p.R, p.beta]); }
  const rTop = g.head ? g.head.R : g.tipRadius;
  const r0 = g.formRadius;
  const last = fl.at(-1);
  if (Math.abs(last[0] - r0) > 1e-9 || Math.abs(last[1] - g.involuteBeta(r0)) > 1e-9) fl.push([r0, g.involuteBeta(r0)]);
  for (let k = 1; k <= steps; k++) { const R = r0 + ((rTop - r0) * k) / steps; fl.push([R, g.involuteBeta(R)]); }
  if (g.head) {
    // The head fillet arc about its centre, from the involute to the tip circle.
    const c = g.head.centre; const p = [rTop * Math.cos(-g.involuteBeta(rTop)), rTop * Math.sin(-g.involuteBeta(rTop))];
    const a0 = Math.atan2(p[1] - c[1], p[0] - c[0]); const a1 = Math.atan2(c[1], c[0]);
    let da = a1 - a0; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    for (let k = 1; k <= arcSteps; k++) { const a = a0 + (da * k) / arcSteps; const q = [c[0] + g.head.radius * Math.cos(a), c[1] + g.head.radius * Math.sin(a)]; fl.push([Math.hypot(...q), -Math.atan2(q[1], q[0])]); }
  }
  const tipBeta = fl.at(-1)[1];
  if (tipBeta > 1e-6) for (let k = 1; k <= 3; k++) fl.push([g.tipRadius, tipBeta * (1 - k / 3)]);
  else fl[fl.length - 1][1] = Math.max(0, tipBeta);
  const pts = [];
  const at = (R, a) => [R * Math.cos(a), R * Math.sin(a), 0];
  const pitch = (2 * Math.PI) / z;
  for (let i = 0; i < z; i++) {
    const c = i * pitch;
    // Up the flank before the tooth (angle c − β), then down the one after it (c + β).
    for (let k = 0; k < fl.length; k++) pts.push(at(fl[k][0], c - fl[k][1]));
    const top = fl[fl.length - 1][1] < 1e-9 ? fl.length - 2 : fl.length - 1;
    for (let k = top; k >= 1; k--) pts.push(at(fl[k][0], c + fl[k][1]));
  }
  return { points: pts, pitchRadius: g.pitchRadius, baseRadius: g.baseRadius, tipRadius: g.tipRadius, rootRadius: g.rootRadius, undercut: g.undercut, formRadius: g.formRadius, rootFilletRadius: g.rootFilletRadius, headFilletRadius: g.headFilletRadius };
}

defineType('pd.involuteGear', {
  wb: 'partdesign', icon: 'pdInvoluteGear', ko: '인벌류트 기어', en: 'Involute gear', base: 'InvoluteGear',
  tipKo: '인벌류트 치형 기어의 평면 윤곽을 만듭니다(패드로 두께를 줍니다). 이뿌리 모깎기는 기준 랙이 깎은 모양 그대로이고, 잇수가 적으면 언더컷이 생깁니다.',
  tipEn: 'Makes the flat outline of an involute spur gear (pad it to give it thickness). The root fillet is the one the basic rack cuts; few teeth give an undercut.',
  props: [
    P('NumberOfTeeth', 'int', 26, L('잇수', 'Number of teeth', 'Gear', { min: 3, max: 1000, task: true })),
    P('Modules', 'length', 2.5, L('모듈', 'Module', 'Gear', { min: 0.01, task: true })),
    P('PressureAngle', 'angle', 20, L('압력각', 'Pressure angle', 'Gear', { min: 5, max: 45, task: true })),
    P('ExternalGear', 'bool', true, L('외치 기어 (끄면 내치 링)', 'External gear (off: internal ring)', 'Gear', { task: true })),
    P('AddendumCoefficient', 'float', 1, L('이끝 높이 계수', 'Addendum coefficient', 'Gear', { min: 0 })),
    P('DedendumCoefficient', 'float', 1.25, L('이뿌리 높이 계수', 'Dedendum coefficient', 'Gear', { min: 0 })),
    P('ProfileShiftCoefficient', 'float', 0, L('전위 계수', 'Profile shift coefficient', 'Gear', { min: -1, max: 1, task: true })),
    P('RootFilletCoefficient', 'float', 0.38, L('이뿌리 모깎기 계수 (×모듈)', 'Root fillet coefficient (× module)', 'Gear', { min: 0, max: 0.6, task: true })),
    P('HeadFilletCoefficient', 'float', 0, L('이끝 모깎기 계수 (×모듈)', 'Head fillet coefficient (× module)', 'Gear', { min: 0, max: 0.6 })),
    P('HighPrecision', 'bool', true, L('정밀 윤곽', 'High precision', 'Gear')),
  ],
  build: (o, ctx) => {
    const p = o.props;
    const steps = p.HighPrecision ? 12 : 5;
    const base = { teeth: p.NumberOfTeeth, module: p.Modules, pressureAngle: p.PressureAngle, steps };
    let face; let g;
    if (p.ExternalGear) {
      g = involuteGearPoints({ ...base, addendum: p.AddendumCoefficient, dedendum: p.DedendumCoefficient, shift: p.ProfileShiftCoefficient, rootFillet: p.RootFilletCoefficient, headFillet: p.HeadFilletCoefficient });
      face = polygonFace(ctx.R, g.points);
    } else {
      // An internal (ring) gear: the tooth spaces of a gear with addendum and dedendum swapped, inside a ring. The
      // ring's root fillet is the cutter gear's head fillet, the ring's head fillet the cutter gear's tip rounding.
      g = involuteGearPoints({ ...base, addendum: p.DedendumCoefficient, dedendum: p.AddendumCoefficient, shift: -p.ProfileShiftCoefficient, rootFillet: p.HeadFilletCoefficient, headFillet: p.RootFilletCoefficient });
      const outer = g.tipRadius + 2.5 * p.Modules;
      const ring = ctx.R.makeFace(ctx.R.assembleWire([ctx.R.makeCircle(outer, [0, 0, 0], [0, 0, 1])]));
      face = faceCut(ctx.R, ring, polygonFace(ctx.R, g.points));
    }
    if (g.undercut && p.ExternalGear) ctx.warn(ctx.language === 'ko' ? `잇수 ${p.NumberOfTeeth}: 언더컷이 생깁니다(전위 계수를 키우면 줄어듭니다).` : `${p.NumberOfTeeth} teeth: the root is undercut (a larger profile shift avoids it).`);
    const shape = placeShape(face, p.Placement);
    const f = frameOf(p.Placement);
    return { shape, frame: f, normal: f.normal, faces: () => shape.clone(), gear: { pitchDiameter: 2 * g.pitchRadius, baseDiameter: 2 * g.baseRadius, tipDiameter: 2 * g.tipRadius, rootDiameter: 2 * g.rootRadius, formDiameter: 2 * g.formRadius, undercut: g.undercut } };
  },
});

// ───────────────────────── sprocket

/** Roller chains: pitch and roller diameter in mm (ANSI B29.1 sizes 25 and 35 are rollerless: the bushing). */
export const CHAINS = {
  'ANSI 25': [0.25 * IN, 0.13 * IN], 'ANSI 35': [0.375 * IN, 0.2 * IN], 'ANSI 40': [0.5 * IN, 0.312 * IN], 'ANSI 41': [0.5 * IN, 0.306 * IN],
  'ANSI 50': [0.625 * IN, 0.4 * IN], 'ANSI 60': [0.75 * IN, 0.469 * IN], 'ANSI 80': [IN, 0.625 * IN], 'ANSI 100': [1.25 * IN, 0.75 * IN],
  'ANSI 120': [1.5 * IN, 0.875 * IN], 'ANSI 140': [1.75 * IN, IN], 'ANSI 160': [2 * IN, 1.125 * IN], 'ANSI 180': [2.25 * IN, 1.406 * IN],
  'ANSI 200': [2.5 * IN, 1.562 * IN], 'ANSI 240': [3 * IN, 1.875 * IN],
  'ISO 606 06B': [9.525, 6.35], 'ISO 606 08B': [12.7, 8.51], 'ISO 606 10B': [15.875, 10.16], 'ISO 606 12B': [19.05, 12.07], 'ISO 606 16B': [25.4, 15.88],
  'Bicycle with derailleur': [12.7, 7.75], 'Bicycle without derailleur': [12.7, 7.75], 'Motorcycle 420': [12.7, 7.77], 'Motorcycle 520': [15.875, 10.16],
};
const CHAIN_LABELS = {
  ...Object.fromEntries(Object.keys(CHAINS).map((k) => [k, { ko: k.replace('Bicycle with derailleur', '자전거 (변속기 있음)').replace('Bicycle without derailleur', '자전거 (변속기 없음)').replace('Motorcycle', '오토바이'), en: k }])),
  Custom: { ko: '사용자 지정 (피치·롤러 지름 입력)', en: 'Custom (enter pitch and roller diameter)' },
};

/**
 * Sprocket sizes (ANSI B29.1 tooth form, the classic construction): pitch diameter P / sin(180°/N), turned
 * outside diameter P(0.6 + cot(180°/N)), seating curve radius R = 0.5025 Dr + 0.0015 in, working curve radius
 * E = 1.3025 Dr + 0.0015 in, topping curve radius F, the angles A = 35° + 60°/N and B = 18° − 56°/N, and the
 * bottom diameter PD − Dr.
 */
export function sprocketSize(teeth, pitch, roller) {
  const N = Math.max(3, teeth); const half = Math.PI / N; const Dr = roller; const D = Math.PI / 180;
  const B = (18 - 56 / N) * D;
  return {
    pitchDiameter: pitch / Math.sin(half), outsideDiameter: pitch * (0.6 + 1 / Math.tan(half)), bottomDiameter: pitch / Math.sin(half) - Dr,
    seatRadius: 0.5025 * Dr + 0.0015 * IN, workingRadius: 1.3025 * Dr + 0.0015 * IN,
    toppingRadius: Dr * (0.8 * Math.cos(B) + 1.4 * Math.cos((17 - 64 / N) * D) - 1.3025) - 0.0015 * IN,
    angleA: 35 + 60 / N, angleB: 18 - 56 / N,
  };
}

/**
 * One tooth space of the ANSI tooth form, the roller seat centred on +Y at the pitch radius: from the middle of the
 * tooth on its right (angle 90° − 180°/N) round the pocket to the middle of the tooth on its left, counter-clockwise.
 * Seating curve (centre a, radius R) to x, working curve (centre c, radius E) through the angle B to y, the straight
 * line yz tangent to it, the topping curve (centre b, radius F) to the tooth's centre line or the turned outside
 * diameter. → { points, joins } (joins: the points x, y, z of the right half, for the checks).
 */
export function sprocketToothSpace(teeth, pitch, roller, steps = 8) {
  const N = Math.max(3, Math.round(teeth)); const s = sprocketSize(N, pitch, roller); const Dr = roller;
  const D = Math.PI / 180; const A = s.angleA * D; const B = s.angleB * D; const half = Math.PI / N;
  const a = [0, s.pitchDiameter / 2];
  const ux = [Math.cos(-A), Math.sin(-A)];
  const c = [a[0] - 0.8 * Dr * ux[0], a[1] - 0.8 * Dr * ux[1]];
  const R = s.seatRadius; const E = s.workingRadius; const F = s.toppingRadius;
  const x = [a[0] + R * ux[0], a[1] + R * ux[1]];
  const y = [c[0] + E * Math.cos(-A + B), c[1] + E * Math.sin(-A + B)];
  const t = [-Math.sin(-A + B), Math.cos(-A + B)];
  const yz = Dr * (1.4 * Math.sin((17 - 64 / N) * D) - 0.8 * Math.sin(B));
  const z = [y[0] + yz * t[0], y[1] + yz * t[1]];
  const b = [a[0] + 1.4 * Dr * Math.cos(-half), a[1] + 1.4 * Dr * Math.sin(-half)];
  const rOD = s.outsideDiameter / 2;
  // The right half from the bottom of the seat (straight below a) up to the tooth's centre line.
  const right = [];
  const arc = (ctr, r, a0, a1, n, skipFirst = true) => { for (let k = skipFirst ? 1 : 0; k <= n; k++) { const q = a0 + ((a1 - a0) * k) / n; right.push([ctr[0] + r * Math.cos(q), ctr[1] + r * Math.sin(q)]); } };
  arc(a, R, -Math.PI / 2, -A, steps, false);
  arc(c, E, -A, -A + B, Math.max(2, steps >> 1));
  right.push(z);
  // Topping curve from z towards the centre line (direction 90° − 180°/N through the origin), stopped at the
  // turned outside diameter.
  const line = [Math.cos(Math.PI / 2 - half), Math.sin(Math.PI / 2 - half)];
  const az = Math.atan2(z[1] - b[1], z[0] - b[0]);
  // Where the topping circle meets the centre line: points s·line with |s·line − b| = F (the outer one).
  const bl = b[0] * line[0] + b[1] * line[1]; const disc = bl * bl - (b[0] ** 2 + b[1] ** 2 - F * F);
  const sMid = disc >= 0 ? bl + Math.sqrt(disc) : rOD;
  const k = [sMid * line[0], sMid * line[1]];
  let ak = Math.atan2(k[1] - b[1], k[0] - b[0]);
  let dA = ak - az; while (dA > Math.PI) dA -= 2 * Math.PI; while (dA < -Math.PI) dA += 2 * Math.PI;
  const topN = Math.max(3, steps);
  for (let i = 1; i <= topN; i++) {
    const q = az + (dA * i) / topN; const p = [b[0] + F * Math.cos(q), b[1] + F * Math.sin(q)];
    if (Math.hypot(...p) >= rOD) {
      // Crossed the outside diameter: the crossing (bisection), then the outside circle to the centre line.
      let lo = az + (dA * (i - 1)) / topN; let hi = q;
      for (let it = 0; it < 50; it++) { const m = (lo + hi) / 2; if (Math.hypot(b[0] + F * Math.cos(m), b[1] + F * Math.sin(m)) >= rOD) hi = m; else lo = m; }
      const e = [b[0] + F * Math.cos(lo), b[1] + F * Math.sin(lo)]; right.push(e);
      const a0 = Math.atan2(e[1], e[0]); const a1 = Math.PI / 2 - half;
      for (let j = 1; j <= 3; j++) { const qq = a0 + ((a1 - a0) * j) / 3; right.push([rOD * Math.cos(qq), rOD * Math.sin(qq)]); }
      break;
    }
    right.push(p);
  }
  // Counter-clockwise: the right half reversed (from the tooth middle down), then its mirror (x → −x) up.
  const pts = [...right.slice().reverse(), ...right.slice(1).map(([px, py]) => [-px, py])];
  return { points: pts, x, y, z, a, b, c, size: s };
}

defineType('pd.sprocket', {
  wb: 'partdesign', icon: 'pdSprocket', ko: '체인 스프로킷', en: 'Sprocket', base: 'Sprocket',
  tipKo: '롤러 체인용 스프로킷의 평면 윤곽을 ANSI 치형(안착 곡선·작용 곡선·직선·끝 곡선)으로 만듭니다(패드로 두께를 줍니다).',
  tipEn: 'Makes the flat outline of a roller-chain sprocket with the ANSI tooth form (seating curve, working curve, straight line, topping curve); pad it to give it thickness.',
  props: [
    P('SprocketReference', 'enum', 'ANSI 40', L('체인 규격', 'Chain standard', 'Sprocket', { options: [...Object.keys(CHAINS), 'Custom'], optionLabels: CHAIN_LABELS, task: true })),
    P('NumberOfTeeth', 'int', 20, L('잇수', 'Number of teeth', 'Sprocket', { min: 3, max: 500, task: true })),
    P('Pitch', 'length', 12.7, L('피치 (규격이 정함, 사용자 지정일 때 입력)', 'Pitch (from the standard; enter for Custom)', 'Sprocket', { min: 1 })),
    P('RollerDiameter', 'length', 7.92, L('롤러 지름 (규격이 정함, 사용자 지정일 때 입력)', 'Roller diameter (from the standard; enter for Custom)', 'Sprocket', { min: 0.5 })),
  ],
  build: (o, ctx) => {
    const p = o.props;
    const std = CHAINS[p.SprocketReference];
    // A standard's sizes show in the pitch and roller fields (written straight into the object: not an edit).
    if (std) { o.props.Pitch = std[0]; o.props.RollerDiameter = std[1]; }
    const [pitch, roller] = std ?? [p.Pitch, p.RollerDiameter];
    if (!(roller < pitch)) throw codeError('badValue', 'RollerDiameter');
    const n = Math.max(3, Math.round(p.NumberOfTeeth));
    const space = sprocketToothSpace(n, pitch, roller, 8);
    const pts = [];
    for (let i = 0; i < n; i++) {
      const ang = (2 * Math.PI * i) / n; const cs = Math.cos(ang); const sn = Math.sin(ang);
      // The last point of a space is the first of the next one.
      for (const [px, py] of space.points.slice(0, -1)) pts.push([px * cs - py * sn, px * sn + py * cs, 0]);
    }
    const face = polygonFace(ctx.R, pts);
    const shape = placeShape(face, p.Placement);
    const f = frameOf(p.Placement);
    return { shape, frame: f, normal: f.normal, faces: () => shape.clone(), sprocket: { ...space.size, pitch, roller, teeth: n } };
  },
});

// ───────────────────────── shaft wizard

/**
 * The segments of a shaft table "20x10, 30x16/8, 15x12" (length × outer diameter, an optional "/bore" for a hollow
 * section; from the start along the axis).
 */
export function shaftSegments(text) {
  return String(text ?? '').split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = /^([\d.]+)\s*[x×*]\s*([\d.]+)(?:\s*\/\s*([\d.]+))?$/i.exec(s);
    if (!m) throw codeError('badValue', s);
    const seg = { length: Number(m[1]), diameter: Number(m[2]) };
    if (m[3] != null) { seg.inner = Number(m[3]); if (!(seg.inner < seg.diameter)) throw codeError('badValue', s); }
    return seg;
  });
}

/** Point loads "35:1000, 50:-200" (position along the axis in mm : transverse force in N, positive downward). */
export function shaftLoads(text) {
  return String(text ?? '').split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = /^(-?[\d.]+)\s*[:@=]\s*(-?[\d.]+(?:e-?\d+)?)$/i.exec(s);
    if (!m) throw codeError('badValue', s);
    return { at: Number(m[1]), force: Number(m[2]) };
  });
}

/** Second moment of area of a (hollow) round section, mm⁴. */
const sectionI = (s) => (Math.PI * (s.diameter ** 4 - (s.inner ?? 0) ** 4)) / 64;

/**
 * Bending of a stepped shaft under point loads (Euler–Bernoulli, small deflections): two bearings (simple supports
 * at `supports[0..1]`) or a cantilever fixed at the start. E in MPa (N/mm²), lengths mm, forces N.
 * → { z, shear, moment (N·mm), deflection (mm), stress (MPa), reactions, maxMoment, maxDeflection, maxStress }.
 * Deflection: y'' = M / (E I(z)) integrated exactly for the moment's straight pieces, then the support conditions.
 */
export function shaftAnalysis(segs, { supportType = 'Bearings', supports = [], loads = [], E = 210000, points = 200 } = {}) {
  const L = segs.reduce((a, s) => a + s.length, 0);
  if (!(L > 0)) throw codeError('missingInput');
  const ends = []; { let z = 0; for (const s of segs) { ends.push([z, z + s.length, s]); z += s.length; } }
  const secAt = (z) => (ends.find(([a, b]) => z >= a - 1e-12 && z <= b + 1e-12) ?? ends.at(-1))[2];
  for (const l of loads) if (!(l.at >= -1e-9 && l.at <= L + 1e-9)) throw codeError('badValue', `load at ${l.at}`);
  const total = loads.reduce((a, l) => a + l.force, 0);
  // Point forces upward positive (loads act downward), and a moment at the start (cantilever).
  const forces = loads.map((l) => ({ at: l.at, f: -l.force }));
  let M0 = 0; let reactions;
  if (supportType === 'Cantilever') {
    const R0 = total; M0 = -loads.reduce((a, l) => a + l.force * l.at, 0);
    forces.push({ at: 0, f: R0 });
    reactions = [{ at: 0, force: R0, moment: M0 }];
  } else {
    const [a, b] = [...supports].map(Number).sort((p, q) => p - q);
    if (!(Number.isFinite(a) && Number.isFinite(b) && b - a > 1e-9 && a >= -1e-9 && b <= L + 1e-9)) throw codeError('badValue', 'supports');
    const Rb = loads.reduce((s, l) => s + l.force * (l.at - a), 0) / (b - a); const Ra = total - Rb;
    forces.push({ at: a, f: Ra }, { at: b, f: Rb });
    reactions = [{ at: a, force: Ra }, { at: b, force: Rb }];
  }
  const zs = new Set();
  for (let i = 0; i <= points; i++) zs.add((L * i) / points);
  for (const [a, b] of ends) { zs.add(a); zs.add(b); }
  for (const f of forces) zs.add(Math.min(L, Math.max(0, f.at)));
  const z = [...zs].sort((p, q) => p - q).filter((v, i, arr) => i === 0 || v - arr[i - 1] > 1e-9);
  const momentAt = (x) => forces.reduce((m, f) => (f.at < x ? m + f.f * (x - f.at) : m), M0);
  const shearAt = (x) => forces.reduce((v, f) => (f.at <= x + 1e-12 ? v + f.f : v), 0);
  const moment = z.map(momentAt); const shear = z.map(shearAt);
  // Slope and deflection from the start (zero), interval by interval.
  const th = [0]; const yp = [0];
  for (let i = 0; i + 1 < z.length; i++) {
    const h = z[i + 1] - z[i]; const EI = E * sectionI(secAt((z[i] + z[i + 1]) / 2));
    const k0 = moment[i] / EI; const k1 = momentAt(z[i + 1]) / EI;
    th.push(th[i] + (h * (k0 + k1)) / 2);
    yp.push(yp[i] + th[i] * h + (h * h * (2 * k0 + k1)) / 6);
  }
  let deflection = yp;
  if (supportType !== 'Cantilever') {
    const at = (x) => { const i = z.findIndex((v) => Math.abs(v - x) < 1e-9); return yp[i]; };
    const [a, b] = reactions.map((r) => r.at);
    const c1 = -(at(b) - at(a)) / (b - a); const c0 = -at(a) - c1 * a;
    deflection = z.map((x, i) => yp[i] + c0 + c1 * x);
  }
  const stress = z.map((x, i) => { const s = secAt(x); return (moment[i] * (s.diameter / 2)) / sectionI(s); });
  const absMax = (arr) => arr.reduce((m, v) => (Math.abs(v) > Math.abs(m) ? v : m), 0);
  return { z, shear, moment, deflection, stress, reactions, length: L, maxMoment: absMax(moment), maxDeflection: absMax(deflection), maxStress: absMax(stress) };
}

const SUPPORT_LABELS = lab({ Bearings: ['베어링 두 개 (단순 지지)', 'Two bearings (simple supports)'], Cantilever: ['시작 끝 고정 (외팔보)', 'Fixed at the start (cantilever)'] });

solidFeature('pd.shaft', {
  icon: 'pdShaft', ko: '축 마법사', en: 'Shaft design wizard', base: 'Shaft', placement: true,
  tipKo: '길이×지름 표(/안지름이면 속 빈 단면)로 계단 축을 만들고(Z축을 따라), 지지와 하중으로 굽힘 모멘트·처짐을 계산합니다.',
  tipEn: 'Makes a stepped shaft from a table of length × diameter (/bore for a hollow section) along the Z axis, and computes the bending moment and deflection from its supports and loads.',
  props: [
    P('Segments', 'string', '20x10, 30x16, 15x12', L('구간 (길이x지름[/안지름], …)', 'Segments (length x diameter[/bore], …)', 'Shaft', { task: true })),
    P('ChamferEnds', 'length', 0, L('양 끝 모따기', 'End chamfer', 'Shaft', { min: 0 })),
    P('SupportType', 'enum', 'Bearings', L('지지 방식', 'Supports', 'Shaft loads', { options: ['Bearings', 'Cantilever'], optionLabels: SUPPORT_LABELS, task: true })),
    P('Supports', 'string', '5, 60', L('베어링 위치 (mm, 두 개)', 'Bearing positions (mm, two)', 'Shaft loads', { task: true })),
    P('Loads', 'string', '35:1000', L('하중 (위치:힘 N, …)', 'Loads (position:force N, …)', 'Shaft loads', { task: true })),
    P('YoungsModulus', 'float', 210000, L('세로 탄성 계수 (MPa)', 'Young’s modulus (MPa)', 'Shaft loads', { min: 1 })),
  ],
  build: (o, ctx) => {
    const segs = shaftSegments(o.props.Segments);
    if (!segs.length) throw codeError('missingInput');
    const ch = o.props.ChamferEnds;
    const rz = [];
    let z = 0;
    segs.forEach((s, i) => {
      const r = s.diameter / 2; const ri = (s.inner ?? 0) / 2;
      if (i === 0) { if (ch > 0 && ch < r - ri) rz.push([ri, 0], [r - ch, 0], [r, ch]); else rz.push([ri, 0], [r, 0]); } else rz.push([r, z]);
      z += s.length;
      if (i === segs.length - 1 && ch > 0 && ch < r - ri) rz.push([r, z - ch], [r - ch, z]); else rz.push([r, z]);
    });
    // Back along the bore (the axis where the section is solid), from the end to the start.
    const inner = [];
    let ze = z;
    for (const s of [...segs].reverse()) { const ri = (s.inner ?? 0) / 2; inner.push([ri, ze], [ri, ze - s.length]); ze -= s.length; }
    const back = inner.filter((p, i, arr) => {
      const prev = arr[i - 1]; const next = arr[i + 1];
      if (prev && Math.abs(prev[0] - p[0]) < 1e-12 && Math.abs(prev[1] - p[1]) < 1e-12) return false;
      return !(prev && next && Math.abs(prev[0] - p[0]) < 1e-12 && Math.abs(next[0] - p[0]) < 1e-12);
    });
    // The first and last points of the bore path are already in the outline (its two ends).
    rz.splice(rz.length, 0, ...back.slice(0, -1));
    if (Math.abs(rz.at(-1)[0] - rz[0][0]) < 1e-12 && Math.abs(rz.at(-1)[1] - rz[0][1]) < 1e-12) rz.pop();
    const tool = placeShape(revolveProfileXZ(ctx.R, rz), o.props.Placement);
    let analysis = null;
    try {
      analysis = shaftAnalysis(segs, { supportType: o.props.SupportType, supports: String(o.props.Supports ?? '').split(/[,;\s]+/).filter(Boolean).map(Number), loads: shaftLoads(o.props.Loads), E: o.props.YoungsModulus });
    } catch (e) { ctx.warn(`${ctx.language === 'ko' ? '축 해석' : 'Shaft analysis'}: ${e.message}`); }
    return combine(ctx, o, tool, true, { segments: segs, shaft: analysis });
  },
});

/** Charts of a shaft's analysis (shear force, bending moment, deflection) as Plot charts → their names. */
export function shaftCharts(doc, name, lang = 'en') {
  const a = doc.results.get(name)?.shaft;
  if (!a) return null;
  const T = (ko, en) => (lang === 'ko' ? ko : en);
  const label = doc.get(name)?.label ?? name;
  const make = (title, yLabel, values, color) => {
    const chart = doc.addObject('plot.chart', { label: `${label} ${title}`, props: { Title: `${label}: ${title}`, XLabel: T('축 위치 z (mm)', 'Position z (mm)'), YLabel: yLabel, Legend: false } }).name;
    addSeries(doc, chart, { x: a.z, y: values, name: title, color });
    return chart;
  };
  return {
    shear: make(T('전단력', 'Shear force'), T('전단력 (N)', 'Shear force (N)'), a.shear, '#257de0'),
    moment: make(T('굽힘 모멘트', 'Bending moment'), T('굽힘 모멘트 (N·mm)', 'Bending moment (N·mm)'), a.moment, '#f47230'),
    deflection: make(T('처짐', 'Deflection'), T('처짐 (mm)', 'Deflection (mm)'), a.deflection, '#00b894'),
  };
}

// ───────────────────────── sub-shape binder

const BIND_LABELS = lab({
  Synchronized: ['동기화 (원본을 따라감)', 'Synchronized (follows the source)'],
  Frozen: ['고정 (복사한 모양 유지)', 'Frozen (keeps the copied shape)'],
  Detached: ['분리 (링크 끊음)', 'Detached (links dropped)'],
});

/** The placement of a bound object (its own Placement, identity for objects that have none). */
const sourcePlacement = (doc, name) => {
  const o = doc.get(name);
  return o && typeOf(o.type)?.propMap?.has('Placement') ? o.props.Placement ?? IDENTITY : IDENTITY;
};

/**
 * The binder's shape from its sources: picked sub-elements or whole shapes, kept where the sources are (Relative)
 * or taken back to their own local coordinates (absolute: the source's placement undone), then moved by Offset
 * (in world axes, or with TraceSupport in the source's own axes, so it turns and moves with the source).
 */
function boundShape(o, ctx) {
  const p = o.props;
  const parts = [];
  for (const ref of p.Support ?? []) {
    if (!ref?.obj) continue;
    const src = sourcePlacement(ctx.doc, ref.obj);
    let t = p.Relative === false ? inverse(src) : IDENTITY;
    const off = p.Offset ?? IDENTITY;
    if (!isIdentity(off)) t = compose(p.TraceSupport ? compose(src, compose(off, inverse(src))) : off, t);
    for (const s of ref.subs?.length ? ctx.subShapes(ref) : [ctx.shape(ref.obj)]) parts.push(isIdentity(t) ? s : placeShape(s, t));
  }
  if (!parts.length) throw codeError('missingInput');
  let shape = null;
  const edgesOnly = parts.every((s) => ['edge', 'wire'].includes(shapeKind(s)));
  if (p.MakeFace && edgesOnly) {
    try { shape = ctx.R.makeFace(ctx.R.assembleWire(parts.flatMap((s) => (shapeKind(s) === 'wire' ? s.edges : [s])))); } catch { shape = null; }
  }
  if (!shape) shape = parts.length === 1 ? parts[0] : p.Fuse ? parts.slice(1).reduce((a, b) => a.fuse(b), parts[0]) : ctx.R.makeCompound(parts);
  return shape;
}

defineType('pd.subShapeBinder', {
  wb: 'partdesign', icon: 'pdSubShapeBinder', ko: '부분 모양 바인더', en: 'Sub-shape binder', base: 'Binder', placement: false,
  tipKo: '다른 바디·객체의 면·모서리·꼭짓점을 이 바디로 가져옵니다(합치기·면 만들기, 동기화·고정·분리, 상대·절대 배치).',
  tipEn: 'Brings faces, edges or vertices of other bodies or objects into this body (fuse, make face; synchronized, frozen or detached; relative or absolute placement).',
  view: { ShapeColor: '#e8a040', Transparency: 60 },
  props: [
    P('Support', 'linkSubList', [], L('가져올 요소', 'Support', 'Binder')),
    P('Fuse', 'bool', false, L('합치기', 'Fuse', 'Binder')),
    P('MakeFace', 'bool', true, L('닫힌 선은 면으로', 'Make face from closed wires', 'Binder')),
    P('BindMode', 'enum', 'Synchronized', L('연결 방식', 'Bind mode', 'Binder', { options: ['Synchronized', 'Frozen', 'Detached'], optionLabels: BIND_LABELS, task: true })),
    P('Relative', 'bool', true, L('상대 배치 (원본 배치 유지, 끄면 원본 좌표 그대로)', 'Relative placement (off: the source’s own coordinates)', 'Binder', { task: true })),
    P('TraceSupport', 'bool', false, L('원본 배치 따르기 (간격이 원본과 함께 움직임)', 'Trace support (the offset moves with the source)', 'Binder')),
    P('Offset', 'placement', IDENTITY, L('간격 배치', 'Offset', 'Binder')),
    P('FrozenShape', 'string', '', L('고정한 모양', 'Frozen shape', 'Binder', { hidden: true })),
  ],
  build: (o, ctx) => {
    const p = o.props;
    let shape;
    if (p.BindMode !== 'Synchronized' && p.FrozenShape) shape = shapeFromBrepText(ctx.R, p.FrozenShape);
    else {
      shape = boundShape(o, ctx);
      // Freezing keeps this copy (written into the object, not an edit); detaching also drops the links.
      if (p.BindMode !== 'Synchronized') { o.props.FrozenShape = brepText(ctx.R, shape); if (p.BindMode === 'Detached') o.props.Support = []; } else if (p.FrozenShape) o.props.FrozenShape = '';
    }
    const out = { shape, bindMode: p.BindMode };
    if (shapeKind(shape) === 'face') { try { const f = faceFrame(shape); out.frame = { ...f, yDir: vcross(f.normal, f.xDir) }; out.normal = f.normal; out.faces = () => shape.clone(); } catch { /* not planar */ } }
    return out;
  },
});

/** Copies the sources into a frozen binder again (a synchronized binder follows anyway). → false when detached. */
export function refreshBinder(doc, name) {
  const o = doc.get(name);
  if (o?.type !== 'pd.subShapeBinder' || o.props.BindMode === 'Detached') return false;
  doc.transact('pd.binderRefresh', () => { doc.setProp(name, 'FrozenShape', ''); doc.touch(name); });
  return true;
}

// ───────────────────────── split by a plane

solidFeature('pd.split', {
  icon: 'pdSplit', ko: '평면으로 자르기', en: 'Split', base: 'Split',
  tipKo: '바디의 입체를 평면(기준 평면·평평한 면)으로 잘라 한쪽이나 양쪽을 남깁니다.', tipEn: 'Cuts the body’s solid with a plane (a datum plane or a flat face) and keeps one side or both.',
  props: [
    P('Tool', 'linkSub', null, L('자를 평면', 'Cutting plane', 'Split')),
    P('Keep', 'enum', 'Front', L('남길 쪽', 'Keep', 'Split', { options: ['Front', 'Back', 'Both'], optionLabels: lab({ Front: ['앞쪽 (법선 방향)', 'Front (normal side)'], Back: ['뒤쪽', 'Back'], Both: ['양쪽 모두', 'Both'] }), task: true })),
  ],
  build: (o, ctx) => {
    const base = baseShape(ctx, o);
    if (!base) throw codeError('noBaseSolid');
    const link = o.props.Tool;
    if (!link?.obj) throw codeError('noReference');
    let plane;
    if (link.subs?.length) { const [f] = ctx.subShapes({ obj: link.obj, subs: [link.subs[0]] }); if (!f) throw codeError('badReference', link.subs[0]); plane = faceFrame(f); }
    else { const r = ctx.result(link.obj); if (!r.frame) throw codeError('badReference', link.obj); plane = r.frame; }
    const big = sizeAround(ctx, o) * 2;
    const n = vnorm(plane.normal);
    const side = (sign) => {
      const half = ctx.R.makeBox([-big, -big, 0], [big, big, big]);
      // The half space on the normal side (sign +1) or the other (−1), as a big box placed on the plane.
      const z = [0, 0, 1];
      let s = half;
      const axis = vcross(z, n); const ang = Math.acos(Math.max(-1, Math.min(1, vdot(z, n)))) * (180 / Math.PI);
      if (Math.hypot(...axis) > 1e-9) s = s.rotate(ang, [0, 0, 0], axis); else if (vdot(z, n) < 0) s = s.rotate(180, [0, 0, 0], [1, 0, 0]);
      if (sign < 0) s = s.rotate(180, [0, 0, 0], Math.abs(n[0]) < 0.9 ? vnorm(vcross(n, [1, 0, 0])) : vnorm(vcross(n, [0, 1, 0])));
      return s.translate(plane.origin);
    };
    let shape;
    if (o.props.Keep === 'Both') shape = ctx.R.makeCompound([base.clone().intersect(side(1)), base.clone().intersect(side(-1))]);
    else shape = base.clone().intersect(side(o.props.Keep === 'Back' ? -1 : 1));
    return { shape };
  },
});

// ───────────────────────── body tools

const docOf = (app) => app.doc();
const selFeature = (app) => app.selectedObjects().find((n) => isSolidFeature(docOf(app)?.get(n)?.type));

/** Makes a feature the body's tip: later features stay in the tree but the body ends here; new ones go after it. */
export function setTip(doc, name) {
  const b = bodyOf(doc, name);
  if (!b) return null;
  doc.transact('pd.setTip', () => {
    const old = doc.get(b).props.Tip;
    doc.setProp(b, 'Tip', name);
    doc.meta.activeBody = b;
    if (old && old !== name) doc.setView(old, 'Visibility', false);
    doc.setView(name, 'Visibility', true);
  });
  return b;
}

/** Takes a solid feature out of its chain (the next one builds on its base). Returns { body, next }. */
function unlink(doc, name) {
  const b = bodyOf(doc, name);
  const obj = doc.get(name);
  const next = doc.list().find((o) => o.name !== name && isSolidFeature(o.type) && o.props.BaseFeature === name);
  if (next) doc.setProp(next.name, 'BaseFeature', obj.props.BaseFeature ?? null);
  if (b && doc.get(b).props.Tip === name) doc.setProp(b, 'Tip', obj.props.BaseFeature ?? null);
  return { body: b, next: next?.name ?? null };
}

/** Moves a feature after another feature of the same body (the chain and the tree follow). */
export function moveFeatureAfter(doc, name, after) {
  const b = bodyOf(doc, name);
  if (!b || bodyOf(doc, after) !== b || name === after) return false;
  doc.transact('pd.moveFeatureAfter', () => {
    unlink(doc, name);
    const follower = doc.list().find((o) => o.name !== name && isSolidFeature(o.type) && o.props.BaseFeature === after);
    doc.setProp(name, 'BaseFeature', after);
    if (follower) doc.setProp(follower.name, 'BaseFeature', name);
    else if (doc.get(b).props.Tip === after) doc.setProp(b, 'Tip', name);
    const group = doc.get(b).props.Group.filter((n) => n !== name);
    group.splice(group.indexOf(after) + 1, 0, name);
    doc.setProp(b, 'Group', group);
  });
  return true;
}

/** Moves a feature (and the sketch it uses) to the end of another body. */
export function moveFeatureToBody(doc, name, target) {
  const from = bodyOf(doc, name);
  if (!from || from === target || doc.get(target)?.type !== 'pd.body') return false;
  doc.transact('pd.moveFeature', () => {
    unlink(doc, name);
    const inputs = (typeOf(doc.get(name).type)?.children?.(doc.get(name), doc) ?? []).filter((n) => doc.get(from).props.Group.includes(n));
    const moving = [...inputs, name];
    doc.setProp(from, 'Group', doc.get(from).props.Group.filter((n) => !moving.includes(n)));
    const t = doc.get(target);
    const tip = t.props.Tip ?? t.props.BaseFeature ?? null;
    doc.setProp(name, 'BaseFeature', tip);
    doc.setProp(target, 'Group', [...t.props.Group, ...moving]);
    doc.setProp(target, 'Tip', name);
    if (tip) doc.setView(tip, 'Visibility', false);
  });
  return true;
}

/** Puts Part Design features that belong to no body into a new body, chained in document order. Returns the body. */
export function migrate(doc) {
  const loose = doc.list().filter((o) => (isSolidFeature(o.type) || o.type === 'sketch') && !bodyOf(doc, o.name));
  if (!loose.some((o) => isSolidFeature(o.type))) return null;
  return doc.transact('pd.migrate', () => {
    const body = doc.addObject('pd.body', {});
    let prev = null;
    for (const o of loose) {
      if (isSolidFeature(o.type)) { if (!o.props.BaseFeature || !doc.get(o.props.BaseFeature)) doc.setProp(o.name, 'BaseFeature', prev); prev = o.name; doc.setView(o.name, 'Visibility', false); }
    }
    doc.setProp(body.name, 'Group', loose.map((o) => o.name));
    doc.setProp(body.name, 'Tip', prev);
    if (prev) doc.setView(prev, 'Visibility', true);
    doc.meta.activeBody = body.name;
    return body.name;
  });
}

defineCommand('pd.setTip', {
  icon: 'pdSetTip', ko: '끝 피처로 지정', en: 'Set tip', tipKo: '선택한 피처를 바디의 끝으로 정합니다. 새 피처는 그 뒤에 끼워집니다.', tipEn: 'Makes the selected feature the body’s tip; new features are inserted after it.',
  enabled: (app) => Boolean(selFeature(app)),
  run: async (app) => { const b = setTip(docOf(app), selFeature(app)); await app.recompute(); return b; },
});
defineCommand('pd.insertBefore', {
  icon: 'pdInsertBefore', ko: '앞에 끼워 넣기', en: 'Insert before', tipKo: '선택한 피처 앞을 끝으로 정해, 다음 피처가 그 앞에 들어가게 합니다.', tipEn: 'Sets the tip just before the selected feature, so the next feature goes in before it.',
  enabled: (app) => Boolean(selFeature(app) && docOf(app).get(selFeature(app)).props.BaseFeature),
  run: async (app) => { const d = docOf(app); const prev = d.get(selFeature(app)).props.BaseFeature; const b = setTip(d, prev); await app.recompute(); return b; },
});
defineCommand('pd.moveFeature', {
  icon: 'pdMoveFeature', ko: '다른 바디로 옮기기', en: 'Move object to other body', tipKo: '선택한 피처(와 그 스케치)를 다른 바디의 끝으로 옮깁니다.', tipEn: 'Moves the selected feature (and its sketch) to the end of another body.',
  enabled: (app) => Boolean(selFeature(app)) && docOf(app).ofType('pd.body').length >= 2,
  run: async (app) => {
    const d = docOf(app); const f = selFeature(app); const from = bodyOf(d, f);
    const bodies = d.ofType('pd.body').filter((b) => b.name !== from);
    const v = await app.form({ ko: '다른 바디로 옮기기', en: 'Move object to other body', icon: 'pdMoveFeature', fields: [{ key: 'body', kind: 'enum', ko: '옮길 바디', en: 'Target body', value: bodies[0].name, options: bodies.map((b) => ({ value: b.name, ko: b.label, en: b.label })) }] });
    if (!v) return false;
    const ok = moveFeatureToBody(d, f, v.body);
    await app.recompute();
    return ok;
  },
});
defineCommand('pd.moveFeatureInTree', {
  icon: 'pdMoveInTree', ko: '피처 순서 옮기기', en: 'Move feature after other feature', tipKo: '선택한 피처를 같은 바디의 다른 피처 뒤로 옮깁니다.', tipEn: 'Moves the selected feature after another feature of the same body.',
  enabled: (app) => Boolean(selFeature(app)),
  run: async (app) => {
    const d = docOf(app); const f = selFeature(app); const b = bodyOf(d, f);
    const others = d.get(b).props.Group.filter((n) => n !== f && isSolidFeature(d.get(n)?.type));
    if (!others.length) return false;
    const v = await app.form({ ko: '피처 순서 옮기기', en: 'Move feature after other feature', icon: 'pdMoveInTree', fields: [{ key: 'after', kind: 'enum', ko: '이 피처 뒤로', en: 'After', value: others.at(-1), options: others.map((n) => ({ value: n, ko: d.get(n).label, en: d.get(n).label })) }] });
    if (!v) return false;
    const ok = moveFeatureAfter(d, f, v.after);
    await app.recompute();
    return ok;
  },
});
defineCommand('pd.migrate', {
  icon: 'pdMigrate', ko: '바디로 옮기기 (이전 방식 변환)', en: 'Migrate', tipKo: '바디 밖에 있는 파트 디자인 피처를 새 바디에 차례대로 넣습니다.', tipEn: 'Puts Part Design features that are outside any body into a new body, in order.',
  enabled: (app) => Boolean(docOf(app)?.list().some((o) => isSolidFeature(o.type) && !bodyOf(docOf(app), o.name))),
  run: async (app) => { const b = migrate(docOf(app)); await app.recompute(); return b; },
});

/** Adds a profile object (gear, sprocket) to the active body and opens its task panel. */
function profileCommand(id, type) {
  const def = typeOf(type);
  defineCommand(id, {
    icon: def.icon, ko: def.ko, en: def.en, tipKo: def.tipKo, tipEn: def.tipEn,
    enabled: (app) => app.hasDoc(),
    run: async (app) => {
      let name = null;
      app.transact(id, () => { name = addFeature(app.doc(), type, {}).name; });
      await app.recompute();
      app.select([{ obj: name }]);
      app.openTask?.(name);
      return name;
    },
  });
}
profileCommand('pd.involuteGear', 'pd.involuteGear');
profileCommand('pd.sprocket', 'pd.sprocket');
profileCommand('pd.shaft', 'pd.shaft');
defineCommand('pd.subShapeBinder', {
  icon: 'pdSubShapeBinder', ko: '부분 모양 바인더', en: 'Sub-shape binder', tipKo: typeOf('pd.subShapeBinder').tipKo, tipEn: typeOf('pd.subShapeBinder').tipEn,
  enabled: (app) => app.selection().length >= 1,
  run: async (app) => {
    const by = new Map();
    for (const s of app.selection()) { const l = by.get(s.obj) ?? { obj: s.obj, subs: [] }; if (s.sub) l.subs.push(s.sub); by.set(s.obj, l); }
    let name = null;
    app.transact('pd.subShapeBinder', () => { name = addFeature(app.doc(), 'pd.subShapeBinder', { Support: [...by.values()] }).name; });
    await app.recompute();
    app.select([{ obj: name }]);
    return name;
  },
});
defineCommand('pd.split', {
  icon: 'pdSplit', ko: '평면으로 자르기', en: 'Split', tipKo: typeOf('pd.split').tipKo, tipEn: typeOf('pd.split').tipEn,
  enabled: (app) => app.hasDoc() && Boolean(activeBody(app.doc())),
  run: async (app) => {
    const face = app.selection().find((s) => /^Face\d+$/.test(s.sub ?? ''));
    const plane = app.selectedObjects().find((n) => app.result(n)?.frame);
    const tool = face ? { obj: face.obj, subs: [face.sub] } : plane ? { obj: plane, subs: [] } : null;
    let name = null;
    app.transact('pd.split', () => { name = addFeature(app.doc(), 'pd.split', { Tool: tool }).name; });
    await app.recompute();
    app.select([{ obj: name }]);
    app.openTask?.(name);
    return name;
  },
});

const selOfType = (app, type) => app.selectedObjects().filter((n) => app.doc()?.get(n)?.type === type);
defineCommand('pd.binderRefresh', {
  icon: 'pdBinderRefresh', ko: '바인더 새로 고침', en: 'Refresh binder',
  tipKo: '고른 부분 모양 바인더가 원본을 다시 복사합니다(고정 바인더도 지금 모양으로 바뀝니다. 분리된 바인더는 링크가 없어 그대로입니다).',
  tipEn: 'Copies the sources into the selected sub-shape binders again (a frozen binder takes the current shape; a detached one has no links and stays).',
  enabled: (app) => app.hasDoc() && selOfType(app, 'pd.subShapeBinder').length > 0,
  run: async (app) => {
    const done = selOfType(app, 'pd.subShapeBinder').filter((n) => refreshBinder(app.doc(), n));
    await app.recompute();
    return done;
  },
});
defineCommand('pd.shaftCharts', {
  icon: 'pdShaftCharts', ko: '축 그래프 (모멘트·처짐)', en: 'Shaft charts (moment, deflection)',
  tipKo: '고른 축의 전단력·굽힘 모멘트·처짐을 그래프로 만들어 탭에서 엽니다(축 마법사의 지지·하중).',
  tipEn: 'Makes charts of the selected shaft’s shear force, bending moment and deflection and opens them in tabs (from the shaft wizard’s supports and loads).',
  enabled: (app) => app.hasDoc() && app.doc().ofType('pd.shaft').length > 0,
  run: async (app) => {
    const doc = app.doc();
    const name = selOfType(app, 'pd.shaft')[0] ?? doc.ofType('pd.shaft').at(-1)?.name;
    if (!name) return null;
    if (!doc.results.get(name)?.shaft) await app.recompute();
    let out = null;
    app.transact('pd.shaftCharts', () => { out = shaftCharts(doc, name, app.language?.() ?? 'en'); });
    if (!out) { app.notify?.('error', app.language?.() === 'ko' ? '축 해석이 없습니다: 지지와 하중을 확인하세요.' : 'No shaft analysis: check the supports and loads.'); return null; }
    await app.recompute();
    app.openSheet?.(out.moment);
    return out;
  },
});

extendWorkbench('partdesign', {
  toolbars: [
    { id: 'pd.parityTools', ko: '파트 디자인 더보기', en: 'More Part Design', items: [{ flyout: ['pd.involuteGear', 'pd.sprocket', 'pd.shaft', 'pd.shaftCharts', 'pd.subShapeBinder', 'pd.binderRefresh', 'pd.split'], icon: 'pdInvoluteGear', ko: '기계 요소·바인더·자르기', en: 'Machine elements, binder, split' }, { flyout: ['pd.setTip', 'pd.insertBefore', 'pd.moveFeature', 'pd.moveFeatureInTree', 'pd.migrate'], icon: 'pdSetTip', ko: '바디 도구', en: 'Body tools' }] },
  ],
  menu: [
    { sub: { ko: '기계 요소', en: 'Machine elements', icon: 'pdInvoluteGear', items: ['pd.involuteGear', 'pd.sprocket', 'pd.shaft', 'pd.shaftCharts'] } },
    'pd.subShapeBinder', 'pd.binderRefresh', 'pd.split',
    { sub: { ko: '바디 도구', en: 'Body tools', icon: 'pdSetTip', items: ['pd.setTip', 'pd.insertBefore', 'pd.moveFeature', 'pd.moveFeatureInTree', 'pd.migrate'] } },
  ],
});

export const PARTDESIGN_PARITY_LOADED = true;
