// What scripts see of objects' places, collections, scenes, worlds and view layers: bpy.data.collections / scenes / worlds and Scene.view_layers.
// Values are the document's own; `tools` are the helpers of bpyapi.js.
import { Matrix4 } from 'three';
import { purge } from './datablocks.js';
import { getObject, isVisible, newId } from './doc.js';
import { EXPORTERS, exporterValues, fileNameOf } from './exporters.js';
import { layerParts, setLayerPart } from './layerparts.js';
import { getOp } from './ops.js';
import { passKey } from './passes.js';
import { addViewLayer, defaultMultiview, multiviewOf, newCollection } from './sceneops.js';
import { ensureScenes, newScene, removeScene, switchScene, worldsOf } from './scenes.js';
import { meetsRay, setMeetsRay } from './rays.js';
import { activeLayer, childCollections, dropCollection, findCollection, inCollections, isExcluded, layerFlag, linkCollection, linkObject, objectCollections, objectsIn, rootCollection, setLayerFlag, unlinkCollection, unlinkObject } from './viewlayers.js';

// What scripts call the kinds of rays.
const SEEN = { visible_camera: 'camera', visible_diffuse: 'diffuse', visible_glossy: 'glossy', visible_transmission: 'transmission', visible_volume_scatter: 'volume', visible_shadow: 'shadow' };

/** The passes scripts switch by name. */
const PASS_NAMES = ['combined', 'z', 'normal', 'vector', 'mist', 'shadow', 'emit', 'environment', 'ambient_occlusion', 'cryptomatte_object', 'cryptomatte_material', 'cryptomatte_asset', ...['diffuse', 'glossy', 'transmission'].flatMap((k) => ['direct', 'indirect', 'color'].map((x) => `${k}_${x}`))];

