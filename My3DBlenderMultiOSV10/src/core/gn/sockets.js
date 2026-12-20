// Which sockets and settings a geometry node shows, for the settings it has now. TABLE says what there is; the rules here say
// what of it counts. Items (zone states, captured values, menu entries…) are lists in node.values: [{ name, type, domain }].
import { DATA_TYPES, SOCKET_TYPES, zeroOf } from './types.js';
import { TABLE } from './table.js';

const TYPES = { F: 'VALUE', I: 'INT', B: 'BOOLEAN', V: 'VECTOR', C: 'COLOR', R: 'ROTATION', M: 'MATRIX', S: 'STRING', E: 'MENU', O: 'OBJECT', K: 'COLLECTION', A: 'MATERIAL', P: 'IMAGE', G: 'GEOMETRY', U: 'BUNDLE', L: 'CLOSURE' };
/** The socket type behind a setting's data type, as either attributes or sockets name it. */
export const typeOf = (t) => DATA_TYPES[t] ?? SOCKET_TYPES[t] ?? t;

const ATTR = ['FLOAT', 'INT', 'FLOAT_VECTOR', 'FLOAT_COLOR', 'BOOLEAN', 'QUATERNION', 'FLOAT4X4'];
const ANY = ['FLOAT', 'INT', 'BOOLEAN', 'VECTOR', 'RGBA', 'ROTATION', 'MATRIX', 'STRING', 'MENU', 'OBJECT', 'IMAGE', 'GEOMETRY', 'COLLECTION', 'MATERIAL', 'BUNDLE', 'CLOSURE'];
const GRIDS = ['FLOAT', 'INT', 'BOOLEAN', 'VECTOR'];
const G = 'GeometryNode'; const F = 'FunctionNode';
/** The choices of a setting, where the node takes fewer than the table names. */
const CHOICES = {
  data_type: { [`${G}Switch`]: ANY, [`${G}IndexSwitch`]: ANY, [`${G}MenuSwitch`]: ANY, [`${F}Compare`]: ['FLOAT', 'INT', 'VECTOR', 'RGBA', 'STRING'], [`${F}HashValue`]: ['FLOAT', 'INT', 'VECTOR', 'RGBA', 'ROTATION', 'MATRIX', 'STRING'], [`${F}RandomValue`]: ['FLOAT', 'INT', 'FLOAT_VECTOR', 'BOOLEAN'], [`${G}StoreNamedAttribute`]: ['FLOAT', 'INT', 'FLOAT_VECTOR', 'FLOAT_COLOR', 'BYTE_COLOR', 'BOOLEAN', 'FLOAT2', 'INT8', 'QUATERNION', 'FLOAT4X4'], [`${G}AttributeStatistic`]: ['FLOAT', 'FLOAT_VECTOR'], [`${G}GetNamedGrid`]: GRIDS, [`${G}GridInfo`]: GRIDS, [`${G}SampleGrid`]: GRIDS, [`${G}SampleGridIndex`]: GRIDS, [`${G}StoreNamedGrid`]: ['FLOAT', 'INT', 'BOOLEAN', 'VECTOR_FLOAT'] },
  input_type: { [`${G}Switch`]: ANY },
};
export const choicesOf = (bl, key, all) => CHOICES[key]?.[bl] ?? (key === 'data_type' && all.length > 8 ? ATTR : all);

const DOMAIN_OUT = { MESH: ['Point Count', 'Edge Count', 'Face Count', 'Face Corner Count'], POINTCLOUD: ['Point Count'], CURVE: ['Point Count', 'Spline Count'], INSTANCES: ['Instance Count'], GREASEPENCIL: ['Layer Count'] };
const val = (p, name = 'Value') => `${name}:${typeOf(p.data_type)}`;
const items = (p, key, fallback = []) => (p[key] ?? fallback).map((x) => `${x.name}:${typeOf(x.type)}`);
const GEO = [{ name: 'Geometry', type: 'GEOMETRY' }];
const COMPARE_TYPES = { FLOAT: 'VALUE', INT: 'INT', VECTOR: 'VECTOR', RGBA: 'COLOR', STRING: 'STRING' };
const equal = (p) => p.operation === 'EQUAL' || p.operation === 'NOT_EQUAL';
const RECT = { RECTANGLE: ['Width', 'Height'], PARALLELOGRAM: ['Width', 'Height', 'Offset'], TRAPEZOID: ['Height', 'Bottom Width', 'Top Width', 'Offset'], KITE: ['Width', 'Bottom Height', 'Top Height'], POINTS: ['Point 1', 'Point 2', 'Point 3', 'Point 4'] };
const COLORS = { RGB: ['Red', 'Green', 'Blue'], HSV: ['Red', 'Green', 'Blue'], HSL: ['Red', 'Green', 'Blue'] };

