// Render workbench: photorealistic pictures of the model with the program's own renderer (no other program
// needed). A render project holds the camera (the current view or a saved camera with depth of field), the picture
// size and quality, the background (a daylight sky with the sun from a date and time, a colour, a gradient or an
// HDR / EXR / PNG / JPEG picture all round) and the ground (shadow catcher or floor). Render materials give objects
// physically based looks (presets or own values, glass, emission, textures); point, spot, rectangle and sun lights
// add light and show as gizmos in the 3D view. Render opens the result tab with the progressive path tracer;
// Preview is a fast raster picture. Pictures save as PNG / JPEG / WEBP, copy, print in the app's own print window,
// and a turntable saves a series of pictures (ZIP of PNG) or a WebM video.
import { defineType, P } from '../core/types.js';
import { placementFromFrame } from '../core/placement.js';
import { defineCommand, defineWorkbench } from './registry.js';
import {
  RENDER_PRESETS, PRESET_IDS, VALUE_PRESETS, presetProps, lookOfRenderMaterial, lookOfMaterial, defaultLook, PATTERNS, BACKGROUNDS, GROUNDS, RENDER_MODES, CAMERA_SOURCES,
  SUN_MODES, PROJECTIONS, LIGHT_TYPES, RENDER_TYPES, POWER_SCALE, lightSpec, lightGizmo, cameraSpec, cameraGizmo, projectSun, projectSettings,
} from './render-lib.js';
import { materialObjectOf } from './material-lib.js';
import { PROJECTIONS as TEXTURE_PROJECTIONS } from '../view/pt/projection.js';
import {
  RenderView, startRender, stopRender, isRendering, hasImage, saveImage, copyImage, printImage, turntable, loadEnvironmentImage, loadTextureImage, openProject, viewCameraSpec, IMAGE_TYPES,
} from '../ui/render-view.js';

const L = (ko, en, group, extra = {}) => ({ ko, en, group, ...extra });
const isKo = (app) => (app.lang?.() ?? 'ko') === 'ko';
const T = (app, k, e) => (isKo(app) ? k : e);
const labels = (map) => Object.fromEntries(Object.entries(map).map(([k, [ko, en]]) => [k, { ko, en }]));

// ───────────────────────── the render project

const BACKGROUND_LABELS = labels({ sky: ['맑은 하늘 (해 포함)', 'Clear sky with sun'], color: ['단색', 'Plain colour'], gradient: ['그러데이션', 'Gradient'], image: ['환경 그림 (HDR·EXR·PNG·JPG)', 'Environment picture (HDR, EXR, PNG, JPG)'] });
const GROUND_LABELS = labels({ shadow: ['그림자만 받기', 'Shadow catcher'], floor: ['바닥', 'Floor'], none: ['없음', 'None'] });
const MODE_LABELS = labels({ pathTracer: ['경로 추적 (사진 품질)', 'Path tracer (photo quality)'], preview: ['빠른 미리보기', 'Quick preview'] });
const SOURCE_LABELS = labels({ view: ['현재 3D 보기', 'Current 3D view'], camera: ['저장한 카메라', 'Saved camera'] });
const SUN_LABELS = labels({ time: ['날짜·시각·위치', 'Date, time and place'], angles: ['방위각·고도', 'Azimuth and elevation'] });
const PROJECTION_LABELS = labels({ perspective: ['원근', 'Perspective'], orthographic: ['평행', 'Orthographic'] });
const TEXTURE_PROJECTION_LABELS = labels({
  uv: ['면 좌표 (없으면 세 방향)', 'Face coordinates (else three sides)'], triplanar: ['세 방향 투영', 'Three sides (triplanar)'],
  box: ['상자 투영', 'Box'], cylindrical: ['원통 투영 (Z 축)', 'Cylinder (Z axis)'], spherical: ['구면 투영', 'Sphere'], planar: ['평면 투영 (위에서)', 'Plane (from above)'],
});
const PRESET_LABELS = Object.fromEntries(PRESET_IDS.map((id) => [id, { ko: RENDER_PRESETS[id].ko, en: RENDER_PRESETS[id].en }]));
const PATTERN_LABELS = labels({ none: ['없음', 'None'], wood: ['나뭇결', 'Wood grain'], brushed: ['헤어라인', 'Brushed lines'], checker: ['체크무늬', 'Checker'], carbon: ['탄소 섬유 짜임', 'Carbon weave'], cast: ['주물 표면', 'Cast surface'] });

