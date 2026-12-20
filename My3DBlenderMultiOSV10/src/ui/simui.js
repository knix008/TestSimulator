// The panels of cloth, soft bodies, rigid bodies and what they meet, in the Properties editor.
import { MODIFIERS } from '../core/modifiers.js';
import { collisionOf } from '../core/clothsettings.js';
import { BALL_MODES } from '../core/softsettings.js';
import { enumName as enumNameOf, nameOf, t } from './i18n.js';
import { panel, row, select } from './widgets.js';
import { toggle } from './physicsui.js';
import { h } from './dom.js';
import { RIGID_SHAPES } from '../core/rigidsettings.js';

/** `ui`: the Properties editor's own field makers (num, sel). */
export function createSimPanels(app, { num }) {
  const pick = (target, key, label, options, testid) => row(label, select({ value: target[key] ?? '', options, testid: testid ?? `prop-${key}`, onChange: (v) => { target[key] = v; app.changed(label, true); } }));
  const on = (target, key, label) => toggle({ value: Boolean(target[key]), label, testid: `prop-${key}`, onChange: (v) => { target[key] = v; app.changed(label, true); } });
  const groupsOf = (obj) => [['', t('(none)', '(없음)')], ...(obj.data.vgroups ?? []).map((g) => [g.name, g.name])];
  const group = (obj, target, key, label) => pick(target, key, label, groupsOf(obj));
  const collections = () => [['', t('(all)', '(전체)')], ...(app.doc.collections ?? []).filter((c) => c.parent).map((c) => [c.id, c.name])];
  const collection = (target) => row(t('Collision Collection', '충돌 컬렉션'), select({ value: target.collisionCollection ?? '', options: collections(), testid: 'prop-collisionCollection', onChange: (v) => { target.collisionCollection = v || null; app.changed('Collision Collection', true); } }));
  /** Which modifiers shape the mesh before the simulation takes it. */
  const place = (obj, target) => (obj.modifiers?.length ? row(t('Starts After', '시작 위치'), select({
    value: String(Math.min(target.place ?? 0, obj.modifiers.length)), testid: 'prop-simPlace',
    options: [['0', t('The Mesh', '메시')], ...obj.modifiers.map((m, i) => [String(i + 1), `${i + 1}. ${m.name || nameOf(MODIFIERS[m.type] ?? { en: m.type, ko: m.type })}`])],
    onChange: (v) => { target.place = Number(v); app.changed('Starts After', true); },
  })) : null);
  const share = { step: 0.05, min: 0, max: 1 }; const force = { step: 1, min: 0 }; const gap = { step: 0.005, min: 0, suffix: ' m' };
  const list = (...rows) => rows.flat().filter(Boolean);

  const cloth = (obj, presets) => {
    const c = obj.cloth; const linear = c.bendingModel === 'LINEAR';
    const most = (key, of, label) => num(c, key, label, { ...force, def: c[of] });
    return [
      panel('ph-cloth', t('Cloth', '천'), list(presets, place(obj, c), num(c, 'quality', t('Quality Steps', '품질 단계'), { int: true, step: 1, min: 1, max: 80 }), num(c, 'timeScale', t('Speed', '속도'), { step: 0.1, min: 0 }),
        num(c, 'mass', t('Vertex Mass', '꼭짓점 질량'), { step: 0.05, min: 0, suffix: ' kg' }), num(c, 'airDamping', t('Air Viscosity', '공기 점성'), { step: 0.1, min: 0 }),
        pick(c, 'bendingModel', t('Bending Model', '굽힘 방식'), [['ANGULAR', t('Angular', '각도')], ['LINEAR', t('Linear', '선형')]])), { icon: 'physics' }),
      panel('ph-cloth-stiffness', t('Stiffness', '강성'), list(num(c, 'tension', linear ? t('Structural', '구조') : t('Tension', '늘어남'), force), linear ? null : num(c, 'compression', t('Compression', '눌림'), force), num(c, 'shear', t('Shear', '비틀림'), force), num(c, 'bending', t('Bending', '굽힘'), { step: 0.1, min: 0 }))),
      panel('ph-cloth-damping', t('Damping', '감쇠'), list(num(c, 'tensionDamping', linear ? t('Structural', '구조') : t('Tension', '늘어남'), force), linear ? null : num(c, 'compressionDamping', t('Compression', '눌림'), force), num(c, 'shearDamping', t('Shear', '비틀림'), force), num(c, 'bendingDamping', t('Bending', '굽힘'), { step: 0.1, min: 0 })), { closed: true }),
      panel('ph-cloth-internal', t('Internal Springs', '속 스프링'), list(on(c, 'internal', t('Use Internal Springs', '속 스프링 쓰기')), c.internal ? [
        num(c, 'internalLength', t('Max Creation Length', '만들 최대 길이'), { step: 0.1, min: 0, suffix: ' m' }), num(c, 'internalDiversion', t('Max Diversion', '최대 벗어남'), { step: 1, min: 0, max: 90, suffix: '°' }), on(c, 'internalCheck', t('Check Surface Normals', '면 방향 확인')),
        num(c, 'internalTension', t('Tension', '늘어남'), force), num(c, 'internalCompression', t('Compression', '눌림'), force), group(obj, c, 'internalGroup', t('Vertex Group', '꼭짓점 그룹')),
        c.internalGroup ? [most('internalTensionMax', 'internalTension', t('Max Tension', '최대 늘어남')), most('internalCompressionMax', 'internalCompression', t('Max Compression', '최대 눌림'))] : null] : null), { closed: true }),
      panel('ph-cloth-pressure', t('Pressure', '압력'), list(on(c, 'usePressure', t('Use Pressure', '압력 쓰기')), c.usePressure ? [
        num(c, 'pressure', t('Pressure', '압력'), { step: 0.5 }), on(c, 'pressureVolume', t('Custom Volume', '부피 정하기')), c.pressureVolume ? num(c, 'targetVolume', t('Target Volume', '목표 부피'), { step: 0.1, min: 0, suffix: ' m³' }) : null, num(c, 'pressureFactor', t('Pressure Scale', '압력 배율'), { step: 0.1, min: 0 }),
        num(c, 'fluidDensity', t('Fluid Density', '유체 밀도'), { step: 0.1 }), group(obj, c, 'pressureGroup', t('Vertex Group', '꼭짓점 그룹'))] : null), { closed: true }),
      panel('ph-cloth-shape', t('Shape', '형태'), list(group(obj, c, 'pinGroup', t('Pin Group', '고정 그룹')), c.pinGroup ? num(c, 'pinStiffness', t('Pin Stiffness', '고정 강성'), { step: 0.1, min: 0, max: 50 }) : null, on(c, 'sewing', t('Sewing', '재봉')), c.sewing ? num(c, 'sewingForce', t('Max Sewing Force', '최대 재봉 힘'), { step: 0.5, min: 0 }) : null,
        num(c, 'shrinkMin', t('Shrinking Factor', '줄어드는 정도'), { step: 0.05, max: 1 }), on(c, 'dynamicMesh', t('Dynamic Mesh', '움직이는 메시')),
        c.dynamicMesh || !obj.data.shapeKeys?.length ? null : pick(c, 'restKey', t('Rest Shape Key', '기준 셰이프 키'), [['', t('(none)', '(없음)')], ...obj.data.shapeKeys.map((k) => [k.name, k.name])]))),
      panel('ph-cloth-collision', t('Collisions', '충돌'), list(num(c, 'collisionQuality', t('Quality', '품질'), { int: true, step: 1, min: 1, max: 20 }), on(c, 'collision', t('Object Collisions', '오브젝트와 충돌')), c.collision ? [
        num(c, 'distance', t('Distance', '거리'), gap), num(c, 'impulseClamp', t('Impulse Clamping', '충격 제한'), { step: 0.5, min: 0, max: 100 }), group(obj, c, 'collisionGroup', t('Left Out', '빼는 그룹')), collection(c)] : null,
      on(c, 'selfCollision', t('Self Collision', '자기 충돌')), c.selfCollision ? [num(c, 'selfFriction', t('Friction', '마찰'), { step: 0.5, min: 0, max: 80 }), num(c, 'selfDistance', t('Distance', '거리'), gap), num(c, 'selfImpulseClamp', t('Impulse Clamping', '충격 제한'), { step: 0.5, min: 0, max: 100 }), group(obj, c, 'selfGroup', t('Left Out', '빼는 그룹'))] : null)),
      panel('ph-cloth-weights', t('Property Weights', '속성 가중치'), list(
        group(obj, c, 'structGroup', t('Structural Group', '구조 그룹')), c.structGroup ? [most('tensionMax', 'tension', t('Max Tension', '최대 늘어남')), linear ? null : most('compressionMax', 'compression', t('Max Compression', '최대 눌림'))] : null,
        group(obj, c, 'shearGroup', t('Shear Group', '비틀림 그룹')), c.shearGroup ? most('shearMax', 'shear', t('Max Shearing', '최대 비틀림')) : null, group(obj, c, 'bendGroup', t('Bending Group', '굽힘 그룹')), c.bendGroup ? most('bendingMax', 'bending', t('Max Bending', '최대 굽힘')) : null,
        group(obj, c, 'shrinkGroup', t('Shrinking Group', '줄어듦 그룹')), c.shrinkGroup ? num(c, 'shrinkMax', t('Max Shrinking', '최대 줄어듦'), { step: 0.05, max: 1 }) : null), { closed: true }),
    ];
  };

  const soft = (obj) => {
    const s = obj.softBody; const percent = { step: 1, min: 0, max: 100, suffix: ' %' };
    const modes = { MANUAL: t('Manual', '직접'), AVERAGE: t('Average', '평균'), MINIMAL: t('Minimal', '가장 짧게'), MAXIMAL: t('Maximal', '가장 길게'), MINMAX: t('Min and Max', '둘의 가운데') };
    return [
      panel('ph-soft', t('Soft Body', '소프트 바디'), list(place(obj, s), collection(s), num(s, 'friction', t('Friction', '마찰'), { step: 0.5, min: 0, max: 50 }), num(s, 'mass', t('Mass', '질량'), { step: 0.1, min: 0, suffix: ' kg' }), group(obj, s, 'massGroup', t('Mass Group', '질량 그룹')), num(s, 'speed', t('Speed', '속도'), { step: 0.1, min: 0.01, max: 100 }),
        num(s, 'pressure', t('Pressure', '압력'), { step: 0.5 })), { icon: 'physics' }),
      panel('ph-soft-goal', t('Goal', '목표'), list(on(s, 'useGoal', t('Use Goal', '목표 쓰기')), s.useGoal ? [group(obj, s, 'goalGroup', t('Vertex Group', '꼭짓점 그룹')), num(s, 'goalSpring', t('Stiffness', '강성'), { ...share, max: 0.999 }), num(s, 'goalFriction', t('Damping', '감쇠'), { step: 0.5, min: 0, max: 50 }),
        num(s, 'goal', t('Default Strength', '기본 세기'), share), num(s, 'goalMin', t('Minimum', '최소'), share), num(s, 'goalMax', t('Maximum', '최대'), share)] : null)),
      panel('ph-soft-edges', t('Edges', '변'), list(on(s, 'useEdges', t('Use Edges', '변 쓰기')), s.useEdges ? [group(obj, s, 'springGroup', t('Spring Group', '스프링 그룹')), num(s, 'pull', t('Pull', '당김'), { ...share, max: 0.999 }), num(s, 'push', t('Push', '밀어냄'), { ...share, max: 0.999 }), num(s, 'damping', t('Damping', '감쇠'), { step: 0.5, min: 0, max: 50 }),
        num(s, 'plastic', t('Plasticity', '소성'), percent), num(s, 'bend', t('Bending', '굽힘'), { step: 0.5, min: 0, max: 10 }), num(s, 'springLength', t('Spring Length', '스프링 길이'), { ...percent, max: 200 }), num(s, 'aero', t('Aerodynamics', '공기 저항'), { step: 10, min: 0, max: 30000, int: true }),
        on(s, 'stiffQuads', t('Stiff Quads', '사각형 버티기')), s.stiffQuads ? num(s, 'shear', t('Shear', '비틀림'), share) : null, on(s, 'edgeCollision', t('Edge Collision', '변 충돌')), on(s, 'faceCollision', t('Face Collision', '면 충돌'))] : null)),
      panel('ph-soft-self', t('Self Collision', '자기 충돌'), list(on(s, 'selfCollision', t('Use Self Collision', '자기 충돌 쓰기')), s.selfCollision ? [pick(s, 'ballMode', t('Ball Size From', '공 크기 기준'), BALL_MODES.map((m) => [m, modes[m]])), num(s, 'ballSize', t('Ball Size', '공 크기'), { step: 0.01, min: 0.001, max: 10 }),
        num(s, 'ballStiff', t('Stiffness', '강성'), { step: 0.1, min: 0.001, max: 100 }), num(s, 'ballDamp', t('Damping', '감쇠'), { step: 0.05, min: 0.001, max: 1 })] : null), { closed: true }),
      panel('ph-soft-solver', t('Solver', '계산 방식'), list(num(s, 'stepMin', t('Min Steps', '최소 단계'), { int: true, step: 1, min: 1, max: 30000 }), num(s, 'stepMax', t('Max Steps', '최대 단계'), { int: true, step: 10, min: 1, max: 30000 }), on(s, 'autoStep', t('Auto Step', '단계 자동')), num(s, 'error', t('Error Limit', '오차 한계'), { step: 0.01, min: 0.001, max: 10 }),
        num(s, 'choke', t('Choke', '붙잡기'), percent), num(s, 'fuzzy', t('Fuzzy', '느슨함'), { int: true, step: 1, min: 1, max: 100 })), { closed: true }),
    ];
  };

  /** What something is to all that meets it. */
  const collision = (obj) => {
    const c = Object.assign(obj.collision, collisionOf(obj.collision));
    return panel('ph-collision', t('Collision', '충돌'), [
      num(c, 'absorption', t('Field Absorption', '역장 흡수'), share), num(c, 'friction', t('Particle Friction', '파티클 마찰'), share),
      num(c, 'thicknessOuter', t('Thickness Outer', '바깥 두께'), { ...gap, min: 0.001, max: 1 }), num(c, 'thicknessInner', t('Thickness Inner', '안쪽 두께'), { ...gap, step: 0.01, min: 0.001, max: 1 }), num(c, 'damping', t('Soft Body Damping', '소프트 바디 감쇠'), share),
      num(c, 'clothFriction', t('Cloth Friction', '천 마찰'), { step: 0.5, min: 0, max: 80 }), on(c, 'oneSided', t('Single Sided', '한쪽 면만')), on(c, 'byNormal', t('Override Normals', '법선대로 밀기')),
    ]);
  };
  /** Twenty slots; two bodies meet when they share one. */
  const slots = (b) => row(t('Collections', '컬렉션'), h('div', { className: 'rigid-slots', style: { display: 'grid', gridTemplateColumns: 'repeat(10, 1fr)', gap: '2px', width: '100%' } },
    ...Array.from({ length: 20 }, (_, i) => h('input', {
      type: 'checkbox', checked: Boolean((b.groups ?? 1) & (1 << i)), title: String(i + 1), dataset: { testid: `rigid-slot-${i}` }, style: { margin: '0', width: '100%' },
      onChange: (e) => { b.groups = e.target.checked ? (b.groups ?? 1) | (1 << i) : (b.groups ?? 1) & ~(1 << i); app.changed(t('Collections', '컬렉션'), true); },
    }))));
  const rigid = (obj, tools) => {
    const b = obj.rigidBody; const hull = b.shape === 'CONVEX_HULL' || b.shape === 'MESH'; const meter = { step: 0.01, min: 0, max: 1, suffix: ' m' };
    return [
      panel('ph-rigid', t('Rigid Body', '강체'), list(pick(b, 'type', t('Type', '종류'), [['ACTIVE', t('Active', '활성')], ['PASSIVE', t('Passive', '수동')]]), on(b, 'enabled', t('Dynamic', '움직임')), on(b, 'kinematic', t('Animated', '애니메이션')), tools), { icon: 'physics' }),
      panel('ph-rigid-collision', t('Collisions', '충돌'), list(pick(b, 'shape', t('Shape', '모양'), RIGID_SHAPES.map((x) => [x, enumNameOf(x)])),
        hull ? pick(b, 'source', t('Source', '모양을 가져올 곳'), [['BASE', t('Base', '처음 메시')], ['DEFORM', t('Deform', '변형 뒤')], ['FINAL', t('Final', '모든 모디파이어 뒤')]]) : null,
        b.shape === 'MESH' && b.source === 'DEFORM' ? on(b, 'deforming', t('Deforming', '변형 따라가기')) : null,
        num(b, 'friction', t('Friction', '마찰'), { step: 0.05, min: 0 }), num(b, 'restitution', t('Bounciness', '튕김'), { step: 0.05, min: 0 }),
        on(b, 'useMargin', t('Collision Margin', '충돌 여유')), b.useMargin ? num(b, 'margin', t('Margin', '여유'), meter) : null, slots(b)), { closed: true }),
      panel('ph-rigid-dynamics', t('Dynamics', '동역학'), list(num(b, 'mass', t('Mass', '질량'), { step: 0.1, min: 0.001, suffix: ' kg' }), num(b, 'damping', t('Damping Translation', '이동 감쇠'), share), num(b, 'angularDamping', t('Damping Rotation', '회전 감쇠'), share),
        on(b, 'sleeps', t('Deactivation', '잠들기')), b.sleeps ? [on(b, 'startAsleep', t('Start Deactivated', '잠든 채 시작')), num(b, 'sleepLinear', t('Linear Velocity', '이동 속도'), { step: 0.05, min: 0, suffix: ' m/s' }), num(b, 'sleepAngular', t('Angular Velocity', '회전 속도'), { step: 0.05, min: 0, suffix: ' rad/s' })] : null), { closed: true }),
    ];
  };
  return { cloth, soft, collision, rigid };
}
