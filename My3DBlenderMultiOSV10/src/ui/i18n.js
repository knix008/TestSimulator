// Two languages, written side by side where the text is used: t('Add', '추가'). No key table can go stale this way.
let language = 'ko';

export const setLanguage = (value) => { language = value === 'en' ? 'en' : 'ko'; };
export const getLanguage = () => language;
export const t = (en, ko) => (language === 'en' ? en : ko ?? en);
/** The name of anything that has `en` and `ko` (operators, modifiers, nodes, …). */
export const nameOf = (item) => (language === 'en' ? item.en : item.ko ?? item.en);

/** Korean names of the enum values shown in drop-downs; anything else is shown as its English title case. */
const ENUM_KO = {
  VOXEL_AMOUNT: '복셀 수', VOXEL_SIZE: '복셀 크기', GRID: '격자 그대로', LOCAL: '로컬', GLOBAL: '글로벌', BLOSC: 'Blosc (LZ4)', ZIP: 'Zip',
  PLANE: '평면', VOLUME: '볼륨', ELLIPSOID: '타원체', PIXEL: '픽셀마다', BAKED: '구운 텍스처', SELECTED: '선택한 것',
  HOLE: '구멍', KEEP: '안쪽만 남기기', ISLAND: '섬 (되살리기)', RATIO: '비율', PROJECT: '투영', MARK: '표시', CLEAR: '해제', IGNORE: '무시', SELF_INTERSECTION: '자기 교차', RELATIVE: '상대', SIMPLE: '단순', CATMULL_CLARK: '캣멀-클라크', SUBDIVIDE_COLLAPSE: '세분화와 축소', SUBDIVIDE: '에지 세분화', COLLAPSE: '에지 축소', QUADS: '사각형',
  VERTEX: '꼭짓점 전체', NEWTON: '자유 비행', KEYED: '목표 따라가기', BOIDS: '무리', FLUID: '유체', SMEAR: '번지기', CLONE: '복제', FILL: '채우기', BLUR: '흐리기', LASSO: '올가미',
  SINGLE: '한쪽', DOUBLE: '양쪽', IRIS: '조리개', CLOCK: '시계', GAMMA_CROSS: '감마 크로스', MULTICAM: '멀티캠', ADJUSTMENT: '조정 레이어', SOFTEN: '부드럽게', BOX_SHARPEN: '선명하게 (상자)', DIAMOND_SHARPEN: '선명하게 (마름모)', LAPLACE: '라플라스', SOBEL: '소벨', PREWITT: '프리윗', KIRSCH: '키르슈', STEP: '단계', PREMULTIPLY: '미리 곱하기', STRAIGHT: '풀기',
  AUTO: '자동', PERSPECTIVE: '원근', TRIPOD: '삼각대', KEYFRAME: '키프레임', PREVIOUS: '앞 프레임', LOCATION: '위치', LOCATION_ROTATION: '위치와 회전', LOCATION_SCALE: '위치와 크기', LOCATION_ROTATION_SCALE: '위치, 회전, 크기', AFFINE: '아핀', MERGE_ADD: '합쳐 더하기', MERGE_SUBTRACT: '합쳐 빼기', ALIGNED: '정렬', FREE: '자유', VECTOR: '직선', UNDISTORT: '왜곡 제거', DISTORT: '왜곡 적용', STABILIZE: '안정화', FIT: '맞추기', ORIGINAL: '원래 크기', POSITION: '위치', RELATIVE_START: '시작에서', RELATIVE_FRAME: '프레임에서', ABSOLUTE_FRAME: '프레임의 위치', POLYNOMIAL: '다항식', DIVISION: '나눗셈', BROWN: '브라운', UPTO: '이전', REMAINED: '이후', LOCK: '잠그기', UNLOCK: '잠금 해제', TOGGLE: '전환', WALL: '벽', GROUND: '바닥', FEATHER: '페더 사용', NO_FEATHER: '페더 없음', BILINEAR: '이중 선형', NEAREST: '최근접', SPEED: '속도', ERROR: '오차', NAME: '이름', LONGEST: '가장 긴 구간', TOTAL: '전체 길이', AVERAGE_ERROR: '평균 오차', SEQUENCE: '끝까지', ROTATION: '회전', UP: '위로', DOWN: '아래로', SQUARE: '사각형',
  POS_X: '+X', POS_Y: '+Y', POS_Z: '+Z', NEG_X: '-X', NEG_Y: '-Y', NEG_Z: '-Z', ORCO: '원래 모양', BIND: '바인드한 모양', FACE_AREA: '면 넓이', CORNER_ANGLE: '모서리 각도', FACE_AREA_WITH_ANGLE: '넓이와 각도', RADIAL: '방사형', DIRECTIONAL: '방향', ICON_SPHERE: '구형', SMOOTH: '부드럽게', ROOT: '제곱근', SHARP: '날카롭게', INVERSE_SQUARE: '역제곱', RANDOM: '임의', SET: '설정', DIV: '나누기', DIF: '차이', AVG: '평균', MIN: '최소', MAX: '최대', ALL: '모두', OR: '둘 중 하나', AND: '둘 다 있는 것', FIXED_COUNT: '고정 개수', FIT_LENGTH: '길이에 맞춤', FIT_CURVE: '커브에 맞춤',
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
};
const title = (value) => String(value).replace(/_/g, ' ').toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

export function enumName(value) {
  if (value == null) return '';
  if (/^([A-Z]|[XYZ]{2,3})$/.test(String(value))) return value;
  if (language === 'ko') return ENUM_KO[value] ?? title(value);
  return /^[A-Z_0-9]+$/.test(value) ? title(value) : value;
}