defineType('render.project', {
  wb: 'render', icon: 'renderProject', ko: '렌더 프로젝트', en: 'Render project', base: 'RenderProject', kind: 'data', placement: false,
  tipKo: '사진 같은 그림의 설정: 카메라, 그림 크기와 품질, 배경(하늘·색·그러데이션·환경 그림)과 바닥. 아래에 렌더 재료와 조명을 담습니다.',
  tipEn: 'The settings of a photorealistic picture: camera, picture size and quality, background (sky, colour, gradient or environment picture) and ground. Holds the render materials and lights.',
  props: [
    P('CameraSource', 'enum', 'view', L('카메라', 'Camera', 'Camera', { options: CAMERA_SOURCES, optionLabels: SOURCE_LABELS })),
    P('Camera', 'link', null, L('저장한 카메라', 'Saved camera', 'Camera', { linkTypes: ['render.camera'] })),
    P('Mode', 'enum', 'pathTracer', L('렌더러', 'Renderer', 'Picture', { options: RENDER_MODES, optionLabels: MODE_LABELS })),
    P('Width', 'int', 800, L('너비 (픽셀)', 'Width (pixels)', 'Picture', { min: 16, max: 4096 })),
    P('Height', 'int', 600, L('높이 (픽셀)', 'Height (pixels)', 'Picture', { min: 16, max: 4096 })),
    P('Samples', 'int', 128, L('샘플 수', 'Samples', 'Picture', { min: 1, max: 65536, tip: { ko: '픽셀마다 쏘는 빛 경로의 수: 많을수록 깨끗하고 오래 걸립니다', en: 'Light paths per pixel: more is cleaner and slower' } })),
    P('MaxBounces', 'int', 8, L('최대 반사 횟수', 'Max bounces', 'Picture', { min: 1, max: 32 })),
    P('Denoise', 'bool', true, L('노이즈 제거', 'Denoise', 'Picture')),
    P('Exposure', 'float', 1, L('노출', 'Exposure', 'Picture', { min: 0.01, max: 100, step: 0.1 })),
    P('Background', 'enum', 'sky', L('배경', 'Background', 'Background', { options: BACKGROUNDS, optionLabels: BACKGROUND_LABELS })),
    P('BackgroundColor', 'color', '#dfe4ea', L('배경색', 'Background colour', 'Background')),
    P('GradientTop', 'color', '#f4f6f9', L('그러데이션 위', 'Gradient top', 'Background')),
    P('GradientBottom', 'color', '#7c8796', L('그러데이션 아래', 'Gradient bottom', 'Background')),
    P('EnvironmentImage', 'string', '', L('환경 그림', 'Environment picture', 'Background', { readOnly: true, tip: { ko: '환경 그림 불러오기 명령으로 고릅니다', en: 'Chosen with Load environment picture' } })),
    P('EnvironmentData', 'data', '', L('환경 그림 데이터', 'Environment picture data', 'Background', { hidden: true })),
    P('EnvironmentStrength', 'float', 1, L('배경 밝기', 'Background strength', 'Background', { min: 0, max: 100, step: 0.1 })),
    P('EnvironmentRotation', 'angle', 0, L('배경 회전', 'Background rotation', 'Background')),
    P('SunMode', 'enum', 'time', L('해 위치', 'Sun position', 'Sun and sky', { options: SUN_MODES, optionLabels: SUN_LABELS })),
    P('Date', 'string', '2026-06-21', L('날짜 (YYYY-MM-DD)', 'Date (YYYY-MM-DD)', 'Sun and sky')),
    P('Time', 'string', '15:00', L('시각 (HH:MM)', 'Time (HH:MM)', 'Sun and sky')),
    P('Latitude', 'float', 37.57, L('위도 (°)', 'Latitude (°)', 'Sun and sky', { min: -90, max: 90 })),
    P('Longitude', 'float', 126.98, L('경도 (°)', 'Longitude (°)', 'Sun and sky', { min: -180, max: 180 })),
    P('TimeZone', 'float', 9, L('시간대 (UTC+시간)', 'Time zone (UTC + hours)', 'Sun and sky', { min: -14, max: 14 })),
    P('North', 'angle', 0, L('북쪽 방향', 'North direction', 'Sun and sky', { tip: { ko: '+Y 에서 반시계로 돌린 북쪽', en: 'North, turned counter-clockwise from +Y' } })),
    P('SunAzimuth', 'angle', 135, L('해 방위각', 'Sun azimuth', 'Sun and sky', { tip: { ko: '북쪽에서 시계 방향', en: 'Clockwise from north' } })),
    P('SunElevation', 'angle', 45, L('해 고도', 'Sun elevation', 'Sun and sky')),
    P('SunStrength', 'float', 1, L('햇빛 세기', 'Sun strength', 'Sun and sky', { min: 0, max: 100, step: 0.1 })),
    P('Turbidity', 'float', 3, L('대기 탁도', 'Haze (turbidity)', 'Sun and sky', { min: 1.7, max: 10, step: 0.1, tip: { ko: '2 = 아주 맑음, 10 = 뿌연 하늘', en: '2 = very clear, 10 = hazy' } })),
    P('Ground', 'enum', 'shadow', L('바닥', 'Ground', 'Ground', { options: GROUNDS, optionLabels: GROUND_LABELS })),
    P('GroundColor', 'color', '#b9b4aa', L('바닥 색', 'Ground colour', 'Ground')),
    P('GroundReflection', 'percent', 5, L('바닥 반사', 'Ground reflection', 'Ground', { min: 0, max: 100 })),
    P('TurntableFrames', 'int', 36, L('프레임 수', 'Frames', 'Turntable', { min: 2, max: 720 })),
    P('TurntableSamples', 'int', 16, L('프레임당 샘플', 'Samples per frame', 'Turntable', { min: 1, max: 4096 })),
    P('TurntableSeconds', 'float', 6, L('동영상 길이 (초)', 'Video length (s)', 'Turntable', { min: 0.5, max: 600 })),
    P('Group', 'linkList', [], L('재료·조명·카메라', 'Materials, lights and cameras', 'Contents')),
  ],
  children: (o) => o.props.Group ?? [],
  centerClass: RenderView,
  onOpen: (o, app) => app.openSheet?.(o.name),
  build: (o, ctx) => {
    const s = projectSettings(o.props);
    const sun = s.background === 'sky' ? projectSun(o.props) : null;
    return { render: true, info: { width: s.width, height: s.height, samples: s.samples, background: s.background, sun: sun ? { azimuth: Math.round(sun.azimuth * 10) / 10, elevation: Math.round(sun.elevation * 10) / 10 } : null, members: (o.props.Group ?? []).filter((n) => ctx.doc.get(n)).length } };
  },
});

