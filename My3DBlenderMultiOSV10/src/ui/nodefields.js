// The settings inside a node's box: choices, switches, numbers, names, curves and the colour ramp, from what the node's type says
// it has (`options`, `flags`, `fields`, `curve`; `shows` tells which count now). And the typed-in value of a socket with no link.
import { mapped } from '../core/gn/mapping.js';
import { nodeCurve } from '../core/nodes-shade.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { enumName, getLanguage, t } from './i18n.js';
import { colorField, numField, select, textField, toggle, vecField } from './widgets.js';
import { COMP_CHOICES, COMP_SETTINGS } from './compnames.js';
import { scriptProblem } from '../core/oslnode.js';

const NS = 'http://www.w3.org/2000/svg';
const DEG = 180 / Math.PI;

/** Setting names: [English, Korean]. */
const NAMES = {
  distribution: ['Distribution', '분포'], subsurface_method: ['Subsurface Method', '서브서피스 방식'], falloff: ['Method', '방식'], fresnel_type: ['Fresnel', '프레넬'], component: ['Component', '성분'], model: ['Model', '모델'], parametrization: ['Color By', '색 지정 방식'],
  sky_type: ['Sky Model', '하늘 모델'], sun_disc: ['Sun Disc', '태양 원반'], sun_direction: ['Sun Direction', '태양 방향'], turbidity: ['Turbidity', '탁도'], ground_albedo: ['Ground Albedo', '지면 반사율'], sun_size: ['Sun Size', '태양 크기'], sun_intensity: ['Sun Intensity', '태양 세기'], sun_elevation: ['Sun Elevation', '태양 고도'], sun_rotation: ['Sun Rotation', '태양 방위'],
  altitude: ['Altitude (m)', '해발 고도 (m)'], air_density: ['Air', '공기'], dust_density: ['Dust', '먼지'], ozone_density: ['Ozone', '오존'],
  noise_dimensions: ['Dimensions', '차원'], voronoi_dimensions: ['Dimensions', '차원'], gabor_type: ['Dimensions', '차원'], noise_type: ['Type', '종류'], normalize: ['Normalize', '정규화'], feature: ['Feature', '특징'], distance: ['Distance', '거리 계산'], gradient_type: ['Gradient', '그라디언트'],
  interpolation: ['Interpolation', '보간'], projection: ['Projection', '투영'], extension: ['Outside', '그림 밖'], colorspace: ['Color Space', '색 공간'], projection_blend: ['Blend', '섞기'], wave_type: ['Waves', '물결'], bands_direction: ['Direction', '방향'], rings_direction: ['Direction', '방향'], wave_profile: ['Profile', '단면'], turbulence_depth: ['Depth', '깊이'],
  offset: ['Offset', '오프셋'], offset_frequency: ['Offset Every', '오프셋 간격'], squash: ['Squash', '눌림'], squash_frequency: ['Squash Every', '눌림 간격'],
  blend: ['Blending', '블렌딩'], blend_type: ['Blending', '블렌딩'], use_clamp: ['Clamp', '범위 제한'], clamp: ['Clamp', '범위 제한'], clamp_factor: ['Clamp Factor', '계수 제한'], clamp_result: ['Clamp Result', '결과 제한'], clamp_type: ['Clamp By', '제한 방식'], data_type: ['Data Type', '데이터 종류'], factor_mode: ['Factor', '계수'], interpolation_type: ['Interpolation', '보간'],
  color_mode: ['Color Mode', '색 방식'], hue_interpolation: ['Hue', '색조 경로'], mode: ['Mode', '방식'], operation: ['Operation', '연산'], vector_type: ['Type', '종류'], convert_from: ['From', '원본 좌표'], convert_to: ['To', '대상 좌표'], rotation_type: ['Rotate By', '회전 방식'], axis: ['Axis', '축'], invert: ['Invert', '반전'], space: ['Space', '좌표계'], direction: ['Direction', '방향'], direction_type: ['Direction', '방향'], uv_map: ['UV Map', 'UV 맵'],
  phase: ['Phase', '산란 함수'], density_attribute: ['Density Grid', '밀도 그리드'], color_attribute: ['Color Grid', '색 그리드'], temperature_attribute: ['Temperature Grid', '온도 그리드'],
  object: ['Object', '오브젝트'], samples: ['Samples', '샘플'], inside: ['Inside', '안쪽'], only_local: ['Only Local', '자기 자신만'], attribute_type: ['Read From', '읽는 곳'], attribute_name: ['Name', '이름'], method: ['Method', '방법'], use_hdr: ['HDR', 'HDR'], prefilter: ['Prefilter', '사전 필터'], quality: ['Quality', '품질'], layer_name: ['Attribute', '속성'], use_pixel_size: ['Pixel Size', '픽셀 단위'], use_tips: ['Use Tips', '끝부분 사용'],
  point_source: ['Points', '점'], particle_color_source: ['Color From', '색 원본'], vertex_color_source: ['Color From', '색 원본'], vertex_attribute_name: ['Attribute', '속성'], radius: ['Radius', '반지름'],
  input_type: ['Input Type', '입력 종류'], extend: ['Extend', '바깥쪽 연장'], pivot_axis: ['Pivot Axis', '회전 중심 축'], primary_axis: ['Primary Axis', '첫째 축'], secondary_axis: ['Secondary Axis', '둘째 축'], rounding_mode: ['Rounding', '반올림 방식'], boolean: ['Boolean', '불리언'], value: ['Color', '색'], integer: ['Integer', '정수'],
  rotation_euler: ['Rotation', '회전'], string: ['Text', '텍스트'], vector: ['Vector', '벡터'], rotation_space: ['Space', '좌표계'], domain: ['Domain', '도메인'], transform_space: ['Space', '좌표계'], handle_type: ['Handle Type', '핸들 종류'], spline_type: ['Spline Type', '스플라인 종류'], distribute_method: ['Distribution', '분포'],
  color_id: ['Color', '색'], draw_style: ['Style', '모양'], use_translation_x: ['Move X', 'X 이동'], use_translation_y: ['Move Y', 'Y 이동'], use_translation_z: ['Move Z', 'Z 이동'], use_rotation_x: ['Rotate X', 'X 회전'], use_rotation_y: ['Rotate Y', 'Y 회전'], use_rotation_z: ['Rotate Z', 'Z 회전'], use_scale_x: ['Scale X', 'X 크기'],
  use_scale_y: ['Scale Y', 'Y 크기'], use_scale_z: ['Scale Z', 'Z 크기'], collection: ['Collection', '컬렉션'], image: ['Image', '이미지'], material: ['Material', '재질'], solver: ['Solver', '풀이 방식'], fill_type: ['Fill', '채우기'], count_mode: ['Count', '개수 방식'], resolution_mode: ['Resolution', '해상도'],
  target_element: ['Target', '대상 요소'], mapping: ['Mapping', '매핑'], pattern_mode: ['Match', '이름 찾기'], keep_last_segment: ['Keep Last Segment', '마지막 구간 유지'], use_all_curves: ['All Curves', '모든 커브'], interpolation_mode: ['Interpolation', '보간'], scale_mode: ['Scale', '크기 방식'], depth_order: ['Depth Order', '깊이 순서'], overflow: ['Overflow', '넘침 처리'],
  align_x: ['Align X', '가로 정렬'], align_y: ['Align Y', '세로 정렬'], pivot_mode: ['Pivot', '중심점'], font: ['Font', '글꼴'], uv_smooth: ['UV Smooth', 'UV 부드럽게'], boundary_smooth: ['Boundary Smooth', '경계 부드럽게'], selection_type: ['Type', '종류'], quad_method: ['Quad Method', '사각형 방식'], ngon_method: ['N-gon Method', '다각형 방식'],
  warning_type: ['Type', '종류'],
  inspection_index: ['Inspection Index', '들여다볼 회차'], use_legacy_normal: ['Legacy Normal', '이전 방식 노멀'], legacy_corner_normals: ['Legacy Corner Normals', '이전 방식 코너 노멀'],
};
/** Choices whose Korean names only nodes use. */
const KO = {
  NEURAL: '신경망', ACCURATE: '정확하게', FAST: '빠르게', BALANCED: '균형', HIGH: '높음', FOLLOW_SCENE: '씬 설정대로',
  MULTI_GGX: '다중 산란 GGX', BECKMANN: '베크만', ASHIKHMIN_SHIRLEY: '애시크민-셜리', ASHIKHMIN: '애시크민', MICROFIBER: '미세 섬유', BURLEY: '크리스텐슨-벌리', RANDOM_WALK: '랜덤 워크', RANDOM_WALK_SKIN: '랜덤 워크 (피부)',
  NISHITA: '니시타', PREETHAM: '프리덤', HOSEK_WILKIE: '호섹-윌키', GRADIENT: '그라디언트', FBM: 'fBM', MULTIFRACTAL: '멀티프랙탈', RIDGED_MULTIFRACTAL: '능선 멀티프랙탈', HYBRID_MULTIFRACTAL: '혼합 멀티프랙탈', HETERO_TERRAIN: '불균일 지형',
  SMOOTH_F1: '부드러운 F1', DISTANCE_TO_EDGE: '경계까지 거리', N_SPHERE_RADIUS: 'N-구 반지름', EUCLIDEAN: '유클리드', MANHATTAN: '맨해튼', CHEBYCHEV: '체비쇼프', MINKOWSKI: '민코프스키', EASING: '완화', DIAGONAL: '대각선', SPHERICAL: '구형', QUADRATIC_SPHERE: '2차 구',
  Linear: '선형', Closest: '가장 가까운 픽셀', Cubic: '3차', Smart: '스마트', FLAT: '평면', TUBE: '원통', REPEAT: '반복', EXTEND: '가장자리 늘이기', CLIP: '자르기', MIRROR: '거울', 'Non-Color': '색 아님', EQUIRECTANGULAR: '등장방형', MIRROR_BALL: '거울 공',
  BURN: '색상 번', DODGE: '색상 닷지', SOFT_LIGHT: '소프트 라이트', LINEAR_LIGHT: '리니어 라이트', EXCLUSION: '제외', HUE: '색조', SATURATION: '채도', COLOR: '색', VALUE: '값', EASE: '완만하게', CARDINAL: '카디널', B_SPLINE: 'B-스플라인', NEAR: '가까운 쪽', FAR: '먼 쪽', CW: '시계 방향', CCW: '반시계 방향',
  MULTIPLY_ADD: '곱하고 더하기', LOGARITHM: '로그', INVERSE_SQRT: '역제곱근', EXPONENT: '지수', SIGN: '부호', COMPARE: '비교', SMOOTH_MIN: '부드러운 최소', SMOOTH_MAX: '부드러운 최대', CEIL: '올림', TRUNC: '버림', FRACT: '소수부', FRACTION: '소수부', FLOORED_MODULO: '내림 나머지', WRAP: '감싸기', SNAP: '스냅', PINGPONG: '핑퐁',
  ARCSINE: '아크사인', ARCCOSINE: '아크코사인', ARCTANGENT: '아크탄젠트', ARCTAN2: '아크탄젠트2', SINH: '쌍곡사인', COSH: '쌍곡코사인', TANH: '쌍곡탄젠트', RADIANS: '라디안으로', DEGREES: '도로', CROSS_PRODUCT: '외적', DOT_PRODUCT: '내적', PROJECT: '투영', REFLECT: '반사', REFRACT: '굴절', FACEFORWARD: '앞면으로', DISTANCE: '거리', TANGENT: '탄젠트', NORMAL: '노멀',
  HENYEY_GREENSTEIN: '헤니에이-그린스타인', FOURNIER_FORAND: '푸르니에-포랑', DRAINE: '드레인', RAYLEIGH: '레일리', MIE: '미', BANDS: '띠', RINGS: '고리', SIN: '사인', SAW: '톱니', TRI: '삼각', TRUE: '범위 제한', FALSE: '제한 없음', STEPPED: '계단', SMOOTHSTEP: '부드러운 단계', SMOOTHERSTEP: '더 부드러운 단계',
  FLOAT: '실수', FLOAT_VECTOR: '벡터', RGBA: '색', MINMAX: '최소·최대', RANGE: '범위', UNIFORM: '한 값', NON_UNIFORM: '축마다', WORLD: '월드', CAMERA: '카메라', BLENDER_OBJECT: '오브젝트 (반전)', BLENDER_WORLD: '월드 (반전)', AXIS_ANGLE: '축과 각도', X_AXIS: 'X축', Y_AXIS: 'Y축', Z_AXIS: 'Z축', EULER_XYZ: '오일러',
  GREATER_EQUAL: '크거나 같음', LESS_EQUAL: '작거나 같음', EQUAL: '같음', NOT_EQUAL: '다름', NOT: '아님', XOR: '배타적 또는', AVERAGE: '평균', SHADOW: '그림자', PHYSICAL_CONDUCTOR: '물리 도체', DIFFUSE: '확산', GLOSSY: '광택', Reflection: '반사', Transmission: '투과', CHIANG: '치앙', HUANG: '황', ABSORPTION: '흡수 계수', MELANIN: '멜라닌',
  INSTANCER: '인스턴스 원본', VIEW_LAYER: '뷰 레이어', UV_MAP: 'UV 맵', PARTICLE_SYSTEM: '파티클', PARTICLE_AGE: '파티클 나이', PARTICLE_SPEED: '파티클 속력', PARTICLE_VELOCITY: '파티클 속도', VERTEX_COLOR: '색상 속성', VERTEX_WEIGHT: '꼭짓점 가중치', VERTEX_NORMAL: '꼭짓점 노멀',
  COMPONENTS: '요소별', MATRIX: '행렬', BRIGHTER: '더 밝음', DARKER: '더 어두움', ELEMENT: '성분마다', MENU: '메뉴', BUNDLE: '번들', CLOSURE: '클로저', EXTRAPOLATED: '이어서 늘이기', OLD: '이전 방식', SHIFT: '비트 이동', ROTATE: '비트 회전',
  NAND: '부정 논리곱 (NAND)', NOR: '부정 논리합 (NOR)', XNOR: '같은지 (XNOR)', IMPLY: '함의', NIMPLY: '함의 부정', CEILING: '올림', TRUNCATE: '잘라 내기', NEGATE: '부호 바꾸기', DIVIDE_ROUND: '나누고 반올림', DIVIDE_FLOOR: '나누고 내림', DIVIDE_CEIL: '나누고 올림', GCD: '최대 공약수',
  LCM: '최소 공배수', STARTS_WITH: '(으)로 시작', ENDS_WITH: '(으)로 끝', CONTAINS: '포함', EULER: '오일러', INSTANCE: '인스턴스', LAYER: '레이어', INSTANCES: '인스턴스', GREASEPENCIL: '그리스 펜슬', RECTANGLE: '직사각형', PARALLELOGRAM: '평행사변형', TRAPEZOID: '사다리꼴',
  KITE: '연꼴', EVALUATED: '계산된 점', COUNT: '개수', EDGE_FACE: '에지와 면', DENSITY_RANDOM: '밀도 (무작위)', DENSITY_GRID: '밀도 (격자)', POISSON: '푸아송 디스크', SPLINE: '스플라인', TRIANGLES: '삼각형', NGONS: '다각형', PRIMARY: '기본색', SECONDARY: '보조색',
  ARROW: '화살표', MERGE_BY_NAME: '이름으로 병합', MERGE_BY_ID: 'ID로 병합', EXACT: '정확하게', MANIFOLD: '닫힌 메시용', TRIANGLE_FAN: '삼각형 부채', END_POINTS: '양 끝점', RESOLUTION: '간격', CORNERS: '코너', INTERPOLATED: '보간', WILDCARD: '와일드카드', FACTOR: '비율',
  TRILINEAR: '3선형', TRIQUADRATIC: '3중 2차', MINIMUM_TWIST: '최소 비틀림', Z_UP: 'Z 위쪽', STROKE: '획', SHARPNESS: '날카로움', TANGENT_SPACE: '접선 공간', VECTOR_FLOAT: '벡터', OVERFLOW: '넘치게 두기', SCALE_TO_FIT: '맞게 줄이기', JUSTIFY: '양쪽 맞춤', FLUSH: '끝까지 맞춤',
  TOP_BASELINE: '첫 줄 기준선', MIDDLE: '가운데', BOTTOM_BASELINE: '마지막 줄 기준선', MIDPOINT: '중간점', TOP_LEFT: '왼쪽 위', TOP_CENTER: '위 가운데', TOP_RIGHT: '오른쪽 위', BOTTOM_LEFT: '왼쪽 아래', BOTTOM_CENTER: '아래 가운데', BOTTOM_RIGHT: '오른쪽 아래', ANGLE_BASED: '각도 기준', CONFORMAL: '등각',
  WARNING: '경고', INFO: '정보',
};
const EN = { FBM: 'fBM', NAND: 'Not And', NOR: 'Nor', XNOR: 'Equal', IMPLY: 'Imply', NIMPLY: 'Subtract', GCD: 'Greatest Common Divisor', LCM: 'Least Common Multiple', NGONS: 'N-gons', GREASEPENCIL: 'Grease Pencil', EDGE_FACE: 'Edges & Faces', TRUE: 'Clamp', FALSE: 'No Clamp', RGBA: 'Color', FLOAT_VECTOR: 'Vector', MINMAX: 'Min Max', F82: 'F82 Tint', GGX: 'GGX', MULTI_GGX: 'Multiscatter GGX', RGB: 'RGB', HSV: 'HSV', HSL: 'HSL', XY: 'XY', YCC: 'YCbCr', HENYEY_GREENSTEIN: 'Henyey-Greenstein', FOURNIER_FORAND: 'Fournier-Forand', ASHIKHMIN_SHIRLEY: 'Ashikhmin-Shirley', HOSEK_WILKIE: 'Hosek / Wilkie' };
const ASIS = new Set(['GGX', 'F82', 'F1', 'F2', '1D', '2D', '3D', '4D', 'RGB', 'HSV', 'HSL', 'XY', 'sRGB']);

