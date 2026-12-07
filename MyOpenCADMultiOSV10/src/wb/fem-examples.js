// FEM examples (the examples browser of fem-gaps.js): small, complete analyses built by code into a new document —
// every analysis type the workbench solves, the machine-element loads, nonlinear and reinforced materials, a pipe
// network, node and element sets, an external solver deck and a post-processing pipeline. Each builds its shapes,
// the analysis and its conditions; the browser solves it when asked.
import { makeAnalysis, addMember, membersOf } from './fem.js';

const add = (doc, type, props = {}, label = undefined) => doc.addObject(type, { label, props }).name;
const at = (x, y, z, axis = [0, 0, 1], angle = 0) => ({ base: [x, y, z], axis, angle });

async function build(doc, R) {
  const r = await doc.recompute({ kernel: () => R });
  if (r?.errors?.length) throw new Error(`example build: ${JSON.stringify(r.errors)}`);
  return r;
}

const facesOf = (doc, name) => doc.results.get(name)?.shape?.faces ?? [];
const normalOf = (f) => { try { return f.normalAt(f.center).toTuple(); } catch { return [0, 0, 0]; } };
const boundsOf = (f) => { try { return f.boundingBox.bounds; } catch { return [[0, 0, 0], [0, 0, 0]]; } };
/** The faces (Face1 …) of a built object that pass `test`. */
function faces(doc, name, test) {
  const out = [];
  facesOf(doc, name).forEach((f, i) => { if (test(f)) out.push(`Face${i + 1}`); });
  if (!out.length) throw new Error(`${name}: no such face`);
  return out;
}
/** The planar face whose outward normal is closest to `dir`. */
const side = (doc, name, dir) => {
  let best = -1, bi = 0;
  facesOf(doc, name).forEach((f, i) => { const n = normalOf(f), d = n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2]; if (f.geomType === 'PLANE' && d > best) { best = d; bi = i; } });
  return [`Face${bi + 1}`];
};
/** Cylindrical faces of a radius (± 1 %). */
const cylinders = (doc, name, radius) => faces(doc, name, (f) => {
  if (f.geomType !== 'CYLINDRE' && f.geomType !== 'CYLINDER') return false;
  const [lo, hi] = boundsOf(f), w = Math.max(hi[0] - lo[0], hi[1] - lo[1]);
  return Math.abs(w - 2 * radius) <= 0.02 * radius + 1e-6;
});
const ref = (obj, subs) => [{ obj, subs }];

function setup(doc, shapes, solver, { size = 0, material = null } = {}) {
  const a = makeAnalysis(doc, { shapes, solver });
  const M = membersOf(doc, a);
  if (material && M.materials[0]) for (const [k, v] of Object.entries(material)) doc.setProp(M.materials[0].name, k, v);
  if (size > 0) for (const m of M.meshes) doc.setProp(m.name, 'ElementSize', size);
  return a;
}
const steel = { Source: 'Library', Library: 'steel-1020' };

