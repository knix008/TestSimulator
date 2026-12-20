// A right click on a property in the Properties editor: keys, keying sets and drivers for exactly that one; and the colour that says it has some.
import { getPath } from '../core/anim.js';
import { copiedDriver, propertyState } from '../core/keyingops.js';
import { activeObject, getMaterial } from '../core/doc.js';
import { ownSet, partsOf } from '../core/keying.js';
import { getOp } from '../core/ops.js';
import { nameOf, t } from './i18n.js';
import { openMenu } from './menus.js';
import { PROPERTY_KEYS, propertyRows } from './propertyrows.js';

/** Says which property a row of widgets shows. */
export const tagged = (el, target, key) => { el._prop = { target, key }; el.dataset.prop = key; return el; };

/** Where an object sits inside a thing: the path to it, '' for the thing itself, null when it is not in there. */
function pathTo(thing, wanted, depth = 5) {
  if (thing === wanted) return '';
  if (depth === 0 || !thing || typeof thing !== 'object') return null;
  const list = Array.isArray(thing);
  if (list && (thing.length > 400 || typeof thing[0] !== 'object')) return null;
  for (const [key, value] of Object.entries(thing)) {
    if (!value || typeof value !== 'object' || key[0] === '_' || ArrayBuffer.isView(value) || (!list && ['anim', 'drivers', 'objects', 'materials', 'actions', 'images', 'scenes', 'mesh', 'faces', 'verts'].includes(key))) continue;
    const inside = pathTo(value, wanted, depth - 1);
    if (inside !== null) return inside ? `${key}.${inside}` : key;
  }
  return null;
}

/** The property behind a tag as the operators name it: { ref, path, target }, or null when nothing about it can be animated. */
export function propertyAt(doc, { target, key }, index = -1) {
  const obj = activeObject(doc);
  const places = [...(obj ? [[`obj:${obj.id}`, obj], ...(obj.data && typeof obj.data === 'object' ? [[`data:${obj.id}`, obj.data]] : []), ...(obj.materials ?? []).filter(Boolean).map((id) => [`mat:${id}`, getMaterial(doc, id)])] : []), ['world', doc.world], ['scene', doc]];
  // What is in an object's data is named from there.
  places.sort((a, b) => Number(b[0].startsWith('data:')) - Number(a[0].startsWith('data:')));
  for (const [ref, thing] of places) {
    const stem = thing && pathTo(thing, target);
    if (stem == null) continue;
    const path = `${stem ? `${stem}.` : ''}${key}${index >= 0 ? `.${index}` : ''}`;
    if (!partsOf(thing, path).length && !partsOf(thing, path.replace(/\.\d+$/, '')).length) return null;
    return { ref, path: Array.isArray(getPath(thing, path)) ? partsOf(thing, path)[0] : path, target: thing, list: index >= 0 || Array.isArray(getPath(thing, path)) };
  }
  return null;
}

/** Marks the rows whose property is keyed on this frame, animated or driven. */
export function markProperties(doc, root) {
  for (const el of root.querySelectorAll('[data-prop]')) {
    if (!el._prop) continue;
    const fields = el.classList.contains('vec-field') ? [...el.children] : [el];
    fields.forEach((field, i) => {
      const at = propertyAt(doc, el._prop, el.classList.contains('vec-field') ? i : -1);
      if (!at) return;
      const s = propertyState(doc, at.target, at.path);
      field.classList.toggle('prop-keyed', s.keyed);
      field.classList.toggle('prop-animated', s.curve && !s.keyed);
      field.classList.toggle('prop-driven', s.driver);
    });
  }
}

