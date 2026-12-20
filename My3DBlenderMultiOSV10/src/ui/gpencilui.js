// Drawings in the Properties editor: how a layer's strokes and fills look, the drawing's modifiers, and how objects, collections and materials take
// part in line art.
import { getObject, hookRest } from '../core/doc.js';
import { GP_MODIFIERS, gpModifierProps } from '../core/gpencil.js';
import { SEGMENTS, centreHook } from '../core/gpencilmods.js';
import { GP_STYLE, materialStyle, ownStyle } from '../core/gpencildata.js';
import { LAYER_LOOK } from '../core/gpencillook.js';
import { LINE_ART_USAGE } from '../core/lineartprops.js';
import { rampAt } from '../core/nodes-shade.js';
import { hsvToRgb, rgbToHsv } from '../core/nodes.js';
import { curveWidget } from './curvewidget.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { enumName, nameOf, propName, t } from './i18n.js';
import { openMenuBelow } from './menus.js';
import { rampField } from './nodefields.js';
import { button, colorField, noteLine, numField, panel, row, select, textField, toggle, vecField } from './widgets.js';

const LABELS = {
  lineType: ['Line Type', '선 종류'], facing: ['Faces', '향하는 쪽'], strokeStyle: ['Stroke Style', '선 채움'], strokeImage: ['Image', '이미지'], strokeMix: ['Mix Color', '색 섞기'], pixelSize: ['Pixel Size', '픽셀 크기'],
  alignment: ['Alignment', '정렬'], alignmentRotation: ['Rotation', '회전'], fillStyle: ['Fill Style', '채우기 방식'], gradientType: ['Gradient Type', '그라디언트 종류'], fillColor2: ['Second Color', '둘째 색'],
  fillOpacity2: ['Second Opacity', '둘째 불투명도'], flipFill: ['Flip Colors', '색 뒤집기'], fillImage: ['Image', '이미지'], fillMix: ['Mix Color', '색 섞기'], textureOffset: ['Location', '위치'], textureScale: ['Scale', '크기'],
  textureAngle: ['Rotation', '회전'], textureClamp: ['Clip Image', '이미지 한 번만'],
  sourceType: ['Source Type', '원본 종류'], sourceCollection: ['Collection', '컬렉션'], invertCollection: ['Invert Collection', '컬렉션 밖'], sourceObject: ['Object', '오브젝트'],
  contour: ['Contour', '윤곽'], silhouette: ['Silhouette', '실루엣'], invertSilhouette: ['Invert Silhouette', '실루엣 반전'], crease: ['Crease', '크리즈'], creaseAngle: ['Crease Threshold', '크리즈 한계 각도'],
  creaseOnSmooth: ['Crease on Smooth Faces', '부드러운 면의 크리즈'], creaseOnSharp: ['Crease on Sharp Edges', '날카로운 엣지의 크리즈'], intersection: ['Intersections', '교차선'], material: ['Material Borders', '재질 경계'],
  edgeMark: ['Edge Marks', '엣지 표시'], loose: ['Loose Edges', '떨어진 엣지'], looseAsContour: ['Loose Edges as Contour', '떨어진 엣지를 윤곽으로'], overlapTypes: ['Overlapping Edges as Contour', '겹친 종류마다 그리기'],
  lightObject: ['Light', '라이트'], lightContour: ['Light Contour', '빛 경계선'], shadow: ['Cast Shadow', '그림자 선'], shadowRegion: ['Shadow Region', '그림자 영역'], shadowNear: ['Near', '가까운 끝'], shadowFar: ['Far', '먼 끝'],
  shadowSize: ['Size', '크기'], instances: ['Instanced Objects', '인스턴스 포함'], clipBoundaries: ['Clipping Boundaries', '화면 밖 자르기'], overlappingEdges: ['Overlapping Edges', '겹친 엣지'], backFaceCulling: ['Force Backface Culling', '뒷면 무시'],
  customCamera: ['Custom Camera', '다른 카메라'], camera: ['Camera', '카메라'], overscan: ['Overscan', '화면 밖 여유'], trimToImage: ['Image Boundary Trimming', '이미지 테두리로 자르기'],
  occlusionRange: ['Range', '범위'], levelStart: ['Level', '가림 단계'], levelEnd: ['End', '끝'], materialMask: ['Material Mask', '재질 마스크'], materialMaskBits: ['Masks', '마스크'], materialMaskMatch: ['Exact Match', '정확히 일치'],
  intersectionMaskBits: ['Collection Masks', '컬렉션 마스크'], intersectionMaskMatch: ['Exact Match', '정확히 일치'], faceMark: ['Filter by Face Marks', '면 표시로 거르기'], faceMarkInvert: ['Invert', '반전'],
  faceMarkBoundaries: ['Boundaries', '경계만'], faceMarkKeepContour: ['Keep Contour', '윤곽은 남기기'], chainIntersections: ['Intersection With Contour', '교차선을 윤곽과 잇기'], chainAll: ['All Edges', '모든 엣지 잇기'],
  chainLoose: ['Loose Edges', '떨어진 엣지 잇기'], chainGeometry: ['Geometry Space', '3D 거리로'], chainThreshold: ['Image Threshold', '잇는 거리'], smoothTolerance: ['Smooth Tolerance', '매끄럽게'],
  splitAngle: ['Angle Splitting', '각도에서 나누기'], width: ['Line Width', '선 두께'], strength: ['Opacity', '불투명도'], depthOffset: ['Depth Offset', '깊이 오프셋'], offsetToCustomCamera: ['Towards Custom Camera', '다른 카메라 쪽으로'],
  sourceGroup: ['Filter Source', '원본 그룹 이름'], invertSourceGroup: ['Invert', '반전'], matchGroupNames: ['Match Output', '같은 이름으로'], outputGroup: ['Vertex Group', '버텍스 그룹'],
  mode: ['Mode', '방식'], fitMethod: ['Stroke Fit Method', '선에 맞추기'], uvOffset: ['Stroke Offset', '선 오프셋'], uvScale: ['Stroke Scale', '선 크기'], fillRotation: ['Fill Rotation', '채우기 회전'], fillOffset: ['Fill Offset', '채우기 오프셋'],
  fillScale: ['Fill Scale', '채우기 크기'], targetGroup: ['Vertex Group', '버텍스 그룹'], axis: ['Axis', '축'], space: ['Space', '공간'], minimumWeight: ['Minimum', '최소'], multiply: ['Multiply Weights', '가중치 곱하기'], invertOutput: ['Invert', '반전'],
  distanceStart: ['Distance Start', '시작 거리'], distanceEnd: ['Distance End', '끝 거리'],
  factor: ['Factor', '정도'], uniform: ['Uniform', '고르게'], thickness: ['Thickness', '두께'], weightAsFactor: ['Use Weight as Factor', '가중치를 정도로'], invertLayer: ['Invert Layer', '레이어 반대로'],
  useLayerPass: ['Filter by Layer Pass', '레이어 패스로 거르기'], layerPass: ['Layer Pass', '레이어 패스'], invertLayerPass: ['Invert Layer Pass', '레이어 패스 반대로'], invertMaterial: ['Invert Material', '재질 반대로'],
  useMaterialPass: ['Filter by Material Pass', '재질 패스로 거르기'], materialPass: ['Material Pass', '재질 패스'], invertMaterialPass: ['Invert Material Pass', '재질 패스 반대로'], group: ['Vertex Group', '버텍스 그룹'], invertGroup: ['Invert Group', '그룹 반대로'], useCurve: ['Custom Curve', '커브로 나누기'], curve: ['Curve', '커브'],
  location: ['Location', '위치'], rotation: ['Rotation', '회전'], scale: ['Scale', '크기'], strokeLocation: ['Offset per Stroke', '스트로크마다 위치'], strokeRotation: ['Rotation per Stroke', '스트로크마다 회전'], strokeScale: ['Scale per Stroke', '스트로크마다 크기'], uniformScale: ['Uniform Scale', '고른 크기'],
  seed: ['Seed', '시드'], strokeStep: ['Stroke Step', '스트로크 간격'], strokeStart: ['Offset', '시작 밀기'], strengthFactor: ['Strength', '불투명도'], thicknessFactor: ['Thickness', '두께'], uvFactor: ['UV', 'UV'], noiseScale: ['Noise Scale', '노이즈 크기'], noiseOffset: ['Noise Offset', '노이즈 밀기'],
  useRandom: ['Randomize', '무작위'], randomMode: ['Change', '바뀌는 때'], stepFrames: ['Step', '프레임 간격'], steps: ['Repeat', '반복'], position: ['Position', '위치'], uv: ['UV', 'UV'], keepShape: ['Keep Shape', '모양 유지'], smoothEnds: ['Smooth Ends', '끝도 부드럽게'],
  step: ['Iterations', '반복'], tolerance: ['Tolerance', '허용 오차'], length: ['Length', '길이'], sharp: ['Sharp Threshold', '날카로운 각도'], distance: ['Distance', '거리'], levels: ['Subdivisions', '세분 단계'], subdivisionType: ['Type', '종류'], count: ['Count', '개수'],
  replaceMaterial: ['Material Override', '재질 바꾸기'], useRelative: ['Relative Offset', '상대 오프셋'], relative: ['Factor', '비율'], useConstant: ['Constant Offset', '일정한 오프셋'], constant: ['Distance', '거리'], useObject: ['Object Offset', '오브젝트 오프셋'], object: ['Object', '오브젝트'],
  randomLocation: ['Random Offset', '무작위 위치'], randomRotation: ['Random Rotation', '무작위 회전'], randomScale: ['Random Scale', '무작위 크기'], transition: ['Transition', '바뀌는 방식'], align: ['Time Alignment', '시간 맞추기'], timeMode: ['Timing', '시간'], delay: ['Delay', '지연'], speed: ['Speed Factor', '속도'], maxGap: ['Max Gap', '가장 긴 쉼'],
  percentage: ['Factor', '비율'], useRange: ['Custom Range', '범위 정하기'], rangeStart: ['Start', '시작'], rangeEnd: ['End', '끝'], useFading: ['Fade', '서서히'], fade: ['Factor', '비율'], fadeThickness: ['Thickness', '두께'], fadeOpacity: ['Opacity', '불투명도'],
  colorMode: ['Affect', '대상'], tintMode: ['Tint Mode', '색 방식'], color: ['Color', '색'], ramp: ['Color Ramp', '색 램프'], radius: ['Radius', '반지름'], startFactor: ['Start', '시작'], endFactor: ['End', '끝'], startLength: ['Start', '시작'], endLength: ['End', '끝'], overshoot: ['Used Length', '쓰는 길이'],
  randomize: ['Randomize', '무작위'], randomStart: ['Random Start', '무작위 시작'], randomEnd: ['Random End', '무작위 끝'], randomOffset: ['Random Offset', '무작위 밀기'], useCurvature: ['Curvature', '휘어지게'], density: ['Point Density', '점 밀도'], segmentInfluence: ['Segment Influence', '마디 영향'], maxAngle: ['Filter Angle', '거르는 각도'], invertCurvature: ['Invert Curvature', '반대로 휘기'],
  offset: ['Offset', '오프셋'], segments: ['Segments', '구간'], duplicates: ['Duplicates', '겹 수'], useFade: ['Fade', '옅어지게'], fadeCenter: ['Center', '가운데'], keepLoop: ['Keep Loop', '되풀이'], hue: ['Hue', '색조'], saturation: ['Saturation', '채도'], value: ['Value', '명도'], spread: ['Spread Length', '벌림 길이'], skip: ['Skip Segments', '건너뛸 마디'],
  useVertexGroups: ['Vertex Groups', '버텍스 그룹'], useBoneEnvelopes: ['Bone Envelopes', '본 엔벌로프'], preserveVolume: ['Preserve Volume', '부피 유지'], bone: ['Bone', '본'], falloffType: ['Falloff', '감쇠'], falloffCurve: ['Falloff Curve', '감쇠 커브'], centerX: ['Center X', '중심 X'], centerY: ['Center Y', '중심 Y'], centerZ: ['Center Z', '중심 Z'], falloffUniform: ['Uniform Falloff', '고른 감쇠'],
  wrapMode: ['Snap Mode', '붙는 자리'], projectX: ['Axis X', 'X축'], projectY: ['Axis Y', 'Y축'], projectZ: ['Axis Z', 'Z축'], positive: ['Positive', '양의 방향'], negative: ['Negative', '음의 방향'], projectLimit: ['Limit', '한계 거리'], cullFace: ['Face Cull', '면 거르기'], invertCull: ['Invert Cull', '거르기 반대로'], auxiliaryTarget: ['Auxiliary Target', '보조 대상'], smoothFactor: ['Smooth Factor', '부드럽게'], smoothSteps: ['Repeat', '반복'],
  subdivision: ['Subdivisions', '둥근 모서리'], sampleLength: ['Sample Length', '점 사이 길이'], outlineMaterial: ['Outline Material', '윤곽 재질'], hardness: ['Factor', '비율'], name: ['Name', '이름'], dash: ['Dash', '선'], gap: ['Gap', '간격'], opacity: ['Opacity', '불투명도'], cyclic: ['Cyclic', '닫힘'], start: ['Start Frame', '시작 프레임'], end: ['End Frame', '끝 프레임'], repeat: ['Repeat', '반복'],
  showStroke: ['Stroke', '선'], alpha: ['Opacity', '불투명도'], showFill: ['Fill', '채우기'], fillColor: ['Fill Color', '채우기 색'], fillAlpha: ['Fill Opacity', '채우기 불투명도'], hide: ['Hide', '숨기기'], lock: ['Lock', '잠금'], ghost: ['Leave Out of Ghosts', '비친 그림에서 빼기'], strokeHoldout: ['Stroke Holdout', '선으로 뚫기'], fillHoldout: ['Fill Holdout', '채우기로 뚫기'],pass: ['Pass Index', '패스 번호'],
};
/** What a name means where it is not what it usually is. */
const WITHIN = { material: ['Material', '재질'], layer: ['Layer', '레이어'], mode: ['Mode', '방식'] };
const label = (key, p = null) => (p && WITHIN[key] ? t(...WITHIN[key]) : LABELS[key] ? t(...LABELS[key]) : propName(key));
const NAMES = {
  LINE: ['Line', '선'], DOTS: ['Dots', '점'], SQUARES: ['Squares', '사각형'], PLANE: ['Drawing Plane', '그린 평면'], CAMERA: ['Camera', '카메라'], SOLID: ['Solid', '단색'], TEXTURE: ['Texture', '텍스처'], GRADIENT: ['Gradient', '그라디언트'],
  LINEAR: ['Linear', '선형'], RADIAL: ['Radial', '방사형'], PATH: ['Path', '선을 따라'], OBJECT: ['Object', '오브젝트'], FIXED: ['Fixed', '고정'], COLLECTION: ['Collection', '컬렉션'], SCENE: ['Scene', '장면'],
  GROUP: ['Group', '묶음 전체'], INDIVIDUAL: ['Individual', '오브젝트마다'], ILLUMINATED: ['Illuminated', '밝은 쪽'], SHADED: ['Shaded', '그늘 쪽'], ILLUMINATED_ENCLOSED: ['Illuminated (Enclosed Shapes)', '밝은 쪽 (닫힌 모양)'],
  INHERIT: ['Inherit', '물려받기'], INCLUDE: ['Include', '포함'], OCCLUSION_ONLY: ['Occlusion Only', '가리기만'], EXCLUDE: ['Exclude', '제외'], INTERSECTION_ONLY: ['Intersection Only', '교차선만'], NO_INTERSECTION: ['No Intersection', '교차선 없음'],
  FORCE_INTERSECTION: ['Force Intersection', '교차선 강제'], STROKE: ['Stroke', '선'], FILL: ['Fill', '채우기'], STROKE_AND_FILL: ['Stroke & Fill', '선과 채우기'], CONSTANT_LENGTH: ['Constant Length', '일정한 길이'], FIT_STROKE: ['Stroke Length', '선 길이에 맞춤'],
  NONE: ['None', '없음'],
  LAYER: ['Layer', '레이어'], MATERIAL: ['Material', '재질'], STEP: ['Steps', '프레임 간격'], KEYFRAME: ['Keyframes', '키프레임'], RANDOM: ['Random', '무작위'], ADAPTIVE: ['Adaptive', '모양에 맞춰'], SAMPLE: ['Sample', '고른 간격'], MERGE: ['Merge', '가까운 점 합치기'], SEQUENTIAL: ['Sequential', '차례로'], CONCURRENT: ['Concurrent', '한꺼번에'], ADDITIVE: ['Additive', '더해진 것만'],
  GROW: ['Grow', '자라기'], SHRINK: ['Shrink', '줄기'], FADE: ['Vanish', '사라지기'], DRAWSPEED: ['Natural Drawing Speed', '그린 속도대로'], FRAMES: ['Number of Frames', '프레임 수'], PERCENTAGE: ['Percentage Factor', '비율'], NORMAL: ['Regular', '앞으로'], REVERSE: ['Reverse', '거꾸로'], FIX: ['Fixed Frame', '한 프레임'], PINGPONG: ['Ping Pong', '왕복'], CHAIN: ['Chain', '구간 잇기'],
  DEFORM: ['Deform', '변형'], SEGMENTS: ['Segments', '마디'], FILLS: ['Fills', '채우기'], HARDNESS: ['Hardness', '단단함'],
};
const named = (v) => (NAMES[v] ? t(...NAMES[v]) : enumName(v));

