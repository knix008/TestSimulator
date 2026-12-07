// More FEM object types: contact and tie between bodies, springs, the initial temperature, a body heat source, a
// rotating body (centrifugal load), a load per length on beams, section forces, a rotated or cylindrical
// displacement, a plane that stays plane, electric potentials, charges and currents, flow inlets, outlets and walls,
// a fluid, a current density (2D magnetostatics), beam sections, shell thicknesses, a 2D mesh of a planar face, mesh
// refinement regions and named mesh groups. gatherStudy (fem-solve.js) reads their properties.
import { defineType, P } from '../core/types.js';
import { codeError } from '../core/document.js';
import { L, SUPPRESSED, constraintType, arrow, label, square, add3, unit, perp, cross } from './fem-types.js';
import { formatValue } from './fem-results.js';
import { beamSection } from '../cad/fem/structure.js';

const tick = (a, s, color, k = 1) => ({ points: [a.point, add3(a.point, a.normal, k * s)], color, width: 2 });
const zigzag = (a, s, color) => {
  const t = perp(a.normal), pts = [a.point];
  for (let i = 1; i <= 6; i++) pts.push(add3(add3(a.point, a.normal, (i / 7) * 1.4 * s), t, i % 2 ? 0.2 * s : -0.2 * s));
  pts.push(add3(a.point, a.normal, 1.4 * s));
  return { points: pts, color, width: 2 };
};
const circle = (c, n, r, color) => {
  const p = perp(n), q = cross(n, p), pts = [];
  for (let i = 0; i <= 24; i++) { const t = (i / 24) * 2 * Math.PI; pts.push(add3(add3(c, p, r * Math.cos(t)), q, r * Math.sin(t))); }
  return { points: pts, color, width: 2 };
};

// ───────────────────────── contact, tie, spring

constraintType('fem.contact', {
  icon: 'femContact', ko: '접촉', en: 'Contact', base: 'ConstraintContact',
  refKo: '두 몸체의 맞닿는 면', refEn: 'Facing faces of two bodies',
  props: [P('Friction', 'float', 0, L('마찰 계수 (0 = 미끄러짐)', 'Friction coefficient (0 = frictionless)', 'Contact', { min: 0, max: 2 }))],
  glyph: (a, s) => ({ lines: [tick(a, s, '#8a3fc0', 0.6), square(add3(a.point, a.normal, 0.6 * s), a.normal, 0.8 * s, '#8a3fc0')] }),
});

constraintType('fem.tie', {
  icon: 'femTie', ko: '묶음 (타이)', en: 'Tie', base: 'ConstraintTie',
  refKo: '두 몸체의 맞닿는 면', refEn: 'Facing faces of two bodies',
  glyph: (a, s) => ({ lines: [tick(a, s, '#4a6a20', 0.8), circle(add3(a.point, a.normal, 0.8 * s), a.normal, 0.25 * s, '#4a6a20')] }),
});

constraintType('fem.spring', {
  icon: 'femSpring', ko: '탄성 지지 (스프링)', en: 'Spring', base: 'ConstraintSpring',
  props: [P('Stiffness', 'float', 10, L('면 강성 (N/mm³)', 'Stiffness per area (N/mm³)', 'Spring', { min: 0 }))],
  glyph: (a, s, p) => ({ lines: [zigzag(a, s, '#3070b0')], labels: [label(add3(a.point, a.normal, 1.7 * s), `k ${formatValue(p.Stiffness)}`, s, a.normal, '#3070b0')] }),
});

// ───────────────────────── thermal

defineType('fem.initialTemperature', {
  wb: 'fem', icon: 'femInitialTemperature', ko: '초기 온도', en: 'Initial temperature', base: 'ConstraintInitialTemperature', kind: 'data', placement: false,
  props: [P('Temperature', 'float', 20, L('초기·기준 온도 (°C)', 'Initial and reference temperature (°C)', 'Temperature', { task: true })), SUPPRESSED],
  build: () => ({}),
});

defineType('fem.bodyHeatSource', {
  wb: 'fem', icon: 'femBodyHeatSource', ko: '몸체 발열', en: 'Body heat source', base: 'ConstraintBodyHeatSource', kind: 'data', placement: false,
  props: [
    P('Power', 'float', 10, L('발열량 (W, 몸체 전체)', 'Heat generated (W, whole body)', 'Heat source', { task: true })),
    P('References', 'linkList', [], L('몸체 (비우면 전부)', 'Bodies (empty: all)', 'Heat source', { task: true })),
    SUPPRESSED,
  ],
  build: () => ({}),
});