export function propertyMenu(app, at) {
  const { doc, ctx } = app;
  const { ref, path, list } = at;
  const s = propertyState(doc, at.target, path);
  const set = ownSet(doc);
  const inSet = Boolean(set?.paths.some((p) => p.ref === ref && path.startsWith(p.path)));
  const row = (id, props = {}, label = null) => { const op = getOp(id); return { label: label ?? nameOf(op), icon: op.icon, op: id, testid: `prop-${id}${props.all === false ? '-one' : ''}`, onClick: () => { ctx.hoverProperty = { ref, path }; app.op(id, { ref, path, ...props }); } }; };
  const both = (id, all, one) => (list ? [row(id, { all: true }, all), row(id, { all: false }, one)] : [row(id, { all: false })]);
  return [
    ...(s.keyed ? [...(list ? [row('anim.keyframe_insert_button', { all: true }, t('Replace Keyframes', '키 바꾸기')), row('anim.keyframe_insert_button', { all: false }, t('Replace This Keyframe', '이 값의 키 바꾸기'))] : [row('anim.keyframe_insert_button', { all: false }, t('Replace Keyframe', '키 바꾸기'))]), ...both('anim.keyframe_delete_button', t('Delete Keyframes', '키 삭제'), t('Delete This Keyframe', '이 값의 키 삭제'))]
      : both('anim.keyframe_insert_button', t('Insert Keyframes', '키 삽입'), t('Insert This Keyframe', '이 값에만 키 삽입'))),
    ...(s.curve ? [...both('anim.keyframe_clear_button', t('Clear All Keyframes', '키 모두 지우기'), t('Clear Keyframes of This Value', '이 값의 키 모두 지우기')), null, row('anim.view_curve_in_graph_editor', { all: list }), row('anim.view_curve_in_graph_editor', { all: false, isolate: true }, t('Show Only This Curve in Graph Editor', '그래프 에디터에서 이 커브만 보기'))] : []),
    null,
    ...(s.driver ? [row('anim.driver_button_edit'), row('anim.copy_driver_button'), ...both('anim.driver_button_remove', t('Delete Drivers', '드라이버 모두 삭제'), t('Delete This Driver', '이 값의 드라이버 삭제'))] : both('anim.driver_button_add', t('Add Drivers to All', '모든 성분에 드라이버 추가'), t('Add Driver', '드라이버 추가'))),
    ...(copiedDriver() ? [row('anim.paste_driver_button')] : []),
    null,
    ...(inSet ? [row('anim.keyingset_button_remove')] : both('anim.keyingset_button_add', t('Add All to Keying Set', '모두 키잉 세트에 넣기'), t('Add to Keying Set', '키잉 세트에 넣기'))),
    null,
    ...propertyRows(app, at, row, list),
  ];
}

/** The keys that act on the property under the pointer. */
const KEYS = { i: 'keyframe_insert_button', 'A-i': 'keyframe_delete_button', 'A-S-i': 'keyframe_clear_button', 'C-d': 'driver_button_add', 'C-A-d': 'driver_button_remove', k: 'keyingset_button_add', 'A-k': 'keyingset_button_remove' };
const propertyKey = (app) => (e) => {
  const at = app.ctx.hoverProperty;
  const pressed = `${e.ctrlKey || e.metaKey ? 'C-' : ''}${e.altKey ? 'A-' : ''}${e.shiftKey ? 'S-' : ''}${/^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : e.key}`;
  const more = PROPERTY_KEYS[pressed];
  if (at && more) { app.op(more[0], { ref: at.ref, path: at.path, ...more[1] }); return true; }
  const id = KEYS[pressed];
  if (!at || !id) return false;
  app.op(`anim.${id}`, { ...at, ...(id === 'keyingset_button_remove' ? {} : { all: true }) });
  return true;
};

/** Opens that menu on a right click anywhere in a panel, and keeps ctx.hoverProperty on what is under the pointer. */
export function watchProperties(app, root) {
  const find = (e) => {
    const el = e.target.closest?.('[data-prop]');
    if (!el?._prop) return null;
    const rows = el.classList.contains('vec-field') ? [...el.children] : null;
    return propertyAt(app.doc, el._prop, rows ? rows.findIndex((r) => r.contains(e.target)) : -1);
  };
  root.addEventListener('pointerover', (e) => { const at = e.target.closest?.('[data-prop]') ? find(e) : null; app.ctx.hoverProperty = at ? { ref: at.ref, path: at.path } : null; });
  root.addEventListener('pointerleave', () => { app.ctx.hoverProperty = null; });
  root.addEventListener('contextmenu', (e) => {
    const at = find(e);
    if (!at) return;
    e.preventDefault();
    e.stopPropagation();
    openMenu(propertyMenu(app, at), e.clientX, e.clientY);
  });
  return { onKey: propertyKey(app) };
}