// id: (settings) => [inputs, outputs]; null keeps what the table shows. 'Name', 'Name:TYPE', and '+' after it for an input that takes many wires.
const RULES = {
  [`${G}AccumulateField`]: (p) => [[val(p), 'Group ID'], [val(p, 'Leading'), val(p, 'Trailing'), val(p, 'Total')]],
  [`${G}AttributeDomainSize`]: (p) => [null, DOMAIN_OUT[p.component]],
  [`${G}AttributeStatistic`]: (p) => [['Geometry', 'Selection', val(p, 'Attribute')], ['Mean', 'Median', 'Sum', 'Min', 'Max', 'Range', 'Standard Deviation', 'Variance'].map((n) => val(p, n))],
  [`${G}BlurAttribute`]: (p) => [[val(p), 'Iterations', 'Weight'], [val(p)]],
  [`${G}CaptureAttribute`]: (p) => [['Geometry', ...items(p, 'capture_items')], ['Geometry', ...items(p, 'capture_items')]],
  [`${G}Bake`]: (p) => [items(p, 'bake_items', GEO), items(p, 'bake_items', GEO)],
  [`${G}RepeatInput`]: (p) => [['Iterations', ...items(p, 'repeat_items', GEO)], ['Iteration', ...items(p, 'repeat_items', GEO)]],
  [`${G}RepeatOutput`]: (p) => [items(p, 'repeat_items', GEO), items(p, 'repeat_items', GEO)],
  [`${G}SimulationInput`]: (p) => [items(p, 'state_items', GEO), ['Delta Time', ...items(p, 'state_items', GEO)]],
  [`${G}SimulationOutput`]: (p) => [['Skip', ...items(p, 'state_items', GEO)], items(p, 'state_items', GEO)],
  [`${G}ForeachGeometryElementInput`]: (p) => [['Geometry', 'Selection', ...items(p, 'input_items')], ['Index', ...(['POINT', 'EDGE', 'FACE', 'CURVE', 'INSTANCE', 'LAYER'].includes(p.domain) ? ['Element'] : []), ...items(p, 'input_items')]],
  [`${G}ForeachGeometryElementOutput`]: (p) => [[...items(p, 'main_items'), ...items(p, 'generation_items', GEO)], ['Geometry', ...items(p, 'main_items'), ...items(p, 'generation_items', GEO)]],
  [`${G}ClosureInput`]: (p) => [[], items(p, 'input_items')],
  [`${G}ClosureOutput`]: (p) => [items(p, 'output_items'), null],
  [`${G}EvaluateClosure`]: (p) => [['Closure', ...items(p, 'input_items')], items(p, 'output_items')],
  [`${G}CombineBundle`]: (p) => [items(p, 'bundle_items'), null],
  [`${G}SeparateBundle`]: (p) => [['Bundle'], items(p, 'bundle_items')],
  [`${F}FormatString`]: (p) => [['Format', ...items(p, 'format_items')], null],
  [`${G}CollectionInfo`]: (p) => [null, null],
  [`${G}CurveArc`]: (p) => (p.mode === 'POINTS' ? [['Resolution', 'Start', 'Middle', 'End', 'Offset Angle', 'Connect Center', 'Invert Arc'], ['Curve', 'Center', 'Normal', 'Radius']] : [null, null]),
  [`${G}CurvePrimitiveCircle`]: (p) => (p.mode === 'POINTS' ? [['Resolution', 'Point 1', 'Point 2', 'Point 3'], ['Curve', 'Center']] : [null, null]),
  [`${G}CurvePrimitiveLine`]: (p) => [p.mode === 'DIRECTION' ? ['Start', 'Direction', 'Length'] : ['Start', 'End'], null],
  [`${G}CurvePrimitiveQuadrilateral`]: (p) => [RECT[p.mode], null],
  [`${G}CurveToPoints`]: (p) => [['Curve', ...(p.mode === 'COUNT' ? ['Count'] : p.mode === 'LENGTH' ? ['Length'] : [])], null],
  [`${G}ResampleCurve`]: (p) => [['Curve', 'Selection', ...(p.mode === 'COUNT' ? ['Count'] : p.mode === 'LENGTH' ? ['Length'] : [])], null],
  [`${G}DistributePointsInGrid`]: (p) => [['Grid', ...(p.mode === 'DENSITY_GRID' ? ['Spacing', 'Threshold'] : ['Density', 'Seed'])], null],
  [`${G}DistributePointsInVolume`]: (p) => [['Volume', ...(p.mode === 'DENSITY_GRID' ? ['Spacing', 'Threshold'] : ['Density', 'Seed'])], null],
  [`${G}DistributePointsOnFaces`]: (p) => [p.distribute_method === 'POISSON' ? ['Mesh', 'Selection', 'Distance Min', 'Density Max', 'Density Factor', 'Seed'] : ['Mesh', 'Selection', 'Density', 'Seed'], null],
  [`${G}ExtrudeMesh`]: (p) => [['Mesh', 'Selection', 'Offset', 'Offset Scale', ...(p.mode === 'FACES' ? ['Individual'] : [])], null],
  [`${G}FieldAtIndex`]: (p) => [[val(p), 'Index'], [val(p)]],
  [`${G}FieldOnDomain`]: (p) => [[val(p)], [val(p)]],
  [`${G}FieldAverage`]: (p) => [[val(p), 'Group ID'], [val(p, 'Mean'), val(p, 'Median')]],
  [`${G}FieldMinAndMax`]: (p) => [[val(p), 'Group ID'], [val(p, 'Min'), val(p, 'Max')]],
  [`${G}FieldVariance`]: (p) => [[val(p), 'Group ID'], [val(p, 'Standard Deviation'), val(p, 'Variance')]],
  [`${G}FilletCurve`]: (p) => [['Curve', ...(p.mode === 'POLY' ? ['Count'] : []), 'Radius', 'Limit Radius'], null],
  [`${G}GetNamedGrid`]: (p) => [null, ['Volume', val(p, 'Grid')]],
  [`${G}GridInfo`]: (p) => [[val(p, 'Grid')], ['Transform', val(p, 'Background Value')]],
  [`${G}StoreNamedGrid`]: (p) => [['Volume', 'Name', `Grid:${{ INT: 'INT', BOOLEAN: 'BOOLEAN', VECTOR_FLOAT: 'VECTOR' }[p.data_type] ?? 'VALUE'}`], null],
  [`${G}SampleGrid`]: (p) => [[val(p, 'Grid'), 'Position'], [val(p)]],
  [`${G}SampleGridIndex`]: (p) => [[val(p, 'Grid'), 'X', 'Y', 'Z'], [val(p)]],
  [`${G}SDFGridBoolean`]: (p) => [p.operation === 'DIFFERENCE' ? ['Grid 1', 'Grid 2+'] : ['Grid:VALUE+'], null],
  [`${G}IndexSwitch`]: (p) => [['Index', ...(p.index_switch_items ?? [0, 1]).map((_, i) => `${i}:${typeOf(p.data_type)}`)], [val(p, 'Output')]],
  [`${G}MenuSwitch`]: (p) => [['Menu', ...(p.enum_items ?? [{ name: 'A' }, { name: 'B' }]).map((x) => `${x.name}:${typeOf(p.data_type)}`)], [val(p, 'Output')]],
  [`${G}Switch`]: (p) => [['Switch', `False:${typeOf(p.input_type)}`, `True:${typeOf(p.input_type)}`], [`Output:${typeOf(p.input_type)}`]],
  [`${G}InputNamedAttribute`]: (p) => [null, [val(p, 'Attribute'), 'Exists']],
  [`${G}JoinGeometry`]: () => [['Geometry+'], null],
  [`${G}MergeLayers`]: (p) => [['Grease Pencil', 'Selection', ...(p.mode === 'MERGE_BY_ID' ? ['Group ID'] : [])], null],
  [`${G}MeshBoolean`]: (p) => [[...(p.operation === 'DIFFERENCE' ? ['Mesh 1', 'Mesh 2+'] : ['Mesh:GEOMETRY+']), ...(p.solver === 'EXACT' ? ['Self Intersection', 'Hole Tolerant'] : [])], p.solver === 'FLOAT' ? ['Mesh'] : ['Mesh', 'Intersecting Edges']],
  [`${G}MeshCone`]: (p) => [['Vertices', 'Side Segments', ...(p.fill_type === 'NONE' ? [] : ['Fill Segments']), 'Radius Top', 'Radius Bottom', 'Depth'], null],
  [`${G}MeshCylinder`]: (p) => [['Vertices', 'Side Segments', ...(p.fill_type === 'NONE' ? [] : ['Fill Segments']), 'Radius', 'Depth'], null],
  [`${G}MeshLine`]: (p) => [[p.mode === 'END_POINTS' && p.count_mode === 'RESOLUTION' ? 'Resolution' : 'Count', 'Start Location', 'Offset'], null],
  [`${G}MeshToVolume`]: (p) => [['Mesh', 'Density', p.resolution_mode === 'VOXEL_SIZE' ? 'Voxel Size' : 'Voxel Amount', 'Interior Band Width'], null],
  [`${G}PointsToVolume`]: (p) => [['Points', 'Density', p.resolution_mode === 'VOXEL_SIZE' ? 'Voxel Size' : 'Voxel Amount', 'Radius'], null],
  [`${G}VolumeToMesh`]: (p) => [['Volume', ...(p.resolution_mode === 'VOXEL_SIZE' ? ['Voxel Size'] : p.resolution_mode === 'VOXEL_AMOUNT' ? ['Voxel Amount'] : []), 'Threshold', 'Adaptivity'], null],
  [`${G}Raycast`]: (p) => [['Target Geometry', val(p, 'Attribute'), 'Source Position', 'Ray Direction', 'Ray Length'], ['Is Hit', 'Hit Position', 'Hit Normal', 'Hit Distance', val(p, 'Attribute')]],
  [`${G}SampleCurve`]: (p) => [['Curves', val(p), p.mode === 'LENGTH' ? 'Length' : 'Factor', ...(p.use_all_curves ? [] : ['Curve Index'])], [val(p), 'Position', 'Tangent', 'Normal']],
  [`${G}SampleIndex`]: (p) => [['Geometry', val(p), 'Index'], [val(p)]],
  [`${G}SampleNearestSurface`]: (p) => [['Mesh', val(p), 'Group ID', 'Sample Position', 'Sample Group ID'], [val(p), 'Is Valid']],
  [`${G}SampleUVSurface`]: (p) => [['Mesh', val(p), 'UV Map', 'Sample UV'], [val(p), 'Is Valid']],
  [`${G}ScaleElements`]: (p) => [['Geometry', 'Selection', 'Scale', 'Center', ...(p.scale_mode === 'SINGLE_AXIS' ? ['Axis'] : [])], null],
  [`${G}SetCurveNormal`]: (p) => [['Curve', 'Selection', ...(p.mode === 'FREE' ? ['Normal'] : [])], null],
  [`${G}SetMeshNormal`]: (p) => [['Mesh', ...(p.mode === 'SHARPNESS' ? ['Remove Custom', 'Edge Sharpness', 'Face Sharpness'] : ['Custom Normal:VECTOR'])], null],
  [`${G}StoreNamedAttribute`]: (p) => [['Geometry', 'Selection', 'Name', val(p)], null],
  [`${G}StringJoin`]: () => [['Delimiter', 'Strings+'], null],
  [`${G}StringToCurves`]: (p) => [['String', 'Size', 'Character Spacing', 'Word Spacing', 'Line Spacing', 'Text Box Width', ...(p.overflow === 'OVERFLOW' ? [] : ['Text Box Height'])], ['Curve Instances', ...(p.overflow === 'TRUNCATE' ? ['Remainder'] : []), 'Line', 'Pivot Point']],
  [`${G}Transform`]: (p) => [p.mode === 'MATRIX' ? ['Geometry', 'Transform'] : ['Geometry', 'Translation', 'Rotation', 'Scale'], null],
  [`${G}TrimCurve`]: (p) => [['Curve', 'Selection', 'Start', 'End'], null],
  [`${G}Viewer`]: (p) => [['Geometry', val(p)], null],
  [`${F}BitMath`]: (p) => [p.operation === 'NOT' ? ['A'] : /SHIFT|ROTATE/.test(p.operation) ? ['A', 'Shift'] : ['A', 'B'], null],
  [`${F}BooleanMath`]: (p) => [p.operation === 'NOT' ? ['Boolean'] : ['Boolean', 'Boolean'], null],
  [`${F}CombineColor`]: (p) => [[...COLORS[p.mode], 'Alpha'], null],
  [`${F}Compare`]: (p) => { const t = COMPARE_TYPES[p.data_type] ?? 'VALUE'; const v = t === 'VECTOR'; return [[`A:${t}`, `B:${t}`, ...(v && p.mode === 'DOT_PRODUCT' ? ['C'] : []), ...(v && p.mode === 'DIRECTION' ? ['Angle'] : []), ...(equal(p) && t !== 'INT' && t !== 'STRING' ? ['Epsilon'] : [])], null]; },
  [`${F}HashValue`]: (p) => [[val(p), 'Seed'], null],
  [`${F}IntegerMath`]: (p) => [/^(ABSOLUTE|NEGATE|SIGN)$/.test(p.operation) ? ['Value'] : p.operation === 'MULTIPLY_ADD' ? ['Value', 'Value', 'Value'] : ['Value', 'Value'], null],
  [`${F}RandomValue`]: (p) => { const t = typeOf(p.data_type); return [[...(t === 'BOOLEAN' ? ['Probability'] : [`Min:${t}`, `Max:${t}`]), 'ID', 'Seed'], [`Value:${t}`]]; },
  [`${F}RotateEuler`]: (p) => [p.rotation_type === 'AXIS_ANGLE' ? ['Rotation', 'Axis', 'Angle'] : ['Rotation', 'Rotate By'], null],
  [`${F}ValueToString`]: (p) => [[val(p), ...(p.data_type === 'INT' ? [] : ['Decimals'])], null],
};