/** Names of property keys that come straight from tables (modifier and node settings). */
const PROP_KO = {
  gridName: '격자 이름', resolutionMode: '해상도 기준', voxelAmount: '복셀 수', voxelSize: '복셀 크기', interiorBand: '안쪽 띠 두께', adaptivity: '적응도', sampleRadius: '샘플 반경', mapMode: '텍스처 좌표',
  selfIntersection: '자기 교차', sharpness: '날카로움', sculptLevels: '스컬프트 레벨', renderLevels: '렌더 레벨', branchSmoothing: '가지 스무딩', symmetryX: 'X 대칭', symmetryY: 'Y 대칭', symmetryZ: 'Z 대칭', smoothShade: '부드러운 셰이딩', method: '방법',
  bounce: '튕김', children: '자식 수', childRadius: '자식 반지름', renderAs: '그리는 방식', instanceObject: '복제할 오브젝트', selfDistance: '자기 충돌 거리',
  physics: '물리 방식', boidSpeed: '최고 속도', boidDistance: '보는 거리', boidSeparate: '떨어지기', boidAlign: '방향 맞추기', boidCohere: '모이기', boidGoal: '목표 따르기', fluidRadius: '입자 반경', fluidStiffness: '밀어내기', fluidViscosity: '점성', hairStiffness: '뻣뻣함', hairDamping: '감쇠',
  taperStart: '시작 쪽 가늘게', taperEnd: '끝 쪽 가늘게', gap: '간격', wobble: '흔들림', wobbleSize: '흔들림 길이',
  startFactor: '시작 쪽', endFactor: '끝 쪽', dash: '선 길이', fade: '흐려짐', spread: '퍼짐', hue: '색조', saturation: '채도', gain: '게인', lift: '리프트', gamma: '감마', white: '흰색', intensity: '세기', contrast: '대비', bright: '밝기', multiply: '곱하기',
  objectFrom: '시작 오브젝트', objectTo: '끝 오브젝트', falloffType: '감쇠 모양', border: '경계 계수', preserveVolume: '부피 유지', restSource: '기준 모양', onlySmooth: '스무스만', pinBoundary: '경계 고정', showUnborn: '나오기 전 표시', showDead: '사라진 뒤 표시', system: '파티클 시스템', randomScale: '임의 크기', amount: '양', showOriginal: '원본 표시', weight: '가중치', threshold: '임계값', keepSharp: '샤프 유지', mixFactor: '혼합 계수', mixMode: '혼합 방식', parallel: '평행 노멀', vertexGroups: '꼭짓점 그룹', colors: '색', uvs: 'UV', normals: '노멀', maxDistance: '최대 거리', minDistance: '최소 거리', aspectX: '비율 X', aspectY: '비율 Y', scaleX: '크기 X', scaleY: '크기 Y', offsetU: '오프셋 U', offsetV: '오프셋 V', scaleU: '크기 U', scaleV: '크기 V', centerU: '중심 U', centerV: '중심 V', defaultWeight: '기본 가중치', defaultWeightB: '기본 가중치 B', groupB: '그룹 B', mixSet: '대상 꼭짓점', useAdd: '그룹에 추가', addThreshold: '추가 기준', useRemove: '그룹에서 제거', removeThreshold: '제거 기준', vertexGroup: '꼭짓점 그룹', invertGroup: '그룹 반전', evenThickness: '균일 두께', fillRim: '테두리 채우기', onlyRim: '테두리만', flip: '뒤집기', bisect: '평면에서 자르기', fit: '개수 방식', fitLength: '맞출 길이',
  aero: '공기 저항', ballSize: '공 크기', sewingForce: '재봉 힘', charge: '전하', curve: '커브', guideMinDistance: '최소 거리', guideFree: '자유도', pressure: '압력',
  resolution: '해상도', waveScale: '파도 배율', windSpeed: '풍속', windAngle: '바람 방향', choppiness: '물결 날카로움', useFoam: '거품 사용', foamCoverage: '거품 범위', spectrum: '스펙트럼', fetch: '페치', sharpenPeak: '피크 뾰족함', depth: '깊이', useSpray: '물보라 사용', invertSpray: '물보라 반전', source: '대상', matteId: '매트 이름',
  levels: '레벨', x: 'X', y: 'Y', z: 'Z', merge: '병합', mergeDistance: '병합 거리', count: '개수', offsetX: '오프셋 X', offsetY: '오프셋 Y', offsetZ: '오프셋 Z', thickness: '두께', width: '폭', angle: '각도', ratio: '비율', operation: '연산',
  object: '오브젝트', steps: '단계', height: '높이', axis: '축', distance: '거리', start: '시작', length: '길이', group: '그룹', invert: '반전', strength: '강도', scale: '크기', midlevel: '중간값', speed: '속도', factor: '계수', iterations: '반복', mode: '방식', radius: '반지름', offset: '오프셋',
  target: '대상', influence: '영향력', minX: '최소 X', maxX: '최대 X', minY: '최소 Y', maxY: '최대 Y', minZ: '최소 Z', maxZ: '최대 Z', value: '값', color: '색', blend: '혼합 방식', image: '이미지',
  mass: '질량', restitution: '탄성', friction: '마찰', shape: '모양', damping: '감쇠', stiffness: '강성', pinGroup: '고정 그룹', gravityScale: '중력 배율', goal: '목표 강도', kind: '종류', falloff: '감쇠 지수', frameStart: '시작 프레임', frameEnd: '끝 프레임', lifetime: '수명', velocity: '속도', randomVelocity: '임의 속도', gravity: '중력', size: '크기', seed: '시드', hairLength: '헤어 길이', hairSegments: '헤어 세그먼트',
};
export const propName = (key) => (language === 'ko' ? PROP_KO[key] ?? key : key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()));
