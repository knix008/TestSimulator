// Two languages, written side by side where the text is used: t('Add', '추가'). No key table can go stale this way.
import { OBJECT_WORDS } from './objectwords.js';

let language = 'ko';

export const setLanguage = (value) => { language = value === 'en' ? 'en' : 'ko'; };
export const getLanguage = () => language;
export const t = (en, ko) => (language === 'en' ? en : ko ?? en);
/** The name of anything that has `en` and `ko` (operators, modifiers, nodes, …). */
export const nameOf = (item) => (language === 'en' ? item.en : item.ko ?? item.en);

/** Korean names of the enum values shown in drop-downs; anything else is shown as its English title case. */
const ENUM_KO = {
  HINGE: '경첩', SLIDER: '미끄럼', PISTON: '피스톤', GENERIC_SPRING: '일반 + 스프링', MOTOR: '모터', SPRING1: '스프링 1 (옛 방식)', SPRING2: '스프링 2',
  BONE_ORIGINAL: '본의 원래 크기', INVERSE_PRESERVE: '반비례로 유지', VOLUME_PRESERVE: '부피 유지',
  SCULPT_CURVES: '커브 스컬프트', BALL: '공', CAPSULE: '캡슐', RADIUS: '반지름', DIRECTION: '방향', EQUAL: '같음', GREATER: '큼', LESS: '작음', SEGMENT: '선분', CYCLIC_U: 'U 방향', CYCLIC_V: 'V 방향', AUTOMATIC: '자동', FREE_ALIGN: '자유', TOGGLE_FREE_ALIGN: '자유 / 정렬 전환', ALIGN: '정렬', ALIGNED: '정렬',
  POLY: '꺾은선', NURBS: 'NURBS', CATMULL_ROM: '캣멀롬', REFIT: '전체 다시 맞추기', SPLIT: '나누기', ON_PRESS: '누를 때', ON_CLICK: '클릭할 때', VIEW: '뷰', STIFFNESS: '강성', PREVIOUS_PAGE: '앞 쪽', NEXT_PAGE: '뒤 쪽', SELECTION: '선택한 것', LOWER: '소문자', UPPER: '대문자', BOLD: '굵게', ITALIC: '기울임', UNDERLINE: '밑줄', SMALL_CAPS: '작은 대문자',
  CURVE: '커브', DEFORM: '자라던 자리', NORMAL: '보통', CORNER: '면 모서리', FLOAT: '실수', INT: '정수', FLOAT_VECTOR: '3D 벡터', FLOAT_COLOR: '색상 (실수)', BYTE_COLOR: '색상 (바이트)', STRING: '문자열', BOOLEAN: '참/거짓', FLOAT2: '2D 벡터', INT8: '8비트 정수', INT16_2D: '2D 정수 (16비트)', INT32_2D: '2D 정수', FLOAT4X4: '4×4 행렬', GENERIC: '일반 속성', VERTEX_GROUP: '꼭짓점 그룹',
  RED: '빨강', GREEN: '초록', BLUE: '파랑', INTENSITY: '세기', HUE: '색조', SATURATION: '채도', VALUE: '명도',
  COLOR: '색', TEXT: '텍스트', IMAGE: '이미지', MOVIE: '동영상', SOUND: '소리', CLIP: '클립', SCENE: '장면', STRIPS: '스트립', PREVIEW: '미리보기 범위',
  VOXEL_AMOUNT: '복셀 수', VOXEL_SIZE: '복셀 크기', GRID: '격자 그대로', LOCAL: '로컬', GLOBAL: '글로벌', BLOSC: 'Blosc (LZ4)', ZIP: 'Zip',
  PLANE: '평면', VOLUME: '볼륨', ELLIPSOID: '타원체', PIXEL: '픽셀마다', BAKED: '구운 텍스처', SELECTED: '선택한 것',
  HOLE: '구멍', KEEP: '안쪽만 남기기', ISLAND: '섬 (되살리기)', RATIO: '비율', PROJECT: '투영', MARK: '표시', CLEAR: '해제', IGNORE: '무시', SELF_INTERSECTION: '자기 교차', RELATIVE: '상대', SIMPLE: '단순', CATMULL_CLARK: '캣멀-클라크', SUBDIVIDE_COLLAPSE: '세분화와 축소', SUBDIVIDE: '에지 세분화', COLLAPSE: '에지 축소', QUADS: '사각형',
  VERTEX: '꼭짓점 전체', NEWTON: '자유 비행', KEYED: '목표 따라가기', BOIDS: '무리', FLUID: '유체', SMEAR: '번지기', CLONE: '복제', FILL: '채우기', BLUR: '흐리기', LASSO: '올가미',
  SINGLE: '한쪽', DOUBLE: '양쪽', IRIS: '조리개', CLOCK: '시계', GAMMA_CROSS: '감마 크로스', MULTICAM: '멀티캠', ADJUSTMENT: '조정 레이어', SOFTEN: '부드럽게', BOX_SHARPEN: '선명하게 (상자)', DIAMOND_SHARPEN: '선명하게 (마름모)', LAPLACE: '라플라스', SOBEL: '소벨', PREWITT: '프리윗', KIRSCH: '키르슈', STEP: '단계', PREMULTIPLY: '미리 곱하기', STRAIGHT: '풀기',
  AUTO: '자동', PERSPECTIVE: '원근', TRIPOD: '삼각대', KEYFRAME: '키프레임', PREVIOUS: '앞 프레임', LOCATION: '위치', LOCATION_ROTATION: '위치와 회전', LOCATION_SCALE: '위치와 크기', LOCATION_ROTATION_SCALE: '위치, 회전, 크기', AFFINE: '아핀', MERGE_ADD: '합쳐 더하기', MERGE_SUBTRACT: '합쳐 빼기', ALIGNED: '정렬', FREE: '자유', VECTOR: '직선', UNDISTORT: '왜곡 제거', DISTORT: '왜곡 적용', STABILIZE: '안정화', FIT: '맞추기', CROP: '잘라 맞추기', ORIGINAL: '원래 크기', POSITION: '위치', RELATIVE_START: '시작에서', RELATIVE_FRAME: '프레임에서', ABSOLUTE_FRAME: '프레임의 위치', POLYNOMIAL: '다항식', DIVISION_INVERSE: '역나눗셈', DIVISION: '나눗셈', BROWN: '브라운', UPTO: '이전', REMAINED: '이후', LOCK: '잠그기', UNLOCK: '잠금 해제', TOGGLE: '전환', WALL: '벽', GROUND: '바닥', FEATHER: '페더 사용', NO_FEATHER: '페더 없음', BILINEAR: '이중 선형', NEAREST: '최근접', SPEED: '속도', ERROR: '오차', NAME: '이름', LONGEST: '가장 긴 구간', TOTAL: '전체 길이', AVERAGE_ERROR: '평균 오차', KEYFRAMED: '키프레임이 있는 것', ESTIMATED: '마커가 없는 것', TRACKED: '추적된 것', LOCKED: '잠긴 것', DISABLED: '꺼진 것', FAILED: '풀리지 않은 것', MEDIAN: '중간점', DELETE_TRACK: '트랙 삭제', DELETE_SEGMENTS: '구간 삭제', PATHSTART: '경로 시작', PATHEND: '경로 끝', FAILEDPREV: '이전 실패 프레임', FAILNEXT: '다음 실패 프레임', TRACKING: '추적', SEQUENCE: '끝까지', ROTATION: '회전', UP: '위로', DOWN: '아래로', SQUARE: '사각형',
  ALIGNED_DOUBLESIDE: '정렬', EVEN: '고르게', POS_X: '+X', POS_Y: '+Y', POS_Z: '+Z', NEG_X: '-X', NEG_Y: '-Y', NEG_Z: '-Z', ORCO: '원래 모양', BIND: '바인드한 모양', FACE_AREA: '면 넓이', CORNER_ANGLE: '모서리 각도', FACE_AREA_WITH_ANGLE: '넓이와 각도', RADIAL: '방사형', DIRECTIONAL: '방향', ICON_SPHERE: '구형', SMOOTH: '부드럽게', ROOT: '제곱근', SHARP: '날카롭게', INVERSE_SQUARE: '역제곱', RANDOM: '임의', SET: '설정', DIV: '나누기', DIF: '차이', AVG: '평균', MIN: '최소', MAX: '최대', ALL: '모두', OR: '둘 중 하나', AND: '둘 다 있는 것', FIXED_COUNT: '고정 개수', FIT_LENGTH: '길이에 맞춤', FIT_CURVE: '커브에 맞춤',
  LENNARDJ: '레너드-존스', TEXTURE: '텍스처', BOID: '보이드', FLUIDFLOW: '유체 흐름', PARTICLE_EDIT: '파티클 편집',
  MAGNETIC: '자기', HARMONIC: '조화 진동', TURBULENCE: '난류', WEIGHT: '가중치', POSITIVE: '양쪽에서', NEGATIVE: '음쪽에서', COMB: '빗질', PUFF: '부풀리기', CUT: '자르기', DELETE: '삭제', LIQUID: '액체', SPRAY: '물보라', FOAM: '거품', BUBBLE: '기포',
  GOAL: '목표', AVOID: '피하기', AVOID_COLLISION: '충돌 피하기', SEPARATE: '떨어지기', FLOCK: '무리 짓기', FOLLOW_LEADER: '앞장 따르기', AVERAGE_SPEED: '평균 속도', FIGHT: '싸우기',
  OVERRIDE: '덮어쓰기', AVERAGED: '평균', FRIEND: '아군', ENEMY: '적', NEUTRAL: '중립',
  CHARGE: '전하', GUIDE: '커브 가이드',
  PHILLIPS: '필립스', PIERSON_MOSKOWITZ: '피어슨-모스코위츠', JONSWAP: 'JONSWAP', TEXEL_MARSEN_ARSLOE: 'TMA (얕은 물)', MATERIAL: '재질', ASSET: '애셋', QUADRATIC: '2차', INVERSE_QUADRATIC: '역 2차',
  SELECT: '선택', DESELECT: '선택 해제', INVERT: '반전', VERT: '꼭짓점', EDGE: '엣지', FACE: '면', ONLY_FACE: '면만', NONE: '없음', INNER: '안쪽', OUTER: '바깥쪽', CENTER: '중심', CURSOR: '커서', FIRST: '처음', LAST: '마지막',
  NOTHING: '없음', NGON: 'N각형', FAN: '삼각 부채', POINT: '포인트', SUN: '태양', SPOT: '스폿', AREA: '영역', BEZIER: '베지어', CIRCLE: '원', PATH: '경로', PLAIN_AXES: '축', ARROWS: '화살표', CUBE: '큐브', SPHERE: '구',
  WIND: '바람', FORCE: '힘', VORTEX: '소용돌이', DRAG: '항력', OBJECT: '오브젝트', EDIT: '편집', SCULPT: '스컬프트', VERTEX_PAINT: '꼭짓점 페인트', WEIGHT_PAINT: '웨이트 페인트', TEXTURE_PAINT: '텍스처 페인트', POSE: '포즈', PAINT_GPENCIL: '그리스 펜슬 그리기',
  ORIGIN_GEOMETRY: '원점을 지오메트리로', ORIGIN_CURSOR: '원점을 커서로', GEOMETRY_ORIGIN: '지오메트리를 원점으로', ARMATURE_AUTO: '아마추어(자동 가중치)', ACTIVE: '활성', PASSIVE: '수동', EMITTER: '방출기', HAIR: '헤어',
  DIFFERENCE: '차집합', UNION: '합집합', INTERSECT: '교집합', TWIST: '비틀기', BEND: '구부리기', TAPER: '테이퍼', STRETCH: '늘이기',
  CONSTANT: '상수', LINEAR: '선형', SINE: '사인', QUAD: '2차', CUBIC: '3차', QUART: '4차', QUINT: '5차', EXPO: '지수', CIRC: '원형', BACK: '되돌아오기', BOUNCE: '튕김', ELASTIC: '탄성', IN: '가속', OUT: '감속', IN_OUT: '가감속',
  MIX: '혼합', ADD: '더하기', SUBTRACT: '빼기', MULTIPLY: '곱하기', DIVIDE: '나누기', SCREEN: '스크린', OVERLAY: '오버레이', DARKEN: '어둡게', LIGHTEN: '밝게', POWER: '거듭제곱', MINIMUM: '최소', MAXIMUM: '최대', SINE_: '사인', COSINE: '코사인', ABSOLUTE: '절댓값', SQRT: '제곱근', ROUND: '반올림', FLOOR: '내림', MODULO: '나머지', GREATER_THAN: '보다 큼', LESS_THAN: '보다 작음',
  PATCH: '패치', CYLINDER: '원기둥', TORUS: '토러스', NOISE: '노이즈', SMOKE: '연기', FIRE: '불', BOTH: '둘 다', GEOMETRY: '지오메트리', INFLOW: '유입', ALPHA: '알파', VERTS: '꼭짓점', FACES: '면', CANVAS: '캔버스', BRUSH: '브러시', EMPTY: '빈 장면', COPY: '복사', ERASE: '지우개',
  CROSS: '외적', DOT: '내적', NORMALIZE: '정규화', LENGTH: '길이', SCALE: '크기', LocRotScale: '위치·회전·크기', Location: '위치', Rotation: '회전', Scale: '크기',
  PATH_: '경로 추적', REALTIME: '실시간', FILMIC: '필믹', STANDARD: '표준', PERSP: '원근', ORTHO: '직교', BOX: '상자', METRIC: '미터법', IMPERIAL: '야드파운드법', LEFT: '왼쪽', RIGHT: '오른쪽', REPLACE: '대체', SUB: '빼기', MUL: '곱하기',
  BEFORE: '앞', AFTER: '뒤', CURRENT: '재생 헤드에 걸친 것', TYPE: '종류', TYPE_CLASS: '종류 묶음', TYPE_EFFECT: '효과 종류', DATA: '데이터', EFFECT: '효과', EFFECT_LINK: '이어진 효과', OVERLAP: '겹친 시간', CHANNEL: '채널', SOFT: '부드럽게', HARD: '완전히', SHUFFLE: '비켜 놓기', OVERWRITE: '덮어쓰기', EXPAND: '뒤를 밀기', MUTE: '끄기',
  COLOR_01: '빨강', COLOR_02: '주황', COLOR_03: '노랑', COLOR_04: '초록', COLOR_05: '파랑', COLOR_06: '보라', COLOR_07: '분홍', COLOR_08: '갈색', COLOR_09: '회색', APPEND: '덧붙이기', CURSOR_FROM: '재생 헤드부터', CURSOR_TO: '재생 헤드까지',
  MOUSE: '포인터 쪽', NO_CHANGE: '그대로', TYPE_BASIC: '소리인지 그림인지', LEFT_NEIGHBOR: '왼쪽 이웃', RIGHT_NEIGHBOR: '오른쪽 이웃', BOTH_NEIGHBORS: '양쪽 이웃', NEW: '새로', LINK_COPY: '데이터를 함께 쓰는 사본', FULL_COPY: '따로 쓰는 사본', TRIPLE: '셋',
  NEXT_OR_SELECTION: '뒤 글자나 선택한 것', PREVIOUS_OR_SELECTION: '앞 글자나 선택한 것', LINE_BEGIN: '줄 처음', LINE_END: '줄 끝', TEXT_BEGIN: '글 처음', TEXT_END: '글 끝', PREVIOUS_CHARACTER: '앞 글자', NEXT_CHARACTER: '뒤 글자', PREVIOUS_WORD: '앞 낱말', NEXT_WORD: '뒤 낱말', PREVIOUS_LINE: '윗줄', NEXT_LINE: '아랫줄',
  WIPE: '와이프', ALPHA_OVER: '알파 오버', ALPHA_UNDER: '알파 언더', OVER_DROP: '그림자 얹기', COLORMIX: '색 혼합', GLOW: '글로우', TRANSFORM: '변환', GAUSSIAN_BLUR: '가우시안 블러',
  BRIGHT_CONTRAST: '밝기/대비', COLOR_BALANCE: '색 균형', CURVES: '커브', HUE_CORRECT: '색조 보정', MASK: '마스크', TONEMAP: '톤 매핑', WHITE_BALANCE: '화이트 밸런스', HUE_SATURATION: '색조/채도', SHARPEN: '선명하게', SOUND_EQUALIZER: '이퀄라이저',
  WORLD: '월드', CUSTOM: '다른 오브젝트', LOCAL_WITH_PARENT: '부모까지 로컬', LOCAL_OWNER_ORIENT: '로컬 (자기 방향)', OFFSET: '오프셋', BEFORE_FULL: '앞 (전체)', BEFORE_SPLIT: '앞 (채널별)',
  AFTER_FULL: '뒤 (전체)', AFTER_SPLIT: '뒤 (채널별)', INSIDE: '안쪽', OUTSIDE: '바깥쪽', ONSURFACE: '표면 위', VOLUME_XZX: 'XZ', VOLUME_X: 'X', VOLUME_Z: 'Z', NO_VOLUME: '없음',
  PLANE_X: 'XZ 평면 (X)', PLANE_Z: 'XZ 평면 (Z)', SWING_Y: '가장 짧게', FREE_AXIS: '한 축 맞추기', STRICT: '엄격', UNIFORM: '균일', SINGLE_AXIS: '한 축', ALWAYS: '항상', QUATERNION: '쿼터니언',
  SWING_TWIST_X: '스윙과 X 비틀림', SWING_TWIST_Y: '스윙과 Y 비틀림', SWING_TWIST_Z: '스윙과 Z 비틀림', NEAREST_SURFACE: '가장 가까운 표면', NEAREST_VERTEX: '가장 가까운 꼭짓점',
  TARGET_PROJECT: '대상 노멀 투영', ON_SURFACE: '표면에', OUTSIDE_SURFACE: '바깥 표면에', ABOVE_SURFACE: '표면 위로', OFF: '없음', FRONT: '앞면', LOCATION_X: '위치 X', LOCATION_Y: '위치 Y',
  LOCATION_Z: '위치 Z', ROTATION_X: '회전 X', ROTATION_Y: '회전 Y', ROTATION_Z: '회전 Z', SCALE_X: '크기 X', SCALE_Y: '크기 Y', SCALE_Z: '크기 Z', EDGES: '에지', VERTICES: '꼭짓점',
  PLANAR: '평면', VOXEL: '복셀', BLOCKS: '블록',
  BREAKDOWN: '브레이크다운', MOVING_HOLD: '움직이는 멈춤', EXTREME: '극점', JITTER: '떨림', GENERATED: '만들어진 키', AUTO_FREE: '자동 (넘침 허용)', AUTO_CLAMPED: '자동 (넘침 없음)', COMBINE: '결합',
  HOLD: '유지', HOLD_FORWARD: '뒤로만 유지', START: '시작', END: '끝', OVER_ALL: '모두 덮어쓰기', OVER_RANGE: '범위 덮어쓰기', OVER_RANGE_ALL: '전체 범위 덮어쓰기', LEFT_KEY: '왼쪽 키', RIGHT_KEY: '오른쪽 키',
  CURRENT_FRAME: '현재 프레임', CURSOR_VALUE: '커서 값', CHECK: '포인터 쪽', KEYS: '선택한 키', CFRA: '현재 프레임', MARKERS_COLUMN: '선택한 마커', MARKERS_BETWEEN: '선택한 마커 사이', EASE_IN: '가속', EASE_OUT: '감속', EASE_IN_OUT: '가감속',
  MAKE_CYCLIC: '되풀이하기', CLEAR_CYCLIC: '되풀이 없애기', XAXIS: '값 0을 기준으로', YAXIS: '프레임 0을 기준으로', MARKER: '첫 선택 마커', NEAREST_FRAME: '가까운 프레임', NEAREST_SECOND: '가까운 초', NEAREST_MARKER: '가까운 마커', HORIZONTAL: '핸들 수평',
  SEL: '선택한 채널', GROUP: '활성 그룹', CURSOR_ACTIVE: '활성 채널의 커서 자리', CURSOR_SEL: '선택한 채널의 커서 자리', FROM_LEFT: '왼쪽부터', FROM_RIGHT: '오른쪽부터', CYCLES: '순환', GENERATOR: '다항식', FNGENERATOR: '내장 함수', ENVELOPE: '엔벨로프', STEPPED: '계단', LIMITS: '제한',
  DISABLE: '끄기', ENABLE: '켜기', PROTECT: '잠금', MUTE: '끄기', TOP: '맨 위로', BOTTOM: '맨 아래로', UP: '위로', DOWN: '아래로', LIN: '선형', CONST: '상수', BBONE: '휘는 본', PROPS: '사용자 속성', DEFAULT: '기본', REPEAT: '되풀이', MIRROR: '거울', POLYNOMIAL_FACTORISED: '인수분해한 다항식',
  SIN: '사인', COS: '코사인', TAN: '탄젠트', LN: '자연로그', SINC: '싱크', NATIVE: '파일의 순서대로',
  // What rigid bodies are made of, as their names are.
  Air: '공기', Acrylic: '아크릴', 'Asphalt (Crushed)': '아스팔트 (부순 것)', Bark: '나무껍질', 'Beans (Cocoa)': '콩 (코코아)', 'Beans (Soy)': '콩 (대두)', 'Brick (Pressed)': '벽돌 (압축)', 'Brick (Common)': '벽돌 (일반)',
  'Brick (Soft)': '벽돌 (무른 것)', Brass: '황동', Bronze: '청동', 'Carbon (Solid)': '탄소 (고체)', Cardboard: '판지', 'Cast Iron': '주철', 'Chalk (Solid)': '백악 (고체)', Concrete: '콘크리트', Charcoal: '숯',
  Cork: '코르크', Copper: '구리', Garbage: '쓰레기', 'Glass (Broken)': '유리 (깨진 것)', 'Glass (Solid)': '유리 (고체)', Gold: '금', 'Granite (Broken)': '화강암 (부순 것)', 'Granite (Solid)': '화강암 (고체)',
  Gravel: '자갈', 'Ice (Crushed)': '얼음 (부순 것)', 'Ice (Solid)': '얼음 (고체)', Iron: '철', Lead: '납', 'Limestone (Broken)': '석회암 (부순 것)', 'Limestone (Solid)': '석회암 (고체)',
  'Marble (Broken)': '대리석 (부순 것)', 'Marble (Solid)': '대리석 (고체)', Paper: '종이', 'Peanuts (Shelled)': '땅콩 (깐 것)', 'Peanuts (Not Shelled)': '땅콩 (안 깐 것)', Plaster: '석고', Plastic: '플라스틱',
  Polystyrene: '폴리스티렌', Rubber: '고무', Silver: '은', Steel: '강철', Stone: '돌', 'Stone (Crushed)': '돌 (부순 것)', Timber: '목재', Custom: '직접 지정',
  PRESERVE_CORNERS: '모서리 유지', PRESERVE_CORNERS_AND_JUNCTIONS: '모서리와 만나는 곳 유지', PRESERVE_CORNERS_JUNCTIONS_AND_CONCAVE: '모서리, 만나는 곳, 오목한 곳 유지', PRESERVE_BOUNDARIES: '경계 유지', SMOOTH_ALL: '모두 부드럽게', UNSUBDIV: '세분화 되돌리기', CONNECTED: '이어진 것끼리', BEAUTY: '보기 좋게', FIXED: '고정', FIXED_ALTERNATE: '고정 (다른 대각선)', SHORTEST_DIAGONAL: '짧은 대각선', LONGEST_DIAGONAL: '긴 대각선',
  ARMATURE: '아마추어', CUSTOM_NORMAL: '사용자 노멀', RGB_TO_XYZ: 'RGB를 XYZ로', UV: 'UV', CUBOID: '직육면체', LENGTH_WEIGHTED: '길이 가중', AT_PARTICLES: '파티클 자리에', TOPOLOGY: '번호대로', NAMED: '이름으로', INDEX: '순서로', BONE_SELECT: '선택한 본', BONE_DEFORM: '변형하는 본', ABOVE_THRESHOLD: '임계값보다 위', BELOW_THRESHOLD: '임계값보다 아래',
  EDGE_NEAREST: '가장 가까운 에지', EDGEINTERP_NEAREST: '가장 가까운 에지 (보간)', POLY_NEAREST: '가장 가까운 면', POLYINTERP_NEAREST: '가장 가까운 면 (보간)', POLYINTERP_VNORPROJ: '노멀로 투영한 면 (보간)', VERT_NEAREST: '가장 가까운 꼭짓점', EDGEINTERP_VNORPROJ: '노멀로 투영한 에지 (보간)', NEAREST_NORMAL: '노멀이 가장 비슷한 모서리', NEAREST_POLYNOR: '면 노멀이 가장 비슷한 모서리', NEAREST_POLY: '가장 가까운 면의 모서리', POLYINTERP_LNORPROJ: '모서리 노멀로 투영한 면 (보간)', POLYINTERP_PNORPROJ: '면 노멀로 투영 (보간)',
  COMPOUND: '합친 모양 (자식)', CONVEX_HULL: '볼록 껍질', CONE: '원뿔', MESH: '메시', PARTICLE: '가닥', KEY: '점', POINTS: '점마다',
  WIDTH: '폭', DEPTH: '깊이', PERCENT: '퍼센트', ANGLE: '각도', VGROUP: '버텍스 그룹', SUPERELLIPSE: '초타원', ARC: '호', ADJ: '격자 채우기', CUTOFF: '잘라 내기', AFFECTED: '바뀐 면', GENERATE: '새로 만들기', DISPLACE: '옮기기',
};
/** Names that come from elsewhere: value → [English, Korean] or Korean only. What is said above stays. */
const MORE = { ...OBJECT_WORDS };
export const addEnumNames = (table) => { for (const [key, names] of Object.entries(table)) MORE[key] ??= names; };
const title = (value) => String(value).replace(/_/g, ' ').toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

