// The operator registry: every action in the program has one entry here, so that menus, keys, the search box, scripts
// and tests all run the same code. An operator has an id ('mesh.extrude_region'), names, optional adjustable properties
// and exec(ctx, props). `ctx` = { doc, history, ... }; the UI adds its own operators the same way.
import { BACKGROUND_DEFAULTS } from './lens.js';
import { Matrix4, Quaternion, Vector3 } from 'three';
import * as anim from './anim.js';
import { autoWeights, createArmature, solveIK } from './armature.js';
import {
  CONSTRAINTS, GEOMETRY_TYPES, activeObject, addObject, createConstraint, defaultCamera, defaultLight, defaultMaterial, evaluatedMesh, getMaterial, getObject, isVisible,
  newId, removeObject, rotationFromQuat, rotationQuat, deserialize, selectOnly, selectedObjects, setFrame, toggleSelect, worldBounds, worldMatrix, worldPosition, defaultSnap, hookRest, strokeDeformer } from './doc.js';
import {
  circleMesh, cloneMesh, compact, coneMesh, createMesh, cubeMesh, cylinderMesh, gridMesh, icoSphereMesh, planeMesh, selectAll, selectNone, selectedFaces, selectionCenter,
  faceNormal, setFaceSelection, torusMesh, uvSphereMesh, v3,
} from './mesh.js';
import * as meshops from './meshops.js';
import * as meshtools from './meshtools.js';
import { monkeyMesh } from './monkey.js';
import { MODIFIERS, bindModifier, createModifier, evaluateMesh, renewModifier } from './modifiers.js';
import { ownData } from './gn/scene.js';
import { registerTreeOps } from './gn/ops.js';
import { addLink, createNode, defaultCompositorGraph, defaultGeometryGraph, defaultLightGraph, defaultShaderGraph, defaultWorldGraph } from './nodes.js';
import { nurbsPrimitive } from './nurbs.js';
import { registerClipOps } from './clipops.js';
import { registerSequencerOps } from './stripops.js';
import { registerProbeOps } from './probeops.js';
import { registerTextureOps } from './textureuse.js';
import { registerLineOps } from './lineops.js';
import { defaultFreestyle, featureEdges, visibleLines } from './freestyle.js';
import { buildRenderScene } from './pathtracer.js';
import { readABCTransforms } from './alembic.js';
import { calculateMotionPath, makeInstancesReal, removeScene, switchScene } from './scenes.js';
import { createImageBuffer, encodePNGDataUrl, flattenLayers } from './paint.js';
import { registerMeshAlgoOps } from './meshalgoops.js';
import { registerMeshSelectOps } from './meshselops.js';
import { registerMeshEditOps } from './mesheditops.js';
import { separateBy } from './meshseparate.js';
import { registerMeshFormOps } from './meshformops.js';
import { registerUVOps } from './uvops.js';
import { registerSculptOps } from './sculptops.js';
import { registerPaintOps } from './paintops.js';
import { registerStrokeOps } from './strokeops.js';
import { registerBrushOps } from './brushops.js';
import { registerUVSculptOps } from './uvsculpt.js';
import { switchMode } from './meshsel.js';
import { registerCurveArea } from './curvearea.js';
import { isEditable, readyToEdit } from './editables.js';
import { setTextMaterial } from './textedit.js';
import { allPointsMiddle, hasPoints, insertSplines, JOINABLE, joinInto, moveAllPoints, movePoints, pointsMiddle } from './pointedit.js';
import { setSmooth as setCurveSmooth } from './curveedit.js';
import { setPatchSmooth } from './patchedit.js';
import { voxelRemesh } from './remesh.js';
import { unwrapSeams, uvOverlap } from './unwrap.js';
import { FIELD_KINDS, setFieldImages } from './fields.js';
import { bakeEverything, enterHairEdit, registerPhysicsOps } from './physicsops.js';
import { registerSelectionOps } from './selectionops.js';
import { registerLibraryOps } from './libraryops.js';
import { tellCustomTrees } from './customnodes.js';
import { clearSimCache,defaultDynamicPaint, defaultLiquidDomain, defaultLiquidFlow, defaultSmokeDomain, defaultSmokeFlow } from './simulation.js';
import { defaultCollision } from './clothsettings.js';
import { clearCaches,defaultCloth, defaultField, defaultParticles, defaultRigidBody, defaultRigidWorld, defaultSoftBody } from './physics.js';
import { insertKey } from './anim.js';
import { registerGPencilOps } from './gpencilops.js';
import { mapSlots } from './gpencildata.js';
import { setSlot, setStage } from './gpenciledit.js';
import { registerDrawingOps } from './gpencileditops.js';
import { registerLayerOps } from './gpencillayerops.js';
import { registerFrameOps } from './gpencilframeops.js';
import { registerPlaceOps } from './gpencilplaceops.js';
import { drawingGroups, registerColorOps } from './gpencilcolorops.js';
import { registerDrawingPaintOps } from './gpencilpaintops.js';
import { registerStartOps } from './gpencilstart.js';
import { registerNoteOps } from './annotations.js';
import { GP_EASINGS, GP_SCULPT_TOOLS, eraseAt, fillStrokes, gpencilToMesh, paintStrokes, weightStrokes, interpolateDrawing, neighbourDrawings, sculptStrokes, simplifyStroke, smoothStroke, strokesAt, subdivideStroke } from './gpencil.js';
import { registerUVUnwrapOps, unwrapAfterSeams } from './uvunwrapops.js';
import { BONE_CONSTRAINTS, createBoneConstraint, freshBone } from './armature.js';
import { renewConstraint } from './constraints.js';
import { tieChildOf } from './constraintenv.js';
import { RIGID_CONSTRAINT_TYPES, defaultRigidConstraint } from './rigid.js';
import { registerTransformOps } from './transformops.js';
import { registerViewOps } from './viewops.js';
import { pointElsewhere, registerObjectOps, setWorld } from './objectops.js';
import { registerMeshDataOps } from './vgroupops.js';
import { registerModifierOps } from './modops.js';
import { registerEffectOps } from './gpencilfxops.js';
import { registerQuickOps } from './quickops.js';
import { registerSceneOps } from './sceneops.js';
import { registerTransferOps } from './transferops.js';
import { registerArmatureOps } from './armatureops.js';
import { registerPoseOps } from './poseops.js';
import { registerAssetOps } from './assetops.js';
import { registerPoseLibOps } from './poselibops.js';
import { IK_SETTINGS, addIK, iksOf, removeIK, setIKs } from './ikchain.js';
import { registerOutlinerOps } from './outlinerops.js';
import { registerOutlinerHands } from './outlineract.js';
import { registerWindowOps } from './windowops.js';
import { settleCaches } from './pointcaches.js';
import { makeOwn, settleShared, shareWith } from './sharing.js';
import { freeName } from './opprops.js';
import { actionView, linkActions, ownCopies } from './animlink.js';
import { registerAnimKeyOps } from './animops.js';
import { registerChannelOps, registerMarkerOps } from './channelops.js';
import { registerKeyingOps } from './keyingops.js';
import { registerBakeOps } from './nlabake.js';
import { registerNlaOps } from './nlaops.js';
import { registerSlotOps } from './slotops.js';
import { activeLayer, dropCollection, isSelectable, placeObject } from './viewlayers.js';
import { registerNodeOps } from './treeops.js';
import { registerImageOps } from './imageops.js';
import { plainAgain } from './lightpixels.js';
import { syncImageNodes } from './comp/imagelayers.js';
import { registerPlaneOps } from './imageplanes.js';
import { registerTextureSlotOps } from './textureslots.js';

const registry = new Map();

/** Registers an operator. `props`: [{ name, en, ko, type:'number'|'int'|'bool'|'enum'|'vec3'|'string', def, min, max, step, options }]. */
export function register(op) {
  if (registry.has(op.id)) throw new Error(`Operator registered twice: ${op.id}`);
  registry.set(op.id, { undo: true, props: [], ...op });
}

/** Add-ons take their operators away again. */
export const unregister = (id) => registry.delete(id);
export const getOp = (id) => registry.get(id);
export const allOps = () => [...registry.values()];
export const opIds = () => [...registry.keys()];

export function defaultsOf(op) {
  const out = {};
  for (const p of op.props ?? []) out[p.name] = typeof p.def === 'function' ? p.def() : structuredClone(p.def);
  return out;
}

export const canRun = (ctx, id) => {
  const op = registry.get(id);
  if (!op) return false;
  try { return !op.poll || Boolean(op.poll(ctx)); } catch { return false; }
};

/** Runs an operator; records undo unless it says 'CANCELLED'. Throws when it cannot run now. */
export function run(ctx, id, props = {}) {
  const op = registry.get(id);
  if (!op) throw new Error(`Unknown operator: ${id}`);
  if (op.poll && !op.poll(ctx)) throw new Error(`Operator cannot run in this context: ${id}`);
  // `fromContext` gives the defaults that what is active has of its own.
  const values = { ...defaultsOf(op), ...op.fromContext?.(ctx), ...props };
  const { doc } = ctx;
  setStage(doc);
  const [mode, selected] = [doc.mode, doc.selected];
  const result = op.exec(ctx, values);
  if (result === 'CANCELLED') return result;
  if (ctx.doc === doc && mode !== doc.mode) rememberSelection(doc, mode, selected);
  settleShared(ctx.doc);
  // `selects`: only which objects are selected and which is active can have changed (history.js keeps no new text for it).
  const only = op.selects && ctx.doc === doc && mode === 'OBJECT' && doc.mode === 'OBJECT';
  touch(ctx, only ? 'selection' : Boolean(op.places));
  const stroke = only ? SELECTION_ONLY : op.places ? {} : null;
  // Selecting is not an undo step of its own, but the state an undo returns to has to know about it.
  if (op.undo === false) ctx.history?.amend(ctx.doc, stroke);
  else ctx.history?.push(ctx.doc, op.en, stroke);
  if (op.undo !== false) ctx.lastOp = op.props?.length ? { id, props: values } : null;
  // What can be done again (screen.repeat_last).
  if (op.undo !== false) { (ctx.ran ??= []).push({ id, props: repeatable(values) }); if (ctx.ran.length > 32) ctx.ran.shift(); }
  ctx.notify?.(op);
  return result ?? 'FINISHED';
}

/** Settings as they can be used again; what cannot be copied stays as it is. */
function repeatable(values) { try { return structuredClone(values); } catch { return { ...values }; } }

/** Edit and paint modes work on one object; which others were selected is kept for tools that need them, and comes back afterwards. */
function rememberSelection(doc, before, selected) {
  if (before === 'OBJECT') { doc.beforeEdit = [...selected]; return; }
  if (doc.mode !== 'OBJECT' || !doc.beforeEdit) return;
  if (doc.beforeEdit.includes(doc.activeId) && doc.selected.length === 1 && doc.selected[0] === doc.activeId) doc.selected = doc.beforeEdit.filter((id) => getObject(doc, id));
  doc.beforeEdit = null;
}

/** Re-runs the last operator with new values from the state before it ("Adjust Last Operation"). */
export function adjustLast(ctx, props) {
  if (!ctx.lastOp) return false;
  const { id, props: old, joined } = ctx.lastOp;
  // The second half of a joined step (extrude, then move) is done again from where the first half left things.
  const between = joined ? ctx.history?.split() : null;
  if (between != null) { if (ctx.replaceDocument) ctx.replaceDocument(between); else ctx.doc = deserialize(between); } else if (ctx.undo) ctx.undo();
  if (between != null) {
    const { history } = ctx;
    ctx.history = { push: (doc) => history.join(doc), amend: (doc) => history.amend(doc) };
    try { run(ctx, id, { ...old, ...props }); } finally { ctx.history = history; }
    if (ctx.lastOp) ctx.lastOp.joined = true;
  } else run(ctx, id, { ...old, ...props });
  return true;
}

/** Marks the document changed so the views redraw. `places`: only where objects are, or which are selected; since `_placesFrom` no shape has changed. */
export const SELECTION_ONLY = Object.freeze({ selection: true });
/** `places` 'selection': only which objects are selected changed; every other touch counts as an edit (history.js). */
export function touch(ctx, places = false) {
  if (places !== 'selection') ctx.doc._edits = (ctx.doc._edits ?? 0) + 1;
  ctx.doc._placesFrom = places ? ctx.doc._placesFrom ?? ctx.doc._rev ?? 0 : null;
  ctx.doc._rev = (ctx.doc._rev ?? 0) + 1;
  linkActions(ctx.doc);
  // Trees of add-ons hear of their changes (their update()).
  if (places !== 'selection') tellCustomTrees(ctx.doc, ctx, (line) => ctx.print?.(line));
  settleCaches(ctx.doc);
  syncImageNodes(ctx.doc);
  for (const t of [ctx.doc, ctx.doc.world, ...ctx.doc.materials, ...ctx.doc.objects, ...ctx.doc.objects.map((o) => o.data)]) if (t?.anim?.extrapolation || t?.anim?.modifiers || t?.anim?.meta) anim.settleEnds(t.anim);
}

const hasActive = (ctx) => Boolean(activeObject(ctx.doc));
const isMeshActive = (ctx) => activeObject(ctx.doc)?.type === 'MESH';
const inObject = (ctx) => ctx.doc.mode === 'OBJECT';
const hasSelected = (ctx) => inObject(ctx) && ctx.doc.selected.length > 0;
const inEdit = (ctx) => ctx.doc.mode === 'EDIT' && isMeshActive(ctx);
const activeMesh = (ctx) => activeObject(ctx.doc).data;

const num = (name, en, ko, def, min, max, step = 0.1) => ({ name, en, ko, type: 'number', def, min, max, step });
const int = (name, en, ko, def, min, max) => ({ name, en, ko, type: 'int', def, min, max, step: 1 });
const bool = (name, en, ko, def = false) => ({ name, en, ko, type: 'bool', def });
/** An angle: in degrees here and in the interface, in radians for a script. */
const deg = (name, en, ko, def, min, max, step = 1) => ({ ...num(name, en, ko, def, min, max, step), radians: true });
/** Any number of a list of names. */
const flags = (name, en, ko, def, options) => ({ name, en, ko, type: 'flags', def, options });
const hidden = (name, def, type = 'any') => ({ name, type, def, hidden: true });
const choice = (name, en, ko, def, options) => ({ name, en, ko, type: 'enum', def, options });
const vec = (name, en, ko, def = [0, 0, 0], step = 0.1) => ({ name, en, ko, type: 'vec3', def, step });
const col = (name, en, ko, def) => ({ ...vec(name, en, ko, def, 0.05), color: true });

// ─────────────── add objects

function addMeshObject(ctx, name, mesh, props) {
  const doc = ctx.doc;
  const location = props.location ?? [...doc.cursor];
  if (doc.mode === 'EDIT' && isMeshActive(ctx)) {
    // In edit mode a new primitive joins the mesh being edited.
    const target = activeObject(doc);
    const inv = new Matrix4().copy(worldMatrix(doc, target)).invert();
    const p = new Vector3();
    const base = target.data.verts.length;
    for (const v of mesh.verts) { p.set(v[0] + location[0], v[1] + location[1], v[2] + location[2]).applyMatrix4(inv); target.data.verts.push([p.x, p.y, p.z]); }
    for (const f of mesh.faces) { target.data.faces.push(f.map((i) => i + base)); if (target.data.uvs) target.data.uvs.push(null); if (target.data.faceMat) target.data.faceMat.push(0); }
    for (const [a, b] of mesh.loose ?? []) (target.data.loose ??= []).push([a + base, b + base]);
    target.data.selV = mesh.verts.map((_, i) => base + i);
    target.data.selF = mesh.faces.map((_, i) => target.data.faces.length - mesh.faces.length + i);
    return target;
  }
  const obj = addObject(doc, { type: 'MESH', name, data: mesh, location, rotation: props.rotation ?? [0, 0, 0] });
  selectOnly(doc, obj);
  return obj;
}

