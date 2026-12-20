// Brushes: what each kind can be set to, the ones that come with the program, and which one is in hand in each mode.
// All of it lives in doc.paint (made when missing):
//   paint.active   { SCULPT: brush id, VERTEX: …, WEIGHT: …, IMAGE: …, UV: … }
//   paint.edits    { brush id: { setting: value } } what was changed on a brush and not saved into it
//   paint.unified  size, strength, weight and colours all brushes share when so set
//   paint.modes    { SCULPT: { symmetry, tiling, locks, auto-masking … } … } settings of the mode rather than of the brush
// doc.brushes holds the user's own brushes: { id, name, mode, values, from, meta: { author, description, catalog }, preview }.
import { mapped } from './curvemap.js';

export const BRUSH_MODES = ['SCULPT', 'VERTEX', 'WEIGHT', 'IMAGE', 'UV', 'CURVES'];
export const modeOfDoc = (doc) => ({ SCULPT: 'SCULPT', VERTEX_PAINT: 'VERTEX', WEIGHT_PAINT: 'WEIGHT', TEXTURE_PAINT: 'IMAGE' })[doc.mode] ?? null;

/** A free name of the form prefix_1, prefix_2 … in a list of blocks. */
export function freeId(list, prefix) { const taken = new Set((list ?? []).map((x) => x.id)); for (let k = 1; ; k++) if (!taken.has(`${prefix}_${k}`)) return `${prefix}_${k}`; }

// ─────────────── kinds

/** The kinds of brush, by mode. */
export const BRUSH_TYPES = {
  SCULPT: {
    DRAW: ['Draw', '그리기'], DRAW_SHARP: ['Draw Sharp', '날카롭게 그리기'], CLAY: ['Clay', '점토'], CLAY_STRIPS: ['Clay Strips', '점토 띠'], CLAY_THUMB: ['Clay Thumb', '점토 엄지'],
    LAYER: ['Layer', '레이어'], INFLATE: ['Inflate', '부풀리기'], BLOB: ['Blob', '방울'], CREASE: ['Crease', '주름'], SMOOTH: ['Smooth', '부드럽게'], PLANE: ['Plane', '평면'],
    MULTIPLANE_SCRAPE: ['Multiplane Scrape', '두 평면 깎기'], PINCH: ['Pinch', '꼬집기'], GRAB: ['Grab', '잡기'], ELASTIC_DEFORM: ['Elastic Deform', '탄성 변형'], SNAKE_HOOK: ['Snake Hook', '뱀 갈고리'],
    THUMB: ['Thumb', '엄지'], POSE: ['Pose', '포즈'], NUDGE: ['Nudge', '밀기'], ROTATE: ['Rotate', '회전'], TOPOLOGY: ['Slide Relax', '미끄러뜨리기'], BOUNDARY: ['Boundary', '경계'], CLOTH: ['Cloth', '천'],
    SIMPLIFY: ['Density', '밀도'], MASK: ['Mask', '마스크'], DRAW_FACE_SETS: ['Draw Face Sets', '면 세트 그리기'], DISPLACEMENT_ERASER: ['Multires Displacement Eraser', '멀티레졸루션 변위 지우개'],
    DISPLACEMENT_SMEAR: ['Multires Displacement Smear', '멀티레졸루션 변위 문지르기'], PAINT: ['Paint', '칠하기'], SMEAR: ['Smear', '문지르기'],
  },
  VERTEX: { DRAW: ['Draw', '그리기'], BLUR: ['Blur', '흐리기'], AVERAGE: ['Average', '평균'], SMEAR: ['Smear', '문지르기'] },
  WEIGHT: { DRAW: ['Draw', '그리기'], BLUR: ['Blur', '흐리기'], AVERAGE: ['Average', '평균'], SMEAR: ['Smear', '문지르기'] },
  IMAGE: { DRAW: ['Draw', '그리기'], SOFTEN: ['Soften', '흐리기'], SMEAR: ['Smear', '문지르기'], CLONE: ['Clone', '복제'], FILL: ['Fill', '채우기'], MASK: ['Mask', '마스크'] },
  UV: { GRAB: ['Grab', '잡기'], RELAX: ['Relax', '펴기'], PINCH: ['Pinch', '꼬집기'] },
  CURVES: {},
};

export const PAINT_BLEND_MODES = ['MIX', 'DARKEN', 'MUL', 'COLORBURN', 'LINEARBURN', 'LIGHTEN', 'SCREEN', 'COLORDODGE', 'ADD', 'OVERLAY', 'SOFTLIGHT', 'HARDLIGHT', 'VIVIDLIGHT', 'LINEARLIGHT', 'PINLIGHT', 'DIFFERENCE', 'EXCLUSION', 'SUB', 'HUE', 'SATURATION', 'COLOR', 'LUMINOSITY', 'ERASE_ALPHA', 'ADD_ALPHA'];
export const STROKE_METHODS = ['DOTS', 'DRAG_DOT', 'SPACE', 'AIRBRUSH', 'ANCHORED', 'LINE', 'CURVE'];
export const CURVE_PRESETS = ['CUSTOM', 'SMOOTH', 'SMOOTHER', 'SPHERE', 'ROOT', 'SHARP', 'LIN', 'POW4', 'INVSQUARE', 'CONSTANT'];
export const TEXTURE_MAPPINGS = ['VIEW_PLANE', 'AREA_PLANE', 'TILED', '3D', 'RANDOM', 'STENCIL'];

// ─────────────── settings

const n = (def, min, max, en, ko, step = 0.05) => ({ type: 'number', def, min, max, step, en, ko });
const i = (def, min, max, en, ko) => ({ type: 'int', def, min, max, step: 1, en, ko });
const b = (def, en, ko) => ({ type: 'bool', def, en, ko });
const e = (def, options, en, ko) => ({ type: 'enum', def, options, en, ko });
const c = (def, en, ko) => ({ type: 'color', def, en, ko });
const a = (def, en, ko, min = 0, max = 180) => ({ type: 'number', def, min, max, step: 5, en, ko }); // degrees

