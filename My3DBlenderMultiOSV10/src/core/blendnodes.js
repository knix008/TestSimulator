// Node trees of a .blend file as this program's graphs: shader, world, light, compositor and geometry trees with their groups. What a node is here is
// looked up as the trees are read: first by the `bl` name a node type states, then by the list below, so a node type added later is read with no change here.
// Its sockets go by name, its settings by the table in blendnodetable.js. What has no place here is told to the caller in words (`ctx.left`).
import { follow, listOf, record } from './blendfile.js';
import { BLEND_NODES } from './blendnodetable.js';
import { tidy } from './blendsettings.js';
import { createModifier } from './modifiers.js';
import { NODE_TYPES, createNode, nodeSockets } from './nodes.js';

const SOCKET = { UNAVAILABLE: 8, NO_VALUE: 128 };
const NODE = { COLLAPSED: 8, ACTIVE_OUTPUT: 64, MUTED: 512, OWN_COLOR: 32768 };
const LINK_MUTED = 16;
const GROUPS = new Set(['ShaderNodeGroup', 'GeometryNodeGroup', 'CompositorNodeGroup', 'TextureNodeGroup']);

/** Blender's name to this program's node type, where the node type does not say it itself. */
const TYPE_OF = {
  ShaderNodeOutputMaterial: 'OUTPUT_MATERIAL', ShaderNodeOutputWorld: 'OUTPUT_WORLD', ShaderNodeOutputAOV: 'OUTPUT_AOV', ShaderNodeBsdfPrincipled: 'BSDF_PRINCIPLED', ShaderNodeBsdfDiffuse: 'BSDF_DIFFUSE',
  ShaderNodeBsdfAnisotropic: 'BSDF_GLOSSY', ShaderNodeBsdfGlossy: 'BSDF_GLOSSY', ShaderNodeBsdfGlass: 'BSDF_GLASS', ShaderNodeEmission: 'EMISSION', ShaderNodeBsdfTransparent: 'TRANSPARENT', ShaderNodeMixShader: 'MIX_SHADER',
  ShaderNodeAddShader: 'ADD_SHADER', ShaderNodeBackground: 'BACKGROUND', ShaderNodeTexSky: 'TEX_SKY', ShaderNodeValue: 'VALUE', ShaderNodeRGB: 'RGB', ShaderNodeTexCoord: 'TEX_COORD', ShaderNodeNewGeometry: 'GEOMETRY_INFO',
  ShaderNodeTexNoise: 'TEX_NOISE', ShaderNodeTexVoronoi: 'TEX_VORONOI', ShaderNodeTexChecker: 'TEX_CHECKER', ShaderNodeTexGradient: 'TEX_GRADIENT', ShaderNodeTexImage: 'TEX_IMAGE', ShaderNodeTexEnvironment: 'TEX_ENVIRONMENT',
  ShaderNodeTexWave: 'TEX_WAVE', ShaderNodeTexMagic: 'TEX_MAGIC', ShaderNodeTexBrick: 'TEX_BRICK', ShaderNodeTexWhiteNoise: 'TEX_WHITE_NOISE', ShaderNodeScript: 'SCRIPT_OSL',
  ShaderNodeMixRGB: 'MIX_RGB', ShaderNodeInvert: 'INVERT', ShaderNodeHueSaturation: 'HUE_SAT', ShaderNodeValToRGB: 'COLOR_RAMP', ShaderNodeMath: 'MATH', ShaderNodeVectorMath: 'VECTOR_MATH', ShaderNodeCombineXYZ: 'COMBINE_XYZ',
  ShaderNodeSeparateXYZ: 'SEPARATE_XYZ', ShaderNodeMapping: 'MAPPING', ShaderNodeBsdfTranslucent: 'BSDF_TRANSLUCENT', ShaderNodeBsdfRefraction: 'BSDF_REFRACTION', ShaderNodeBsdfSheen: 'BSDF_SHEEN', ShaderNodeBsdfVelvet: 'BSDF_SHEEN',
  ShaderNodeSubsurfaceScattering: 'BSDF_SSS', ShaderNodeHoldout: 'HOLDOUT', ShaderNodeVolumePrincipled: 'VOLUME_PRINCIPLED', ShaderNodeVolumeScatter: 'VOLUME_SCATTER', ShaderNodeVolumeAbsorption: 'VOLUME_ABSORPTION',
  ShaderNodeDisplacement: 'DISPLACEMENT', ShaderNodeFresnel: 'FRESNEL', ShaderNodeLayerWeight: 'LAYER_WEIGHT', ShaderNodeLightPath: 'LIGHT_PATH', ShaderNodeCameraData: 'CAMERA_DATA', ShaderNodeUVMap: 'UV_MAP',
  ShaderNodeBrightContrast: 'BRIGHT_CONTRAST', ShaderNodeGamma: 'GAMMA', ShaderNodeRGBToBW: 'RGB_TO_BW', ShaderNodeCombineColor: 'COMBINE_COLOR', ShaderNodeSeparateColor: 'SEPARATE_COLOR', ShaderNodeBlackbody: 'BLACKBODY',
  ShaderNodeWavelength: 'WAVELENGTH', ShaderNodeMapRange: 'MAP_RANGE', ShaderNodeClamp: 'CLAMP', ShaderNodeBump: 'BUMP', ShaderNodeNormalMap: 'NORMAL_MAP', ShaderNodeVectorRotate: 'VECTOR_ROTATE',
  // Nodes Blender has since replaced, as what it replaced them with.
  ShaderNodeCombineRGB: 'COMBINE_COLOR', ShaderNodeSeparateRGB: 'SEPARATE_COLOR', ShaderNodeCombineHSV: 'COMBINE_COLOR', ShaderNodeSeparateHSV: 'SEPARATE_COLOR', FunctionNodeCombineRGB: 'COMBINE_COLOR', FunctionNodeSeparateRGB: 'SEPARATE_COLOR',

  CompositorNodeRLayers: 'CMP_RENDER_LAYERS', CompositorNodeComposite: 'CMP_OUTPUT', CompositorNodeViewer: 'CMP_VIEWER', CompositorNodeCryptomatteV2: 'CMP_CRYPTOMATTE', CompositorNodeCryptomatte: 'CMP_CRYPTOMATTE', CompositorNodeBlur: 'CMP_BLUR',
  CompositorNodeBrightContrast: 'CMP_BRIGHT', CompositorNodeHueSat: 'CMP_HSV', CompositorNodeInvert: 'CMP_INVERT', CompositorNodeMixRGB: 'CMP_MIX', CompositorNodeGlare: 'CMP_GLARE', CompositorNodeAlphaOver: 'CMP_ALPHA_OVER',
  CompositorNodeGamma: 'CMP_GAMMA', CompositorNodeColorBalance: 'CMP_COLOR_BALANCE', CompositorNodeTonemap: 'CMP_TONEMAP', CompositorNodeDenoise: 'CMP_DENOISE', CompositorNodeFlip: 'CMP_FLIP', CompositorNodeTransform: 'CMP_TRANSFORM',
  CompositorNodeTranslate: 'CMP_TRANSFORM', CompositorNodeRotate: 'CMP_TRANSFORM', CompositorNodeCrop: 'CMP_CROP', CompositorNodeLensdist: 'CMP_LENS_DISTORT', CompositorNodeDefocus: 'CMP_DEFOCUS',
  CompositorNodeZcombine: 'CMP_Z_COMBINE', CompositorNodeSetAlpha: 'CMP_SET_ALPHA', CompositorNodeKeying: 'CMP_KEYING', CompositorNodeChromaMatte: 'CMP_CHROMA_KEY', CompositorNodeColorMatte: 'CMP_COLOR_KEY',
  CompositorNodeDiffMatte: 'CMP_DIFFERENCE_KEY', CompositorNodeDistanceMatte: 'CMP_DISTANCE_KEY', CompositorNodeLumaMatte: 'CMP_LUMA_KEY', CompositorNodeChannelMatte: 'CMP_CHANNEL_KEY', CompositorNodeColorSpill: 'CMP_COLOR_SPILL',
  CompositorNodeBoxMask: 'CMP_BOX_MASK', CompositorNodeEllipseMask: 'CMP_ELLIPSE_MASK', CompositorNodeDilateErode: 'CMP_DILATE', CompositorNodeDoubleEdgeMask: 'CMP_DOUBLE_EDGE', CompositorNodeIDMask: 'CMP_ID_MASK',
  CompositorNodeFilter: 'CMP_FILTER', CompositorNodeBilateralblur: 'CMP_BILATERAL', CompositorNodeDBlur: 'CMP_DIRECTIONAL_BLUR', CompositorNodeVecBlur: 'CMP_VECTOR_BLUR', CompositorNodeBokehBlur: 'CMP_BOKEH_BLUR',
  CompositorNodePixelate: 'CMP_PIXELATE', CompositorNodeSunBeams: 'CMP_SUN_BEAMS', CompositorNodeDespeckle: 'CMP_DESPECKLE', CompositorNodeInpaint: 'CMP_INPAINT', CompositorNodeKuwahara: 'CMP_KUWAHARA', CompositorNodeAntiAliasing: 'CMP_ANTIALIAS',
  CompositorNodeDisplace: 'CMP_DISPLACE', CompositorNodeMapUV: 'CMP_MAP_UV', CompositorNodeCornerPin: 'CMP_CORNER_PIN', CompositorNodeExposure: 'CMP_EXPOSURE', CompositorNodePosterize: 'CMP_POSTERIZE', CompositorNodeCurveRGB: 'CMP_CURVES',
  CompositorNodeColorCorrection: 'CMP_COLOR_CORRECTION', CompositorNodeRGBToBW: 'CMP_RGB_TO_BW', CompositorNodeNormalize: 'CMP_NORMALIZE', CompositorNodeMapValue: 'CMP_MAP_VALUE', CompositorNodePremulKey: 'CMP_ALPHA_CONVERT',
  CompositorNodeSwitch: 'CMP_SWITCH', CompositorNodeMath: 'MATH', CompositorNodeMapRange: 'MAP_RANGE', CompositorNodeValue: 'VALUE', CompositorNodeRGB: 'RGB', CompositorNodeSepRGBA: 'CMP_SEPARATE', CompositorNodeCombRGBA: 'CMP_COMBINE',
  CompositorNodeSeparateColor: 'CMP_SEPARATE', CompositorNodeCombineColor: 'CMP_COMBINE', CompositorNodeSepHSVA: 'CMP_SEPARATE_HSV', CompositorNodeCombHSVA: 'CMP_COMBINE_HSV',
};