const LOC = vec('location', 'Location', '위치', null);
const withLoc = (list) => [...list.map((p) => p), { ...LOC, def: undefined, hidden: true }];

function primitive(id, en, ko, icon, props, build) {
  register({ id: `mesh.primitive_${id}_add`, en, ko, icon, category: 'add', props: withLoc(props), poll: (ctx) => ctx.doc.mode === 'OBJECT' || inEdit(ctx), exec: (ctx, p) => { addMeshObject(ctx, en, build(p), p); } });
}

primitive('plane', 'Plane', '평면', 'prim-plane', [num('size', 'Size', '크기', 2, 0)], (p) => planeMesh(p.size));
primitive('cube', 'Cube', '큐브', 'prim-cube', [num('size', 'Size', '크기', 2, 0)], (p) => cubeMesh(p.size));
primitive('circle', 'Circle', '원', 'prim-circle', [int('vertices', 'Vertices', '꼭짓점', 32, 3, 512), num('radius', 'Radius', '반지름', 1, 0), choice('fill', 'Fill Type', '채우기', 'NOTHING', ['NOTHING', 'NGON', 'FAN'])], (p) => circleMesh(p.vertices, p.radius, p.fill));
primitive('uv_sphere', 'UV Sphere', 'UV 구', 'prim-sphere', [int('segments', 'Segments', '세그먼트', 32, 3, 256), int('rings', 'Rings', '링', 16, 2, 128), num('radius', 'Radius', '반지름', 1, 0)], (p) => uvSphereMesh(p.segments, p.rings, p.radius));
primitive('ico_sphere', 'Ico Sphere', '아이코 구', 'prim-ico', [int('subdivisions', 'Subdivisions', '세분화', 2, 1, 7), num('radius', 'Radius', '반지름', 1, 0)], (p) => icoSphereMesh(p.subdivisions, p.radius));
primitive('cylinder', 'Cylinder', '원기둥', 'prim-cylinder', [int('vertices', 'Vertices', '꼭짓점', 32, 3, 512), num('radius', 'Radius', '반지름', 1, 0), num('depth', 'Depth', '높이', 2, 0)], (p) => cylinderMesh(p.vertices, p.radius, p.depth));
primitive('cone', 'Cone', '원뿔', 'prim-cone', [int('vertices', 'Vertices', '꼭짓점', 32, 3, 512), num('radius', 'Radius', '반지름', 1, 0), num('depth', 'Depth', '높이', 2, 0)], (p) => coneMesh(p.vertices, p.radius, p.depth));
primitive('torus', 'Torus', '토러스', 'prim-torus', [int('major', 'Major Segments', '큰 세그먼트', 48, 3, 256), int('minor', 'Minor Segments', '작은 세그먼트', 12, 3, 256), num('majorRadius', 'Major Radius', '큰 반지름', 1, 0), num('minorRadius', 'Minor Radius', '작은 반지름', 0.25, 0)], (p) => torusMesh(p.major, p.minor, p.majorRadius, p.minorRadius));
primitive('grid', 'Grid', '격자', 'prim-grid', [int('x', 'X Subdivisions', 'X 세분화', 10, 1, 500), int('y', 'Y Subdivisions', 'Y 세분화', 10, 1, 500), num('size', 'Size', '크기', 2, 0)], (p) => gridMesh(p.x, p.y, p.size));

primitive('monkey', 'Monkey', '원숭이', 'prim-monkey', [num('size', 'Size', '크기', 2, 0), int('detail', 'Detail', '세밀함', 3, 1, 8)], (p) => monkeyMesh(p.size, p.detail));

const addOther = (ctx, init, p) => {
  const obj = addObject(ctx.doc, { location: p?.location ?? [...ctx.doc.cursor], ...init });
  selectOnly(ctx.doc, obj);
  return obj;
};
const objectMode = (ctx) => inObject(ctx);
const editing = (ctx, type) => ctx.doc.mode === 'EDIT' && activeObject(ctx.doc)?.type === type;

register({ id: 'object.light_add', en: 'Light', ko: '조명', icon: 'light', category: 'add', poll: objectMode, props: [choice('kind', 'Type', '종류', 'POINT', ['POINT', 'SUN', 'SPOT', 'AREA'])], exec: (ctx, p) => { addOther(ctx, { type: 'LIGHT', name: { POINT: 'Point', SUN: 'Sun', SPOT: 'Spot', AREA: 'Area' }[p.kind], data: defaultLight(p.kind) }); } });
register({ id: 'object.camera_add', en: 'Camera', ko: '카메라', icon: 'camera', category: 'add', poll: objectMode, exec: (ctx) => { const o = addOther(ctx, { type: 'CAMERA', name: 'Camera', data: defaultCamera() }); ctx.doc.activeCamera ??= o.id; } });
register({ id: 'object.empty_add', en: 'Empty', ko: '엠프티', icon: 'empty', category: 'add', poll: objectMode, props: [choice('display', 'Display', '표시', 'PLAIN_AXES', ['PLAIN_AXES', 'ARROWS', 'SINGLE_ARROW', 'CIRCLE', 'CUBE', 'SPHERE', 'CONE']), num('size', 'Size', '크기', 1, 0)], exec: (ctx, p) => { addOther(ctx, { type: 'EMPTY', name: 'Empty', data: { display: p.display, size: p.size } }); } });
register({ id: 'object.armature_add', en: 'Armature', ko: '아마추어', icon: 'armature', category: 'add', poll: objectMode, exec: (ctx) => { const data = createArmature(); data.bones = [freshBone('Bone', [0, 0, 0], [0, 0, 1])]; Object.assign(data.bones[0], { sel: true, selHead: true, selTail: true }); addOther(ctx, { type: 'ARMATURE', name: 'Armature', data: { ...data, active: 0 } }); } });
register({
  id: 'object.curve_add', en: 'Curve', ko: '커브', icon: 'curve', category: 'add', poll: (ctx) => objectMode(ctx) || editing(ctx, 'CURVE'), props: [choice('kind', 'Type', '종류', 'BEZIER', ['BEZIER', 'CIRCLE', 'PATH'])],
  exec: (ctx, p) => {
    const splines = p.kind === 'CIRCLE' ? [{ kind: 'BEZIER', cyclic: true, points: [[1, 0, 0], [0, 1, 0], [-1, 0, 0], [0, -1, 0]] }]
      : p.kind === 'PATH' ? [{ kind: 'POLY', cyclic: false, points: [[-2, 0, 0], [-1, 0, 0], [0, 0, 0], [1, 0, 0], [2, 0, 0]] }]
        : [{ kind: 'BEZIER', cyclic: false, points: [[-1, 0, 0], [-0.3, 0.6, 0], [0.3, -0.6, 0], [1, 0, 0]] }];
    if (ctx.doc.mode === 'EDIT') { const o = activeObject(ctx.doc); insertSplines(o, splines, new Matrix4().copy(worldMatrix(ctx.doc, o)).invert().multiply(new Matrix4().makeTranslation(...ctx.doc.cursor))); return; }
    addOther(ctx, { type: 'CURVE', name: 'Curve', data: { splines,bevelDepth: 0, resolution: 12 } });
  },
});
register({ id: 'object.text_add', en: 'Text', ko: '텍스트', icon: 'text', category: 'add', poll: objectMode, props: [{ name: 'body', en: 'Text', ko: '내용', type: 'string', def: 'Text' }, num('size', 'Size', '크기', 1, 0), num('extrude', 'Extrude', '두께', 0, 0)], exec: (ctx, p) => { addOther(ctx, { type: 'TEXT', name: 'Text', data: { body: p.body, size: p.size, extrude: p.extrude, align: 'LEFT' } }); } });
register({ id: 'object.metaball_add', en: 'Metaball', ko: '메타볼', icon: 'meta', category: 'add', poll: (ctx) => objectMode(ctx) || editing(ctx, 'META'), props: [choice('type', 'Type', '종류', 'BALL', ['BALL', 'CAPSULE', 'PLANE', 'ELLIPSOID', 'CUBE'])], exec: (ctx, p) => { const made = { co: [0, 0, 0], radius: 1, stiffness: 2, ...(p.type === 'BALL' ? {} : { kind: p.type, size: p.type === 'ELLIPSOID' ? [1.2, 0.8, 1] : [1, 1, 1] }) }; if (ctx.doc.mode === 'EDIT') { const o = activeObject(ctx.doc); const at = new Vector3(...ctx.doc.cursor).applyMatrix4(new Matrix4().copy(worldMatrix(ctx.doc, o)).invert()); for (const e of o.data.elements) delete e.sel; o.data.elements.push({ ...made, co: [at.x, at.y, at.z], sel: 1 }); o.data.activeElement = o.data.elements.length - 1; return; } addOther(ctx, { type: 'META', name: 'Metaball', data: { elements: [made], threshold: 0.6, resolution: 0.15 } }); } });
register({
  id: 'object.lattice_add', en: 'Lattice', ko: '래티스', icon: 'lattice', category: 'add', poll: objectMode,
  exec: (ctx) => {
    const rest = [];
    for (let k = 0; k < 2; k++) for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) rest.push([i - 0.5, j - 0.5, k - 0.5]);
    addOther(ctx, { type: 'LATTICE', name: 'Lattice', data: { res: [2, 2, 2], rest, points: rest.map((v) => [...v]) } });
  },
});
register({ id: 'object.gpencil_add', en: 'Grease Pencil', ko: '그리스 펜슬', icon: 'gpencil', category: 'add', poll: objectMode, exec: (ctx) => { addOther(ctx, { type: 'GPENCIL', name: 'GPencil', data: { layers: [{ name: 'Lines', hide: false, color: [0, 0, 0], strokes: [] }], activeLayer: 0 } }); } });
register({ id: 'object.forcefield_add', en: 'Force Field', ko: '역장', icon: 'field', category: 'add', poll: objectMode, props: [choice('kind', 'Type', '종류', 'WIND', FIELD_KINDS)], exec: (ctx, p) => { addOther(ctx, { type: 'EMPTY', name: p.kind[0] + p.kind.slice(1).toLowerCase(), data: { display: 'ARROWS', size: 1 }, field: defaultField(p.kind) }); } });

// ─────────────── objects

register({ id: 'object.select_all', en: 'Select All', ko: '모두 선택', key: 'A', category: 'select', undo: false, places: true, selects: true, poll: objectMode, props: [choice('action', 'Action', '동작', 'SELECT', ['SELECT', 'DESELECT', 'INVERT'])],
  exec: (ctx, p) => {
    const doc = ctx.doc;
    // Only what can be seen and selected changes: a hidden object keeps its selection, as in the reference.
    const ids = doc.objects.filter((o) => isVisible(doc, o) && isSelectable(doc, o)).map((o) => o.id);
    const [can, was] = [new Set(ids), new Set(doc.selected)];
    const kept = doc.selected.filter((id) => !can.has(id));
    doc.selected = p.action === 'SELECT' ? [...doc.selected, ...ids.filter((id) => !was.has(id))] : p.action === 'DESELECT' ? kept : [...kept, ...ids.filter((id) => !was.has(id))];
  } });
/** Deselects what can be seen and selected; hidden objects keep theirs. */
export function deselectSeen(doc, seen = (o) => isVisible(doc, o) && isSelectable(doc, o)) {
  const gone = new Set(doc.objects.filter(seen).map((o) => o.id));
  doc.selected = doc.selected.filter((id) => !gone.has(id));
}
register({ id: 'object.select_set', en: 'Select', ko: '선택', category: 'select', places: true, selects: true, poll: objectMode, props: [{ name: 'id', type: 'string', def: '', hidden: true }, bool('extend', 'Extend', '추가')],
  exec: (ctx, p) => {
    const obj = getObject(ctx.doc, p.id);
    if (!obj) { if (!p.extend) deselectSeen(ctx.doc); return; }
    if (p.extend) toggleSelect(ctx.doc, obj); else selectOnly(ctx.doc, obj);
  } });
register({ id: 'object.delete', en: 'Delete', ko: '삭제', icon: 'delete', key: 'X', poll: hasSelected, exec: (ctx) => { for (const id of [...ctx.doc.selected]) removeObject(ctx.doc, id); } });
register({ id: 'object.duplicate', en: 'Duplicate Objects', ko: '오브젝트 복제', icon: 'duplicate', key: 'Shift+D', poll: hasSelected, props: [bool('linked', 'Linked', '데이터 공유')],
  exec: (ctx, p) => {
    const doc = ctx.doc;
    const made = new Map();
    const copies = selectedObjects(doc).map((obj) => {
      const { id, name, share, ...rest } = obj;
      const copy = addObject(doc, { ...structuredClone(rest), name });
      if (p.linked) shareWith(copy, obj); else ownCopies(doc, copy);
      made.set(id, copy.id);
      return copy;
    });
    pointElsewhere(copies, made, false);
    doc.selected = copies.map((o) => o.id);
    doc.activeId = copies.at(-1)?.id ?? doc.activeId;
  } });
register({ id: 'object.join', en: 'Join', ko: '합치기', key: 'Ctrl+J', icon: 'join', poll: (ctx) => { const type = activeObject(ctx.doc)?.type; return hasSelected(ctx) && (type === 'MESH' || JOINABLE.has(type)) && selectedObjects(ctx.doc).filter((o) => o.type === type).length > 1; },
  exec: (ctx) => {
    const doc = ctx.doc;
    const target = activeObject(doc);
    const inv = new Matrix4().copy(worldMatrix(doc, target)).invert();
    if (target.type !== 'MESH') { for (const obj of selectedObjects(doc)) if (obj !== target && obj.type === target.type) { joinInto(target, obj, new Matrix4().copy(inv).multiply(worldMatrix(doc, obj))); removeObject(doc, obj.id); } doc.selected = [target.id]; return; }
    const p = new Vector3();
    const mesh = target.data;
    for (const obj of selectedObjects(doc)) {
      if (obj === target || obj.type !== 'MESH') continue;
      const m = new Matrix4().copy(inv).multiply(worldMatrix(doc, obj));
      const base = mesh.verts.length;
      for (const v of obj.data.verts) { p.set(v[0], v[1], v[2]).applyMatrix4(m); mesh.verts.push([p.x, p.y, p.z]); }
      obj.data.faces.forEach((face, f) => {
        mesh.faces.push(face.map((i) => i + base));
        if (mesh.uvs) mesh.uvs.push(obj.data.uvs?.[f] ?? null);
        if (mesh.faceMat) mesh.faceMat.push(0);
      });
      for (const [a, b] of obj.data.loose ?? []) (mesh.loose ??= []).push([a + base, b + base]);
      removeObject(doc, obj.id);
    }
    doc.selected = [target.id];
  } });