/** Every setting a brush has, with its range and what it is when nothing says otherwise. */
export const BRUSH_SETTINGS = {
  type: { type: 'string', def: 'DRAW', hidden: true },
  direction: e('ADD', ['ADD', 'SUBTRACT'], 'Direction', '방향'),
  blend: e('MIX', PAINT_BLEND_MODES, 'Blend', '혼합'),
  size: i(50, 1, 500, 'Size', '크기'), // pixels on screen
  radius: n(0.5, 0.001, 1000, 'Radius', '반지름', 0.01), // in the object's own space
  lockSize: e('SCENE', ['VIEW', 'SCENE'], 'Size Unit', '크기 기준'),
  strength: n(0.5, 0, 10, 'Strength', '강도'),
  color: c([1, 0.2, 0.1], 'Color', '색'),
  secondaryColor: c([1, 1, 1], 'Secondary Color', '보조 색'),
  weight: n(1, 0, 1, 'Weight', '가중치'),
  // Falloff
  curvePreset: e('SMOOTH', CURVE_PRESETS, 'Falloff', '감쇠'),
  curve: { type: 'curve', def: [[0, 1], [0.25, 0.94], [0.75, 0.06], [1, 0]], en: 'Falloff Curve', ko: '감쇠 곡선' },
  falloffShape: e('SPHERE', ['SPHERE', 'PROJECTED'], 'Falloff Shape', '감쇠 모양'),
  hardness: n(0, 0, 1, 'Hardness', '단단함'),
  tipRoundness: n(1, 0, 1, 'Tip Roundness', '끝 둥글기'),
  tipScaleX: n(1, 0.0001, 1, 'Tip Scale X', '끝 가로 비율'),
  frontface: b(false, 'Front Faces Only', '앞면만'),
  falloffAngleOn: b(false, 'Normal Falloff', '노멀 감쇠'),
  falloffAngle: a(80, 'Falloff Angle', '감쇠 각도', 0, 90),
  // Stroke
  strokeMethod: e('SPACE', STROKE_METHODS, 'Stroke Method', '스트로크 방식'),
  spacing: i(10, 1, 500, 'Spacing', '간격'),
  adjustStrength: b(true, 'Adjust Strength for Spacing', '간격에 맞춰 강도 조절'),
  adaptiveSpacing: b(false, 'Adaptive Spacing', '적응 간격'),
  sceneSpacing: e('VIEW', ['VIEW', 'SCENE'], 'Spacing Distance', '간격 기준'),
  dashRatio: n(1, 0, 1, 'Dash Ratio', '대시 비율'),
  dashSamples: i(20, 1, 10000, 'Dash Length', '대시 길이'),
  rate: n(0.1, 0.01, 1, 'Rate', '속도', 0.01),
  edgeToEdge: b(false, 'Edge to Edge', '끝에서 끝까지'),
  jitter: n(0, 0, 2, 'Jitter', '흔들림'),
  jitterUnit: e('BRUSH', ['VIEW', 'BRUSH'], 'Jitter Unit', '흔들림 기준'),
  jitterAbsolute: i(0, 0, 1000, 'Jitter Pixels', '흔들림 픽셀'),
  smoothStroke: b(false, 'Stabilize Stroke', '스트로크 안정화'),
  smoothRadius: i(75, 10, 200, 'Stabilize Radius', '안정화 반지름'),
  smoothFactor: n(0.9, 0.5, 0.99, 'Stabilize Factor', '안정화 정도', 0.01),
  inputSamples: i(1, 1, 64, 'Input Samples', '입력 표본 수'),
  paintCurve: { type: 'string', def: '', hidden: true },
  // Pen
  pressureStrength: b(true, 'Pressure: Strength', '필압: 강도'),
  pressureSize: b(false, 'Pressure: Size', '필압: 크기'),
  pressureJitter: b(false, 'Pressure: Jitter', '필압: 흔들림'),
  pressureSpacing: b(false, 'Pressure: Spacing', '필압: 간격'),
  pressureHardness: b(false, 'Pressure: Hardness', '필압: 단단함'),
  pressureFlow: b(false, 'Pressure: Flow', '필압: 흐름'),
  pressureWetMix: b(false, 'Pressure: Wet Mix', '필압: 젖은 섞임'),
  pressureMasking: e('NONE', ['NONE', 'RAMP', 'CUTOFF'], 'Pressure Masking', '필압 마스크'),
  inverseSmoothPressure: b(false, 'Inverse Smooth Pressure', '부드럽게 필압 반대로'),
  tiltStrength: n(0, -1, 1, 'Tilt Strength', '기울기 강도'),
  // Where the surface is
  sculptPlane: e('AREA', ['AREA', 'VIEW', 'X', 'Y', 'Z'], 'Sculpt Plane', '스컬프트 평면'),
  originalNormal: b(false, 'Original Normal', '처음 노멀'),
  originalPlane: b(false, 'Original Plane', '처음 평면'),
  normalRadius: n(0.5, 0, 2, 'Normal Radius', '노멀 반지름'),
  areaRadius: n(0.5, 0, 2, 'Area Radius', '평면 반지름'),
  pressureAreaRadius: b(false, 'Pressure: Area Radius', '필압: 평면 반지름'),
  normalWeight: n(0, 0, 1, 'Normal Weight', '노멀 비중'),
  planeOffset: n(0, -2, 2, 'Plane Offset', '평면 위치'),
  planeTrimOn: b(false, 'Use Plane Trim', '평면 자르기 사용'),
  planeTrim: n(0.5, 0, 1, 'Plane Trim', '평면 자르기'),
  planeHeight: n(1, 0, 1, 'Height', '위쪽 깊이'),
  planeDepth: n(1, 0, 1, 'Depth', '아래쪽 깊이'),
  planeInversion: e('INVERT_DISPLACEMENT', ['INVERT_DISPLACEMENT', 'SWAP_DEPTH_AND_HEIGHT'], 'Inversion', '반전 방식'),
  stabilizeNormal: n(0, 0, 1, 'Stabilize Normal', '노멀 안정화'),
  stabilizePlane: n(0, 0, 1, 'Stabilize Plane', '평면 안정화'),
  // Sculpt
  accumulate: b(false, 'Accumulate', '쌓기'),
  autoSmooth: n(0, 0, 1, 'Auto-Smooth', '자동 부드럽게'),
  topologyRake: n(0, 0, 1, 'Topology Rake', '토폴로지 갈퀴'),
  pinchFactor: n(0.5, 0, 1, 'Pinch', '꼬집기 정도'),
  rakeFactor: n(0, 0, 1, 'Rake', '갈퀴'),
  height: n(0.05, 0, 1, 'Height', '높이', 0.01),
  persistent: b(false, 'Persistent', '지속'),
  scrapeAngle: a(60, 'Plane Angle', '평면 각도', 0, 160),
  scrapeDynamic: b(false, 'Dynamic Mode', '동적 모드'),
  scrapePreview: b(false, 'Show Planes', '평면 보기'),
  smoothType: e('LAPLACIAN', ['LAPLACIAN', 'SURFACE'], 'Deformation', '변형 방식'),
  surfaceShape: n(0.5, 0, 1, 'Shape Preservation', '모양 유지'),
  surfaceCurrent: n(0.5, 0, 1, 'Per Vertex Displacement', '꼭짓점별 이동'),
  surfaceIterations: i(4, 1, 10, 'Iterations', '반복 수'),
  elasticType: e('GRAB', ['GRAB', 'GRAB_BISCALE', 'GRAB_TRISCALE', 'SCALE', 'TWIST'], 'Deformation', '변형 방식'),
  volumePreservation: n(0, 0, 0.9, 'Volume Preservation', '부피 유지'),
  snakeType: e('FALLOFF', ['FALLOFF', 'ELASTIC'], 'Deformation', '변형 방식'),
  slideType: e('DRAG', ['DRAG', 'PINCH', 'EXPAND'], 'Deformation', '변형 방식'),
  smearType: e('DRAG', ['DRAG', 'PINCH', 'EXPAND'], 'Deformation', '변형 방식'),
  grabActive: b(false, 'Grab Active Vertex', '활성 꼭짓점 잡기'),
  grabSilhouette: b(false, 'Grab Silhouette', '윤곽 잡기'),
  deformTarget: e('GEOMETRY', ['GEOMETRY', 'CLOTH_SIM'], 'Deformation Target', '변형 대상'),
  poseType: e('ROTATE_TWIST', ['ROTATE_TWIST', 'SCALE_TRANSLATE', 'SQUASH_STRETCH'], 'Deformation', '변형 방식'),
  poseOrigin: e('TOPOLOGY', ['TOPOLOGY', 'FACE_SETS', 'FACE_SETS_FK'], 'Rotation Origins', '회전 중심'),
  poseOffset: n(0, 0, 2, 'Pose Origin Offset', '포즈 중심 이동'),
  poseSmooth: i(4, 0, 100, 'Smooth Iterations', '부드럽게 반복'),
  poseSegments: i(1, 1, 20, 'Pose IK Segments', '포즈 IK 마디 수'),
  poseLockRotation: b(false, 'Lock Rotation When Scaling', '크기 조절 때 회전 잠금'),
  poseAnchored: b(true, 'Keep Anchor Point', '고정점 유지'),
  connectedOnly: b(true, 'Connected Only', '연결된 것만'),
  disconnectedDistance: n(0.1, 0, 10, 'Max Element Distance', '떨어진 조각 최대 거리', 0.01),
  boundaryType: e('BEND', ['BEND', 'EXPAND', 'INFLATE', 'GRAB', 'TWIST', 'SMOOTH'], 'Deformation', '변형 방식'),
  boundaryFalloff: e('CONSTANT', ['CONSTANT', 'RADIUS', 'LOOP', 'LOOP_INVERT'], 'Boundary Falloff', '경계 감쇠'),
  boundaryOffset: n(0, 0, 30, 'Boundary Origin Offset', '경계 중심 이동'),
  clothType: e('DRAG', ['DRAG', 'PUSH', 'PINCH_POINT', 'PINCH_PERPENDICULAR', 'INFLATE', 'GRAB', 'EXPAND', 'SNAKE_HOOK'], 'Deformation', '변형 방식'),
  clothForceFalloff: e('RADIAL', ['RADIAL', 'PLANE'], 'Force Falloff', '힘 감쇠'),
  clothArea: e('LOCAL', ['LOCAL', 'GLOBAL', 'DYNAMIC'], 'Simulation Area', '시뮬레이션 범위'),
  clothMass: n(1, 0.01, 2, 'Cloth Mass', '천 질량'),
  clothDamping: n(0.01, 0.01, 1, 'Cloth Damping', '천 감쇠', 0.01),
  clothLimit: n(2.5, 0.1, 10, 'Simulation Limit', '시뮬레이션 한계', 0.1),
  clothFalloff: n(0.75, 0, 1, 'Simulation Falloff', '시뮬레이션 감쇠'),
  clothSoftBody: n(0, 0, 1, 'Soft Body Plasticity', '소프트 바디 가소성'),
  clothPin: b(false, 'Pin Simulation Boundary', '시뮬레이션 경계 고정'),
  clothCollision: b(false, 'Use Collisions', '충돌 사용'),
  maskTool: e('DRAW', ['DRAW', 'SMOOTH'], 'Mask Tool', '마스크 도구'),
  // Paint
  alpha: b(true, 'Affect Alpha', '알파에도 적용'),
  antialiasing: b(true, 'Anti-Aliasing', '안티앨리어싱'),
  flow: n(1, 0, 1, 'Flow', '흐름'),
  wetMix: n(0, 0, 1, 'Wet Mix', '젖은 섞임'),
  wetPersistence: n(0, 0, 1, 'Wet Persistence', '젖은 정도 유지'),
  wetRadius: n(0.5, 0, 2, 'Wet Paint Radius', '젖은 칠 반지름'),
  density: n(1, 0, 1, 'Density', '밀도'),
  colorType: e('COLOR', ['COLOR', 'GRADIENT'], 'Paint With', '칠할 것'),
  gradient: { type: 'ramp', def: [[0, [0, 0, 0, 1]], [1, [1, 1, 1, 1]]], en: 'Gradient', ko: '그라디언트' },
  gradientStroke: e('PRESSURE', ['PRESSURE', 'SPACING_REPEAT', 'SPACING_CLAMP'], 'Gradient Along', '그라디언트 기준'),
  gradientSpacing: i(1, 1, 10000, 'Gradient Spacing', '그라디언트 간격'),
  gradientFill: e('LINEAR', ['LINEAR', 'RADIAL'], 'Gradient Fill', '그라디언트 채우기'),
  fillThreshold: n(0.2, 0, 1, 'Fill Threshold', '채우기 허용치'),
  blurKernel: i(2, 1, 50, 'Kernel Radius', '커널 반지름'),
  blurMode: e('GAUSSIAN', ['BOX', 'GAUSSIAN'], 'Blur Mode', '흐리기 방식'),
  sharpThreshold: n(0, 0, 1, 'Sharp Threshold', '선명하게 허용치'),
  maskWeight: n(1, 0, 1, 'Mask Value', '마스크 값'),
  colorJitter: b(false, 'Randomize Color', '색 무작위'),
  hueJitter: n(0, 0, 1, 'Hue', '색조'),
  saturationJitter: n(0, 0, 1, 'Saturation', '채도'),
  valueJitter: n(0, 0, 1, 'Value', '명도'),
  strokeHue: b(false, 'Hue per Stroke', '스트로크마다 색조'),
  strokeSaturation: b(false, 'Saturation per Stroke', '스트로크마다 채도'),
  strokeValue: b(false, 'Value per Stroke', '스트로크마다 명도'),
  // Textures: which block and how it lies; the blocks themselves are doc.textures
  texture: { type: 'texture', def: '', en: 'Texture', ko: '텍스처' },
  textureMapping: e('VIEW_PLANE', TEXTURE_MAPPINGS, 'Mapping', '매핑'),
  textureAngle: a(0, 'Angle', '각도', -360, 360),
  textureRake: b(false, 'Rake', '갈퀴'),
  textureRandom: b(false, 'Random Angle', '무작위 각도'),
  textureRandomAngle: a(360, 'Random Range', '무작위 범위', 0, 360),
  textureOffset: { type: 'vec3', def: [0, 0, 0], step: 0.1, en: 'Offset', ko: '이동' },
  textureScale: { type: 'vec3', def: [1, 1, 1], step: 0.1, en: 'Scale', ko: '크기' },
  textureBias: n(0, -1, 1, 'Sample Bias', '표본 치우침'),
  textureColor: b(false, 'Color as Displacement', '색으로 변위'),
  stencilPosition: { type: 'vec2', def: [256, 256], step: 1, en: 'Stencil Position', ko: '스텐실 위치' },
  stencilSize: { type: 'vec2', def: [256, 256], step: 1, en: 'Stencil Size', ko: '스텐실 크기' },
  maskTexture: { type: 'texture', def: '', en: 'Texture Mask', ko: '텍스처 마스크' },
  maskMapping: e('VIEW_PLANE', ['VIEW_PLANE', 'TILED', 'RANDOM', 'STENCIL'], 'Mask Mapping', '마스크 매핑'),
  maskAngle: a(0, 'Mask Angle', '마스크 각도', -360, 360),
  maskOffset: { type: 'vec3', def: [0, 0, 0], step: 0.1, en: 'Mask Offset', ko: '마스크 이동' },
  maskScale: { type: 'vec3', def: [1, 1, 1], step: 0.1, en: 'Mask Scale', ko: '마스크 크기' },
  maskStencilPosition: { type: 'vec2', def: [256, 256], step: 1, en: 'Mask Stencil Position', ko: '마스크 스텐실 위치' },
  maskStencilSize: { type: 'vec2', def: [256, 256], step: 1, en: 'Mask Stencil Size', ko: '마스크 스텐실 크기' },
  // Cursor
  cursorAdd: c([1, 0.39, 0.39], 'Cursor Color', '커서 색'),
  cursorSubtract: c([0.39, 0.39, 1], 'Cursor Color, Subtracting', '커서 색(빼기)'),
  overlay: b(false, 'Show Texture', '텍스처 보기'),
  overlayAlpha: n(0.33, 0, 1, 'Texture Opacity', '텍스처 불투명도'),
  overlayMask: b(false, 'Show Texture Mask', '텍스처 마스크 보기'),
  overlayMaskAlpha: n(0.33, 0, 1, 'Texture Mask Opacity', '텍스처 마스크 불투명도'),
  overlayFalloff: b(false, 'Show Falloff', '감쇠 보기'),
  overlayFalloffAlpha: n(0.33, 0, 1, 'Falloff Opacity', '감쇠 불투명도'),
  // Auto-masking, as in the mode's own settings
  autoTopology: b(false, 'Topology', '토폴로지'),
  autoFaceSets: b(false, 'Face Sets', '면 세트'),
  autoBoundary: b(false, 'Mesh Boundary', '메시 경계'),
  autoSetBoundary: b(false, 'Face Sets Boundary', '면 세트 경계'),
  autoSteps: i(1, 1, 20, 'Propagation Steps', '번지는 걸음 수'),
  autoCavity: b(false, 'Cavity', '오목한 곳'),
  autoCavityInverted: b(false, 'Cavity (Inverted)', '볼록한 곳'),
  autoCavityFactor: n(1, 0, 1, 'Cavity Factor', '오목함 정도'),
  autoCavityBlur: i(0, 0, 10, 'Cavity Blur', '오목함 흐리기'),
  autoCavityCurveOn: b(false, 'Custom Curve', '직접 정한 곡선'),
  autoCavityCurve: { type: 'curve', def: [[0, 0], [1, 1]], en: 'Cavity Curve', ko: '오목함 곡선' },
  autoStartNormal: b(false, 'Area Normal', '시작한 곳의 노멀'),
  autoStartLimit: a(20, 'Area Normal Limit', '시작 노멀 한계'),
  autoStartFalloff: n(0.25, 0.0001, 1, 'Area Normal Falloff', '시작 노멀 감쇠'),
  autoViewNormal: b(false, 'View Normal', '보는 쪽 노멀'),
  autoViewOcclusion: b(false, 'Occlusion', '가려진 곳'),
  autoViewLimit: a(90, 'View Normal Limit', '보는 쪽 노멀 한계'),
  autoViewFalloff: n(0.25, 0.0001, 1, 'View Normal Falloff', '보는 쪽 노멀 감쇠'),
};
export const AUTOMASK_KEYS = Object.keys(BRUSH_SETTINGS).filter((key) => /^auto[A-Z]/.test(key) && key !== 'autoSmooth');

