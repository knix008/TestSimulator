// The settings of modifiers that came after the first ones. A modifier with all of them carries `full`; one without it works, and shows itself, as it did before.
import { DATA_TYPES, MAPPINGS, MIXES, TRANSFER_TYPES } from './transferkinds.js';
const ANY = { def: null, object: true };
const on = (def = true, extra = {}) => ({ def, ...extra });
const unit = (def = 1, extra = {}) => ({ def, min: 0, max: 1, step: 0.05, ...extra });
const real = (def, step = 0.1, extra = {}) => ({ def, step, ...extra });
const XYZ = { useX: on(), useY: on(), useZ: on() };
const textured = (users = () => true) => ({
  texture: { def: '', texture: true, when: users },
  textureCoords: { def: 'LOCAL', options: ['LOCAL', 'GLOBAL', 'OBJECT', 'UV'], when: (m) => users(m) && m.texture },
  textureObject: { ...ANY, when: (m) => users(m) && m.texture && m.textureCoords === 'OBJECT' },
  textureBone: { def: '', bone: 'textureObject', rig: true, when: (m) => users(m) && m.texture && m.textureCoords === 'OBJECT' },
  textureUv: { def: '', when: (m) => users(m) && m.texture && m.textureCoords === 'UV' },
});
/** What holds back a change of weights: a number, and a group or a texture. */
const masked = {
  maskStrength: unit(1), maskGroup: { def: '', group: true, when: (m) => !m.maskTexture }, maskGroupInvert: on(false, { when: (m) => m.maskGroup && !m.maskTexture }), maskTexture: { def: '', texture: true },
  maskChannel: { def: 'INTENSITY', options: ['INTENSITY', 'RED', 'GREEN', 'BLUE', 'HUE', 'SATURATION', 'VALUE', 'ALPHA'], when: (m) => m.maskTexture }, maskCoords: { def: 'LOCAL', options: ['LOCAL', 'GLOBAL', 'OBJECT', 'UV'], when: (m) => m.maskTexture },
  maskObject: { ...ANY, when: (m) => m.maskTexture && m.maskCoords === 'OBJECT' }, maskBone: { def: '', bone: 'maskObject', rig: true, when: (m) => m.maskTexture && m.maskCoords === 'OBJECT' }, maskUv: { def: '', when: (m) => m.maskTexture && m.maskCoords === 'UV' },
};
const RISING = '0,0 1,1';
const weightFalloff = { falloffType: { def: 'LINEAR', options: ['LINEAR', 'CURVE', 'SHARP', 'SMOOTH', 'ROOT', 'ICON_SPHERE', 'RANDOM', 'STEP'] }, falloffCurve: { def: RISING, curve: true, when: (m) => m.falloffType === 'CURVE' }, invert: on(false) };
const byVoxel = (m) => m.mode === 'VOXEL';
const corners = (m) => m.affect === 'VERTICES';
const sides = (m) => m.affect !== 'VERTICES';
const roundly = (m) => m.profileType !== 'CUSTOM' || m.miterInner === 'ARC';
const byGeometry = (m) => m.mode === 'GEOMETRY';
const byTiles = (m) => m.geometryMode !== 'DISPLACE';
const aligned = (m) => m.waveAlignment > 0;
const fetched = (m) => m.spectrum === 'JONSWAP' || m.spectrum === 'TEXEL_MARSEN_ARSLOE';
const projects = (m) => m.mode === 'PROJECT';
const STRAIGHT = '0,1 1,0';
const falloffCurve = (key = 'falloffType') => ({ falloffCurve: { def: STRAIGHT, curve: true, when: (m) => m[key] === 'CURVE' } });

/** Whether a transfer takes over anything that lies on vertices, edges, corners or faces; or any kind that comes in layers. */
const carries = (on) => (m) => Object.entries(TRANSFER_TYPES).some(([k, type]) => m[k] && DATA_TYPES[type] === on);
const alongPath = (m) => m.usePath;
const layered = (m) => m.uvs || m.colors || m.vertexColors;
const rounded = (m) => m.subdivisionType !== 'SIMPLE';
const steady = (m) => m.useConstantOffset;
const GROUP = { vertexGroup: { def: '', group: true }, invertGroup: on(false, { when: (m) => m.vertexGroup }) };