const setSmooth = (value) => (ctx) => { for (const o of selectedObjects(ctx.doc)) if (o.type === 'MESH') o.data.smooth = value; else if (o.type === 'CURVE') setCurveSmooth(o.data, value, true); else if (o.type === 'SURFACE') setPatchSmooth(o.data, value, true); };
register({ id: 'object.shade_smooth', en: 'Shade Smooth', ko: '부드러운 셰이딩', icon: 'shade-smooth', poll: hasSelected, exec: setSmooth(true) });
register({ id: 'object.shade_flat', en: 'Shade Flat', ko: '평면 셰이딩', icon: 'shade-flat', poll: hasSelected, exec: setSmooth(false) });
register({ id: 'object.hide_set', en: 'Hide Selected', ko: '선택 숨기기', poll: hasSelected, exec: (ctx) => { for (const o of selectedObjects(ctx.doc)) o.hide = true; ctx.doc.selected = []; } });
register({ id: 'object.hide_view_clear', en: 'Show Hidden', ko: '숨김 해제', key: 'Alt+H', poll: objectMode, props: [bool('select', 'Select', '선택', true)], exec: (ctx, p) => { const shown = ctx.doc.objects.filter((o) => o.hide); for (const o of shown) o.hide = false; if (p.select !== false && shown.length) ctx.doc.selected = shown.map((o) => o.id); } });
register({ id: 'object.mode_set', en: 'Set Mode', ko: '모드 전환', poll: hasActive, props: [choice('mode', 'Mode', '모드', 'OBJECT', ['OBJECT', 'EDIT', 'SCULPT', 'VERTEX_PAINT', 'WEIGHT_PAINT', 'TEXTURE_PAINT', 'POSE', 'PAINT_GPENCIL', 'SCULPT_GPENCIL', 'WEIGHT_GPENCIL', 'VERTEX_GPENCIL', 'PARTICLE_EDIT', 'SCULPT_CURVES'])],
  exec: (ctx, p) => {
    const obj = activeObject(ctx.doc);
    const mesh = obj.type === 'MESH';
    const allowed = { OBJECT: true, EDIT: isEditable(obj), SCULPT_CURVES: obj.type === 'CURVES', SCULPT: mesh, VERTEX_PAINT: mesh, WEIGHT_PAINT: mesh, TEXTURE_PAINT: mesh, POSE: obj.type === 'ARMATURE', PAINT_GPENCIL: obj.type === 'GPENCIL', SCULPT_GPENCIL: obj.type === 'GPENCIL', WEIGHT_GPENCIL: obj.type === 'GPENCIL', VERTEX_GPENCIL: obj.type === 'GPENCIL' };
    // What is linked from another file is changed there; an override changes the object, not its data.
    if (p.mode !== 'OBJECT' && (obj.lib || obj.override)) return 'CANCELLED';
    if (p.mode === 'PARTICLE_EDIT') return enterHairEdit(ctx.doc, obj) ? undefined : 'CANCELLED';
    if (!allowed[p.mode]) return 'CANCELLED';
    ctx.doc.mode = p.mode;
    if (p.mode !== 'OBJECT') ctx.doc.selected = [obj.id];
    if (p.mode === 'EDIT') readyToEdit(obj);
    return undefined;
  } });
register({ id: 'object.editmode_toggle', en: 'Toggle Edit Mode', ko: '편집 모드 전환', key: 'Tab', poll: (ctx) => isEditable(activeObject(ctx.doc)),
  exec: (ctx) => { ctx.doc.mode = ctx.doc.mode === 'EDIT' ? 'OBJECT' : 'EDIT'; if (ctx.doc.mode === 'EDIT') { ctx.doc.selected = [ctx.doc.activeId]; readyToEdit(activeObject(ctx.doc)); } } });
register({ id: 'object.transform_apply', icon: 'check', en: 'Apply Transform', ko: '트랜스폼 적용', key: 'Ctrl+A', poll: hasSelected, props: [bool('location', 'Location', '위치', true), bool('rotation', 'Rotation', '회전', true), bool('scale', 'Scale', '크기', true)],
  exec: (ctx, p) => {
    const q = new Vector3();
    for (const obj of selectedObjects(ctx.doc)) {
      if (obj.type !== 'MESH' && !hasPoints(obj)) continue;
      const keep = { location: p.location ? [0, 0, 0] : obj.location, rotation: p.rotation ? [0, 0, 0] : obj.rotation, scale: p.scale ? [1, 1, 1] : obj.scale };
      const before = new Matrix4().compose(new Vector3(...(p.location ? obj.location : [0, 0, 0])), rotationQuat(p.rotation ? obj.rotation : [0, 0, 0], obj.rotationMode), new Vector3(...(p.scale ? obj.scale : [1, 1, 1])));
      if (hasPoints(obj)) moveAllPoints(obj, before); else obj.data.verts = obj.data.verts.map((v) => { q.set(v[0], v[1], v[2]).applyMatrix4(before); return [q.x, q.y, q.z]; });
      Object.assign(obj, keep);
    }
  } });
register({ id: 'object.origin_set', icon: 'tool-cursor', en: 'Set Origin', ko: '원점 설정', poll: hasSelected, props: [choice('type', 'Type', '종류', 'ORIGIN_GEOMETRY', ['ORIGIN_GEOMETRY', 'ORIGIN_CURSOR', 'GEOMETRY_ORIGIN'])],
  exec: (ctx, p) => {
    const doc = ctx.doc;
    for (const obj of selectedObjects(doc)) {
      const loose = hasPoints(obj);
      if (loose ? !allPointsMiddle(obj) : obj.type !== 'MESH' || !obj.data.verts.length) continue;
      const m = worldMatrix(doc, obj);
      const inv = new Matrix4().copy(m).invert();
      const c = loose ? allPointsMiddle(obj) : obj.data.verts.reduce((s, v) => v3.add(s, v3.mul(v, 1 / obj.data.verts.length)), [0, 0, 0]);
      const center = new Vector3(...c);
      const back = (by) => { if (loose) moveAllPoints(obj, new Matrix4().makeTranslation(-by[0], -by[1], -by[2])); else obj.data.verts = obj.data.verts.map((v) => v3.sub(v, by)); };
      if (p.type === 'GEOMETRY_ORIGIN') { back(c); continue; }
      const world = p.type === 'ORIGIN_CURSOR' ? new Vector3(...doc.cursor) : center.clone().applyMatrix4(m);
      const local = world.clone().applyMatrix4(inv);
      const shift = [local.x, local.y, local.z];
      back(shift);
      if (obj.parent == null) obj.location = [world.x, world.y, world.z];
    }
  } });
register({ id: 'object.camera_set_active', en: 'Set Active Camera', ko: '활성 카메라 설정', icon: 'camera', poll: (ctx) => activeObject(ctx.doc)?.type === 'CAMERA', exec: (ctx) => { ctx.doc.activeCamera = ctx.doc.activeId; } });
// Pictures and footage shown with a camera's view.
const shownCamera = (doc) => { const o = activeObject(doc); return o?.type === 'CAMERA' ? o : doc.objects.find((x) => x.id === doc.activeCamera) ?? null; };
register({ id: 'view3d.background_image_add', en: 'Add Background Image', ko: '배경 이미지 추가', icon: 'add', poll: (ctx) => Boolean(shownCamera(ctx.doc)),
  props: [choice('source', 'Source', '소스', 'IMAGE', ['IMAGE', 'CLIP']), { name: 'of', en: 'Picture or Clip', ko: '이미지 또는 클립', type: 'string', def: '' }],
  exec: (ctx, p) => {
    const { doc } = ctx;
    const { data } = shownCamera(doc);
    const clip = p.source === 'CLIP';
    const of = p.of || (clip ? doc.clips.find((c) => c.kind !== 'SOUND')?.id : doc.images.at(-1)?.id) || null;
    data.backgrounds = [...(data.backgrounds ?? []), { ...BACKGROUND_DEFAULTS, offset: [0, 0], source: clip ? 'CLIP' : 'IMAGE', [clip ? 'clip' : 'image']: of }];
    data.showBackgrounds = true;
  } });
register({ id: 'view3d.background_image_remove', en: 'Remove Background Image', ko: '배경 이미지 제거', icon: 'delete', poll: (ctx) => Boolean(shownCamera(ctx.doc)?.data.backgrounds?.length), props: [int('index', 'Index', '순서', 0, 0)],
  exec: (ctx, p) => { const { data } = shownCamera(ctx.doc); data.backgrounds = data.backgrounds.filter((_, k) => k !== p.index); } });
register({ id: 'object.convert_mesh', icon: 'mesh', en: 'Convert to Mesh', ko: '메시로 변환', poll: (ctx) => { const o = activeObject(ctx.doc); return hasSelected(ctx) && o && GEOMETRY_TYPES.has(o.type); },
  exec: (ctx) => {
    for (const obj of selectedObjects(ctx.doc)) {
      if (!GEOMETRY_TYPES.has(obj.type)) continue;
      const mesh = evaluatedMesh(ctx.doc, obj);
      if (!mesh) continue;
      obj.type = 'MESH';
      if (mesh.materials) obj.materials = mesh.materials;
      obj.data = ownData(mesh);
      obj.modifiers = [];
    }
  } });
register({ id: 'object.visual_transform_apply', icon: 'eye', en: 'Apply Visual Transform', ko: '보이는 트랜스폼 적용', poll: hasSelected,
  exec: (ctx) => {
    // Its constraints stay: where they put it is now where it stands by itself too.
    const seen = selectedObjects(ctx.doc).map((obj) => [obj, worldMatrix(ctx.doc, obj).clone()]);
    for (const [obj, world] of seen) setWorld(ctx.doc, obj, world);
  } });

// ─────────────── collections

register({ id: 'collection.create', en: 'New Collection', ko: '새 컬렉션', icon: 'collection', props: [{ name: 'name', en: 'Name', ko: '이름', type: 'string', def: 'Collection' }], exec: (ctx, p) => { const c = { id: newId('col'), name: p.name, parent: ctx.doc.activeCollection, hide: false, exclude: false }; ctx.doc.collections.push(c); ctx.doc.activeCollection = c.id; } });
register({ id: 'collection.move_objects', en: 'Move to Collection', ko: '컬렉션으로 이동', key: 'M', poll: hasSelected, props: [{ name: 'collection', type: 'string', def: 'col_root', hidden: true }], exec: (ctx, p) => { for (const o of selectedObjects(ctx.doc)) placeObject(o, [p.collection]); } });
register({ id: 'collection.delete', en: 'Delete Collection', ko: '컬렉션 삭제', poll: (ctx) => ctx.doc.activeCollection !== 'col_root',
  exec: (ctx) => {
    dropCollection(ctx.doc, ctx.doc.activeCollection);
  } });

// ─────────────── transforms

/** Applies a world-space change to the selection: objects in object mode, vertices in edit mode. */
function transformSelection(ctx, apply) {
  const doc = ctx.doc;
  if (doc.mode === 'EDIT' && isMeshActive(ctx)) {
    const obj = activeObject(doc);
    const m = worldMatrix(doc, obj);
    const inv = new Matrix4().copy(m).invert();
    const p = new Vector3();
    const prop = doc.proportional;
    const followers = prop?.enabled ? meshops.proportionalWeights(obj.data, prop) : [];
    const step = (i, weight) => {
      const v = obj.data.verts[i];
      p.set(v[0], v[1], v[2]).applyMatrix4(m);
      const out = apply([p.x, p.y, p.z], weight);
      p.set(out[0], out[1], out[2]).applyMatrix4(inv);
      obj.data.verts[i] = [p.x, p.y, p.z];
    };
    for (const [i, weight] of followers) step(i, weight);
    for (const i of obj.data.selV ?? []) step(i, 1);
    return;
  }
  if (doc.mode === 'EDIT' && hasPoints(activeObject(doc))) { const obj = activeObject(doc); movePoints(obj, worldMatrix(doc, obj), apply, doc.proportional); return; }
  for (const obj of selectedObjects(doc)) {
    if (obj.parent) continue;
    obj.location = apply([...obj.location], obj);
  }
}

/** The pivot in world space. */
export function selectionPivot(doc, mode = 'MEDIAN') {
  if (mode === 'CURSOR') return [...doc.cursor];
  const obj = activeObject(doc);
  if (doc.mode === 'EDIT' && obj?.type === 'MESH') {
    const c = selectionCenter(obj.data);
    const p = new Vector3(...c).applyMatrix4(worldMatrix(doc, obj));
    return [p.x, p.y, p.z];
  }
  const middle = doc.mode === 'EDIT' && hasPoints(obj) ? pointsMiddle(obj) : null;
  if (middle) return new Vector3(...middle).applyMatrix4(worldMatrix(doc, obj)).toArray();
  const list = selectedObjects(doc);
  if (!list.length) return [...doc.cursor];
  const sum = list.reduce((s, o) => v3.add(s, worldPosition(doc, o)), [0, 0, 0]);
  return v3.mul(sum, 1 / list.length);
}

const AXIS = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };
const transformPoll = (ctx) => ctx.doc.selected.length > 0 && (ctx.doc.mode === 'OBJECT' || ctx.doc.mode === 'EDIT');

register({ id: 'transform.translate', en: 'Move', ko: '이동', icon: 'tool-move', key: 'G', poll: transformPoll, props: [vec('value', 'Move', '이동')], exec: (ctx, p) => { transformSelection(ctx, (q, w) => v3.add(q, v3.mul(p.value, typeof w === 'number' ? w : 1))); } });
register({ id: 'transform.rotate', en: 'Rotate', ko: '회전', icon: 'tool-rotate', key: 'R', poll: transformPoll, props: [num('angle', 'Angle', '각도', 0, undefined, undefined, 5), choice('axis', 'Axis', '축', 'Z', ['X', 'Y', 'Z'])],
  exec: (ctx, p) => {
    const doc = ctx.doc;
    const pivot = selectionPivot(doc);
    const a = (p.angle * Math.PI) / 180;
    const k = AXIS[p.axis];
    const rotate = (q, w) => {
      const r = v3.sub(q, pivot);
      const turned = a * (typeof w === 'number' ? w : 1);
      const [cos, sin] = [Math.cos(turned), Math.sin(turned)];
      return v3.add(pivot, v3.add(v3.add(v3.mul(r, cos), v3.mul(v3.cross(k, r), sin)), v3.mul(k, v3.dot(k, r) * (1 - cos))));
    };
    transformSelection(ctx, rotate);
    if (doc.mode !== 'EDIT') {
      const turn = new Quaternion().setFromAxisAngle(new Vector3(...k), a);
      for (const obj of selectedObjects(doc)) obj.rotation = rotationFromQuat(turn.clone().multiply(rotationQuat(obj.rotation, obj.rotationMode)), obj.rotationMode);
    }
  } });
register({ id: 'transform.resize', en: 'Scale', ko: '크기 조절', icon: 'tool-scale', key: 'S', poll: transformPoll, props: [vec('value', 'Scale', '크기', [1, 1, 1], 0.05)],
  exec: (ctx, p) => {
    const doc = ctx.doc;
    const pivot = selectionPivot(doc);
    const scale = (q, w) => {
      const k = typeof w === 'number' ? w : 1;
      return [0, 1, 2].map((a) => pivot[a] + (q[a] - pivot[a]) * (1 + (p.value[a] - 1) * k));
    };
    transformSelection(ctx, scale);
    if (doc.mode !== 'EDIT') for (const obj of selectedObjects(doc)) obj.scale = obj.scale.map((s, k) => s * p.value[k]);
  } });
register({ id: 'transform.mirror', en: 'Mirror', ko: '미러', key: 'Ctrl+M', poll: transformPoll, props: [choice('axis', 'Axis', '축', 'X', ['X', 'Y', 'Z'])],
  exec: (ctx, p) => {
    const value = p.axis === 'X' ? [-1, 1, 1] : p.axis === 'Y' ? [1, -1, 1] : [1, 1, -1];
    const pivot = selectionPivot(ctx.doc);
    transformSelection(ctx, (q) => [pivot[0] + (q[0] - pivot[0]) * value[0], pivot[1] + (q[1] - pivot[1]) * value[1], pivot[2] + (q[2] - pivot[2]) * value[2]]);
    if (ctx.doc.mode === 'EDIT') { if (isMeshActive(ctx)) meshops.flipNormals(activeMesh(ctx)); }
    else for (const obj of selectedObjects(ctx.doc)) obj.scale = obj.scale.map((s, k) => s * value[k]);
  } });