/** Inputs that, with nothing wired in, stand for something of the place they are asked at. */
export const IMPLICIT = {
  [`${G}SetPosition`]: { Position: 'position' }, [`${G}MeshToPoints`]: { Position: 'position' }, [`${G}InstancesToPoints`]: { Position: 'position' }, [`${G}Proximity`]: { 'Sample Position': 'position' }, [`${G}SampleNearest`]: { 'Sample Position': 'position' }, [`${G}SampleNearestSurface`]: { 'Sample Position': 'position' }, [`${G}Raycast`]: { 'Source Position': 'position' }, [`${G}IndexOfNearest`]: { Position: 'position' }, [`${G}SampleGrid`]: { Position: 'position' }, [`${G}SampleUVSurface`]: {},
  [`${G}VolumeCube`]: {}, [`${G}ImageTexture`]: { Vector: 'position' }, [`${G}SetID`]: { ID: 'index' }, [`${F}RandomValue`]: { ID: 'id' }, [`${G}ScaleElements`]: { Center: 'position' }, [`${G}ExtrudeMesh`]: { Offset: 'normal' },
  [`${G}CornersOfEdge`]: { 'Edge Index': 'index' }, [`${G}CornersOfFace`]: { 'Face Index': 'index' }, [`${G}CornersOfVertex`]: { 'Vertex Index': 'index' }, [`${G}EdgesOfCorner`]: { 'Corner Index': 'index' }, [`${G}EdgesOfVertex`]: { 'Vertex Index': 'index' }, [`${G}FaceOfCorner`]: { 'Corner Index': 'index' }, [`${G}OffsetCornerInFace`]: { 'Corner Index': 'index' }, [`${G}VertexOfCorner`]: { 'Corner Index': 'index' }, [`${G}CurveOfPoint`]: { 'Point Index': 'index' }, [`${G}OffsetPointInCurve`]: { 'Point Index': 'index' }, [`${G}PointsOfCurve`]: { 'Curve Index': 'index' },
  [`${G}FieldAtIndex`]: {}, [`${G}InstanceOnPoints`]: { 'Instance Index': 'id' }, [`${G}SetInstanceTransform`]: { Transform: 'instance' }, [`${G}SetCurveHandlePositions`]: { Position: 'handle' }, [`${G}SetMeshNormal`]: { 'Custom Normal': 'normal' },
};