/** `comp`: for a node of the compositor, whose words come first. */
export const nodeSettingName = (key, comp = false) => { const n = (comp && COMP_SETTINGS[key]) || NAMES[key]; return n ? t(...n) : key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()); };
export const nodeChoiceName = (value, comp = false) => (comp && COMP_CHOICES[value] ? t(...COMP_CHOICES[value]) : ASIS.has(value) ? value : getLanguage() === 'ko' ? KO[value] ?? (value === 'YCC' ? 'YCbCr' : enumName(value)) : EN[value] ?? enumName(value));

/** The names that can be read from the objects of the scene: UV maps or attributes. */
function knownNames(doc, kind) {
  const out = new Set();
  for (const o of doc.objects) {
    const m = o.data;
    if (!m?.verts) continue;
    if (m.uvs) out.add('UVMap');
    for (const layer of m.uvLayers ?? []) if (layer?.name) out.add(layer.name);
    if (kind === 'uv') continue;
    if (m.colors) out.add(m.colorName ?? 'Color');
    for (const name of Object.keys(m.attributes ?? {})) out.add(name);
    for (const g of o.vertexGroups ?? []) if (g?.name) out.add(g.name);
  }
  return [...out];
}

/** The rows of a node's settings. `changed(label, final)` reports an edit, `reshape()` draws the node anew (its sockets may be others now). */
export function nodeFields(app, node, spec, { changed, reshape }) {
  const v = node.values;
  const shown = (key) => !spec.shows || spec.shows(node, key);
  const id = (key) => `node-${node.type}-${key}`;
  const plain = (...kids) => h('div', { className: 'node-row' }, ...kids);
  const comp = Boolean(spec.comp);
  const nameOf = (key) => nodeSettingName(key, comp);
  const named = (key, control) => h('div', { className: 'node-row' }, h('span', { className: 'sock-name with-field', title: nameOf(key) }, nameOf(key)), control);
  const set = (key, value, final = true, label = 'Node Option') => { v[key] = value; changed(label, final); };
  const out = [];
  for (const [key, options] of Object.entries(spec.options ?? {})) {
    if (!shown(key)) continue;
    const control = select({ value: v[key] ?? spec.props?.[key], options, nameOf: (x) => spec.choices?.(node, key, x) ?? nodeChoiceName(x, comp), testid: id(key), onChange: (x) => { set(key, x); reshape(); } });
    control.title = nameOf(key);
    out.push(comp ? named(key, control) : plain(control));
  }
  for (const key of spec.flags ?? []) if (shown(key)) out.push(plain(toggle({ value: v[key] ?? spec.props?.[key], label: nameOf(key), testid: id(key), onChange: (x) => { set(key, x); reshape(); } })));
  for (const [key, field] of Object.entries(spec.fields ?? {})) {
    if (!shown(key)) continue;
    const value = v[key] ?? spec.props?.[key];
    const { kind } = field;
    if (kind === 'int' || kind === 'float') out.push(named(key, numField({ value, int: kind === 'int', step: field.step ?? (kind === 'int' ? 1 : field.max > 100 ? 1 : 0.05), min: field.min, max: field.max, testid: id(key), onChange: (x, final) => set(key, x, final, 'Node Value') })));
    else if (kind === 'angle') out.push(named(key, numField({ value: value * DEG, step: field.max <= 2 ? 0.1 : 1, suffix: '°', min: field.min === undefined ? undefined : field.min * DEG, max: field.max === undefined ? undefined : field.max * DEG, testid: id(key), onChange: (x, final) => set(key, x / DEG, final, 'Node Value') })));
    else if (kind === 'vector') { const k = field.angle ? DEG : 1; out.push(h('div', { className: 'node-row stack' }, h('span', { className: 'sock-name' }, nameOf(key)), vecField({ value: value.map((x) => x * k), step: field.angle ? 1 : 0.05, testid: id(key), onChange: (x, final) => set(key, x.map((a) => a / k), final, 'Node Value') }))); }
    else if (kind === 'text') out.push(named(key, textField({ value, testid: id(key), onChange: (x) => set(key, x) })));
    else if (kind === 'object') out.push(named(key, select({ value: value ?? '', options: [['', t('(none)', '(없음)')], ...app.doc.objects.map((o) => [o.id, o.name])], testid: id(key), onChange: (x) => set(key, x || null) })));
    else if (kind === 'uv' || kind === 'attribute') {
      const list = h('datalist', { id: `names-${node.id}-${key}` }, knownNames(app.doc, kind).map((x) => h('option', { value: x })));
      const input = textField({ value, placeholder: kind === 'uv' ? t('(active)', '(활성)') : '', testid: id(key), onChange: (x) => set(key, x) });
      input.setAttribute('list', list.id);
      out.push(named(key, input), list);
    } else if (kind === 'area') {
      const area = h('textarea', { className: 'node-text', spellcheck: false, value: value ?? '', placeholder: t('Paste the file here, or open it', '파일 내용을 붙여 넣거나 여세요'), dataset: { testid: id(key) }, onChange: (e) => { set(key, e.target.value); reshape(); }, onKeydown: (e) => e.stopPropagation(), onPointerdown: (e) => e.stopPropagation() });
      const file = h('input', { type: 'file', accept: field.file, style: { display: 'none' }, dataset: { testid: `${id(key)}-file` }, onChange: async (e) => { const f = e.target.files[0]; if (!f) return; set(key, await f.text()); reshape(); } });
      out.push(area, plain(file, h('button', { type: 'button', className: 'btn node-wide', onClick: () => file.click() }, icon('open', 13), h('span', null, `${t('Open', '열기')} ${field.file}…`))));
    }
  }
  if (spec.curve) out.push(curveField(node, spec, changed));
  return out;
}