/**
 * Where a node type here names things its own way. in, out: Blender's socket (the second of two alike ends in _001) to ours, a pair being a vector taken
 * apart. set, values: settings and what they are called. old: values that were settings of the node before they became sockets.
 */
const TWO_SHADERS = { in: { Shader: 'Shader 1', Shader_001: 'Shader 2' } };
const KEY_LIMITS = { in: { Minimum: 'Limit Low', Maximum: 'Limit High' }, old: { 'Limit Low': 'limit_min', 'Limit High': 'limit_max' } };
const SHAPE = { in: { Position: ['X', 'Y'], Size: ['Width', 'Height'], Rotation: 'Angle' }, set: { mask_type: 'operation' }, old: { X: 'x', Y: 'y', Width: 'mask_width', Height: 'mask_height', Angle: 'rotation' } };
const NAMES_HERE = {
  BSDF_PRINCIPLED: { in: { 'Specular IOR Level': 'Specular', 'Transmission Weight': 'Transmission', 'Emission Color': 'Emission', Subsurface: 'Subsurface Weight', Clearcoat: 'Coat Weight', 'Clearcoat Roughness': 'Coat Roughness', Sheen: 'Sheen Weight' } },
  MIX_SHADER: TWO_SHADERS, ADD_SHADER: TWO_SHADERS,
  MIX_RGB: { in: { Color1: 'A', Color2: 'B', Image: 'A', Image_001: 'B' }, out: { Color: 'Result', Image: 'Result' }, set: { blend_type: 'blend' } },
  MATH: { in: { Value: 'A', Value_001: 'B', Value_002: 'C' } },
  VECTOR_MATH: { in: { Vector: 'A', Vector_001: 'B', Vector_002: 'C' }, values: { operation: { CROSS_PRODUCT: 'CROSS', DOT_PRODUCT: 'DOT' } } },
  BSDF_SSS: { out: { BSSRDF: 'BSDF' } },
  TEX_WAVE: { set: { wave_profile: 'profile' }, values: { profile: { SIN: 'SINE', TRI: 'TRIANGLE' } } },
  OUTPUT_AOV: { set: { aov_name: 'name' } },
  COMBINE_COLOR: { in: { R: 'Red', G: 'Green', B: 'Blue', H: 'Red', S: 'Green', V: 'Blue' }, out: { Image: 'Color' } },
  SEPARATE_COLOR: { in: { Image: 'Color' }, out: { R: 'Red', G: 'Green', B: 'Blue', H: 'Red', S: 'Green', V: 'Blue' } },
  CMP_MIX: { in: { Image: 'A', Image_001: 'B' }, set: { blend_type: 'blend' } },
  CMP_ALPHA_OVER: { in: { Image_001: 'Foreground' } },
  CMP_INVERT: { in: { Color: 'Image' }, out: { Color: 'Image' } },
  CMP_PIXELATE: { in: { Color: 'Image' }, out: { Color: 'Image' }, old: { Size: 'pixel_size' } },
  CMP_BLUR: { old: { Size: ['size_x', 'size_y'] } },
  CMP_GLARE: { in: { 'Highlights Threshold': 'Threshold' } },
  CMP_TRANSFORM: { in: { Degr: 'Angle' } },
  CompositorNodeScale: { in: { X: 'Scale', Y: 'Scale' } },
  CMP_SEPARATE_HSV: { out: { Red: 'H', Green: 'S', Blue: 'V' } },
  CMP_COMBINE_HSV: { in: { Red: 'H', Green: 'S', Blue: 'V' } },
  CMP_DEFOCUS: { in: { Z: 'Depth' } },
  CMP_Z_COMBINE: { in: { Image: 'Image A', Z: 'Depth A', Image_001: 'Image B', Z_001: 'Depth B' } },
  CMP_KEYING: {
    in: { 'Preprocess Blur Size': 'Pre Blur', 'Postprocess Blur Size': 'Post Blur', 'Postprocess Dilate Size': 'Dilate', 'Key Balance': 'Screen Balance', 'Black Level': 'Clip Black', 'White Level': 'Clip White', 'Despill Strength': 'Despill Factor' },
    old: { 'Pre Blur': 'blur_pre', 'Post Blur': 'blur_post', Dilate: 'dilate_distance', 'Screen Balance': 'screen_balance', 'Clip Black': 'clip_black', 'Clip White': 'clip_white', 'Despill Factor': 'despill_factor', 'Despill Balance': 'despill_balance' },
  },
  CMP_CHROMA_KEY: { in: { Minimum: 'Cutoff', Maximum: 'Acceptance' }, old: { Acceptance: 'tolerance', Cutoff: 'threshold', Falloff: 'gain' } },
  CMP_COLOR_KEY: { old: { Hue: 'color_hue', Saturation: 'color_saturation', Value: 'color_value' } },
  CMP_DIFFERENCE_KEY: { in: { 'Image 1': 'Image', 'Image 2': 'Key Image' }, old: { Tolerance: 'tolerance', Falloff: 'falloff' } },
  CMP_DISTANCE_KEY: { set: { channel: 'space' }, old: { Tolerance: 'tolerance', Falloff: 'falloff' } },
  CMP_LUMA_KEY: KEY_LIMITS,
  CMP_CHANNEL_KEY: { ...KEY_LIMITS, set: { matte_channel: 'channel', limit_method: 'limit' } },
  CMP_COLOR_SPILL: { in: { 'Limit Strength': 'Ratio' }, set: { limit_method: 'limit' }, values: { limit: { SIMPLE: 'MAX' } }, old: { Ratio: 'ratio' } },
  CMP_BOX_MASK: SHAPE, CMP_ELLIPSE_MASK: SHAPE,
  CMP_DILATE: { in: { Size: 'Distance' }, old: { Distance: 'distance' } },
  CMP_FILTER: { set: { filter_type: 'type' }, values: { type: { SHARPEN: 'BOX_SHARPEN', SHARPEN_DIAMOND: 'DIAMOND_SHARPEN' } } },
  CMP_BILATERAL: { old: { Size: 'sigma_space', Threshold: 'sigma_color' } },
  CMP_DIRECTIONAL_BLUR: { in: { Center: ['X', 'Y'], Amount: 'Distance', 'Translation Amount': 'Distance', Direction: 'Angle', 'Translation Direction': 'Angle', Rotation: 'Spin', Scale: 'Zoom' }, old: { X: 'center_x', Y: 'center_y', Distance: 'distance', Angle: 'angle', Spin: 'spin', Zoom: 'zoom' } },
  CMP_VECTOR_BLUR: { old: { Samples: 'samples', Shutter: 'factor' } },
  CMP_BOKEH_BLUR: { in: { 'Bounding box': 'Mask' } },
  CMP_SUN_BEAMS: { in: { Source: ['X', 'Y'] }, old: { Length: 'ray_length' } },
  CMP_DESPECKLE: { in: { 'Color Threshold': 'Threshold', 'Neighbor Threshold': 'Neighbor' }, old: { Threshold: 'threshold', Neighbor: 'threshold_neighbor' } },
  CMP_INPAINT: { in: { Size: 'Distance' }, old: { Distance: 'distance' } },
  CMP_ANTIALIAS: { old: { Threshold: 'threshold' } },
  CMP_CORNER_PIN: { in: { 'Upper Left': ['Upper Left X', 'Upper Left Y'], 'Upper Right': ['Upper Right X', 'Upper Right Y'], 'Lower Left': ['Lower Left X', 'Lower Left Y'], 'Lower Right': ['Lower Right X', 'Lower Right Y'] } },
  CMP_SWITCH: { in: { Switch: 'Check' }, old: { Check: 'check' } },
  CMP_SEPARATE: { out: { Red: 'R', Green: 'G', Blue: 'B', Alpha: 'A' } },
  CMP_COMBINE: { in: { Red: 'R', Green: 'G', Blue: 'B', Alpha: 'A' } },
  CMP_ALPHA_CONVERT: { set: { mapping: 'mode' }, values: { mode: { STRAIGHT_TO_PREMUL: 'PREMULTIPLY', PREMUL_TO_STRAIGHT: 'STRAIGHT' } } },
  CMP_ID_MASK: { old: { Index: 'index' } },
  CMP_RENDER_LAYERS: {
    out: {
      DiffDir: 'Diffuse Direct', DiffInd: 'Diffuse Indirect', DiffCol: 'Diffuse Color', GlossDir: 'Glossy Direct', GlossInd: 'Glossy Indirect', GlossCol: 'Glossy Color', TransDir: 'Transmission Direct', TransInd: 'Transmission Indirect', TransCol: 'Transmission Color',
      VolumeDir: 'Volume Direct', VolumeInd: 'Volume Indirect', Env: 'Environment', AO: 'Ambient Occlusion', IndexOB: 'Object Index', IndexMA: 'Material Index', Z: 'Depth',
    },
  },
};

