// The kinds of data one mesh can take over from another, and the ways places of one are found on the other.
export const DATA_TYPES = {
  VGROUP_WEIGHTS: 'VERT', BEVEL_WEIGHT_VERT: 'VERT', COLOR_VERTEX: 'VERT', SHARP_EDGE: 'EDGE', SEAM: 'EDGE', CREASE: 'EDGE', BEVEL_WEIGHT_EDGE: 'EDGE', FREESTYLE_EDGE: 'EDGE',
  CUSTOM_NORMAL: 'CORNER', COLOR_CORNER: 'CORNER', UV: 'CORNER', SMOOTH: 'FACE', FREESTYLE_FACE: 'FACE',
};
export const MAPPINGS = {
  VERT: ['TOPOLOGY', 'NEAREST', 'EDGE_NEAREST', 'EDGEINTERP_NEAREST', 'POLY_NEAREST', 'POLYINTERP_NEAREST', 'POLYINTERP_VNORPROJ'], EDGE: ['TOPOLOGY', 'VERT_NEAREST', 'NEAREST', 'POLY_NEAREST', 'EDGEINTERP_VNORPROJ'],
  CORNER: ['TOPOLOGY', 'NEAREST_NORMAL', 'NEAREST_POLYNOR', 'NEAREST_POLY', 'POLYINTERP_NEAREST', 'POLYINTERP_LNORPROJ'], FACE: ['TOPOLOGY', 'NEAREST', 'NORMAL', 'POLYINTERP_PNORPROJ'],
};
export const MIXES = ['REPLACE', 'ABOVE_THRESHOLD', 'BELOW_THRESHOLD', 'MIX', 'ADD', 'SUB', 'MUL'];

/** The kinds of data a transfer takes over, each with the switch for it. */
export const TRANSFER_TYPES = {
  vertexGroups: 'VGROUP_WEIGHTS', bevelVertexWeights: 'BEVEL_WEIGHT_VERT', vertexColors: 'COLOR_VERTEX', sharpEdges: 'SHARP_EDGE', seams: 'SEAM', creases: 'CREASE', bevelEdgeWeights: 'BEVEL_WEIGHT_EDGE',
  freestyleEdges: 'FREESTYLE_EDGE', normals: 'CUSTOM_NORMAL', colors: 'COLOR_CORNER', uvs: 'UV', smoothFaces: 'SMOOTH', freestyleFaces: 'FREESTYLE_FACE',
};
export const transferTypes = (mod) => Object.keys(TRANSFER_TYPES).filter((k) => mod[k]).map((k) => TRANSFER_TYPES[k]);