/** The script node: its text, or one of the document's texts, or a file; and what is wrong with it. */
export function scriptField(app, node, { changed, reshape }) {
  const v = node.values;
  const take = (source, text = null) => { v.source = source; if (text) v.text = text; else delete v.text; changed('OSL Source', true); reshape(); };
  const linked = app.doc.texts.find((x) => x.id === v.text) ?? null;
  const area = h('textarea', { className: 'osl-source', spellcheck: false, value: v.source ?? '', dataset: { testid: 'osl-source' }, onChange: (e) => { if (linked) linked.body = e.target.value; take(e.target.value, linked?.id); }, onKeydown: (e) => e.stopPropagation(), onPointerdown: (e) => e.stopPropagation() });
  const file = h('input', { type: 'file', accept: '.osl', style: { display: 'none' }, dataset: { testid: 'osl-file' }, onChange: async (e) => { const f = e.target.files[0]; if (f) take(await f.text()); } });
  const out = [];
  if (app.doc.texts.length) {
    const pick = select({ value: linked?.id ?? null, options: [[null, t('(in the node)', '(노드 안에)')], ...app.doc.texts.map((x) => [x.id, x.name])], testid: 'osl-text', onChange: (id) => { const text = app.doc.texts.find((x) => x.id === id); take(text ? text.body : v.source, text?.id); } });
    out.push(h('div', { className: 'node-row' }, h('span', { className: 'sock-name with-field' }, t('Text', '텍스트')), pick, linked ? h('button', { type: 'button', className: 'btn', title: t('Read the text again', '텍스트 다시 읽기'), dataset: { testid: 'osl-update' }, onClick: () => take(linked.body, linked.id) }, icon('refresh', 13)) : null));
  }
  out.push(area, h('div', { className: 'node-row' }, file, h('button', { type: 'button', className: 'btn node-wide', dataset: { testid: 'osl-open' }, onClick: () => file.click() }, icon('open', 13), h('span', null, `${t('Open', '열기')} .osl…`))));
  const problem = scriptProblem(node);
  if (problem) out.push(h('div', { className: 'osl-error', dataset: { testid: 'osl-error' } }, problem));
  return out;
}