/** Line art's settings by what they are about. Those before the first group stand open at the top. */
const LINE_ART_GROUPS = [
  [null, ['sourceType', 'sourceCollection', 'sourceObject', 'invertCollection']],
  ['Edge Types', '엣지 종류', ['contour', 'silhouette', 'invertSilhouette', 'crease', 'creaseAngle', 'creaseOnSmooth', 'creaseOnSharp', 'intersection', 'material', 'edgeMark', 'loose', 'looseAsContour', 'overlapTypes']],
  ['Line', '선', ['width', 'strength', 'depthOffset', 'offsetToCustomCamera']],
  ['Light Reference', '빛 기준', ['lightObject', 'lightContour', 'shadow', 'shadowRegion', 'shadowNear', 'shadowFar', 'shadowSize']],
  ['Geometry Processing', '지오메트리 처리', ['customCamera', 'camera', 'instances', 'clipBoundaries', 'overlappingEdges', 'backFaceCulling', 'overscan', 'trimToImage']],
  ['Occlusion', '가림', ['levelStart', 'occlusionRange', 'levelEnd', 'materialMask', 'materialMaskBits', 'materialMaskMatch']],
  ['Intersection', '교차', ['intersectionMaskBits', 'intersectionMaskMatch']],
  ['Face Mark Filtering', '면 표시 거르기', ['faceMark', 'faceMarkInvert', 'faceMarkBoundaries', 'faceMarkKeepContour']],
  ['Chaining', '선 잇기', ['chainIntersections', 'chainAll', 'chainLoose', 'chainGeometry', 'chainThreshold', 'smoothTolerance', 'splitAngle']],
  ['Vertex Weight Transfer', '가중치 옮기기', ['sourceGroup', 'invertSourceGroup', 'matchGroupNames', 'outputGroup']],
];