/** Settings of the mode itself, the same whichever brush is in hand. */
export const MODE_SETTINGS = {
  symmetryX: b(false, 'Symmetry X', 'X 대칭'), symmetryY: b(false, 'Symmetry Y', 'Y 대칭'), symmetryZ: b(false, 'Symmetry Z', 'Z 대칭'),
  radialX: i(1, 1, 64, 'Radial X', 'X 방사 대칭'), radialY: i(1, 1, 64, 'Radial Y', 'Y 방사 대칭'), radialZ: i(1, 1, 64, 'Radial Z', 'Z 방사 대칭'),
  feather: b(true, 'Feather', '겹침 줄이기'),
  tileX: b(false, 'Tiling X', 'X 타일'), tileY: b(false, 'Tiling Y', 'Y 타일'), tileZ: b(false, 'Tiling Z', 'Z 타일'),
  tileOffset: { type: 'vec3', def: [1, 1, 1], step: 0.1, min: 0.01, en: 'Tile Offset', ko: '타일 간격' },
  lockX: b(false, 'Lock X', 'X 잠금'), lockY: b(false, 'Lock Y', 'Y 잠금'), lockZ: b(false, 'Lock Z', 'Z 잠금'),
  gravity: n(0, 0, 1, 'Gravity', '중력'),
  gravityObject: { type: 'object', def: '', en: 'Gravity Direction', ko: '중력 방향' },
  symmetrize: e('NEGATIVE_X', ['NEGATIVE_X', 'POSITIVE_X', 'NEGATIVE_Y', 'POSITIVE_Y', 'NEGATIVE_Z', 'POSITIVE_Z'], 'Symmetrize Direction', '대칭화 방향'),
  showMask: b(true, 'Show Mask', '마스크 보기'), showFaceSets: b(true, 'Show Face Sets', '면 세트 보기'),
  maskOpacity: n(0.75, 0, 1, 'Mask Opacity', '마스크 불투명도'), faceSetOpacity: n(1, 0, 1, 'Face Sets Opacity', '면 세트 불투명도'),
  showCursor: b(true, 'Show Brush Cursor', '브러시 커서 보기'),
  // Vertex and weight paint
  faceMask: b(false, 'Face Selection Masking', '선택한 면만 칠하기'), vertMask: b(false, 'Vertex Selection Masking', '선택한 꼭짓점만 칠하기'),
  autoNormalize: b(false, 'Auto Normalize', '자동 정규화'), multiPaint: b(false, 'Multi-Paint', '여러 그룹 함께'), groupRestrict: b(false, 'Restrict', '그룹에 있는 것만'),
  mirrorWeights: b(false, 'Mirror Vertex Group', '반대쪽 그룹에도'),
  // Texture paint
  occlude: b(true, 'Occlude', '가려진 곳 빼기'), backfaceCulling: b(true, 'Backface Culling', '뒷면 빼기'), normalFalloff: b(true, 'Normal Falloff', '노멀 감쇠'), normalAngle: a(80, 'Normal Angle', '노멀 각도', 0, 90),
  seamBleed: i(2, 0, 64, 'Seam Bleed', '솔기 번짐'), dither: n(0, 0, 2, 'Dither', '디더'),
  paintMode: e('MATERIAL', ['MATERIAL', 'IMAGE'], 'Canvas', '칠할 곳'), canvas: { type: 'image', def: '', en: 'Canvas Image', ko: '칠할 이미지' },
  cloneImage: { type: 'image', def: '', en: 'Clone Image', ko: '복제할 이미지' }, cloneOffset: { type: 'vec2', def: [0, 0], step: 0.01, en: 'Clone Offset', ko: '복제 위치' }, cloneAlpha: n(0.5, 0, 1, 'Clone Opacity', '복제 불투명도'),
  stencilMaskOn: b(false, 'Mask', '마스크 사용'), stencilMask: { type: 'image', def: '', en: 'Mask Image', ko: '마스크 이미지' }, stencilMaskInvert: b(false, 'Invert Mask', '마스크 반전'),
  grabSize: { type: 'vec2', def: [1024, 1024], step: 16, en: 'View Capture Size', ko: '보기 캡처 크기' },
  cavityOn: b(false, 'Cavity Mask', '오목한 곳 마스크'), cavityCurve: { type: 'curve', def: [[0, 0], [0.5, 1], [1, 0]], en: 'Cavity Mask Curve', ko: '오목한 곳 마스크 곡선' },
  // UV sculpting
  uvLockBorders: b(false, 'Lock Borders', '경계 고정'), uvAllIslands: b(false, 'Sculpt All Islands', '모든 섬에 적용'), uvRelax: e('COTAN', ['LAPLACIAN', 'HC', 'COTAN'], 'Relax Method', '펴는 방식'),
  // Dynamic topology, which brushes read too
  dyntopo: b(false, 'Dynamic Topology', '다이나믹 토폴로지'),
  detailMode: e('CONSTANT', ['CONSTANT', 'RELATIVE', 'BRUSH'], 'Detailing', '디테일 방식'), detail: n(0.1, 0.0001, 1000, 'Detail Size', '디테일 크기', 0.01), detailPixels: n(12, 0.5, 40, 'Detail Pixels', '디테일 픽셀', 1),
  detailPercent: n(25, 0.5, 100, 'Detail Percent', '디테일 비율', 1), detailMethod: e('SUBDIVIDE_COLLAPSE', ['SUBDIVIDE', 'COLLAPSE', 'SUBDIVIDE_COLLAPSE'], 'Refine', '다듬기'),
  ...Object.fromEntries(Object.entries(BRUSH_SETTINGS).filter(([key]) => /^auto[A-Z]/.test(key) && key !== 'autoSmooth')),
};