export function createSceneApi(ctx, { facade, list, M, raise, raw, touch, vecProp, angles, alias, color, freeName, Matrix, wrapObject, wrapWorld, wrapMaterial, link, objects }) {
  const doc = () => ctx.doc;
  const turned = (v) => new Matrix4().set(...[...v].flatMap((r) => [...r].map(Number)));
  const on = (key, owner = (x) => x) => ({ get: (o) => Boolean(owner(o)?.[key]), set: (o, v) => { owner(o)[key] = Boolean(v); } });
  const lightList = (kind) => ({
    get: (o) => { const c = (doc().lightCollections ?? []).find((x) => x.id === o.lightLinking?.[kind]); return c ? { name: c.name, objects: list(c.items.map((i) => wrapObject(getObject(doc(), i.object))).filter(Boolean)) } : null; },
    set: (o, v) => {
      // Scripts give a collection: the link is to what it holds.
      const col = raw(v);
      if (!col) { if (o.lightLinking) delete o.lightLinking[kind]; return; }
      const made = { id: newId('lk'), name: col.name, items: [{ collection: col.id, state: 'INCLUDE' }] };
      (doc().lightCollections ??= []).push(made);
      (o.lightLinking ??= {})[kind] = made.id;
    },
  });

  const objectSpec = {
    hide_viewport: on('hideViewport'), is_holdout: on('holdout'), color: color((o) => (o.color ??= [1, 1, 1, 1])),
    ...Object.fromEntries(Object.entries(SEEN).map(([name, kind]) => [name, { get: (o) => meetsRay(o, kind), set: (o, v) => setMeetsRay(o, kind, Boolean(v)) }])),
    visible_get: { get: (o) => M('visible_get', [], () => isVisible(doc(), o)) },
    delta_location: vecProp('deltaLocation'), delta_rotation_euler: vecProp('deltaRotation', angles),
    delta_scale: { get: (o) => { o.deltaScale ??= [1, 1, 1]; return vecProp('deltaScale').get(o); }, set: (o, v) => { o.deltaScale ??= [1, 1, 1]; vecProp('deltaScale').set(o, v); } },
    parent_type: { get: (o) => o.parentType ?? 'OBJECT', set: (o, v) => { if (!['OBJECT', 'BONE', 'BONE_RELATIVE', 'VERTEX', 'VERTEX_3', 'FOLLOW', 'ARMATURE', 'LATTICE'].includes(v)) raise('TypeError', `enum "${v}" not found in ('OBJECT', 'ARMATURE', 'LATTICE', 'VERTEX', 'VERTEX_3', 'BONE')`); o.parentType = v; } },
    parent_bone: { get: (o) => o.parentBone ?? '', set: (o, v) => { o.parentBone = String(v); } },
    parent_vertices: { get: (o) => list([0, 1, 2].map((i) => o.parentVerts?.[i] ?? 0)), set: (o, v) => { o.parentVerts = [...v].map(Number); } },
    matrix_parent_inverse: { get: (o) => Matrix.ofThree(o.parentInverse ? new Matrix4().fromArray(o.parentInverse) : new Matrix4()), set: (o, v) => { o.parentInverse = [...turned(v).elements]; } },
    users_collection: { get: (o) => list(objectCollections(o).map((id) => wrapCollection(findCollection(doc(), id))).filter(Boolean)) },
    light_linking: { get: (o) => facade(o, 'ObjectLightLinking', { receiver_collection: lightList('receivers'), blocker_collection: lightList('blockers') }, { soft: true }) },
  };

  // ── Collections
  const wrapExporter = (e) => facade(e, 'CollectionExport', { name: { get: (x) => EXPORTERS[x.op]?.[3] ?? EXPORTERS[x.op]?.[0] ?? x.op }, filepath: { get: (x) => x.name ?? '', set: (x, v) => { const name = fileNameOf(v); if (name) x.name = name; else delete x.name; } }, export_properties: { get: (x) => {
    const op = getOp(x.op);
    const all = op ? exporterValues(op, x) : {};
    return facade(x.props, 'ExportProperties', Object.fromEntries(Object.keys(all).map((key) => [key, { get: () => exporterValues(op, x)[key], set: (_, v) => { const one = op.props.find((p) => p.name === key); if (one.options && !one.options.includes(v)) raise('TypeError', `enum "${v}" not found in (${one.options.join(', ')})`); x.props[key] = v; } }])));
  } } });
  const wrapCollection = (c) => facade(c, 'Collection', {
    objects: { get: (x) => objects((o) => inCollections(o, new Set([x.id])), {
      link: M('link', ['object'], ({ object }) => {
        const o = raw(object);
        // New objects come without a place: the first one they are linked to is theirs.
        if (!doc().objects.includes(o)) link(o, x.id); else linkObject(o, x.id);
        touch(ctx);
      }),
      unlink: M('unlink', ['object'], ({ object }) => { if (!unlinkObject(raw(object), x.id)) raise('RuntimeError', `Object '${raw(object)?.name}' not in collection '${x.name}'`); touch(ctx); }),
    }) },
    all_objects: { get: (x) => { const held = new Set(objectsIn(doc(), x.id, true)); return objects((o) => held.has(o)); } },
    children: { get: (x) => list(childCollections(doc(), x.id).map(wrapCollection), {
      link: M('link', ['child'], ({ child }) => {
        const c = raw(child);
        // One just made hangs on the scene collection until it is linked.
        if (c._loose) { delete c._loose; c.parent = x.id; } else if (!linkCollection(doc(), c, x.id)) raise('RuntimeError', `Collection '${c.name}' already in collection '${x.name}'`);
        touch(ctx);
      }),
      unlink: M('unlink', ['child'], ({ child }) => { const c = raw(child); if (!unlinkCollection(c, x.id) && c.parent === x.id) dropCollection(doc(), c.id); touch(ctx); }),
    }) },
    // Files it is written to. Scripts see the name of the file, never a place.
    exporters: { get: (x) => list((x.exporters ?? []).map(wrapExporter)) }, active_exporter_index: { get: (x) => x.exporter ?? 0, set: (x, v) => { x.exporter = v; } },
    hide_viewport: on('hideViewport'), hide_render: on('hideRender'), hide_select: on('hideSelect'), color_tag: { get: (c_) => c_.colorTag ?? 'NONE', set: (c_, v) => { if (v === 'NONE') delete c_.colorTag; else c_.colorTag = v; } },
  }, { soft: true });
  const collections = () => list(doc().collections.filter((c) => c !== rootCollection(doc())).map(wrapCollection), {
    new: M('new', ['name'], ({ name = 'Collection' }) => { const c = newCollection(doc(), name); Object.defineProperty(c, '_loose', { value: true, configurable: true, enumerable: false }); touch(ctx); return wrapCollection(c); }),
    remove: M('remove', ['collection', 'do_unlink'], ({ collection }) => { const c = raw(collection); if (c === rootCollection(doc())) raise('RuntimeError', 'the scene collection cannot be removed'); dropCollection(doc(), c.id); touch(ctx); }),
  });

  // ── View layers
  const flag = (layer, name) => ({ get: (c) => (name === 'exclude' ? isExcluded(doc(), c.id, layer) : layerFlag(layer, c.id, name)), set: (c, v) => { setLayerFlag(doc(), c.id, name, Boolean(v), { layer }); } });
  const layerCollection = (c, layer) => facade(c, `LayerCollection ${layer.id}`, {
    name: { get: (x) => x.name }, collection: { get: (x) => wrapCollection(x) }, exclude: flag(layer, 'exclude'), hide_viewport: flag(layer, 'hide'), holdout: flag(layer, 'holdout'), indirect_only: flag(layer, 'indirectOnly'),
    is_visible: { get: (x) => !layerFlag(layer, x.id, 'hide') && !isExcluded(doc(), x.id, layer) }, children: { get: (x) => list(childCollections(doc(), x.id).map((k) => layerCollection(k, layer))) },
  }, { soft: true });
  const layerSpec = (more) => ({
    use: { get: (l) => l.use !== false, set: (l, v) => { l.use = Boolean(v); } }, samples: { get: (l) => l.samples ?? 0, set: (l, v) => { l.samples = Number(v); } },
    material_override: { get: (l) => wrapMaterial(doc().materials.find((m) => m.id === l.materialOverride) ?? null), set: (l, v) => { l.materialOverride = raw(v)?.id ?? null; } },
    world_override: { get: (l) => wrapWorld(worldsOf(doc()).find((w) => w.id === l.worldOverride) ?? null), set: (l, v) => { l.worldOverride = raw(v)?.id ?? null; } },
    layer_collection: { get: (l) => layerCollection(rootCollection(doc()), l) },
    ...Object.fromEntries(Object.entries({ use_sky: 'sky', use_solid: 'solid', use_strand: 'strand', use_volumes: 'volumes', use_motion_blur: 'motionBlur', use_grease_pencil: 'pencil' }).map(([name, part]) => [name, { get: (l) => layerParts(doc(), l)[part], set: (l, v) => setLayerPart(l, part, Boolean(v)) }])),
    ...Object.fromEntries(PASS_NAMES.map((name) => [`use_pass_${name}`, { get: (l) => Boolean(l.usePass?.[passKey(name.replace(/_/g, ' ').replace('cryptomatte', 'crypto'))]), set: (l, v) => { (l.usePass ??= {})[passKey(name.replace(/_/g, ' ').replace('cryptomatte', 'crypto'))] = Boolean(v); } }])), ...more,
  });
  const wrapLayer = (l, more) => facade(l, 'ViewLayer', layerSpec(more), { soft: true });
  const layersOf = (more) => list(doc().viewLayers.map((l) => wrapLayer(l, more)), {
    new: M('new', ['name'], ({ name = 'ViewLayer' }) => { const before = doc().activeViewLayer; const l = addViewLayer(doc(), 'NEW'); l.name = freeName(doc().viewLayers.filter((x) => x !== l), name); doc().activeViewLayer = before; touch(ctx); return wrapLayer(l, more); }),
    remove: M('remove', ['layer'], ({ layer }) => { const l = raw(layer); if (doc().viewLayers.length < 2) raise('RuntimeError', 'the only view layer of a scene cannot be removed'); doc().viewLayers = doc().viewLayers.filter((x) => x !== l); if (doc().activeViewLayer === l.id) doc().activeViewLayer = doc().viewLayers[0].id; touch(ctx); }),
  });

  // ── Views of stereo and other cameras
  const viewSpec = { use: { get: (v) => v.use !== false, set: (v, x) => { v.use = Boolean(x); } }, file_suffix: alias('suffix'), camera_suffix: alias('suffix') };
  const renderSpec = {
    use_multiview: { get: (r) => Boolean(r.multiview?.enabled), set: (r, v) => { multiviewOf(doc()).enabled = Boolean(v); } },
    views_format: { get: (r) => (r.multiview ?? defaultMultiview()).format, set: (r, v) => { multiviewOf(doc()).format = v; } },
    views: { get: () => list(multiviewOf(doc()).views.map((v) => facade(v, 'SceneRenderView', viewSpec, { soft: true })), {
      new: M('new', ['name'], ({ name = 'RenderView' }) => { const views = multiviewOf(doc()).views; const v = { name: freeName(views, name), suffix: '', use: true }; views.push(v); touch(ctx); return facade(v, 'SceneRenderView', viewSpec, { soft: true }); }),
      remove: M('remove', ['view'], ({ view }) => { const m = multiviewOf(doc()); m.views = m.views.filter((v) => v !== raw(view)); touch(ctx); }),
    }) },
    use_single_layer: { get: (r) => Boolean(r.singleLayer), set: (r, v) => { r.singleLayer = Boolean(v); } },
  };

  // ── Worlds and scenes
  const worlds = () => list(worldsOf(doc()).map(wrapWorld), {
    new: M('new', ['name'], ({ name = 'World' }) => { const all = worldsOf(doc()); const w = { ...structuredClone(doc().world), id: newId('world'), name: freeName(all, name) }; delete w.nodes; delete w.useNodes; all.push(w); touch(ctx); return wrapWorld(w); }),
    remove: M('remove', ['world', 'do_unlink'], ({ world }) => { const w = raw(world); if (w === doc().world) raise('RuntimeError', 'the world the scene uses cannot be removed'); doc().worlds = worldsOf(doc()).filter((x) => x !== w); touch(ctx); }),
  });
  /** Another scene than the open one: its names and what it holds; to change it, it is made the open one. */
  const elsewhere = (s) => facade(s, 'Scene', {
    objects: { get: (x) => list(x.state.objects.map(wrapObject)) }, collection: { get: (x) => wrapCollection(x.state.collections[0]) }, frame_current: { get: (x) => x.state.frame }, world: { get: (x) => wrapWorld(x.state.world) }, camera: { get: (x) => wrapObject(x.state.objects.find((o) => o.id === x.state.activeCamera) ?? null) },
  }, { soft: true });
  const scenes = (scene) => {
    ensureScenes(doc());
    const wrap = (s) => (s.id === doc().activeScene ? scene() : elsewhere(s));
    return list(doc().scenes.map(wrap), {
      lookup: (name) => { const s = doc().scenes.find((x) => x.name === name); return s ? wrap(s) : undefined; },
      new: M('new', ['name'], ({ name = 'Scene' }) => {
        const was = doc().activeScene;
        newScene(doc(), { type: 'NEW' });
        const s = doc().scenes.find((x) => x.id === doc().activeScene);
        s.name = freeName(doc().scenes.filter((x) => x !== s), name);
        switchScene(doc(), was);
        touch(ctx);
        return wrap(s);
      }),
      remove: M('remove', ['scene', 'do_unlink'], ({ scene: v }) => { const s = raw(v); const id = s === doc() ? doc().activeScene : s.id; if (!removeScene(doc(), id)) raise('RuntimeError', 'the only scene of a file cannot be removed'); touch(ctx); }),
    });
  };
  const orphansPurge = ({ do_local_ids: local = true, do_recursive: deep = false } = {}) => { const n = local ? purge(doc(), { deep: Boolean(deep) }) : 0; touch(ctx); return n; };
  return { objectSpec, wrapCollection, collections, wrapLayer, layersOf, renderSpec, worlds, scenes, orphansPurge, activeLayer: (more) => wrapLayer(activeLayer(doc()), more) };
}