// ───────────────────────── loads

defineType('fem.centrif', {
  wb: 'fem', icon: 'femCentrif', ko: '회전 (원심력)', en: 'Centrifugal load', base: 'ConstraintCentrif', kind: 'annotation', placement: false, children: () => [],
  props: [
    P('Speed', 'float', 3000, L('회전 속도 (rpm)', 'Speed (rpm)', 'Rotation', { task: true })),
    P('AxisPoint', 'vector', [0, 0, 0], L('회전축 위 점', 'Point on the axis', 'Rotation', { task: true })),
    P('AxisDirection', 'vector', [0, 0, 1], L('회전축 방향', 'Axis direction', 'Rotation', { task: true })),
    SUPPRESSED,
  ],
  build: (o) => {
    const c = o.props.AxisPoint.map(Number), d = unit(o.props.AxisDirection.map(Number)), s = 10;
    return { lines: [{ points: [add3(c, d, -2 * s), add3(c, d, 2 * s)], color: '#b05a10', width: 2 }, circle(add3(c, d, 1.5 * s), d, 0.6 * s, '#b05a10'), ...arrow(add3(c, d, 2 * s), add3(c, d, 2.6 * s), '#b05a10', s)], labels: [label(add3(c, d, 2.8 * s), `${formatValue(o.props.Speed)} rpm`, s, perp(d), '#b05a10')] };
  },
});

constraintType('fem.lineLoad', {
  icon: 'femLineLoad', ko: '분포 하중 (보)', en: 'Load per length (beams)', base: 'ConstraintLineLoad', refKo: '보 모서리', refEn: 'Beam edges',
  props: [P('Load', 'float', 1, L('하중 (N/mm)', 'Load (N/mm)', 'Load')), P('Direction', 'vector', [0, 0, -1], L('방향', 'Direction', 'Load'))],
  glyph: (a, s, p) => {
    const d = unit(p.Direction.map(Number)), t = perp(a.normal);
    const lines = [];
    for (const k of [-1, 0, 1]) { const q = add3(a.point, t, 0.8 * k * s); lines.push(...arrow(add3(q, d, -1.5 * s), q, '#c03050', 0.7 * s)); }
    return { lines, labels: [label(add3(a.point, d, -1.8 * s), `${formatValue(p.Load)} N/mm`, s, a.normal, '#c03050')] };
  },
});

constraintType('fem.sectionPrint', {
  icon: 'femSectionPrint', ko: '단면 힘 출력', en: 'Section forces', base: 'ConstraintSectionPrint',
  glyph: (a, s) => ({ lines: [square(a.point, a.normal, 1.6 * s, '#506070'), ...arrow(a.point, add3(a.point, a.normal, s), '#506070', 0.6 * s)] }),
});

// ───────────────────────── displacement in a local frame, plane rotation

constraintType('fem.transform', {
  icon: 'femTransform', ko: '좌표계 변위 구속', en: 'Local coordinate constraint', base: 'ConstraintTransform',
  props: [
    P('TransformType', 'enum', 'Cylindrical', L('좌표계', 'Coordinate system', 'Transform', { options: ['Rectangular', 'Cylindrical'] })),
    P('Fix1', 'bool', true, L('첫째 방향 지정 (X′ 또는 반지름)', 'Set first direction (X′ or radial)', 'Transform')), P('Value1', 'length', 0, L('첫째 방향 변위', 'First direction displacement', 'Transform')),
    P('Fix2', 'bool', false, L('둘째 방향 지정 (Y′ 또는 원주)', 'Set second direction (Y′ or circumferential)', 'Transform')), P('Value2', 'length', 0, L('둘째 방향 변위', 'Second direction displacement', 'Transform')),
    P('Fix3', 'bool', false, L('셋째 방향 지정 (Z′ 또는 축)', 'Set third direction (Z′ or axial)', 'Transform')), P('Value3', 'length', 0, L('셋째 방향 변위', 'Third direction displacement', 'Transform')),
    P('RotationX', 'angle', 0, L('X 축 회전 (직교 좌표계)', 'Rotation about X (rectangular)', 'Transform')),
    P('RotationY', 'angle', 0, L('Y 축 회전', 'Rotation about Y', 'Transform')),
    P('RotationZ', 'angle', 0, L('Z 축 회전', 'Rotation about Z', 'Transform')),
  ],
  glyph: (a, s, p) => ({ lines: p.TransformType === 'Cylindrical' ? [tick(a, s, '#2080a0'), circle(add3(a.point, a.normal, s), a.normal, 0.4 * s, '#2080a0')] : [tick(a, s, '#2080a0'), ...arrow(add3(a.point, a.normal, s), add3(add3(a.point, a.normal, s), perp(a.normal), 0.7 * s), '#2080a0', 0.5 * s)] }),
});