/** Rows for a table of settings, whatever each one is. */
function forms(app, root, obj = null) {
  const { doc } = app;
  /** A choice that shows other rows gives up the focus, so that the panel is built anew. */
  const commit = (target, key, v) => { target[key] = v; if (key === 'object' && target.type === 'HOOK' && target.full) { const rest = v && hookRest(app.doc, obj, v); if (rest) { target.bound = rest; centreHook(target); } else delete target.bound; } root.ownerDocument.activeElement?.blur(); app.changed(label(key), true); };
  const pick = (target, key, value, options, title = label(key)) => row(title, select({ value, options, testid: `prop-${key}`, onChange: (v) => commit(target, key, v || (typeof value === 'string' && options[0]?.[0] === '' ? '' : null)) }));
  const none = [null, t('(none)', '(없음)')];
  const bits = (target, key, title = label(key)) => row(title, h('div', { className: 'mask-bits' }, Array.from({ length: 8 }, (_, i) => h('button', {
    type: 'button', className: `icon-btn${target[key]?.[i] ? ' on' : ''}`, 'aria-pressed': String(Boolean(target[key]?.[i])), dataset: { testid: `${key}-${i}` }, title: `${title} ${i + 1}`,
    onClick: () => { const next = Array.from({ length: 8 }, (_x, k) => Boolean(target[key]?.[k])); next[i] = !next[i]; commit(target, key, next); },
  }, String(i + 1)))));
  const field = (target, key, p) => {
    if (target[key] === undefined) target[key] = Array.isArray(p.def) ? [...p.def] : p.def;
    if (p.hidden || (p.when && !p.when(target))) return null;
    const value = target[key];
    if (p.bits) return bits(target, key);
    if (p.layer) return pick(target, key, value ?? '', [['', t('(all)', '(전체)')], ...obj.data.layers.map((l) => [l.name, l.name]), ...(obj.data.layerGroups ?? []).map((g) => [g.name, `${g.name} ${t('(group)', '(그룹)')}`])], label(key, p));
    if (p.group) return pick(target, key, value ?? '', [['', t('(none)', '(없음)')], ...[...new Set([...(obj.data.groups ?? []), ...(value ? [value] : [])])].map((g) => [g, g])], label(key));
    if (p.material) return pick(target, key, value, [none, ...doc.materials.map((m) => [m.id, m.name])], label(key, p));
    if (p.slot) { const first = p.slot === 1 ? 1 : 0; return row(label(key), select({ value: String(value), testid: `prop-${key}`, options: [[String(first - 1), t('(as it is)', '(그대로)')], ...obj.materials.map((id, i) => [String(i + first), doc.materials.find((m) => m.id === id)?.name ?? `${t('Slot', '슬롯')} ${i + 1}`])], onChange: (v) => commit(target, key, Number(v)) })); }
    if (p.bone) { const rig = getObject(doc, target[p.bone]); return rig?.type === 'ARMATURE' ? pick(target, key, value ?? '', [['', t('(none)', '(없음)')], ...rig.data.bones.map((b) => [b.name, b.name])]) : null; }
    if (p.curve) return [noteLine(label(key)), curveWidget({ id: `${obj.id}-${key}`, type: 'LINE', values: target }, (final) => app.changed(label(key), final), { single: true, field: key })];
    if (p.ramp) return [
      row(t('Interpolation', '보간'), select({ value: target[key].interpolation, testid: 'prop-ramp-interpolation', options: ['LINEAR', 'CONSTANT', 'EASE', 'CARDINAL', 'B_SPLINE'].map((x) => [x, enumName(x)]), onChange: (v) => commit(target[key], 'interpolation', v) })),
      rampField({ id: `${obj.id}-${key}`, type: 'LINE', values: target[key] }, (x) => rampAt(target[key], x, { rgbToHsv, hsvToRgb }), { changed: (title, final) => app.changed(title, final), reshape: () => { root.ownerDocument.activeElement?.blur(); app.changed(label(key), true); } }),
    ];
    if (p.segments) return segments(target, p.segments);
    if (p.color) return row(label(key), colorField({ value, testid: `prop-${key}`, onChange: (v, final) => { target[key] = v; app.changed(label(key), final); } }));
    if (Array.isArray(p.def)) return [noteLine(label(key)), vecField({ value: [...value], step: p.step ?? 0.1, testid: `prop-${key}`, onChange: (next, final) => { target[key] = next; app.changed(label(key), final); } })];
    if (p.image) return pick(target, key, value, [none, ...doc.images.map((i) => [i.id, i.name])]);
    if (p.collection) return pick(target, key, value, [[null, t('(whole scene)', '(장면 전체)')], ...doc.collections.map((c) => [c.id, c.name])]);
    if (p.object !== undefined) return pick(target, key, value, [none, ...doc.objects.filter((o) => o.id !== doc.activeId && (p.object === true || o.type === p.object)).map((o) => [o.id, o.name])]);
    if (p.options) return pick(target, key, value, p.options.map((o) => [o, named(o)]));
    if (typeof p.def === 'boolean') return toggle({ value, label: label(key), testid: `prop-${key}`, onChange: (v) => commit(target, key, v) });
    if (typeof p.def === 'number') return row(label(key), numField({ value, testid: `prop-${key}`, step: p.step ?? 0.1, min: p.min, max: p.max, int: p.int, onChange: (v, final) => { target[key] = v; app.changed(label(key), final); } }));
    return row(label(key), textField({ value: value ?? '', testid: `prop-${key}`, onChange: (v) => commit(target, key, v) }));
  };
  /** The pieces a dash or a time modifier goes through in turn. */
  const segments = (m, type) => {
    const at = obj.data.modifiers.indexOf(m);
    const id = `object.grease_pencil_${type === 'DASH' ? 'dash' : 'time'}_modifier_segment`;
    const act = (what, glyph, title, props, testid) => h('button', { type: 'button', className: 'icon-btn', title, 'aria-label': title, dataset: { testid }, onClick: (e) => { e.stopPropagation(); app.op(`${id}_${what}`, { at, ...props }); } }, icon(glyph, 12));
    return [...m.segments.map((s, i) => panel(`gp-seg-${at}-${i}`, s.name || `${i + 1}`, all(s, SEGMENTS[type]), { actions: [
      ...(i > 0 ? [act('move', 'up', t('Move Up', '위로'), { index: i, type: 'UP' }, `gp-seg-up-${at}-${i}`)] : []),
      ...(i < m.segments.length - 1 ? [act('move', 'down', t('Move Down', '아래로'), { index: i, type: 'DOWN' }, `gp-seg-down-${at}-${i}`)] : []),
      act('remove', 'close', t('Remove', '제거'), { index: i }, `gp-seg-remove-${at}-${i}`),
    ] })), button(t('Add Segment', '구간 추가'), () => app.op(`${id}_add`, { at }), { icon: 'add', className: 'block', testid: `gp-seg-add-${at}` })];
  };
  const all = (target, props) => Object.entries(props).flatMap(([key, p]) => field(target, key, p)).filter(Boolean);
  return { field, all, bits, pick, commit };
}