const defaultOf = (spec) => (Array.isArray(spec.def) ? structuredClone(spec.def) : spec.def);

// ─────────────── the brushes that come with the program

const cloth = { strokeMethod: 'DOTS', pressureStrength: true, clothArea: 'DYNAMIC', clothCollision: true };
const held = { strokeMethod: 'DOTS', pressureStrength: false, adjustStrength: false };
const paint = { pressureStrength: false, adjustStrength: false };
/** id: [mode, kind, English, Korean, what differs from the settings' own values]. */
const ESSENTIALS = {
  draw: ['SCULPT', 'DRAW', 'Draw', '그리기'],
  draw_sharp: ['SCULPT', 'DRAW_SHARP', 'Draw Sharp', '날카롭게 그리기', { direction: 'SUBTRACT', curvePreset: 'POW4', spacing: 5 }],
  clay: ['SCULPT', 'CLAY', 'Clay', '점토', { spacing: 3, strength: 0.3, hardness: 0.65, autoSmooth: 0.25, normalRadius: 0.75, inverseSmoothPressure: true, accumulate: true }],
  clay_strips: ['SCULPT', 'CLAY_STRIPS', 'Clay Strips', '점토 띠', { curvePreset: 'SMOOTHER', inputSamples: 6, spacing: 5, tipRoundness: 0.15, normalRadius: 1.2, accumulate: true, adjustStrength: false }],
  clay_thumb: ['SCULPT', 'CLAY_THUMB', 'Clay Thumb', '점토 엄지', { spacing: 6, hardness: 0.5, normalRadius: 1, pressureSize: true, adjustStrength: false }],
  layer: ['SCULPT', 'LAYER', 'Layer', '레이어', { strength: 1, hardness: 0.35, height: 0.05, adjustStrength: false }],
  inflate: ['SCULPT', 'INFLATE', 'Inflate/Deflate', '부풀리기'],
  blob: ['SCULPT', 'BLOB', 'Blob', '방울'],
  crease: ['SCULPT', 'CREASE', 'Crease Polish', '주름', { direction: 'SUBTRACT', strength: 0.25 }],
  crease_sharp: ['SCULPT', 'CREASE', 'Crease Sharp', '날카로운 주름', { direction: 'SUBTRACT', curvePreset: 'POW4', spacing: 3, strength: 0.6, pinchFactor: 0.8, accumulate: true }],
  smooth: ['SCULPT', 'SMOOTH', 'Smooth', '부드럽게', { spacing: 5, strength: 0.7, adjustStrength: false }],
  flatten: ['SCULPT', 'PLANE', 'Flatten/Contrast', '평평하게', { normalRadius: 0.75, areaRadius: 1, accumulate: true }],
  fill: ['SCULPT', 'PLANE', 'Fill/Deepen', '메우기', { spacing: 7, strength: 0.7, planeHeight: 0, planeInversion: 'SWAP_DEPTH_AND_HEIGHT', normalRadius: 1, areaRadius: 1, accumulate: true }],
  scrape: ['SCULPT', 'PLANE', 'Scrape/Fill', '깎기', { spacing: 7, strength: 0.7, planeDepth: 0, planeInversion: 'SWAP_DEPTH_AND_HEIGHT', pressureAreaRadius: true, accumulate: true }],
  trim: ['SCULPT', 'PLANE', 'Trim', '다듬기', { spacing: 7, strength: 0.7, hardness: 0.6, planeDepth: 0, planeInversion: 'SWAP_DEPTH_AND_HEIGHT', stabilizeNormal: 1, areaRadius: 0.6, pressureAreaRadius: true, accumulate: true }],
  plateau: ['SCULPT', 'PLANE', 'Plateau', '고원', { strength: 0.6, hardness: 0.5, normalRadius: 0.3, areaRadius: 1, stabilizeNormal: 1, stabilizePlane: 1 }],
  multiplane: ['SCULPT', 'MULTIPLANE_SCRAPE', 'Scrape Multiplane', '두 평면 깎기', { spacing: 5, strength: 0.7, scrapeDynamic: true, scrapePreview: true }],
  pinch: ['SCULPT', 'PINCH', 'Pinch/Magnify', '꼬집기'],
  grab: ['SCULPT', 'GRAB', 'Grab', '잡기', { ...held, size: 75, strength: 0.4 }],
  grab_2d: ['SCULPT', 'GRAB', 'Grab 2D', '화면 그대로 잡기', { ...held, size: 75, strength: 0.4, falloffShape: 'PROJECTED' }],
  grab_silhouette: ['SCULPT', 'GRAB', 'Grab Silhouette', '윤곽 잡기', { ...held, size: 75, strength: 0.4, grabSilhouette: true }],
  elastic_grab: ['SCULPT', 'ELASTIC_DEFORM', 'Elastic Grab', '탄성 잡기', { ...held, elasticType: 'GRAB_TRISCALE', volumePreservation: 0.4 }],
  snake_hook: ['SCULPT', 'SNAKE_HOOK', 'Snake Hook', '뱀 갈고리', { strength: 1, rakeFactor: 1 }],
  snake_elastic: ['SCULPT', 'SNAKE_HOOK', 'Elastic Snake Hook', '탄성 뱀 갈고리', { strength: 1, rakeFactor: 1, snakeType: 'ELASTIC', volumePreservation: 0.5 }],
  pull: ['SCULPT', 'SNAKE_HOOK', 'Pull', '당기기', { strength: 0.4, pinchFactor: 0 }],
  thumb: ['SCULPT', 'THUMB', 'Thumb', '엄지', { ...held, size: 75, normalRadius: 0.3 }],
  pose: ['SCULPT', 'POSE', 'Pose', '포즈', held],
  nudge: ['SCULPT', 'NUDGE', 'Nudge', '밀기', { normalRadius: 0.3 }],
  twist: ['SCULPT', 'ROTATE', 'Twist', '비틀기', { ...held, strength: 1 }],
  relax_slide: ['SCULPT', 'TOPOLOGY', 'Relax Slide', '미끄러뜨리기', { spacing: 3 }],
  relax_pinch: ['SCULPT', 'TOPOLOGY', 'Relax Pinch', '모으기', { spacing: 3, slideType: 'PINCH' }],
  boundary: ['SCULPT', 'BOUNDARY', 'Boundary', '경계', { ...held, curvePreset: 'CONSTANT' }],
  cloth_drag: ['SCULPT', 'CLOTH', 'Drag Cloth', '천 끌기', { ...cloth, strength: 0.6, clothSoftBody: 0.5 }],
  cloth_push: ['SCULPT', 'CLOTH', 'Push Cloth', '천 밀기', { ...cloth, strength: 0.85, curvePreset: 'SHARP', clothType: 'PUSH', clothSoftBody: 0.3 }],
  cloth_pinch: ['SCULPT', 'CLOTH', 'Pinch Point Cloth', '천 한 점으로 모으기', { ...cloth, strength: 0.3, clothType: 'PINCH_POINT', clothLimit: 3.5, clothSoftBody: 0.4 }],
  cloth_folds: ['SCULPT', 'CLOTH', 'Pinch Folds Cloth', '천 주름 잡기', { ...cloth, clothType: 'PINCH_PERPENDICULAR', clothSoftBody: 0.4 }],
  cloth_inflate: ['SCULPT', 'CLOTH', 'Inflate Cloth', '천 부풀리기', { ...cloth, strength: 0.3, clothType: 'INFLATE', clothDamping: 0.4 }],
  cloth_grab: ['SCULPT', 'CLOTH', 'Grab Cloth', '천 잡기', { ...cloth, pressureStrength: false, strength: 1, clothType: 'GRAB', clothArea: 'LOCAL', clothDamping: 0.6, clothLimit: 5 }],
  cloth_planar: ['SCULPT', 'CLOTH', 'Grab Planar Cloth', '천 평면으로 잡기', { ...cloth, pressureStrength: false, clothType: 'GRAB', clothForceFalloff: 'PLANE' }],
  cloth_expand: ['SCULPT', 'CLOTH', 'Expand/Contract Cloth', '천 늘리기', { ...cloth, strength: 0.6, clothType: 'EXPAND', clothDamping: 0.4 }],
  cloth_bend: ['SCULPT', 'POSE', 'Bend/Twist Cloth', '천 굽히기', { ...held, deformTarget: 'CLOTH_SIM', clothArea: 'DYNAMIC' }],
  cloth_stretch: ['SCULPT', 'POSE', 'Stretch/Move Cloth', '천 늘이며 옮기기', { ...held, deformTarget: 'CLOTH_SIM', clothArea: 'DYNAMIC', poseType: 'SCALE_TRANSLATE' }],
  cloth_boundary: ['SCULPT', 'BOUNDARY', 'Bend Boundary Cloth', '천 경계 굽히기', { ...held, curvePreset: 'SHARP', deformTarget: 'CLOTH_SIM', clothArea: 'DYNAMIC' }],
  cloth_twist: ['SCULPT', 'BOUNDARY', 'Twist Boundary Cloth', '천 경계 비틀기', { ...held, curvePreset: 'SHARP', deformTarget: 'CLOTH_SIM', clothArea: 'DYNAMIC', boundaryType: 'TWIST' }],
  density: ['SCULPT', 'SIMPLIFY', 'Density', '밀도', { autoSmooth: 0.1 }],
  mask: ['SCULPT', 'MASK', 'Mask', '마스크', { strength: 1, hardness: 0.5 }],
  face_sets: ['SCULPT', 'DRAW_FACE_SETS', 'Face Set Paint', '면 세트 칠하기', held],
  erase_multires: ['SCULPT', 'DISPLACEMENT_ERASER', 'Erase Multires Displacement', '멀티레졸루션 변위 지우기', { strength: 1, curvePreset: 'SMOOTHER' }],
  smear_multires: ['SCULPT', 'DISPLACEMENT_SMEAR', 'Smear Multires Displacement', '멀티레졸루션 변위 문지르기', { strength: 1, curvePreset: 'SMOOTHER', spacing: 5, hardness: 0.7, ...paint }],
  paint_soft: ['SCULPT', 'PAINT', 'Paint Soft', '부드럽게 칠하기', { strength: 1, adjustStrength: false }],
  paint_hard: ['SCULPT', 'PAINT', 'Paint Hard', '또렷하게 칠하기', { strength: 1, hardness: 0.8, ...paint }],
  paint_square: ['SCULPT', 'PAINT', 'Paint Square', '네모나게 칠하기', { strength: 1, spacing: 6, tipScaleX: 0.7, tipRoundness: 0.1761, ...paint }],
  paint_airbrush: ['SCULPT', 'PAINT', 'Airbrush', '에어브러시', { strength: 1, strokeMethod: 'AIRBRUSH', curvePreset: 'SHARP', rate: 0.01, pressureFlow: true, adjustStrength: false }],
  paint_blend: ['SCULPT', 'PAINT', 'Paint Blend', '섞어 칠하기', { strength: 1, flow: 0.3, wetMix: 0.6, wetPersistence: 0.4, tipRoundness: 0.4, hardness: 0.4, pressureFlow: true, pressureWetMix: true, ...paint }],
  blend_soft: ['SCULPT', 'PAINT', 'Blend Soft', '부드럽게 섞기', { strength: 1, flow: 0.4, wetMix: 1, pressureFlow: true, ...paint }],
  blend_hard: ['SCULPT', 'PAINT', 'Blend Hard', '또렷하게 섞기', { strength: 1, wetMix: 1, hardness: 0.8, adjustStrength: false }],
  smear: ['SCULPT', 'SMEAR', 'Smear', '문지르기', { strength: 0.6, curvePreset: 'SPHERE', spacing: 5, ...paint }],
  sharpen: ['SCULPT', 'SMEAR', 'Sharpen', '선명하게', { strength: 0.6, curvePreset: 'SPHERE', spacing: 5, smearType: 'PINCH', adjustStrength: false }],
  vertex_soft: ['VERTEX', 'DRAW', 'Paint Soft', '부드럽게 칠하기', { strength: 1 }],
  vertex_hard: ['VERTEX', 'DRAW', 'Paint Hard', '또렷하게 칠하기', { strength: 1, curvePreset: 'CONSTANT', pressureStrength: false }],
  vertex_soft_pressure: ['VERTEX', 'DRAW', 'Paint Soft Pressure', '필압으로 부드럽게', { strength: 1, pressureSize: true }],
  vertex_hard_pressure: ['VERTEX', 'DRAW', 'Paint Hard Pressure', '필압으로 또렷하게', { strength: 1, curvePreset: 'CONSTANT', pressureStrength: false, pressureSize: true }],
  vertex_airbrush: ['VERTEX', 'DRAW', 'Airbrush', '에어브러시', { strength: 1, strokeMethod: 'AIRBRUSH', rate: 0.01 }],
  vertex_blur: ['VERTEX', 'BLUR', 'Blur', '흐리기', { strength: 1, curvePreset: 'CONSTANT', spacing: 5, accumulate: true }],
  vertex_average: ['VERTEX', 'AVERAGE', 'Average', '평균', { strength: 1, curvePreset: 'CONSTANT', spacing: 5, accumulate: true }],
  vertex_smear: ['VERTEX', 'SMEAR', 'Smear', '문지르기', { strength: 0.6, spacing: 5, adjustStrength: false }],
  weight_paint: ['WEIGHT', 'DRAW', 'Paint', '칠하기', { strength: 1, pressureStrength: false }],
  weight_blur: ['WEIGHT', 'BLUR', 'Blur', '흐리기', { strength: 1, accumulate: true }],
  weight_average: ['WEIGHT', 'AVERAGE', 'Average', '평균', { strength: 1, accumulate: true }],
  weight_smear: ['WEIGHT', 'SMEAR', 'Smear', '문지르기', { strength: 0.6, adjustStrength: false }],
  image_soft: ['IMAGE', 'DRAW', 'Paint Soft', '부드럽게 칠하기', { strength: 1, adjustStrength: false }],
  image_hard: ['IMAGE', 'DRAW', 'Paint Hard', '또렷하게 칠하기', { strength: 1, curvePreset: 'CONSTANT', ...paint }],
  image_soft_pressure: ['IMAGE', 'DRAW', 'Paint Soft Pressure', '필압으로 부드럽게', { strength: 1, pressureSize: true, adjustStrength: false }],
  image_hard_pressure: ['IMAGE', 'DRAW', 'Paint Hard Pressure', '필압으로 또렷하게', { strength: 1, curvePreset: 'CONSTANT', pressureSize: true, ...paint }],
  image_airbrush: ['IMAGE', 'DRAW', 'Airbrush', '에어브러시', { strength: 1, strokeMethod: 'AIRBRUSH', curvePreset: 'SHARP', rate: 0.02, adjustStrength: false }],
  image_erase_soft: ['IMAGE', 'DRAW', 'Erase Soft', '부드럽게 지우기', { strength: 1, blend: 'ERASE_ALPHA', ...paint }],
  image_erase_hard: ['IMAGE', 'DRAW', 'Erase Hard', '또렷하게 지우기', { strength: 1, blend: 'ERASE_ALPHA', curvePreset: 'CONSTANT', ...paint }],
  image_blur: ['IMAGE', 'SOFTEN', 'Blur', '흐리기', { strength: 1 }],
  image_smear: ['IMAGE', 'SMEAR', 'Smear', '문지르기', { strength: 0.6, spacing: 5, adjustStrength: false }],
  image_clone: ['IMAGE', 'CLONE', 'Clone', '복제', { strength: 1 }],
  image_fill: ['IMAGE', 'FILL', 'Fill', '채우기', { strength: 1, strokeMethod: 'DOTS' }],
  image_mask: ['IMAGE', 'MASK', 'Mask', '마스크', { strength: 0.5 }],
  uv_grab: ['UV', 'GRAB', 'Grab', '잡기', { ...held, strength: 1 }],
  uv_relax: ['UV', 'RELAX', 'Relax', '펴기', { strokeMethod: 'SPACE', strength: 0.5 }],
  uv_pinch: ['UV', 'PINCH', 'Pinch', '꼬집기', { strokeMethod: 'SPACE', strength: 0.5 }],
};