/** Settings that say nothing about the result here: how a panel looks, how Blender runs a node, which of its renderers an output is for. */
const QUIET = new Set(['use_auto_update', 'socket_idname', 'shrink', 'label_size', 'text', 'use_auto_refresh', 'use_high_precision', 'use_preview', 'quality', 'prefilter', 'target', 'use_alpha:CMP_OUTPUT', 'use_alpha:CMP_VIEWER']);

const plain = (name) => String(name).toLowerCase().replace(/[\s_/.-]/g, '').replace(/colour/g, 'color').replace(/^fac$/, 'factor');
const snake = (idname) => idname.replace(/^(ShaderNode|GeometryNode|FunctionNode|CompositorNode)/, '').replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2').toUpperCase();

let index = { count: 0, map: new Map() };
/** This program's node type for one of Blender's, in a kind of tree, or null. */
export function nodeTypeFor(idname, kind) {
  const entries = Object.entries(NODE_TYPES);
  if (index.count !== entries.length) {
    const map = new Map();
    for (const [type, spec] of entries) for (const bl of [spec.bl ?? []].flat()) { if (!map.has(bl)) map.set(bl, []); map.get(bl).push(type); }
    index = { count: entries.length, map };
  }
  const fits = (type) => { const spec = NODE_TYPES[type]; return Boolean(spec) && (spec.kinds.includes(kind) || (kind === 'LIGHT' && spec.kinds.includes('SHADER') && !spec.output)); };
  const known = [...(index.map.get(idname) ?? []), ...(kind === 'GEOMETRY' ? index.map.get(idname.replace(/^ShaderNode(Combine|Separate)(RGB|Color)$/, 'FunctionNode$1Color')) ?? [] : []), ...(NODE_TYPES[TYPE_OF[idname]] ? [TYPE_OF[idname]] : [])];
  // A value or a colour works out the same in any tree; a compositor's nodes take pictures.
  if (known.length) return known.find(fits) ?? (kind === 'COMPOSITOR' || kind === 'GEOMETRY' ? null : known[0]);
  return [(kind === 'COMPOSITOR' ? 'CMP_' : '') + snake(idname)].find(fits) ?? null;
}

// ─────────────── reading one node

const isOn = (socket) => !((socket.get('flag') ?? 0) & SOCKET.UNAVAILABLE);
const CARRIED = ['Float', 'Vector', 'Color', 'Shader', 'Bool', '', 'Int', 'String', 'Object', 'Image', 'Geometry', 'Collection', 'Texture', 'Material', 'Rotation', 'Menu', 'Matrix', 'Bundle', 'Closure'];
const carriedBy = (idname) => /^NodeSocket(Float|Int|Bool|Vector|Color|Shader|Geometry|String|Object|Image|Collection|Material|Texture|Rotation|Matrix|Menu|Bundle|Closure)/.exec(idname ?? '')?.[1];
/** What a socket carries: 'Float', 'Vector', 'Geometry'… */
export const carries = (socket) => carriedBy(socket.get('idname')) ?? (CARRIED[socket.get('type') ?? 0] || 'Float');

/** The record a pointer leads to, or null. */
export const followed = (file, pointer) => { const b = follow(file, pointer); const s = b && file.structs[b.index]; return s?.fields.size ? record(file, s, b.data) : null; };

/** The value a socket holds when nothing is wired to it: a number, a list, a text, or a pointer for things in the file. */
export function socketValue(file, socket) {
  const holder = followed(file, socket.get('default_value'));
  return holder?.get('value') ?? holder?.get('value_euler') ?? null;
}

const readAt = (node, storage, where) => {
  if (!where.startsWith('s.')) return node.get(where);
  const path = where.slice(2).split('.');
  let at = storage;
  for (const part of path.slice(0, -1)) at = at?.sub(part);
  return at?.get(path.at(-1)) ?? null;
};

/** A node's settings by Blender's names, read by the table: { name: { value, was } }, `was` being what a new node has. */
export function nodeSettings(file, node) {
  const storage = followed(file, node.get('storage'));
  const out = {};
  for (const [name, [where, how, was]] of Object.entries(BLEND_NODES[node.get('idname')]?.p ?? {})) {
    const raw = readAt(node, storage, where);
    if (raw == null) continue;
    if (typeof how === 'string') out[name] = { value: how.split(' ')[raw] ?? null, was };
    else if (how && typeof how === 'object') out[name] = { value: how[raw] ?? null, was };
    else if (how) out[name] = { value: Boolean(raw & Math.abs(how)) !== how < 0, was: Boolean(was) };
    else out[name] = { value: raw, was };
  }
  return out;
}