register({ id: 'object.location_clear', icon: 'tool-move', en: 'Clear Location', ko: '위치 지우기', key: 'Alt+G', poll: hasSelected, exec: (ctx) => { for (const o of selectedObjects(ctx.doc)) o.location = [0, 0, 0]; } });
register({ id: 'object.rotation_clear', icon: 'tool-rotate', en: 'Clear Rotation', ko: '회전 지우기', key: 'Alt+R', poll: hasSelected, exec: (ctx) => { for (const o of selectedObjects(ctx.doc)) o.rotation = [0, 0, 0]; } });
register({ id: 'object.scale_clear', icon: 'tool-scale', en: 'Clear Scale', ko: '크기 지우기', key: 'Alt+S', poll: hasSelected, exec: (ctx) => { for (const o of selectedObjects(ctx.doc)) o.scale = [1, 1, 1]; } });
register({ id: 'view3d.snap_cursor_to_center', en: 'Cursor to World Origin', ko: '커서를 월드 원점으로', exec: (ctx) => { ctx.doc.cursor = [0, 0, 0]; } });
register({ id: 'view3d.snap_cursor_to_selected', en: 'Cursor to Selected', ko: '커서를 선택으로', poll: (ctx) => ctx.doc.selected.length > 0, exec: (ctx) => { ctx.doc.cursor = selectionPivot(ctx.doc); } });
register({ id: 'view3d.snap_selected_to_cursor', en: 'Selection to Cursor', ko: '선택을 커서로', poll: hasSelected, exec: (ctx) => { const c = ctx.doc.cursor; for (const o of selectedObjects(ctx.doc)) o.location = [...c]; } });

// ─────────────── edit mesh

// The mesh functions return the mesh for chaining; only 'CANCELLED' means anything to run().
register({ id: 'view3d.toggle_snap', en: 'Toggle Snapping', ko: '스냅 켜기·끄기', icon: 'snap', key: 'Shift+Tab', undo: false, exec: (ctx) => { ctx.doc.snap = { ...defaultSnap(), ...ctx.doc.snap }; ctx.doc.snap.enabled = !ctx.doc.snap.enabled; } });
register({ id: 'view3d.snap_target', en: 'Snap To', ko: '스냅 대상', icon: 'snap', undo: false, props: [choice('target', 'Target', '대상', 'INCREMENT', ['INCREMENT', 'VERTEX', 'EDGE', 'FACE', 'CENTER'])], exec: (ctx, p) => { ctx.doc.snap = { ...defaultSnap(), ...ctx.doc.snap, target: p.target, enabled: true }; } });
const MESH_ICONS = {
  select_mode: 'mesh-vertex', select_all: 'select-all', select_linked: 'select-linked', select_more: 'select-more', select_less: 'select-less', select_random: 'randomize', select_non_manifold: 'mesh-hole', loopcut: 'tool-loopcut', merge: 'merge', remove_doubles: 'merge',
  edge_face_add: 'mesh-face', bridge_edge_loops: 'mesh-connect', flip_normals: 'mesh-normal', normals_make_consistent: 'mesh-normal', shrink_fatten: 'mod-displace', vertices_smooth: 'mod-smooth', vertices_randomize: 'randomize', to_sphere: 'mod-cast', poke: 'mesh-split',
  triangulate: 'mod-triangulate', tris_to_quads: 'mesh-grid', shade_smooth: 'mod-smooth', shade_flat: 'mesh-face', mark_seam: 'seam', mark_sharp: 'sharp', mark_sharp_angle: 'sharp', crease: 'mesh-edge', rip: 'mesh-split', edge_slide: 'mesh-edge',
  normals_custom_set: 'mesh-normal', normals_set: 'mesh-normal', normals_rotate: 'mesh-normal', normals_reset: 'mesh-normal', normals_point_cursor: 'mesh-normal', normals_custom_clear: 'mesh-normal', skin_radius: 'mod-skin', subdivide: 'subdivide',
};
const meshOp = (id, en, ko, props, fn, extra = {}) => register({ id, en, ko, props, icon: MESH_ICONS[id.slice(5)], poll: inEdit, exec: (ctx, p) => (fn(activeMesh(ctx), p, ctx) === 'CANCELLED' ? 'CANCELLED' : undefined), ...extra });

meshOp('mesh.select_mode', 'Select Mode', '선택 모드', [choice('type', 'Type', '종류', 'VERT', ['VERT', 'EDGE', 'FACE'])], (m, p) => {
  switchMode(m, p.type.toLowerCase());
}, { undo: false });
meshOp('mesh.select_all', 'Select All', '모두 선택', [choice('action', 'Action', '동작', 'SELECT', ['SELECT', 'DESELECT', 'INVERT'])], (m, p) => {
  if (p.action === 'SELECT') selectAll(m); else if (p.action === 'DESELECT') selectNone(m); else meshops.selectInvert(m);
}, { key: 'A', undo: false, category: 'select' });
meshOp('mesh.select_linked', 'Select Linked', '연결 선택', [], meshops.selectLinked, { key: 'Ctrl+L', undo: false, category: 'select' });
meshOp('mesh.select_more', 'Select More', '더 선택', [], meshops.selectMore, { key: 'Ctrl+Num+', undo: false, category: 'select' });
meshOp('mesh.select_less', 'Select Less', '덜 선택', [], meshops.selectLess, { key: 'Ctrl+Num-', undo: false, category: 'select' });
meshOp('mesh.select_random', 'Select Random', '임의 선택', [num('ratio', 'Ratio', '비율', 0.5, 0, 1, 0.05), int('seed', 'Seed', '시드', 1, 0, 100000)], (m, p) => { meshops.selectRandom(m, p.ratio, p.seed); }, { category: 'select' });
meshOp('mesh.select_non_manifold', 'Select Non Manifold', '비다양체 선택', [], meshops.selectNonManifold, { undo: false, category: 'select' });
meshOp('mesh.extrude_individual', 'Extrude Individual', '개별 돌출', [num('offset', 'Offset', '거리', 1)], (m, p) => { meshops.extrudeIndividual(m, p.offset); }, { icon: 'tool-extrude' });
meshOp('mesh.inset', 'Inset Faces', '면 인셋', [num('thickness', 'Thickness', '두께', 0.1, 0, undefined, 0.01), num('depth', 'Depth', '깊이', 0, undefined, undefined, 0.01), { name: 'individual', en: 'Individual', ko: '개별', type: 'bool', default: false }], (m, p) => { if (p.individual || !meshtools.regionHasOutline(m)) meshops.insetFaces(m, p.thickness, p.depth); else meshtools.insetRegion(m, p.thickness, p.depth); }, { key: 'I', icon: 'tool-inset' });
meshOp('mesh.bevel', 'Bevel', '베벨', [num('width', 'Width', '폭', 0.1, 0, undefined, 0.01), int('segments', 'Segments', '세그먼트', 1, 1, 64), num('profile', 'Profile', '프로파일', 0.5, 0, 1, 0.05), choice('affect', 'Affect', '대상', 'EDGES', ['EDGES', 'VERTICES'])], (m, p) => { if (p.affect === 'VERTICES') meshtools.bevelVerts(m, p.width); else meshops.bevelEdges(m, p.width, { segments: p.segments, profile: p.profile }); }, { key: 'Ctrl+B', icon: 'tool-bevel' });
meshOp('mesh.loopcut', 'Loop Cut', '루프 컷', [int('a', 'Edge A', '엣지 A', -1, -1), int('b', 'Edge B', '엣지 B', -1, -1), int('cuts', 'Number of Cuts', '컷 수', 1, 1, 100), num('slide', 'Slide', '슬라이드', 0, -1, 1, 0.05)], (m, p) => {
  let [a, b] = [p.a, p.b];
  if (a < 0 || b < 0) {
    const quad = m.faces.find((f) => f.length === 4);
    if (!quad) return 'CANCELLED';
    [a, b] = [quad[0], quad[1]];
  }
  meshops.loopCut(m, a, b, p.cuts, p.slide);
  return undefined;
}, { key: 'Ctrl+R', icon: 'tool-loopcut' });
meshOp('mesh.bisect', 'Bisect', '이등분', [vec('point', 'Plane Point', '평면 위치'), vec('normal', 'Plane Normal', '평면 노멀', [0, 0, 1]), choice('clear', 'Clear', '지우기', 'NONE', ['NONE', 'INNER', 'OUTER']), bool('fill', 'Fill', '채우기')], (m, p) => { meshops.bisect(m, p.point, p.normal, { clear: p.clear === 'NONE' ? null : p.clear, fill: p.fill }); }, { icon: 'tool-knife' });
meshOp('mesh.delete', 'Delete', '삭제', [choice('type', 'Type', '종류', 'VERT', ['VERT', 'EDGE', 'FACE', 'ONLY_FACE'])], (m, p) => { meshops.deleteSelection(m, p.type); }, { key: 'X', icon: 'delete' });
meshOp('mesh.merge', 'Merge', '병합', [choice('type', 'Type', '종류', 'CENTER', ['CENTER', 'CURSOR', 'FIRST', 'LAST'])], (m, p, ctx) => { meshops.mergeVerts(m, p.type, ctx.doc.cursor); }, { key: 'M' });
meshOp('mesh.remove_doubles', 'Merge by Distance', '거리로 병합', [num('threshold', 'Distance', '거리', 0.0001, 0, undefined, 0.001)], (m, p) => { meshops.mergeByDistance(m, p.threshold, false); });
meshOp('mesh.edge_face_add', 'Make Edge/Face', '엣지/면 만들기', [], meshops.makeEdgeFace, { key: 'F' });
meshOp('mesh.bridge_edge_loops', 'Bridge Edge Loops', '엣지 루프 연결', [], (m) => (meshops.bridgeLoops(m) ? undefined : 'CANCELLED'));
meshOp('mesh.flip_normals', 'Flip Normals', '노멀 뒤집기', [], meshops.flipNormals);
meshOp('mesh.normals_make_consistent', 'Recalculate Normals', '노멀 다시 계산', [bool('inside', 'Inside', '안쪽')], (m, p) => { meshops.recalcNormals(m, p.inside); }, { key: 'Shift+N' });
meshOp('mesh.shrink_fatten', 'Shrink/Fatten', '축소/팽창', [num('value', 'Offset', '거리', 0.1, undefined, undefined, 0.01)], (m, p) => { meshops.shrinkFatten(m, p.value); }, { key: 'Alt+S' });
meshOp('mesh.vertices_smooth', 'Smooth Vertices', '꼭짓점 스무스', [num('factor', 'Factor', '강도', 0.5, 0, 1, 0.05), int('repeat', 'Repeat', '반복', 1, 1, 100)], (m, p) => { meshops.smoothVerts(m, p.factor, p.repeat); });
meshOp('mesh.vertices_randomize', 'Randomize', '무작위 이동', [num('amount', 'Amount', '양', 0.1, 0, undefined, 0.01), int('seed', 'Seed', '시드', 1, 0, 100000)], (m, p) => { meshops.randomizeVerts(m, p.amount, p.seed); });
meshOp('mesh.to_sphere', 'To Sphere', '구로 변형', [num('factor', 'Factor', '강도', 1, 0, 1, 0.05)], (m, p) => { meshops.toSphere(m, p.factor); });
meshOp('mesh.poke', 'Poke Faces', '면 찌르기', [num('offset', 'Offset', '거리', 0, undefined, undefined, 0.01)], (m, p) => { meshops.pokeFaces(m, p.offset); });
meshOp('mesh.triangulate', 'Triangulate Faces', '면 삼각분할', [], meshops.triangulateFaces);
meshOp('mesh.tris_to_quads', 'Tris to Quads', '삼각형을 사각형으로', [num('angle', 'Max Angle', '최대 각도', 40, 0, 180, 5)], (m, p) => { meshops.trisToQuads(m, p.angle); });
meshOp('mesh.duplicate', 'Duplicate', '복제', [], meshops.duplicateSelection, { key: 'Shift+D', icon: 'duplicate' });
meshOp('mesh.spin', 'Spin', '회전 돌출', [num('angle', 'Angle', '각도', 360, undefined, undefined, 5), int('steps', 'Steps', '단계', 12, 1, 256), vec('center', 'Center', '중심'), vec('axis', 'Axis', '축', [0, 0, 1])], (m, p) => { meshops.spin(m, p.angle, p.steps, p.center, p.axis); }, { icon: 'tool-spin' });
meshOp('mesh.shade_smooth', 'Shade Smooth', '부드러운 셰이딩', [], (m) => { m.smooth = true; });
meshOp('mesh.shade_flat', 'Shade Flat', '평면 셰이딩', [], (m) => { m.smooth = false; });
register({ id: 'mesh.separate', icon: 'mesh-split', en: 'Separate Selection', ko: '선택 분리', key: 'P', poll: inEdit,
  props: [choice('type', 'Type', '방식', 'SELECTED', ['SELECTED', 'MATERIAL', 'LOOSE'])],
  exec: (ctx, p) => {
    const doc = ctx.doc;
    const source = activeObject(doc);
    if (p.type !== 'SELECTED') return separateBy(doc, source, p.type).length ? undefined : 'CANCELLED';
    const mesh = source.data;
    const faces = selectedFaces(mesh);
    if (!faces.length) return 'CANCELLED';
    const copy = cloneMesh(mesh);
    const set = new Set(faces);
    copy.selMode = 'face';
    copy.selF = mesh.faces.map((_, f) => f).filter((f) => !set.has(f));
    meshops.deleteSelection(copy, 'FACE');
    const m2 = mesh;
    m2.selMode = 'face';
    m2.selF = faces;
    meshops.deleteSelection(m2, 'FACE');
    const { id, name, ...rest } = source;
    addObject(doc, { ...structuredClone({ ...rest, data: null }), data: copy, name });
    return undefined;
  } });

