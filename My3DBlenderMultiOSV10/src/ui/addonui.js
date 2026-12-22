// Turns what an add-on drew (core/pyui.js) into this program's own controls and menu entries.
import { addonMenu, addonPanels } from '../core/addons.js';
import { getOp } from '../core/ops.js';
import { h } from './dom.js';
import { enumName, nameOf } from './i18n.js';
import { button, colorField, numField, panel, row, select, textField, toggle, vecField } from './widgets.js';

const opName = (item) => item.text ?? (getOp(item.id) ? nameOf(getOp(item.id)) : item.id);

function control(app, item, testid, disabled) {
  const { spec, value } = item;
  const changed = (v, final = true) => {
    try { item.set(v); app.changed(item.text, final); } catch (error) { app.status(error.message, true); app.invalidate(); }
  };
  if (spec.type === 'bool') return toggle({ value: Boolean(value), label: item.text, testid, disabled, onChange: changed });
  if (spec.type === 'number' || spec.type === 'int') return row(item.text, numField({ value, int: spec.type === 'int', min: spec.min, max: spec.max, step: spec.step ?? (spec.type === 'int' ? 1 : 0.1), testid, onChange: changed }));
  if (spec.type === 'enum') return row(item.text, select({ value, options: (spec.options ?? []).map((x) => [x, enumName(x)]), testid, onChange: changed }));
  if (spec.type === 'color') return row(item.text, colorField({ value: value.slice(0, 3), testid, onChange: (v, final) => changed([...v, ...value.slice(3)], final) }));
  if (spec.type === 'vec3') return h('div', null, h('div', { className: 'note-line' }, item.text), vecField({ value: [...value], step: 0.1, testid, onChange: changed }));
  if (spec.type === 'text' || value === null || typeof value === 'object') return row(item.text, h('span', { className: 'note-line' }, Array.isArray(value) ? value.join(', ') : String(value?.name ?? '-')));
  return row(item.text, textField({ value: String(value), testid, onChange: changed }));
}

export function addonControls(app, items, id, off = false) {
  return items.map((item, i) => {
    const testid = `${id}-${item.name ?? item.id ?? i}`;
    if (item.k === 'separator') return h('div', { className: 'addon-gap' });
    if (item.k === 'label') return h('div', { className: `note-line${item.alert ? ' addon-alert' : ''}` }, item.text);
    if (item.k === 'op') return h('div', { className: 'btn-row' }, button(opName(item), () => app.op(item.id, { ...item.props }), { testid, disabled: off || !getOp(item.id) || !app.canRun(item.id) }));
    if (item.k === 'menu') { const m = addonMenu(item.id); return m ? h('div', null, addonControls(app, m.draw(), `${testid}-${i}`, off)) : h('div', { className: 'note-line' }, item.id); }
    if (item.k === 'prop') return control(app, item, testid, off);
    return h('div', { className: `addon-${item.k}${off || item.disabled ? ' addon-off' : ''}` }, item.title ? h('div', { className: 'note-line' }, item.title) : null, addonControls(app, item.items, `${id}-${i}`, off || item.disabled));
  });
}

/** The reference's name (bl_context) of each tab of the properties editor. */
export const PROPERTIES_CONTEXT = { render: 'render', output: 'output', viewlayer: 'view_layer', scene: 'scene', world: 'world', collection: 'collection', texture: 'texture', object: 'object', modifiers: 'modifier', particles: 'particle', physics: 'physics', constraints: 'constraint', effects: 'shaderfx', data: 'data', material: 'material' };

/** The add-ons' panels for one editor, as sections to append; `context` a tab of the properties editor. */
export const addonPanelSections = (app, space, context = null) => addonPanels(space, context).map((p) => panel(`addon-${p.id}`, p.category && p.category !== p.title ? `${p.category} · ${p.title}` : p.title, addonControls(app, p.draw(), `addon-${p.id}`), { icon: 'library', closed: p.closed }));

/** What an add-on drew for a menu, as menu entries. */
export function addonMenuEntries(app, items) {
  return items.flatMap((item) => {
    if (item.k === 'separator') return [null];
    if (item.k === 'label') return [{ label: item.text, icon: 'ed-properties', disabled: true }];
    if (item.k === 'op') return [{ label: opName(item), icon: getOp(item.id)?.icon ?? 'library', op: item.id, testid: `addon-menu-${item.id}`, disabled: !getOp(item.id) || !app.canRun(item.id), onClick: () => app.op(item.id, { ...item.props }) }];
    if (item.k === 'prop') return item.spec.type === 'bool' ? [{ label: item.text, icon: 'library', checked: Boolean(item.value), onClick: () => { item.set(!item.value); app.changed(item.text, true); } }] : [];
    if (item.k === 'menu') { const m = addonMenu(item.id); return m ? [{ label: item.text ?? m.title, icon: 'library', items: () => addonMenuEntries(app, m.draw()) }] : []; }
    return addonMenuEntries(app, item.items);
  });
}