const COLORS = { C: '#d0d0d0', R: '#e05555', G: '#5cb85c', B: '#5c8ee0', X: '#e05555', Y: '#5cb85c', Z: '#5c8ee0', H: '#e0a555', S: '#5cb8b0', V: '#d0d0d0' };
const tab = new Map(); // node id → the curve shown
/** Curves by points. Drag a point, click the line to add one; a right click takes one out, a double click makes its corner sharp, smooth but never past its neighbours, or smooth. */
function curveField(node, spec, changed) {
  const [low, high] = spec.curveRange ?? [0, 1];
  const size = 160;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `-6 -6 ${size + 12} ${size + 12}`);
  svg.setAttribute('class', 'curve-widget');
  svg.dataset.testid = `curve-${node.type}`;
  const tabs = h('div', { className: 'curve-tabs' });
  const key = () => (spec.curve.includes(tab.get(node.id)) ? tab.get(node.id) : spec.curve[0]);
  const straight = () => structuredClone(spec.props.curves?.[key()] ?? [[low, low], [high, high]]);
  // One that goes round is drawn between its own copies.
  const line = (p, x) => (spec.curveWrap ? mapped([-1, 0, 1].flatMap((k) => p.map(([a, b, ...more]) => [a + k, b, ...more])), x, 0, 1, 'HORIZONTAL') : nodeCurve(node, p, x));
  const points = () => { node.values.curves ??= structuredClone(spec.props.curves); return node.values.curves[key()] ??= straight(); };
  // What reads a curve keeps its table by the list of points: a change makes a new list.
  const renew = () => { points(); node.values.curves = { ...node.values.curves, [key()]: points().map((q) => [...q]) }; return points(); };
  const px = (x) => ((x - low) / (high - low)) * size;
  const py = (y) => size - px(y);
  const el = (name, attrs) => { const e = document.createElementNS(NS, name); for (const [k, x] of Object.entries(attrs)) e.setAttribute(k, x); return e; };
  const draw = () => {
    const p = points();
    const parts = [el('rect', { x: 0, y: 0, width: size, height: size, class: 'curve-back' })];
    for (let i = 1; i < 4; i++) parts.push(el('path', { d: `M${(i * size) / 4},0V${size}M0,${(i * size) / 4}H${size}`, class: 'curve-grid' }));
    const drawn = Array.from({ length: 81 }, (_, i) => { const x = low + (i / 80) * (high - low); return `${px(x)},${Math.max(0, Math.min(size, py(line(p, x))))}`; }).join(' ');
    parts.push(el('polyline', { points: drawn, fill: 'none', stroke: COLORS[key()], 'stroke-width': 2 }));
    p.forEach(([x, y, how], i) => parts.push(how === 'VECTOR' ? el('rect', { x: px(x) - 4, y: py(y) - 4, width: 8, height: 8, fill: COLORS[key()], class: 'curve-point', 'data-point': i }) : el('circle', { cx: px(x), cy: py(y), r: 4.5, fill: COLORS[key()], class: 'curve-point', 'data-point': i })));
    svg.replaceChildren(...parts);
    tabs.replaceChildren(...(spec.curve.length > 1 ? spec.curve.map((k) => h('button', { type: 'button', className: `curve-tab${k === key() ? ' active' : ''}`, style: { color: COLORS[k] }, dataset: { testid: `curve-tab-${k}` }, onClick: () => { tab.set(node.id, k); draw(); } }, k)) : []),
      h('button', { type: 'button', className: 'curve-tab reset', title: t('Straighten this curve', '이 커브를 곧게'), dataset: { testid: 'curve-reset' }, onClick: () => { points(); node.values.curves[key()] = straight(); draw(); changed('Node Curve', true); } }, t('Reset', '초기화')));
  };
  const place = (e) => { const r = svg.getBoundingClientRect(); const k = (size + 12) / r.width; const at = (x) => low + Math.max(0, Math.min(1, x / size)) * (high - low); return [at((e.clientX - r.left) * k - 6), at(size - ((e.clientY - r.top) * k - 6))]; };
  const round = (x) => Number(x.toFixed(4));
  svg.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const i = e.target.dataset?.point;
    if (i === undefined || points().length <= 2) return;
    renew().splice(Number(i), 1);
    draw();
    changed('Node Curve', true);
  });
  let last = { i: -1, at: 0 };
  svg.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    e.preventDefault();
    let p = renew();
    let i = e.target.dataset?.point === undefined ? -1 : Number(e.target.dataset.point);
    // The second of two quick presses on a point turns its corner; `dblclick` would not come, as each press draws anew.
    if (i >= 0 && last.i === i && e.timeStamp - last.at < 400) { const kinds = ['AUTO', 'VECTOR', 'AUTO_CLAMPED']; p[i][2] = kinds[(kinds.indexOf(p[i][2] ?? 'AUTO') + 1) % 3]; last.i = -1; draw(); changed('Node Curve', true); return; }
    last = { i, at: e.timeStamp };
    const added = i < 0;
    if (added) { const q = place(e); i = p.findIndex((r) => r[0] > q[0]); if (i < 0) i = p.length; p.splice(i, 0, q.map(round)); draw(); }
    svg.setPointerCapture(e.pointerId);
    let moved = added;
    const gap = (high - low) * 0.005;
    const move = (ev) => {
      if (ev.clientX === e.clientX && ev.clientY === e.clientY && !moved) return;
      moved = true;
      const q = place(ev); p = renew();
      // A point stays between its neighbours, so the curve stays a curve.
      p[i][0] = round(Math.max(i > 0 ? p[i - 1][0] + gap : low, Math.min(i + 1 < p.length ? p[i + 1][0] - gap : high, q[0])));
      p[i][1] = round(q[1]);
      draw();
      changed('Node Curve', false);
    };
    const up = () => { svg.removeEventListener('pointermove', move); svg.removeEventListener('pointerup', up); svg.removeEventListener('pointercancel', up); if (moved) changed('Node Curve', true); };
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', up);
  });
  draw();
  return h('div', { className: 'curve-box' }, tabs, svg);
}

