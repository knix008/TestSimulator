// What line art can be told: the settings of the modifier, and of the objects, collections and materials it looks at.

/** How an object takes part, and what a collection may say for the objects in it. */
export const LINE_ART_USAGE = ['INHERIT', 'INCLUDE', 'OCCLUSION_ONLY', 'EXCLUDE', 'INTERSECTION_ONLY', 'NO_INTERSECTION', 'FORCE_INTERSECTION'];

const num = (on) => ({ def: on });
const only = (key, value) => (m) => m[key] === value;

/** The settings of the modifier, in the form the drawing's modifier table uses. */
export const LINE_ART_PROPS = {
  sourceType: { def: 'COLLECTION', options: ['COLLECTION', 'OBJECT', 'SCENE'] },
  sourceCollection: { def: null, collection: true, when: only('sourceType', 'COLLECTION') },
  invertCollection: { def: false, when: only('sourceType', 'COLLECTION') },
  sourceObject: { def: null, object: true, when: only('sourceType', 'OBJECT') },
  contour: num(true), silhouette: { def: 'NONE', options: ['NONE', 'GROUP', 'INDIVIDUAL'], when: (m) => m.contour }, invertSilhouette: { def: false, when: (m) => m.contour && m.silhouette !== 'NONE' },
  crease: num(true), creaseAngle: { def: 140, min: 0, max: 180, step: 5, when: (m) => m.crease }, creaseOnSmooth: { def: false, when: (m) => m.crease }, creaseOnSharp: { def: true, when: (m) => m.crease },
  intersection: num(true), material: num(false), edgeMark: num(true), loose: num(true), looseAsContour: num(false), overlapTypes: num(false),
  lightObject: { def: null, object: 'LIGHT' }, lightContour: { def: false, when: (m) => m.lightObject }, shadow: { def: false, when: (m) => m.lightObject },
  shadowRegion: { def: 'NONE', options: ['NONE', 'ILLUMINATED', 'SHADED', 'ILLUMINATED_ENCLOSED'], when: (m) => m.lightObject },
  shadowNear: { def: 0.1, min: 0, step: 0.1, when: (m) => m.lightObject }, shadowFar: { def: 200, min: 0, step: 10, when: (m) => m.lightObject }, shadowSize: { def: 200, min: 0, step: 10, when: (m) => m.lightObject },
  instances: num(true), clipBoundaries: num(true), overlappingEdges: num(false), backFaceCulling: num(false),
  customCamera: num(false), camera: { def: null, object: 'CAMERA', when: (m) => m.customCamera }, overscan: { def: 0.1, min: 0, max: 0.5, step: 0.05 }, trimToImage: num(false),
  occlusionRange: num(false), levelStart: { def: 0, min: 0, max: 128, int: true, step: 1 }, levelEnd: { def: 0, min: 0, max: 128, int: true, step: 1, when: (m) => m.occlusionRange },
  materialMask: num(false), materialMaskBits: { def: Array(8).fill(false), bits: 8, when: (m) => m.materialMask }, materialMaskMatch: { def: false, when: (m) => m.materialMask },
  intersectionMaskBits: { def: Array(8).fill(false), bits: 8, when: (m) => m.intersection }, intersectionMaskMatch: { def: false, when: (m) => m.intersection },
  faceMark: num(false), faceMarkInvert: { def: false, when: (m) => m.faceMark }, faceMarkBoundaries: { def: false, when: (m) => m.faceMark }, faceMarkKeepContour: { def: true, when: (m) => m.faceMark },
  chainIntersections: num(false), chainAll: num(false), chainLoose: num(false), chainGeometry: num(false),
  chainThreshold: { def: 0.001, min: 0, max: 0.3, step: 0.001 }, smoothTolerance: { def: 0, min: 0, max: 30, step: 0.1 }, splitAngle: { def: 0, min: 0, max: 180, step: 5 },
  width: { def: 2, min: 0, step: 0.1 }, strength: { def: 1, min: 0, max: 1, step: 0.05 },
  depthOffset: { def: 0.05, step: 0.01 }, offsetToCustomCamera: { def: false, when: (m) => m.customCamera },
  sourceGroup: { def: '' }, invertSourceGroup: { def: false, when: (m) => m.sourceGroup }, matchGroupNames: { def: true, when: (m) => m.sourceGroup }, outputGroup: { def: '', when: (m) => m.sourceGroup && !m.matchGroupNames },
};
