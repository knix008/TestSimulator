// Which settings a brush goes by: what a panel shows for the brush in hand, and nothing that would do nothing.
import { MODE_SETTINGS } from './brushes.js';

const of = (...types) => { const set = new Set(types); return ({ type }) => set.has(type); };
const not = (...types) => { const set = new Set(types); return ({ type }) => !set.has(type); };
const both = (...tests) => (v, mode) => tests.every((test) => test(v, mode));
const any = (...tests) => (v, mode) => tests.some((test) => test(v, mode));
const on = (key, ...values) => (v) => (values.length ? values.includes(v[key]) : Boolean(v[key]));
const only = (...modes) => (v, mode) => modes.includes(mode);
const along = on('strokeMethod', 'SPACE', 'LINE', 'CURVE');
const path = on('strokeMethod', 'SPACE', 'DOTS', 'AIRBRUSH');

const SCULPT = only('SCULPT');
const PLANES = of('CLAY', 'CLAY_STRIPS', 'PLANE');
const COLORS = of('PAINT', 'SMEAR');
const FLAT = of('MASK', 'PAINT', 'SMEAR', 'DRAW_FACE_SETS', 'SMOOTH', 'SIMPLIFY', 'TOPOLOGY', 'DISPLACEMENT_ERASER', 'DISPLACEMENT_SMEAR'); // these read no plane of the surface
const simulated = any(of('CLOTH'), both(of('POSE', 'BOUNDARY'), on('deformTarget', 'CLOTH_SIM')));
const painting = any(both(SCULPT, of('PAINT')), both(only('VERTEX'), of('DRAW')), both(only('IMAGE'), of('DRAW', 'FILL')));
const textured = any(both(SCULPT, not('MASK', 'DRAW_FACE_SETS', 'SMOOTH', 'SIMPLIFY', 'TOPOLOGY')), only('VERTEX'), both(only('IMAGE'), not('FILL')));

