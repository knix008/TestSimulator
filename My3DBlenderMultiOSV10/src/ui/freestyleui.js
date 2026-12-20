// Line drawing in the Properties editor: what is drawn (line sets), how it looks (line styles and their modifiers), style modules, and the
// strokes as a file.
import { freestyleSvg } from '../core/freestyle.js';
import { freestyleOf } from '../core/lineops.js';
import { EDGE_TYPES, INTEGRATIONS, MATERIAL_ATTRIBUTES, SORT_KEYS, STYLE_MODIFIERS, VALUE_BLENDS } from '../core/linestyle.js';
import { BLEND_TYPES, rampAt } from '../core/nodes-shade.js';
import { hsvToRgb, rgbToHsv } from '../core/nodes.js';
import { register } from '../core/ops.js';
import { buildRenderScene } from '../core/pathtracer.js';
import { curveWidget } from './curvewidget.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { enumName, propName, t } from './i18n.js';
import { openMenuBelow } from './menus.js';
import { rampField } from './nodefields.js';
import { button, colorField, noteLine, panel, row, select, textField, toggle } from './widgets.js';

const TYPE_NAMES = {
  SILHOUETTE: ['Silhouette', '실루엣'], BORDER: ['Border', '경계'], CREASE: ['Crease', '크리즈'], EDGE_MARK: ['Edge Mark', '엣지 표시'], CONTOUR: ['Contour', '윤곽'], EXTERNAL_CONTOUR: ['External Contour', '바깥 윤곽'],
  MATERIAL_BOUNDARY: ['Material Boundary', '재질 경계'], SUGGESTIVE_CONTOUR: ['Suggestive Contour', '암시 윤곽'], RIDGE_VALLEY: ['Ridge & Valley', '능선과 골'],
};
export const LINE_MODIFIER_NAMES = {
  ALONG_STROKE: ['Along Stroke', '스트로크를 따라'], DISTANCE_FROM_CAMERA: ['Distance from Camera', '카메라와의 거리'], DISTANCE_FROM_OBJECT: ['Distance from Object', '오브젝트와의 거리'], MATERIAL: ['Material', '재질'],
  TANGENT: ['Tangent', '접선'], NOISE: ['Noise', '노이즈'], CREASE_ANGLE: ['Crease Angle', '크리즈 각도'], CURVATURE_3D: ['Curvature 3D', '3D 곡률'], CALLIGRAPHY: ['Calligraphy', '캘리그래피'],
  SAMPLING: ['Sampling', '샘플링'], BEZIER_CURVE: ['Bézier Curve', '베지어 커브'], SINUS_DISPLACEMENT: ['Sinus Displacement', '사인 변위'], SPATIAL_NOISE: ['Spatial Noise', '공간 노이즈'],
  PERLIN_NOISE_1D: ['Perlin Noise 1D', '펄린 노이즈 1D'], PERLIN_NOISE_2D: ['Perlin Noise 2D', '펄린 노이즈 2D'], BACKBONE_STRETCHER: ['Backbone Stretcher', '뼈대 늘이기'], TIP_REMOVER: ['Tip Remover', '끝 제거'],
  POLYGONIZATION: ['Polygonization', '다각형화'], GUIDING_LINES: ['Guiding Lines', '안내선'], BLUEPRINT: ['Blueprint', '청사진'], '2D_OFFSET': ['2D Offset', '2D 오프셋'], '2D_TRANSFORM': ['2D Transform', '2D 변환'], SIMPLIFICATION: ['Simplification', '단순화'],
};
const KINDS = { color: ['Color', '색'], alpha: ['Alpha', '알파'], thickness: ['Thickness', '두께'], geometry: ['Geometry', '모양'] };
const name = (table, key) => (table[key] ? t(...table[key]) : enumName(key));
const LABELS = {
  rangeMin: ['Range Min', '범위 최소'], rangeMax: ['Range Max', '범위 최대'], angleMin: ['Angle Min', '각도 최소'], angleMax: ['Angle Max', '각도 최대'], curvatureMin: ['Curvature Min', '곡률 최소'], curvatureMax: ['Curvature Max', '곡률 최대'],
  min: ['Value Min', '값 최소'], max: ['Value Max', '값 최대'], amplitude: ['Amplitude', '진폭'], period: ['Period', '주기'], seed: ['Seed', '시드'], asymmetric: ['Asymmetric', '양쪽 다르게'], orientation: ['Orientation', '방향'],
  attribute: ['Attribute', '속성'], useRamp: ['Ramp', '램프'], target: ['Target', '대상'], sampling: ['Sampling', '간격'], error: ['Error', '오차'], wavelength: ['Wavelength', '파장'], phase: ['Phase', '위상'], octaves: ['Octaves', '옥타브'],
  smooth: ['Smooth', '부드럽게'], pureRandom: ['Pure Random', '순수 무작위'], frequency: ['Frequency', '주파수'], length: ['Length', '길이'], offset: ['Offset', '오프셋'], shape: ['Shape', '모양'], rounds: ['Rounds', '횟수'],
  randomRadius: ['Random Radius', '무작위 반지름'], randomCenter: ['Random Center', '무작위 중심'], randomBackbone: ['Random Backbone', '무작위 뼈대'], pivot: ['Pivot', '중심점'], pivotU: ['Stroke Point', '스트로크 위치'], pivotX: ['Pivot X', '중심 X'], pivotY: ['Pivot Y', '중심 Y'],
  start: ['Start', '시작'], end: ['End', '끝'], tolerance: ['Tolerance', '허용 오차'], scale: ['Scale', '크기'], scaleX: ['Scale X', '크기 X'], scaleY: ['Scale Y', '크기 Y'], angle: ['Angle', '각도'],
};
const label = (key) => (LABELS[key] ? t(...LABELS[key]) : propName(key));
const PARTS = [['LINE', 'Line', '선'], ['DIFF', 'Diffuse', '확산'], ['SPEC_HARD', 'Hardness', '단단함'], ['SPEC', 'Specular', '반사'], ['ALPHA', 'Alpha', '알파']];
const attributeName = (k) => { const [stem, en, ko] = PARTS.find(([s]) => k.startsWith(s)); const rest = k.slice(stem.length + 1); return `${t(en, ko)}${rest ? ` ${rest}` : ''}`; };
const CHOICES = {
  attribute: () => MATERIAL_ATTRIBUTES.map((k) => [k, attributeName(k)]),
  shape: () => [['CIRCLES', t('Circles', '원')], ['ELLIPSES', t('Ellipses', '타원')], ['SQUARES', t('Squares', '사각형')]],
  pivot: () => [['CENTER', t('Stroke Center', '스트로크 중심')], ['START', t('Stroke Start', '스트로크 시작')], ['END', t('Stroke End', '스트로크 끝')], ['PARAM', t('Stroke Point', '스트로크 위치')], ['ABSOLUTE', t('Absolute 2D Point', '절대 2D 점')]],
};
/** How far a number may go and how fast: [step, min, max, whole]. */
const LIMITS = {
  octaves: [1, 0, 64, true], seed: [1, 0, 1e9, true], rounds: [1, 1, 1000, true], sampling: [1, 1, 10000], error: [1, 0, 1000], angle: [5], orientation: [5], phase: [0.1], angleMin: [5, 0, 180], angleMax: [5, 0, 180],
  pivotU: [0.05, 0, 1], rangeMin: [1], rangeMax: [1], curvatureMin: [0.01, 0], curvatureMax: [0.01, 0], min: [0.1, 0], max: [0.1, 0], tolerance: [0.05, 0], length: [1, 0], wavelength: [1, 0.1], period: [1, 0.1], scaleX: [0.1], scaleY: [0.1], randomRadius: [1, 0], randomCenter: [1, 0], randomBackbone: [1, 0], scale: [1, 0.1],
};
const SKIP = new Set(['type', 'show', 'blend', 'influence', 'mapping', 'invert', 'curve', 'ramp']);

