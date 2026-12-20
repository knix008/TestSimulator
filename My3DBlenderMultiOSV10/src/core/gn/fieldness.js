// What each socket of a geometry tree can carry: one value, a field, or either. The editor draws a socket by it — a circle for one
// value, a diamond for a field, a diamond with a dot for what can be one — and so shows before a run where a field would be refused.
import { tools } from './eval.js';
import { typeOf } from './sockets.js';

/** Types that are never fields. */
const PLAIN = new Set(['GEOMETRY', 'STRING', 'OBJECT', 'COLLECTION', 'MATERIAL', 'IMAGE', 'TEXTURE', 'BUNDLE', 'CLOSURE', 'SHADER']);
/** Sockets that differ from the rule (inputs take either; an output is a field when an input is one), by node: inputs that take one
 *  value only, inputs that are a field with nothing wired in, outputs that are one value always, outputs that are a field always. */
export const FIELDNESS = {
  FunctionNodeFindInString: ['', '', 'First Found|Count', ''],
  FunctionNodeInputBool: ['', '', 'Boolean', ''],
  FunctionNodeInputColor: ['', '', 'Color', ''],
  FunctionNodeInputInt: ['', '', 'Integer', ''],
  FunctionNodeInputRotation: ['', '', 'Rotation', ''],
  FunctionNodeInputVector: ['', '', 'Vector', ''],
  FunctionNodeMatchString: ['', '', 'Result', ''],
  FunctionNodeRandomValue: ['', 'ID', '', 'Value'],
  FunctionNodeSliceString: ['Position|Length', '', '', ''],
  FunctionNodeStringLength: ['', '', 'Length', ''],
  FunctionNodeValueToString: ['Value|Decimals', '', '', ''],
  GeometryNodeAccumulateField: ['', '', '', 'Leading|Trailing|Total'],
  GeometryNodeAttributeDomainSize: ['', '', 'Point Count|Edge Count|Face Count|Face Corner Count|Spline Count|Instance Count|Layer Count', ''],
  GeometryNodeAttributeStatistic: ['', '', 'Mean|Median|Sum|Min|Max|Range|Standard Deviation|Variance', ''],
  GeometryNodeBlurAttribute: ['Iterations', '', '', ''],
  GeometryNodeBoundBox: ['Use Radius', '', 'Min|Max', ''],
  GeometryNodeCameraInfo: ['', '', 'Projection Matrix|Focal Length|Sensor|Shift|Clip Start|Clip End|Focus Distance|Is Orthographic|Orthographic Scale', ''],
  GeometryNodeCollectionInfo: ['Separate Children|Reset Children', '', '', ''],
  GeometryNodeCornersOfEdge: ['', 'Edge Index', '', 'Corner Index|Total'],
  GeometryNodeCornersOfFace: ['', 'Face Index', '', 'Corner Index|Total'],
  GeometryNodeCornersOfVertex: ['', 'Vertex Index', '', 'Corner Index|Total'],
  GeometryNodeCurveArc: ['Resolution|Radius|Start Angle|Sweep Angle|Connect Center|Invert Arc|Start|Middle|End|Offset Angle', '', 'Center|Normal|Radius', ''],
  GeometryNodeCurveEndpointSelection: ['', '', '', 'Selection'],
  GeometryNodeCurveHandleTypeSelection: ['', '', '', 'Selection'],
  GeometryNodeCurveLength: ['', '', 'Length', ''],
  GeometryNodeCurveOfPoint: ['', 'Point Index', '', 'Curve Index|Index in Curve'],
  GeometryNodeCurvePrimitiveBezierSegment: ['Resolution|Start|Start Handle|End Handle|End', '', '', ''],
  GeometryNodeCurvePrimitiveCircle: ['Resolution|Radius|Point 1|Point 2|Point 3', '', 'Center', ''],
  GeometryNodeCurvePrimitiveLine: ['Start|End|Direction|Length', '', '', ''],
  GeometryNodeCurvePrimitiveQuadrilateral: ['Width|Height|Offset|Bottom Width|Top Width|Bottom Height|Top Height|Point 1|Point 2|Point 3|Point 4', '', '', ''],
  GeometryNodeCurveQuadraticBezier: ['Resolution|Start|Middle|End', '', '', ''],
  GeometryNodeCurveSpiral: ['Resolution|Rotations|Start Radius|End Radius|Height|Reverse', '', '', ''],
  GeometryNodeCurveStar: ['Points|Inner Radius|Outer Radius|Twist', '', '', 'Outer Points'],
  GeometryNodeCurveToMesh: ['Fill Caps', '', '', ''],
  GeometryNodeCurveToPoints: ['', '', '', 'Tangent|Normal|Rotation'],
  GeometryNodeCurvesToGreasePencil: ['Instances as Layers', '', '', ''],
  GeometryNodeDistributePointsInGrid: ['Grid|Density|Seed|Spacing|Threshold', '', '', ''],
  GeometryNodeDistributePointsInVolume: ['Density|Seed|Spacing|Threshold', '', '', ''],
  GeometryNodeDistributePointsOnFaces: ['Seed|Distance Min|Density Max', '', '', 'Normal|Rotation'],
  GeometryNodeDualMesh: ['Keep Boundaries', '', '', ''],
  GeometryNodeDuplicateElements: ['', '', '', 'Duplicate Index'],
  GeometryNodeEdgePathsToSelection: ['', '', '', 'Selection'],
  GeometryNodeEdgesOfCorner: ['', 'Corner Index', '', 'Next Edge Index|Previous Edge Index'],
  GeometryNodeEdgesOfVertex: ['', 'Vertex Index', '', 'Edge Index|Total'],
  GeometryNodeExtrudeMesh: ['Individual', 'Offset', '', 'Top|Side'],
  GeometryNodeFaceOfCorner: ['', 'Corner Index', '', 'Face Index|Index in Face'],
  GeometryNodeFieldAtIndex: ['', '', '', 'Value'],
  GeometryNodeFieldAverage: ['', '', '', 'Mean|Median'],
  GeometryNodeFieldMinAndMax: ['', '', '', 'Min|Max'],
  GeometryNodeFieldOnDomain: ['', '', '', 'Value'],
  GeometryNodeFieldVariance: ['', '', '', 'Standard Deviation|Variance'],
  GeometryNodeFilletCurve: ['Limit Radius', '', '', ''],
  GeometryNodeForeachGeometryElementInput: ['', '', 'Index', ''],
  GeometryNodeGetNamedGrid: ['Remove', '', 'Grid', ''],
  GeometryNodeGizmoDial: ['Value|Position|Up|Screen Space|Radius', '', '', ''],
  GeometryNodeGizmoLinear: ['Value|Position|Direction', '', '', ''],
  GeometryNodeGizmoTransform: ['Value|Position|Rotation', '', '', ''],
  GeometryNodeGreasePencilToCurves: ['Layers as Instances', '', '', ''],
  GeometryNodeGridInfo: ['Grid', '', 'Transform|Background Value', ''],
  GeometryNodeGridToMesh: ['Grid|Threshold|Adaptivity', '', '', ''],
  GeometryNodeImageInfo: ['Frame', '', 'Width|Height|Has Alpha|Frame Count|FPS', ''],
  GeometryNodeImageTexture: ['Frame', 'Vector', '', 'Color|Alpha'],
  GeometryNodeIndexOfNearest: ['', 'Position', '', 'Index|Has Neighbor'],
  GeometryNodeInputCurveHandlePositions: ['', '', '', 'Left|Right'],
  GeometryNodeInputCurveTilt: ['', '', '', 'Tilt'],
  GeometryNodeInputEdgeSmooth: ['', '', '', 'Smooth'],
  GeometryNodeInputID: ['', '', '', 'ID'],
  GeometryNodeInputIndex: ['', '', '', 'Index'],
  GeometryNodeInputInstanceBounds: ['Use Radius', '', '', 'Min|Max'],
  GeometryNodeInputInstanceRotation: ['', '', '', 'Rotation'],
  GeometryNodeInputInstanceScale: ['', '', '', 'Scale'],
  GeometryNodeInputMaterialIndex: ['', '', '', 'Material Index'],
  GeometryNodeInputMeshEdgeAngle: ['', '', '', 'Unsigned Angle|Signed Angle'],
  GeometryNodeInputMeshEdgeNeighbors: ['', '', '', 'Face Count'],
  GeometryNodeInputMeshEdgeVertices: ['', '', '', 'Vertex Index 1|Vertex Index 2|Position 1|Position 2'],
  GeometryNodeInputMeshFaceArea: ['', '', '', 'Area'],
  GeometryNodeInputMeshFaceIsPlanar: ['', '', '', 'Planar'],
  GeometryNodeInputMeshFaceNeighbors: ['', '', '', 'Vertex Count|Face Count'],
  GeometryNodeInputMeshIsland: ['', '', '', 'Island Index|Island Count'],
  GeometryNodeInputMeshVertexNeighbors: ['', '', '', 'Vertex Count|Face Count'],
  GeometryNodeInputNamedAttribute: ['', '', '', 'Attribute|Exists'],
  GeometryNodeInputNamedLayerSelection: ['', '', '', 'Selection'],
  GeometryNodeInputNormal: ['', '', '', 'Normal|True Normal'],
  GeometryNodeInputPosition: ['', '', '', 'Position'],
  GeometryNodeInputRadius: ['', '', '', 'Radius'],
  GeometryNodeInputSceneTime: ['', '', 'Seconds|Frame', ''],
  GeometryNodeInputShadeSmooth: ['', '', '', 'Smooth'],
  GeometryNodeInputShortestEdgePaths: ['', '', '', 'Next Vertex Index|Total Cost'],
  GeometryNodeInputSplineCyclic: ['', '', '', 'Cyclic'],
  GeometryNodeInputSplineResolution: ['', '', '', 'Resolution'],
  GeometryNodeInputTangent: ['', '', '', 'Tangent'],
  GeometryNodeInstanceOnPoints: ['', 'Instance Index', '', ''],
  GeometryNodeInstanceTransform: ['', '', '', 'Transform'],
  GeometryNodeInstancesToPoints: ['', 'Position', '', ''],
  GeometryNodeInterpolateCurves: ['Max Neighbors', '', '', 'Closest Index|Closest Weight'],
  GeometryNodeIsViewport: ['', '', 'Is Viewport', ''],
  GeometryNodeMaterialSelection: ['', '', '', 'Selection'],
  GeometryNodeMergeByDistance: ['Distance', '', '', ''],
  GeometryNodeMeshBoolean: ['Self Intersection|Hole Tolerant', '', '', 'Intersecting Edges'],
  GeometryNodeMeshCircle: ['Vertices|Radius', '', '', ''],
  GeometryNodeMeshCone: ['Vertices|Side Segments|Fill Segments|Radius Top|Radius Bottom|Depth', '', '', 'Top|Bottom|Side|UV Map'],
  GeometryNodeMeshCube: ['Size|Vertices X|Vertices Y|Vertices Z', '', '', 'UV Map'],
  GeometryNodeMeshCylinder: ['Vertices|Side Segments|Fill Segments|Radius|Depth', '', '', 'Top|Side|Bottom|UV Map'],
  GeometryNodeMeshFaceSetBoundaries: ['', '', '', 'Boundary Edges'],
  GeometryNodeMeshGrid: ['Size X|Size Y|Vertices X|Vertices Y', '', '', 'UV Map'],
  GeometryNodeMeshIcoSphere: ['Radius|Subdivisions', '', '', 'UV Map'],
  GeometryNodeMeshLine: ['Count|Start Location|Offset|Resolution', '', '', ''],
  GeometryNodeMeshToDensityGrid: ['Density|Voxel Size|Gradient Width', '', 'Density Grid', ''],
  GeometryNodeMeshToPoints: ['', 'Position', '', ''],
  GeometryNodeMeshToSDFGrid: ['Voxel Size|Band Width', '', 'SDF Grid', ''],
  GeometryNodeMeshToVolume: ['Density|Voxel Amount|Interior Band Width|Voxel Size', '', '', ''],
  GeometryNodeMeshUVSphere: ['Segments|Rings|Radius', '', '', 'UV Map'],
  GeometryNodeObjectInfo: ['As Instance', '', 'Transform|Location|Rotation|Scale', ''],
  GeometryNodeOffsetCornerInFace: ['', 'Corner Index', '', 'Corner Index'],
  GeometryNodeOffsetPointInCurve: ['', 'Point Index', '', 'Is Valid Offset|Point Index'],
  GeometryNodePoints: ['Count', '', '', ''],
  GeometryNodePointsOfCurve: ['', 'Curve Index', '', 'Point Index|Total'],
  GeometryNodePointsToSDFGrid: ['Voxel Size', '', 'SDF Grid', ''],
  GeometryNodePointsToVolume: ['Density|Voxel Amount|Voxel Size', '', '', ''],
  GeometryNodeProximity: ['', 'Sample Position', '', 'Position|Distance|Is Valid'],
  GeometryNodeRaycast: ['', 'Source Position', '', 'Is Hit|Hit Position|Hit Normal|Hit Distance|Attribute'],
  GeometryNodeRepeatInput: ['Iterations', '', 'Iteration', ''],
  GeometryNodeSDFGridBoolean: ['Grid 1|Grid 2|Grid', '', 'Grid', ''],
  GeometryNodeSampleGrid: ['Grid', 'Position', '', 'Value'],
  GeometryNodeSampleGridIndex: ['Grid', '', '', ''],
  GeometryNodeSampleNearest: ['', 'Sample Position', '', 'Index'],
  GeometryNodeSampleNearestSurface: ['', 'Sample Position', '', 'Value|Is Valid'],
  GeometryNodeScaleElements: ['', 'Center', '', ''],
  GeometryNodeSetCurveHandlePositions: ['', 'Position', '', ''],
  GeometryNodeSetID: ['', 'ID', '', ''],
  GeometryNodeSetInstanceTransform: ['', 'Transform', '', ''],
  GeometryNodeSetMeshNormal: ['Remove Custom', 'Custom Normal', '', ''],
  GeometryNodeSetPosition: ['', 'Position', '', ''],
  GeometryNodeSimulationInput: ['', '', 'Delta Time', ''],
  GeometryNodeSimulationOutput: ['Skip', '', '', ''],
  GeometryNodeSplineLength: ['', '', '', 'Length|Point Count'],
  GeometryNodeSplineParameter: ['', '', '', 'Factor|Length|Index'],
  GeometryNodeSplitToInstances: ['', '', '', 'Group ID'],
  GeometryNodeStoreNamedGrid: ['Grid', '', '', ''],
  GeometryNodeStringToCurves: ['Size|Character Spacing|Word Spacing|Line Spacing|Text Box Width|Text Box Height', '', '', 'Line|Pivot Point'],
  GeometryNodeSubdivideMesh: ['Level', '', '', ''],
  GeometryNodeSubdivisionSurface: ['Level|Limit Surface', '', '', ''],
  GeometryNodeTool3DCursor: ['', '', 'Location|Rotation', ''],
  GeometryNodeToolActiveElement: ['', '', 'Index|Exists', ''],
  GeometryNodeToolFaceSet: ['', '', '', 'Face Set|Exists'],
  GeometryNodeToolMousePosition: ['', '', 'Mouse X|Mouse Y|Region Width|Region Height', ''],
  GeometryNodeToolSelection: ['', '', '', 'Boolean|Float'],
  GeometryNodeTransform: ['Translation|Rotation|Scale|Transform', '', '', ''],
  GeometryNodeUVPackIslands: ['Margin|Rotate', '', '', 'UV'],
  GeometryNodeUVUnwrap: ['Margin|Fill Holes', '', '', 'UV'],
  GeometryNodeVertexOfCorner: ['', 'Corner Index', '', 'Vertex Index'],
  GeometryNodeViewportTransform: ['', '', 'Projection|View|Is Orthographic', ''],
  GeometryNodeVolumeCube: ['Background|Min|Max|Resolution X|Resolution Y|Resolution Z', '', '', ''],
  GeometryNodeVolumeToMesh: ['Threshold|Adaptivity|Voxel Amount|Voxel Size', '', '', ''],
  GeometryNodeWarning: ['Show', '', 'Show', ''],
  ShaderNodeTexBrick: ['', 'Vector', '', 'Color|Fac'],
  ShaderNodeTexChecker: ['', 'Vector', '', 'Color|Fac'],
  ShaderNodeTexGabor: ['', 'Vector', '', 'Value|Phase|Intensity'],
  ShaderNodeTexGradient: ['', 'Vector', '', 'Color|Fac'],
  ShaderNodeTexMagic: ['', 'Vector', '', 'Color|Fac'],
  ShaderNodeTexNoise: ['', 'Vector', '', ''],
  ShaderNodeTexVoronoi: ['', 'Vector', '', 'Position|Radius'],
  ShaderNodeTexWave: ['', 'Vector', '', 'Color|Fac'],
  ShaderNodeTexWhiteNoise: ['', 'Vector', '', ''],
  ShaderNodeValue: ['', '', 'Value', ''],
};
const G = 'GeometryNode';
const SWITCHES = { [`${G}Switch`]: 'input_type', [`${G}IndexSwitch`]: 'data_type', [`${G}MenuSwitch`]: 'data_type' };
/** Nodes that hand items over as they are: one value each. */
const HANDED = new Set([`${G}EvaluateClosure`, `${G}CombineBundle`, `${G}SeparateBundle`, `${G}ClosureInput`, `${G}ClosureOutput`]);
const LISTS = { [`${G}RepeatInput`]: 'repeat_items', [`${G}RepeatOutput`]: 'repeat_items', [`${G}SimulationInput`]: 'state_items', [`${G}SimulationOutput`]: 'state_items', [`${G}Bake`]: 'bake_items' };
const split = new Map();
const rowOf = (bl) => { if (!split.has(bl)) split.set(bl, FIELDNESS[bl]?.map((s) => new Set(s ? s.split('|') : []))); return split.get(bl); };
const bare = (name) => name.replace(/_\d{3}$/, '');