/** Setting → when it matters. One that is not here always does. */
const FITS = {
  direction: both(SCULPT, not('SNAKE_HOOK', 'THUMB', 'POSE', 'NUDGE', 'ROTATE', 'TOPOLOGY', 'BOUNDARY', 'CLOTH', 'SIMPLIFY', 'DRAW_FACE_SETS', 'DISPLACEMENT_ERASER', 'DISPLACEMENT_SMEAR', 'PAINT', 'SMEAR', 'GRAB', 'ELASTIC_DEFORM')),
  blend: any(both(SCULPT, of('PAINT')), both(only('VERTEX', 'WEIGHT'), of('DRAW')), both(only('IMAGE'), of('DRAW', 'FILL', 'SOFTEN', 'SMEAR', 'CLONE'))),
  color: both(painting, on('colorType', 'COLOR')), secondaryColor: both(painting, on('colorType', 'COLOR')),
  colorType: painting, gradient: both(painting, on('colorType', 'GRADIENT')),
  gradientStroke: both(painting, on('colorType', 'GRADIENT'), not('FILL')), gradientSpacing: both(painting, on('colorType', 'GRADIENT'), not('FILL'), on('gradientStroke', 'SPACING_REPEAT', 'SPACING_CLAMP')),
  gradientFill: both(only('IMAGE'), of('FILL'), on('colorType', 'GRADIENT')), fillThreshold: both(only('IMAGE'), of('FILL'), on('colorType', 'COLOR')),
  weight: both(only('WEIGHT'), of('DRAW')),
  size: on('lockSize', 'VIEW'), radius: on('lockSize', 'SCENE'), lockSize: not('FILL'),
  alpha: any(only('VERTEX'), both(only('IMAGE'), of('DRAW', 'SOFTEN', 'SMEAR', 'CLONE', 'FILL'))),
  accumulate: any(both(SCULPT, of('DRAW', 'DRAW_SHARP', 'CLAY', 'CLAY_STRIPS', 'CLAY_THUMB', 'INFLATE', 'BLOB', 'CREASE', 'PLANE', 'ROTATE')), only('VERTEX', 'WEIGHT'), both(only('IMAGE'), not('FILL', 'SMEAR', 'SOFTEN'))),
  antialiasing: () => false, // where a picture itself is painted on
  // Falloff
  curvePreset: not('FILL'), curve: on('curvePreset', 'CUSTOM'), falloffShape: both(only('SCULPT', 'VERTEX', 'WEIGHT'), not('CLOTH', 'POSE', 'BOUNDARY', 'SIMPLIFY')),
  hardness: both(SCULPT, not('GRAB', 'ELASTIC_DEFORM', 'POSE', 'BOUNDARY', 'CLOTH', 'ROTATE', 'SIMPLIFY', 'DRAW_FACE_SETS')),
  tipRoundness: both(SCULPT, of('CLAY_STRIPS', 'PAINT')), tipScaleX: both(SCULPT, of('CLAY_STRIPS', 'PAINT')),
  frontface: both(only('SCULPT', 'VERTEX', 'WEIGHT'), not('CLOTH', 'POSE', 'BOUNDARY')), falloffAngleOn: only('VERTEX', 'WEIGHT'), falloffAngle: both(only('VERTEX', 'WEIGHT'), on('falloffAngleOn')),
  // Stroke
  strokeMethod: not('GRAB', 'ELASTIC_DEFORM', 'SNAKE_HOOK', 'THUMB', 'POSE', 'ROTATE', 'BOUNDARY', 'CLOTH', 'FILL'),
  spacing: along, adjustStrength: both(on('strokeMethod', 'SPACE'), any(SCULPT, both(only('IMAGE'), on('accumulate')))), adaptiveSpacing: both(along, only('SCULPT')), sceneSpacing: both(along, only('SCULPT')),
  dashRatio: along, dashSamples: both(along, (v) => v.dashRatio < 1), rate: on('strokeMethod', 'AIRBRUSH'), edgeToEdge: on('strokeMethod', 'ANCHORED'),
  jitterUnit: any(path, along), jitter: both(any(path, along), on('jitterUnit', 'BRUSH')), jitterAbsolute: both(any(path, along), on('jitterUnit', 'VIEW')),
  smoothStroke: path, smoothRadius: both(path, on('smoothStroke')), smoothFactor: both(path, on('smoothStroke')), inputSamples: path,
  // Pen
  pressureStrength: not('SIMPLIFY', 'FILL', 'DRAW_FACE_SETS'), pressureSize: not('FILL'), pressureJitter: any(path, along), pressureSpacing: along, pressureHardness: (v, mode) => FITS.hardness(v, mode),
  pressureFlow: both(SCULPT, of('PAINT')), pressureWetMix: both(SCULPT, of('PAINT')), pressureMasking: both(textured, on('maskTexture')), inverseSmoothPressure: both(SCULPT, (v) => v.autoSmooth > 0, on('pressureStrength')),
  tiltStrength: both(SCULPT, (v) => !FLAT(v), not('CLOTH', 'POSE', 'BOUNDARY')),
  // The surface under the brush
  sculptPlane: both(SCULPT, (v) => !FLAT(v), not('CLOTH', 'POSE', 'BOUNDARY')), originalNormal: both(SCULPT, (v) => !FLAT(v), not('CLOTH', 'POSE', 'BOUNDARY', 'GRAB', 'ELASTIC_DEFORM', 'THUMB', 'ROTATE')),
  normalRadius: both(SCULPT, (v) => !FLAT(v), not('CLOTH', 'POSE', 'BOUNDARY'), on('sculptPlane', 'AREA')), originalPlane: both(SCULPT, of('PLANE')), areaRadius: both(SCULPT, of('PLANE')), pressureAreaRadius: both(SCULPT, of('PLANE')),
  normalWeight: both(SCULPT, of('GRAB', 'SNAKE_HOOK', 'ELASTIC_DEFORM')), planeOffset: both(SCULPT, PLANES), planeTrimOn: both(SCULPT, of('PLANE')), planeTrim: both(SCULPT, of('PLANE'), on('planeTrimOn')),
  planeHeight: both(SCULPT, of('PLANE')), planeDepth: both(SCULPT, of('PLANE')), planeInversion: both(SCULPT, of('PLANE')), stabilizeNormal: both(SCULPT, of('PLANE')), stabilizePlane: both(SCULPT, of('PLANE')),
  // Sculpting
  autoSmooth: both(SCULPT, not('SMOOTH', 'MASK', 'DRAW_FACE_SETS', 'PAINT', 'SMEAR', 'DISPLACEMENT_ERASER', 'DISPLACEMENT_SMEAR', 'CLOTH')),
  topologyRake: both(SCULPT, not('MASK', 'PAINT', 'SMEAR', 'DRAW_FACE_SETS', 'CLOTH', 'POSE', 'BOUNDARY', 'LAYER', 'DISPLACEMENT_ERASER', 'DISPLACEMENT_SMEAR')),
  pinchFactor: both(SCULPT, of('CREASE', 'BLOB', 'SNAKE_HOOK'), (v) => v.type !== 'SNAKE_HOOK' || v.snakeType === 'FALLOFF'), rakeFactor: both(SCULPT, of('SNAKE_HOOK')),
  height: both(SCULPT, of('LAYER')), persistent: both(SCULPT, of('LAYER')), scrapeAngle: both(SCULPT, of('MULTIPLANE_SCRAPE')), scrapeDynamic: both(SCULPT, of('MULTIPLANE_SCRAPE')), scrapePreview: both(SCULPT, of('MULTIPLANE_SCRAPE')),
  smoothType: both(SCULPT, of('SMOOTH')), surfaceShape: both(SCULPT, of('SMOOTH'), on('smoothType', 'SURFACE')), surfaceCurrent: both(SCULPT, of('SMOOTH'), on('smoothType', 'SURFACE')), surfaceIterations: both(SCULPT, of('SMOOTH'), on('smoothType', 'SURFACE')),
  elasticType: both(SCULPT, of('ELASTIC_DEFORM')), volumePreservation: both(SCULPT, any(of('ELASTIC_DEFORM'), both(of('SNAKE_HOOK'), on('snakeType', 'ELASTIC')))), snakeType: both(SCULPT, of('SNAKE_HOOK')),
  slideType: both(SCULPT, of('TOPOLOGY')), smearType: both(SCULPT, of('SMEAR', 'DISPLACEMENT_SMEAR')), grabActive: both(SCULPT, of('GRAB')), grabSilhouette: both(SCULPT, of('GRAB')),
  deformTarget: both(SCULPT, of('POSE', 'BOUNDARY')), poseType: both(SCULPT, of('POSE')), poseOrigin: both(SCULPT, of('POSE')), poseOffset: both(SCULPT, of('POSE')), poseSmooth: both(SCULPT, of('POSE')), poseSegments: both(SCULPT, of('POSE')),
  poseLockRotation: both(SCULPT, of('POSE'), on('poseType', 'SCALE_TRANSLATE')), poseAnchored: both(SCULPT, of('POSE')), connectedOnly: both(SCULPT, of('POSE')), disconnectedDistance: both(SCULPT, of('POSE'), (v) => !v.connectedOnly),
  boundaryType: both(SCULPT, of('BOUNDARY')), boundaryFalloff: both(SCULPT, of('BOUNDARY')), boundaryOffset: both(SCULPT, of('BOUNDARY')),
  clothType: both(SCULPT, of('CLOTH')), clothForceFalloff: both(SCULPT, of('CLOTH')), clothArea: both(SCULPT, simulated), clothMass: both(SCULPT, simulated), clothDamping: both(SCULPT, simulated),
  clothLimit: both(SCULPT, simulated, on('clothArea', 'LOCAL', 'DYNAMIC')), clothFalloff: both(SCULPT, simulated, on('clothArea', 'LOCAL', 'DYNAMIC')), clothSoftBody: both(SCULPT, simulated), clothPin: both(SCULPT, simulated, on('clothArea', 'LOCAL')), clothCollision: both(SCULPT, simulated),
  maskTool: both(SCULPT, of('MASK')),
  // Colour
  flow: both(SCULPT, of('PAINT')), wetMix: both(SCULPT, of('PAINT')), wetPersistence: both(SCULPT, of('PAINT')), wetRadius: both(SCULPT, of('PAINT')), density: both(SCULPT, of('PAINT')),
  blurKernel: both(only('IMAGE'), of('SOFTEN')), blurMode: both(only('IMAGE'), of('SOFTEN')), sharpThreshold: both(only('IMAGE'), of('SOFTEN')), maskWeight: both(only('IMAGE'), of('MASK')),
  colorJitter: both(painting, not('FILL')),
};
for (const key of ['hueJitter', 'saturationJitter', 'valueJitter', 'strokeHue', 'strokeSaturation', 'strokeValue']) FITS[key] = both(painting, not('FILL'), on('colorJitter'));
for (const key of ['texture', 'maskTexture']) FITS[key] = textured;
const tiled = (key) => on(key, 'VIEW_PLANE', 'AREA_PLANE', 'TILED', '3D', 'RANDOM');
for (const [key, map] of [['texture', 'textureMapping'], ['mask', 'maskMapping']]) {
  const has = both(textured, on(key === 'mask' ? 'maskTexture' : 'texture'));
  Object.assign(FITS, { [`${key}Mapping`]: has, [`${key}Angle`]: both(has, on(map, 'VIEW_PLANE', 'AREA_PLANE', 'TILED', 'STENCIL', 'RANDOM')), [`${key}Offset`]: both(has, tiled(map)), [`${key}Scale`]: both(has, tiled(map)) });
}
const flatMap = on('textureMapping', 'VIEW_PLANE', 'AREA_PLANE', 'RANDOM');
Object.assign(FITS, {
  textureRake: both(textured, on('texture'), flatMap), textureRandom: both(textured, on('texture'), flatMap), textureRandomAngle: both(textured, on('texture'), flatMap, on('textureRandom')),
  textureBias: both(SCULPT, textured, on('texture')), textureColor: both(SCULPT, of('DRAW', 'DRAW_SHARP'), on('texture')),
  stencilPosition: both(textured, on('texture'), on('textureMapping', 'STENCIL')), stencilSize: both(textured, on('texture'), on('textureMapping', 'STENCIL')),
  maskStencilPosition: both(textured, on('maskTexture'), on('maskMapping', 'STENCIL')), maskStencilSize: both(textured, on('maskTexture'), on('maskMapping', 'STENCIL')),
  overlay: both(textured, on('texture')), overlayAlpha: both(textured, on('texture'), on('overlay')), overlayMask: both(textured, on('maskTexture')), overlayMaskAlpha: both(textured, on('maskTexture'), on('overlayMask')),
  overlayFalloff: not('FILL'), overlayFalloffAlpha: both(not('FILL'), on('overlayFalloff')), cursorSubtract: (v, mode) => Boolean(FITS.direction(v, mode)),
});
for (const [key, when] of Object.entries({ autoSteps: any(on('autoBoundary'), on('autoSetBoundary')), autoCavityFactor: any(on('autoCavity'), on('autoCavityInverted')), autoCavityBlur: any(on('autoCavity'), on('autoCavityInverted')), autoCavityCurveOn: any(on('autoCavity'), on('autoCavityInverted')),
  autoCavityCurve: both(any(on('autoCavity'), on('autoCavityInverted')), on('autoCavityCurveOn')), autoStartLimit: on('autoStartNormal'), autoStartFalloff: on('autoStartNormal'), autoViewOcclusion: on('autoViewNormal'), autoViewLimit: on('autoViewNormal'), autoViewFalloff: on('autoViewNormal') })) FITS[key] = when;