// ───────────────────────── render materials

defineType('render.material', {
  wb: 'render', icon: 'renderMaterial', ko: '렌더 재료', en: 'Render material', base: 'RenderMaterial', kind: 'data', placement: false,
  tipKo: '객체의 사진 같은 겉모습: 색, 금속성, 거칠기, 유리(굴절률), 발광, 투명 코팅, 무늬와 그림 텍스처. 프리셋을 고르면 값이 채워집니다.',
  tipEn: 'The photorealistic look of objects: colour, metallic, roughness, glass (index of refraction), emission, clear coat, patterns and picture textures. A preset fills in the values.',
  props: [
    P('Objects', 'linkList', [], L('적용할 객체', 'Objects', 'Assignment')),
    P('Preset', 'enum', 'plastic', L('프리셋', 'Preset', 'Look', { options: PRESET_IDS, optionLabels: PRESET_LABELS, tip: { ko: '고르면 아래 값이 프리셋 값으로 바뀝니다. 직접 지정은 값을 그대로 씁니다', en: 'Picking one sets the values below; Custom keeps them as they are' } })),
    P('AppliedPreset', 'string', '', L('적용한 프리셋', 'Applied preset', 'Look', { hidden: true })),
    P('Color', 'color', RENDER_PRESETS.plastic.color, L('기본 색', 'Base colour', 'Look')),
    P('UseObjectColor', 'bool', false, L('객체 색 쓰기', 'Use the object colour', 'Look')),
    P('Metallic', 'percent', 0, L('금속성', 'Metallic', 'Look', { min: 0, max: 100 })),
    P('Roughness', 'percent', 35, L('거칠기', 'Roughness', 'Look', { min: 0, max: 100 })),
    P('Transmission', 'percent', 0, L('투과 (유리)', 'Transmission (glass)', 'Look', { min: 0, max: 100 })),
    P('IOR', 'float', 1.46, L('굴절률', 'Index of refraction', 'Look', { min: 1, max: 3, step: 0.01 })),
    P('Clearcoat', 'percent', 0, L('투명 코팅', 'Clear coat', 'Look', { min: 0, max: 100 })),
    P('EmissionColor', 'color', '#ffffff', L('발광 색', 'Emission colour', 'Emission')),
    P('EmissionStrength', 'float', 0, L('발광 세기', 'Emission strength', 'Emission', { min: 0, max: 1000, step: 0.5 })),
    P('Pattern', 'enum', 'none', L('무늬', 'Pattern', 'Texture', { options: PATTERNS, optionLabels: PATTERN_LABELS })),
    P('TextureImage', 'string', '', L('텍스처 그림', 'Texture picture', 'Texture', { readOnly: true, tip: { ko: '텍스처 그림 불러오기 명령으로 고릅니다(기본 색에 곱해짐)', en: 'Chosen with Load texture picture (multiplies the base colour)' } })),
    P('TextureData', 'data', '', L('텍스처 데이터', 'Texture data', 'Texture', { hidden: true })),
    P('TextureScale', 'float', 1, L('텍스처 크기 (UV 배율)', 'Texture size (UV scale)', 'Texture', { min: 0.01, max: 100, step: 0.1, tip: { ko: '1 = 무늬·그림 한 장이 약 100 mm', en: '1 = one tile of pattern or picture is about 100 mm' } })),
    P('Projection', 'enum', 'triplanar', L('텍스처 투영', 'Texture projection', 'Texture', { options: TEXTURE_PROJECTIONS, optionLabels: TEXTURE_PROJECTION_LABELS, tip: { ko: '무늬·그림을 입히는 방법: 면 좌표는 평면·원통 면의 자체 좌표(나머지 면은 세 방향)', en: 'How patterns and pictures are laid on: face coordinates follow plane and cylinder faces (other faces use three sides)' } })),
  ],
  children: () => [],
  build: (o, ctx) => {
    // Picking a preset sets its values (once: afterwards the values can be tuned).
    if (VALUE_PRESETS.includes(o.props.Preset) && o.props.AppliedPreset !== o.props.Preset) {
      Object.assign(o.props, presetProps(o.props.Preset), { AppliedPreset: o.props.Preset });
    } else if (!VALUE_PRESETS.includes(o.props.Preset) && o.props.AppliedPreset !== o.props.Preset) o.props.AppliedPreset = o.props.Preset;
    // A preset whose values were changed by hand is custom from then on.
    const custom = { ...o.props, Preset: VALUE_PRESETS.includes(o.props.Preset) && presetDiffers(o.props) ? 'custom' : o.props.Preset };
    const first = (o.props.Objects ?? []).find((n) => ctx.doc.get(n));
    const look = lookOfRenderMaterial(custom, { objectColor: first ? ctx.doc.get(first).view?.ShapeColor : null, engineering: first ? materialObjectOf(ctx.doc, first)?.props ?? null : null });
    return { look, info: { objects: (o.props.Objects ?? []).length, class: look.class } };
  },
});