const SOCKET_NUMBERS = ['VALUE', 'VECTOR', 'COLOR', null, 'BOOLEAN', null, 'INT', 'STRING', 'OBJECT', 'IMAGE', 'GEOMETRY', 'COLLECTION', 'TEXTURE', 'MATERIAL', 'ROTATION', 'MENU', 'MATRIX', 'BUNDLE', 'CLOSURE'];
const ATTRIBUTE_NUMBERS = { 10: 'FLOAT', 11: 'INT', 17: 'BYTE_COLOR', 20: 'FLOAT4X4', 32: 'INT32_2D', 45: 'INT8', 47: 'FLOAT_COLOR', 48: 'FLOAT_VECTOR', 49: 'FLOAT2', 50: 'BOOLEAN', 52: 'QUATERNION' };
const DOMAIN_NAMES = ['POINT', 'EDGE', 'FACE', 'CORNER', 'CURVE', 'INSTANCE', 'LAYER'];
/** Where a node keeps a list of things that each make a socket, and what the list is called: [name, path in the storage, rows, count]. */
const LISTS = {
  GeometryNodeRepeatOutput: [['repeat_items']], GeometryNodeSimulationOutput: [['state_items']], GeometryNodeBake: [['bake_items']], GeometryNodeCombineBundle: [['bundle_items']], GeometryNodeSeparateBundle: [['bundle_items']],
  FunctionNodeFormatString: [['format_items']], GeometryNodeIndexSwitch: [['index_switch_items']],
  GeometryNodeForeachGeometryElementOutput: [['input_items', 'input_items'], ['main_items', 'main_items'], ['generation_items', 'generation_items']],
  GeometryNodeClosureOutput: [['input_items', 'input_items'], ['output_items', 'output_items']], GeometryNodeEvaluateClosure: [['input_items', 'input_items'], ['output_items', 'output_items']],
  GeometryNodeCaptureAttribute: [['capture_items', null, 'capture_items', 'capture_items_num']], GeometryNodeMenuSwitch: [['enum_items', 'enum_definition', 'items_array']],
};
/** The lists of a node that make sockets: { name: [{ name, type, domain }] }, as Blender's own lists are named. */
export function nodeLists(file, node) {
  const storage = followed(file, node.get('storage'));
  const out = {};
  for (const [name, path, rows = 'items', count = 'items_num'] of storage ? LISTS[node.get('idname')] ?? [] : []) {
    const holder = path ? storage.sub(path) : storage;
    const block = holder && follow(file, holder.get(rows));
    if (!holder?.has(rows)) continue;
    const struct = block && file.structs[block.index];
    out[name] = Array.from({ length: block ? holder.get(count) ?? 0 : 0 }, (_, i) => {
      const row = record(file, struct, block.data + i * struct.size);
      const text = follow(file, row.get('name'));
      const type = row.has('socket_type') ? SOCKET_NUMBERS[row.get('socket_type')] : row.has('data_type') ? ATTRIBUTE_NUMBERS[row.get('data_type')] : null;
      const domain = DOMAIN_NAMES[row.get('attribute_domain') ?? row.get('domain') ?? -1];
      return { name: text ? file.text(text) : String(i), ...(type ? { type } : {}), ...(domain ? { domain } : {}), ...(name === 'enum_items' ? { id: row.get('identifier') } : {}) };
    });
  }
  return out;
}

/** A colour ramp's stops and how it goes between them. */
function readRamp(band) {
  const stops = [];
  for (let i = 0; i < Math.min(32, band.get('tot') ?? 0); i++) {
    const stop = band.item('data', i);
    stops.push({ pos: stop.get('pos'), color: [stop.get('r'), stop.get('g'), stop.get('b')], alpha: stop.get('a') });
  }
  return {
    stops, interpolation: ['LINEAR', 'EASE', 'B_SPLINE', 'CARDINAL', 'CONSTANT'][band.get('ipotype') ?? 0] ?? 'LINEAR',
    color_mode: ['RGB', 'HSV', 'HSL'][band.get('color_mode') ?? 0] ?? 'RGB', hue_interpolation: ['NEAR', 'FAR', 'CW', 'CCW'][band.get('ipotype_hue') ?? 0] ?? 'NEAR',
  };
}

/** A curve mapping's four curves, each as its points or null when it has none. */
export function readCurveMapping(file, mapping) {
  const struct = file.structByName.get('CurveMapPoint');
  return [0, 1, 2, 3].map((i) => {
    const map = mapping.item('cm', i);
    const block = map && follow(file, map.get('curve'));
    const count = map?.get('totpoint') ?? 0;
    if (!block || !struct || !count) return null;
    return Array.from({ length: count }, (_, n) => { const p = record(file, struct, block.data + n * struct.size); return { x: p.get('x'), y: p.get('y'), handle: (p.get('flag') ?? 0) & 2 ? 'VECTOR' : 'AUTO' }; });
  });
}

const short = (x) => Number(x.toPrecision(4));
const close = (a, b) => (Array.isArray(a) && Array.isArray(b) ? a.slice(0, 3).every((x, i) => close(x, b[i] ?? 0)) : typeof a === 'number' ? Math.abs(a - Number(b)) <= 1e-4 * Math.max(1, Math.abs(a)) : a === b || (typeof a === 'boolean' && Number(a) === Number(b)));
const luminance = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const inWords = (value) => (Array.isArray(value) ? ` ${value.slice(0, 3).map(short).join(' ')}` : typeof value === 'number' ? ` ${short(value)}` : typeof value === 'string' ? ` ${value}` : '');

const THINGS = { Object: 'object', Collection: 'collection', Material: 'material', Image: 'image' };
/** A value in the terms of one of this program's sockets. */
function fitValue(raw, kind, socket, ctx) {
  const value = tidy(raw);
  if (THINGS[kind]) return ctx[THINGS[kind]]?.(value) ?? null;
  switch (socket.type) {
    case 'VALUE': case 'FLOAT': case 'INT': return Array.isArray(value) ? (kind === 'Color' ? luminance(value) : value[0]) : Number(value);
    case 'BOOLEAN': return typeof socket.def === 'number' ? Number(Boolean(value)) : Boolean(value);
    case 'COLOR': return Array.isArray(value) ? value.slice(0, Math.max(3, socket.def?.length ?? 3)) : [value, value, value].map(Number);
    case 'VECTOR': case 'ROTATION': return Array.isArray(value) ? [value[0], value[1], value[2] ?? 0] : [value, value, value].map(Number);
    default: return value;
  }
}

/** Blender's names for a row of sockets: two alike that both show are told apart as X, X_001. */
function namedSockets(list) {
  const seen = new Map();
  return list.filter(isOn).map((socket) => {
    const name = socket.get('name') ?? '';
    const n = seen.get(name) ?? 0;
    seen.set(name, n + 1);
    return { socket, key: n ? `${name}_${String(n).padStart(3, '0')}` : name, id: socket.get('identifier') ?? name };
  });
}

/** Which of this program's sockets one of Blender's is: a name, several names for a vector taken apart, or null. */
function matchSocket(entry, ours, names, alone) {
  const has = (name) => ours.some((s) => s.name === name);
  const told = names?.[entry.key] ?? names?.[entry.id];
  if (Array.isArray(told) ? told.every(has) : told && has(told)) return told;
  if (has(entry.key)) return entry.key;
  const same = ours.find((s) => plain(s.name) === plain(entry.key)) ?? ours.find((s) => plain(s.name) === plain(entry.id));
  if (same) return same.name;
  return alone && ours.length === 1 ? ours[0].name : null;
}

// ─────────────── the interface of a tree

const TYPES = { Float: 'VALUE', Int: 'VALUE', Bool: 'VALUE', Vector: 'VECTOR', Rotation: 'VECTOR', Color: 'COLOR', Shader: 'SHADER', Geometry: 'GEOMETRY' };
const GEOMETRY_TYPES = { ...TYPES, Int: 'INT', Bool: 'BOOLEAN', Rotation: 'ROTATION', Matrix: 'MATRIX', String: 'STRING', Object: 'OBJECT', Collection: 'COLLECTION', Material: 'MATERIAL', Image: 'IMAGE', Menu: 'MENU', Texture: 'TEXTURE', Bundle: 'BUNDLE', Closure: 'CLOSURE' };
/** The socket type here for what a Blender socket carries, in a kind of tree. */
export const typeHere = (carried, kind) => (kind === 'COMPOSITOR' && (carried === 'Color' || carried === 'Image') ? 'IMAGE' : (kind === 'GEOMETRY' ? GEOMETRY_TYPES : TYPES)[carried] ?? 'VALUE');

/** What goes in and out of a tree: lists of { id, name, carries, def, min, max }, from the layout of 4.0 on or the lists before it. Names alike are told apart. */
export function treeInterface(file, tree) {
  const out = { inputs: [], outputs: [] };
  const face = tree.sub('tree_interface');
  const textAt = (pointer) => { const b = follow(file, pointer); return b ? file.text(b) : ''; };
  const add = (list, id, name, carried, data, extra) => {
    let unique = name;
    for (let i = 1; list.some((s) => s.name === unique); i++) unique = `${name}_${String(i).padStart(3, '0')}`;
    list.push({ id, name: unique, carries: carried, def: data?.get('value') ?? data?.get('value_euler') ?? null, min: data?.get('min') ?? null, max: data?.get('max') ?? null, ...extra });
  };
  const walk = (panel) => {
    const items = follow(file, panel?.get('items_array'));
    for (let i = 0; items && i < (panel.get('items_num') ?? 0); i++) {
      const item = followed(file, file.ptr(items.data + i * file.pointer));
      if (!item) continue;
      if (item.structName === 'bNodeTreeInterfacePanel') { walk(item); continue; }
      const flag = item.get('flag') ?? 0;
      const row = [textAt(item.get('identifier')), textAt(item.get('name')), carriedBy(textAt(item.get('socket_type'))) ?? 'Float', followed(file, item.get('socket_data')), { attribute: textAt(item.get('default_attribute_name')) }];
      if (flag & 1) add(out.inputs, ...row);
      if (flag & 2) add(out.outputs, ...row);
    }
  };
  if (face) walk(face.sub('root_panel'));
  else for (const side of ['inputs', 'outputs']) for (const s of listOf(file, tree.sub(side))) add(out[side], s.get('identifier'), s.get('name'), carries(s), followed(file, s.get('default_value')), { attribute: textAt(s.get('default_attribute_name')) });
  return out;
}