meshOp('mesh.mark_seam', 'Mark Seam', '심 표시', [bool('clear', 'Clear', '지우기')], (m, p, ctx) => { if (!meshops.markSelectedEdges(m, 'seam', p.clear ? null : true)) return 'CANCELLED'; unwrapAfterSeams(ctx); return undefined; });
meshOp('mesh.mark_sharp', 'Mark Sharp', '샤프 표시', [bool('clear', 'Clear', '지우기')], (m, p) => (meshops.markSelectedEdges(m, 'sharp', p.clear ? null : true) ? undefined : 'CANCELLED'));
meshOp('mesh.mark_sharp_angle', 'Sharp by Angle', '각도로 샤프 표시', [num('angle', 'Angle', '각도', 30, 0, 180, 5)], (m, p) => { meshops.markSharpByAngle(m, p.angle); });
meshOp('mesh.crease', 'Edge Crease', '엣지 크리즈', [num('value', 'Crease', '크리즈', 1, 0, 1, 0.1)], (m, p) => (meshops.markSelectedEdges(m, 'crease', p.value || null) ? undefined : 'CANCELLED'), { key: 'Shift+E' });
meshOp('mesh.rip', 'Rip', '찢기', [], (m) => (meshops.ripSelection(m) ? undefined : 'CANCELLED'), { key: 'V' });
meshOp('mesh.edge_slide', 'Edge Slide', '엣지 슬라이드', [num('factor', 'Factor', '비율', 0.5, -1, 1, 0.05)], (m, p) => (meshops.edgeSlide(m, p.factor) ? undefined : 'CANCELLED'));
meshOp('mesh.normals_custom_set', 'Set Custom Normals', '사용자 노멀 설정', [], meshops.setCustomNormalsFromShading);
meshOp('mesh.normals_point_cursor', 'Point Normals to Cursor', '노멀을 커서로', [bool('invert', 'Away', '반대로')], (m, p, ctx) => {
  const inv = new Matrix4().copy(worldMatrix(ctx.doc, activeObject(ctx.doc))).invert();
  const c = new Vector3(...ctx.doc.cursor).applyMatrix4(inv);
  if (!m.selV?.length) return 'CANCELLED';
  meshops.pointNormalsAt(m, [c.x, c.y, c.z], p.invert);
  return undefined;
});
const NORMAL_CORNERS = choice('corners', 'Corners', '코너', 'VERTEX', ['VERTEX', 'FACE']);
const normalOp = (id, en, ko, props, fn) => meshOp(id, en, ko, [NORMAL_CORNERS, ...props], (m, p) => (meshops.editNormals(m, p.corners, (n, f, k, all) => fn(n, p, m, f, k, all)) ? undefined : 'CANCELLED'));
normalOp('mesh.normals_set', 'Set Normals to Direction', '노멀을 방향으로', [vec('direction', 'Direction', '방향', [0, 0, 1], 0.1)], (n, p) => p.direction);
normalOp('mesh.normals_rotate', 'Rotate Normals', '노멀 회전', [choice('axis', 'Axis', '축', 'X', ['X', 'Y', 'Z']), num('angle', 'Angle', '각도', 15, -360, 360, 5)], (n, p) => {
  const q = new Vector3(...n).applyAxisAngle(new Vector3(p.axis === 'X' ? 1 : 0, p.axis === 'Y' ? 1 : 0, p.axis === 'Z' ? 1 : 0), (p.angle * Math.PI) / 180);
  return [q.x, q.y, q.z];
});
normalOp('mesh.normals_average', 'Merge Normals', '노멀 합치기', [], (n, p, m, f, k, all) => all.at(m.faces[f][k]));
normalOp('mesh.normals_split', 'Split Normals', '노멀 나누기', [], (n, p, m, f) => faceNormal(m, m.faces[f]));
normalOp('mesh.normals_smooth', 'Smooth Normals', '노멀 부드럽게', [num('factor', 'Factor', '비율', 0.5, 0, 1, 0.05)], (n, p, m, f, k, all) => v3.lerp(n, v3.norm(all.around(m.faces[f][k])), p.factor));
normalOp('mesh.normals_reset', 'Reset Normals', '노멀 초기화', [], (n, p, m, f, k, all) => all.plain(f, k));
meshOp('mesh.normals_custom_clear', 'Clear Custom Normals', '사용자 노멀 지우기', [], meshops.clearCustomNormals);
meshOp('mesh.skin_radius', 'Skin Radius', '스킨 반지름', [num('radius', 'Radius', '반지름', 0.25, 0.001, undefined, 0.01)], (m, p) => {
  if (!m.selV?.length) return 'CANCELLED';
  m.skin ??= {};
  for (const i of m.selV) m.skin[i] = p.radius;
  return undefined;
});
register({ id: 'wm.proportional_set', en: 'Proportional Editing', ko: '비례 편집', icon: 'proportional', key: 'O', undo: false, props: [bool('enabled', 'Enabled', '사용', true), num('size', 'Size', '크기', 1, 0.001, undefined, 0.1), choice('falloff', 'Falloff', '감쇠', 'SMOOTH', meshops.PROPORTIONAL_FALLOFFS), bool('connected', 'Connected Only', '연결된 것만')],
  exec: (ctx, p) => { ctx.doc.proportional = { enabled: p.enabled, size: p.size, falloff: p.falloff, connected: p.connected }; } });

// ─────────────── UV

registerUVUnwrapOps(register, { num, int, bool, choice, deg, hidden });

// ─────────────── images and texture paint

const makeImage = (ctx, name, width, height, color) => {
  const buffer = createImageBuffer(width, height, color);
  const dataUrl = ctx.encodeImage?.(buffer) ?? encodePNGDataUrl(buffer);
  const image = { id: newId('img'), name, dataUrl, width, height };
  ctx.doc.images.push(image);
  if (ctx.images) ctx.images[image.id] = { src: dataUrl, ...buffer, version: 0 };
  return image;
};
// ── paint layers: an image made of several, bottom first. The image itself is always what they give together.
const paintImage = (ctx, id) => ctx.doc.images.find((i) => i.id === id) ?? ctx.doc.images.at(-1);
const layerPoll = (ctx) => ctx.doc.images.length > 0;
const IMAGE_PROP = { name: 'image', type: 'string', def: '', hidden: true };
const encodeBuffer = (ctx, buffer) => ctx.encodeImage?.(buffer) ?? encodePNGDataUrl(buffer);
/** Puts the layers together again after one of them, or its settings, changed. */
export function refreshLayers(ctx, image) {
  const entry = ctx.images?.[image.id];
  if (!entry?.layers || !image.layers) return;
  flattenLayers(image.layers.map((l) => ({ ...l, rgba: entry.layers[l.id]?.rgba })), entry);
  plainAgain(image, entry);
  image.dataUrl = encodeBuffer(ctx, entry);
  entry.src = image.dataUrl;
  entry.version = (entry.version ?? 0) + 1;
}
const addLayer = (ctx, image, name, rgba, dataUrl = null) => {
  const layer = { id: newId('il'), name, opacity: 1, blend: 'MIX', hide: false, dataUrl: dataUrl ?? encodeBuffer(ctx, { width: image.width, height: image.height, rgba }) };
  image.layers.push(layer);
  const entry = ctx.images?.[image.id];
  if (entry) (entry.layers ??= {})[layer.id] = { src: layer.dataUrl, rgba };
  return layer;
};
register({ id: 'image.layer_add', en: 'Add Paint Layer', ko: '페인트 레이어 추가', icon: 'add', poll: layerPoll, props: [IMAGE_PROP],
  exec: (ctx, p) => {
    const image = paintImage(ctx, p.image);
    const entry = ctx.images?.[image.id];
    image.width ??= entry?.width; image.height ??= entry?.height;
    if (!image.width) return 'CANCELLED';
    if (entry?.data && !image.layers) { ctx.problem = { code: 'LIGHT', en: 'A picture in floating point has no paint layers: they hold 8 bits a channel', ko: '부동소수점 그림에는 페인트 레이어를 쓸 수 없습니다: 레이어는 채널마다 8비트만 담습니다' }; throw new Error(ctx.problem.en); }
    if (!image.layers) { image.layers = []; addLayer(ctx, image, 'Base', entry ? new Uint8ClampedArray(entry.rgba) : null, image.dataUrl); }
    addLayer(ctx, image, `Layer ${image.layers.length}`, new Uint8ClampedArray(image.width * image.height * 4));
    image.activeLayer = image.layers.length - 1;
    return undefined;
  } });
register({ id: 'image.layer_remove', en: 'Remove Paint Layer', ko: '페인트 레이어 제거', icon: 'delete', poll: layerPoll, props: [IMAGE_PROP, int('index', 'Index', '순서', 0, 0)],
  exec: (ctx, p) => { const image = paintImage(ctx, p.image); if ((image.layers?.length ?? 0) < 2 || !image.layers[p.index]) return 'CANCELLED'; image.layers.splice(p.index, 1); image.activeLayer = Math.min(image.activeLayer ?? 0, image.layers.length - 1); refreshLayers(ctx, image); return undefined; } });
register({ id: 'image.layer_move', en: 'Move Paint Layer', ko: '페인트 레이어 이동', poll: layerPoll, props: [IMAGE_PROP, int('index', 'Index', '순서', 0, 0), int('by', 'By', '이동', 1, -100, 100)],
  exec: (ctx, p) => { const image = paintImage(ctx, p.image); const to = p.index + p.by; if (!image.layers?.[p.index] || !image.layers[to]) return 'CANCELLED'; image.layers.splice(to, 0, image.layers.splice(p.index, 1)[0]); image.activeLayer = to; refreshLayers(ctx, image); return undefined; } });
register({ id: 'image.layer_flatten', en: 'Flatten Paint Layers', ko: '페인트 레이어 합치기', poll: layerPoll, props: [IMAGE_PROP],
  exec: (ctx, p) => { const image = paintImage(ctx, p.image); if (!image.layers) return 'CANCELLED'; refreshLayers(ctx, image); delete image.layers; delete image.activeLayer; const entry = ctx.images?.[image.id]; if (entry) delete entry.layers; return undefined; } });
register({ id: 'paint.add_texture', en: 'Add Paint Texture', ko: '칠할 텍스처 추가', icon: 'tool-brush', poll: isMeshActive, props: [int('size', 'Size', '크기', 1024, 8, 8192), vec('color', 'Color', '색', [0.8, 0.8, 0.8], 0.05)],
  exec: (ctx, p) => {
    const doc = ctx.doc;
    const obj = activeObject(doc);
    // Faces sharing UV space would all show the same paint.
    if (!obj.data.uvs?.every(Boolean) || uvOverlap(obj.data) > 0.02) unwrapSeams(obj.data);
    let mat = getMaterial(doc, obj.materials.find(Boolean));
    if (!mat) {
      mat = defaultMaterial(`Material.${String(doc.materials.length).padStart(3, '0')}`);
      doc.materials.push(mat);
      if (obj.materials.length) obj.materials[0] = mat.id; else obj.materials.push(mat.id);
    }
    mat.useNodes = true;
    mat.nodes ??= defaultShaderGraph(mat);
    const bsdf = mat.nodes.nodes.find((n) => n.type === 'BSDF_PRINCIPLED');
    if (!bsdf) return 'CANCELLED';
    const image = makeImage(ctx, `${obj.name} Base Color`, p.size, p.size, [...p.color, 1]);
    const node = createNode('TEX_IMAGE', bsdf.x - 280, bsdf.y, { image: image.id });
    mat.nodes.nodes.push(node);
    addLink(mat.nodes, node.id, 'Color', bsdf.id, 'Base Color');
    return undefined;
  } });

// ─────────────── sculpt helpers

registerMeshAlgoOps(register, { num, int, bool, choice });
registerSculptOps(register, { num, int, bool, choice, flags, deg, hidden, getOp });
registerPaintOps(register, { num, int, bool, choice, hidden, getOp });
registerStrokeOps(register, { int, bool, choice, hidden });
registerBrushOps(register, { num, int, bool, choice, hidden });
registerUVSculptOps(register, { bool, choice, hidden });
register({ id: 'object.voxel_remesh', icon: 'mod-remesh', en: 'Voxel Remesh', ko: '복셀 리메시', key: 'Ctrl+R', poll: isMeshActive, props: [num('voxelSize', 'Voxel Size', '복셀 크기', 0.1, 0.005, undefined, 0.01)],
  fromContext: (ctx) => { const size = activeObject(ctx.doc).data.remeshVoxelSize; return size ? { voxelSize: size } : {}; },
  exec: (ctx, p) => {
    const obj = activeObject(ctx.doc);
    if (!obj.data.faces.length) return 'CANCELLED';
    const kept = obj.data.remeshVoxelSize;
    obj.data = voxelRemesh(obj.data, { voxel: p.voxelSize, smooth: true });
    if (kept) obj.data.remeshVoxelSize = kept;
    return undefined;
  } });

// ─────────────── modifiers and constraints

const modPoll = (ctx) => { const o = activeObject(ctx.doc); return o && (GEOMETRY_TYPES.has(o.type) || o.type === 'VOLUME' || o.type === 'GPENCIL') && ctx.doc.mode === 'OBJECT'; };

register({ id: 'object.modifier_add', en: 'Add Modifier', ko: '모디파이어 추가', icon: 'modifier', poll: modPoll, props: [choice('type', 'Type', '종류', 'SUBSURF', Object.keys(MODIFIERS))],
  exec: (ctx, p) => {
    // Volumes have modifiers of their own, and drawings theirs (gpencil.modifier_add); node trees work on anything.
    const { type } = activeObject(ctx.doc);
    if (p.type !== 'NODES' && ((MODIFIERS[p.type].on === 'VOLUME') !== (type === 'VOLUME') || type === 'GPENCIL')) return 'CANCELLED';
    const obj = activeObject(ctx.doc);
    const mod = createModifier(p.type);
    mod.name = freeName(obj.modifiers.map((m) => m.name), mod.name);
    if (p.type === 'NODES') mod.graph = defaultGeometryGraph();
    obj.modifiers.push(mod);
    obj.activeModifier = mod.name;
    return undefined;
  } });
/** Takes the pose a modifier starts from: the hook's place, the cage or surface as it is now. False when there is nothing to take. */
export function bindNow(doc, obj, mod) {
  let bound = null;
  // A drawing has no mesh to bind: its hook only needs to know where the other object is.
  if (obj.type === 'GPENCIL') { bound = mod.object == null ? null : hookRest(doc, obj, mod.object); if (bound) mod.bound = bound; return Boolean(bound); }
  evaluatedMesh(doc, obj, { bind: { mod, found: (mesh, ctx) => { bound = bindModifier(mesh, mod, ctx); } } });
  if (!bound) return false;
  mod.bound = bound;
  return true;
}
register({ id: 'object.modifier_bind', en: 'Bind Modifier', ko: '모디파이어 바인드', poll: modPoll, props: [int('index', 'Index', '순서', 0, 0), bool('unbind', 'Unbind', '바인드 해제')],
  exec: (ctx, p) => {
    const obj = activeObject(ctx.doc);
    const mod = obj.modifiers[p.index];
    if (!mod || !MODIFIERS[mod.type].bind) return 'CANCELLED';
    if (p.unbind) { if (!mod.bound) return 'CANCELLED'; delete mod.bound; return undefined; }
    return bindNow(ctx.doc, obj, mod) ? undefined : 'CANCELLED';
  } });
register({ id: 'object.hook_add', en: 'Hook to New Object', ko: '새 오브젝트에 훅', icon: 'mod-hook', poll: (ctx) => inEdit(ctx) && activeMesh(ctx).selV?.length > 0,
  exec: (ctx) => {
    const doc = ctx.doc;
    const obj = activeObject(doc);
    const sel = [...obj.data.selV];
    const middle = new Vector3();
    for (const i of sel) middle.add(new Vector3(...obj.data.verts[i]));
    middle.multiplyScalar(1 / sel.length).applyMatrix4(worldMatrix(doc, obj));
    const empty = addObject(doc, { type: 'EMPTY', name: 'Hook', collection: obj.collection, location: [middle.x, middle.y, middle.z], data: { display: 'PLAIN_AXES', size: 0.5 } });
    const mod = { ...createModifier('HOOK', `Hook-${empty.name}`), object: empty.id, verts: sel };
    // Hooks come before the generators, as the vertices they hold are the mesh's own.
    const at = obj.modifiers.findIndex((m) => m.type !== 'HOOK');
    obj.modifiers.splice(at < 0 ? obj.modifiers.length : at, 0, mod);
    bindNow(doc, obj, mod);
  } });
register({ id: 'object.modifier_update', en: 'Use All Modifier Settings', ko: '모디파이어 설정 모두 쓰기', poll: modPoll, props: [int('index', 'Index', '순서', 0, 0)],
  exec: (ctx, p) => { const mod = activeObject(ctx.doc).modifiers[p.index]; return mod && renewModifier(mod) ? undefined : 'CANCELLED'; } });