/** How one socket stands to fields: { takes: an input that may be a field, own: a field with nothing wired in (input) or always (output), one: never a field, from: the inputs it follows (all when absent) }. */
function rule(node, socket, dir) {
  if (PLAIN.has(socket.type)) return { one: true };
  const spec = tools.NODE_TYPES[node.type];
  const bl = [spec?.bl].flat().find((b) => b && (FIELDNESS[b] || SWITCHES[b] || HANDED.has(b) || LISTS[b] || b.startsWith(G))) ?? [spec?.bl].flat()[0];
  const name = bare(socket.name); const v = node.values ?? {};
  const listed = (key) => (v[key] ?? []).some((x) => x.name === socket.name);
  if (HANDED.has(bl)) return { one: true };
  if (SWITCHES[bl] && dir === 'in' && PLAIN.has(typeOf(v[SWITCHES[bl]] ?? spec.props?.[SWITCHES[bl]]))) return { one: true };
  if (LISTS[bl] && listed(LISTS[bl])) return { from: [socket.name] };
  if (bl === `${G}CaptureAttribute`) return { own: dir === 'out' };
  if (bl === `${G}ForeachGeometryElementInput` && dir === 'out') return { one: true };
  if (bl === `${G}ForeachGeometryElementOutput`) return dir === 'out' ? { own: true } : { one: listed('main_items') };
  const row = rowOf(bl);
  if (!row) return {};
  return dir === 'in' ? { one: row[0].has(name), own: row[1].has(name) } : { one: row[2].has(name), own: row[3].has(name) };
}