export function enumName(value) {
  if (value == null) return '';
  if (/^([A-Z]|[XYZ]{2,3})$/.test(String(value))) return value;
  const more = Object.hasOwn(MORE, value) ? [MORE[value]].flat() : null;
  if (language === 'ko') return ENUM_KO[value] ?? more?.at(-1) ?? title(value);
  return more?.length === 2 ? more[0] : /^[A-Z_0-9]+$/.test(value) ? title(value) : value;
}

/** Names of property keys that come straight from tables (modifier and node settings). */
const PROP_KO = {
  disableCollisions: '서로 충돌 안 함', object1: '오브젝트 1', breaking: '끊어짐', breakingThreshold: '끊어지는 힘', ownIterations: '반복 횟수 따로', springKind: '스프링 방식', useMotorLin: '직선 모터', motorLinVelocity: '목표 속도', motorLinImpulse: '최대 충격', useMotorAng: '회전 모터', motorAngVelocity: '목표 각속도', motorAngImpulse: '최대 회전 충격', limitLinX: 'X 이동 제한', limitLinXLower: 'X 이동 아래', limitLinXUpper: 'X 이동 위', limitAngX: 'X 회전 제한', limitAngXLower: 'X 회전 아래', limitAngXUpper: 'X 회전 위', springX: 'X 스프링', stiffnessX: 'X 강성', dampingX: 'X 감쇠', springAngX: 'X 회전 스프링', stiffnessAngX: 'X 회전 강성', dampingAngX: 'X 회전 감쇠', limitLinY: 'Y 이동 제한', limitLinYLower: 'Y 이동 아래', limitLinYUpper: 'Y 이동 위', limitAngY: 'Y 회전 제한', limitAngYLower: 'Y 회전 아래', limitAngYUpper: 'Y 회전 위', springY: 'Y 스프링', stiffnessY: 'Y 강성', dampingY: 'Y 감쇠', springAngY: 'Y 회전 스프링', stiffnessAngY: 'Y 회전 강성', dampingAngY: 'Y 회전 감쇠', limitLinZ: 'Z 이동 제한', limitLinZLower: 'Z 이동 아래', limitLinZUpper: 'Z 이동 위', limitAngZ: 'Z 회전 제한', limitAngZLower: 'Z 회전 아래', limitAngZUpper: 'Z 회전 위', springZ: 'Z 스프링', stiffnessZ: 'Z 강성', dampingZ: 'Z 감쇠', springAngZ: 'Z 회전 스프링', stiffnessAngZ: 'Z 회전 강성', dampingAngZ: 'Z 회전 감쇠',
  useEvenDivisions: '고르게 나누기', useChainOffset: '시작 위치 유지', useCurveRadius: '커브 반경 사용', yScaleMode: 'Y 크기', xzScaleMode: 'X·Z 크기', useOriginalScale: '원래 크기 사용',
  useVertexGroups: '버텍스 그룹', useBoneEnvelopes: '본 엔벨로프', useDeformPreserveVolume: '부피 유지', useMultiModifier: '이전 모디파이어와 섞기',
  maskStrength: '영향', maskGroup: '마스크 그룹', maskGroupInvert: '마스크 그룹 반전', maskTexture: '마스크 텍스처', maskChannel: '쓸 채널', maskCoords: '마스크 좌표', maskObject: '좌표의 오브젝트', maskBone: '좌표의 본', maskUv: '좌표의 UV 맵', invertA: '그룹 A 반전', invertB: '그룹 B 반전', normalize: '0~1로 펴기', byVertex: '꼭짓점까지', byEdge: '에지까지', byFace: '면까지',
  texture: '텍스처', textureCoords: '텍스처 좌표', textureObject: '좌표의 오브젝트', textureBone: '좌표의 본', textureUv: '좌표의 UV 맵', midlevelY: '중간값 Y', midlevelZ: '중간값 Z',
  gridName: '격자 이름', resolutionMode: '해상도 기준', voxelAmount: '복셀 수', voxelSize: '복셀 크기', interiorBand: '안쪽 띠 두께', adaptivity: '적응도', sampleRadius: '샘플 반경', mapMode: '텍스처 좌표',
  selfIntersection: '자기 교차', sharpness: '날카로움', sculptLevels: '스컬프트 레벨', renderLevels: '렌더 레벨', branchSmoothing: '가지 스무딩', symmetryX: 'X 대칭', symmetryY: 'Y 대칭', symmetryZ: 'Z 대칭', smoothShade: '부드러운 셰이딩', method: '방법',
  bounce: '튕김', children: '자식 수', childRadius: '자식 반지름', renderAs: '그리는 방식', instanceObject: '복제할 오브젝트', selfDistance: '자기 충돌 거리',
  physics: '물리 방식', boidSpeed: '최고 속도', boidDistance: '보는 거리', boidSeparate: '떨어지기', boidAlign: '방향 맞추기', boidCohere: '모이기', boidGoal: '목표 따르기', fluidRadius: '입자 반경', fluidStiffness: '밀어내기', fluidViscosity: '점성', hairStiffness: '뻣뻣함', hairDamping: '감쇠',
  taperStart: '시작 쪽 가늘게', taperEnd: '끝 쪽 가늘게', gap: '간격', wobble: '흔들림', wobbleSize: '흔들림 길이',
  startFactor: '시작 쪽', endFactor: '끝 쪽', dash: '선 길이', fade: '흐려짐', spread: '퍼짐', hue: '색조', saturation: '채도', gain: '게인', lift: '리프트', gamma: '감마', white: '흰색', intensity: '세기', contrast: '대비', bright: '밝기', multiply: '곱하기',
  objectFrom: '시작 오브젝트', objectTo: '끝 오브젝트', falloffType: '감쇠 모양', border: '경계 계수', preserveVolume: '부피 유지', restSource: '기준 모양', onlySmooth: '스무스만', pinBoundary: '경계 고정', showUnborn: '나오기 전 표시', showDead: '사라진 뒤 표시', system: '파티클 시스템', randomScale: '임의 크기', amount: '양', showOriginal: '원본 표시', weight: '가중치', threshold: '임계값', keepSharp: '샤프 유지', faceInfluence: '면 영향', mixFactor: '혼합 계수', mixMode: '혼합 방식', parallel: '평행 노멀', vertexGroups: '꼭짓점 그룹', colors: '색', uvs: 'UV', normals: '노멀', maxDistance: '최대 거리', minDistance: '최소 거리', aspectX: '비율 X', aspectY: '비율 Y', scaleX: '크기 X', scaleY: '크기 Y', offsetU: '오프셋 U', offsetV: '오프셋 V', scaleU: '크기 U', scaleV: '크기 V', centerU: '중심 U', centerV: '중심 V', defaultWeight: '기본 가중치', defaultWeightB: '기본 가중치 B', groupB: '그룹 B', mixSet: '대상 꼭짓점', useAdd: '그룹에 추가', addThreshold: '추가 기준', useRemove: '그룹에서 제거', removeThreshold: '제거 기준', vertexGroup: '꼭짓점 그룹', invertGroup: '그룹 반전', evenThickness: '균일 두께', fillRim: '테두리 채우기', onlyRim: '테두리만', flip: '뒤집기', bisect: '평면에서 자르기', fit: '개수 방식', fitLength: '맞출 길이',
  aero: '공기 저항', ballSize: '공 크기', sewingForce: '재봉 힘', charge: '전하', curve: '커브', guideMinDistance: '최소 거리', guideFree: '자유도', pressure: '압력',
  resolution: '해상도', waveScale: '파도 배율', windSpeed: '풍속', windAngle: '바람 방향', choppiness: '물결 날카로움', useFoam: '거품 사용', foamFade: '거품 남는 정도', foamCoverage: '거품 범위', spectrum: '스펙트럼', fetch: '페치', sharpenPeak: '피크 뾰족함', depth: '깊이', useSpray: '물보라 사용', invertSpray: '물보라 반전', source: '대상', matteId: '매트 이름',
  levels: '레벨', x: 'X', y: 'Y', z: 'Z', merge: '병합', mergeDistance: '병합 거리', count: '개수', offsetX: '오프셋 X', offsetY: '오프셋 Y', offsetZ: '오프셋 Z', thickness: '두께', width: '폭', angle: '각도', ratio: '비율', operation: '연산',
  object: '오브젝트', steps: '단계', height: '높이', axis: '축', distance: '거리', start: '시작', length: '길이', group: '그룹', invert: '반전', strength: '강도', scale: '크기', midlevel: '중간값', speed: '속도', factor: '계수', iterations: '반복', mode: '방식', radius: '반지름', offset: '오프셋',
  target: '대상', influence: '영향력', minX: '최소 X', maxX: '최대 X', minY: '최소 Y', maxY: '최대 Y', minZ: '최소 Z', maxZ: '최대 Z', value: '값', color: '색', blend: '혼합 방식', image: '이미지',
  mass: '질량', restitution: '탄성', friction: '마찰', shape: '모양', damping: '감쇠', stiffness: '강성', pinGroup: '고정 그룹', gravityScale: '중력 배율', goal: '목표 강도', kind: '종류', falloff: '감쇠 지수', frameStart: '시작 프레임', frameEnd: '끝 프레임', lifetime: '수명', velocity: '속도', randomVelocity: '임의 속도', gravity: '중력', size: '크기', seed: '시드', hairLength: '헤어 길이', hairSegments: '헤어 세그먼트',
  subtarget: '대상 안의 것', headTail: '머리–꼬리 위치', useX: 'X', useY: 'Y', useZ: 'Z', invertX: 'X 반전', invertY: 'Y 반전', invertZ: 'Z 반전', useOffset: '오프셋', ownerSpace: '자기 공간',
  targetSpace: '대상 공간', spaceObject: '공간의 오브젝트', spaceBone: '공간의 본', eulerOrder: '회전 순서', mix: '섞는 방식', power: '거듭제곱', uniform: '고르게', addScale: '더하기',
  removeShear: '기울어짐 없애기', up: '위쪽 축', useTargetZ: '대상의 Z를 위로', useMinX: '최소 X 사용', useMaxX: '최대 X 사용', useMinY: '최소 Y 사용', useMaxY: '최대 Y 사용', useMinZ: '최소 Z 사용',
  useMaxZ: '최대 Z 사용', limitMode: '제한 방식', useLocationX: '위치 X', useLocationY: '위치 Y', useLocationZ: '위치 Z', useRotationX: '회전 X', useRotationY: '회전 Y',
  useRotationZ: '회전 Z', useScaleX: '크기 X', useScaleY: '크기 Y', useScaleZ: '크기 Z', side: '면', useRotation: '회전 사용', plainLimit: '각도를 그대로 제한', lock: '잠글 축', rest: '기준 길이',
  volumeMode: '부피 유지 방식', keepAxis: '유지할 축', bulge: '부풀기', useBulgeMin: '부풀기 최소 사용', bulgeMin: '부풀기 최소', useBulgeMax: '부풀기 최대 사용', bulgeMax: '부풀기 최대',
  bulgeSmooth: '부풀기 부드럽게', volume: '부피', useRelative: '자기 위치 기준', rotationRange: '적용할 회전', followCurve: '커브 방향 따르기', useRadius: '커브 반지름 따르기', mainAxis: '기준 축',
  cyclic: '되풀이', extrapolate: '범위 밖도', fromType: '읽을 값', fromRotation: '회전 읽기', fromMinX: '읽기 최소 X', fromMaxX: '읽기 최대 X', fromMinY: '읽기 최소 Y', fromMaxY: '읽기 최대 Y',
  fromMinZ: '읽기 최소 Z', fromMaxZ: '읽기 최대 Z', toType: '바꿀 값', mapX: 'X의 출처', mapY: 'Y의 출처', mapZ: 'Z의 출처', toMinX: '쓰기 최소 X', toMaxX: '쓰기 최대 X', toMinY: '쓰기 최소 Y',
  toMaxY: '쓰기 최대 Y', toMinZ: '쓰기 최소 Z', toMaxZ: '쓰기 최대 Z', mixLocation: '위치 섞기', mixRotation: '회전 섞기', mixScale: '크기 섞기', wrap: '붙는 쪽', axisSpace: '축의 공간',
  limit: '거리 한계', opposite: '반대쪽으로도', cull: '건너뛸 면', invertCull: '반대쪽은 반대 면', trackNormal: '노멀 따르기', trackAxis: '노멀 따를 축', targets: '대상들', envelopes: '본 엔벌로프',
  clip: '클립', camera: '카메라', track: '트랙', use3D: '3D 위치', frameMethod: '화면에 맞추기', undistorted: '왜곡 보정', depthObject: '깊이 오브젝트', cache: '캐시', objectPath: '오브젝트 경로', action: '액션', channel: '채널', min: '최소', max: '최대', chain: '체인 길이',
  useEvalTime: '시간 직접 지정', evalTime: '시간', currentLocation: '현재 위치 기준', limitSurface: '극한 표면', segments: '세그먼트', profile: '프로파일', affect: '대상 종류', smooth: '스무스',
  positive: '양의 방향', negative: '음의 방향', density: '밀도',
  direction: '방향', space: '공간', subdivisionType: '나누는 방식', uvSmooth: 'UV 부드럽게', boundarySmooth: '경계 부드럽게', useCreases: '크리스 사용', quality: '품질', useCustomNormals: '사용자 노멀 사용',
  bisectX: 'X 자르기', bisectY: 'Y 자르기', bisectZ: 'Z 자르기', flipX: 'X 자르는 쪽 뒤집기', flipY: 'Y 자르는 쪽 뒤집기', flipZ: 'Z 자르는 쪽 뒤집기', bisectThreshold: '자르기 거리', mirrorU: 'U 대칭', mirrorV: 'V 대칭', mirrorOffsetU: 'U 대칭 오프셋', mirrorOffsetV: 'V 대칭 오프셋', mirrorUdim: 'UDIM 안에서 대칭', mirrorGroups: '꼭짓점 그룹 대칭',
  useRelativeOffset: '상대 오프셋', relativeX: '상대 X', relativeY: '상대 Y', relativeZ: '상대 Z', useConstantOffset: '고정 오프셋', useObjectOffset: '오브젝트 오프셋', mergeEnds: '처음과 끝 병합', startCap: '시작 마개', endCap: '끝 마개',
  qualityNormals: '정밀한 노멀', groupFactor: '그룹 밖 두께', flatFaces: '평평한 면', clamp: '두께 제한', clampAngle: '각도 고려', materialOffset: '재질 오프셋', materialOffsetRim: '테두리 재질 오프셋', creaseInner: '안쪽 크리스', creaseOuter: '바깥쪽 크리스', creaseRim: '테두리 크리스', bevelConvex: '볼록 모서리 베벨', shellGroup: '껍질 그룹', rimGroup: '테두리 그룹',
  triangulate: '삼각형으로', symmetry: '대칭', symmetryAxis: '대칭 축', boundaries: '모든 경계', delimitNormal: '노멀에서 멈춤', delimitMaterial: '재질에서 멈춤', delimitSeam: '심에서 멈춤', delimitSharp: '샤프에서 멈춤', delimitUv: 'UV에서 멈춤', renderSteps: '렌더 단계', objectHeight: '오브젝트 나사 높이', useNormalCalculate: '노멀 순서 계산', useNormalFlip: '노멀 뒤집기', useSmoothShade: '부드러운 셰이딩', useStretchU: 'U 늘이기', useStretchV: 'V 늘이기',
  looseEdges: '외톨이 에지', replace: '원본 바꾸기', boundary: '경계', relativeOffset: '상대 두께', useCrease: '에지 크리스', creaseWeight: '크리스 값', quadMethod: '사각형 방식', ngonMethod: 'N각형 방식', minVertices: '최소 꼭짓점 수', keepNormals: '노멀 유지', useAngle: '에지 각도', useSharp: '샤프 에지', reverse: '거꾸로', random: '임의 순서', octreeDepth: '옥트리 깊이', removeDisconnected: '떨어진 조각 없애기',
  pattern: '파문 모양', narrowness: '좁기', useCyclic: '되풀이', useNormal: '노멀 방향', useNormalX: 'X 노멀', useNormalY: 'Y 노멀', useNormalZ: 'Z 노멀', timeOffset: '시작 시각', dampingTime: '잦아드는 시간', falloffRadius: '감쇠 반경', startPositionX: '시작 위치 X', startPositionY: '시작 위치 Y', startPositionObject: '시작 위치 오브젝트',
  origin: '원점 오브젝트', limitStart: '아래 제한', limitEnd: '위 제한', lockX: 'X 잠금', lockY: 'Y 잠금', lockZ: 'Z 잠금', castType: '모양', sizeFromRadius: '반지름에서 크기', useTransform: '제어 오브젝트 변환 사용', wrapMode: '붙이는 방식', projectX: 'X 방향', projectY: 'Y 방향', projectZ: 'Z 방향', projectLimit: '투영 거리 한계', subsurfLevels: '섭디비전 레벨', cullFace: '건너뛸 면', auxiliaryTarget: '보조 대상',
  bone: '본', boneFrom: '시작 본', boneTo: '끝 본', falloffCurve: '감쇠 커브', falloffUniform: '균일한 감쇠', centerX: '중심 X', centerY: '중심 Y', centerZ: '중심 Z', volumePreserve: '부피 유지', normalized: '정규화', smoothType: '스무스 방식', showAlive: '살아 있는 것 표시', useSize: '파티클 크기 사용', edgeCut: '에지 자르기', particleUv: '파티클 UV', protect: '보호', useChildren: '자식 사용', amountOffset: '양 오프셋',
  usePath: '경로 따라 만들기', preserveShape: '모양 유지', position: '위치', randomPosition: '임의 위치', rotation: '회전', randomRotation: '임의 회전', indexLayer: '번호 레이어', valueLayer: '값 레이어', keepWinding: '면 방향 유지', mixLimit: '최대 각도', useObjectTransform: '오브젝트 변환 사용', useMaxDistance: '최대 거리 사용', rayRadius: '광선 반경', islandsPrecision: '섬 정밀도', uvLayer: 'UV 맵', projectors: '프로젝터 수', axisU: 'U 축', axisV: 'V 축',
  bevelVertexWeights: '꼭짓점 베벨 가중치', bevelEdgeWeights: '에지 베벨 가중치', vertexColors: '꼭짓점 색', sharpEdges: '샤프 에지', seams: '심', creases: '크리스', freestyleEdges: '프리스타일 에지', freestyleFaces: '프리스타일 면', smoothFaces: '부드러운 면', vertMapping: '꼭짓점 대응', edgeMapping: '에지 대응', cornerMapping: '면 모서리 대응', faceMapping: '면 대응', createLayers: '레이어 만들기',
  groupsFrom: '가져올 그룹', sourceGroup: '대상의 그룹', groupsTo: '받을 그룹', layersFrom: '가져올 레이어', sourceLayer: '대상의 레이어', layersTo: '받을 레이어', object2: '오브젝트 2', object3: '오브젝트 3', object4: '오브젝트 4', object5: '오브젝트 5', object6: '오브젝트 6', object7: '오브젝트 7', object8: '오브젝트 8', object9: '오브젝트 9', object10: '오브젝트 10',
  before: '앞', after: '뒤', countBefore: '앞 횟수', countAfter: '뒤 횟수', phase: '위상', roughness: '거칠기', lacunarity: '간극 배율', coefficients: '계수들', additive: '원래 값에 더하기', fn: '함수', amplitude: '진폭', phaseMultiplier: '위상 배율', phaseOffset: '위상 오프셋',
  valueOffset: '값 오프셋', legacyNoise: '옛 노이즈', reference: '기준 값', points: '제어점', step: '간격', useStart: '시작 프레임 사용', useEnd: '끝 프레임 사용', end: '끝', minValue: '최솟값', maxValue: '최댓값', minFrame: '최소 프레임', maxFrame: '최대 프레임', rangeStart: '범위 시작', rangeEnd: '범위 끝', blendIn: '들어올 때 섞기', blendOut: '나갈 때 섞기',
  offsetType: '폭 재는 방식', widthPct: '폭 (퍼센트)', limitMethod: '제한 방식', edgeWeight: '에지 가중치 레이어', vertexWeight: '버텍스 가중치 레이어', profileType: '단면 종류', customProfile: '직접 그린 단면',
  miterOuter: '바깥 마이터', miterInner: '안쪽 마이터', vmeshMethod: '꼭짓점 채우기', useClampOverlap: '겹침 막기', loopSlide: '루프 따라 밀기', material: '머티리얼 번호', markSeam: '심 표시', markSharp: '샤프 표시',
  hardenNormals: '노멀 굳히기', faceStrengthMode: '면 강도 지정', geometryMode: '지오메트리 방식', repeatX: 'X 반복', repeatY: 'Y 반복', viewportResolution: '뷰포트 해상도', spatialSize: '공간 크기', time: '시간',
  waveScaleMin: '가장 작은 파도', waveAlignment: '파도 정렬', foamLayerName: '거품 레이어 이름', foamWhitens: '거품을 하얗게', sprayLayerName: '물보라 레이어 이름',
};
export const propName = (key) => (language === 'ko' ? PROP_KO[key] ?? key : key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()));