register({ id: 'object.modifier_remove', en: 'Remove Modifier', ko: '모디파이어 제거', poll: modPoll, props: [int('index', 'Index', '순서', 0, 0)], exec: (ctx, p) => { activeObject(ctx.doc).modifiers.splice(p.index, 1); } });
register({ id: 'object.modifier_move', en: 'Move Modifier', ko: '모디파이어 이동', poll: modPoll, props: [int('index', 'Index', '순서', 0, 0), int('to', 'To', '대상', 0, 0)],
  exec: (ctx, p) => {
    const list = activeObject(ctx.doc).modifiers;
    if (p.to < 0 || p.to >= list.length) return 'CANCELLED';
    const [m] = list.splice(p.index, 1);
    list.splice(p.to, 0, m);
    return undefined;
  } });
register({ id: 'object.modifier_apply', en: 'Apply Modifier', ko: '모디파이어 적용', poll: (ctx) => modPoll(ctx) && isMeshActive(ctx), props: [int('index', 'Index', '순서', 0, 0)],
  exec: (ctx, p) => {
    const doc = ctx.doc;
    const obj = activeObject(doc);
    makeOwn(doc, obj);
    const upTo = obj.modifiers.slice(0, p.index + 1);
    const rest = obj.modifiers.slice(p.index + 1);
    obj.modifiers = upTo;
    const out = evaluatedMesh(doc, obj);
    if (out.materials) obj.materials = out.materials;
    obj.data = ownData(out);
    obj.modifiers = rest;
    void evaluateMesh;
  } });
register({ id: 'object.constraint_add', en: 'Add Constraint', ko: '컨스트레인트 추가', poll: hasActive, props: [choice('type', 'Type', '종류', 'COPY_LOCATION', Object.keys(CONSTRAINTS))], exec: (ctx, p) => { const o = activeObject(ctx.doc); const c = createConstraint(p.type); c.name = freeName(o.constraints.map((x) => x.name), c.name); o.constraints.push(c); o.activeConstraint = c.name; } });
/**
 * A transform cache from an Alembic file's bytes: every transform at every sample, one frame apart from frame 1.
 * When the active object has a Transform Cache constraint without a cache, it takes this one, at the path named like it.
 */
export function addTransformCache(doc, name, bytes) {
  const read = readABCTransforms(bytes);
  const cache = { id: newId('cache'), name, start: 1, count: read.count, samples: read.samples };
  (doc.caches ??= []).push(cache);
  const o = activeObject(doc);
  for (const c of o?.constraints ?? []) {
    if (c.type !== 'TRANSFORM_CACHE' || c.cache) continue;
    c.cache = cache.id;
    const paths = Object.keys(cache.samples);
    c.objectPath = paths.find((p) => p.endsWith(`/${o.name}`)) ?? paths[0] ?? '';
  }
  return cache;
}
register({ id: 'cachefile.remove', en: 'Remove Cache File', ko: '캐시 파일 제거', props: [{ name: 'cache', type: 'string', def: '', hidden: true }], poll: (ctx) => Boolean(ctx.doc.caches?.length),
  exec: (ctx, p) => {
    const doc = ctx.doc;
    doc.caches = (doc.caches ?? []).filter((c) => c.id !== p.cache);
    for (const o of doc.objects) for (const c of o.constraints ?? []) if (c.type === 'TRANSFORM_CACHE' && c.cache === p.cache) { c.cache = ''; c.objectPath = ''; }
  } });
register({ id: 'object.constraint_remove', en: 'Remove Constraint', ko: '컨스트레인트 제거', poll: hasActive, props: [int('index', 'Index', '순서', 0, 0)], exec: (ctx, p) => { activeObject(ctx.doc).constraints.splice(p.index, 1); } });

// ─────────────── light groups (View Layer › Light Groups)

const lightGroupsOf = (doc) => (activeLayer(doc).lightGroups ??= []);
const usedLightGroups = (doc) => [...new Set([...doc.objects.map((o) => o.lightGroup), doc.world.lightGroup].filter(Boolean))];
register({ id: 'scene.view_layer_add_lightgroup', en: 'Add Light Group', ko: '라이트 그룹 추가', props: [{ name: 'name', en: 'Name', ko: '이름', type: 'string', def: '' }],
  exec: (ctx, p) => {
    const list = lightGroupsOf(ctx.doc);
    const base = p.name || 'Lightgroup';
    let name = base;
    for (let i = 1; list.some((g) => g.name === name); i++) name = `${base}.${String(i).padStart(3, '0')}`;
    list.push({ name });
  } });
register({ id: 'scene.view_layer_remove_lightgroup', en: 'Remove Light Group', ko: '라이트 그룹 제거', props: [int('index', 'Index', '순서', 0, 0)], poll: (ctx) => Boolean(activeLayer(ctx.doc).lightGroups?.length),
  exec: (ctx, p) => { lightGroupsOf(ctx.doc).splice(p.index, 1); } });
register({ id: 'scene.view_layer_add_used_lightgroups', en: 'Add Used Light Groups', ko: '사용 중인 라이트 그룹 추가',
  exec: (ctx) => { const list = lightGroupsOf(ctx.doc); for (const name of usedLightGroups(ctx.doc)) if (!list.some((g) => g.name === name)) list.push({ name }); } });
register({ id: 'scene.view_layer_remove_unused_lightgroups', en: 'Remove Unused Light Groups', ko: '쓰지 않는 라이트 그룹 제거',
  exec: (ctx) => { const used = new Set(usedLightGroups(ctx.doc)); activeLayer(ctx.doc).lightGroups = lightGroupsOf(ctx.doc).filter((g) => used.has(g.name)); } });

// ─────────────── materials, world, nodes

/** What a new material of a volume is: a Principled Volume that reads the grids. */
const volumeGraph = () => { const [node, out] = [createNode('VOLUME_PRINCIPLED', 240, 80), createNode('OUTPUT_MATERIAL', 560, 80)]; return addLink({ kind: 'SHADER', nodes: [node, out], links: [] }, node.id, 'Volume', out.id, 'Volume'); };
const matPoll = (ctx) => { const o = activeObject(ctx.doc); return o && (GEOMETRY_TYPES.has(o.type) || o.type === 'VOLUME' || o.type === 'GPENCIL'); };
register({ id: 'material.new', en: 'New Material', ko: '새 재질', icon: 'material', poll: matPoll, exec: (ctx) => { const m = defaultMaterial(`Material.${String(ctx.doc.materials.length).padStart(3, '0')}`); ctx.doc.materials.push(m); const o = activeObject(ctx.doc); if (o.type === 'VOLUME') Object.assign(m, { useNodes: true, nodes: volumeGraph() }); if (o.type === 'GPENCIL') m.gp = { color: [0, 0, 0] }; if (o.materials.length) o.materials[ctx.activeSlot ?? 0] = m.id; else o.materials.push(m.id); } });
register({ id: 'object.material_slot_add', en: 'Add Material Slot', ko: '재질 슬롯 추가', poll: matPoll, exec: (ctx) => { activeObject(ctx.doc).materials.push(null); } });
register({ id: 'object.material_slot_remove', en: 'Remove Material Slot', ko: '재질 슬롯 제거', poll: matPoll, props: [int('index', 'Index', '순서', 0, 0)], exec: (ctx, p) => { const o = activeObject(ctx.doc); if (o.materials.splice(p.index, 1).length && o.type === 'GPENCIL') mapSlots(o.data, (m) => (m >= p.index ? Math.max(0, m - 1) : m)); } });
register({ id: 'object.material_slot_assign', en: 'Assign to Selection', ko: '선택에 지정', poll: (ctx) => inEdit(ctx) || editing(ctx, 'TEXT') || editing(ctx, 'CURVE') || editing(ctx, 'SURFACE') || editing(ctx, 'GPENCIL'), props: [int('slot', 'Slot', '슬롯', 0, 0)],
  exec: (ctx, p) => {
    const own = activeObject(ctx.doc); if (own.type === 'GPENCIL') return setSlot(ctx, p.slot) ? undefined : 'CANCELLED'; if (own.type === 'TEXT') return setTextMaterial(own.data, p.slot) ? undefined : 'CANCELLED';
    if (own.type !== 'MESH') { const d = own.data; const list = (d.splines ?? [d, ...(d.more ?? [])]).filter((s) => s.sel?.some(Boolean)); for (const s of list) { if (p.slot) s.material = p.slot; else delete s.material; } return list.length ? undefined : 'CANCELLED'; }
    const m = activeMesh(ctx);
    m.faceMat ??= m.faces.map(() => 0);
    for (const f of selectedFaces(m)) m.faceMat[f] = p.slot;
    return undefined;
  } });
register({ id: 'material.use_nodes', en: 'Use Nodes', ko: '노드 사용', poll: (ctx) => { const o = activeObject(ctx.doc); return o && o.materials.some(Boolean); },
  exec: (ctx) => {
    const id = activeObject(ctx.doc).materials.find(Boolean);
    const mat = getMaterial(ctx.doc, id);
    mat.useNodes = true;
    mat.nodes ??= defaultShaderGraph(mat);
  } });
register({ id: 'world.use_nodes', en: 'Use World Nodes', ko: '월드 노드 사용', exec: (ctx) => { const w = ctx.doc.world; w.useNodes = true; w.nodes ??= defaultWorldGraph(w.color, w.strength); } });
register({ id: 'light.use_nodes', en: 'Use Light Nodes', ko: '조명 노드 사용', poll: (ctx) => activeObject(ctx.doc)?.type === 'LIGHT', exec: (ctx) => { const l = activeObject(ctx.doc).data; l.useNodes = true; l.nodes ??= defaultLightGraph(); } });
register({ id: 'compositor.use_nodes', en: 'Use Compositor Nodes', ko: '컴포지터 노드 사용', exec: (ctx) => { ctx.doc.compositorEnabled = true; ctx.doc.compositor ??= defaultCompositorGraph(); } });

// ─────────────── animation

registerAnimKeyOps(register);
registerChannelOps(register);
registerMarkerOps(register);
registerNlaOps(register);
registerBakeOps(register);
registerKeyingOps(register);
registerSlotOps(register);
const curvePoll = (ctx) => Object.keys(activeObject(ctx.doc)?.anim?.fcurves ?? {}).length > 0;
register({ id: 'graph.modifier_add', en: 'Add F-Curve Modifier', ko: 'F-커브 모디파이어 추가', poll: curvePoll, props: [{ name: 'path', en: 'Path', ko: '경로', type: 'string', def: 'location.0' }, choice('type', 'Type', '종류', 'CYCLES', Object.keys(anim.FCURVE_MODIFIERS))],
  exec: (ctx, p) => { const a = activeObject(ctx.doc).anim; if (!a.fcurves[p.path]) return 'CANCELLED'; ((a.modifiers ??= {})[p.path] ??= []).push(anim.defaultFModifier(p.type)); setFrame(ctx.doc, ctx.doc.frame); return undefined; } });
register({ id: 'graph.modifier_remove', en: 'Remove F-Curve Modifier', ko: 'F-커브 모디파이어 제거', poll: curvePoll, props: [{ name: 'path', en: 'Path', ko: '경로', type: 'string', def: 'location.0' }, int('index', 'Index', '순서', 0, 0)],
  exec: (ctx, p) => { const list = activeObject(ctx.doc).anim.modifiers?.[p.path]; if (!list?.[p.index]) return 'CANCELLED'; list.splice(p.index, 1); setFrame(ctx.doc, ctx.doc.frame); return undefined; } });
register({ id: 'graph.extrapolation_set', en: 'Set Extrapolation', ko: '외삽 설정', poll: curvePoll, props: [{ name: 'path', en: 'Path', ko: '경로', type: 'string', def: 'location.0' }, choice('type', 'Type', '종류', 'LINEAR', ['CONSTANT', 'LINEAR'])],
  exec: (ctx, p) => { const a = activeObject(ctx.doc).anim; (a.extrapolation ??= {})[p.path] = p.type; setFrame(ctx.doc, ctx.doc.frame); } });
register({ id: 'screen.frame_set', en: 'Set Frame', ko: '프레임 설정', undo: false, props: [int('frame', 'Frame', '프레임', 1)], exec: (ctx, p) => { setFrame(ctx.doc, p.frame); } });
register({ id: 'screen.frame_offset', en: 'Step Frame', ko: '프레임 이동', undo: false, props: [int('delta', 'Delta', '이동', 1)], exec: (ctx, p) => { setFrame(ctx.doc, ctx.doc.frame + p.delta); } });
register({ id: 'screen.frame_jump', en: 'Jump to End', ko: '끝으로 이동', undo: false, props: [bool('end', 'End', '끝')], exec: (ctx, p) => { const [from, to] = ctx.doc.previewRange ?? [ctx.doc.frameStart, ctx.doc.frameEnd]; setFrame(ctx.doc, p.end ? to : from); } });
register({ id: 'object.driver_add', en: 'Add Driver', ko: '드라이버 추가', poll: hasActive, props: [{ name: 'path', en: 'Path', ko: '경로', type: 'string', def: 'location.2' }, { name: 'expression', en: 'Expression', ko: '식', type: 'string', def: 'sin(frame / 10)' }], exec: (ctx, p) => { (activeObject(ctx.doc).drivers ??= []).push({ path: p.path, expression: p.expression, variables: [] }); } });
register({ id: 'object.shape_key_add', en: 'Add Shape Key', ko: '셰이프 키 추가', poll: isMeshActive, exec: (ctx) => { const m = activeMesh(ctx); (m.shapeKeys ??= []).push({ name: `Key ${m.shapeKeys.length + 1}`, value: 0, verts: m.verts.map((v) => [...v]) }); } });
register({ id: 'object.vertex_group_add', en: 'Add Vertex Group', ko: '꼭짓점 그룹 추가', poll: (ctx) => isMeshActive(ctx) || activeObject(ctx.doc)?.type === 'LATTICE', exec: (ctx) => { const m = activeMesh(ctx); (m.vgroups ??= []).push({ name: `Group${m.vgroups.length ? `.${String(m.vgroups.length).padStart(3, '0')}` : ''}`, w: {} }); } });
register({ id: 'object.vertex_group_assign', en: 'Assign to Vertex Group', ko: '꼭짓점 그룹에 지정', poll: (ctx) => inEdit(ctx) || editing(ctx, 'LATTICE'), props: [int('group', 'Group', '그룹', 0, 0), num('weight', 'Weight', '가중치', 1, 0, 1, 0.05)],
  exec: (ctx, p) => { const m = activeMesh(ctx); const g = m.vgroups?.[p.group]; if (!g) return 'CANCELLED'; for (const i of m.res ? (m.sel ?? []).flatMap((x, i) => (x ? [i] : [])) : m.selV ?? []) g.w[i] = p.weight; return undefined; } });

// ─────────────── armatures

const armPoll = (ctx) => activeObject(ctx.doc)?.type === 'ARMATURE';
register({ id: 'armature.bone_add', en: 'Add Bone', ko: '본 추가', poll: armPoll, props: [bool('connected', 'Extrude from Last', '마지막 본에서 돌출', true)],
  exec: (ctx, p) => {
    const arm = activeObject(ctx.doc).data;
    const last = arm.bones.length - 1;
    const base = p.connected && last >= 0 ? arm.bones[last] : null;
    const head = base ? [...base.tail] : [0, 0, 0];
    const dir = base ? v3.sub(base.tail, base.head) : [0, 0, 1];
    arm.bones.push(freshBone(`Bone.${String(arm.bones.length).padStart(3, '0')}`, head, v3.add(head, dir), base ? last : null));
  } });
