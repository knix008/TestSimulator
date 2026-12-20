// The names of what can be chosen in sculpting and painting. Many of these words mean something else elsewhere in the program, so they are looked up
// here first, and only then among the names all of it shares.
import { allOps } from '../core/ops.js';
import { enumName, t } from './i18n.js';

const WORDS = {
  MIX: ['Mix', '혼합'], DARKEN: ['Darken', '어둡게'], MUL: ['Multiply', '곱하기'], COLORBURN: ['Color Burn', '색 번'], LINEARBURN: ['Linear Burn', '선형 번'], LIGHTEN: ['Lighten', '밝게'], SCREEN: ['Screen', '스크린'], COLORDODGE: ['Color Dodge', '색 닷지'],
  ADD: ['Add', '더하기'], OVERLAY: ['Overlay', '오버레이'], SOFTLIGHT: ['Soft Light', '소프트 라이트'], HARDLIGHT: ['Hard Light', '하드 라이트'], VIVIDLIGHT: ['Vivid Light', '비비드 라이트'], LINEARLIGHT: ['Linear Light', '선형 라이트'], PINLIGHT: ['Pin Light', '핀 라이트'],
  DIFFERENCE: ['Difference', '차이'], EXCLUSION: ['Exclusion', '제외'], SUB: ['Subtract', '빼기'], SUBTRACT: ['Subtract', '빼기'], MULTIPLY: ['Multiply', '곱하기'], DIVIDE: ['Divide', '나누기'], LUMINOSITY: ['Luminosity', '광도'], ERASE_ALPHA: ['Erase Alpha', '알파 지우기'], ADD_ALPHA: ['Add Alpha', '알파 더하기'],
  HUE: ['Hue', '색조'], SATURATION: ['Saturation', '채도'], VALUE: ['Value', '값'], COLOR: ['Color', '색'], GRADIENT: ['Gradient', '그라디언트'],
  CUSTOM: ['Custom', '직접 그린 곡선'], SMOOTH: ['Smooth', '부드럽게'], SMOOTHER: ['Smoother', '더 부드럽게'], SPHERE: ['Sphere', '구'], ROOT: ['Root', '제곱근'], SHARP: ['Sharp', '날카롭게'], LIN: ['Linear', '선형'], POW4: ['Sharper', '더 날카롭게'], INVSQUARE: ['Inverse Square', '역제곱'], CONSTANT: ['Constant', '일정하게'],
  PROJECTED: ['Projected', '화면 너머까지'], VIEW: ['View', '화면'], SCENE: ['Scene', '장면'], BRUSH: ['Brush', '브러시'], OPERATOR: ['Operator', '직접 정함'],
  DOTS: ['Dots', '점'], DRAG_DOT: ['Drag Dot', '점 끌기'], SPACE: ['Space', '간격마다'], AIRBRUSH: ['Airbrush', '에어브러시'], ANCHORED: ['Anchored', '고정'], LINE: ['Line', '선'], CURVE: ['Curve', '커브'],
  NONE: ['None', '없음'], RAMP: ['Ramp', '점차'], CUTOFF: ['Cutoff', '잘라 내기'], AREA: ['Area', '닿은 면'], INVERT_DISPLACEMENT: ['Invert Displacement', '변위 반전'], SWAP_DEPTH_AND_HEIGHT: ['Swap Height and Depth', '높이와 깊이 바꾸기'],
  LAPLACIAN: ['Laplacian', '라플라시안'], SURFACE: ['Surface', '표면 유지'], GRAB: ['Grab', '잡기'], GRAB_BISCALE: ['Bi-Scale Grab', '두 배율 잡기'], GRAB_TRISCALE: ['Tri-Scale Grab', '세 배율 잡기'], SCALE: ['Scale', '크기'], TWIST: ['Twist', '비틀기'], FALLOFF: ['Radius Falloff', '반지름 감쇠'], ELASTIC: ['Elastic', '탄성'],
  DRAG: ['Drag', '끌기'], PINCH: ['Pinch', '모으기'], EXPAND: ['Expand', '펼치기'], GEOMETRY: ['Geometry', '지오메트리'], CLOTH_SIM: ['Cloth Simulation', '천 시뮬레이션'], ROTATE_TWIST: ['Rotate/Twist', '회전·비틀기'], SCALE_TRANSLATE: ['Scale/Translate', '크기·이동'], SQUASH_STRETCH: ['Squash & Stretch', '누르기·늘이기'],
  TOPOLOGY: ['Topology', '토폴로지'], FACE_SETS: ['Face Sets', '면 세트'], FACE_SETS_FK: ['Face Sets FK', '면 세트 FK'], BEND: ['Bend', '굽히기'], INFLATE: ['Inflate', '부풀리기'], RADIUS: ['Brush Radius', '브러시 반지름'], LOOP: ['Loop', '되풀이'], LOOP_INVERT: ['Loop and Invert', '되풀이·반전'],
  PUSH: ['Push', '밀기'], PINCH_POINT: ['Pinch Point', '한 점으로 모으기'], PINCH_PERPENDICULAR: ['Pinch Perpendicular', '직각으로 모으기'], SNAKE_HOOK: ['Snake Hook', '뱀 갈고리'], RADIAL: ['Radial', '방사형'], PLANE: ['Plane', '평면'], LOCAL: ['Local', '부분'], GLOBAL: ['Global', '전체'], DYNAMIC: ['Dynamic', '동적'],
  DRAW: ['Draw', '그리기'], PRESSURE: ['Pressure', '필압'], SPACING_REPEAT: ['Spacing, Repeated', '간격 되풀이'], SPACING_CLAMP: ['Spacing, Clamped', '간격 한 번'], LINEAR: ['Linear', '선형'], BOX: ['Box', '상자'], GAUSSIAN: ['Gaussian', '가우시안'],
  VIEW_PLANE: ['View Plane', '화면 평면'], AREA_PLANE: ['Area Plane', '표면 평면'], TILED: ['Tiled', '타일'], '3D': ['3D', '3D'], RANDOM: ['Random', '무작위'], STENCIL: ['Stencil', '스텐실'],
  NEGATIVE_X: ['−X to +X', '−X에서 +X로'], POSITIVE_X: ['+X to −X', '+X에서 −X로'], NEGATIVE_Y: ['−Y to +Y', '−Y에서 +Y로'], POSITIVE_Y: ['+Y to −Y', '+Y에서 −Y로'], NEGATIVE_Z: ['−Z to +Z', '−Z에서 +Z로'], POSITIVE_Z: ['+Z to −Z', '+Z에서 −Z로'], SETTING: ['As in the Panel', '패널 설정대로'],
  MATERIAL: ['Material', '재질'], IMAGE: ['Image', '이미지'], HC: ['HC', 'HC'], COTAN: ['Geometry', '지오메트리'], RELATIVE: ['Relative', '화면 기준'], SUBDIVIDE: ['Subdivide', '나누기'], COLLAPSE: ['Collapse', '합치기'], SUBDIVIDE_COLLAPSE: ['Subdivide and Collapse', '나누고 합치기'],
  // What the operators ask
  VALUE_INVERSE: ['Value Inverted', '반대 값'], INVERT: ['Invert', '반전'], SHARPEN: ['Sharpen', '또렷하게'], GROW: ['Grow', '넓히기'], SHRINK: ['Shrink', '줄이기'], CONTRAST_INCREASE: ['Increase Contrast', '대비 높이기'], CONTRAST_DECREASE: ['Decrease Contrast', '대비 낮추기'], MESH: ['Mesh', '메시'],
  RANDOM_PER_VERTEX: ['per Vertex', '꼭짓점마다'], RANDOM_PER_FACE_SET: ['per Face Set', '면 세트마다'], RANDOM_PER_LOOSE_PART: ['per Loose Part', '떨어진 조각마다'], MASKED: ['From Masked', '마스크에서'], ENVELOPES: ['From Envelopes', '엔벨로프에서'], VISIBLE: ['From Visible', '보이는 것에서'], ALL: ['All', '전체'], SELECTION: ['From Edit Mode Selection', '편집 모드 선택에서'],
  LOOSE_PARTS: ['By Loose Parts', '떨어진 조각으로'], MATERIALS: ['By Materials', '재질로'], NORMALS: ['By Normals', '노멀로'], UV_SEAMS: ['By UV Seams', 'UV 솔기로'], CREASES: ['By Edge Creases', '엣지 크리즈로'], BEVEL_WEIGHT: ['By Edge Bevel Weight', '엣지 베벨 가중치로'], SHARP_EDGES: ['By Sharp Edges', '날카로운 엣지로'], FACE_SET_BOUNDARIES: ['By Face Set Boundaries', '면 세트 경계로'],
  DELETE_GEOMETRY: ['Delete Geometry', '면 지우기'], FAIR_POSITIONS: ['Fair Positions', '위치 고르게'], FAIR_TANGENCY: ['Fair Tangency', '접선 고르게'], TOGGLE: ['Toggle', '켜고 끄기'], SHOW_ACTIVE: ['Show Active', '이 면 세트만 보기'], HIDE_ACTIVE: ['Hide Active', '이 면 세트 숨기기'], HIDE: ['Hide', '숨기기'], SHOW: ['Show', '보이기'], OUTSIDE: ['Outside', '바깥쪽'], Inside: ['Inside', '안쪽'],
  RELAX: ['Relax', '펴기'], RELAX_FACE_SETS: ['Relax Face Sets', '면 세트 경계 펴기'], SURFACE_SMOOTH: ['Surface Smooth', '모양 지키며 부드럽게'], ENHANCE_DETAILS: ['Enhance Details', '세부 살리기'], ERASE_DISPLACEMENT: ['Erase Displacement', '변위 지우기'], WORLD: ['World', '월드'], GRAVITY: ['Gravity', '중력'],
  FILL: ['Fill', '채우기'], BRIGHTNESS: ['Brightness', '밝기'], CONTRAST: ['Contrast', '대비'], RED: ['Red', '빨강'], GREEN: ['Green', '초록'], BLUE: ['Blue', '파랑'], MASK: ['Mask', '마스크'], GEODESIC: ['Geodesic', '표면 거리'], TOPOLOGY_DIAGONALS: ['Topology with Diagonals', '토폴로지(대각선 포함)'], SPHERICAL: ['Spherical', '구형'],
  BOUNDARY_TOPOLOGY: ['Boundary Topology', '경계에서'], BOUNDARY_FACE_SET: ['Boundary Face Set', '면 세트 경계에서'], ACTIVE_FACE_SET: ['Active Face Set', '활성 면 세트'], UNION: ['Union', '합치기'], JOIN: ['Join', '그대로 더하기'], PROJECT: ['Project', '보는 방향으로 퍼지게'], FIXED: ['Fixed', '같은 굵기로'], EXACT: ['Exact', '정밀'], FLOAT: ['Float', '빠름'], MANIFOLD: ['Manifold', '닫힌 면'],
  DYNTOPO: ['Dyntopo', '다이나믹 토폴로지'], VOXEL: ['Voxel', '복셀'], ORIGIN: ['Origin', '원점'], UNMASKED: ['Unmasked', '마스크 안 된 곳'], BORDER: ['Mask Border', '마스크 경계'], ACTIVE: ['Active Vertex', '활성 꼭짓점'], MOVE: ['Move', '이동'], ROTATE: ['Rotate', '회전'], SELECT: ['Select', '선택'], DESELECT: ['Deselect', '선택 해제'],
  BASE_COLOR: ['Base Color', '기본 색'], SPECULAR: ['Specular', '스페큘러'], ROUGHNESS: ['Roughness', '거칠기'], METALLIC: ['Metallic', '금속성'], NORMAL: ['Normal', '노멀'], BUMP: ['Bump', '범프'], DISPLACEMENT: ['Displacement', '변위'], COLOR_ATTRIBUTE: ['Color Attribute', '색 속성'], BLANK: ['Blank', '빈 그림'], UV_GRID: ['UV Grid', 'UV 격자'], COLOR_GRID: ['Color Grid', '색 격자'],
  POINT: ['Vertex', '꼭짓점'], CORNER: ['Face Corner', '면 모서리'], FLOAT_COLOR: ['Color', '색(실수)'], BYTE_COLOR: ['Byte Color', '색(바이트)'], MAX: ['Max', '최대'], ROUND: ['Round', '둥글게'], TRANSLATION: ['Move', '이동'], ROTATION: ['Rotate', '회전'], PRIMARY: ['Texture', '텍스처'], SECONDARY: ['Texture Mask', '텍스처 마스크'], UP: ['Up', '위로'], DOWN: ['Down', '아래로'],
  HSV: ['Hue, Saturation, Value', '색조·채도·명도'], SVH: ['Saturation, Value, Hue', '채도·명도·색조'], VHS: ['Value, Hue, Saturation', '명도·색조·채도'], LUMINANCE: ['Luminance', '휘도'],
};
const BY_SETTING = { clothType: { EXPAND: ['Expand', '늘리기'] }, smoothType: { SURFACE: ['Surface', '표면'] }, lockSize: { VIEW: ['Pixels', '픽셀'], SCENE: ['Scene Units', '장면 단위'] } };

/** The name of a choice; `setting`: what it is chosen for. */
export const wordOf = (id, setting = '') => { const w = BY_SETTING[setting]?.[id] ?? WORDS[id]; return w ? t(...w) : enumName(id); };

/** Gives the choices of this area's operators their names in the forms that ask for them. */
export function nameChoices() {
  for (const op of allOps()) if (/^(sculpt|paint|brush|palette|paintcurve)\./.test(op.id)) for (const p of op.props ?? []) if (p.type === 'enum' && Array.isArray(p.options) && typeof p.options[0] === 'string') { p.names ??= {}; for (const o of p.options) if (WORDS[o]) p.names[o] ??= WORDS[o]; }
}