const STROKE_LOOK = ['lineType', 'facing', 'strokeStyle', 'strokeImage', 'strokeMix', 'pixelSize', 'alignment', 'alignmentRotation'];

/** Which settings of a look count just now. */
function wantedOf(look) {
  const textured = look.strokeStyle === 'TEXTURE';
  const shaped = look.lineType && look.lineType !== 'LINE';
  const filled = look.fillStyle ?? 'SOLID';
  return {
    strokeImage: textured, strokeMix: textured, pixelSize: textured && !shaped, alignment: shaped, alignmentRotation: shaped,
    gradientType: filled === 'GRADIENT', fillColor2: filled === 'GRADIENT', fillOpacity2: filled === 'GRADIENT', flipFill: filled === 'GRADIENT', fillImage: filled === 'TEXTURE',
    fillMix: filled !== 'SOLID', textureOffset: filled !== 'SOLID', textureScale: filled !== 'SOLID', textureAngle: filled !== 'SOLID', textureClamp: filled === 'TEXTURE',
  };
}
/** The look of the layer in hand, beyond its colours. */
export function layerLookPanels(app, layer, root) {
  const { field } = forms(app, root);
  const wanted = wantedOf(layer);
  const rows = (keys) => keys.filter((k) => !(k in wanted) || wanted[k]).flatMap((k) => field(layer, k, LAYER_LOOK[k])).filter(Boolean);
  return [
    panel('d-gp-stroke-look', t('Stroke Look', '선 모양'), rows(STROKE_LOOK), { icon: 'gpencil', closed: true }),
    panel('d-gp-fill-look', t('Fill Look', '채우기 모양'), rows(Object.keys(LAYER_LOOK).filter((k) => !STROKE_LOOK.includes(k))), { icon: 'material', closed: true }),
  ];
}
/** How a material draws strokes. A material that says nothing of it draws in its base colour, and keeps a look of its own from the first change on. */
export function strokeMaterialPanels(app, mat, root) {
  const { field } = forms(app, root);
  const look = materialStyle(mat);
  const target = new Proxy(look, { set: (_, k, v) => { look[k] = v; ownStyle(mat)[k] = v; return true; } });
  const wanted = wantedOf(look);
  const rows = (keys) => keys.filter((k) => !(k in wanted) || wanted[k]).flatMap((k) => field(target, k, GP_STYLE[k])).filter(Boolean);
  return [
    panel('m-gp-stroke', t('Stroke', '선'), rows(['showStroke', ...(look.showStroke ? ['color', 'alpha', ...STROKE_LOOK, 'strokeHoldout'] : [])]), { icon: 'gpencil' }),
    panel('m-gp-fill', t('Fill', '채우기'), rows(['showFill', ...(look.showFill ? ['fillColor', 'fillAlpha', ...Object.keys(LAYER_LOOK).filter((k) => !STROKE_LOOK.includes(k)), 'fillHoldout'] : [])]), { icon: 'fill' }),
    panel('m-gp-options', t('Drawing Options', '그리기 옵션'), rows(['hide', 'lock', 'ghost', 'pass']), { icon: 'settings', closed: true }),
  ];
}