const chosenStop = new Map(); // node id → the stop being edited
/** A colour ramp: its strip with a handle at each stop, and the numbers of the one chosen. `at(f)` gives the ramp's colour, [r, g, b, a]. */
export function rampField(node, at, { changed, reshape }) {
  const stops = () => (node.values.stops ??= [{ pos: 0, color: [0, 0, 0] }, { pos: 1, color: [1, 1, 1] }]);
  const now = () => Math.min(chosenStop.get(node.id) ?? 0, stops().length - 1);
  const strip = h('canvas', { width: 180, height: 1, className: 'ramp-strip' });
  const track = h('div', { className: 'ramp-track', dataset: { testid: `ramp-${node.type}` } });
  track._node = node;
  const paint = () => {
    const ctx = strip.getContext('2d');
    const image = ctx.createImageData(strip.width, 1);
    for (let x = 0; x < strip.width; x++) {
      const c = at((x + 0.5) / strip.width);
      for (let k = 0; k < 3; k++) image.data[x * 4 + k] = Math.round(Math.max(0, Math.min(1, c[k])) ** (1 / 2.2) * 255);
      image.data[x * 4 + 3] = Math.round(Math.max(0, Math.min(1, c[3] ?? 1)) * 255);
    }
    ctx.putImageData(image, 0, 0);
    track.replaceChildren(...stops().map((s, i) => h('span', { className: `ramp-stop${i === now() ? ' active' : ''}`, style: { left: `${s.pos * 100}%` }, dataset: { stop: i, testid: `ramp-stop-${i}` } })));
  };
  track.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    e.preventDefault();
    const i = e.target.dataset.stop;
    if (i === undefined) return;
    const s = stops()[Number(i)];
    chosenStop.set(node.id, Number(i));
    paint();
    track.setPointerCapture(e.pointerId);
    const box = track.getBoundingClientRect();
    let moved = false;
    const move = (ev) => {
      if (!moved && Math.abs(ev.clientX - e.clientX) < 3) return;
      moved = true;
      s.pos = Number(Math.max(0, Math.min(1, (ev.clientX - box.left) / box.width)).toFixed(3));
      stops().sort((a, b) => a.pos - b.pos);
      chosenStop.set(node.id, stops().indexOf(s));
      paint();
      changed('Color Ramp', false);
    };
    const up = () => { track.removeEventListener('pointermove', move); track.removeEventListener('pointerup', up); track.removeEventListener('pointercancel', up); if (moved) changed('Color Ramp', true); reshape(); };
    track.addEventListener('pointermove', move);
    track.addEventListener('pointerup', up);
    track.addEventListener('pointercancel', up);
  });
  paint();
  const s = stops()[now()];
  const edit = (final) => { paint(); changed('Color Ramp', final); };
  const add = () => {
    const i = now();
    const [a, b] = i + 1 < stops().length ? [stops()[i], stops()[i + 1]] : [stops()[i - 1] ?? { pos: 0 }, stops()[i]];
    const pos = (a.pos + b.pos) / 2;
    const c = at(pos);
    const one = { pos, color: c.slice(0, 3), alpha: c[3] ?? 1 };
    stops().push(one);
    stops().sort((p, q) => p.pos - q.pos);
    chosenStop.set(node.id, stops().indexOf(one));
    changed('Color Ramp', true);
    reshape();
  };
  const drop = () => { if (stops().length < 2) return; stops().splice(now(), 1); changed('Color Ramp', true); reshape(); };
  const flip = () => { for (const x of stops()) x.pos = Number((1 - x.pos).toFixed(6)); stops().reverse(); changed('Color Ramp', true); reshape(); };
  const tool = (name, title, testid, onClick, disabled = false) => h('button', { type: 'button', className: 'btn', title, disabled, dataset: { testid }, onClick }, icon(name, 13));
  const line = (label, control) => h('div', { className: 'node-row' }, h('span', { className: 'sock-name with-field' }, label), control);
  return h('div', { className: 'ramp-box' }, h('div', { className: 'ramp-back' }, strip), track,
    h('div', { className: 'node-row ramp-tools' }, tool('add', t('Add a stop', '색 추가'), 'ramp-add', add), tool('delete', t('Remove this stop', '이 색 제거'), 'ramp-remove', drop, stops().length < 2), tool('ramp-flip', t('Flip the ramp', '램프 뒤집기'), 'ramp-flip', flip), h('span', { className: 'ramp-count' }, `${now() + 1} / ${stops().length}`)),
    line(t('Position', '위치'), numField({ value: s.pos, step: 0.05, min: 0, max: 1, testid: 'ramp-pos', onChange: (x, final) => { s.pos = x; stops().sort((a, b) => a.pos - b.pos); chosenStop.set(node.id, stops().indexOf(s)); edit(final); } })),
    line(t('Color', '색'), colorField({ value: s.color, testid: 'ramp-color', onChange: (x, final) => { s.color = x; edit(final); } })),
    line(t('Alpha', '알파'), numField({ value: s.alpha ?? 1, step: 0.05, min: 0, max: 1, testid: 'ramp-alpha', onChange: (x, final) => { s.alpha = x; edit(final); } })));
}