function presetDiffers(props) {
  const p = presetProps(props.Preset);
  return Object.entries(p).some(([k, v]) => (typeof v === 'number' ? Math.abs(Number(props[k]) - v) > 1e-9 : props[k] !== v));
}

// ───────────────────────── lights

const lightBuild = (o) => { const spec = lightSpec(o); return { lines: lightGizmo(spec), light: spec }; };
const ON = P('On', 'bool', true, L('켜짐', 'On', 'Light'));
const COLOR = P('Color', 'color', '#fff4e5', L('빛 색', 'Light colour', 'Light'));

defineType('render.pointLight', {
  wb: 'render', icon: 'renderPointLight', ko: '점 조명', en: 'Point light', base: 'PointLight',
  tipKo: '한 점에서 사방으로 빛나는 전구. 반지름이 크면 그림자가 부드러워집니다.', tipEn: 'A bulb shining in every direction from a point; a larger radius gives softer shadows.',
  props: [ON, COLOR, P('Power', 'float', 500, L('세기 (W)', 'Power (W)', 'Light', { min: 0, max: 1e7, step: 10 })), P('Radius', 'length', 5, L('전구 반지름', 'Bulb radius', 'Light', { min: 0 }))],
  build: lightBuild,
});
defineType('render.spotLight', {
  wb: 'render', icon: 'renderSpotLight', ko: '스폿 조명', en: 'Spot light', base: 'SpotLight',
  tipKo: '배치의 -Z 방향으로 원뿔 모양의 빛을 비춥니다.', tipEn: 'Shines a cone of light along its placement’s −Z.',
  props: [ON, COLOR, P('Power', 'float', 800, L('세기 (W)', 'Power (W)', 'Light', { min: 0, max: 1e7, step: 10 })), P('Radius', 'length', 5, L('전구 반지름', 'Bulb radius', 'Light', { min: 0 })),
    P('ConeAngle', 'angle', 30, L('원뿔 반각', 'Cone half angle', 'Light', { min: 1, max: 89 })), P('Softness', 'percent', 30, L('가장자리 부드러움', 'Edge softness', 'Light', { min: 0, max: 100 }))],
  build: lightBuild,
});
defineType('render.areaLight', {
  wb: 'render', icon: 'renderAreaLight', ko: '면 조명', en: 'Area light', base: 'AreaLight',
  tipKo: '배치의 -Z 쪽으로 빛나는 사각형 조명판(소프트박스). 넓을수록 그림자가 부드럽습니다.', tipEn: 'A rectangular panel (soft box) shining toward its placement’s −Z; the larger, the softer the shadows.',
  props: [ON, COLOR, P('Power', 'float', 100, L('세기 (W)', 'Power (W)', 'Light', { min: 0, max: 1e7, step: 10 })),
    P('Width', 'length', 200, L('너비', 'Width', 'Light', { min: 0.1 })), P('Height', 'length', 200, L('높이', 'Height', 'Light', { min: 0.1 }))],
  build: lightBuild,
});
defineType('render.sunLight', {
  wb: 'render', icon: 'renderSunLight', ko: '태양 조명', en: 'Sun light', base: 'SunLight',
  tipKo: '아주 먼 곳에서 오는 평행한 빛. 방위각(+X 에서 +Y 쪽)과 고도로 방향을 정합니다. 배치는 기즈모를 그릴 곳입니다.', tipEn: 'Parallel light from far away, aimed by azimuth (from +X toward +Y) and elevation. The placement is where the gizmo is drawn.',
  props: [ON, COLOR, P('Strength', 'float', 3, L('세기 (조도)', 'Strength (irradiance)', 'Light', { min: 0, max: 1000, step: 0.1 })),
    P('Azimuth', 'angle', 135, L('방위각', 'Azimuth', 'Light')), P('Elevation', 'angle', 45, L('고도', 'Elevation', 'Light', { min: -90, max: 90 })),
    P('AngularDiameter', 'angle', 1, L('겉보기 지름 (그림자 부드러움)', 'Angular diameter (shadow softness)', 'Light', { min: 0.05, max: 30 }))],
  build: lightBuild,
});