/** A drawing's modifiers, each with its settings. */
export function drawingModifiers(app, data, root) {
  const obj = app.doc.objects.find((o) => o.data === data);
  const { field, all, commit } = forms(app, root, obj);
  /** Every setting of a modifier, and in a panel of their own those that say what it works on. */
  const full = (m, index) => {
    const { influence } = GP_MODIFIERS[m.type];
    const props = gpModifierProps(m);
    const rows = (inside) => all(m, Object.fromEntries(Object.entries(props).filter(([k]) => influence.includes(k) === inside)));
    return [
      ...rows(false),
      ...(m.type === 'HOOK' && m.object ? [button(t('Reset', '다시 맞추기'), () => app.op('gpencil.hook_reset', { index }), { icon: 'refresh', className: 'block', testid: `gp-hook-reset-${index}` })] : []),
      ...(influence.length ? [panel(`gp-mod-${index}-influence`, t('Influence', '영향'), rows(true), { closed: !influence.some((k) => m[k] && typeof m[k] !== 'number' && !/^curve$/.test(k)) })] : []),
    ];
  };
  const list = data.modifiers ?? [];
  const act = (id, glyph, title, props, testid) => h('button', { type: 'button', className: 'icon-btn', title, 'aria-label': title, dataset: { testid }, onClick: (e) => { e.stopPropagation(); app.op(id, props); } }, icon(glyph, 12));
  const lineArt = (m, index) => {
    const { props } = GP_MODIFIERS.LINEART;
    const baked = m.baked ? Object.keys(m.baked).length : 0;
    const rows = (keys) => keys.flatMap((k) => field(m, k, props[k])).filter(Boolean);
    return [
      ...LINE_ART_GROUPS.flatMap((g) => (g[0] ? [panel(`gp-mod-${index}-${g[0]}`, t(g[0], g[1]), rows(g[2]), { closed: g[0] !== 'Edge Types' && g[0] !== 'Line' })] : rows(g[1]))),
      panel(`gp-mod-${index}-bake`, t('Bake', '베이크'), [
        noteLine(baked ? t(`${baked} frames baked`, `${baked}프레임 베이크됨`) : t('Follows the scene by itself', '장면을 따라 스스로 바뀝니다')),
        h('div', { className: 'btn-row' },
          button(t('Bake', '베이크'), () => app.op('object.lineart_bake_strokes'), { icon: 'physics', testid: 'lineart-bake' }),
          button(t('Clear', '지우기'), () => app.op('object.lineart_clear'), { icon: 'close', testid: 'lineart-clear', disabled: !baked })),
        h('div', { className: 'btn-row' }, button(t('Bake All', '모두 베이크'), () => app.op('object.lineart_bake_strokes', { bake_all: true }), { icon: 'physics', testid: 'lineart-bake-all' })),
        h('div', { className: 'btn-row' }, button(t('Clear All', '모두 지우기'), () => app.op('object.lineart_clear', { clear_all: true }), { icon: 'close', testid: 'lineart-clear-all' })),
      ], { closed: !baked }),
    ];
  };
  return panel('d-gp-mods', t('Grease Pencil Modifiers', '그리스 펜슬 모디파이어'), [
    ...list.map((m, index) => panel(`gp-mod-${index}`, `${nameOf(GP_MODIFIERS[m.type])}${/\.\d{3}$/.exec(m.name ?? '')?.[0] ?? ''}`, [
      toggle({ value: m.enabled !== false, label: t('Enabled', '켜기'), testid: 'prop-enabled', onChange: (v) => commit(m, 'enabled', v) }),
      ...(m.full && m.type !== 'LINEART' ? full(m, index) : [row(t('Layer', '레이어'), select({ value: m.layer ?? '', testid: 'gp-mod-layer', options: [['', m.type === 'LINEART' ? t('(first)', '(첫 레이어)') : t('(all)', '(전체)')], ...data.layers.map((l) => [l.name, l.name])], onChange: (v) => commit(m, 'layer', v) })),
      ...(data.groups?.length && m.type !== 'LINEART' ? [row(t('Group', '그룹'), select({ value: m.group ?? '', options: [['', t('(all points)', '(모든 점)')], ...data.groups.map((g) => [g, g])], onChange: (v) => commit(m, 'group', v) }))] : []),
      ...(m.type === 'LINEART' ? lineArt(m, index) : all(m, gpModifierProps(m)))]),
    ], { icon: 'modifier', actions: [
      h('button', { type: 'button', className: 'icon-btn', title: t('More', '더 보기'), 'aria-label': t('More', '더 보기'), dataset: { testid: `gp-mod-more-${index}` }, onClick: (e) => {
        e.stopPropagation();
        const item = (text, glyph, id, props) => ({ label: text, icon: glyph, testid: `gp-mod-${glyph}`, onClick: () => app.op(id, { index, ...props }) });
        openMenuBelow(e.currentTarget, [
          item(t('Apply', '적용'), 'check', 'gpencil.modifier_apply'),
          ...(data.layers.some((l) => l.keyed) ? [item(t('Apply to All Keyframes', '모든 키프레임에 적용'), 'keyframe', 'gpencil.modifier_apply', { all_keyframes: true })] : []),
          item(t('Duplicate', '복제'), 'duplicate', 'gpencil.modifier_copy'),
          ...(index > 0 ? [item(t('Move Up', '위로'), 'up', 'gpencil.modifier_move', { direction: 'UP' })] : []),
          ...(index < list.length - 1 ? [item(t('Move Down', '아래로'), 'down', 'gpencil.modifier_move', { direction: 'DOWN' })] : []),
        ]);
      } }, icon('down', 12)),
      act('gpencil.modifier_remove', 'close', t('Remove', '제거'), { index }, `gp-mod-remove-${index}`),
    ] })),
    button(t('Add Modifier', '모디파이어 추가'), (e) => openMenuBelow(e.currentTarget, Object.entries(GP_MODIFIERS).map(([type, spec]) => ({ label: nameOf(spec), icon: 'modifier', onClick: () => app.op('gpencil.modifier_add', { type }) }))), { icon: 'add', className: 'block', testid: 'gp-mod-add' }),
  ], { icon: 'modifier' });
}