/** Whether a setting matters for a brush as it is set. `flat`: a picture itself is painted on, in the Image Editor. */
export function settingFits(mode, key, values, { flat = false } = {}) {
  if (flat) {
    if (key === 'antialiasing') return !['FILL'].includes(values.type);
    if (['lockSize', 'radius', 'adaptiveSpacing', 'sceneSpacing', 'frontface'].includes(key)) return false;
    if (key === 'size') return values.type !== 'FILL';
  }
  if (/^auto[A-Z]/.test(key) && key !== 'autoSmooth' && mode !== 'SCULPT') return false;
  const test = FITS[key];
  return test ? Boolean(test(values, mode)) : true;
}

/** The settings of a brush in the order a panel has them, by section. */
export const SECTIONS = [
  ['brush', ['Brush Settings', '브러시 설정'], ['maskTool', 'smoothType', 'surfaceShape', 'surfaceCurrent', 'surfaceIterations', 'elasticType', 'snakeType', 'slideType', 'smearType', 'volumePreservation', 'direction', 'lockSize', 'size', 'radius', 'strength', 'weight', 'blend', 'alpha', 'maskWeight', 'fillThreshold', 'gradientFill',
    'blurMode', 'blurKernel', 'sharpThreshold', 'flow', 'wetMix', 'wetPersistence', 'wetRadius', 'density', 'autoSmooth', 'topologyRake', 'pinchFactor', 'rakeFactor', 'normalWeight', 'height', 'persistent', 'scrapeAngle', 'scrapeDynamic', 'scrapePreview', 'grabActive', 'grabSilhouette',
    'deformTarget', 'poseType', 'poseOrigin', 'poseOffset', 'poseSmooth', 'poseSegments', 'poseLockRotation', 'poseAnchored', 'connectedOnly', 'disconnectedDistance', 'boundaryType', 'boundaryFalloff', 'boundaryOffset',
    'planeOffset', 'planeHeight', 'planeDepth', 'planeInversion', 'planeTrimOn', 'planeTrim', 'stabilizeNormal', 'stabilizePlane', 'accumulate', 'antialiasing']],
  ['cloth', ['Cloth', '천'], ['clothType', 'clothForceFalloff', 'clothArea', 'clothLimit', 'clothFalloff', 'clothPin', 'clothMass', 'clothDamping', 'clothSoftBody', 'clothCollision']],
  ['surface', ['Surface under the Brush', '브러시 아래 표면'], ['sculptPlane', 'originalNormal', 'normalRadius', 'originalPlane', 'areaRadius', 'pressureAreaRadius', 'tiltStrength']],
  ['jitter', ['Randomize Color', '색 무작위'], ['colorJitter', 'hueJitter', 'strokeHue', 'saturationJitter', 'strokeSaturation', 'valueJitter', 'strokeValue']],
  ['texture', ['Texture', '텍스처'], ['texture', 'textureMapping', 'textureAngle', 'textureRake', 'textureRandom', 'textureRandomAngle', 'textureOffset', 'textureScale', 'stencilPosition', 'stencilSize', 'textureBias', 'textureColor']],
  ['mask', ['Texture Mask', '텍스처 마스크'], ['maskTexture', 'maskMapping', 'pressureMasking', 'maskAngle', 'maskOffset', 'maskScale', 'maskStencilPosition', 'maskStencilSize']],
  ['stroke', ['Stroke', '스트로크'], ['strokeMethod', 'spacing', 'adjustStrength', 'adaptiveSpacing', 'sceneSpacing', 'dashRatio', 'dashSamples', 'rate', 'edgeToEdge', 'jitterUnit', 'jitter', 'jitterAbsolute', 'inputSamples', 'smoothStroke', 'smoothRadius', 'smoothFactor']],
  ['falloff', ['Falloff', '감쇠'], ['curvePreset', 'curve', 'falloffShape', 'hardness', 'tipRoundness', 'tipScaleX', 'frontface', 'falloffAngleOn', 'falloffAngle']],
  ['pen', ['Pen Pressure', '필압'], ['pressureStrength', 'pressureSize', 'pressureSpacing', 'pressureJitter', 'pressureHardness', 'pressureFlow', 'pressureWetMix', 'inverseSmoothPressure']],
  ['auto', ['Auto-Masking', '자동 마스크'], Object.keys(MODE_SETTINGS).filter((key) => /^auto[A-Z]/.test(key) && key !== 'autoNormalize')],
  ['cursor', ['Cursor', '커서'], ['cursorAdd', 'cursorSubtract', 'overlay', 'overlayAlpha', 'overlayMask', 'overlayMaskAlpha', 'overlayFalloff', 'overlayFalloffAlpha']],
];