// ───────────────────────── saved cameras

defineType('render.camera', {
  wb: 'render', icon: 'renderCamera', ko: '렌더 카메라', en: 'Render camera', base: 'RenderCamera', placement: false,
  tipKo: '저장한 시점: 위치, 바라보는 점, 원근·평행, 시야각, 초점 거리와 조리개(피사계 심도).', tipEn: 'A saved viewpoint: position, target, perspective or orthographic, field of view, focus distance and aperture (depth of field).',
  props: [
    P('Position', 'vector', [300, -300, 220], L('위치', 'Position', 'Camera')),
    P('Target', 'vector', [0, 0, 0], L('바라보는 점', 'Target', 'Camera')),
    P('Up', 'vector', [0, 0, 1], L('위쪽', 'Up', 'Camera')),
    P('Projection', 'enum', 'perspective', L('투영', 'Projection', 'Camera', { options: PROJECTIONS, optionLabels: PROJECTION_LABELS })),
    P('FieldOfView', 'angle', 35, L('세로 시야각', 'Vertical field of view', 'Camera', { min: 1, max: 150 })),
    P('OrthoHeight', 'length', 200, L('평행 투영 높이', 'Orthographic height', 'Camera', { min: 0.001 })),
    P('FocusDistance', 'length', 0, L('초점 거리 (0 = 바라보는 점)', 'Focus distance (0 = target)', 'Lens', { min: 0 })),
    P('FNumber', 'float', 0, L('조리개 F 값 (0 = 끔)', 'Aperture f-number (0 = off)', 'Lens', { min: 0, max: 64, step: 0.1, tip: { ko: '작을수록 초점 밖이 흐려집니다(피사계 심도)', en: 'Smaller blurs more outside the focus (depth of field)' } })),
  ],
  build: (o) => ({ lines: cameraGizmo(cameraSpec(o.props)), camera: cameraSpec(o.props) }),
});

// ───────────────────────── helpers

const projects = (doc) => doc.list().filter((o) => o.type === 'render.project');

/** The project the commands work on: the open result tab's, a selected one (or the one holding a selected member), else the first. */
export function activeProject(app) {
  const doc = app.doc?.();
  if (!doc) return null;
  const open = openProject();
  if (open && doc.get(open)?.type === 'render.project') return open;
  for (const n of app.selectedObjects?.() ?? []) {
    const o = doc.get(n);
    if (o?.type === 'render.project') return n;
    const holder = projects(doc).find((p) => (p.props.Group ?? []).includes(n));
    if (holder) return holder.name;
  }
  return projects(doc)[0]?.name ?? null;
}

/** The active project, made when the document has none. */
function ensureProject(app) {
  const doc = app.doc();
  const name = activeProject(app);
  if (name) return name;
  let made = null;
  app.transact(T(app, '렌더 프로젝트', 'Render project'), () => { made = doc.addObject('render.project', { label: T(app, '렌더', 'Render') }).name; });
  return made;
}

/** Adds an object to a project's contents. */
function addToProject(app, project, name) {
  const doc = app.doc();
  if (!project || !name || !doc.get(project)) return;
  const group = doc.get(project).props.Group ?? [];
  if (!group.includes(name)) app.transact(T(app, '렌더 프로젝트에 넣기', 'Add to render project'), () => doc.setProp(project, 'Group', [...group, name]));
}

/** The box of the visible model (not the render objects): { min, max, centre, size }. */
function modelBox(app) {
  const doc = app.doc();
  const min = [Infinity, Infinity, Infinity]; const max = [-Infinity, -Infinity, -Infinity];
  for (const o of doc.list()) {
    if (RENDER_TYPES.has(o.type) || o.view?.Visibility === false || !doc.results.get(o.name)?.shape) continue;
    let b = null; try { b = doc.shapeInfo(o.name)?.BoundBox; } catch { b = null; }
    if (!b) continue;
    [b.XMin, b.YMin, b.ZMin].forEach((v, i) => { min[i] = Math.min(min[i], v); });
    [b.XMax, b.YMax, b.ZMax].forEach((v, i) => { max[i] = Math.max(max[i], v); });
  }
  if (!Number.isFinite(min[0])) { min.splice(0, 3, -50, -50, 0); max.splice(0, 3, 50, 50, 50); }
  const centre = min.map((v, i) => (v + max[i]) / 2);
  return { min, max, centre, size: Math.max(10, Math.hypot(...max.map((v, i) => v - min[i]))) };
}