constraintType('fem.planeRotation', {
  icon: 'femPlaneRotation', ko: '평면 유지', en: 'Plane rotation', base: 'ConstraintPlaneRotation',
  glyph: (a, s) => ({ lines: [square(add3(a.point, a.normal, 0.3 * s), a.normal, 1.8 * s, '#706020'), circle(add3(a.point, a.normal, 0.3 * s), a.normal, 0.5 * s, '#706020')] }),
});

// ───────────────────────── electric

constraintType('fem.electricPotential', {
  icon: 'femElectricPotential', ko: '전위 (전극)', en: 'Electric potential', base: 'ConstraintElectrostaticPotential',
  refKo: '면 (2D: 모서리)', refEn: 'Faces (2D: edges)',
  props: [P('Potential', 'float', 1, L('전위 (V)', 'Potential (V)', 'Electric'))],
  glyph: (a, s, p) => ({ lines: [tick(a, s, '#d0a000'), { points: [add3(add3(a.point, a.normal, s), perp(a.normal), -0.4 * s), add3(add3(a.point, a.normal, s), perp(a.normal), 0.4 * s)], color: '#d0a000', width: 3 }], labels: [label(add3(a.point, a.normal, 1.3 * s), `${formatValue(p.Potential)} V`, s, a.normal, '#d0a000')] }),
});

constraintType('fem.electricCharge', {
  icon: 'femElectricCharge', ko: '전하', en: 'Electric charge', base: 'ConstraintElectricChargeDensity',
  props: [P('Charge', 'float', 1e-12, L('전하 (C, 면 전체)', 'Charge (C, all faces)', 'Electric'))],
  glyph: (a, s, p) => ({ lines: [circle(add3(a.point, a.normal, 0.6 * s), a.normal, 0.35 * s, '#c07000')], labels: [label(add3(a.point, a.normal, 1.2 * s), `${formatValue(p.Charge)} C`, s, a.normal, '#c07000')] }),
});

constraintType('fem.currentSource', {
  icon: 'femCurrentSource', ko: '전류 주입', en: 'Current source', base: 'ConstraintCurrentSource',
  props: [P('Current', 'float', 1, L('들어오는 전류 (A, 면 전체)', 'Current in (A, all faces)', 'Electric'))],
  glyph: (a, s, p) => ({ lines: arrow(add3(a.point, a.normal, 1.6 * s), a.point, '#a06000', s), labels: [label(add3(a.point, a.normal, 1.8 * s), `${formatValue(p.Current)} A`, s, a.normal, '#a06000')] }),
});

defineType('fem.currentDensity', {
  wb: 'fem', icon: 'femCurrentDensity', ko: '전류 밀도 (2D 자기장)', en: 'Current density (2D magnetic)', base: 'ConstraintCurrentDensity', kind: 'data', placement: false,
  props: [P('CurrentDensity', 'float', 1, L('면에 수직인 전류 밀도 (A/mm²)', 'Current density normal to the face (A/mm²)', 'Magnetic', { task: true })), SUPPRESSED],
  build: () => ({}),
});

// 2D magnetostatics: the vector potential A_z on boundary edges (0: flux does not cross them) and regions of the
// face with their own current density, permeability or permanent magnetisation (a conductor, an iron core, a
// magnet). A region is a face (of any object) lying in the plane of the meshed face; its outline becomes mesh edges.
constraintType('fem.magneticPotential', {
  icon: 'femMagneticPotential', ko: '자기 벡터 퍼텐셜', en: 'Magnetic vector potential', base: 'ConstraintMagneticPotential',
  refKo: '모서리 (2D 면의 경계)', refEn: 'Edges (boundary of the 2D face)',
  props: [P('Potential', 'float', 0, L('벡터 퍼텐셜 A_z (Wb/m)', 'Vector potential A_z (Wb/m)', 'Magnetic'))],
  glyph: (a, s, p) => ({ lines: [tick(a, s, '#7040c0'), circle(add3(a.point, a.normal, s), a.normal, 0.3 * s, '#7040c0')], labels: [label(add3(a.point, a.normal, 1.5 * s), `A ${formatValue(p.Potential)}`, s, a.normal, '#7040c0')] }),
});

