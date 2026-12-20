// What the Outliner's hands do: the switches in its columns, drawing a box over rows, and where a dragged row may go.
import { getObject, isVisible } from './doc.js';
import { hangsOn } from './objectops.js';
import { choice, given, int } from './opprops.js';
import { outlinerOf, rowsFor, selectRows } from './outlinerops.js';
import { outlinerRows } from './outlinertree.js';
import { isolateCollection } from './sceneops.js';
import { activeLayer, collectionTree, findCollection, isExcluded, layerFlag, objectCollections, rootCollection, setLayerFlag } from './viewlayers.js';

/** How high a row is, in the units boxes are given in. */
export const ROW_HEIGHT = 21;

const OBJECT_SWITCH = { select: 'hideSelect', hide: 'hide', viewport: 'hideViewport', render: 'hideRender' };
const LAYER_SWITCH = { hide: 'hide', holdout: 'holdout', indirect: 'indirectOnly' };
/** A row's switch in a column: true or false as it is lit, null where it has none. */
export function columnValue(doc, row, column) {
  const { kind, item } = row;
  if (kind === 'object') return column in OBJECT_SWITCH ? !item[OBJECT_SWITCH[column]] : null;
  if (kind === 'collection' && !row.root) {
    if (column === 'exclude') return !isExcluded(doc, row.id);
    if (column === 'hide') return !item.hide && !layerFlag(activeLayer(doc), row.id, 'hide');
    if (column in LAYER_SWITCH) return layerFlag(activeLayer(doc), row.id, LAYER_SWITCH[column]);
    return !item[OBJECT_SWITCH[column]];
  }
  if (kind === 'layer' && column === 'render') return item.use !== false;
  if (kind === 'modifier' && (column === 'viewport' || column === 'render')) return item[column === 'viewport' ? 'show' : 'showRender'] !== false;
  if (kind === 'constraint' && column === 'viewport') return item.enabled !== false;
  if (kind === 'strip' && column === 'hide') return !item.mute;
  if (kind === 'bone' && column === 'hide') return !row.object.data.bones[row.index].hide;
  return null;
}

/** Sets a switch. `deep`: for what is inside too; `alone`: only this one lit, of all its kind. */
export function setColumn(doc, row, column, on, { deep = false, alone = false } = {}) {
  if (columnValue(doc, row, column) === null) return false;
  const { item } = row;
  const flip = (x, key, off) => { if (off) x[key] = true; else x[key] = false; };
  const setObject = (o, value) => flip(o, OBJECT_SWITCH[column], !value);
  const setCollection = (c, value) => {
    if (column === 'exclude') setLayerFlag(doc, c.id, 'exclude', !value);
    else if (column === 'hide') { if (value) c.hide = false; setLayerFlag(doc, c.id, 'hide', !value); } else if (column in LAYER_SWITCH) setLayerFlag(doc, c.id, LAYER_SWITCH[column], value);
    else flip(c, OBJECT_SWITCH[column], !value);
  };
  if (row.kind === 'object') {
    if (alone) for (const o of doc.objects) setObject(o, o === item || hangsOn(doc, item, o));
    else for (const o of deep ? [item, ...doc.objects.filter((x) => hangsOn(doc, x, item))] : [item]) setObject(o, on);
  } else if (row.kind === 'collection') {
    const inside = collectionTree(doc, row.id);
    if (alone && column === 'hide') isolateCollection(doc, row.id);
    else if (alone) {
      // What it is in has to be lit as well, or it would not show.
      const keep = new Set(inside);
      const up = (c) => { for (const id of [c?.parent, ...(c?.parents ?? [])]) if (id && !keep.has(id)) { keep.add(id); up(findCollection(doc, id)); } };
      up(item);
      const lit = !(column === 'holdout' || column === 'indirect');
      for (const c of doc.collections) if (c !== rootCollection(doc)) setCollection(c, keep.has(c.id) ? (lit ? true : inside.has(c.id)) : false);
    } else for (const id of deep ? inside : [row.id]) setCollection(findCollection(doc, id), on);
  } else if (row.kind === 'layer') { if (alone) for (const l of row.scene === doc.activeScene ? doc.viewLayers : []) l.use = l === item; else item.use = on; } else if (row.kind === 'modifier') item[column === 'viewport' ? 'show' : 'showRender'] = on;
  else if (row.kind === 'constraint') item.enabled = on;
  else if (row.kind === 'strip') item.mute = !on;
  else if (row.kind === 'bone') row.object.data.bones[row.index].hide = !on;
  // What went out of sight is no longer selected.
  doc.selected = doc.selected.filter((id) => { const o = getObject(doc, id); return o && isVisible(doc, o); });
  return true;
}

/**
 * What dropping rows on another does: [operator, settings, words] or null where they cannot go. `place` is INTO, BEFORE or AFTER; Ctrl links
 * instead of moving, Shift makes or clears parents, Alt keeps objects where they are while that happens.
 */