/** An interface in this program's terms. */
const endsHere = (list, kind, ctx, word = () => null) => list.map((s) => {
  const type = typeHere(s.carries, kind);
  const def = s.def == null ? null : s.carries === 'Menu' ? word(s) : fitValue(s.def, s.carries, { type }, ctx);
  return { name: s.name, type, ...(def == null ? {} : { def }), ...(typeof s.min === 'number' && s.min > -1e9 ? { min: s.min } : {}), ...(typeof s.max === 'number' && s.max < 1e9 ? { max: s.max } : {}) };
});

/** Every number in a value as it was typed, however deep it lies. */
const allTidy = (v) => (Array.isArray(v) ? v.map(allTidy) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, allTidy(x)])) : tidy(v));

// ─────────────── a whole tree

/**
 * A tree as a graph of `kind`. `ctx`: { label, left (a Set of what had to stay behind, in words), image, object, collection, material (pointer → what
 * this program calls it), groups (a Map kept for the whole file), remember (called with each group once) }. `inside`: the interface of the group this is.
 */
export function readBlendTree(file, tree, kind, ctx, inside = null) {
  const graph = { kind, nodes: [], links: [] };
  const say = (what) => ctx.left.add(`${ctx.label}: ${what}`);
  const rows = listOf(file, tree.sub('nodes')).map((node) => ({ file, node, idname: node.get('idname'), flag: node.get('flag') ?? 0, ins: listOf(file, node.sub('inputs')), outs: listOf(file, node.sub('outputs')) }));
  const byAddress = new Map(rows.map((r) => [r.node.address, r.node]));
  const face = inside ?? treeInterface(file, tree);
  if (!inside && kind === 'GEOMETRY') graph.interface = { inputs: endsHere(face.inputs, kind, ctx, (s) => menuWord(file, tree, s, s.def)), outputs: endsHere(face.outputs, kind, ctx) };
  const ownerOf = new Map();
  for (const r of rows) for (const s of [...r.ins, ...r.outs]) ownerOf.set(s.address, r);

  // Every wire into each socket, in the order the file gives them; wires switched off carry nothing.
  const into = new Map();
  for (const link of listOf(file, tree.sub('links'))) {
    if ((link.get('flag') ?? 0) & LINK_MUTED) continue;
    const [from, to] = [link.get('fromsock'), link.get('tosock')];
    if (!ownerOf.has(from) || !ownerOf.has(to)) continue;
    if (!into.has(to)) into.set(to, []);
    into.get(to).push({ from, order: link.get('multi_input_sort_id') ?? link.get('multi_input_socket_index') ?? 0 });
  }
  for (const list of into.values()) list.sort((a, b) => b.order - a.order);
  // A wire that starts at a reroute nothing feeds counts for nothing.
  const dangling = (address, guard = 0) => { const r = ownerOf.get(address); if (r?.idname !== 'NodeReroute') return false; const up = into.get(r.ins[0]?.address)?.[0]; return !up || guard > 1000 || dangling(up.from, guard + 1); };
  for (const [to, list] of [...into].map(([to, list]) => [to, list.filter((w) => !dangling(w.from))])) { if (list.length) into.set(to, list); else into.delete(to); }

  // The nodes, each in this program's terms.
  for (const r of rows) {
    const { node, idname, flag } = r;
    if (idname === 'NodeFrame' || idname === 'NodeReroute') {
      const type = nodeTypeFor(idname, kind);
      if (!type) continue;
      r.app = createNode(type);
      if (type === 'REROUTE') { r.app.values.type = typeHere(carries(r.ins[0] ?? r.outs[0]), kind); r.name = (socket, side) => (side === 'in' ? 'Input' : 'Output'); }
      else { Object.assign(r.app.values, { width: node.get('width') || 320, height: node.get('height') || 220, ...(flag & NODE.OWN_COLOR ? { color: tidy(node.get('color').slice(0, 3)) } : {}) }); r.name = () => null; }
      graph.nodes.push(r.app);
      dress(r, byAddress);
      continue;
    }
    const table = BLEND_NODES[idname];
    r.shown = `node ${node.get('label') || table?.n || node.get('name') || idname}${node.get('label') && table ? ` (${table.n})` : ''}`;
    // Of several outputs only the active one counts; the rest are drafts.
    if (/Output(Material|World|Light)$|NodeComposite$|GroupOutput$/.test(idname) && !(flag & NODE.ACTIVE_OUTPUT) && rows.some((x) => x !== r && x.idname === idname && x.flag & NODE.ACTIVE_OUTPUT)) continue;
    if (idname === 'NodeGroupInput' || idname === 'NodeGroupOutput') {
      const input = idname === 'NodeGroupInput';
      const side = input ? face.inputs : face.outputs;
      r.app = boundaryNode(graph, kind, input, side, Boolean(inside));
      // The top tree's two ends carry one geometry and nothing else, unless they follow the tree's interface.
      const fixed = r.app.type.startsWith('GROUP_') && !nodeSockets(r.app)[input ? 'outputs' : 'inputs'].some((s) => s.name !== 'Geometry') && side.some((s) => s.name !== 'Geometry');
      const first = side.find((s) => s.carries === 'Geometry');
      r.name = (socket) => { const s = side.find((x) => x.id === socket.get('identifier')) ?? side.find((x) => x.name === socket.get('name')); return !s ? null : fixed ? (s === first ? 'Geometry' : null) : s.name; };
    } else if (GROUPS.has(idname)) {
      const inner = follow(file, node.get('id'));
      if (!inner) { if (!(flag & NODE.MUTED)) say(`${r.shown}: its group is not in the file`); continue; }
      const group = readGroup(file, inner, kind, ctx);
      r.app = createNode('GROUP');
      r.app.group = structuredClone(group.group);
      graph.nodes.push(r.app);
      r.name = (socket, side) => { const list = group.face[side === 'in' ? 'inputs' : 'outputs']; return (list.find((x) => x.id === socket.get('identifier')) ?? list.find((x) => x.name === socket.get('name')))?.name ?? null; };
      for (const s of r.ins) {
        const ours = r.app.group.inputs.find((x) => x.name === r.name(s, 'in'));
        const value = ours && !into.has(s.address) ? socketValue(file, s) : null;
        const fitted = value == null ? null : carries(s) === 'Menu' ? menuWord(file, record(file, file.structs[inner.index], inner.data), { id: s.get('identifier') }, value) : fitValue(value, carries(s), ours, ctx);
        if (fitted != null) r.app.values[ours.name] = fitted;
      }
    } else {
      const type = variantOf(file, r, into) ?? nodeTypeFor(idname, kind);
      if (!type) { if (!(flag & NODE.MUTED)) say(r.shown); continue; }
      r.app = createNode(type);
      graph.nodes.push(r.app);
      fillNode(file, r, kind, ctx, say, into, rows, tree);
      for (const [key, value] of Object.entries(r.app.values)) r.app.values[key] = allTidy(value);
    }
    dress(r, byAddress);
  }
  settleFrames(rows);
  pairZones(file, rows);

  /** Where a wire really comes from, through nodes that are not here: { r, socket }, or a value held on the way. */
  const sourceOf = (address, guard = 0) => {
    const r = ownerOf.get(address);
    const socket = r?.outs.find((s) => s.address === address);
    if (!socket || guard > 1000) return null;
    if (r.app) return { r, socket };
    if (r.idname === 'NodeReroute') { const up = into.get(r.ins[0]?.address)?.[0]; return up ? sourceOf(up.from, guard + 1) : null; }
    // Through a muted or missing node goes the first thing of the same kind, one that is wired before one that is not.
    const same = r.ins.filter((s) => isOn(s) && carries(s) === carries(socket));
    const through = same.find((s) => into.has(s.address)) ?? (r.flag & NODE.MUTED ? same[0] : null);
    if (!through) return null;
    const up = into.get(through.address)?.[0];
    if (up) return sourceOf(up.from, guard + 1);
    const value = socketValue(file, through);
    return value == null || (through.get('flag') ?? 0) & SOCKET.NO_VALUE ? null : { value, kind: carries(through) };
  };

  for (const r of rows) {
    if (!r.app) continue;
    const ours = nodeSockets(r.app).inputs;
    for (const s of r.ins) {
      if (!into.has(s.address) || !isOn(s)) continue;
      const name = r.name(s, 'in');
      let used = 0;
      for (const wire of into.get(s.address)) {
        const source = sourceOf(wire.from);
        if (!source) continue;
        if (name == null) { say(`${r.shown}: input ${s.get('name')}`); break; }
        const out = source.r ? source.r.name(source.socket, 'out') : null;
        if (source.r && out == null) { say(`${source.r.shown}: output ${source.socket.get('name')}`); continue; }
        const from = source.r ? { id: source.r.app.id, out } : constantNode(graph, source.value, source.kind, r.app);
        if (!from) continue;
        if (Array.isArray(name)) {
          // A vector that is separate numbers here.
          const apart = createNode('SEPARATE_XYZ', r.app.x - 160, r.app.y);
          graph.nodes.push(apart);
          graph.links.push({ from: from.id, out: from.out, to: apart.id, in: 'Vector' }, ...name.map((x, k) => ({ from: apart.id, out: 'XYZ'[k], to: r.app.id, in: x })));
          break;
        }
        const want = ours.find((x) => x.name === name);
        if (source.r && kind === 'COMPOSITOR' && nodeSockets(source.r.app).outputs.find((x) => x.name === out)?.type === 'IMAGE') {
          // What a picture is to a number: a place by place strength where the node has one, pixel by pixel in plain arithmetic, its mean otherwise.
          if (want?.type === 'COLOR' || want?.type === 'VECTOR') { say(`${r.shown}: a picture wired into ${s.get('name')}`); break; }
          if (want?.type === 'VALUE' && name !== 'Fac' && ours.some((x) => x.type === 'IMAGE')) say(`${r.shown}: the picture wired into ${s.get('name')} counts as its mean`);
        }
        if (used++ && !ours.find((x) => x.name === name)?.multi) { say(`${r.shown}: more than one wire into ${s.get('name')}`); break; }
        graph.links.push({ from: from.id, out: from.out, to: r.app.id, in: name });
      }
    }
  }
  if (graph.nodes.length) {
    const [dx, dy] = [80 - Math.min(...graph.nodes.map((n) => n.x)), 80 - Math.min(...graph.nodes.map((n) => n.y))];
    for (const n of graph.nodes) { n.x = Math.round(n.x + dx); n.y = Math.round(n.y + dy); }
  }
  return graph;
}