/** Type → { props: settings to add or to take the place of the first ones, drop: names no longer shown, renew(mod): what the first settings come to }. */
export const FULLER = {
  SUBSURF: {
    props: {
      subdivisionType: { def: 'CATMULL_CLARK', options: ['CATMULL_CLARK', 'SIMPLE'] }, levels: { def: 2, min: 0, max: 6, step: 1, int: true }, renderLevels: { def: 2, min: 0, max: 6, step: 1, int: true }, limitSurface: on(true, { when: rounded }),
      uvSmooth: { def: 'PRESERVE_BOUNDARIES', options: ['NONE', 'PRESERVE_CORNERS', 'PRESERVE_CORNERS_AND_JUNCTIONS', 'PRESERVE_CORNERS_JUNCTIONS_AND_CONCAVE', 'PRESERVE_BOUNDARIES', 'SMOOTH_ALL'], when: rounded },
      boundarySmooth: { def: 'ALL', options: ['ALL', 'PRESERVE_CORNERS'], when: rounded }, useCreases: on(true, { when: rounded }), quality: { def: 3, min: 1, max: 6, step: 1, int: true, when: (m) => rounded(m) && m.limitSurface }, useCustomNormals: on(false),
    },
    renew: (m) => { m.renderLevels = m.levels; },
  },
  MIRROR: {
    drop: ['bisect', 'flip'],
    props: {
      bisectX: on(false, { when: (m) => m.x }), flipX: on(false, { when: (m) => m.x && m.bisectX }), bisectY: on(false, { when: (m) => m.y }), flipY: on(false, { when: (m) => m.y && m.bisectY }), bisectZ: on(false, { when: (m) => m.z }), flipZ: on(false, { when: (m) => m.z && m.bisectZ }),
      bisectThreshold: real(0.001, 0.001, { min: 0, when: (m) => (m.x && m.bisectX) || (m.y && m.bisectY) || (m.z && m.bisectZ) }), clip: on(false),
      mirrorU: on(false), mirrorOffsetU: real(0, 0.05, { when: (m) => m.mirrorU }), mirrorV: on(false), mirrorOffsetV: real(0, 0.05, { when: (m) => m.mirrorV }), offsetU: real(0, 0.05), offsetV: real(0, 0.05), mirrorUdim: on(false, { when: (m) => m.mirrorU || m.mirrorV }), mirrorGroups: on(),
    },
    renew: (m) => { for (const a of 'XYZ') { m[`bisect${a}`] = Boolean(m.bisect) && Boolean(m[a.toLowerCase()]); m[`flip${a}`] = Boolean(m.flip); } },
  },
  ARRAY: {
    drop: ['object'],
    props: {
      useRelativeOffset: on(false), relativeX: real(1, 0.1, { when: (m) => m.useRelativeOffset }), relativeY: real(0, 0.1, { when: (m) => m.useRelativeOffset }), relativeZ: real(0, 0.1, { when: (m) => m.useRelativeOffset }),
      useConstantOffset: on(), offsetX: real(2.2, 0.1, { when: steady }), offsetY: real(0, 0.1, { when: steady }), offsetZ: real(0, 0.1, { when: steady }), useObjectOffset: on(false), object: { ...ANY, when: (m) => m.useObjectOffset },
      merge: on(false), mergeDistance: real(0.01, 0.001, { min: 0, when: (m) => m.merge }), mergeEnds: on(false, { when: (m) => m.merge }), startCap: { def: null, object: 'MESH' }, endCap: { def: null, object: 'MESH' }, offsetU: real(0, 0.05), offsetV: real(0, 0.05),
    },
    renew: (m) => { m.useObjectOffset = m.object != null; },
  },
  WELD: { props: { distance: real(0.001, 0.001, { min: 0 }), mode: { def: 'ALL', options: ['ALL', 'CONNECTED'] }, looseEdges: on(false, { when: (m) => m.mode === 'CONNECTED' }), ...GROUP } },
  MASK: {
    props: {
      mode: { def: 'VERTEX_GROUP', options: ['VERTEX_GROUP', 'ARMATURE'] }, group: { def: '', group: true, when: (m) => m.mode !== 'ARMATURE' }, object: { def: null, object: 'ARMATURE', when: (m) => m.mode === 'ARMATURE' }, invert: on(false),
      threshold: unit(0), smooth: on(false, { when: (m) => m.mode !== 'ARMATURE' }),
    },
  },
  TRIANGULATE: {
    props: {
      quadMethod: { def: 'SHORTEST_DIAGONAL', options: ['BEAUTY', 'FIXED', 'FIXED_ALTERNATE', 'SHORTEST_DIAGONAL', 'LONGEST_DIAGONAL'] }, ngonMethod: { def: 'BEAUTY', options: ['BEAUTY', 'CLIP'] }, minVertices: { def: 4, min: 4, max: 1000, step: 1, int: true }, keepNormals: on(false),
    },
  },
  EDGE_SPLIT: { props: { useAngle: on(), angle: { def: 30, min: 0, max: 180, step: 1, when: (m) => m.useAngle }, useSharp: on() } },
  BUILD: { props: { reverse: on(false), random: on(false), seed: { def: 0, min: 0, step: 1, int: true, when: (m) => m.random } } },
  SCREW: {
    props: {
      iterations: { def: 1, min: 1, max: 10000, step: 1, int: true }, renderSteps: { def: 16, min: 2, max: 10000, step: 1, int: true }, object: ANY, objectHeight: on(false, { when: (m) => m.object != null }), height: { def: 0, step: 0.1, when: (m) => m.object == null || !m.objectHeight },
      merge: on(false), mergeDistance: real(0.01, 0.001, { min: 0, when: (m) => m.merge }), useNormalCalculate: on(false), useNormalFlip: on(false), useSmoothShade: on(), useStretchU: on(false), useStretchV: on(false),
    },
    renew: (m) => { m.renderSteps = m.steps; m.useSmoothShade = false; },
  },
  SOLIDIFY: {
    props: {
      qualityNormals: on(false), ...GROUP, groupFactor: unit(0, { when: (m) => m.vertexGroup }), flatFaces: on(false, { when: (m) => m.vertexGroup }), clamp: real(0, 0.1, { min: 0, max: 100 }), clampAngle: on(false, { when: (m) => m.clamp > 0 }),
      materialOffset: { def: 0, step: 1, int: true }, materialOffsetRim: { def: 0, step: 1, int: true, when: (m) => m.fillRim }, creaseInner: unit(0), creaseOuter: unit(0), creaseRim: unit(0), bevelConvex: real(0, 0.05, { min: -1, max: 1 }), shellGroup: { def: '', group: true }, rimGroup: { def: '', group: true },
    },
  },
  WIREFRAME: {
    props: {
      offset: real(0, 0.1, { min: -1, max: 1 }), replace: on(), boundary: on(), evenThickness: on(), relativeOffset: on(false), useCrease: on(false), creaseWeight: unit(1, { when: (m) => m.useCrease }), materialOffset: { def: 0, step: 1, int: true },
      ...GROUP, groupFactor: unit(0, { when: (m) => m.vertexGroup }),
    },
  },
  BEVEL: {
    props: {
      affect: { def: 'EDGES', options: ['EDGES', 'VERTICES'] }, offsetType: { def: 'OFFSET', options: ['OFFSET', 'WIDTH', 'DEPTH', 'PERCENT', 'ABSOLUTE'] }, width: { def: 0.1, min: 0, step: 0.01, when: (m) => m.offsetType !== 'PERCENT' }, widthPct: { def: 10, min: 0, max: 100, step: 1, when: (m) => m.offsetType === 'PERCENT' }, segments: { def: 1, min: 1, max: 100, step: 1, int: true },
      limitMethod: { def: 'ANGLE', options: ['NONE', 'ANGLE', 'WEIGHT', 'VGROUP'] }, angle: { def: 30, min: 0, max: 180, step: 1, when: (m) => m.limitMethod === 'ANGLE' }, edgeWeight: { def: 'bevel_weight_edge', when: (m) => m.limitMethod === 'WEIGHT' && !corners(m) }, vertexWeight: { def: 'bevel_weight_vert', when: (m) => m.limitMethod === 'WEIGHT' && corners(m) },
      vertexGroup: { def: '', group: true, when: (m) => m.limitMethod === 'VGROUP' }, invertGroup: on(false, { when: (m) => m.limitMethod === 'VGROUP' && m.vertexGroup }),
      profileType: { def: 'SUPERELLIPSE', options: ['SUPERELLIPSE', 'CUSTOM'] }, profile: { def: 0.5, min: 0, max: 1, step: 0.05, when: roundly }, customProfile: { def: null, outline: true, when: (m) => m.profileType === 'CUSTOM' },
      miterOuter: { def: 'SHARP', options: ['SHARP', 'PATCH', 'ARC'], when: sides }, miterInner: { def: 'SHARP', options: ['SHARP', 'ARC'], when: sides }, spread: { def: 0.1, min: 0, step: 0.01, when: (m) => sides(m) && (m.miterInner === 'ARC') },
      vmeshMethod: { def: 'ADJ', options: ['ADJ', 'CUTOFF'] }, useClampOverlap: on(), loopSlide: on(true, { when: sides }), material: { def: -1, min: -1, step: 1, int: true },
      markSeam: on(false, { when: sides }), markSharp: on(false, { when: sides }), hardenNormals: on(false), faceStrengthMode: { def: 'NONE', options: ['NONE', 'NEW', 'AFFECTED', 'ALL'] },
    },
  },
  OCEAN: {
    props: {
      geometryMode: { def: 'GENERATE', options: ['GENERATE', 'DISPLACE'] }, repeatX: { def: 1, min: 1, max: 100, step: 1, int: true, when: byTiles }, repeatY: { def: 1, min: 1, max: 100, step: 1, int: true, when: byTiles },
      viewportResolution: { def: 8, min: 1, max: 32, step: 1, int: true }, resolution: { def: 8, min: 1, max: 32, step: 1, int: true }, spatialSize: { def: 50, min: 0.1, step: 1 }, size: real(1, 0.1, { min: 0.001 }), time: real(0, 0.1), speed: real(1, 0.1),
      spectrum: { def: 'PHILLIPS', options: ['PHILLIPS', 'PIERSON_MOSKOWITZ', 'JONSWAP', 'TEXEL_MARSEN_ARSLOE'] }, waveScale: real(1, 0.1), waveScaleMin: real(0.01, 0.01, { min: 0, when: (m) => m.spectrum === 'PHILLIPS' }), choppiness: real(1, 0.1), windSpeed: real(30, 0.5, { min: 0.1 }),
      waveAlignment: unit(0), windAngle: real(0, 5, { when: aligned }), damping: unit(0.5, { when: aligned }), depth: real(200, 1, { min: 0.001 }), fetch: real(120, 1, { min: 0.001, when: fetched }), sharpenPeak: unit(0, { when: fetched }), seed: { def: 0, min: 0, step: 1, int: true },
      useFoam: on(false), foamCoverage: real(0, 0.05, { when: (m) => m.useFoam }), foamLayerName: { def: 'foam', when: (m) => m.useFoam }, foamWhitens: on(true, { when: (m) => m.useFoam }), useSpray: on(false, { when: (m) => m.useFoam }), sprayLayerName: { def: 'spray', when: (m) => m.useFoam && m.useSpray }, invertSpray: on(false, { when: (m) => m.useFoam && m.useSpray }),
    },
    renew: (m) => { const side = Math.max(1, Math.min(32, Math.round(Math.sqrt(m.resolution ?? 64)))); Object.assign(m, { viewportResolution: side, resolution: side, spatialSize: m.size ?? 50, size: 1, sharpenPeak: Math.min(1, Math.max(0, ((m.sharpenPeak ?? 3.3) - 1) / 2.3)) }); },
  },
  REMESH: {
    drop: ['smooth'],
    props: {
      voxelSize: { def: 0.1, min: 0.0001, step: 0.01, when: byVoxel }, adaptivity: real(0, 0.05, { min: 0, max: 1, when: byVoxel }), octreeDepth: { def: 4, min: 1, max: 8, step: 1, int: true, when: (m) => !byVoxel(m) }, scale: real(0.9, 0.05, { min: 0.01, max: 0.99, when: (m) => !byVoxel(m) }),
      sharpness: { def: 1, min: 0, step: 0.05, when: (m) => m.mode === 'SHARP' }, removeDisconnected: on(true, { when: (m) => !byVoxel(m) }), threshold: unit(1, { when: (m) => !byVoxel(m) && m.removeDisconnected }), useSmoothShade: on(),
    },
    renew: (m) => { m.useSmoothShade = m.mode === 'VOXEL' ? m.smooth !== false : m.mode === 'SMOOTH'; },
  },
  DECIMATE: {
    props: {
      mode: { def: 'COLLAPSE', options: ['COLLAPSE', 'UNSUBDIV', 'PLANAR'] }, ratio: unit(0.5, { when: (m) => m.mode === 'COLLAPSE' }), triangulate: on(false, { when: (m) => m.mode === 'COLLAPSE' }), symmetry: on(false, { when: (m) => m.mode === 'COLLAPSE' }), symmetryAxis: { def: 'X', options: ['X', 'Y', 'Z'], when: (m) => m.mode === 'COLLAPSE' && m.symmetry },
      vertexGroup: { def: '', group: true, when: (m) => m.mode === 'COLLAPSE' }, invertGroup: on(false, { when: (m) => m.mode === 'COLLAPSE' && m.vertexGroup }), groupFactor: real(1, 0.1, { min: 0, max: 1000, when: (m) => m.mode === 'COLLAPSE' && m.vertexGroup }),
      iterations: { def: 1, min: 0, max: 100, step: 1, int: true, when: (m) => m.mode === 'UNSUBDIV' }, angle: { def: 5, min: 0, max: 180, step: 1, when: (m) => m.mode === 'PLANAR' }, boundaries: on(false, { when: (m) => m.mode === 'PLANAR' }),
      ...Object.fromEntries(['Normal', 'Material', 'Seam', 'Sharp', 'Uv'].map((k) => [`delimit${k}`, on(false, { when: (m) => m.mode === 'PLANAR' })])),
    },
  },
  SMOOTH: { props: { ...XYZ } },
  SIMPLE_DEFORM: {
    props: {
      angle: { def: 45, step: 5, when: (m) => m.mode === 'TWIST' || m.mode === 'BEND' }, factor: { def: 0.5, step: 0.05, when: (m) => m.mode === 'TAPER' || m.mode === 'STRETCH' },
      origin: ANY, limitStart: unit(0), limitEnd: unit(1),
      lockX: on(false, { when: (m) => m.mode !== 'BEND' && m.axis !== 'X' }), lockY: on(false, { when: (m) => m.mode !== 'BEND' && m.axis !== 'Y' }), lockZ: on(false, { when: (m) => m.mode !== 'BEND' && m.axis !== 'Z' }),
    },
  },
  CAST: { props: { castType: { def: 'SPHERE', options: ['SPHERE', 'CYLINDER', 'CUBOID'] }, ...XYZ, size: real(0, 0.1, { min: 0, when: (m) => !m.sizeFromRadius }), sizeFromRadius: on(), object: ANY, useTransform: on(false, { when: (m) => m.object != null }) } },
  DISPLACE: {
    drop: ['scale'],
    props: {
      direction: { def: 'NORMAL', options: ['X', 'Y', 'Z', 'NORMAL', 'CUSTOM_NORMAL', 'RGB_TO_XYZ'] }, space: { def: 'LOCAL', options: ['LOCAL', 'GLOBAL'], when: (m) => !/NORMAL/.test(m.direction) },
      pattern: { def: 'NOISE', options: ['NONE', 'NOISE'], when: (m) => !m.texture }, scale: { def: 2, min: 0.01, step: 0.1, when: (m) => !m.texture && m.pattern === 'NOISE' }, ...textured(),
    },
  },
  WAVE: {
    props: {
      narrowness: real(1.5, 0.1, { min: 0 }), ...{ useX: on(), useY: on() }, useCyclic: on(), useNormal: on(false), useNormalX: on(true, { when: (m) => m.useNormal }), useNormalY: on(true, { when: (m) => m.useNormal }), useNormalZ: on(true, { when: (m) => m.useNormal }),
      timeOffset: real(0, 1), lifetime: real(0, 1, { min: 0 }), dampingTime: real(10, 1, { min: 0 }), falloffRadius: real(0, 0.1, { min: 0 }),
      startPositionX: real(0, 0.1, { when: (m) => m.startPositionObject == null }), startPositionY: real(0, 0.1, { when: (m) => m.startPositionObject == null }), startPositionObject: ANY, ...textured(),
    },
  },
  SHRINKWRAP: {
    drop: ['axis'],
    props: {
      mode: { def: 'NEAREST_SURFACE', options: ['NEAREST_SURFACE', 'NEAREST_VERTEX', 'PROJECT', 'TARGET_PROJECT'] }, wrapMode: { def: 'ON_SURFACE', options: ['ON_SURFACE', 'INSIDE', 'OUTSIDE', 'OUTSIDE_SURFACE', 'ABOVE_SURFACE'], when: (m) => m.mode !== 'NEAREST_VERTEX' },
      projectX: on(false, { when: projects }), projectY: on(false, { when: projects }), projectZ: on(false, { when: projects }), positive: on(true, { when: projects }), negative: on(false, { when: projects }),
      projectLimit: real(0, 0.1, { min: 0, when: projects }), subsurfLevels: { def: 0, min: 0, max: 6, step: 1, int: true, when: projects }, cullFace: { def: 'OFF', options: ['OFF', 'FRONT', 'BACK'], when: projects },
      invertCull: on(false, { when: (m) => projects(m) && m.negative && m.cullFace !== 'OFF' }), auxiliaryTarget: { def: null, object: 'MESH', when: projects },
    },
  },
  VERTEX_WEIGHT_EDIT: { props: { ...weightFalloff, normalize: on(false), ...masked } },
  VERTEX_WEIGHT_MIX: { drop: ['mixFactor'], props: { invertA: on(false), invertB: on(false), normalize: on(false), ...masked } },
  VERTEX_WEIGHT_PROXIMITY: { props: { byVertex: on(false, { when: byGeometry }), byEdge: on(false, { when: byGeometry }), byFace: on(true, { when: byGeometry }), ...weightFalloff, normalize: on(false), ...masked } },
  ARMATURE: { props: { useVertexGroups: on(), useBoneEnvelopes: on(false), useDeformPreserveVolume: on(false), useMultiModifier: on(false) } },
  LATTICE: { props: { strength: real(1, 0.05) } },
  CURVE: { props: {} },
  LAPLACIANSMOOTH: { props: { normalized: on() } },
  CORRECTIVE_SMOOTH: { props: { scale: real(1, 0.05), smoothType: { def: 'SIMPLE', options: ['SIMPLE', 'LENGTH_WEIGHTED'] } } },
  WARP: { props: { falloffType: { def: 'SMOOTH', options: ['NONE', 'CURVE', 'LINEAR', 'SMOOTH', 'SPHERE', 'ROOT', 'SHARP', 'CONSTANT', 'INVERSE_SQUARE'] }, radius: real(1, 0.1, { min: 0, when: (m) => m.falloffType !== 'NONE' }), ...falloffCurve(), volumePreserve: on(false), boneFrom: { def: '', bone: 'objectFrom', rig: true }, boneTo: { def: '', bone: 'objectTo', rig: true }, ...textured() } },
  UV_PROJECT: {
    props: {
      uvLayer: { def: '' }, projectors: { def: 1, min: 1, max: 10, step: 1, int: true }, object: ANY, ...Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`object${i + 2}`, { ...ANY, when: (m) => m.projectors > i + 1 }])),
    },
  },
  UV_WARP: { props: { uvLayer: { def: '' }, axisU: { def: 'X', options: ['X', 'Y', 'Z'] }, axisV: { def: 'Y', options: ['X', 'Y', 'Z'] }, boneFrom: { def: '', bone: 'objectFrom', rig: true }, boneTo: { def: '', bone: 'objectTo', rig: true }, ...GROUP } },
  WEIGHTED_NORMAL: { props: { ...GROUP } },
  NORMAL_EDIT: { props: { offsetX: real(0), offsetY: real(0), offsetZ: real(0), keepWinding: on(false), mixLimit: { def: 180, min: 0, max: 180, step: 1 }, parallel: on(false, { when: (m) => m.mode === 'DIRECTIONAL' }), ...GROUP } },
  DATA_TRANSFER: {
    props: {
      useObjectTransform: on(), vertexGroups: on(), bevelVertexWeights: on(false), vertexColors: on(false), sharpEdges: on(false), seams: on(false), creases: on(false), bevelEdgeWeights: on(false), freestyleEdges: on(false), normals: on(false), colors: on(false), uvs: on(false), smoothFaces: on(false), freestyleFaces: on(false),
      vertMapping: { def: 'POLYINTERP_NEAREST', options: MAPPINGS.VERT, when: carries('VERT') }, edgeMapping: { def: 'NEAREST', options: MAPPINGS.EDGE, when: carries('EDGE') }, cornerMapping: { def: 'POLYINTERP_NEAREST', options: MAPPINGS.CORNER, when: carries('CORNER') }, faceMapping: { def: 'NEAREST', options: MAPPINGS.FACE, when: carries('FACE') },
      createLayers: on(), groupsFrom: { def: 'ALL', options: ['ACTIVE', 'ALL', 'NAMED', 'BONE_SELECT', 'BONE_DEFORM'], when: (m) => m.vertexGroups }, sourceGroup: { def: '', when: (m) => m.vertexGroups && m.groupsFrom === 'NAMED' }, groupsTo: { def: 'NAME', options: ['ACTIVE', 'NAME', 'INDEX'], when: (m) => m.vertexGroups },
      layersFrom: { def: 'ALL', options: ['ACTIVE', 'ALL', 'NAMED'], when: layered }, sourceLayer: { def: '', when: (m) => layered(m) && m.layersFrom === 'NAMED' }, layersTo: { def: 'NAME', options: ['ACTIVE', 'NAME', 'INDEX'], when: layered },
      useMaxDistance: on(false), maxDistance: real(1, 0.1, { min: 0, when: (m) => m.useMaxDistance }), rayRadius: real(0, 0.05, { min: 0, max: 1 }), islandsPrecision: real(0.1, 0.01, { min: 0, max: 10, when: (m) => m.uvs }), mixMode: { def: 'REPLACE', options: MIXES }, mixFactor: unit(), ...GROUP,
    },
    renew: (m) => { m.useMaxDistance = m.maxDistance > 0; m.maxDistance ||= 1; m.vertexColors = Boolean(m.colors); },
  },
  EXPLODE: {
    props: {
      showUnborn: on(), showAlive: on(), showDead: on(), useSize: on(false), edgeCut: on(false), particleUv: { def: '' }, ...GROUP, protect: unit(0, { when: (m) => m.vertexGroup }),
    },
  },
  PARTICLE_INSTANCE: {
    props: {
      useNormal: on(), useChildren: on(false), useSize: on(false), showUnborn: on(false), showAlive: on(), showDead: on(false), amountOffset: unit(0, { when: (m) => m.amount < 1 }), space: { def: 'AT_PARTICLES', options: ['AT_PARTICLES', 'WORLD', 'LOCAL'] }, axis: { def: 'Z', options: ['X', 'Y', 'Z'] },
      trackAxis: { def: 'POS_Y', options: ['POS_X', 'POS_Y', 'POS_Z', 'NEG_X', 'NEG_Y', 'NEG_Z'] }, usePath: on(false), preserveShape: on(false, { when: alongPath }), position: unit(1, { when: alongPath }), randomPosition: unit(0, { when: alongPath }), rotation: unit(0, { when: alongPath }), randomRotation: unit(0, { when: alongPath }),
      indexLayer: { def: '' }, valueLayer: { def: '' },
    },
  },
  HOOK: {
    props: {
      bone: { def: '', bone: 'object', rig: true }, falloffType: { def: 'SMOOTH', options: ['NONE', 'CURVE', 'LINEAR', 'SMOOTH', 'SPHERE', 'ROOT', 'SHARP', 'CONSTANT', 'INVERSE_SQUARE'] }, radius: real(0, 0.1, { min: 0, when: (m) => m.falloffType !== 'NONE' }), ...falloffCurve(),
      falloffUniform: on(false), centerX: real(0), centerY: real(0), centerZ: real(0),
    },
  },
};

/** Gives the table of modifiers these settings; `old` keeps the first ones. */
export function fuller(table) {
  for (const [type, { props, drop = [], renew }] of Object.entries(FULLER)) {
    const spec = table[type];
    const kept = Object.fromEntries(Object.entries(spec.props).filter(([k]) => !drop.includes(k)));
    table[type] = { ...spec, old: spec.props, renew, props: { ...kept, ...props } };
  }
}
export const isOldModifier = (mod) => Boolean(FULLER[mod.type]) && !mod.full;