/** The typed-in value of an input with nothing linked, or null when it has none (a shader, or a vector that is the surface's own). */
export function socketField(node, socket, changed) {
  const value = node.values[socket.name] ?? socket.def;
  if (value === null || value === undefined) return null;
  const testid = `node-${node.type}-${socket.name}`;
  const set = (x, final) => { node.values[socket.name] = x; changed('Node Value', final); };
  if (socket.meta?.widget === 'null') return null;
  if (socket.type === 'STRING') return textField({ value: String(value), testid, onChange: (x) => set(x, true) });
  if (socket.type === 'COLOR') return colorField({ value: Array.isArray(value) ? value : [value, value, value], testid, onChange: set });
  if (socket.bool) return toggle({ value: value > 0.5, testid, onChange: (x) => set(x ? 1 : 0, true) });
  if (socket.type === 'IMAGE' && Array.isArray(value)) return h('div', { className: 'color-alpha' }, colorField({ value, testid, onChange: (x, final) => set([...x, (node.values[socket.name] ?? socket.def)[3] ?? 1], final) }),
    numField({ value: value[3] ?? 1, step: 0.05, min: 0, max: 1, testid: `${testid}-alpha`, onChange: (x, final) => set([...(node.values[socket.name] ?? socket.def).slice(0, 3), x], final) }));
  if (socket.angle && typeof value === 'number') return numField({ value: value * DEG, step: 1, suffix: '°', min: socket.min === undefined ? undefined : socket.min * DEG, max: socket.max === undefined ? undefined : socket.max * DEG, testid, onChange: (x, final) => set(x / DEG, final) });
  if (socket.type === 'VALUE' && typeof value === 'number') return numField({ value, min: socket.min, max: socket.max, int: Boolean(socket.whole), step: socket.whole ? 1 : 0.05, testid, onChange: (x, final) => set(socket.whole ? Math.round(x) : x, final) });
  if (socket.type === 'VECTOR' && Array.isArray(value)) return vecField({ value: value.slice(0, socket.dims ?? 3), labels: ['X', 'Y', 'Z', 'W'], step: 0.05, testid, onChange: (x, final) => set(value.map((was, i) => x[i] ?? was), final) });
  return null;
}