/** The tree's own way in or out: the top tree has its fixed nodes, a group has ends with its sockets. Several ways in become one. */
function boundaryNode(graph, kind, input, side, isGroup) {
  const type = !isGroup && kind === 'GEOMETRY' ? (input ? 'GROUP_INPUT' : 'GROUP_OUTPUT') : input ? 'NG_INPUT' : 'NG_OUTPUT';
  const there = graph.nodes.find((n) => n.type === type);
  if (there) return there;
  const app = createNode(type);
  if (type.startsWith('NG_') || NODE_TYPES[type].dynamic) app.sockets = side.map((s) => ({ name: s.name, type: typeHere(s.carries, kind) }));
  graph.nodes.push(app);
  return app;
}

function readGroup(file, block, kind, ctx) {
  const key = `${block.old}|${kind}|${ctx.owner ?? ''}`;
  if (ctx.groups.has(key)) return ctx.groups.get(key);
  const tree = record(file, file.structs[block.index], block.data);
  const face = treeInterface(file, tree);
  const name = (tree.sub('id')?.get('name') ?? 'NTNodeGroup').slice(2);
  const entry = { face, group: { id: `grp_blend_${block.old}`, name, inputs: endsHere(face.inputs, kind, ctx, (s) => menuWord(file, tree, s, s.def)), outputs: endsHere(face.outputs, kind, ctx), graph: { kind, nodes: [], links: [] } } };
  // Set before its tree is read: a damaged file whose group holds itself ends here.
  ctx.groups.set(key, entry);
  entry.group.graph = readBlendTree(file, tree, kind, { ...ctx, label: `${ctx.label}, group ${name}` }, face);
  ctx.remember?.(entry.group);
  return entry;
}

/** A node that only gives a value, for a wire that comes from a place with no node here. */
export function constantNode(graph, value, kind, beside = null) {
  const at = [(beside?.x ?? 240) - 180, beside?.y ?? 0];
  let made = null;
  if (Array.isArray(value)) made = kind === 'Color' && graph.kind !== 'GEOMETRY' ? [createNode('RGB', ...at, { color: value.slice(0, 3) }), 'Color'] : [createNode('COMBINE_XYZ', ...at, { X: value[0], Y: value[1], Z: value[2] ?? 0 }), 'Vector'];
  else if (typeof value === 'number' || typeof value === 'boolean') made = [createNode('VALUE', ...at, { value: Number(value) }), 'Value'];
  if (!made) return null;
  graph.nodes.push(made[0]);
  return { id: made[0].id, out: made[1] };
}

/** Where a node stands: in older files a frame's nodes are placed within it, and up is the other way here. */
function place(app, node, byAddress) {
  const at = (n) => n.get('location') ?? [n.get('locx') ?? 0, n.get('locy') ?? 0];
  let [x, y] = at(node);
  if (!node.has('location')) for (let p = byAddress.get(node.get('parent')), n = 0; p && n < 64; p = byAddress.get(p.get('parent')), n++) { const add = at(p); x += add[0]; y += add[1]; }
  app.x = x;
  app.y = -y;
}

/** Where a node stands and how it is shown: switched off, folded, with a name of its own. */
function dress(r, byAddress) {
  place(r.app, r.node, byAddress);
  if (r.flag & NODE.MUTED) r.app.muted = true;
  if (r.flag & NODE.COLLAPSED) r.app.collapsed = true;
  const label = r.node.get('label');
  if (label) r.app.label = label;
}

/** What stands in which frame. A frame that fits itself to what it holds is drawn around that. */
function settleFrames(rows) {
  const frames = new Map(rows.filter((r) => r.app?.type === 'FRAME').map((r) => [r.node.address, r]));
  const held = new Map();
  for (const r of rows) { const frame = r.app && frames.get(r.node.get('parent')); if (!frame || frame === r) continue; r.app.frame = frame.app.id; held.set(frame, [...(held.get(frame) ?? []), r]); }
  const done = new Set();
  const fit = (frame) => {
    if (done.has(frame)) return;
    done.add(frame);
    const inside = held.get(frame) ?? [];
    for (const r of inside) if (r.app.type === 'FRAME') fit(r);
    const shrinks = (followed(frame.file, frame.node.get('storage'))?.get('flag') ?? 1) & 1;
    if (!shrinks || !inside.length) return;
    const boxes = inside.map(({ app, node }) => (app.type === 'FRAME' ? [app.x, app.y, app.x + app.values.width, app.y + app.values.height] : [app.x, app.y, app.x + (node.get('width') || 140), app.y + 40 + 22 * Math.max(nodeSockets(app).inputs.length, nodeSockets(app).outputs.length)]));
    const [x, y, right, bottom] = [Math.min(...boxes.map((b) => b[0])) - 20, Math.min(...boxes.map((b) => b[1])) - 40, Math.max(...boxes.map((b) => b[2])) + 20, Math.max(...boxes.map((b) => b[3])) + 20];
    Object.assign(frame.app, { x, y });
    Object.assign(frame.app.values, { width: Math.round(right - x), height: Math.round(bottom - y) });
  };
  for (const frame of frames.values()) fit(frame);
}

const ZONE_START = /^GeometryNode(Simulation|Repeat|ForeachGeometryElement|Closure)Input$/;
/** The two ends of a zone know each other. */
function pairZones(file, rows) {
  for (const r of rows) {
    if (!r.app || !ZONE_START.test(r.idname)) continue;
    const id = followed(file, r.node.get('storage'))?.get('output_node_id');
    const end = rows.find((x) => x.app && x.node.get('identifier') === id);
    if (end) r.app.values.paired_output = end.app.id;
  }
}