const PRIORITY = { def: 0, min: 0, max: 255, int: true, step: 1 };
/** A priority that counts only when it is switched on: without one, the next in line has its say. */
const priority = (app, target, { field, commit }) => [
  toggle({ value: target.intersectionPriority != null, label: t('Intersection Priority', '교차선 우선순위'), testid: 'lineart-priority-on', onChange: (v) => commit(target, 'intersectionPriority', v ? 0 : null) }),
  target.intersectionPriority != null ? field(target, 'intersectionPriority', PRIORITY) : null,
];
const usage = (target, { pick }) => row(t('Usage', '쓰임'), select({ value: target.usage ?? 'INHERIT', testid: 'lineart-usage', options: LINE_ART_USAGE.map((u) => [u, named(u)]), onChange: (v) => pick(target, v) }));

/** How an object, and the collection it is in, take part in line art. What is not touched is not written to the file. */
export function lineArtPanel(app, obj, root) {
  const form = forms(app, root);
  /** The settings as they would be: they join the owner when first changed. */
  const held = (owner, def) => new Proxy(owner.lineArt ?? def, { get: (o, k) => o[k], set: (o, k, v) => { o[k] = v; owner.lineArt = o; return true; } });
  const own = held(obj, {});
  const collection = app.doc.collections.find((c) => c.id === obj.collection);
  const group = collection && held(collection, {});
  const choose = { ...form, pick: (target, v) => form.commit(target, 'usage', v) };
  return panel('ob-lineart', t('Line Art', '라인 아트'), [
    usage(own, choose),
    toggle({ value: own.creaseOn, label: t('Own Crease Threshold', '자기 크리즈 한계'), testid: 'lineart-crease-on', onChange: (v) => form.commit(own, 'creaseOn', v) }),
    own.creaseOn ? row(t('Angle', '각도'), numField({ value: own.crease ?? 140, testid: 'lineart-crease', step: 5, min: 0, max: 180, onChange: (v, final) => { own.crease = v; app.changed(t('Crease Threshold', '크리즈 한계'), final); } })) : null,
    ...priority(app, own, form),
    ...(group ? [h('div', { className: 'sub-panel' }, h('div', { className: 'sub-head' }, h('span', { className: 'name' }, `${t('Collection', '컬렉션')}: ${collection.name}`)), [
      usage(group, choose),
      form.bits(group, 'intersectionMask', t('Masks', '마스크')),
      ...priority(app, group, form),
    ])] : []),
  ], { icon: 'gpencil', closed: !obj.lineArt });
}

/** What a material says to line art: which lines lie behind it, how much it hides, and whose intersection it is. */
export function materialLineArtPanel(app, mat, root) {
  const form = forms(app, root);
  const held = new Proxy(mat.lineArt ?? {}, { get: (o, k) => o[k], set: (o, k, v) => { o[k] = v; mat.lineArt = o; return true; } });
  return panel('m-lineart', t('Line Art', '라인 아트'), [
    toggle({ value: held.maskOn, label: t('Material Mask', '재질 마스크'), testid: 'lineart-mask-on', onChange: (v) => form.commit(held, 'maskOn', v) }),
    held.maskOn ? form.bits(held, 'mask', t('Masks', '마스크')) : null,
    row(t('Levels', '가림 단계'), numField({ value: held.occlusion ?? 1, testid: 'lineart-occlusion', step: 1, min: 0, max: 128, int: true, onChange: (v, final) => { held.occlusion = v; app.changed(t('Levels', '가림 단계'), final); } })),
    ...priority(app, held, form),
  ], { icon: 'gpencil', closed: !mat.lineArt });
}