/** id, icon, ko [title, description], en [title, description], build(doc, R, ko) → analysis name. */
export const FEM_EXAMPLES = [
  {
    id: 'plate-hole', icon: 'femSolverStatic', ko: ['구멍 뚫린 판 인장', '가운데 구멍이 있는 강판을 당겨 구멍 둘레의 응력 집중을 봅니다.'], en: ['Plate with a hole in tension', 'A steel plate with a central hole pulled apart: the stress concentration round the hole.'],
    async build(doc, R, ko) {
      const plate = add(doc, 'part.box', { Length: 100, Width: 40, Height: 5 }), hole = add(doc, 'part.cylinder', { Radius: 8, Height: 5, Placement: at(50, 20, 0) });
      const part = add(doc, 'part.cut', { Base: plate, Tool: hole }, ko ? '구멍 판' : 'Plate with hole');
      await build(doc, R);
      const a = setup(doc, [part], 'Static', { size: 3, material: steel });
      addMember(doc, a, 'fem.fixed', { References: ref(part, side(doc, part, [-1, 0, 0])) });
      addMember(doc, a, 'fem.force', { References: ref(part, side(doc, part, [1, 0, 0])), Force: 4000, Direction: [1, 0, 0] });
      return a;
    },
  },
  {
    id: 'beam-modes', icon: 'femSolverFrequency', ko: ['외팔보 고유 진동', '한쪽 끝을 고정한 보의 첫 네 모드와 고유 진동수입니다.'], en: ['Cantilever modes', 'The first four modes and natural frequencies of a beam fixed at one end.'],
    async build(doc, R) {
      const beam = add(doc, 'part.box', { Length: 200, Width: 20, Height: 10 });
      await build(doc, R);
      const a = setup(doc, [beam], 'Frequency', { size: 6, material: steel });
      addMember(doc, a, 'fem.fixed', { References: ref(beam, side(doc, beam, [-1, 0, 0])) });
      return a;
    },
  },
  {
    id: 'column-buckling', icon: 'femSolverBuckling', ko: ['기둥 좌굴', '아래를 고정하고 위를 누르는 가는 기둥의 좌굴 하중 배수입니다.'], en: ['Column buckling', 'A slender column fixed at the base and pressed on top: the buckling load factor.'],
    async build(doc, R) {
      const col = add(doc, 'part.box', { Length: 10, Width: 10, Height: 200 });
      await build(doc, R);
      const a = setup(doc, [col], 'Buckling', { size: 4, material: steel });
      addMember(doc, a, 'fem.fixed', { References: ref(col, side(doc, col, [0, 0, -1])) });
      addMember(doc, a, 'fem.force', { References: ref(col, side(doc, col, [0, 0, 1])), Force: 1000, Direction: [0, 0, -1] });
      return a;
    },
  },
  {
    id: 'block-conduction', icon: 'femSolverThermal', ko: ['판의 열전도와 대류', '아래 100 °C, 위는 공기(25 W/m²K, 20 °C)로 식는 알루미늄 판입니다.'], en: ['Conduction and convection', 'An aluminium plate at 100 °C underneath, cooled by air on top (25 W/m²K, 20 °C).'],
    async build(doc, R) {
      const b = add(doc, 'part.box', { Length: 50, Width: 50, Height: 10 });
      await build(doc, R);
      const a = setup(doc, [b], 'Thermal', { size: 5, material: { Source: 'Library', Library: 'al-6061' } });
      addMember(doc, a, 'fem.temperature', { References: ref(b, side(doc, b, [0, 0, -1])), Temperature: 100 });
      addMember(doc, a, 'fem.convection', { References: ref(b, side(doc, b, [0, 0, 1])), FilmCoefficient: 25, AmbientTemperature: 20 });
      return a;
    },
  },
  {
    id: 'transient-heating', icon: 'femSolverTransient', ko: ['한쪽 끝 가열 (과도)', '20 °C 막대의 한쪽 끝을 200 °C로 올렸을 때 시간에 따른 온도입니다.'], en: ['Heating one end (transient)', 'A bar at 20 °C with one end raised to 200 °C: the temperatures over time.'],
    async build(doc, R) {
      const b = add(doc, 'part.box', { Length: 100, Width: 10, Height: 10 });
      await build(doc, R);
      const a = setup(doc, [b], 'Transient thermal', { size: 5, material: steel });
      const s = membersOf(doc, a).solvers[0].name;
      doc.setProp(s, 'Duration', 120); doc.setProp(s, 'TimeSteps', 24);
      addMember(doc, a, 'fem.initialTemperature', { Temperature: 20 });
      addMember(doc, a, 'fem.temperature', { References: ref(b, side(doc, b, [-1, 0, 0])), Temperature: 200 });
      return a;
    },
  },
  {
    id: 'thermal-stress', icon: 'femSolverThermoMech', ko: ['열응력', '한쪽을 고정한 강철 블록을 120 °C로 데웠을 때의 열팽창 응력입니다.'], en: ['Thermal stress', 'A steel block fixed on one side and heated to 120 °C: the thermal expansion stress.'],
    async build(doc, R) {
      const b = add(doc, 'part.box', { Length: 60, Width: 20, Height: 20 });
      await build(doc, R);
      const a = setup(doc, [b], 'Thermo-mechanical', { size: 5, material: steel });
      addMember(doc, a, 'fem.fixed', { References: ref(b, side(doc, b, [-1, 0, 0])) });
      addMember(doc, a, 'fem.initialTemperature', { Temperature: 20 });
      addMember(doc, a, 'fem.temperature', { References: ref(b, side(doc, b, [1, 0, 0])), Temperature: 120 });
      return a;
    },
  },
  {
    id: 'plastic-bar', icon: 'femMaterialNonlinear', ko: ['다중 선형 소성 막대', '응력-소성 변형률 곡선(다중 선형)을 가진 막대를 항복 너머까지 당깁니다.'], en: ['Multilinear plastic bar', 'A bar with a stress – plastic strain curve (multilinear) pulled past yield.'],
    async build(doc, R) {
      const b = add(doc, 'part.box', { Length: 100, Width: 10, Height: 10 });
      await build(doc, R);
      const a = setup(doc, [b], 'Nonlinear', { size: 5, material: { Source: 'Custom', YoungsModulus: 200000, PoissonRatio: 0.3, YieldStrength: 250 } });
      const base = membersOf(doc, a).materials[0].name;
      addMember(doc, a, 'fem.materialNonlinear', { LinkedMaterial: base, Model: 'Multilinear', YieldPoints: '250, 0\n300, 0.01\n330, 0.05' });
      addMember(doc, a, 'fem.fixed', { References: ref(b, side(doc, b, [-1, 0, 0])) });
      addMember(doc, a, 'fem.force', { References: ref(b, side(doc, b, [1, 0, 0])), Force: 29000, Direction: [1, 0, 0] });
      return a;
    },
  },
  {
    id: 'rubber-block', icon: 'femSolverDeformation', ko: ['고무 블록 압축 (초탄성)', '네오-후크 고무 블록을 위에서 눌러 큰 변형을 봅니다.'], en: ['Rubber block in compression (hyperelastic)', 'A neo-Hookean rubber block pressed from above: large deformation.'],
    async build(doc, R) {
      const b = add(doc, 'part.box', { Length: 30, Width: 30, Height: 20 });
      await build(doc, R);
      const a = setup(doc, [b], 'Nonlinear', { size: 5, material: { Source: 'Library', Library: 'rubber' } });
      addMember(doc, a, 'fem.materialNonlinear', { LinkedMaterial: membersOf(doc, a).materials[0].name, Model: 'Neo-Hookean' });
      addMember(doc, a, 'fem.fixed', { References: ref(b, side(doc, b, [0, 0, -1])) });
      addMember(doc, a, 'fem.pressure', { References: ref(b, side(doc, b, [0, 0, 1])), Pressure: 0.3 });
      return a;
    },
  },
  {
    id: 'harmonic-beam', icon: 'femSolverHarmonic', ko: ['보의 조화 응답', '끝에 흔드는 힘을 받는 외팔보의 진동수별 진폭과 공진입니다.'], en: ['Harmonic response of a beam', 'A cantilever shaken at its tip: the amplitude over frequency and its resonances.'],
    async build(doc, R) {
      const b = add(doc, 'part.box', { Length: 150, Width: 15, Height: 8 });
      await build(doc, R);
      const a = setup(doc, [b], 'Harmonic', { size: 6, material: steel });
      addMember(doc, a, 'fem.fixed', { References: ref(b, side(doc, b, [-1, 0, 0])) });
      addMember(doc, a, 'fem.force', { References: ref(b, side(doc, b, [1, 0, 0])), Force: 10, Direction: [0, 0, -1] });
      return a;
    },
  },
  {
    id: 'capacitor', icon: 'femSolverElectrostatic', ko: ['평행판 축전기', '비유전율 4의 유전체 양면에 0 V와 100 V: 전기장과 정전 용량입니다.'], en: ['Parallel-plate capacitor', 'A dielectric of relative permittivity 4 between 0 V and 100 V: field and capacitance.'],
    async build(doc, R) {
      const b = add(doc, 'part.box', { Length: 20, Width: 20, Height: 2 });
      await build(doc, R);
      const a = setup(doc, [b], 'Electrostatic', { size: 2, material: { Source: 'Custom', RelativePermittivity: 4 } });
      addMember(doc, a, 'fem.electricPotential', { References: ref(b, side(doc, b, [0, 0, -1])), Potential: 0 });
      addMember(doc, a, 'fem.electricPotential', { References: ref(b, side(doc, b, [0, 0, 1])), Potential: 100 });
      return a;
    },
  },
  {
    id: 'electric-force', icon: 'femSolverElectricForce', ko: ['전극의 정전기력', '전극 사이 전기장이 전극을 당기는 힘(맥스웰 응력)과 진공 유전율 상수입니다.'], en: ['Electric force on electrodes', 'The force the field pulls the electrodes with (Maxwell stress), with a vacuum permittivity constant.'],
    async build(doc, R) {
      const b = add(doc, 'part.box', { Length: 20, Width: 20, Height: 1 });
      await build(doc, R);
      const a = setup(doc, [b], 'Electric force', { size: 2, material: { Source: 'Custom', RelativePermittivity: 1 } });
      addMember(doc, a, 'fem.constantVacuumPermittivity', {});
      addMember(doc, a, 'fem.electricPotential', { References: ref(b, side(doc, b, [0, 0, -1])), Potential: 0 });
      addMember(doc, a, 'fem.electricPotential', { References: ref(b, side(doc, b, [0, 0, 1])), Potential: 1000 });
      return a;
    },
  },
  {
    id: 'resistor', icon: 'femSolverCurrent', ko: ['구리 막대 저항', '양 끝에 0 V와 1 mV를 건 구리 막대의 전류와 저항입니다.'], en: ['Copper bar resistance', 'A copper bar between 0 V and 1 mV: the current and resistance.'],
    async build(doc, R) {
      const b = add(doc, 'part.box', { Length: 50, Width: 5, Height: 5 });
      await build(doc, R);
      const a = setup(doc, [b], 'Current flow', { size: 2.5, material: { Source: 'Library', Library: 'copper' } });
      addMember(doc, a, 'fem.electricPotential', { References: ref(b, side(doc, b, [-1, 0, 0])), Potential: 0 });
      addMember(doc, a, 'fem.electricPotential', { References: ref(b, side(doc, b, [1, 0, 0])), Potential: 0.001 });
      return a;
    },
  },
  {
    id: 'channel-flow', icon: 'femSolverFlow', ko: ['네모 관로 유동', '입구 10 mm/s, 출구 0 Pa인 네모 관로의 느린 점성 유동입니다.'], en: ['Square duct flow', 'Slow viscous flow through a square duct: 10 mm/s in, 0 Pa out.'],
    async build(doc, R) {
      const b = add(doc, 'part.box', { Length: 80, Width: 10, Height: 10 });
      await build(doc, R);
      const a = setup(doc, [b], 'Flow', { size: 4 });
      addMember(doc, a, 'fem.fluid', {});
      addMember(doc, a, 'fem.flowVelocity', { References: ref(b, side(doc, b, [-1, 0, 0])), FixX: true, VelocityX: 10, FixY: true, VelocityY: 0, FixZ: true, VelocityZ: 0 });
      addMember(doc, a, 'fem.flowPressure', { References: ref(b, side(doc, b, [1, 0, 0])), Pressure: 0 });
      return a;
    },
  },
  {
    id: 'transient-channel', icon: 'femSolverTransientFlow', ko: ['관로 유동 시작 (과도)', '초기 유속·압력에서 시작해 입구 유동이 자리 잡는 과정입니다.'], en: ['Duct flow starting up (transient)', 'From an initial velocity and pressure the inlet flow settles over time.'],
    async build(doc, R) {
      const b = add(doc, 'part.box', { Length: 60, Width: 10, Height: 10 });
      await build(doc, R);
      const a = setup(doc, [b], 'Transient flow', { size: 5 });
      const s = membersOf(doc, a).solvers[0].name;
      doc.setProp(s, 'Duration', 2); doc.setProp(s, 'TimeSteps', 10);
      addMember(doc, a, 'fem.fluid', {});
      addMember(doc, a, 'fem.initialFlowVelocity', { Velocity: [2, 0, 0] });
      addMember(doc, a, 'fem.initialPressure', { Pressure: 0 });
      addMember(doc, a, 'fem.flowVelocity', { References: ref(b, side(doc, b, [-1, 0, 0])), FixX: true, VelocityX: 10, FixY: true, VelocityY: 0, FixZ: true, VelocityZ: 0 });
      addMember(doc, a, 'fem.flowPressure', { References: ref(b, side(doc, b, [1, 0, 0])), Pressure: 0 });
      return a;
    },
  },
  {
    id: 'magnet-3d', icon: 'femSolverMagnetic3d', ko: ['영구 자석 자기장 (3D)', 'Z 방향으로 자화된 블록 자석과 주위 공기의 자속 밀도입니다.'], en: ['Permanent magnet field (3D)', 'A block magnet magnetised along Z inside air: the flux density.'],
    async build(doc, R, ko) {
      // One air body; the magnet is a box region of it (bodies are meshed apart, so the air must hold the magnet).
      const air = add(doc, 'part.box', { Length: 60, Width: 60, Height: 60, Placement: at(-30, -30, -30) }, ko ? '공기와 자석' : 'Air and magnet');
      await build(doc, R);
      const a = setup(doc, [air], 'Magnetostatic 3D', { size: 4 });
      addMember(doc, a, 'fem.magnetization', { References: [{ obj: air, subs: [] }], Magnetization: 800000, Direction: [0, 0, 1], RelativePermeability: 1.05, UseRegion: true, RegionMin: [-10, -10, -5], RegionMax: [10, 10, 5] });
      return a;
    },
  },
  {
    id: 'eddy-sphere-3d', icon: 'femSolverMagnetodynamic3d', ko: ['도체 구 맴돌이 전류 (3D)', '50 Hz 외부 자기장 속 알루미늄 구의 맴돌이 전류와 손실입니다.'], en: ['Eddy currents in a sphere (3D)', 'An aluminium sphere in a 50 Hz applied field: eddy currents and losses.'],
    async build(doc, R, ko) {
      // One air body; the conductor is a sphere region of it, the drive a uniform field on the outer boundary.
      const air = add(doc, 'part.box', { Length: 40, Width: 40, Height: 40, Placement: at(-20, -20, -20) }, ko ? '공기와 도체 구' : 'Air and sphere');
      await build(doc, R);
      const a = setup(doc, [air], 'Magnetodynamic 3D', { size: 4 });
      addMember(doc, a, 'fem.eddyRegion', { References: [{ obj: air, subs: [] }], Shape: 'Sphere', Center: [0, 0, 0], Radius: 8, Conductivity: 3.5e7 });
      addMember(doc, a, 'fem.appliedMagneticField', { Field: [0, 0, 0.05] });
      doc.setProp(membersOf(doc, a).solvers[0].name, 'Frequency', 50);
      return a;
    },
  },
  {
    id: 'eddy-plate-2d', icon: 'femSolverMagnetodynamic2d', ko: ['도체판 맴돌이 전류 (2D)', '50 Hz 교류 전류가 흐르는 도체 단면의 표피 효과와 손실입니다.'], en: ['Eddy currents in a conductor (2D)', 'A conductor section carrying 50 Hz current: skin effect and losses.'],
    async build(doc, R, ko) {
      const face = add(doc, 'part.plane', { Length: 60, Width: 30 }, ko ? '도체 단면' : 'Conductor section');
      await build(doc, R);
      const a = setup(doc, [], 'Magnetodynamic 2D');
      addMember(doc, a, 'fem.mesh2d', { Source: { obj: face, subs: ['Face1'] }, ElementSize: 2 });
      addMember(doc, a, 'fem.magneticRegion', { References: [{ obj: face, subs: ['Face1'] }], CurrentDensity: 1, RelativePermeability: 1, Conductivity: 5.8e7 });
      doc.setProp(membersOf(doc, a).solvers[0].name, 'Frequency', 50);
      return a;
    },
  },
  {
    id: 'shaft-gear', icon: 'femGear', ko: ['기어 하중을 받는 축', '베어링 두 곳에 얹힌 축이 기어 맞물림 힘(접선·반경)을 받습니다.'], en: ['Shaft with a gear load', 'A shaft on two bearings taking the tooth force (tangential and radial) of a gear.'],
    async build(doc, R, ko) {
      const shaft = add(doc, 'part.cylinder', { Radius: 10, Height: 120 }), hub = add(doc, 'part.cylinder', { Radius: 30, Height: 20, Placement: at(0, 0, 50) });
      const part = add(doc, 'part.fuse', { Shapes: [shaft, hub], Refine: true }, ko ? '기어 축' : 'Gear shaft');
      await build(doc, R);
      const a = setup(doc, [part], 'Static', { size: 5, material: steel });
      addMember(doc, a, 'fem.bearing', { References: ref(part, cylinders(doc, part, 10)) });
      addMember(doc, a, 'fem.fixed', { References: ref(part, side(doc, part, [0, 0, -1])) });
      addMember(doc, a, 'fem.gear', { References: ref(part, cylinders(doc, part, 30)), Torque: 50000, Diameter: 60, PressureAngle: 20, Center: [0, 0, 60], Axis: [0, 0, 1], Toward: [1, 0, 0] });
      return a;
    },
  },
  {
    id: 'pulley-shaft', icon: 'femPulley', ko: ['벨트 풀리 축', '벨트 장력(긴장측·이완측)이 풀리를 통해 축을 당깁니다.'], en: ['Belt pulley shaft', 'The belt tensions (tight and slack side) pull the shaft through its pulley.'],
    async build(doc, R, ko) {
      const shaft = add(doc, 'part.cylinder', { Radius: 10, Height: 120 }), hub = add(doc, 'part.cylinder', { Radius: 40, Height: 20, Placement: at(0, 0, 90) });
      const part = add(doc, 'part.fuse', { Shapes: [shaft, hub], Refine: true }, ko ? '풀리 축' : 'Pulley shaft');
      await build(doc, R);
      const a = setup(doc, [part], 'Static', { size: 5, material: steel });
      addMember(doc, a, 'fem.fixed', { References: ref(part, side(doc, part, [0, 0, -1])) });
      addMember(doc, a, 'fem.pulley', { References: ref(part, cylinders(doc, part, 40)), Torque: 40000, Diameter: 80, OtherDiameter: 160, CenterDistance: 400, Friction: 0.3, Center: [0, 0, 100], Axis: [0, 0, 1], Toward: [1, 0, 0] });
      return a;
    },
  },
  {
    id: 'rigid-bracket', icon: 'femRigidBody', ko: ['강체 연결 하중', '떨어진 기준점의 힘과 모멘트를 끝면에 강체처럼 전달합니다.'], en: ['Rigid-body load', 'A force and moment at a remote reference point carried to the end face as if rigid.'],
    async build(doc, R) {
      const b = add(doc, 'part.box', { Length: 80, Width: 20, Height: 20 });
      await build(doc, R);
      const a = setup(doc, [b], 'Static', { size: 5, material: steel });
      addMember(doc, a, 'fem.fixed', { References: ref(b, side(doc, b, [-1, 0, 0])) });
      addMember(doc, a, 'fem.rigidBody', { References: ref(b, side(doc, b, [1, 0, 0])), Mode: 'Load', ReferencePoint: [130, 10, 10], Force: [0, 0, -500], Moment: [0, 0, 0] });
      return a;
    },
  },
  {
    id: 'reinforced-beam', icon: 'femMaterialReinforced', ko: ['철근 콘크리트 보', '철근비 2 %의 콘크리트 보에 윗면 압력: 혼합 재료의 처짐입니다.'], en: ['Reinforced concrete beam', 'A concrete beam with 2 % reinforcement and a pressure on top: the deflection of the mixed material.'],
    async build(doc, R) {
      const b = add(doc, 'part.box', { Length: 2000, Width: 200, Height: 300 });
      await build(doc, R);
      const a = setup(doc, [b], 'Static', { size: 60 });
      addMember(doc, a, 'fem.materialReinforced', { RatioX: 0.02, RatioY: 0.005, RatioZ: 0.005 });
      addMember(doc, a, 'fem.fixed', { References: ref(b, [...side(doc, b, [-1, 0, 0]), ...side(doc, b, [1, 0, 0])]) });
      addMember(doc, a, 'fem.pressure', { References: ref(b, side(doc, b, [0, 0, 1])), Pressure: 0.05 });
      return a;
    },
  },
  {
    id: 'pipe-network', icon: 'femSolveNetwork', ko: ['T자 배관망 (1D)', '입구 2 bar, 두 출구 1 bar인 T자 배관의 유량과 압력 손실입니다.'], en: ['T pipe network (1D)', 'A T of pipes at 2 bar in and 1 bar at both outlets: flow rates and pressure losses.'],
    async build(doc, R, ko) {
      const main = add(doc, 'part.line', { Start: [0, 0, 0], End: [1000, 0, 0] }, ko ? '주관' : 'Main pipe');
      const left = add(doc, 'part.line', { Start: [1000, 0, 0], End: [1000, 800, 0] }, ko ? '가지 1' : 'Branch 1');
      const right = add(doc, 'part.line', { Start: [1000, 0, 0], End: [1000, -600, 0] }, ko ? '가지 2' : 'Branch 2');
      await build(doc, R);
      const a = setup(doc, [], 'Flow');
      addMember(doc, a, 'fem.fluidSection', { References: [{ obj: main, subs: ['Edge1'] }], SectionType: 'Pipe', Diameter: 25 });
      addMember(doc, a, 'fem.fluidSection', { References: [{ obj: left, subs: ['Edge1'] }], SectionType: 'Valve', Diameter: 20, Opening: 0.6 });
      addMember(doc, a, 'fem.fluidSection', { References: [{ obj: right, subs: ['Edge1'] }], SectionType: 'Pipe', Diameter: 20 });
      addMember(doc, a, 'fem.fluidBoundary', { References: [{ obj: main, subs: ['Vertex1'] }], BoundaryType: 'Pressure', Pressure: 200000 });
      addMember(doc, a, 'fem.fluidBoundary', { References: [{ obj: left, subs: ['Vertex2'] }], BoundaryType: 'Pressure', Pressure: 100000 });
      addMember(doc, a, 'fem.fluidBoundary', { References: [{ obj: right, subs: ['Vertex2'] }], BoundaryType: 'Pressure', Pressure: 100000 });
      return a;
    },
  },
  {
    id: 'node-sets', icon: 'femNodesSet', ko: ['절점·요소 집합', '상자 안 절점 집합과 지운 요소 영역을 외부 데크에 함께 씁니다.'], en: ['Node and element sets', 'A node set in a box and an erased element region, written to the external deck.'],
    async build(doc, R) {
      const b = add(doc, 'part.box', { Length: 100, Width: 20, Height: 20 });
      await build(doc, R);
      const a = setup(doc, [b], 'Static', { size: 5, material: steel });
      addMember(doc, a, 'fem.fixed', { References: ref(b, side(doc, b, [-1, 0, 0])) });
      addMember(doc, a, 'fem.force', { References: ref(b, side(doc, b, [1, 0, 0])), Force: 500, Direction: [0, 0, -1] });
      addMember(doc, a, 'fem.nodeSet', { Mode: 'Box', BoxMin: [-1, -1, -1], BoxMax: [20, 21, 21] });
      addMember(doc, a, 'fem.elementSet', { Mode: 'Sphere', Center: [60, 10, 20], Radius: 8, Erase: true });
      addMember(doc, a, 'fem.solverExternal', { Format: 'Structural deck (.inp)' });
      return a;
    },
  },
  {
    id: 'external-deck', icon: 'femSolverExtStructural', ko: ['외부 해석기 데크', '외팔보를 외부 구조 해석기용 입력 데크로 쓰고 작업 관리로 엽니다.'], en: ['External solver deck', 'A cantilever written as an input deck for an external structural solver, ready for job control.'],
    async build(doc, R) {
      const b = add(doc, 'part.box', { Length: 120, Width: 12, Height: 12 });
      await build(doc, R);
      const a = setup(doc, [b], 'Static', { size: 6, material: steel });
      addMember(doc, a, 'fem.fixed', { References: ref(b, side(doc, b, [-1, 0, 0])) });
      addMember(doc, a, 'fem.force', { References: ref(b, side(doc, b, [1, 0, 0])), Force: 200, Direction: [0, 0, -1] });
      addMember(doc, a, 'fem.solverExternal', { Format: 'Multiphysics case (.sif)' });
      return a;
    },
  },
  {
    id: 'post-pipeline', icon: 'femPostBranch', ko: ['후처리 파이프라인', '결과에 가지를 두고 구 영역 자르기·히스토그램·응력 선형화를 겁니다.'], en: ['Post-processing pipeline', 'A branch on the result with a sphere region clip, a histogram and stress linearization.'],
    solve: true,
    async build(doc, R) {
      const b = add(doc, 'part.box', { Length: 100, Width: 20, Height: 20 });
      await build(doc, R);
      const a = setup(doc, [b], 'Static', { size: 5, material: steel });
      addMember(doc, a, 'fem.fixed', { References: ref(b, side(doc, b, [-1, 0, 0])) });
      addMember(doc, a, 'fem.force', { References: ref(b, side(doc, b, [1, 0, 0])), Force: 800, Direction: [0, 0, -1] });
      return a;
    },
    after(doc, a, result) {
      const branch = addMember(doc, a, 'fem.postBranch', { Result: result });
      addMember(doc, a, 'fem.postClipRegion', { Result: branch, Function: 'Sphere', Center: [0, 10, 10], Radius: 40, ResultType: 'von Mises stress' });
      addMember(doc, a, 'fem.postHistogram', { Result: branch, ResultType: 'von Mises stress', Bins: 20 });
      addMember(doc, a, 'fem.postLinearized', { Result: branch, ResultType: 'von Mises stress', Start: [5, 10, 0], End: [5, 10, 20] });
    },
  },
];

/**
 * Builds an example into a document (the kernel R): its shapes, analysis and conditions. Returns the analysis.
 */
export async function buildExample(doc, id, R) {
  const ex = FEM_EXAMPLES.find((e) => e.id === id);
  if (!ex) throw new Error(`no example ${id}`);
  const a = await ex.build(doc, R, doc.language === 'ko');
  await build(doc, R);
  return a;
}
