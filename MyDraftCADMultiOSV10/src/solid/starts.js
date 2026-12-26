// 3D models to begin with: what the start page offers. Each is made by the same commands a user
// gives, so every step can be changed afterwards. Level: 1 first steps, 2 usual work, 3 demanding.
// Those that move have a motion study, thirty steps a second; `film`: how much of it the start page
// shows before it looks as it did at first.
import { L, lang } from '../i18n.js';

const S = (id, level, ko, en, about, words, steps, film = 0) => ({ id, level, ko, en, about, words, steps: () => (lang() === 'ko' ? said(steps()) : steps()), film });
/** Parts, bodies and joints under Korean names. */
const KO = { Top: '상판', Leg1: '다리 1', Leg2: '다리 2', Leg3: '다리 3', Leg4: '다리 4', Frame: '문틀', Floor: '바닥', Door: '문짝', Hinge: '경첩', Stand: '스탠드', Blades: '날개', Blade: '날개 한 장', Bed: '받침', Crank: '크랭크', Rod: '연결봉', Piston: '피스톤', Turn: '회전', 'Pin 1': '핀 1', 'Pin 2': '핀 2', Slide: '미끄럼', Plate: '판', Small: '작은 기어', Large: '큰 기어', Drive: '구동축', Driven: '종동축', Pinion: '피니언', Rack: '래크', Base: '바닥판', Rocker: '흔들이', Coupler: '연결판', Rock: '흔들림', Body: '몸체', Cam: '캠', Follower: '종동절', Outline: '캠 윤곽', Lift: '들림', Turret: '회전대', Upper: '윗팔', 'Upper arm': '윗팔', Fore: '아래팔', Forearm: '아래팔', Waist: '허리', Shoulder: '어깨', Elbow: '팔꿈치', 'Arm 1': '팔 1', 'Arm 2': '팔 2', 'Arm 3': '팔 3', 'Arm 4': '팔 4', Platform: '승강판', Foot: '발', 'Middle 1': '가운데 1', 'Middle 2': '가운데 2', 'Knee 1': '무릎 1', 'Knee 2': '무릎 2', Head: '머리', Slot: '홈', Ring: '링 기어', Carrier: '캐리어', Sun: '태양 기어', 'Planet 1': '유성 기어 1', 'Planet 2': '유성 기어 2', 'Planet 3': '유성 기어 3', Handle: '손잡이', Rails1: '아래 틀', Rails2: '위 틀', Blade1: '날개 뿌리', Blade2: '날개 끝' };
const said = (v) => (typeof v === 'string' ? KO[v] ?? v : Array.isArray(v) ? v.map(said) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, said(x)])) : v);
const sketch = (plane, ...inside) => [['sketch.create', plane === 'XZ' ? { plane, flip: true } : { plane }], ...inside, ['sketch.finish', {}]];
const paint = (color) => ['appearance.assign', { bodies: 'Body1', color }];