const prepared = new Map();
function rowOf(bl) {
  let r = prepared.get(bl);
  if (r) return r;
  const [en, ko, cat, ins, outs, settings = {}] = TABLE[bl];
  const side = (list) => list.map(([name, t, def, hidden]) => { const type = TYPES[t]; return { name, type, def: def ?? (type === 'ROTATION' ? [0, 0, 0] : type === 'COLOR' ? [0, 0, 0, 1] : zeroOf(type)), hidden: Boolean(hidden) }; });
  r = { en, ko, cat, inputs: side(ins), outputs: side(outs), settings };
  prepared.set(bl, r);
  return r;
}
/** A node's settings with those it lacks filled in. */
export function settingsOf(bl, values = {}) {
  const { settings } = rowOf(bl);
  const p = { ...values };
  for (const [k, v] of Object.entries(settings)) if (p[k] === undefined) p[k] = Array.isArray(v) && v.length > 1 && typeof v[v.length - 1] === 'string' ? v[0] : v;
  return p;
}
export const isChoice = (v) => Array.isArray(v) && v.length > 1 && typeof v[v.length - 1] === 'string';

/** The sockets a node of id `bl` has with these settings. Same names get _001, _002… */
export function socketsOf(bl, values) {
  const row = rowOf(bl);
  const rule = RULES[bl]?.(settingsOf(bl, values)) ?? [null, null];
  const side = (want, all, isInput) => {
    const list = want === null || want === undefined ? all.filter((s) => !s.hidden).map((s) => ({ ...s })) : (() => {
      const used = new Map();
      return want.map((w) => {
        const multi = w.endsWith('+'); const text = multi ? w.slice(0, -1) : w;
        const at = text.lastIndexOf(':'); const [name, type] = at > 0 ? [text.slice(0, at), text.slice(at + 1)] : [text, null];
        const same = all.filter((s) => s.name === name && (!type || s.type === type));
        const k = used.get(text) ?? 0; used.set(text, k + 1);
        const found = same[k] ?? same[0];
        return { name, type: type ?? found?.type ?? 'VALUE', def: found && (!type || found.type === type) ? found.def : type === 'ROTATION' ? [0, 0, 0] : type === 'COLOR' ? [0, 0, 0, 1] : zeroOf(type ?? 'VALUE'), ...(multi ? { multi: true } : {}) };
      });
    })();
    const seen = new Map();
    return list.map(({ hidden, ...s }) => { const k = seen.get(s.name) ?? 0; seen.set(s.name, k + 1); const name = k ? `${s.name}_${String(k).padStart(3, '0')}` : s.name; const how = isInput && IMPLICIT[bl]?.[s.name]; return { ...s, name, ...(how ? { implicit: how } : {}) }; });
  };
  const out = { inputs: side(rule[0], row.inputs, true), outputs: side(rule[1], row.outputs, false) };
  if (bl === `${G}MenuSwitch`) out.inputs[0].items = (values?.enum_items ?? [{ name: 'A' }, { name: 'B' }]).map((x) => x.name);
  return out;
}

