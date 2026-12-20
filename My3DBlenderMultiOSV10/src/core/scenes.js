// Several scenes in one file, instancing (collection instances, instances on vertices and faces) and motion paths.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { posedBone } from './armature.js';
import { createDocument, evaluatedMesh, getObject, newId, setFrame, worldMatrix, evaluatedArmature } from './doc.js';
import { treeInstances } from './gn/scene.js';
import { particleInstances } from './particleinst.js';
import { faceArea, faceCenter, faceNormal, v3 } from './mesh.js';
import { freeName } from './opprops.js';
import { renameShares, settleShared } from './sharing.js';
import { collectionTree, inCollections, objectCollections } from './viewlayers.js';

// ─────────────── scenes
//
// The active scene's fields live on the document itself, so everything else in the program simply works on `doc`. The others
// wait in doc.scenes[i].state; materials, images and text blocks are shared by all of them.
export const SCENE_FIELDS = ['objects', 'collections', 'activeCollection', 'activeId', 'selected', 'cursor', 'activeCamera', 'frame', 'frameStart', 'frameEnd', 'fps', 'frameStep', 'markers', 'previewRange', 'keyingSets', 'activeKeyingSet', 'anim', 'drivers', 'gravity', 'unitScale', 'unitSystem', 'audio', 'world', 'render', 'compositor', 'compositorEnabled', 'sequence', 'viewLayers', 'activeViewLayer', 'proportional'];

export function ensureScenes(doc) {
  if (!doc.scenes?.length) {
    doc.scenes = [{ id: 'scene_1', name: 'Scene', state: null }];
    doc.activeScene = 'scene_1';
  }
  return doc.scenes;
}

const takeState = (doc) => Object.fromEntries(SCENE_FIELDS.map((k) => [k, doc[k]]));

export function switchScene(doc, id) {
  ensureScenes(doc);
  if (id === doc.activeScene) return false;
  const target = doc.scenes.find((s) => s.id === id);
  if (!target?.state) return false;
  const current = doc.scenes.find((s) => s.id === doc.activeScene);
  current.state = takeState(doc);
  joinScenes(current.state, target.state);
  Object.assign(doc, { previewRange: null, keyingSets: [], activeKeyingSet: '' }, target.state);
  if (!target.state.anim) delete doc.anim;
  target.state = null;
  doc.activeScene = id;
  doc.mode = 'OBJECT';
  return true;
}

/** A collection two scenes have is the same one: what was put into it or taken out of it in one is so in the other. */
function joinScenes(from, to) {
  const shared = new Set(to.collections.filter((c) => c.id !== 'col_root' && from.collections.includes(c)).map((c) => c.id));
  if (!shared.size) return;
  const inShared = (o) => objectCollections(o).some((c) => shared.has(c));
  const [had, has] = [new Set(from.objects), new Set(to.objects)];
  to.objects = [...to.objects.filter((o) => had.has(o) || !inShared(o)), ...from.objects.filter((o) => !has.has(o) && inShared(o))];
  const left = new Set(to.objects.map((o) => o.id));
  to.selected = to.selected.filter((id) => left.has(id));
  if (!left.has(to.activeId)) to.activeId = null;
}

/** The worlds of the file: the scene's own is one of them. */
export function worldsOf(doc) {
  const list = (doc.worlds ??= []);
  for (const s of [doc, ...(doc.scenes ?? []).map((x) => x.state).filter(Boolean)]) {
    if (!s.world || list.includes(s.world)) continue;
    const old = list.findIndex((w) => w.id === s.world.id);
    if (old >= 0) { list[old] = s.world; continue; }
    s.world.id ??= newId('world');
    s.world.name = freeName(list.map((w) => w.name), s.world.name ?? 'World');
    list.push(s.world);
  }
  return list;
}

const bareLayer = ({ flags, ...layer }) => structuredClone(layer);
/**
 * A new scene, which becomes active. NEW: nothing in it and the settings of a new file. EMPTY: the active scene's settings. LINK_COPY: the same objects,
 * collections and world as the active scene, with settings of its own. FULL_COPY: copies of all of them. Materials, images and texts are the file's.
 */