const asBrush = ([id, [mode, type, en, ko, values]]) => ({ id, mode, en, ko, name: en, essential: true, values: { type, ...values } });
export const ESSENTIAL_BRUSHES = Object.entries(ESSENTIALS).map(asBrush);
const ESSENTIAL = new Map(ESSENTIAL_BRUSHES.map((brush) => [brush.id, brush]));
const FIRST = { SCULPT: 'draw', VERTEX: 'vertex_soft', WEIGHT: 'weight_paint', IMAGE: 'image_soft', UV: 'uv_grab' };

// ─────────────── state

/** The paint settings of a document, with whatever is missing filled in. */
export function paintOf(doc) {
  const p = doc.paint ??= {};
  p.active ??= {};
  for (const mode of Object.keys(FIRST)) p.active[mode] ??= FIRST[mode];
  p.previous ??= {};
  p.edits ??= {};
  p.unified ??= {};
  // One radius and one colour for all brushes, as the program has always worked; strength and weight belong to the brush.
  for (const [key, value] of Object.entries({ useSize: true, useStrength: false, useWeight: false, useColor: true })) p.unified[key] ??= value;
  for (const key of ['size', 'radius', 'lockSize', 'strength', 'color', 'secondaryColor', 'weight']) p.unified[key] ??= defaultOf(BRUSH_SETTINGS[key]);
  p.modes ??= {};
  for (const mode of [...Object.keys(FIRST), 'CURVES']) p.modes[mode] ??= {};
  return p;
}