export function dropAction(doc, rows, to, { place = 'INTO', ctrl = false, shift = false, alt = false } = {}) {
  if (!rows.length || !to) return null;
  const keys = rows.map((r) => r.key);
  const only = (...kinds) => rows.every((r) => kinds.includes(r.kind));
  const stack = ['modifier', 'constraint'].find((k) => only(k));
  if (stack) {
    if (to.kind === stack) return ['outliner.datastack_drop', { keys, object: to.object.id, index: to.index + Number(place === 'AFTER') - Number(rows[0].object === to.object && rows[0].index < to.index + Number(place === 'AFTER')) }, rows[0].object === to.object ? ['Reorder', '순서 바꾸기'] : ['Copy to', '복사']];
    return to.kind === 'object' && rows.some((r) => r.object !== to.item) ? ['outliner.datastack_drop', { keys, object: to.id }, ['Copy to', '복사']] : null;
  }
  if (rows.length === 1 && rows[0].idKind === 'MATERIAL' && (to.kind === 'object' || (to.idKind === 'MATERIAL' && to.object))) {
    return ['outliner.material_drop', { material: rows[0].id, object: to.kind === 'object' ? to.id : to.object.id, keys }, ['Assign Material', '머티리얼 지정']];
  }
  if (!only('object', 'collection') || rows.includes(to)) return null;
  if (to.kind === 'scene') return only('object') && to.item.state ? ['outliner.scene_drop', { keys, scene: to.id }, ['Link to Scene', '씬에 연결']] : null;
  if (shift && only('object')) {
    if (to.kind === 'object') {
      if (rows.some((r) => r.item === to.item || hangsOn(doc, to.item, r.item))) return null;
      return ['outliner.parent_drop', { keys, parent: to.id, keep_transform: alt }, ['Set Parent', '부모 지정']];
    }
    return to.kind === 'collection' && rows.some((r) => r.item.parent) ? ['outliner.parent_clear', { keys, keep_transform: alt }, ['Clear Parent', '부모 해제']] : null;
  }
  const target = to.kind === 'collection' ? to.id : to.kind === 'object' && only('object') ? to.place ?? objectCollections(to.item)[0] : null;
  if (!target) return null;
  const beside = to.kind === 'collection' && !to.root && only('collection') ? place : 'INTO';
  const into = beside === 'INTO' ? target : findCollection(doc, target).parent;
  if (rows.some((r) => r.kind === 'collection' && (r.root || collectionTree(doc, r.id).has(into)))) return null;
  const words = beside === 'BEFORE' ? ['Place Before', '앞에 놓기'] : beside === 'AFTER' ? ['Place After', '뒤에 놓기'] : ctrl ? ['Link to Collection', '컬렉션에 연결'] : ['Move to Collection', '컬렉션으로 옮기기'];
  return ['outliner.collection_drop', { keys, collection: target, link: ctrl, place: beside }, words];
}

export function registerOutlinerHands(register, getOp) {
  const box = (name, en, ko) => int(name, en, ko, 0, 0);
  register({
    id: 'outliner.select_box', en: 'Box Select', ko: '상자 선택', icon: 'select', key: 'B', undo: false,
    props: [choice('mode', 'Mode', '방식', 'SET', ['SET', 'ADD', 'SUB']), box('xmin', 'X Min', 'X 최소'), box('xmax', 'X Max', 'X 최대'), box('ymin', 'Y Min', 'Y 최소'), box('ymax', 'Y Max', 'Y 최대'), given('wait_for_input', false), given('tweak', false)],
    exec: (ctx, p) => {
      if (p.ymax <= p.ymin) { if (!ctx.boxOutliner) return 'CANCELLED'; ctx.boxOutliner(p.mode); return undefined; }
      const rows = outlinerRows(ctx.doc, outlinerOf(ctx));
      const inside = rows.filter((_, i) => i * ROW_HEIGHT < p.ymax && (i + 1) * ROW_HEIGHT > p.ymin);
      selectRows(ctx, rows, inside.map((r) => r.key), p.mode);
      return undefined;
    },
  });
  register({
    id: 'outliner.item_drag_drop', en: 'Drag and Drop', ko: '끌어서 놓기', icon: 'drag', undo: true,
    props: [given('keys', null, 'any'), given('onto'), { ...choice('place', 'Place', '자리', 'INTO', ['INTO', 'BEFORE', 'AFTER']), hidden: true }, given('link', false), given('parent', false), given('keep_transform', false)],
    exec: (ctx, p) => {
      const [to] = rowsFor(ctx, p.onto || ['']);
      const what = to && dropAction(ctx.doc, rowsFor(ctx, p.keys), to, { place: p.place, ctrl: p.link, shift: p.parent, alt: p.keep_transform });
      if (!what) return 'CANCELLED';
      const op = getOp(what[0]);
      return op.exec(ctx, { ...Object.fromEntries(op.props.map((x) => [x.name, structuredClone(x.def)])), ...what[1] });
    },
  });
}