constraintType('fem.magneticRegion', {
  icon: 'femMagneticRegion', ko: '자기 영역 (전류·자석)', en: 'Magnetic region (current, magnet)', base: 'ConstraintMagneticRegion',
  refKo: '영역 면 (2D 면과 같은 평면)', refEn: 'Region faces (in the plane of the 2D face)',
  props: [
    P('CurrentDensity', 'float', 0, L('면에 수직인 전류 밀도 (A/mm²)', 'Current density normal to the face (A/mm²)', 'Magnetic')),
    P('RelativePermeability', 'float', 1, L('비투자율', 'Relative permeability', 'Magnetic', { min: 1e-6 })),
    P('Coercivity', 'float', 0, L('보자력 (영구 자석, kA/m)', 'Coercivity (permanent magnet, kA/m)', 'Magnetic', { min: 0 })),
    P('MagnetizationDirection', 'vector', [1, 0, 0], L('자화 방향', 'Magnetisation direction', 'Magnetic')),
  ],
  glyph: (a, s, p) => {
    const lines = [circle(add3(a.point, a.normal, 0.2 * s), a.normal, 0.5 * s, '#b03070')];
    if (Number(p.Coercivity) > 0) {
      const d = p.MagnetizationDirection ?? [1, 0, 0], dn = d[0] * a.normal[0] + d[1] * a.normal[1] + d[2] * a.normal[2];
      const t = [d[0] - dn * a.normal[0], d[1] - dn * a.normal[1], d[2] - dn * a.normal[2]];
      if (Math.hypot(...t) > 1e-9) { const c = add3(a.point, a.normal, 0.2 * s); lines.push(...arrow(add3(c, unit(t), -0.6 * s), add3(c, unit(t), 0.6 * s), '#b03070', 0.6 * s)); }
    }
    return { lines, labels: Number(p.CurrentDensity) ? [label(add3(a.point, a.normal, 1.1 * s), `${formatValue(p.CurrentDensity)} A/mm²`, s, a.normal, '#b03070')] : [] };
  },
});

// ───────────────────────── flow

constraintType('fem.flowVelocity', {
  icon: 'femFlowVelocity', ko: '유입 속도', en: 'Flow velocity', base: 'ConstraintFlowVelocity',
  refKo: '면 (2D: 모서리)', refEn: 'Faces (2D: edges)',
  props: [
    P('FixX', 'bool', true, L('X 지정', 'Set X', 'Velocity')), P('VelocityX', 'float', 0, L('X 속도 (mm/s)', 'Velocity X (mm/s)', 'Velocity')),
    P('FixY', 'bool', true, L('Y 지정', 'Set Y', 'Velocity')), P('VelocityY', 'float', 0, L('Y 속도 (mm/s)', 'Velocity Y (mm/s)', 'Velocity')),
    P('FixZ', 'bool', true, L('Z 지정', 'Set Z', 'Velocity')), P('VelocityZ', 'float', 10, L('Z 속도 (mm/s)', 'Velocity Z (mm/s)', 'Velocity')),
  ],
  glyph: (a, s, p) => {
    const v = [p.FixX ? p.VelocityX : 0, p.FixY ? p.VelocityY : 0, p.FixZ ? p.VelocityZ : 0].map(Number);
    const d = Math.hypot(...v) > 0 ? unit(v) : a.normal;
    return { lines: [...arrow(a.point, add3(a.point, d, 1.5 * s), '#1a7ac0', s), ...arrow(add3(a.point, perp(a.normal), 0.5 * s), add3(add3(a.point, perp(a.normal), 0.5 * s), d, 1.2 * s), '#1a7ac0', 0.8 * s)] };
  },
});

constraintType('fem.flowPressure', {
  icon: 'femFlowPressure', ko: '유동 압력 (출구)', en: 'Flow pressure (outlet)', base: 'ConstraintFlowPressure',
  refKo: '면 (2D: 모서리)', refEn: 'Faces (2D: edges)',
  props: [P('Pressure', 'float', 0, L('압력 (Pa)', 'Pressure (Pa)', 'Flow'))],
  glyph: (a, s, p) => ({ lines: [square(a.point, a.normal, 1.2 * s, '#1a9aa0'), tick(a, s, '#1a9aa0')], labels: [label(add3(a.point, a.normal, 1.2 * s), `${formatValue(p.Pressure)} Pa`, s, a.normal, '#1a9aa0')] }),
});