register({ id: 'pose.ik_solve', en: 'Solve IK', ko: 'IK 풀기', poll: armPoll, props: [int('bone', 'Bone', '본', 0, 0), vec('target', 'Target', '목표', [0, 0, 1]), int('chain', 'Chain Length', '체인 길이', 2, 1, 32)],
  exec: (ctx, p) => { solveIK(activeObject(ctx.doc).data, p.bone, p.target, p.chain); } });
const boneProps = [int('bone', 'Bone', '본', 0, 0)];
register({ id: 'pose.ik_add', en: 'Add IK to Bone', ko: '본에 IK 추가', poll: armPoll, props: [...boneProps, { name: 'target', en: 'Target', ko: '목표', type: 'string', def: '' }, int('chain', 'Chain Length', '체인 길이', 2, 1, 32)],
  exec: (ctx, p) => { const b = activeObject(ctx.doc).data.bones[p.bone]; if (!b) return 'CANCELLED'; const names = iksOf(b).map((x) => x.name ?? 'IK'); addIK(b, { ...structuredClone(IK_SETTINGS), target: p.target || null, chain: p.chain, ...(names.length ? { name: freeName(names, 'IK') } : {}) }); return undefined; } });
register({ id: 'pose.constraint_add', en: 'Add Bone Constraint', ko: '본 컨스트레인트 추가', poll: armPoll, props: [...boneProps, choice('type', 'Type', '종류', 'COPY_ROTATION', Object.keys(BONE_CONSTRAINTS))],
  exec: (ctx, p) => { const b = activeObject(ctx.doc).data.bones[p.bone]; if (!b) return 'CANCELLED'; (b.constraints ??= []).push(createBoneConstraint(p.type)); return undefined; } });
/** A constraint of the active object, or of one of its bones where `bone` is one. */
const constraintAt = (ctx, p) => { const obj = activeObject(ctx.doc); const list = p.bone >= 0 ? obj?.data?.bones?.[p.bone]?.constraints : obj?.constraints; return { obj, c: list?.[p.index] }; };
const whichConstraint = [int('index', 'Index', '순서', 0, 0), int('bone', 'Bone', '본', -1, -1)];
register({ id: 'object.constraint_update', en: 'Use All Constraint Settings', ko: '컨스트레인트 설정 모두 쓰기', poll: hasActive, props: whichConstraint,
  exec: (ctx, p) => { const { c } = constraintAt(ctx, p); if (!c) return 'CANCELLED'; renewConstraint(c, p.bone >= 0); return undefined; } });
register({ id: 'constraint.childof_set_inverse', en: 'Set Inverse', ko: '역행렬 설정', poll: hasActive, props: whichConstraint,
  exec: (ctx, p) => { const { obj, c } = constraintAt(ctx, p); return c?.type === 'CHILD_OF' && tieChildOf(ctx.doc, obj, c, p.bone >= 0 ? { arm: obj.data, index: p.bone } : null) ? undefined : 'CANCELLED'; } });
register({ id: 'constraint.childof_clear_inverse', en: 'Clear Inverse', ko: '역행렬 지우기', poll: hasActive, props: whichConstraint,
  exec: (ctx, p) => { const { c } = constraintAt(ctx, p); if (c?.type !== 'CHILD_OF') return 'CANCELLED'; c.inverse = null; return undefined; } });
register({ id: 'pose.constraint_remove', en: 'Remove Bone Constraint', ko: '본 컨스트레인트 제거', poll: armPoll, props: [...boneProps, int('index', 'Index', '순서', 0, 0)],
  exec: (ctx, p) => { const b = activeObject(ctx.doc).data.bones[p.bone]; if (!b?.constraints?.[p.index]) return 'CANCELLED'; b.constraints.splice(p.index, 1); return undefined; } });
register({ id: 'pose.ik_clear', en: 'Remove IK', ko: 'IK 제거', poll: armPoll, props: [...boneProps, int('index', 'Index (-1: all)', '순서 (-1: 모두)', -1, -1)],
  exec: (ctx, p) => { const arm = activeObject(ctx.doc).data; const b = arm.bones[p.bone]; if (!b || p.index >= iksOf(b).length) return 'CANCELLED'; if (p.index < 0) setIKs(b, []); else removeIK(b, p.index, arm.anim, p.bone); return undefined; } });
register({ id: 'pose.paths_calculate', en: 'Calculate Bone Path', ko: '본 경로 계산', icon: 'curve', poll: armPoll, props: [...boneProps, int('start', 'Start', '시작', 1), int('end', 'End', '끝', 250), int('step', 'Step', '간격', 1, 1)],
  exec: (ctx, p) => { const o = activeObject(ctx.doc); const b = o.data.bones[p.bone]; if (!b) return 'CANCELLED'; b.motionPath = calculateMotionPath(ctx.doc, o, { start: p.start, end: Math.max(p.start, p.end), step: p.step, bone: p.bone }); return undefined; } });
register({ id: 'pose.paths_clear', en: 'Clear Bone Paths', ko: '본 경로 지우기', icon: 'clear', poll: armPoll, exec: (ctx) => { for (const b of activeObject(ctx.doc).data.bones) b.motionPath = null; } });


// ─────────────── physics

const addTo = (key, make) => (ctx) => { const o = activeObject(ctx.doc); o[key] = o[key] ? null : make(); };
register({ id: 'rigidbody.object_add', en: 'Rigid Body', ko: '강체', icon: 'physics', poll: isMeshActive, props: [choice('type', 'Type', '종류', 'ACTIVE', ['ACTIVE', 'PASSIVE'])], exec: (ctx, p) => { if (ctx.doc.rigidWorld === null) ctx.doc.rigidWorld = defaultRigidWorld(); activeObject(ctx.doc).rigidBody = defaultRigidBody(p.type); } });
register({ id: 'rigidbody.constraint_add', en: 'Rigid Body Constraint', ko: '강체 제약', icon: 'constraint', poll: (ctx) => Boolean(activeObject(ctx.doc)), props: [choice('type', 'Type', '종류', 'FIXED', RIGID_CONSTRAINT_TYPES)], exec: (ctx, p) => { activeObject(ctx.doc).rigidConstraint = defaultRigidConstraint(p.type); } });
register({ id: 'rigidbody.constraint_remove', en: 'Remove Rigid Body Constraint', ko: '강체 제약 제거', poll: (ctx) => Boolean(activeObject(ctx.doc)?.rigidConstraint), exec: (ctx) => { activeObject(ctx.doc).rigidConstraint = null; } });
register({
  id: 'rigidbody.connect', en: 'Connect', ko: '연결', icon: 'constraint', poll: (ctx) => ctx.doc.selected.length >= 2 && Boolean(activeObject(ctx.doc)), props: [choice('type', 'Type', '종류', 'FIXED', RIGID_CONSTRAINT_TYPES)],
  // An empty between the active body and each other selected one, holding the joint: as in Blender.
  exec: (ctx, p) => {
    const doc = ctx.doc;
    const active = activeObject(doc);
    const made = [];
    for (const id of doc.selected) {
      if (id === active.id) continue;
      const other = getObject(doc, id);
      if (!other) continue;
      for (const o of [active, other]) o.rigidBody ??= defaultRigidBody('ACTIVE');
      const [a, b] = [worldPosition(doc, active), worldPosition(doc, other)];
      const joint = addObject(doc, { type: 'EMPTY', name: 'Constraint', location: a.map((x, k) => (x + b[k]) / 2) });
      joint.rigidConstraint = { ...defaultRigidConstraint(p.type), object1: active.id, object2: other.id };
      made.push(joint);
    }
    if (!made.length) return 'CANCELLED';
  },
});
register({
  id: 'rigidbody.bake_to_keyframes', en: 'Bake to Keyframes', ko: '키프레임으로 베이크', poll: (ctx) => ctx.doc.objects.some((o) => o.cache?.transform),
  // What the simulation did, as ordinary keys that can be edited.
  exec: (ctx) => {
    const doc = ctx.doc;
    for (const o of doc.objects) {
      const baked = o.cache?.transform;
      if (!baked) continue;
      for (const [frame, t] of Object.entries(baked)) {
        for (let k = 0; k < 3; k++) { insertKey(o, `location.${k}`, Number(frame), t.location[k], 'LINEAR'); insertKey(o, `rotation.${k}`, Number(frame), t.rotation[k], 'LINEAR'); }
      }
      delete o.cache.transform;
      o.rigidBody = null;
    }
  },
});
register({ id: 'rigidbody.object_remove', en: 'Remove Rigid Body', ko: '강체 제거', poll: (ctx) => Boolean(activeObject(ctx.doc)?.rigidBody), exec: (ctx) => { activeObject(ctx.doc).rigidBody = null; } });
register({ id: 'object.cloth_toggle', en: 'Cloth', ko: '천', poll: isMeshActive, exec: (ctx) => { const o = activeObject(ctx.doc); o.cloth = o.cloth ? null : { ...defaultCloth(), place: o.modifiers.length }; if (!o.cloth && !o.softBody) delete o.cache?.cloth; } });
register({ id: 'object.softbody_toggle', en: 'Soft Body', ko: '소프트 바디', poll: isMeshActive, exec: (ctx) => { const o = activeObject(ctx.doc); o.softBody = o.softBody ? null : { ...defaultSoftBody(), place: o.modifiers.length }; if (!o.cloth && !o.softBody) delete o.cache?.cloth; } });
register({ id: 'object.collision_toggle', en: 'Collision', ko: '충돌', poll: isMeshActive, exec: addTo('collision', defaultCollision) });
register({ id: 'object.particle_system_add', en: 'Add Particle System', ko: '파티클 시스템 추가', poll: isMeshActive, props: [choice('kind', 'Type', '종류', 'EMITTER', ['EMITTER', 'HAIR'])], exec: (ctx, p) => { const s = defaultParticles(); s.kind = p.kind; (activeObject(ctx.doc).particles ??= []).push(s); } });
register({ id: 'object.particle_system_remove', en: 'Remove Particle System', ko: '파티클 시스템 제거', poll: (ctx) => (activeObject(ctx.doc)?.particles?.length ?? 0) > 0, props: [int('index', 'Index', '순서', 0, 0)], exec: (ctx, p) => {
  const { particles } = activeObject(ctx.doc);
  particles.splice(p.index, 1);
  if (ctx.doc.mode === 'PARTICLE_EDIT' && !particles.some((s) => s.kind === 'HAIR')) ctx.doc.mode = 'OBJECT';
} });
register({ id: 'ptcache.bake_all', en: 'Bake All Simulations', ko: '모든 시뮬레이션 베이크', icon: 'physics', props: [bool('bake', 'Bake', '베이크', true)],
  exec: (ctx, p) => {
    // Texture fields read the pictures the application has decoded.
    setFieldImages(ctx.app?.images ?? ctx.images);
    bakeEverything(ctx.doc, p);
  } });
register({ id: 'ptcache.free_all', en: 'Free All Bakes', ko: '모든 베이크 지우기', exec: (ctx) => { clearCaches(ctx.doc); clearSimCache(); } });
const toggleOn = (key, make) => (ctx) => { const o = activeObject(ctx.doc); o[key] = o[key] ? null : make(); clearSimCache(o.id); };
register({ id: 'object.smoke_domain_toggle', en: 'Smoke Domain', ko: '연기 도메인', poll: isMeshActive, exec: toggleOn('smoke', defaultSmokeDomain) });
register({ id: 'object.smoke_flow_toggle', en: 'Smoke Flow', ko: '연기 흐름', poll: isMeshActive, exec: toggleOn('smokeFlow', defaultSmokeFlow) });
register({ id: 'object.fluid_domain_toggle', en: 'Liquid Domain', ko: '액체 도메인', poll: isMeshActive, exec: toggleOn('fluid', defaultLiquidDomain) });
register({ id: 'object.fluid_foam_material', en: 'Add Foam Material', ko: '거품 재질 추가', poll: (ctx) => Boolean(activeObject(ctx.doc)?.fluid),
  exec: (ctx) => {
    // Foam, spray and bubbles use the second slot: white and rough.
    const o = activeObject(ctx.doc);
    const foam = { ...defaultMaterial('Foam'), baseColor: [0.95, 0.97, 1], roughness: 0.6 };
    ctx.doc.materials.push(foam);
    if (!o.materials.length) o.materials.push(null);
    o.materials[1] = foam.id;
  } });
register({ id: 'object.fluid_flow_toggle', en: 'Liquid Flow', ko: '액체 흐름', poll: isMeshActive, exec: toggleOn('fluidFlow', defaultLiquidFlow) });
register({ id: 'object.dynamicpaint_toggle', en: 'Dynamic Paint', ko: '다이나믹 페인트', poll: isMeshActive, props: [choice('role', 'Role', '역할', 'CANVAS', ['CANVAS', 'BRUSH'])], exec: (ctx, p) => { const o = activeObject(ctx.doc); o.dynamicPaint = o.dynamicPaint?.role === p.role ? null : defaultDynamicPaint(p.role); clearSimCache(o.id); } });
register({ id: 'object.mesh_from_data', en: 'Mesh from Data', ko: '데이터로 메시 만들기', category: 'add', poll: objectMode, props: [{ name: 'name', en: 'Name', ko: '이름', type: 'string', def: 'Mesh', hidden: true }, { name: 'verts', type: 'vec3list', def: [], hidden: true }, { name: 'faces', type: 'list', def: [], hidden: true }, { name: 'smooth', type: 'bool', def: false, hidden: true }],
  exec: (ctx, p) => {
    if (!p.verts.length) return 'CANCELLED';
    const mesh = createMesh(p.verts.map((v) => [...v]), p.faces.map((f) => [...f]));
    mesh.smooth = p.smooth;
    const obj = addObject(ctx.doc, { type: 'MESH', name: p.name, data: mesh, location: [...ctx.doc.cursor] });
    selectOnly(ctx.doc, obj);
    return undefined;
  } });
register({ id: 'object.volume_add', en: 'Volume', ko: '볼륨', icon: 'empty', category: 'add', poll: objectMode, props: [choice('kind', 'Shape', '모양', 'NOISE', ['CONSTANT', 'SPHERE', 'NOISE'])], exec: (ctx, p) => { addOther(ctx, { type: 'VOLUME', name: 'Volume', data: { kind: p.kind, density: 6, res: 32, scale: 4, threshold: 0.45, colour: [0.85, 0.85, 0.85], emission: [0, 0, 0], emissionStrength: 1 } }); } });
register({ id: 'mesh.primitive_nurbs_surface_add', en: 'NURBS Surface', ko: 'NURBS 서피스', icon: 'curve', category: 'add', poll: objectMode, props: [choice('kind', 'Shape', '모양', 'PATCH', ['PATCH', 'CYLINDER', 'SPHERE', 'TORUS'])], exec: (ctx, p) => { addOther(ctx, { type: 'SURFACE', name: 'Surface', data: nurbsPrimitive(p.kind) }); } });

// ─────────────── grease pencil

const gpPoll = (ctx) => activeObject(ctx.doc)?.type === 'GPENCIL';
register({ id: 'gpencil.layer_add', en: 'Add Layer', ko: '레이어 추가', poll: gpPoll, exec: (ctx) => { const d = activeObject(ctx.doc).data; d.layers.push({ name: `Layer ${d.layers.length + 1}`, hide: false, color: [0, 0, 0], strokes: [] }); d.activeLayer = d.layers.length - 1; } });
register({ id: 'gpencil.stroke_add', en: 'Add Stroke', ko: '스트로크 추가', poll: gpPoll, props: [{ name: 'points', type: 'vec3list', def: [], hidden: true }, num('width', 'Width', '두께', 2, 0.1)],
  exec: (ctx, p) => { const d = activeObject(ctx.doc).data; if (p.points.length < 2) return 'CANCELLED'; (d.layers[d.activeLayer] ?? gpLayer(ctx, true)).strokes.push({ points: p.points, width: p.width, frame: ctx.doc.frame }); return undefined; } });