// ───────────── parts that move
const OUT = ['component.activate', { component: 'root' }];
/** A part of its own, the first one fixed: its steps, its colour. */
const part = (name, color, steps, grounded = false) => [['component.create', { name, grounded }], ...steps, OUT, ['appearance.assign', { components: [name], color }]];
const box = (corner, length, width, height, more = {}) => ['solid.box', { corner, length, width, height, operation: 'join', ...more }];
const rod = (base, diameter, height, axis = 'Z', more = {}) => ['solid.cylinder', { base, diameter, height, axis, operation: 'join', ...more }];
const NEW = { operation: 'new' };
const CUT = { operation: 'cut' };
let count = 0;
/** A bar with round ends from p to q. Flat: from height `at` up; upright (seen from the front): from y = `at` to the front. */
const bar = (p, q, width, at, thick, { upright = false, operation = 'new' } = {}) => {
  const name = `${L('막대', 'Bar')} ${++count}`;
  return [
    ['sketch.create', { plane: upright ? 'XZ' : 'XY', name, ...(upright ? { flip: true } : {}) }], ['sketch.slot.center_to_center', { p0: p, p1: q, width }], ['sketch.finish', {}],
    ['solid.extrude', { sketch: name, profiles: 0, distance: thick, start_offset: at, operation }],
  ];
};
const outline = (plane, points, distance, more = {}) => {
  const name = `${L('윤곽', 'Outline')} ${++count}`;
  return [['sketch.create', { plane, name, ...(plane === 'XZ' ? { flip: true } : {}) }], ['sketch.line', { points, closed: true, infer: false }], ['sketch.finish', {}], ['solid.extrude', { sketch: name, profiles: 0, distance, operation: 'new', ...more }]];
};
/** A turns or slides on B, about or along z through the point; both stay where they are. */
const joint = (type, name, a, b, point, z, more = {}) => ['joint.as_built', { type, name, a, b, at: { occurrence: b, point, z }, ...more }];
const Z = [0, 0, 1];
const Y = [0, 1, 0];
const X = [1, 0, 0];
/** `keys`: { joint: [[step, value], …] }. */
const run = (steps, keys) => ['motion.study', { name: L('동작', 'Motion'), steps, keys: Object.entries(keys).map(([name, points]) => ({ joint: name, points })) }];
const place = (occurrence, translate, angle = 0) => ['occurrence.move', { occurrence, translate, axis: Z, angle: `${angle} deg`, origin: [0, 0, 0], capture: true }];
const wheel = (name, teeth, color, more = {}) => [['gear.insert', { module: 2, teeth, face_width: 8, name, ...more }], OUT, ['appearance.assign', { components: [name], color }]];
/** Where two circles meet, the upper place. */
const meet = ([ax, ay], ra, [bx, by], rb) => { const d = Math.hypot(bx - ax, by - ay); const k = (ra * ra - rb * rb + d * d) / (2 * d); const h = Math.sqrt(ra * ra - k * k); const [ux, uy] = [(bx - ax) / d, (by - ay) / d]; return [ax + ux * k - uy * h, ay + uy * k + ux * h]; };
const round = (l) => l.map((v) => +v.toFixed(6));