constraintType('fem.flowWall', {
  icon: 'femFlowWall', ko: '벽 (미끄럼 없음)', en: 'No-slip wall', base: 'ConstraintFlowWall',
  refKo: '면 (2D: 모서리)', refEn: 'Faces (2D: edges)',
  glyph: (a, s) => { const t = perp(a.normal); const lines = [{ points: [add3(a.point, t, -0.8 * s), add3(a.point, t, 0.8 * s)], color: '#405060', width: 3 }]; for (const k of [-0.6, 0, 0.6]) lines.push({ points: [add3(a.point, t, k * s), add3(add3(a.point, t, (k - 0.3) * s), a.normal, 0.4 * s)], color: '#405060', width: 1 }); return { lines }; },
});

defineType('fem.fluid', {
  wb: 'fem', icon: 'femFluid', ko: '유체', en: 'Fluid', base: 'FluidMaterial', kind: 'data', placement: false,
  props: [
    P('Viscosity', 'float', 1e-3, L('점성 계수 (Pa·s)', 'Viscosity (Pa·s)', 'Fluid', { min: 1e-12, task: true })),
    P('Density', 'float', 1000, L('밀도 (kg/m³)', 'Density (kg/m³)', 'Fluid', { min: 0, task: true })),
  ],
  build: () => ({}),
});

// ───────────────────────── beams, shells, 2D

export const SECTION_TYPES = ['Rectangle', 'Circle', 'Pipe', 'I'];

defineType('fem.beamSection', {
  wb: 'fem', icon: 'femBeamSection', ko: '보 단면', en: 'Beam section', base: 'ElementGeometry1D', kind: 'annotation', placement: false, children: () => [],
  props: [
    P('References', 'linkSubList', [], L('보 모서리 (또는 선 객체 전체)', 'Beam edges (or whole wire objects)', 'Beam', { task: true })),
    P('SectionType', 'enum', 'Rectangle', L('단면 모양', 'Section shape', 'Beam', { options: SECTION_TYPES, task: true })),
    P('Width', 'length', 10, L('폭', 'Width', 'Section', { min: 1e-6, task: true })),
    P('Height', 'length', 10, L('높이', 'Height', 'Section', { min: 1e-6, task: true })),
    P('Diameter', 'length', 10, L('지름', 'Diameter', 'Section', { min: 1e-6, task: true })),
    P('WallThickness', 'length', 1, L('관 두께', 'Wall thickness', 'Section', { min: 1e-6 })),
    P('WebThickness', 'length', 1, L('I형 웨브 두께', 'I web thickness', 'Section', { min: 1e-6 })),
    P('FlangeThickness', 'length', 1, L('I형 플랜지 두께', 'I flange thickness', 'Section', { min: 1e-6 })),
    P('Orientation', 'vector', [0, 0, 0], L('단면 높이 방향 (0 = 자동)', 'Section height direction (0 = automatic)', 'Section')),
    P('ElementSize', 'length', 0, L('요소 길이 (0 = 자동)', 'Element length (0 = automatic)', 'Beam', { min: 0 })),
    P('Info', 'string', '', L('단면 성질', 'Section properties', 'Section', { readOnly: true })),
  ],
  build: (o, ctx) => {
    const p = o.props;
    let sec;
    try { sec = beamSection(p.SectionType, { width: p.Width, height: p.Height, diameter: p.Diameter, thickness: p.WallThickness, webThickness: p.WebThickness, flangeThickness: p.FlangeThickness }); } catch (e) { throw codeError('fem.badSection', String(e?.message ?? e)); }
    const lines = [];
    for (const r of p.References ?? []) {
      if (!ctx.has(r.obj)) continue;
      const shape = ctx.result(r.obj).shape;
      const edges = r.subs?.length ? r.subs.map((s) => /^Edge(\d+)$/.exec(s)).filter(Boolean).map((m) => shape?.edges?.[Number(m[1]) - 1]).filter(Boolean) : shape?.edges ?? [];
      for (const e of edges) {
        try {
          const pts = []; for (let i = 0; i <= 8; i++) { const q = e.pointAt(i / 8); pts.push([q.x, q.y, q.z]); }
          lines.push({ points: pts, color: '#3a7a3a', width: 5 });
        } catch { /* an edge the kernel cannot evaluate */ }
      }
    }
    return { lines, info: { A: sec.A, Iy: sec.Iy, Iz: sec.Iz, J: sec.J } };
  },
});