const round = (v) => Math.round(v * 1000) / 1000;
/** A light's power (W) that gives about `irradiance` (the sun's is about 3) on the model `distance` mm away. */
const powerFor = (kind, distance, irradiance = 2.5) => Math.max(1, Math.round((irradiance * (kind === 'area' ? Math.PI : 4 * Math.PI) * distance * distance) / POWER_SCALE));
const dist = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
/** A placement at `origin` whose local −Z points at `target`. */
function aimed(origin, target) {
  const d = origin.map((v, i) => v - target[i]);
  const l = Math.hypot(...d) || 1;
  const normal = d.map((v) => v / l);
  const xDir = Math.abs(normal[2]) > 0.95 ? [1, 0, 0] : [-normal[1], normal[0], 0];
  const p = placementFromFrame({ origin: origin.map(round), xDir, normal });
  return { base: p.base.map(round), axis: p.axis, angle: p.angle };
}

/** Makes a render object, puts it in the active project (made when there is none) and selects it. */
async function makeMember(app, type, props, label) {
  const project = ensureProject(app);
  const name = await app.create(type, { props, task: false, label });
  addToProject(app, project, name);
  await app.recompute?.();
  return name;
}

const sel = (app) => app.selectedObjects?.() ?? [];
const selOf = (app, type) => sel(app).filter((n) => app.doc().get(n)?.type === type);

// ───────────────────────── commands

defineCommand('render.project', {
  icon: 'renderProject', ko: '렌더 프로젝트', en: 'Render project', tipKo: '새 렌더 프로젝트를 만듭니다: 카메라·그림 크기·품질·배경·바닥 설정을 담습니다.', tipEn: 'Makes a render project: camera, picture size, quality, background and ground settings.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const name = await app.create('render.project', { props: {}, task: false, label: T(app, '렌더', 'Render') });
    return name;
  },
});

defineCommand('render.camera', {
  icon: 'renderCamera', ko: '현재 보기를 카메라로', en: 'Camera from view', tipKo: '지금 3D 보기의 시점을 렌더 카메라로 저장하고 프로젝트가 그 카메라를 쓰게 합니다.', tipEn: 'Saves the current 3D view as a render camera and makes the project use it.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => {
    const c = viewCameraSpec(app);
    const name = await makeMember(app, 'render.camera', {
      Position: c.position.map(round), Target: c.target.map(round), Up: c.up.map(round), Projection: c.ortho ? 'orthographic' : 'perspective', FieldOfView: round(c.fov), OrthoHeight: round(c.orthoHeight),
    });
    const project = activeProject(app); const doc = app.doc();
    if (project) app.transact(T(app, '카메라 쓰기', 'Use camera'), () => { doc.setProp(project, 'CameraSource', 'camera'); doc.setProp(project, 'Camera', name); });
    return name;
  },
});

defineCommand('render.material', {
  icon: 'renderMaterial', ko: '렌더 재료', en: 'Render material', tipKo: '선택한 객체에 사진 같은 겉모습(프리셋: 플라스틱, 도장, 금속, 유리, 고무, 나무, 도자기 …)을 줍니다.', tipEn: 'Gives the selected objects a photorealistic look (presets: plastic, paints, metals, glass, rubber, wood, ceramic …).',
  enabled: (app) => app.hasDoc(),
  run: async (app, context = {}) => {
    const doc = app.doc();
    const objects = sel(app).filter((n) => !RENDER_TYPES.has(doc.get(n)?.type));
    if (!objects.length) app.notify?.('info', T(app, '객체를 고른 뒤 만들면 그 객체에 적용됩니다. 나중에 "적용할 객체"에 넣어도 됩니다.', 'Select objects first to apply it to them; you can also add them to Objects later.'));
    const preset = VALUE_PRESETS.includes(context.preset) ? context.preset : 'plastic';
    return makeMember(app, 'render.material', { Objects: objects, Preset: preset, AppliedPreset: preset, ...presetProps(preset, { withColor: true }) }, `${T(app, RENDER_PRESETS[preset].ko, RENDER_PRESETS[preset].en)}`);
  },
});