export const STARTS = [
  S('', 0, '빈 모델', 'Empty model', '스케치부터 시작', 'Begin with a sketch', () => []),
  S('bracket', 1, 'ㄱ자 받침', 'Angle bracket', '돌출, 구멍, 보강살', 'Extrude, holes, a rib', () => [
    ...sketch('XZ', ['sketch.line', { points: [[0, 0], [60, 0], [60, 8], [8, 8], [8, 50], [0, 50]], closed: true, infer: true }]),
    ['solid.extrude', { sketch: 1, profiles: 0, distance: 40, direction: 'symmetric', operation: 'new' }],
    ['solid.hole', { position: [40, 0, 8], diameter: 9, through_all: true }],
    ['solid.hole', { position: [8, 0, 34], diameter: 9, through_all: true }],
    ['solid.fillet', { edges: [[8, 0, 8]], radius: 6 }],
    ['solid.fillet', { edges: [[60, 20, 4], [60, -20, 4], [4, 20, 50], [4, -20, 50]], radius: 8 }],
    paint('#5b8fd6'),
  ]),
  S('housing', 1, '속 빈 상자', 'Hollow case', '모깎기와 속 비우기', 'Rounded and hollowed out', () => [
    ['solid.box', { length: 80, width: 50, height: 28, operation: 'new' }],
    ['solid.fillet', { edges: [[0, 0, 14], [80, 0, 14], [80, 50, 14], [0, 50, 14]], radius: 8 }],
    ['solid.fillet', { edges: [[40, 0, 0]], radius: 3 }],
    ['solid.shell', { faces: [[40, 25, 28]], thickness: 2 }],
    paint('#d99a4e'),
  ]),
  S('flange', 2, '플랜지', 'Flange', '회전체와 원형 배열', 'Revolve and circular pattern', () => [
    ...sketch('XZ', ['sketch.line', { points: [[12, 0], [50, 0], [50, 10], [24, 10], [20, 40], [12, 40]], closed: true, infer: false }]),
    ['solid.revolve', { sketch: 1, profiles: 0, axis: 'Z', angle: 360, operation: 'new' }],
    ['solid.hole', { position: [38, 0, 10], diameter: 8, through_all: true }],
    ['solid.pattern.circular', { features: ['Hole1'], axis: 'Z', count: 6, angle: 360 }],
    paint('#a9b4c2'),
  ]),
  S('vase', 2, '꽃병', 'Vase', '단면을 이어 만들기', 'Lofted through sections', () => [
    ...sketch('XY', ['sketch.circle.center', { center: [0, 0], radius: 20 }]),
    ['construct.plane.offset', { base: 'XY', offset: 40 }], ['construct.plane.offset', { base: 'XY', offset: 85 }], ['construct.plane.offset', { base: 'XY', offset: 110 }],
    ['sketch.create', { plane: 'Plane1' }], ['sketch.circle.center', { center: [0, 0], radius: 34 }], ['sketch.finish', {}],
    ['sketch.create', { plane: 'Plane2' }], ['sketch.circle.center', { center: [0, 0], radius: 13 }], ['sketch.finish', {}],
    ['sketch.create', { plane: 'Plane3' }], ['sketch.circle.center', { center: [0, 0], radius: 22 }], ['sketch.finish', {}],
    ['solid.loft', { sections: ['Sketch1', 'Sketch2', 'Sketch3', 'Sketch4'].map((name) => ({ sketch: name, profiles: 0 })), operation: 'new' }],
    ['solid.shell', { faces: [[0, 0, 110]], thickness: 2 }],
    ['browser.visibility', { items: ['Plane1', 'Plane2', 'Plane3', 'Sketch1', 'Sketch2', 'Sketch3', 'Sketch4'], visible: false }],
    paint('#4fa88f'),
  ]),
  S('mug', 1, '머그잔', 'Mug', '속 비우기와 손잡이', 'Hollowed out, with a handle', () => [
    ['solid.cylinder', { diameter: 76, height: 90, operation: 'new', body_name: 'Body1' }],
    ['sketch.create', { plane: 'XZ', flip: true, name: 'Handle' }], ['sketch.arc.three_point', { start: [35, 70], end: [35, 22], through: [66, 46] }], ['sketch.finish', {}],
    ['solid.shell', { faces: [[0, 0, 90]], thickness: 4 }],
    ['solid.pipe', { path_sketch: 'Handle', path: ['a1'], diameter: 9, operation: 'join' }],
    ['solid.cylinder', { base: [0, 0, 4], diameter: 68, height: 86, operation: 'cut' }],
    ['solid.fillet', { edges: [[38, 0, 0]], radius: 4 }],
    ['browser.visibility', { items: ['Handle'], visible: false }], paint('#d5604d'),
  ]),
  S('spring', 1, '코일 스프링', 'Coil spring', '명령 하나로 나선', 'A helix in one command', () => [
    ['solid.coil', { diameter: 40, revolutions: 7, height: 70, section_size: 5, operation: 'new' }], paint('#7f8fa6'),
  ]),
  S('bolt', 2, '육각 볼트', 'Hexagon bolt', '다각형 머리와 깎은 나사산', 'A six-sided head, a cut thread', () => [
    ...sketch('XY', ['sketch.polygon.circumscribed', { center: [0, 0], radius: 9.5, sides: 6 }]),
    ['solid.extrude', { sketch: 1, profiles: 0, distance: 7.5, operation: 'new' }],
    ['solid.cylinder', { base: [0, 0, 7.5], diameter: 12, height: 45, operation: 'join' }],
    ['solid.chamfer', { edges: [[6, 0, 52.5]], distance: 1.2 }],
    ['solid.thread', { face: [6, 0, 40], designation: 'M12', modeled: true }],
    paint('#98a2ae'),
  ]),
  S('tray', 2, '판금 상자', 'Sheet metal tray', '플랜지 네 개, 펼친 그림', 'Four flanges and a flat pattern', () => [
    ...sketch('XY', ['sketch.rectangle.two_point', { p0: [0, 0], p1: [90, 60] }]),
    ['sheet.flange', { type: 'base', sketch: 1 }],
    ['sheet.flange', { edges: [[45, 0, 2.5], [90, 30, 2.5], [45, 60, 2.5], [0, 30, 2.5]], height: 22 }],
    paint('#6fa3a8'),
  ]),
  S('frame', 3, '각관 탁자 틀', 'Steel table frame', '3D 선을 따라 놓은 각관', 'Tubes along lines in space', () => {
    const [a, b, h] = [600, 380, 420];
    const feet = [[0, 0], [a, 0], [a, b], [0, b]];
    return [
      ['solid.box', { corner: [-20, -20, h + 15], length: a + 40, width: b + 40, height: 18, operation: 'new', body_name: 'Top' }],
      ...feet.flatMap(([x, y], i) => [['solid.box', { corner: [x - 15, y - 15, 0], length: 30, width: 30, height: h + 15, operation: 'new', body_name: `Leg${i + 1}` }]]),
      ...[60, h - 15].flatMap((z, i) => [
        ['construct.plane.offset', { base: 'XY', offset: z }],
        ['sketch.create', { plane: `Plane${i + 1}`, name: `Rails${i + 1}` }],
        ['sketch.line', { points: [[15, 0], [a - 15, 0]], infer: false }], ['sketch.line', { points: [[a, 15], [a, b - 15]], infer: false }], ['sketch.line', { points: [[a - 15, b], [15, b]], infer: false }], ['sketch.line', { points: [[0, b - 15], [0, 15]], infer: false }],
        ['sketch.finish', {}],
        ['frame.member', { sketch: `Rails${i + 1}`, profile: { kind: 'rect_tube', width: 30, height: 30, wall: 2 } }],
      ]),
      ['appearance.assign', { bodies: ['Top'], color: '#c8955a' }],
      ['browser.visibility', { items: ['Plane1', 'Plane2', 'Rails1', 'Rails2'], visible: false }],
    ];
  }),
  S('impeller', 3, '날개바퀴', 'Impeller', '비틀어 이은 날개 일곱 장', 'Seven blades lofted with a twist', () => [
    ['solid.cylinder', { diameter: 90, height: 5, operation: 'new', body_name: 'Body1' }],
    ['solid.cylinder', { base: [0, 0, 5], diameter: 26, height: 25, operation: 'join' }],
    ['construct.plane.offset', { base: 'XY', offset: 4 }], ['construct.plane.offset', { base: 'XY', offset: 28 }],
    ...[[1, 0], [2, 24]].flatMap(([k, turn]) => [
      ['sketch.create', { plane: `Plane${k}`, name: `Blade${k}` }],
      ['sketch.line', { points: [[11, -1.4], [k === 1 ? 44 : 34, -1], [k === 1 ? 44 : 34, 1], [11, 1.4]].map(([x, y]) => { const t = ((turn + x * 0.6) * Math.PI) / 180; return round([x * Math.cos(t) - y * Math.sin(t), x * Math.sin(t) + y * Math.cos(t)]); }), closed: true, infer: false }],
      ['sketch.finish', {}],
    ]),
    ['solid.loft', { sections: ['Blade1', 'Blade2'].map((name) => ({ sketch: name, profiles: 0 })), operation: 'join', name: 'Blade' }],
    ['solid.pattern.circular', { features: ['Blade'], axis: 'Z', count: 7, angle: 360 }],
    ['solid.hole', { position: [0, 0, 30], diameter: 10, through_all: true }],
    ['browser.visibility', { items: ['Plane1', 'Plane2', 'Blade1', 'Blade2'], visible: false }], paint('#4d8fc4'),
  ]),

  // ───────────── those that move
  S('door', 1, '여닫이문', 'Hinged door', '회전 관절 하나', 'One turning joint', () => [
    ...part('Frame', '#8b6b4a', [box([-8, -5, -4], 96, 10, 132, { ...NEW, body_name: 'Frame' }), box([0, -5, 0], 80, 10, 120, { ...CUT, targets: ['Frame'] }), box([-30, -30, -6], 140, 120, 2, { ...NEW, body_name: 'Floor' })], true),
    ...part('Door', '#d9a566', [box([0.5, 0, 0.5], 79, 5, 119, { ...NEW, body_name: 'Door' }), rod([72, -5, 58], 3, 15, 'Y', { targets: ['Door'] }), ['solid.sphere', { center: [72, 11, 58], diameter: 8, operation: 'join', targets: ['Door'] }], ['solid.sphere', { center: [72, -6, 58], diameter: 8, operation: 'join', targets: ['Door'] }]]),
    joint('revolute', 'Hinge', 'Door', 'Frame', [0, 5, 0], Z, { limits: [[0, 110]] }),
    run(150, { Hinge: [[0, 0], [60, 100], [80, 100], [140, 0], [150, 0]] }),
  ], 1),
  S('fan', 1, '선풍기', 'Fan', '날개를 원형으로 배열', 'Blades in a circle', () => [
    ...part('Stand', '#5a6473', [rod([0, 12, 0], 70, 6, 'Z', { ...NEW, body_name: 'Stand' }), rod([0, 12, 6], 9, 80, 'Z', { targets: ['Stand'] }), rod([0, 4, 90], 26, 26, 'Y', { targets: ['Stand'] }), rod([0, -8, 90], 5, 12, 'Y', { targets: ['Stand'] })], true),
    ...part('Blades', '#3f9bd8', [
      rod([0, -10, 90], 18, 10, 'Y', { ...NEW, body_name: 'Blades' }),
      box([5, -6, 80], 40, 2, 20, { ...NEW, body_name: 'Blade' }), ['solid.move', { bodies: ['Blade'], axis: X, angle: '24 deg', origin: [0, -5, 90] }],
      ['solid.pattern.circular', { bodies: ['Blade'], axis: { origin: [0, 0, 90], dir: Y }, count: 5, angle: 360 }],
    ]),
    joint('revolute', 'Turn', 'Blades', 'Stand', [0, 0, 90], Y),
    run(60, { Turn: [[0, 0], [60, 360]] }),
  ], 0.2),
  S('crank', 2, '크랭크와 피스톤', 'Crank and piston', '회전을 왕복으로', 'Turning becomes sliding', () => [
    ...part('Bed', '#66707e', [box([-32, -30, -6], 172, 60, 5, { ...NEW, body_name: 'Bed' }), box([66, 11, -1], 74, 6, 12, { targets: ['Bed'] }), box([66, -17, -1], 74, 6, 12, { targets: ['Bed'] })], true),
    ...part('Crank', '#d65745', [rod([0, 0, 0], 54, 6, 'Z', { ...NEW, body_name: 'Crank' }), rod([20, 0, 6], 7, 8, 'Z', { targets: ['Crank'] })]),
    ...part('Rod', '#e0a93c', [...bar([20, 0], [100, 0], 13, 7, 5), rod([20, 0, 6], 7.4, 8, 'Z', CUT), rod([100, 0, 6], 7.4, 8, 'Z', CUT)]),
    ...part('Piston', '#4f8fd0', [box([86, -10.5, 0], 30, 21, 6, { ...NEW, body_name: 'Piston' }), rod([100, 0, 6], 7, 8, 'Z', { targets: ['Piston'] })]),
    joint('revolute', 'Turn', 'Crank', 'Bed', [0, 0, 0], Z), joint('revolute', 'Pin 1', 'Rod', 'Crank', [20, 0, 7], Z), joint('revolute', 'Pin 2', 'Rod', 'Piston', [100, 0, 7], Z), joint('slider', 'Slide', 'Piston', 'Bed', [100, 0, 0], X),
    run(90, { Turn: [[0, 0], [90, 360]] }),
  ], 1),
  S('gears', 2, '맞물린 기어', 'Gear pair', '잇수 16과 32, 두 배 느리게', '16 and 32 teeth, half the speed', () => [
    ...part('Plate', '#6a7583', [box([-28, -42, -7], 118, 84, 5, { ...NEW, body_name: 'Plate' }), rod([0, 0, -2], 8, 14, 'Z', { targets: ['Plate'] }), rod([48, 0, -2], 12, 14, 'Z', { targets: ['Plate'] })], true),
    ...wheel('Small', 16, '#d9893b', { bore_diameter: 8.2 }), ...wheel('Large', 32, '#4c93c9', { bore_diameter: 12.2 }), place('Large', [48, 0, 0], 5.625),
    joint('revolute', 'Drive', 'Small', 'Plate', [0, 0, 0], Z), joint('revolute', 'Driven', 'Large', 'Plate', [48, 0, 0], Z),
    ['joint.gear', { a: 'Drive', b: 'Driven', ra: 16, rb: 32 }],
    run(240, { Drive: [[0, 0], [240, 720]] }),
  ], 1 / 16),
  S('rack', 2, '래크와 피니언', 'Rack and pinion', '기어가 막대를 민다', 'A gear pushes a bar', () => {
    const p = Math.PI * 2;
    const teeth = Array.from({ length: 21 }, (_, i) => (i - 10) * p).flatMap((x) => [[x - 2.45, -20.5], [x - 0.82, -16], [x + 0.82, -16], [x + 2.45, -20.5]]);
    return [
      ...part('Bed', '#66707e', [box([-90, -40, -7], 180, 62, 5, { ...NEW, body_name: 'Bed' }), rod([0, 0, -2], 9, 14, 'Z', { targets: ['Bed'] }), box([-40, -38, -2], 80, 6, 12, { targets: ['Bed'] })], true),
      ...wheel('Pinion', 18, '#d9893b', { bore_diameter: 9.2 }),
      ...part('Rack', '#4c93c9', outline('XY', [...teeth, [68, -20.5], [68, -31], [-68, -31], [-68, -20.5]].map(round), 8)),
      joint('revolute', 'Turn', 'Pinion', 'Bed', [0, 0, 0], Z), joint('slider', 'Slide', 'Rack', 'Bed', [0, -26, 0], X),
      ['joint.rack_pinion', { a: 'Turn', b: 'Slide', radius: 18, reverse: true }],
      run(150, { Turn: [[0, 0], [38, 115], [112, -115], [150, 0]] }),
    ];
  }, 1),
  S('fourbar', 2, '네 마디 링크', 'Four-bar linkage', '끝점이 그리는 길까지', 'With the path of its tip', () => {
    const [a, d, b] = [[0, 0], [80, 0], [0, 26]];
    const c = meet(b, 70, d, 55);
    const u = [(c[0] - b[0]) / 70, (c[1] - b[1]) / 70];
    const tip = round([b[0] + u[0] * 45 - u[1] * 38, b[1] + u[1] * 45 + u[0] * 38]);
    const pin = (p, z, body) => rod([...p, z], 5, 5, 'Z', { targets: [body] });
    return [
      ...part('Base', '#66707e', [box([-40, -34, -6], 160, 44, 5, { ...NEW, body_name: 'Base' }), rod([0, 0, -1], 5, 6, 'Z', { targets: ['Base'] }), rod([80, 0, -1], 5, 6, 'Z', { targets: ['Base'] })], true),
      ...part('Crank', '#d65745', [...bar(a, b, 12, 0, 4)]),
      ...part('Rocker', '#4f8fd0', [...bar(d, round(c), 12, 0, 4)]),
      ...part('Coupler', '#e0a93c', [...outline('XY', [b, round(c), tip], 4, { start_offset: 5 }), rod([...b, 3], 12, 6, 'Z'), rod([...round(c), 3], 12, 6, 'Z'), rod([...tip, 5], 10, 5, 'Z')]),
      joint('revolute', 'Turn', 'Crank', 'Base', [0, 0, 0], Z), joint('revolute', 'Rock', 'Rocker', 'Base', [80, 0, 0], Z), joint('revolute', 'Pin 1', 'Coupler', 'Crank', [...b, 5], Z), joint('revolute', 'Pin 2', 'Coupler', 'Rocker', [...round(c), 5], Z),
      run(120, { Turn: [[0, 0], [120, 360]] }),
      ['motion.trace.keep', { occurrence: 'Coupler', point: [...tip, 10], study: L('동작', 'Motion'), samples: 73 }],
    ];
  }, 1),
  S('cam', 3, '캠과 종동절', 'Cam and follower', '윤곽이 막대를 들어 올린다', 'An outline lifts a rod', () => [
    ...part('Body', '#66707e', [box([-42, -42, -7], 84, 146, 5, { ...NEW, body_name: 'Body' }), rod([0, 0, -2], 8, 14, 'Z', { targets: ['Body'] }), box([-17, 62, -2], 11, 26, 12, { targets: ['Body'] }), box([6, 62, -2], 11, 26, 12, { targets: ['Body'] })], true),
    ...part('Cam', '#d65745', [
      ['sketch.create', { plane: 'XY', name: 'Outline' }],
      ['sketch.spline.fit_point', { points: Array.from({ length: 24 }, (_, i) => { const t = (i * Math.PI) / 12; const r = 18 + 14 * (0.5 - 0.5 * Math.cos(t)) ** 2; return round([r * Math.cos(t + Math.PI / 2), r * Math.sin(t + Math.PI / 2)]); }), periodic: true }],
      ['sketch.finish', {}], ['solid.extrude', { sketch: 'Outline', profiles: 0, distance: 8, operation: 'new', body_name: 'Cam' }], rod([0, 0, -1], 8.4, 12, 'Z', CUT),
    ]),
    ...part('Follower', '#4f8fd0', [box([-5.6, 26, 0], 11.2, 74, 8, { ...NEW, body_name: 'Follower' }), rod([0, 24, 0], 12, 8, 'Z', { targets: ['Follower'] })]),
    joint('revolute', 'Turn', 'Cam', 'Body', [0, 0, 0], Z), joint('slider', 'Lift', 'Follower', 'Body', [0, 24, 0], Y),
    ['joint.cam', { a: 'Turn', b: 'Lift', profile: { sketch: 'Outline' }, follower: 'roller', radius: 6, tip: { occurrence: 'Follower', point: [0, 24, 0], z: Z } }],
    run(120, { Turn: [[0, 0], [120, 360]] }),
  ], 1),
  S('robot', 3, '로봇 팔', 'Robot arm', '관절 세 개를 따로 움직임', 'Three joints, each its own way', () => [
    ...part('Base', '#5a6473', [rod([0, 0, 0], 70, 8, 'Z', { ...NEW, body_name: 'Base' }), rod([0, 0, 8], 46, 10, 'Z', { targets: ['Base'] })], true),
    ...part('Turret', '#e08a35', [rod([0, 0, 18], 42, 10, 'Z', { ...NEW, body_name: 'Turret' }), box([-11, -13, 28], 22, 6, 32, { targets: ['Turret'] }), box([-11, 7, 28], 22, 6, 32, { targets: ['Turret'] }), rod([0, -15, 50], 10, 30, 'Y', { targets: ['Turret'] })]),
    ...part('Upper arm', '#eab04a', [rod([0, -6, 50], 22, 12, 'Y', { ...NEW, body_name: 'Upper' }), box([-7, -6, 50], 14, 12, 75, { targets: ['Upper'] }), rod([0, -6, 125], 20, 12, 'Y', { targets: ['Upper'] })]),
    ...part('Forearm', '#4f8fd0', [rod([0, 6.5, 125], 20, 8, 'Y', { ...NEW, body_name: 'Fore' }), box([0, 6.5, 119], 74, 8, 12, { targets: ['Fore'] }), box([70, 0, 112], 8, 21, 26, { targets: ['Fore'] }), box([78, 0, 112], 20, 21, 5, { targets: ['Fore'] }), box([78, 0, 133], 20, 21, 5, { targets: ['Fore'] })]),
    joint('revolute', 'Waist', 'Turret', 'Base', [0, 0, 18], Z), joint('revolute', 'Shoulder', 'Upper arm', 'Turret', [0, 0, 50], Y), joint('revolute', 'Elbow', 'Forearm', 'Upper arm', [0, 0, 125], Y),
    run(240, { Waist: [[0, 0], [70, 80], [110, 80], [190, -50], [240, 0]], Shoulder: [[0, 0], [70, 35], [110, 50], [140, 10], [190, 40], [240, 0]], Elbow: [[0, 0], [70, 15], [110, 30], [140, -30], [190, 25], [240, 0]] }),
  ], 1),
  S('scissor', 3, '가위 승강대', 'Scissor lift', '닫힌 고리 여러 개', 'Several closed loops', () => {
    const [w, h] = [100, 28];
    const up = { upright: true };
    const arms = [0, 1].flatMap((k) => {
      const z = 12 + k * h;
      return [...part(`Arm ${k * 2 + 1}`, '#e0a93c', bar([0, z], [w, z + h], 7, 0, 4, up)), ...part(`Arm ${k * 2 + 2}`, '#d65745', bar([w, z], [0, z + h], 7, 5, 4, up))];
    });
    const top = 12 + 2 * h;
    return [
      ...part('Base', '#5a6473', [box([-12, -22, 0], 142, 40, 5, { ...NEW, body_name: 'Base' })], true),
      ...arms,
      ...part('Platform', '#4f8fd0', [box([-12, -22, top + 4], 142, 40, 5, { ...NEW, body_name: 'Platform' })]),
      joint('revolute', 'Lift', 'Arm 1', 'Base', [0, 0, 12], Y),
      joint('pin_slot', 'Foot', 'Arm 2', 'Base', [w, 0, 12], Y, { at: { occurrence: 'Base', point: [w, 0, 12], z: Y, x: X } }),
      joint('revolute', 'Middle 1', 'Arm 2', 'Arm 1', [w / 2, 0, 12 + h / 2], Y),
      joint('revolute', 'Knee 1', 'Arm 3', 'Arm 2', [0, 0, 12 + h], Y), joint('revolute', 'Knee 2', 'Arm 4', 'Arm 1', [w, 0, 12 + h], Y),
      joint('revolute', 'Middle 2', 'Arm 4', 'Arm 3', [w / 2, 0, 12 + h * 1.5], Y),
      joint('revolute', 'Head', 'Platform', 'Arm 4', [0, 0, top], Y),
      joint('pin_slot', 'Slot', 'Arm 3', 'Platform', [w, 0, top], Y, { at: { occurrence: 'Platform', point: [w, 0, top], z: Y, x: X } }),
      run(180, { Lift: [[0, 0], [80, 34], [100, 34], [180, 0]] }),
    ];
  }, 1),
  S('planetary', 3, '유성 기어', 'Planetary gears', '태양 12, 유성 18 셋, 링 48', 'Sun 12, three planets of 18, ring 48', () => {
    const at = [0, 1, 2].map((k) => (k * 2 * Math.PI) / 3);
    const spots = at.map((t) => round([30 * Math.cos(t), 30 * Math.sin(t)]));
    return [
      ...wheel('Ring', 48, '#5a6473', { internal: true, rim_thickness: 6 }), ['occurrence.ground', { occurrence: 'Ring', grounded: true }],
      ...part('Carrier', '#4f8fd0', [rod([0, 0, -7], 76, 4, 'Z', { ...NEW, body_name: 'Carrier' }), ...spots.map((p) => rod([...p, -3], 8, 13, 'Z', { targets: ['Carrier'] })), rod([0, 0, -20], 12, 13, 'Z', { targets: ['Carrier'] })]),
      ...wheel('Sun', 12, '#d65745', { bore_diameter: 8 }),
      ...spots.flatMap((p, k) => [...wheel(`Planet ${k + 1}`, 18, '#e0a93c', { bore_diameter: 8.2 }), place(`Planet ${k + 1}`, [...p, 0], 10 + k * 120)]),
      joint('revolute', 'Sun', 'Sun', 'Ring', [0, 0, 0], Z), joint('revolute', 'Carrier', 'Carrier', 'Ring', [0, 0, 0], Z),
      ...spots.map((p, k) => joint('revolute', `Planet ${k + 1}`, `Planet ${k + 1}`, 'Carrier', [...p, 0], Z)),
      ['joint.motion_link', { a: 'Sun', b: 'Carrier', ratio: 0.2 }],
      ...spots.map((_, k) => ['joint.motion_link', { a: 'Carrier', b: `Planet ${k + 1}`, ratio: -8 / 3 }]),
      run(180, { Sun: [[0, 0], [180, 600]] }),
    ];
  }, 1),
];