defineType('fem.shellThickness', {
  wb: 'fem', icon: 'femShellThickness', ko: '셸 두께', en: 'Shell thickness', base: 'ElementGeometry2D', kind: 'data', placement: false,
  props: [
    P('References', 'linkSubList', [], L('얇은 판의 면', 'Faces of the thin wall', 'Shell', { task: true })),
    P('Thickness', 'length', 2, L('두께', 'Thickness', 'Shell', { min: 1e-6, task: true })),
    P('ElementSize', 'length', 0, L('요소 크기 (0 = 자동)', 'Element size (0 = automatic)', 'Shell', { min: 0 })),
  ],
  build: () => ({}),
});

export const PLANE_MODES = ['Plane stress', 'Plane strain', 'Axisymmetric'];

defineType('fem.mesh2d', {
  wb: 'fem', icon: 'femMesh2d', ko: '2D 메시 (평면 면)', en: '2D mesh (planar face)', base: 'FEMMesh2D', kind: 'data', placement: false,
  props: [
    P('Source', 'linkSub', null, L('평면 면', 'Planar face', 'Mesh', { task: true })),
    P('Mode', 'enum', 'Plane stress', L('2D 모델', '2D model', 'Mesh', { options: PLANE_MODES, task: true })),
    P('Thickness', 'length', 1, L('두께 (평면 응력)', 'Thickness (plane stress)', 'Mesh', { min: 1e-6, task: true })),
    P('ElementSize', 'length', 0, L('요소 크기 (0 = 자동)', 'Element size (0 = automatic)', 'Mesh', { min: 0, task: true })),
    P('SecondOrder', 'bool', true, L('2차 요소 (6절점)', 'Second order (6 nodes)', 'Mesh')),
    P('Recombine', 'bool', false, L('사각형으로 묶기 (삼각형마다 3개, 해석은 반으로 나눠서)', 'Recombine into quadrilaterals (3 per triangle; solved split in halves)', 'Mesh')),
  ],
  build: () => ({}),
});

// ───────────────────────── mesh regions and groups

defineType('fem.meshRegion', {
  wb: 'fem', icon: 'femMeshRegion', ko: '메시 세분 영역', en: 'Mesh refinement', base: 'MeshRegion', kind: 'annotation', placement: false, children: () => [],
  props: [
    P('References', 'linkSubList', [], L('면·모서리·꼭짓점', 'Faces, edges and vertices', 'Region', { task: true })),
    P('Size', 'length', 1, L('요소 크기', 'Element size', 'Region', { min: 1e-6, task: true })),
    P('Mesh', 'link', null, L('적용할 메시 (비우면 전부)', 'Mesh (empty: all)', 'Region', { linkTypes: ['fem.mesh'] })),
    P('UseBox', 'bool', false, L('상자 영역 사용', 'Use a box', 'Box')),
    P('BoxMin', 'vector', [0, 0, 0], L('상자 최소 모서리', 'Box min corner', 'Box')),
    P('BoxMax', 'vector', [10, 10, 10], L('상자 최대 모서리', 'Box max corner', 'Box')),
    SUPPRESSED,
  ],
  build: (o) => {
    if (!o.props.UseBox) return {};
    const a = o.props.BoxMin.map(Number), b = o.props.BoxMax.map(Number), c = '#3aa060';
    const V = (i) => [i & 1 ? b[0] : a[0], i & 2 ? b[1] : a[1], i & 4 ? b[2] : a[2]];
    const lines = [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]].map(([i, j]) => ({ points: [V(i), V(j)], color: c, width: 1 }));
    return { lines };
  },
});

defineType('fem.meshGroup', {
  wb: 'fem', icon: 'femMeshGroup', ko: '메시 그룹', en: 'Mesh group', base: 'MeshGroup', kind: 'data', placement: false,
  props: [
    P('References', 'linkSubList', [], L('면 (내보내기에 이름 붙은 그룹)', 'Faces (a named group in exports)', 'Group', { task: true })),
    P('GroupName', 'string', '', L('그룹 이름 (비우면 객체 이름)', 'Group name (empty: the object label)', 'Group', { task: true })),
  ],
  build: () => ({}),
});