/**
 * The shapes of a tree's sockets. `given(name)` says whether an input of the tree is a field where it is used; inside the editor all that can be are.
 * Gives { shape(id, 'in' | 'out', socket) → 'one' | 'field' | 'either', isField(output name), takes(input name) }.
 */
export function fieldShapes(graph, given = () => true) {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const links = graph.links.filter((l) => !l.muted);
  const key = (id, dir, name) => `${id}|${dir}|${name}`;
  const into = new Map(); const from = new Map();
  for (const l of links) { for (const [m, k] of [[into, key(l.to, 'in', l.in)], [from, key(l.from, 'out', l.out)]]) { if (m.has(k)) m.get(k).push(l); else m.set(k, [l]); } }
  const sets = new Map();
  const sockets = (node) => { if (!sets.has(node.id)) sets.set(node.id, node.type === 'REROUTE' ? { inputs: [{ name: 'Input', type: node.values?.type }], outputs: [{ name: 'Output', type: node.values?.type }] } : tools.nodeSockets(node)); return sets.get(node.id); };
  const find = (node, dir, name) => sockets(node)[dir === 'in' ? 'inputs' : 'outputs'].find((s) => s.name === name);
  const inner = new Map();
  const within = (node, sure) => { const k = `${node.id}|${sure}`; if (!inner.has(k)) inner.set(k, fieldShapes(node.group.graph, sure === 'all' ? () => true : sure === 'none' ? () => false : (name) => field(node.id, 'in', name))); return inner.get(k); };
  const other = (node) => (node.values?.paired_output ? nodes.get(node.values.paired_output) : graph.nodes.find((n) => n.values?.paired_output === node.id));
  const follows = (node, out, r) => sockets(node).inputs.filter((s) => (!r.from || r.from.includes(s.name)) && !rule(node, s, 'in').one);

  // Where only one value will do, so it is for what leads there.
  const only = new Map();
  const single = (id, dir, name) => {
    const k = key(id, dir, name);
    if (only.has(k)) return only.get(k);
    only.set(k, false); // on the way round
    const node = nodes.get(id); const socket = node && find(node, dir, name);
    let out = false;
    if (!socket) out = false;
    else if (node.type === 'GROUP' && dir === 'in') out = PLAIN.has(socket.type) || (node.group?.graph ? !within(node, 'all').takes(name) : false);
    else {
      const r = rule(node, socket, dir);
      if (r.one) out = true;
      else if (dir === 'out') out = !r.own && node.type !== 'GROUP' && node.type !== 'GROUP_INPUT' && (from.get(k) ?? []).some((l) => single(l.to, 'in', l.in));
      else if (node.type !== 'GROUP_OUTPUT') out = sockets(node).outputs.some((s) => { const o = rule(node, s, 'out'); return !o.one && !o.own && (!o.from || o.from.includes(name)) && single(id, 'out', s.name); });
    }
    only.set(k, out);
    return out;
  };
  const known = new Map(); const sure = new Set(); // what is a field stays one, whatever the next round says
  function field(id, dir, name) {
    const k = key(id, dir, name);
    if (sure.has(k)) return true;
    if (known.has(k)) return known.get(k);
    known.set(k, false);
    const node = nodes.get(id); const socket = node && find(node, dir, name);
    let out = false;
    if (socket && !PLAIN.has(socket.type)) {
      const r = rule(node, socket, dir);
      if (dir === 'in') { const l = into.get(k); out = l?.length ? l.some((x) => field(x.from, 'out', x.out)) : Boolean(r.own) && !r.one; }
      else if (r.own) out = true;
      else if (node.type === 'GROUP_INPUT') out = given(name) && !takesOne(name);
      else if (node.type === 'GROUP') out = Boolean(node.group?.graph) && within(node, 'now').isField(name);
      else if (!r.one) { // a field goes on through where one value is asked for: the reference draws it so, and the link is the mistake
        out = follows(node, name, r).some((s) => field(id, 'in', s.name));
        const mate = r.from && LISTS_PAIRED.has(node.type) && other(node);
        if (!out && mate) out = field(mate.id, 'in', name);
      }
    }
    known.set(k, out); if (out) sure.add(k);
    return out;
  }
  /** Whether an input of the tree leads to where only one value will do. */
  const takesOne = (name) => graph.nodes.some((n) => n.type === 'GROUP_INPUT' && (from.get(key(n.id, 'out', name)) ?? []).some((l) => single(l.to, 'in', l.in)));
  const last = graph.nodes.find((n) => n.type === 'GROUP_OUTPUT' && n.values?.active !== false) ?? null;
  // A zone goes round, so what is asked first may be answered too early: go over it until nothing is added.
  if (graph.nodes.some((n) => n.values?.paired_output)) for (let before = -1; before !== sure.size;) { before = sure.size; known.clear(); inner.clear(); for (const n of graph.nodes) { const s = sockets(n); for (const i of s.inputs) field(n.id, 'in', i.name); for (const o of s.outputs) field(n.id, 'out', o.name); } }
  return {
    isField: (name) => Boolean(last) && field(last.id, 'in', name),
    takes: (name) => !takesOne(name),
    shape(id, dir, name) {
      const node = nodes.get(id); const socket = node && find(node, dir, name);
      if (!socket || PLAIN.has(socket.type)) return 'one';
      if (node.type === 'GROUP_INPUT') return takesOne(name) ? 'one' : 'field';
      if (node.type === 'GROUP' && dir === 'out') return field(id, dir, name) ? 'field' : node.group?.graph && within(node, 'all').isField(name) ? 'either' : 'one';
      if (rule(node, socket, dir).one) return 'one';
      if (field(id, dir, name)) return 'field';
      return single(id, dir, name) ? 'one' : 'either';
    },
  };
}
const LISTS_PAIRED = new Set(['REPEAT_INPUT', 'REPEAT_OUTPUT', 'SIM_INPUT', 'SIM_OUTPUT']);