const SHARED = { size: 'useSize', radius: 'useSize', lockSize: 'useSize', strength: 'useStrength', weight: 'useWeight', color: 'useColor', secondaryColor: 'useColor' };

export const findBrush = (doc, id) => ESSENTIAL.get(id) ?? doc.brushes?.find((brush) => brush.id === id) ?? null;
export const brushesOf = (doc, mode) => [...ESSENTIAL_BRUSHES.filter((brush) => brush.mode === mode), ...(doc.brushes ?? []).filter((brush) => brush.mode === mode)];
export const activeBrushId = (doc, mode) => { const id = paintOf(doc).active[mode]; return findBrush(doc, id) ? id : FIRST[mode]; };

/** Every setting of a brush as it stands: its own, with what was changed since, and what all brushes share. */
export function brushValues(doc, id) {
  const p = paintOf(doc);
  const brush = findBrush(doc, id);
  const out = {};
  for (const [key, spec] of Object.entries(BRUSH_SETTINGS)) out[key] = brush?.values[key] ?? defaultOf(spec);
  Object.assign(out, p.edits[id]);
  for (const [key, use] of Object.entries(SHARED)) if (p.unified[use]) out[key] = p.unified[key];
  return out;
}

/** The brush in hand in a mode: { id, name, mode, values }. */
export function activeBrush(doc, mode) {
  const id = activeBrushId(doc, mode);
  return { ...findBrush(doc, id), id, values: brushValues(doc, id) };
}