export function newScene(doc, { name = null, copy = false, type = copy ? 'FULL_COPY' : 'EMPTY' } = {}) {
  ensureScenes(doc);
  const id = newId('scene');
  const blank = { objects: [], collections: [{ id: 'col_root', name: 'Scene Collection', parent: null, hide: false, exclude: false }], activeCollection: 'col_root', activeId: null, selected: [], cursor: [0, 0, 0], activeCamera: null, frame: doc.frame, frameStart: doc.frameStart, frameEnd: doc.frameEnd, fps: doc.fps, frameStep: 1, markers: [], gravity: [...doc.gravity], unitScale: doc.unitScale, unitSystem: doc.unitSystem, audio: structuredClone(doc.audio), world: { color: [0.05, 0.05, 0.05], strength: 1, useNodes: false, nodes: null }, render: structuredClone(doc.render), compositor: null, compositorEnabled: false, sequence: { strips: [], channels: 8 }, viewLayers: structuredClone(doc.viewLayers), proportional: { enabled: false, size: 1, falloff: 'SMOOTH', connected: false } };
  let state = blank;
  if (type === 'NEW') {
    const fresh = createDocument();
    state = { ...blank, ...Object.fromEntries(SCENE_FIELDS.filter((k) => fresh[k] !== undefined).map((k) => [k, fresh[k]])) };
  } else if (type === 'EMPTY') {
    state = { ...blank, viewLayers: doc.viewLayers.map(bareLayer), activeViewLayer: doc.activeViewLayer };
  } else if (type === 'LINK_COPY') {
    const { objects, collections, world, ...rest } = takeState(doc);
    worldsOf(doc);
    state = { ...structuredClone(rest), objects: [...objects], collections: collections.map((c) => (c.id === 'col_root' ? { ...c } : c)), world };
  } else {
    // Object ids are globally unique, also between scenes: references inside the copy are renamed by text.
    let text = JSON.stringify(takeState(doc));
    for (const o of doc.objects) text = text.split(`"${o.id}"`).join(`"${newId('ob')}${o.id.length}"`);
    for (const c of doc.collections) if (c.id !== 'col_root') text = text.split(`"${c.id}"`).join(`"${newId('col')}"`);
    state = renameShares(JSON.parse(text));
    if (state.world) { worldsOf(doc); delete state.world.id; state.world.name = doc.world.name; }
  }
  const base = name ?? (copy ? `${doc.scenes.find((s) => s.id === doc.activeScene).name} Copy` : 'Scene');
  const unique = freeName(doc.scenes.map((s) => s.name), base);
  doc.scenes.push({ id, name: unique, state });
  switchScene(doc, id);
  if (doc.worlds) worldsOf(doc);
  settleShared(doc);
  return id;
}

export function removeScene(doc, id = doc.activeScene) {
  ensureScenes(doc);
  if (doc.scenes.length < 2) return false;
  if (id === doc.activeScene) switchScene(doc, doc.scenes.find((s) => s.id !== id).id);
  doc.scenes = doc.scenes.filter((s) => s.id !== id);
  return true;
}

// ─────────────── instancing

const placeOnVertex = (location) => new Matrix4().makeTranslation(location[0], location[1], location[2]);
function placeOnFace(mesh, face, { scaleByArea = false } = {}) {
  const c = faceCenter(mesh, face);
  const n = faceNormal(mesh, face);
  const turn = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), new Vector3(n[0], n[1], n[2]));
  const s = scaleByArea ? Math.sqrt(faceArea(mesh, face)) : 1;
  return new Matrix4().compose(new Vector3(c[0], c[1], c[2]), turn, new Vector3(s, s, s));
}

/** Whether an object appears only through its parent's instancing. */
export function isInstanceSource(doc, obj) {
  const seen = new Set();
  for (let o = obj.parent ? getObject(doc, obj.parent) : null; o && !seen.has(o); o = o.parent ? getObject(doc, o.parent) : null) {
    if (o.instancing && o.instancing.mode !== 'NONE' && o.instancing.hideSources !== false) return true;
    seen.add(o);
  }
  return false;
}

/** Everything that hangs on an object, however far down. */
function below(doc, owner) {
  const ids = new Set([owner.id]);
  for (let grew = true; grew;) { grew = false; for (const o of doc.objects) if (!ids.has(o.id) && ids.has(o.parent)) { ids.add(o.id); grew = true; } }
  return doc.objects.filter((o) => o !== owner && ids.has(o.id));
}

/**
 * Every instance in the scene: { object (the original), matrix (its world matrix as an instance), owner }. `nodes`: those of geometry nodes too, for callers
 * that take an object's mesh without them (evaluatedMesh with `apart`).
 */