defineCommand('render.pointLight', {
  icon: 'renderPointLight', ko: '점 조명', en: 'Point light', tipKo: '모델 위 앞쪽에 전구 같은 점 조명을 놓습니다.', tipEn: 'Places a bulb-like point light above and in front of the model.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => { const b = modelBox(app); const p = [b.centre[0] - b.size * 0.5, b.centre[1] - b.size * 0.7, b.max[2] + b.size * 0.6]; return makeMember(app, 'render.pointLight', { Placement: { base: p.map(round), axis: [0, 0, 1], angle: 0 }, Power: powerFor('point', dist(p, b.centre)) }); },
});
defineCommand('render.spotLight', {
  icon: 'renderSpotLight', ko: '스폿 조명', en: 'Spot light', tipKo: '모델을 비추는 스폿 조명을 놓습니다.', tipEn: 'Places a spot light aimed at the model.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => { const b = modelBox(app); const p = [b.centre[0] + b.size * 0.6, b.centre[1] - b.size * 0.6, b.max[2] + b.size * 0.8]; return makeMember(app, 'render.spotLight', { Placement: aimed(p, b.centre), Power: powerFor('spot', dist(p, b.centre), 3) }); },
});
defineCommand('render.areaLight', {
  icon: 'renderAreaLight', ko: '면 조명', en: 'Area light', tipKo: '모델 위에 모델을 향한 사각형 조명판(소프트박스)을 놓습니다.', tipEn: 'Places a rectangular soft box above the model, facing it.',
  enabled: (app) => app.hasDoc(),
  run: async (app) => { const b = modelBox(app); const p = [b.centre[0] - b.size * 0.3, b.centre[1] - b.size * 0.4, b.max[2] + b.size * 0.7]; const s = round(b.size * 0.6); return makeMember(app, 'render.areaLight', { Placement: aimed(p, b.centre), Width: s, Height: s, Power: powerFor('area', dist(p, b.centre)) }); },
});
defineCommand('render.sunLight', {
  icon: 'renderSunLight', ko: '태양 조명', en: 'Sun light', tipKo: '먼 곳에서 오는 평행한 햇빛을 더합니다(방위각·고도로 방향).', tipEn: 'Adds parallel sunlight from far away (aimed by azimuth and elevation).',
  enabled: (app) => app.hasDoc(),
  run: async (app) => { const b = modelBox(app); const d = [Math.cos(Math.PI / 4) * Math.cos(Math.PI * 0.75), Math.cos(Math.PI / 4) * Math.sin(Math.PI * 0.75), Math.sin(Math.PI / 4)]; const p = b.centre.map((v, i) => v + d[i] * b.size * 0.8); return makeMember(app, 'render.sunLight', { Placement: { base: p.map(round), axis: [0, 0, 1], angle: 0 } }); },
});