export function setBrushValue(doc, mode, key, value, id = activeBrushId(doc, mode)) {
  const p = paintOf(doc);
  if (SHARED[key] && p.unified[SHARED[key]]) { p.unified[key] = value; return; }
  (p.edits[id] ??= {})[key] = value;
}
export const brushEdited = (doc, id) => Object.keys(doc.paint?.edits?.[id] ?? {}).length > 0;

export function modeValue(doc, mode, key) { return paintOf(doc).modes[mode]?.[key] ?? defaultOf(MODE_SETTINGS[key]); }
export function setModeValue(doc, mode, key, value) { (paintOf(doc).modes[mode] ??= {})[key] = value; }
export function modeValues(doc, mode) { return Object.fromEntries(Object.entries(MODE_SETTINGS).map(([key, spec]) => [key, paintOf(doc).modes[mode]?.[key] ?? defaultOf(spec)])); }

export function setActiveBrush(doc, mode, id, toggle = false) {
  const p = paintOf(doc);
  const brush = findBrush(doc, id);
  if (!brush || brush.mode !== mode) return false;
  if (p.active[mode] === id) { if (!toggle || !findBrush(doc, p.previous[mode])) return true; id = p.previous[mode]; }
  p.previous[mode] = p.active[mode];
  p.active[mode] = id;
  return true;
}