/** The layer worked on; in a drawing without layers one that is made (`make`), or one with nothing on it. */
const gpLayer = (ctx, make = false) => { const d = activeObject(ctx.doc).data; if (!d.layers[d.activeLayer] && make) { run(ctx, 'gpencil.layer_add'); } return d.layers[d.activeLayer] ?? { strokes: [] }; };
register({ id: 'gpencil.layer_remove', en: 'Remove Layer', ko: '레이어 제거', poll: (ctx) => gpPoll(ctx) && activeObject(ctx.doc).data.layers.length > 1, exec: (ctx) => { const d = activeObject(ctx.doc).data; d.layers.splice(d.activeLayer, 1); d.activeLayer = Math.max(0, d.activeLayer - 1); } });
register({ id: 'gpencil.stroke_smooth', en: 'Smooth Strokes', ko: '스트로크 부드럽게', poll: gpPoll, props: [num('factor', 'Factor', '정도', 0.5, 0, 1, 0.05), int('passes', 'Passes', '반복', 2, 1, 50)], exec: (ctx, p) => { for (const s of gpLayer(ctx).strokes) smoothStroke(s, p.factor, p.passes); } });
register({ id: 'gpencil.stroke_simplify', en: 'Simplify Strokes', ko: '스트로크 단순화', poll: gpPoll, props: [num('tolerance', 'Tolerance', '허용 오차', 0.01, 0, undefined, 0.005)], exec: (ctx, p) => { for (const s of gpLayer(ctx).strokes) simplifyStroke(s, p.tolerance); } });
register({ id: 'gpencil.stroke_subdivide', en: 'Subdivide Strokes', ko: '스트로크 세분', poll: gpPoll, exec: (ctx) => { for (const s of gpLayer(ctx).strokes) subdivideStroke(s); } });
register({ id: 'gpencil.erase', en: 'Erase', ko: '지우기', poll: gpPoll, props: [{ name: 'points', type: 'vec3list', def: [], hidden: true }, num('radius', 'Radius', '반지름', 0.1, 0, undefined, 0.01)], exec: (ctx, p) => { let gone = 0; for (const point of p.points) gone += eraseAt(gpLayer(ctx), point, p.radius); if (!gone) return 'CANCELLED'; return undefined; } });
register({ id: 'gpencil.convert', en: 'Convert to Mesh', ko: '메시로 변환', poll: gpPoll, exec: (ctx) => {
  const source = activeObject(ctx.doc);
  const mesh = gpencilToMesh(source.data, ctx.doc.frame, strokeDeformer(ctx.doc, source));
  if (!mesh.faces.length) return 'CANCELLED';
  addOther(ctx, { type: 'MESH', name: `${source.name}.mesh`, data: mesh, location: [...source.location], rotation: [...source.rotation], scale: [...source.scale] });
  return undefined;
} });
register({ id: 'gpencil.sculpt', en: 'Sculpt Strokes', ko: '스트로크 스컬프트', poll: gpPoll, props: [choice('tool', 'Tool', '도구', 'SMOOTH', GP_SCULPT_TOOLS), { name: 'points', type: 'vec3list', def: [], hidden: true }, num('radius', 'Radius', '반지름', 0.3, 0, undefined, 0.01), num('strength', 'Strength', '세기', 0.5, 0, 1, 0.05), vec('normal', 'View Axis', '시선 축', [0, 0, 1]), bool('invert', 'Invert', '반대로')],
  exec: (ctx, p) => { const l = gpLayer(ctx); const moved = sculptStrokes(strokesAt(l, ctx.doc.frame), p.tool, p.points, p); return moved ? undefined : 'CANCELLED'; } });
register({ id: 'gpencil.fill', en: 'Fill Area', ko: '영역 채우기', poll: gpPoll, props: [vec('point', 'Point', '점', [0, 0, 0], 0.1), vec('normal', 'View Direction', '보는 방향', [0, -1, 0], 0.1), col('color', 'Color', '색', [0.8, 0.2, 0.1]), num('gap', 'Close Gaps', '틈 메우기', 0.05, 0, undefined, 0.01)],
  exec: (ctx, p) => {
    const d = activeObject(ctx.doc).data;
    const made = fillStrokes(d, ctx.doc.frame, p.point, p.normal, { gap: p.gap, color: p.color });
    if (!made) return 'CANCELLED';
    // Under the lines that hold it.
    gpLayer(ctx, true).strokes.unshift({ ...made, frame: ctx.doc.frame });
    return undefined;
  } });
register({ id: 'gpencil.vertex_paint', en: 'Paint Stroke Colors', ko: '스트로크 색 칠하기', poll: gpPoll, props: [{ name: 'points', type: 'vec3list', def: [], hidden: true }, col('color', 'Color', '색', [1, 0, 0]), num('radius', 'Radius', '반지름', 0.3, 0, undefined, 0.01), num('strength', 'Strength', '세기', 0.5, 0, 1, 0.05), choice('mode', 'Mode', '방식', 'DRAW', ['DRAW', 'BLUR', 'ERASE'])],
  exec: (ctx, p) => (paintStrokes(strokesAt(gpLayer(ctx), ctx.doc.frame), p.points, p) ? undefined : 'CANCELLED') });
register({ id: 'gpencil.weight_paint', en: 'Paint Stroke Weights', ko: '스트로크 웨이트 칠하기', poll: gpPoll, props: [{ name: 'points', type: 'vec3list', def: [], hidden: true }, { name: 'group', en: 'Group', ko: '그룹', type: 'string', def: 'Group' }, num('weight', 'Weight', '가중치', 1, 0, 1, 0.05), num('radius', 'Radius', '반지름', 0.3, 0, undefined, 0.01), num('strength', 'Strength', '세기', 0.5, 0, 1, 0.05)],
  exec: (ctx, p) => { const d = activeObject(ctx.doc).data; if (!weightStrokes(strokesAt(gpLayer(ctx), ctx.doc.frame), p.points, p)) return 'CANCELLED'; d.groups = [...new Set([...(d.groups ?? []), p.group])]; return undefined; } });
register({ id: 'gpencil.interpolate', en: 'Interpolate', ko: '보간', poll: gpPoll, props: [choice('easing', 'Easing', '가감속', 'LINEAR', GP_EASINGS)],
  exec: (ctx, p) => (interpolateDrawing(gpLayer(ctx), ctx.doc.frame, p.easing)?.length ? undefined : 'CANCELLED') });
register({ id: 'gpencil.interpolate_sequence', en: 'Interpolate Sequence', ko: '시퀀스 보간', poll: gpPoll, props: [choice('easing', 'Easing', '가감속', 'LINEAR', GP_EASINGS)],
  exec: (ctx, p) => {
    // Every frame between the drawings either side of the current one.
    const l = gpLayer(ctx);
    const { before, after } = neighbourDrawings(l, ctx.doc.frame);
    if (before == null || after == null || after - before < 2) return 'CANCELLED';
    for (let f = before + 1; f < after; f++) interpolateDrawing(l, f, p.easing);
    return undefined;
  } });
registerGPencilOps(register, bindNow);
registerDrawingOps(register);
registerLayerOps(register);
registerFrameOps(register);
registerPlaceOps(register);
registerColorOps(register);
registerDrawingPaintOps(register, getOp);
registerStartOps(register);
registerNoteOps(register);
register({ id: 'gpencil.line_art', en: 'Draw Line Art from Camera', ko: '카메라에서 본 선화 그리기', icon: 'camera', poll: (ctx) => gpPoll(ctx) && ctx.doc.objects.some((o) => o.type === 'CAMERA'), props: [num('width', 'Width', '두께', 2, 0.1), num('crease', 'Crease Angle', '크리즈 각도', 40, 0, 180, 5), bool('silhouette', 'Silhouettes', '실루엣', true), bool('creases', 'Creases', '크리즈', true), bool('border', 'Borders', '경계', true)],
  exec: (ctx, p) => {
    // The outlines of everything the camera sees now, as strokes on a layer of their own; done again, they are replaced.
    const obj = activeObject(ctx.doc);
    const scene = buildRenderScene(ctx.doc);
    const edges = featureEdges(ctx.doc, scene.camera.position, { ...defaultFreestyle(), ...p });
    const size = edges.reduce((m, e) => Math.max(m, v3.dist(e.a, e.b)), 0);
    const lines = visibleLines(scene, edges, { step: Math.max(1e-3, size / 24) });
    if (!lines.length) return 'CANCELLED';
    const inverse = worldMatrix(ctx.doc, obj).clone().invert();
    const at = new Vector3();
    const name = 'Line Art';
    const d = obj.data;
    let layer = d.layers.find((l) => l.name === name);
    if (!layer) { layer = { name, hide: false, color: [0, 0, 0], strokes: [] }; d.layers.push(layer); }
    const { frame } = ctx.doc;
    layer.strokes = layer.strokes.filter((s) => layer.keyed && (s.frame ?? 0) !== frame);
    for (const points of lines) {
      const stroke = { points: points.map((q) => { at.set(q[0], q[1], q[2]).applyMatrix4(inverse); return [at.x, at.y, at.z]; }), width: p.width, frame };
      simplifyStroke(stroke, 1e-4);
      layer.strokes.push(stroke);
    }
    return undefined;
  } });
register({ id: 'gpencil.clear', en: 'Clear Layer', ko: '레이어 지우기', poll: gpPoll, exec: (ctx) => { gpLayer(ctx).strokes = []; } });

// ─────────────── scenes

register({ id: 'scene.delete', en: 'Delete Scene', ko: '장면 삭제', icon: 'delete', poll: (ctx) => (ctx.doc.scenes?.length ?? 1) > 1, exec: (ctx) => (removeScene(ctx.doc) ? undefined : 'CANCELLED') });
register({ id: 'scene.set', en: 'Switch Scene', ko: '장면 전환', props: [{ name: 'id', type: 'string', def: '', hidden: true }], exec: (ctx, p) => (switchScene(ctx.doc, p.id) ? undefined : 'CANCELLED') });
register({ id: 'scene.rename', en: 'Rename Scene', ko: '장면 이름 바꾸기', props: [{ name: 'name', en: 'Name', ko: '이름', type: 'string', def: 'Scene' }], exec: (ctx, p) => { ctx.doc.scenes.find((s) => s.id === ctx.doc.activeScene).name = p.name; } });

// ─────────────── instancing

register({ id: 'object.collection_instance_add', en: 'Collection Instance', ko: '컬렉션 인스턴스', icon: 'collection', category: 'add', poll: objectMode, props: [{ name: 'collection', type: 'string', def: '', hidden: true }],
  exec: (ctx, p) => {
    const col = ctx.doc.collections.find((c) => c.id === p.collection);
    if (!col) return 'CANCELLED';
    addOther(ctx, { type: 'EMPTY', name: col.name, data: { display: 'PLAIN_AXES', size: 0.5, instanceCollection: col.id } });
    return undefined;
  } });
register({ id: 'object.instancer_set', en: 'Instancing', ko: '인스턴싱', poll: isMeshActive, props: [choice('mode', 'Mode', '방식', 'VERTS', ['NONE', 'VERTS', 'FACES']), bool('scaleByArea', 'Scale by Face Area', '면 넓이로 크기 조절')],
  exec: (ctx, p) => { activeObject(ctx.doc).instancing = { mode: p.mode, scaleByArea: p.scaleByArea }; } });
register({ id: 'object.instances_make_real', en: 'Make Instances Real', ko: '인스턴스를 실제 오브젝트로', poll: (ctx) => { const o = activeObject(ctx.doc); return Boolean(o && (o.data?.instanceCollection || (o.instancing && o.instancing.mode !== 'NONE'))); },
  exec: (ctx) => (makeInstancesReal(ctx.doc, activeObject(ctx.doc), addObject).length ? undefined : 'CANCELLED') });

// ─────────────── motion paths

register({ id: 'object.paths_calculate', en: 'Calculate Motion Path', ko: '모션 경로 계산', icon: 'curve', poll: hasActive, props: [int('start', 'Start', '시작', 1), int('end', 'End', '끝', 250), int('step', 'Step', '간격', 1, 1, 100)],
  exec: (ctx, p) => { activeObject(ctx.doc).motionPath = calculateMotionPath(ctx.doc, activeObject(ctx.doc), { start: p.start, end: Math.max(p.start, p.end), step: p.step }); } });
register({ id: 'object.paths_clear', en: 'Clear Motion Path', ko: '모션 경로 지우기', poll: (ctx) => Boolean(activeObject(ctx.doc)?.motionPath), exec: (ctx) => { const o = activeObject(ctx.doc); o.motionPath = null; o.onion = null; } });
register({ id: 'object.onion_set', en: 'Onion Skin', ko: '어니언 스킨', poll: (ctx) => Boolean(activeObject(ctx.doc)?.motionPath), props: [bool('enabled', 'Enabled', '사용', true), int('before', 'Before', '이전', 2, 0, 10), int('after', 'After', '이후', 2, 0, 10), int('every', 'Every', '간격', 5, 1, 100)],
  exec: (ctx, p) => { activeObject(ctx.doc).onion = p.enabled ? { before: p.before, after: p.after, every: p.every } : null; } });

// ─────────────── assets

registerAssetOps(register, getOp);

// ─────────────── movie clips, tracks and masks

registerClipOps(register);

// ─────────────── strips of the sequencer

registerSequencerOps(register);

// ─────────────── simulations, boid brains and hair by hand

registerPhysicsOps(register);

// ─────────────── the quick part of the context menu: materials and lights of everything selected

registerSelectionOps(register);

// ─────────────── light probes

registerProbeOps(register);
registerTextureOps(register);

// ─────────────── objects, what meshes carry

registerObjectOps(register, run);
registerTreeOps(register);
registerNodeOps(register);
registerImageOps(register);
registerPlaneOps(register);
registerTextureSlotOps(register);
registerMeshDataOps(register);
drawingGroups(getOp);
registerModifierOps(register, bindNow);
registerQuickOps(register);
registerSceneOps(register);
registerTransferOps(register, getOp);
registerArmatureOps(register);
registerPoseOps(register);
registerPoseLibOps(register);
registerOutlinerOps(register, getOp);
registerOutlinerHands(register, getOp);
registerLibraryOps(register);
registerEffectOps(register);

// ─────────────── the window: texts, console, reports, the table, settings by path, names, doing again

registerWindowOps(register, { run, getOp, allOps, adjustLast });

// ─────────────── line drawing

registerLineOps(register);

// ─────────────── selecting in a mesh

const MESH_KIT = { num, int, bool, choice, vec, deg, flags, hidden, run };
registerMeshSelectOps(register, MESH_KIT);
registerMeshEditOps(register, MESH_KIT);
registerMeshFormOps(register, MESH_KIT);
registerUVOps(register, MESH_KIT);

// ─────────────── curves, surfaces, text, lattices, metaballs, hair curves, point clouds, named values

registerCurveArea(register, { num, int, bool, choice, flags, deg, hidden });

// ─────────────── transforming with every setting; takes the ids of the plain ones above over

registerTransformOps((op) => { registry.delete(op.id); register(op); });
registerViewOps((op) => { registry.delete(op.id); register(op); }, (id) => registry.get(id));

// ─────────────── helpers exported for the UI

export function frameBounds(doc, onlySelected) {
  const list = onlySelected ? selectedObjects(doc) : doc.objects.filter((o) => !o.hide);
  return list.length ? worldBounds(doc, list) : null;
}

export { compact, createMesh };