/** An id that stays with a modifier while it lives, for widgets that remember what is chosen in them. */
const ids = new WeakMap();
let serial = 0;
const idOf = (o) => { if (!ids.has(o)) ids.set(o, `fs${serial++}`); return ids.get(o); };

/** `tools`: the Properties editor's bound controls, and its element. */
export function freestylePanels(app, { num, chk, root }) {
  const { doc } = app;
  const f = freestyleOf(doc);
  const redraw = (title) => app.changed(title, true);
  const leave = () => root.ownerDocument.activeElement?.blur();
  /** A switch or choice that shows other rows: it gives up the focus, so that the panel is built anew. */
  const opens = (target, key, title) => toggle({ value: target[key], label: title, testid: `prop-${key}`, onChange: (v) => { target[key] = v; leave(); redraw(title); } });
  const pick = (target, key, options, title) => row(title, select({ value: target[key] ?? null, options, testid: `prop-${key}`, onChange: (v) => { target[key] = v || null; leave(); redraw(title); } }));
  const colour = (target, key, title) => row(title, colorField({ value: target[key], testid: `prop-${key}`, onChange: (v, final) => { target[key] = v; app.changed(title, final); } }));
  const act = (id, glyph, title, props, testid) => h('button', { type: 'button', className: 'icon-btn', title, dataset: { testid }, onClick: (e) => { e.stopPropagation(); app.op(id, props); } }, icon(glyph, 12));
  const sub = (title, rows, actions = null) => h('div', { className: 'sub-panel' }, h('div', { className: 'sub-head' }, h('span', { className: 'name', style: { whiteSpace: 'normal', lineHeight: '1.2' } }, title), actions), rows);
  const either = (target, key, title) => pick(target, key, [['INCLUSIVE', t('Inclusive', '포함')], ['EXCLUSIVE', t('Exclusive', '제외')]], title);
  const named = (target, testid) => row(t('Name', '이름'), textField({ value: target.name, testid, onChange: (x) => { target.name = x; redraw(t('Name', '이름')); } }));

  // ── the lines of old: one look for silhouettes, creases and borders
  const plainLook = (s) => [
    num(s, 'thickness', t('Thickness', '두께'), { step: 0.25, min: 0.25 }), colour(s, 'color', t('Color', '색')), num(s, 'opacity', t('Opacity', '불투명도'), { step: 0.05, min: 0, max: 1 }),
    chk(s, 'silhouette', t('Silhouettes', '실루엣')), chk(s, 'creases', t('Creases', '크리즈')), num(s, 'crease', t('Crease Angle', '크리즈 각도'), { step: 5, min: 0, max: 180 }), chk(s, 'border', t('Borders', '경계')),
    ...['taperStart', 'taperEnd'].map((k) => num(s, k, propName(k), { step: 0.05, min: 0, max: 1 })), ...['dash', 'gap', 'wobble'].map((k) => num(s, k, propName(k), { step: 1, min: 0 })), num(s, 'wobbleSize', propName('wobbleSize'), { step: 1, min: 1 }),
  ];

  // ── which lines
  const edgeType = (s, type) => row(name(TYPE_NAMES, type), select({
    value: !s.types.includes(type) ? '' : s.exclude.includes(type) ? 'NOT' : 'YES', testid: `edge-type-${type}`,
    options: [['', t('Off', '끄기')], ['YES', t('Select', '고르기')], ['NOT', t('All but these', '이것 말고')]],
    onChange: (v) => {
      s.types = EDGE_TYPES.filter((k) => (k === type ? v : s.types.includes(k)));
      s.exclude = EDGE_TYPES.filter((k) => (k === type ? v === 'NOT' : s.exclude.includes(k)));
      redraw(t('Edge Types', '엣지 종류'));
    },
  }));
  const selection = (s) => [
    opens(s, 'byVisibility', t('Select by Visibility', '보이는 정도로 고르기')),
    s.byVisibility ? [
      pick(s, 'visibility', [['VISIBLE', t('Visible', '보이는 선')], ['HIDDEN', t('Hidden', '가려진 선')], ['RANGE', t('QI Range', '가려진 횟수 범위')]], t('Visibility', '보임')),
      s.visibility === 'RANGE' ? [num(s, 'qiStart', t('Start', '시작'), { int: true, step: 1, min: 0 }), num(s, 'qiEnd', t('End', '끝'), { int: true, step: 1, min: 0 })] : null,
    ] : null,
    opens(s, 'byEdgeTypes', t('Select by Edge Types', '엣지 종류로 고르기')),
    s.byEdgeTypes ? [
      either(s, 'negation', t('Negation', '부정')),
      pick(s, 'combination', [['OR', t('Any of them (OR)', '하나라도 (OR)')], ['AND', t('All of them (AND)', '모두 (AND)')]], t('Combination', '조합')),
      EDGE_TYPES.map((type) => edgeType(s, type)),
    ] : null,
    opens(s, 'byFaceMarks', t('Select by Face Marks', '면 표시로 고르기')),
    s.byFaceMarks ? [either(s, 'faceMarkNegation', t('Negation', '부정')), pick(s, 'faceMarkCondition', [['ONE', t('One Face', '한 면')], ['BOTH', t('Both Faces', '두 면 모두')]], t('Condition', '조건'))] : null,
    opens(s, 'byCollection', t('Select by Collection', '컬렉션으로 고르기')),
    s.byCollection ? [pick(s, 'collection', [[null, t('(none)', '(없음)')], ...doc.collections.map((c) => [c.id, c.name])], t('Collection', '컬렉션')), either(s, 'collectionNegation', t('Negation', '부정'))] : null,
    chk(s, 'byImageBorder', t('Select by Image Border', '그림 테두리로 고르기')),
  ];

  // ── how they look
  const steps = (style, dash, gap) => [1, 2, 3].map((i) => [num(style, `${dash}${i}`, `${t('Dash', '선')} ${i}`, { step: 1, min: 0 }), num(style, `${gap}${i}`, `${t('Gap', '간격')} ${i}`, { step: 1, min: 0 })]);
  const objects = () => [[null, t('(none)', '(없음)')], ...doc.objects.map((o) => [o.id, o.name])];
  const modifierRows = (kind, m) => {
    const rows = [];
    if (kind !== 'geometry') rows.push(pick(m, 'blend', (kind === 'color' ? BLEND_TYPES : VALUE_BLENDS).map((b) => [b, enumName(b)]), t('Blend', '혼합')), num(m, 'influence', t('Influence', '영향력'), { step: 0.05, min: 0, max: 1 }));
    for (const [key, def] of Object.entries(STYLE_MODIFIERS[kind][m.type])) {
      if (SKIP.has(key) || (m.type === '2D_TRANSFORM' && ((key === 'pivotU' && m.pivot !== 'PARAM') || (['pivotX', 'pivotY'].includes(key) && m.pivot !== 'ABSOLUTE')))) continue;
      const [step = 0.5, min, max, int] = LIMITS[key] ?? [];
      rows.push(key === 'target' ? pick(m, key, objects(), label(key)) : CHOICES[key] ? pick(m, key, CHOICES[key](), label(key)) : typeof def === 'boolean' ? opens(m, key, label(key)) : num(m, key, label(key), { step, min, max, int }));
    }
    if ('mapping' in m) {
      rows.push(pick(m, 'mapping', [['LINEAR', t('Linear', '선형')], ['CURVE', t('Curve', '커브')]], t('Mapping', '대응')), chk(m, 'invert', t('Invert', '반전')));
      if (m.mapping === 'CURVE') rows.push(curveWidget({ id: idOf(m), type: 'LINE', values: m }, (final) => app.changed(t('Curve', '커브'), final), { single: true }));
    }
    if (m.ramp && (m.type !== 'MATERIAL' || m.useRamp)) {
      rows.push(pick(m.ramp, 'interpolation', ['LINEAR', 'CONSTANT', 'EASE', 'CARDINAL', 'B_SPLINE'].map((x) => [x, enumName(x)]), t('Interpolation', '보간')));
      rows.push(rampField({ id: idOf(m), type: 'LINE', values: m.ramp }, (x) => rampAt(m.ramp, x, { rgbToHsv, hsvToRgb }), { changed: (title, final) => app.changed(title, final), reshape: () => { leave(); redraw(t('Color Ramp', '색 램프')); } }));
    }
    return rows;
  };
  const modifiers = (style, kind) => [
    ...style[`${kind}Modifiers`].map((m, index) => sub(name(LINE_MODIFIER_NAMES, m.type), [chk(m, 'show', t('Use', '사용')), ...modifierRows(kind, m)], [
      act('scene.freestyle_modifier_move', 'up', t('Move up', '위로'), { kind, index, direction: 'UP' }, `line-mod-up-${kind}-${index}`), act('scene.freestyle_modifier_move', 'down', t('Move down', '아래로'), { kind, index, direction: 'DOWN' }, `line-mod-down-${kind}-${index}`),
      act('scene.freestyle_modifier_copy', 'duplicate', t('Duplicate', '복제'), { kind, index }, `line-mod-copy-${kind}-${index}`), act('scene.freestyle_modifier_remove', 'close', t('Remove', '제거'), { kind, index }, `line-mod-remove-${kind}-${index}`),
    ])),
    button(t('Add Modifier', '모디파이어 추가'), (e) => openMenuBelow(e.currentTarget, Object.keys(STYLE_MODIFIERS[kind]).map((type) => ({ label: name(LINE_MODIFIER_NAMES, type), testid: `line-mod-${kind}-${type}`, onClick: () => app.op(`scene.freestyle_${kind}_modifier_add`, { type }) }))), { icon: 'add', className: 'block', testid: `line-mod-add-${kind}` }),
  ];
  const strokeRows = (s) => [
    opens(s, 'useChaining', t('Chaining', '잇기')),
    s.useChaining ? [pick(s, 'chaining', [['PLAIN', t('Plain', '단순')], ['SKETCHY', t('Sketchy', '스케치')]], t('Method', '방법')), s.chaining === 'SKETCHY' ? num(s, 'rounds', t('Rounds', '횟수'), { int: true, step: 1, min: 1, max: 1000 }) : null, chk(s, 'sameObject', t('Same Object', '같은 오브젝트'))] : null,
    chk(s, 'splitMaterial', t('Split at Material Boundary', '재질 경계에서 나누기')),
    opens(s, 'useAngleMin', t('Split below 2D Angle', '2D 각도 미만에서 나누기')), s.useAngleMin ? num(s, 'angleMin', t('Min 2D Angle', '최소 2D 각도'), { step: 5, min: 0, max: 180 }) : null,
    opens(s, 'useAngleMax', t('Split above 2D Angle', '2D 각도 초과에서 나누기')), s.useAngleMax ? num(s, 'angleMax', t('Max 2D Angle', '최대 2D 각도'), { step: 5, min: 0, max: 180 }) : null,
    opens(s, 'useSplitLength', t('Split by 2D Length', '2D 길이로 나누기')), s.useSplitLength ? num(s, 'splitLength', t('2D Length', '2D 길이'), { step: 5, min: 1 }) : null,
    opens(s, 'useSplitPattern', t('Split by Pattern', '무늬로 나누기')), s.useSplitPattern ? steps(s, 'splitDash', 'splitGap') : null,
    opens(s, 'useSorting', t('Sorting', '순서')),
    s.useSorting ? [
      pick(s, 'sortKey', SORT_KEYS.map((k) => [k, { DISTANCE_FROM_CAMERA: t('Distance from Camera', '카메라와의 거리'), '2D_LENGTH': t('2D Length', '2D 길이'), PROJECTED_X: t('Projected X', '투영 X'), PROJECTED_Y: t('Projected Y', '투영 Y') }[k]]), t('Sort Key', '정렬 기준')),
      pick(s, 'integration', INTEGRATIONS.map((k) => [k, { MEAN: t('Mean', '평균'), MIN: t('Min', '최소'), MAX: t('Max', '최대'), FIRST: t('First', '처음'), LAST: t('Last', '마지막') }[k]]), t('Integration Type', '합치는 방법')),
      pick(s, 'sortOrder', [['DEFAULT', t('Default', '기본')], ['REVERSE', t('Reverse', '거꾸로')]], t('Order', '차례')),
    ] : null,
    opens(s, 'useLengthMin', t('Select above 2D Length', '2D 길이 이상만')), s.useLengthMin ? num(s, 'lengthMin', t('Min 2D Length', '최소 2D 길이'), { step: 5, min: 0 }) : null,
    opens(s, 'useLengthMax', t('Select below 2D Length', '2D 길이 이하만')), s.useLengthMax ? num(s, 'lengthMax', t('Max 2D Length', '최대 2D 길이'), { step: 5, min: 0 }) : null,
    opens(s, 'useChainCount', t('Chain Count', '선 개수')), s.useChainCount ? num(s, 'chainCount', t('Count', '개수'), { int: true, step: 1, min: 0 }) : null,
    pick(s, 'caps', [['BUTT', t('Butt', '평평')], ['ROUND', t('Round', '둥글게')], ['SQUARE', t('Square', '네모')]], t('Caps', '끝 모양')),
    opens(s, 'useDashes', t('Dashed Line', '점선')), s.useDashes ? steps(s, 'dash', 'gap') : null,
  ];
  const texture = (s) => (s.useNodes && s.nodes
    ? [opens(s, 'useNodes', t('Use Nodes', '노드 사용')), noteLine(t('Edit the tree in the Node Editor: choose Line Style there.', '노드 편집기에서 선 스타일을 골라 트리를 편집하세요.')), num(s, 'textureSpacing', t('Spacing Along Stroke', '스트로크 방향 간격'), { step: 0.1, min: 0.01 })]
    : [button(t('Use Nodes', '노드 사용'), () => app.op('linestyle.use_nodes'), { icon: 'ed-node', className: 'block', testid: 'linestyle-use-nodes' })]);
  const stylePanels = (s) => [
    panel('r-style-strokes', t('Line Style: Strokes', '선 스타일: 스트로크'), [named(s, 'linestyle-name'), ...strokeRows(s)], { closed: true, icon: 'gpencil' }),
    panel('r-style-color', t('Line Style: Color', '선 스타일: 색'), [colour(s, 'color', t('Base Color', '기본 색')), ...modifiers(s, 'color')], { closed: true, icon: 'gpencil' }),
    panel('r-style-alpha', t('Line Style: Alpha', '선 스타일: 알파'), [num(s, 'alpha', t('Base Transparency', '기본 투명도'), { step: 0.05, min: 0, max: 1, testid: 'line-alpha' }), ...modifiers(s, 'alpha')], { closed: true, icon: 'gpencil' }),
    panel('r-style-thickness', t('Line Style: Thickness', '선 스타일: 두께'), [
      num(s, 'thickness', t('Base Thickness', '기본 두께'), { step: 0.5, min: 0, testid: 'line-thickness' }), pick(s, 'thicknessPosition', [['CENTER', t('Center', '가운데')], ['INSIDE', t('Inside', '안쪽')], ['OUTSIDE', t('Outside', '바깥쪽')], ['RELATIVE', t('Relative', '비율로')]], t('Position', '위치')),
      s.thicknessPosition === 'RELATIVE' ? num(s, 'thicknessRatio', t('Ratio', '비율'), { step: 0.05, min: 0, max: 1 }) : null, ...modifiers(s, 'thickness'),
    ], { closed: true, icon: 'gpencil' }),
    panel('r-style-geometry', t('Line Style: Geometry', '선 스타일: 모양'), modifiers(s, 'geometry'), { closed: true, icon: 'gpencil' }),
    panel('r-style-texture', t('Line Style: Texture', '선 스타일: 텍스처'), texture(s), { closed: true, icon: 'gpencil' }),
  ];

  // ── the panels
  const set = f.sets[f.activeSet];
  const setList = f.sets.map((s, i) => h('div', { className: `slot${i === f.activeSet ? ' on' : ''}`, dataset: { testid: `lineset-${i}` }, onClick: () => { if (i === f.activeSet) return; f.activeSet = i; redraw(t('Active Line Set', '활성 선 묶음')); } },
    h('span', { className: 'name' }, s.name), act('scene.freestyle_lineset_move', 'up', t('Move up', '위로'), { index: i, direction: 'UP' }, `lineset-up-${i}`), act('scene.freestyle_lineset_move', 'down', t('Move down', '아래로'), { index: i, direction: 'DOWN' }, `lineset-down-${i}`),
    act('scene.freestyle_lineset_copy', 'duplicate', t('Duplicate', '복제'), { index: i }, `lineset-copy-${i}`), act('scene.freestyle_lineset_remove', 'close', t('Remove', '제거'), { index: i }, `lineset-remove-${i}`)));
  const script = f.mode === 'SCRIPT';
  const v = f.viewMap;
  const modules = () => panel('r-freestyle-modules', t('Style Modules', '스타일 모듈'), [
    ...f.modules.map((m, i) => sub(doc.texts?.find((x) => x.id === m.text)?.name ?? t('(missing)', '(없음)'), [
      chk(m, 'use', t('Use', '사용')), pick(m, 'text', (doc.texts ?? []).map((x) => [x.id, x.name]), t('Text', '텍스트')),
    ], [act('scene.freestyle_module_move', 'up', t('Move up', '위로'), { index: i, direction: 'UP' }, `module-up-${i}`), act('scene.freestyle_module_move', 'down', t('Move down', '아래로'), { index: i, direction: 'DOWN' }, `module-down-${i}`), act('scene.freestyle_module_remove', 'close', t('Remove', '제거'), { index: i }, `module-remove-${i}`)])),
    button(t('Add Style Module', '스타일 모듈 추가'), () => app.op('scene.freestyle_module_add'), { icon: 'add', className: 'block', testid: 'module-add' }),
    button(t('Open Style Module...', '스타일 모듈 파일 열기...'), () => app.op('scene.freestyle_module_open'), { icon: 'open', className: 'block', testid: 'module-open' }),
    noteLine(t('Modules are texts of the Text Editor, run in this order.', '모듈은 텍스트 편집기의 텍스트이며 이 순서로 실행됩니다.')),
  ], { icon: 'ed-text' });
  const sets = () => panel('r-linesets', t('Line Sets', '선 묶음'), [
    setList.length ? h('div', { className: 'slot-list' }, setList) : null,
    button(t('Add Line Set', '선 묶음 추가'), () => app.op('scene.freestyle_lineset_add'), { icon: 'add', className: 'block', testid: 'lineset-add' }),
    set ? [named(set, 'lineset-name'), chk(set, 'show', t('Show', '표시')), set.style ? selection(set) : [plainLook(set), button(t('Give It a Line Style', '선 스타일 주기'), () => app.op('scene.freestyle_lineset_style'), { icon: 'gpencil', className: 'block', testid: 'lineset-style' })]] : null,
  ], { icon: 'gpencil' });
  return [
    panel('r-freestyle', t('Freestyle', 'Freestyle'), [
      chk(f, 'enabled', t('Draw Lines', '선 그리기')),
      pick(f, 'mode', [['EDITOR', t('Line Sets', '선 묶음')], ['SCRIPT', t('Python Style Modules', 'Python 스타일 모듈')]], t('Control', '조작 방식')),
      chk(f, 'asPass', t('As Render Pass', '렌더 패스로')),
      script ? null : [opens(f, 'baseLines', t('Plain Lines', '단순한 선')), f.baseLines ? plainLook(f) : null],
      button(t('Export Strokes as SVG', '스트로크를 SVG로 내보내기'), () => app.op('render.freestyle_svg'), { icon: 'export', className: 'block', testid: 'freestyle-svg' }),
    ], { closed: true }),
    script ? modules() : sets(),
    ...(!script && set?.style ? stylePanels(set.style) : []),
    script || f.sets.some((s) => s.style) ? panel('r-viewmap', t('Edge Detection', '엣지 찾기'), [
      num(v, 'creaseAngle', t('Crease Angle', '크리즈 각도'), { step: 5, min: 0, max: 180, testid: 'viewmap-crease' }), chk(v, 'faceSmoothness', t('Face Smoothness', '면 부드러움')), chk(v, 'culling', t('Culling', '화면 밖 빼기')),
      opens(v, 'suggestiveContours', t('Suggestive Contours', '암시 윤곽')), v.suggestiveContours ? num(v, 'krEpsilon', t('Kr Derivative Epsilon', 'Kr 미분 한계'), { step: 0.01, min: 0 }) : null, chk(v, 'ridgesValleys', t('Ridges and Valleys', '능선과 골')),
      chk(v, 'materialBoundaries', t('Material Boundaries', '재질 경계')), num(v, 'sphereRadius', t('Sphere Radius', '구 반지름'), { step: 0.1, min: 0 }),
    ], { closed: true, icon: 'mesh' }) : null,
  ];
}