/** A node that is one of several here, by how it is set: colours taken apart as hue, saturation and value, a picture made larger evenly. */
function variantOf(file, r, into) {
  const settings = () => nodeSettings(file, r.node);
  if (/^CompositorNode(Separate|Combine)Color$/.test(r.idname)) return settings().mode?.value === 'HSV' ? (r.idname.includes('Sep') ? 'CMP_SEPARATE_HSV' : 'CMP_COMBINE_HSV') : null;
  if (r.idname !== 'CompositorNodeScale' || (settings().space?.value ?? 'RELATIVE') !== 'RELATIVE') return null;
  const [x, y] = ['X', 'Y'].map((name) => r.ins.find((s) => s.get('name') === name));
  if (!x || !y) return null;
  const [a, b] = [x, y].map((s) => into.get(s.address)?.[0]?.from ?? null);
  return a === b && (a || Math.abs(socketValue(file, x) - socketValue(file, y)) < 1e-6) ? 'CMP_TRANSFORM' : null;
}

/** Settings and typed-in values of one node, and what its sockets are called here. */
function fillNode(file, r, kind, ctx, say, into, rows, tree) {
  const { node, idname, shown, app } = r;
  const spec = NODE_TYPES[app.type];
  const table = BLEND_NODES[idname] ?? {};
  const names = NAMES_HERE[idname] ?? NAMES_HERE[app.type] ?? NAMES_HERE[app.type.replace(/^GN_/, '')] ?? {};
  const settings = nodeSettings(file, node);
  const known = { ...spec.props, ...spec.options };
  const told = new Set(Object.values(names.old ?? {}).flat());
  // A zone's start has the lists of its end.
  const end = ZONE_START.test(idname) ? rows.find((x) => x.node.get('identifier') === followed(file, node.get('storage'))?.get('output_node_id')) : null;
  const lists = nodeLists(file, end?.node ?? node);
  if (/Foreach/.test(idname) && end) app.values.domain = nodeSettings(file, end.node).domain?.value ?? 'POINT';
  const set = (name, value, was) => {
    told.add(name);
    const key = [names.set?.[name], name].find((k) => k in known) ?? (Object.keys(known).find((k) => plain(k) === plain(name)));
    const options = key && spec.options?.[key] && [...spec.options[key], ...(spec.optionsNow?.(app, key) ?? [])];
    let next = options?.includes?.('TRUE') && typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : value;
    const taken = (x) => options.some((o) => (Array.isArray(o) ? o[0] : o) === x);
    if (!options || !taken(next)) next = names.values?.[key]?.[next] ?? next;
    if (key && key in known && (!options || taken(next))) { app.values[key] = next; return; }
    if (!close(value, was) && !QUIET.has(name) && !/^(active|inspection)_(\w+_)?index$/.test(name) && !QUIET.has(`${name}:${app.type}`)) say(`${shown}: ${name.replace(/_/g, ' ')}${inWords(value)}`);
  };
  const special = { file, r, node, app, storage: followed(file, node.get('storage')), settings, known, set, say, told, ctx, kind, into };
  const after = [SPECIAL[idname]?.(special), SPECIAL[app.type]?.(special)];
  for (const [name, rows] of Object.entries(lists)) app.values[name] = rows.map(({ id, ...row }) => row);
  // What a node works with comes first: the choices of its other settings hang on it.
  for (const [name, { value, was }] of Object.entries(settings).sort(([a], [b]) => Number(/_type$/.test(b)) - Number(/_type$/.test(a)))) if (!told.has(name)) set(name, value, was);

  const ours = nodeSockets(app);
  const [ins, outs] = [namedSockets(r.ins), namedSockets(r.outs)];
  const called = new Map();
  for (const e of ins) called.set(e.socket.address, matchSocket(e, ours.inputs, names.in, ins.length === 1));
  for (const e of outs) called.set(e.socket.address, matchSocket(e, ours.outputs, names.out, outs.length === 1));
  r.name = (socket) => called.get(socket.address) ?? null;
  const filled = new Set();
  for (const e of ins) {
    const name = called.get(e.socket.address);
    for (const x of [name ?? []].flat()) filled.add(x);
    if (into.has(e.socket.address) || (e.socket.get('flag') ?? 0) & SOCKET.NO_VALUE) continue;
    const value = socketValue(file, e.socket);
    if (value == null) continue;
    if (name == null) { const was = table.d?.[e.id]; if (was !== undefined && !told.has(e.key) && !close(value, was)) say(`${shown}: ${e.socket.get('name')}${inWords(value)}`); continue; }
    if (Array.isArray(name)) { name.forEach((x, k) => { app.values[x] = value[k]; }); continue; }
    const fitted = carries(e.socket) === 'Menu' ? (lists.enum_items ? lists.enum_items.find((x) => x.id === value)?.name ?? null : value) : fitValue(value, carries(e.socket), ours.inputs.find((s) => s.name === name), ctx);
    if (fitted != null) app.values[name] = fitted;
  }
  for (const [name, from] of Object.entries(names.old ?? {})) {
    const value = Array.isArray(from) ? Math.max(...from.map((k) => Number(settings[k]?.value ?? 0))) : settings[from]?.value;
    if (!filled.has(name) && value != null && ours.inputs.some((s) => s.name === name)) app.values[name] = Number(value);
  }
  for (const finish of after) finish?.();
}

const curveText = (points) => points.map((p) => `${Number(p.x.toPrecision(5))},${Number(p.y.toPrecision(5))}`).join(' ');

/** Nodes whose settings are more than plain fields, by Blender's name or ours. */
const SPECIAL = {
  VALUE: ({ file, r, app }) => { app.values.value = socketValue(file, r.outs[0]) ?? 0; },
  RGB: ({ file, r, app }) => { app.values.color = (socketValue(file, r.outs[0]) ?? [0.5, 0.5, 0.5]).slice(0, 3); },
  CMP_FLIP: ({ r, app, told, file, settings }) => {
    // Two switches since 4.5, one word before.
    const at = (name) => r.ins.find((s) => s.get('name') === name);
    const [x, y] = [at('Flip X'), at('Flip Y')];
    told.add('axis');
    if (!x || !y) { app.values.axis = settings.axis?.value ?? 'X'; return; }
    for (const e of namedSockets(r.ins)) if (e.socket === x || e.socket === y) told.add(e.key);
    const on = [x, y].map((s) => Boolean(socketValue(file, s)));
    app.values.axis = on[0] && on[1] ? 'XY' : on[1] ? 'Y' : 'X';
    if (!on[0] && !on[1]) app.muted = true;
  },
  CompositorNodeTranslate: ({ app, told, settings, ctx, into, r }) => {
    if (!settings.use_relative?.value || r.ins.some((s) => ['X', 'Y'].includes(s.get('name')) && into.has(s.address))) return undefined;
    told.add('use_relative');
    return () => { const size = ctx.frameSize ?? [1920, 1080]; ['X', 'Y'].forEach((name, k) => { app.values[name] *= size[k]; }); };
  },
  CompositorNodeSeparateColor: hueMode,
  CompositorNodeCombineColor: hueMode,
  CMP_CROP: ({ r, app, told, file, settings, ctx, say }) => {
    // The part that stays: in pixels of the picture there, as shares of it here.
    const [w, h] = ctx.frameSize ?? [1920, 1080];
    const at = (name) => r.ins.find((s) => s.get('name') === name);
    for (const name of Object.keys(settings)) if (name !== 'use_crop_size') told.add(name);
    const now = ['X', 'Y', 'Width', 'Height'].map(at);
    let sides;
    if (now.every(Boolean)) {
      for (const e of namedSockets(r.ins)) if (now.includes(e.socket)) told.add(e.key);
      const [x, y, wide, high] = now.map((s) => socketValue(file, s) ?? 0);
      sides = [x / w, (x + wide) / w, y / h, (y + high) / h];
    } else {
      const s = (name) => settings[name]?.value ?? 0;
      sides = s('relative') ? ['rel_min_x', 'rel_max_x', 'rel_max_y', 'rel_min_y'].map(s) : [s('min_x') / w, s('max_x') / w, s('max_y') / h, s('min_y') / h];
      if (sides[2] > sides[3]) sides = [sides[0], sides[1], sides[3], sides[2]];
    }
    ['Left', 'Right', 'Bottom', 'Top'].forEach((name, k) => { app.values[name] = Math.max(0, Math.min(1, sides[k])); });
  },
  TEX_IMAGE: picture,
  TEX_ENVIRONMENT: picture,
  COLOR_RAMP: ({ storage, app, known, say, r }) => {
    if (!storage) return;
    const { stops, ...how } = readRamp(storage);
    app.values.stops = stops;
    for (const [key, value] of Object.entries(how)) {
      if (key in known) app.values[key] = value;
      else if (!['LINEAR', 'RGB', 'NEAR'].includes(value)) say(`${r.shown}: ${key.replace('_', ' ')} ${value}`);
    }
  },
  SCRIPT_OSL: ({ file, node, app, say, r, told }) => {
    told.add('filepath').add('mode');
    const text = followed(file, node.get('id'));
    if (!text) { app.values.source = ''; say(`${r.shown}: its script is an outside file${node.get('storage') !== '0' && followed(file, node.get('storage'))?.get('filepath') ? ` (${followed(file, node.get('storage')).get('filepath')})` : ''}`); return; }
    app.values.source = listOf(file, text.sub('lines')).map((l) => { const b = follow(file, l.get('line')); return b ? new TextDecoder().decode(file.bytes.subarray(b.data, b.data + (l.get('len') ?? b.size))) : ''; }).join('\n');
  },
  RGB_CURVES: drawnCurves,
  VECTOR_CURVES: drawnCurves,
  FLOAT_CURVE: drawnCurves,
  CMP_CURVES: ({ file, storage, app }) => {
    const curves = storage ? readCurveMapping(file, storage) : [];
    ['curveR', 'curveG', 'curveB', 'curve'].forEach((key, i) => { if (curves[i]) app.values[key] = curveText(curves[i]); });
  },
  // Legacy colour nodes are the new ones set to their colour space.
  ShaderNodeCombineHSV: ({ set }) => set('mode', 'HSV', 'RGB'),
  ShaderNodeSeparateHSV: ({ set }) => set('mode', 'HSV', 'RGB'),
};