export function sceneInstances(doc, { frame = doc.frame, depth = 0, nodes = false, render = false, view = false } = {}) {
  const out = [];
  if (depth > 4) return out;
  for (const owner of doc.objects) {
    if (owner.hide || owner.hideRender === 'never') continue;
    const ownerWorld = worldMatrix(doc, owner);
    const colId = owner.type === 'EMPTY' ? owner.data?.instanceCollection : null;
    if (colId) {
      const inside = collectionTree(doc, colId);
      const col = doc.collections.find((c) => c.id === colId);
      const offset = col?.instanceOffset ?? [0, 0, 0];
      const shift = new Matrix4().makeTranslation(-offset[0], -offset[1], -offset[2]);
      for (const o of doc.objects) {
        if (o === owner || !inCollections(o, inside)) continue;
        out.push({ object: o, matrix: new Matrix4().copy(ownerWorld).multiply(shift).multiply(worldMatrix(doc, o)), owner });
      }
    }
    if (owner.particles?.length) out.push(...particleInstances(doc, owner, frame));
    if (nodes) out.push(...treeInstances(doc, owner, { frame, render, view }));
    const mode = owner.instancing?.mode;
    if (mode === 'VERTS' || mode === 'FACES') {
      const mesh = evaluatedMesh(doc, owner, { frame, render: true });
      if (!mesh) continue;
      const inverse = new Matrix4().copy(ownerWorld).invert();
      const places = mode === 'VERTS' ? mesh.verts.map(placeOnVertex) : mesh.faces.map((f) => placeOnFace(mesh, f, owner.instancing));
      const size = mode === 'FACES' && owner.instancing.scaleByArea ? owner.instancing.scale ?? 1 : 1;
      if (size !== 1) for (const place of places) place.scale(new Vector3(size, size, size));
      for (const child of below(doc, owner)) {
        const relative = new Matrix4().copy(inverse).multiply(worldMatrix(doc, child));
        places.forEach((at, place) => out.push({ object: child, matrix: new Matrix4().copy(ownerWorld).multiply(at).multiply(relative), owner, place }));
      }
    }
  }
  return out;
}

/** Turns one owner's instances into ordinary objects. Returns how many were made. */
export function makeInstancesReal(doc, owner, addObject) {
  const made = [];
  for (const inst of sceneInstances(doc).filter((x) => x.owner === owner)) {
    const { id, name, parent, parentInverse, ...rest } = structuredClone(inst.object);
    void id; void parent; void parentInverse;
    const pos = new Vector3();
    const rot = new Quaternion();
    const scl = new Vector3();
    inst.matrix.decompose(pos, rot, scl);
    const e = new Euler().setFromQuaternion(rot, 'ZYX');
    const obj = addObject(doc, { ...rest, name, parent: null, collection: doc.activeCollection, location: [pos.x, pos.y, pos.z], rotation: [e.x * 57.29577951308232, e.y * 57.29577951308232, e.z * 57.29577951308232], rotationMode: 'XYZ', scale: [scl.x, scl.y, scl.z] });
    made.push(obj);
  }
  if (owner.instancing) owner.instancing = { ...owner.instancing, mode: 'NONE' };
  if (owner.data?.instanceCollection) owner.data.instanceCollection = null;
  return made;
}

// ─────────────── motion paths

/** Where an object is at each frame of a range: { start, end, step, points, matrices }. The document's frame is put back. */
export function calculateMotionPath(doc, obj, { start = doc.frameStart, end = doc.frameEnd, step = 1, bone = null } = {}) {
  const back = doc.frame;
  const points = [];
  const matrices = [];
  for (let f = start; f <= end; f += step) {
    setFrame(doc, f);
    const m = worldMatrix(doc, obj);
    if (bone != null) {
      // The tip of a bone, where a hand or a foot would be.
      const tip = posedBone(evaluatedArmature(doc, obj), bone).tail;
      const p = new Vector3(...tip).applyMatrix4(m);
      points.push([p.x, p.y, p.z]);
    } else points.push([m.elements[12], m.elements[13], m.elements[14]]);
    matrices.push(Array.from(m.elements));
  }
  setFrame(doc, back);
  return { start, end, step, points, matrices };
}

/** The length of a path, for reports and tests. */
export const pathLength = (points) => points.slice(1).reduce((s, p, i) => s + v3.dist(p, points[i]), 0);

/** Which stored frames a ghost is drawn for around `frame`. */
export function onionFrames(path, frame, { before = 2, after = 2, every = 5 } = {}) {
  if (!path) return [];
  const out = [];
  for (let k = -before; k <= after; k++) {
    if (k === 0) continue;
    const f = frame + k * every;
    const i = Math.round((f - path.start) / path.step);
    if (i >= 0 && i < path.points.length) out.push({ frame: f, matrix: path.matrices[i], opacity: 0.35 * (1 - (Math.abs(k) - 1) / Math.max(before, after, 1)) + 0.05 });
  }
  return out;
}