/** Which settings count now. */
export const SHOWS = {
  [`${G}MeshLine`]: (p, key) => key !== 'count_mode' || p.mode === 'END_POINTS',
  [`${F}Compare`]: (p, key) => key !== 'mode' || p.data_type === 'VECTOR',
  [`${G}ResampleCurve`]: (p, key) => key !== 'keep_last_segment' || p.mode !== 'EVALUATED',
  [`${G}SetMeshNormal`]: (p, key) => key !== 'domain' || p.mode === 'FREE',
  [`${G}FilletCurve`]: () => true,
  [`${G}DeleteGeometry`]: (p, key) => key !== 'mode' || ['POINT', 'EDGE', 'FACE'].includes(p.domain),
};
/** Choices that depend on another setting. */
export function choicesNow(bl, key, values) {
  if (bl === `${F}Compare` && key === 'operation') {
    const t = values?.data_type ?? 'FLOAT';
    return t === 'RGBA' ? ['EQUAL', 'NOT_EQUAL', 'BRIGHTER', 'DARKER'] : t === 'STRING' ? ['EQUAL', 'NOT_EQUAL'] : ['LESS_THAN', 'LESS_EQUAL', 'GREATER_THAN', 'GREATER_EQUAL', 'EQUAL', 'NOT_EQUAL'];
  }
  return null;
}
export { rowOf };