defineCommand('render.render', {
  icon: 'renderRender', ko: '렌더링', en: 'Render', tipKo: '경로 추적으로 사진 같은 그림을 점점 깨끗하게 그립니다(결과 탭에서 진행 상황과 멈춤).', tipEn: 'Renders a photorealistic picture with the path tracer, getting cleaner as it goes (progress and Stop in the result tab).',
  enabled: (app) => app.hasDoc(),
  run: async (app, context = {}) => { const name = context.project ?? ensureProject(app); app.openSheet?.(name); return startRender(app, name, 'pathTracer'); },
});
defineCommand('render.preview', {
  icon: 'renderPreview', ko: '빠른 미리보기', en: 'Quick preview', tipKo: '그림자가 있는 빠른 래스터 그림: 느린 그래픽 카드나 소프트웨어 렌더러에서도 곧바로 보입니다.', tipEn: 'A fast raster picture with shadows: quick even on slow graphics cards or the software renderer.',
  enabled: (app) => app.hasDoc(),
  run: async (app, context = {}) => { const name = context.project ?? ensureProject(app); app.openSheet?.(name); return startRender(app, name, 'preview'); },
});
defineCommand('render.stop', {
  icon: 'renderStop', ko: '렌더링 멈춤', en: 'Stop rendering', tipKo: '진행 중인 렌더링을 멈춥니다(지금까지의 그림은 남습니다).', tipEn: 'Stops the running render (the picture so far stays).',
  enabled: () => isRendering(),
  run: () => { stopRender(); return true; },
});
defineCommand('render.showResult', {
  icon: 'renderShowResult', ko: '렌더 결과 보기', en: 'Show render result', tipKo: '렌더 프로젝트의 결과 탭을 엽니다.', tipEn: 'Opens the render project’s result tab.',
  enabled: (app) => app.hasDoc() && Boolean(activeProject(app)),
  run: (app) => { const name = activeProject(app); if (name) app.openSheet?.(name); return name; },
});
defineCommand('render.saveImage', {
  icon: 'renderSaveImage', ko: '렌더 그림 저장', en: 'Save rendered picture', tipKo: '렌더링한 그림을 PNG, JPEG 또는 WEBP 로 저장합니다.', tipEn: 'Saves the rendered picture as PNG, JPEG or WEBP.',
  enabled: () => hasImage(),
  run: async (app, context = {}) => {
    let format = IMAGE_TYPES.includes(context.format) ? context.format : null;
    if (!format) {
      const v = await app.form({ ko: '렌더 그림 저장', en: 'Save rendered picture', icon: 'renderSaveImage', fields: [{ key: 'format', kind: 'enum', ko: '형식', en: 'Format', value: 'png', options: [{ value: 'png', ko: 'PNG (무손실)', en: 'PNG (lossless)' }, { value: 'jpeg', ko: 'JPEG (작은 파일)', en: 'JPEG (small file)' }, { value: 'webp', ko: 'WEBP', en: 'WEBP' }] }] });
      if (!v) return null;
      format = v.format;
    }
    return saveImage(app, format);
  },
});
defineCommand('render.copyImage', {
  icon: 'renderCopyImage', ko: '렌더 그림 복사', en: 'Copy rendered picture', tipKo: '렌더링한 그림을 클립보드에 복사합니다.', tipEn: 'Copies the rendered picture to the clipboard.',
  enabled: () => hasImage(),
  run: (app) => copyImage(app),
});
defineCommand('render.printImage', {
  icon: 'renderPrintImage', ko: '렌더 그림 인쇄', en: 'Print rendered picture', tipKo: '렌더링한 그림을 인쇄 창에서 미리 보고 인쇄합니다.', tipEn: 'Previews and prints the rendered picture in the print window.',
  enabled: () => hasImage(),
  run: (app) => printImage(app),
});
defineCommand('render.turntable', {
  icon: 'renderTurntable', ko: '턴테이블 애니메이션', en: 'Turntable animation', tipKo: '카메라가 모델 둘레를 한 바퀴 도는 그림들을 렌더링해 PNG 묶음(ZIP)이나 WebM 동영상으로 저장합니다.', tipEn: 'Renders pictures with the camera going once round the model and saves them as a ZIP of PNG pictures or a WebM video.',
  enabled: (app) => app.hasDoc() && !isRendering(),
  run: async (app, context = {}) => {
    const name = context.project ?? ensureProject(app);
    const s = projectSettings(app.doc().get(name).props);
    let opts = context.format ? { frames: context.frames ?? s.turntableFrames, samples: context.samples ?? s.turntableSamples, format: context.format } : null;
    if (!opts) {
      const v = await app.form({ ko: '턴테이블 애니메이션', en: 'Turntable animation', icon: 'renderTurntable', fields: [
        { key: 'frames', kind: 'int', ko: '프레임 수', en: 'Frames', value: s.turntableFrames, min: 2, max: 720 },
        { key: 'samples', kind: 'int', ko: '프레임당 샘플', en: 'Samples per frame', value: s.turntableSamples, min: 1, max: 4096 },
        { key: 'format', kind: 'enum', ko: '저장 형식', en: 'Save as', value: 'zip', options: [{ value: 'zip', ko: 'PNG 그림 묶음 (ZIP)', en: 'PNG pictures (ZIP)' }, { value: 'webm', ko: 'WebM 동영상', en: 'WebM video' }] },
      ] });
      if (!v) return null;
      opts = { frames: v.frames, samples: v.samples, format: v.format };
    }
    app.openSheet?.(name);
    return turntable(app, name, { ...opts, save: context.save !== false });
  },
});
defineCommand('render.environmentImage', {
  icon: 'renderEnvironment', ko: '환경 그림 불러오기', en: 'Load environment picture', tipKo: '둘레 전체를 담은 그림(HDR, EXR, PNG, JPG 정방형 파노라마)을 배경과 빛으로 씁니다.', tipEn: 'Uses an all-round picture (HDR, EXR, PNG or JPG equirectangular panorama) as background and light.',
  enabled: (app) => app.hasDoc(),
  run: (app) => loadEnvironmentImage(app, ensureProject(app)),
});
defineCommand('render.textureImage', {
  icon: 'renderTexture', ko: '텍스처 그림 불러오기', en: 'Load texture picture', tipKo: '선택한 렌더 재료의 기본 색에 그림(PNG, JPG)을 입힙니다.', tipEn: 'Puts a picture (PNG, JPG) on the base colour of the selected render material.',
  enabled: (app) => app.hasDoc() && selOf(app, 'render.material').length > 0,
  run: (app) => loadTextureImage(app, selOf(app, 'render.material')[0]),
});

// ───────────────────────── workbench

defineWorkbench('render', {
  icon: 'renderWorkbench', ko: '렌더링', en: 'Render', order: 96,
  toolbars: [
    { id: 'render.setup', ko: '렌더 설정', en: 'Render setup', items: ['render.project', 'render.camera', 'render.material', 'render.textureImage', 'render.environmentImage'] },
    { id: 'render.lights', ko: '조명', en: 'Lights', items: ['render.pointLight', 'render.spotLight', 'render.areaLight', 'render.sunLight'] },
    { id: 'render.output', ko: '렌더링', en: 'Rendering', items: ['render.render', 'render.preview', 'render.stop', 'render.showResult', '-', 'render.saveImage', 'render.copyImage', 'render.printImage', 'render.turntable'] },
  ],
  menus: [
    { id: 'render', ko: '렌더링', en: 'Render', items: [
      'render.project', 'render.camera', 'render.material', 'render.textureImage', 'render.environmentImage', '-',
      { sub: { ko: '조명', en: 'Lights', icon: 'renderPointLight', items: ['render.pointLight', 'render.spotLight', 'render.areaLight', 'render.sunLight'] } }, '-',
      'render.render', 'render.preview', 'render.stop', 'render.showResult', '-', 'render.saveImage', 'render.copyImage', 'render.printImage', 'render.turntable',
    ] },
  ],
});

export { lookOfMaterial, defaultLook, LIGHT_TYPES };
export const RENDER_LOADED = true;