/** The curves of a node that keeps them by name: R, G, B and all together, X, Y and Z, or one. */
function drawnCurves({ file, storage, app, known, say, r }) {
  const maps = storage ? readCurveMapping(file, storage) : [];
  const names = Object.keys(known.curves ?? {});
  const order = names.length === 4 ? ['R', 'G', 'B', 'C'] : names;
  app.values.curves = Object.fromEntries(names.map((name) => [name, maps[order.indexOf(name)]?.map((p) => [...tidy([p.x, p.y]), ...(p.handle === 'VECTOR' ? ['VECTOR'] : [])]) ?? known.curves[name]]));
  const start = storage?.sub('clipr')?.get('xmin') ?? 0;
  if ((storage?.get('flag') ?? 0) & 16 && Object.values(app.values.curves).some((c) => c[0][0] > start + 1e-6 || c.at(-1)[0] < 1 - 1e-6)) say(`${r.shown}: curves that go on past their last points`);
}

/** In which way a colour is taken apart, where that chose the node. */
function hueMode({ app, told }) {
  if (app.type.endsWith('_HSV')) told.add('mode');
  if (app.type.endsWith('_HSV') || app.type === 'CMP_SEPARATE' || app.type === 'CMP_COMBINE') told.add('ycc_mode');
}

function picture({ node, app, ctx, r, say }) {
  const id = ctx.image?.(node.get('id'));
  app.values.image = id ?? null;
  if (!id) say(`${r.shown}: ${ctx.whyNoImage?.(node.get('id')) ?? 'no picture is set'}`);
}

// ─────────────── the modifier that runs a geometry tree

const bits = new DataView(new ArrayBuffer(8));
/** A bag of named properties the user or a tree left on something, as plain values by name. Pointers stay pointers, bags in it are Maps. */
export function readProperties(file, pointer) {
  return propertiesIn(file, followed(file, pointer));
}
function propertiesIn(file, group) {
  const out = new Map();
  for (const p of listOf(file, group?.sub('data')?.sub('group'))) {
    const data = p.sub('data');
    const [low, high] = [data.get('val') ?? 0, data.get('val2') ?? 0];
    const real = (type) => {
      if (type === 2) { bits.setInt32(0, low); return tidy(bits.getFloat32(0)); }
      bits.setInt32(file.little ? 4 : 0, low); bits.setInt32(file.little ? 0 : 4, high);
      return tidy(bits.getFloat64(0));
    };
    const at = follow(file, data.get('pointer'));
    switch (p.get('type')) {
      case 0: out.set(p.get('name'), at ? file.text(at) : ''); break;
      case 1: out.set(p.get('name'), low); break;
      case 2: case 8: out.set(p.get('name'), real(p.get('type'))); break;
      case 10: out.set(p.get('name'), Boolean(low & 255)); break;
      case 6: out.set(p.get('name'), propertiesIn(file, p)); break;
      case 7: out.set(p.get('name'), data.get('pointer')); break;
      case 5: {
        const [get, size] = { 1: ['getInt32', 4], 2: ['getFloat32', 4], 8: ['getFloat64', 8], 10: ['getInt8', 1] }[p.get('subtype')] ?? [];
        if (at && get) out.set(p.get('name'), Array.from({ length: p.get('len') ?? 0 }, (_, i) => tidy(file.view[get](at.data + i * size, file.little))));
        break;
      }
      default:
    }
  }
  return out;
}

/**
 * A Geometry Nodes modifier: its tree, and what the modifier puts into it. Values hang on the sockets' identifiers there and on their names here:
 * `inputs` { name: value, or { attribute } when a named attribute feeds it }, `outputs` { name: the attribute it is written to }.
 * `c`: what a modifier reader gets, with `tree(pointer, kind, label, more)` and `material(pointer)`.
 */
export function readNodesModifier(m, c) {
  const { file } = c;
  const tree = followed(file, m.get('node_group'));
  if (!tree) return null;
  const name = (tree.sub('id')?.get('name') ?? 'NTGeometry Nodes').slice(2);
  const mod = createModifier('NODES');
  mod.graph = c.tree(m.get('node_group'), 'GEOMETRY', `${c.label}, nodes ${name}`, { owner: c.self });
  if (!mod.graph) return null;
  const face = treeInterface(file, tree);
  const told = readProperties(file, m.sub('settings')?.get('properties'));
  mod.inputs = {};
  mod.outputs = {};
  for (const s of face.inputs) {
    if (s.carries === 'Geometry') continue;
    if (told.get(`${s.id}_use_attribute`) && told.get(`${s.id}_attribute_name`)) { mod.inputs[s.name] = { attribute: told.get(`${s.id}_attribute_name`) }; continue; }
    const raw = told.has(s.id) ? told.get(s.id) : s.def;
    if (raw == null) continue;
    const value = s.carries === 'Menu' ? menuWord(file, tree, s, raw) : fitValue(raw, s.carries, { type: typeHere(s.carries, 'GEOMETRY') }, { object: c.link, collection: c.collection, material: c.material, image: c.image });
    if (value != null) mod.inputs[s.name] = value;
  }
  for (const s of face.outputs) { const attribute = told.get(`${s.id}_attribute_name`); if (s.carries !== 'Geometry' && attribute) mod.outputs[s.name] = attribute; }
  return mod;
}

/** A menu's number as the word of its item, found in the switch the menu leads to. */
function menuWord(file, tree, socket, number, guard = 0) {
  const nodes = listOf(file, tree.sub('nodes'));
  const ends = new Map(nodes.flatMap((n) => listOf(file, n.sub('inputs')).map((s) => [s.address, { n, s }])));
  for (const input of nodes.filter((n) => n.get('idname') === 'NodeGroupInput')) {
    const out = listOf(file, input.sub('outputs')).find((s) => s.get('identifier') === socket.id);
    for (const wire of out ? listOf(file, tree.sub('links')) : []) {
      if (wire.get('fromsock') !== out.address) continue;
      const to = ends.get(wire.get('tosock'));
      if (to?.n.get('idname') === 'GeometryNodeMenuSwitch') {
        const item = menuItems(file, to.n).find((x) => x.id === number);
        if (item) return item.name;
      }
      if (to?.n.get('idname') === 'GeometryNodeGroup' && guard < 20) {
        const inner = followed(file, to.n.get('id'));
        const deeper = inner && menuWord(file, inner, { id: to.s.get('identifier') }, number, guard + 1);
        if (deeper) return deeper;
      }
    }
  }
  return null;
}
/** The items of a menu switch: { id, name }. */
export function menuItems(file, node) {
  const list = followed(file, node.get('storage'))?.sub('enum_definition');
  const block = list && follow(file, list.get('items_array'));
  if (!block) return [];
  const struct = file.structs[block.index];
  return Array.from({ length: list.get('items_num') ?? 0 }, (_, i) => { const r = record(file, struct, block.data + i * struct.size); const b = follow(file, r.get('name')); return { id: r.get('identifier'), name: b ? file.text(b) : '' }; });
}