/** The colour lines take from a material, and which material has its say where two meet. */
export function materialLinePanel(mat, { num, col }) {
  mat.lineColor ??= [0, 0, 0];
  mat.lineAlpha ??= 1;
  mat.linePriority ??= 0;
  return panel('m-line', t('Freestyle Line', 'Freestyle 선'), [col(mat, 'lineColor', t('Line Color', '선 색')), num(mat, 'lineAlpha', t('Line Alpha', '선 알파'), { step: 0.05, min: 0, max: 1 }), num(mat, 'linePriority', t('Priority', '우선순위'), { int: true, step: 1, min: 0, max: 32767 })], { icon: 'gpencil', closed: true });
}

/** `save(name, blob, filters)` gives the file's name, or nothing when the person changed their mind. */
export function registerFreestyleOps(app, { save, fail }) {
  register({
    id: 'render.freestyle_svg', en: 'Freestyle Strokes (.svg)', ko: 'Freestyle 스트로크 (.svg)', icon: 'export', undo: false, poll: () => app.doc.objects.some((o) => o.type === 'CAMERA'),
    exec: () => {
      const { doc } = app;
      const f = freestyleOf(doc);
      const scene = buildRenderScene(doc, { images: app.images });
      if (scene.camera.pano) { app.status(t('A panoramic camera has no line drawing', '파노라마 카메라에는 선 그리기가 없습니다'), true); return 'CANCELLED'; }
      const troubles = [];
      const svg = freestyleSvg(doc, scene, f, { troubles });
      if (troubles.length) app.log(troubles.join('\n'), 'warning');
      if (!svg.includes('<path')) { app.status(t('There are no strokes to export', '내보낼 스트로크가 없습니다'), true); return 'CANCELLED'; }
      save('lines.svg', new Blob([svg], { type: 'image/svg+xml' }), [{ name: 'SVG', extensions: ['svg'] }])
        .then((target) => { if (target) app.status(t(`Exported ${target}`, `내보내기 완료: ${target}`)); })
        .catch((error) => fail(t('Could not export', '내보낼 수 없습니다'), error?.message ?? error));
      return undefined;
    },
  });
}