/** A brush of the user's own, made from the one in hand with everything that was changed on it. */
export function saveBrushAs(doc, id, { name = '', catalog = '' } = {}) {
  const from = findBrush(doc, id);
  if (!from) return null;
  const own = {};
  const now = brushValues(doc, id);
  for (const [key, spec] of Object.entries(BRUSH_SETTINGS)) if (JSON.stringify(now[key]) !== JSON.stringify(spec.def)) own[key] = structuredClone(now[key]);
  own.type = now.type;
  doc.brushes ??= [];
  const taken = new Set(brushesOf(doc, from.mode).map((brush) => brush.name));
  const base = name || from.name;
  let title = base;
  for (let k = 1; taken.has(title); k++) title = `${base}.${String(k).padStart(3, '0')}`;
  const brush = { id: freeId(doc.brushes, 'brush'), name: title, mode: from.mode, values: own, from: from.essential ? from.id : from.from ?? '', meta: { author: '', description: '', catalog }, preview: null };
  doc.brushes.push(brush);
  return brush;
}

// ─────────────── falloff

/** The strength at a distance from the middle (0) to the edge (1). */
export function falloffCurve(preset, curve = null) {
  switch (preset) {
    case 'SMOOTHER': return (t) => { const p = 1 - t; return p * p * p * (p * (p * 6 - 15) + 10); };
    case 'SPHERE': return (t) => Math.sqrt(Math.max(0, 1 - t * t));
    case 'ROOT': return (t) => Math.sqrt(1 - t);
    case 'SHARP': return (t) => (1 - t) * (1 - t);
    case 'LIN': return (t) => 1 - t;
    case 'POW4': return (t) => { const p = (1 - t) * (1 - t); return p * p; };
    case 'INVSQUARE': return (t) => (1 - t) * (1 + t);
    case 'CONSTANT': return () => 1;
    case 'CUSTOM': { const table = curveTable(curve ?? BRUSH_SETTINGS.curve.def, 256); return (t) => tableAt(table, t); }
    default: return (t) => { const p = 1 - t; return p * p * (3 - 2 * p); };
  }
}

/** A curve through points (x from 0 to 1), drawn as every hand-drawn curve is, as a table. */
export function curveTable(points, size = 256) {
  const list = [...points].sort((p, q) => p[0] - q[0]);
  return Float64Array.from({ length: size }, (_, s) => (list.length ? mapped(list, s / (size - 1), -Infinity, Infinity) : 0));
}
export function tableAt(table, x) {
  const at = Math.max(0, Math.min(1, x)) * (table.length - 1);
  const k = Math.min(table.length - 2, Math.floor(at));
  return table[k] + (table[k + 1] - table[k]) * (at - k);
}

/** The points a preset button puts into the falloff curve. */
export const FALLOFF_SHAPES = {
  SHARP: [[0, 1], [0.25, 0.5], [0.75, 0.04], [1, 0]],
  SMOOTH: [[0, 1], [0.25, 0.94], [0.75, 0.06], [1, 0]],
  MAX: [[0, 1], [1, 1]],
  LINE: [[0, 1], [1, 0]],
  ROUND: [[0, 1], [0.5, 0.9], [0.86, 0.5], [1, 0]],
  ROOT: [[0, 1], [0.25, 0.95], [0.75, 0.44], [1, 0]],
};

/**
 * How much a dab must give when dabs lie close together, so that a stroke comes out as strong as one dab: 1 ÷ the most that
 * the falloffs of neighbouring dabs add up to.
 */
export function spacingAttenuation(values) {
  const spacing = values.spacing;
  if (!values.adjustStrength || values.strokeMethod !== 'SPACE' || spacing >= 100) return 1;
  const at = falloffCurve(values.curvePreset, values.curve);
  const step = spacing / 50;
  const count = 100 / spacing;
  let most = 0;
  for (let k = 0; k < 8; k++) {
    const x0 = (k / 8) * step;
    let sum = 0;
    for (let j = 0; j < count; j++) { const x = Math.abs(x0 + j * step - 1); if (x < 1) sum += at(x); }
    most = Math.max(most, sum);
  }
  return most > 0 ? Math.min(1, 1 / most) : 1;
}
