// The panel of values of the user's own: each by its type, with its settings, and adding new ones.
import { convertValue, propertySettings, typeOfValue, ui } from '../core/customprops.js';
import { getMaterial } from '../core/doc.js';
import { showLiteral } from '../core/literals.js';
import { askOp } from './askop.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { button, colorField, numField, panel, row, select, textField, toggle, vecField } from './widgets.js';

const made = { kind: 'FLOAT' };
const DEG = 180 / Math.PI;
/** `path` is how operators find the holder: 'object', 'object.data', 'material', 'world', 'scene'. */
export function customPanel(app, holder, path, id = 'ob-props') {
  const list = holder.customProps ?? {};
  const set = (key, v, final = true) => { (holder.customProps ??= {})[key] = v; app.changed('Custom Property', final); };
  const field = (key, v) => {
    const u = ui(holder, key);
    const type = typeOfValue(v, u.type);
    const testid = `custom-${key}`;
    const whole = /^INT/.test(type);
    const [k, suffix] = { ANGLE: [DEG, '°'], PERCENTAGE: [1, '%'], PIXEL: [1, ' px'], DISTANCE: [1, ' m'], POWER: [1, ' W'], TEMPERATURE: [1, ' K'] }[u.subtype] ?? [1, ''];
    const range = { min: u.min === undefined ? undefined : u.min * k, max: u.max === undefined ? undefined : u.max * k };
    const one = (x, put, more) => numField({ value: x * k, int: whole, step: (u.step ?? (whole ? 1 : 0.1)) * k, decimals: whole ? undefined : u.precision, suffix, ...range, testid: more ?? testid, onChange: (y, final) => put(y / k, final) });
    if (type === 'BOOL') return toggle({ value: v, testid, onChange: (x) => set(key, x) });
    if (type === 'FLOAT' || type === 'INT') return one(v, (x, final) => set(key, x, final));
    if (type === 'DATA_BLOCK') return select({ value: v ?? '', options: [['', t('(none)', '(없음)')], ...app.doc.objects.map((o) => [o.id, o.name])], testid, onChange: (x) => set(key, x || null) });
    if (/^COLOR/.test(u.subtype ?? '') && v.length >= 3) return colorField({ value: v, testid, onChange: (x, final) => set(key, [...x, ...v.slice(3)], final) });
    if (type === 'FLOAT_ARRAY' && v.length <= 4 && !u.subtype && u.min === undefined && u.max === undefined) return vecField({ value: [...v], testid, labels: ['X', 'Y', 'Z', 'W'], onChange: (x, final) => set(key, [...x], final) });
    if (/_ARRAY$/.test(type)) return h('div', { className: 'custom-list' }, v.map((x, i) => (type === 'BOOL_ARRAY' ? toggle({ value: x, label: String(i), testid: `${testid}-${i}`, onChange: (y) => set(key, v.map((z, j) => (j === i ? y : z))) }) : one(x, (y, final) => { v[i] = y; set(key, [...v], final); }, `${testid}-${i}`))));
    if (type === 'PYTHON') return textField({ value: showLiteral(v), testid, onChange: (x) => app.op('wm.properties_edit_value', { data_path: path, property_name: key, eval_string: x }) });
    return textField({ value: v, testid, onChange: (x) => set(key, x) });
  };
  const KINDS = [['FLOAT', t('Number', '숫자')], ['INT', t('Whole Number', '정수')], ['STRING', t('Text', '글자')], ['BOOL', t('Switch', '켜기/끄기')], ['FLOAT_ARRAY', t('Vector', '벡터')], ['COLOR', t('Color', '색')], ['DATA_BLOCK', t('Object', '오브젝트')]];
  const add = () => {
    const base = made.name || 'prop';
    let name = base;
    for (let i = 1; name in list; i++) name = `${base}${i}`;
    const type = made.kind === 'COLOR' ? 'FLOAT_ARRAY' : made.kind;
    const value = { FLOAT: 1, STRING: '', BOOL: true, COLOR: [0.8, 0.8, 0.8], DATA_BLOCK: null }[made.kind] ?? convertValue(1, type, 3);
    (holder.customDefaults ??= {})[name] = structuredClone(value);
    (holder.customPropsUI ??= {})[name] = { type, ...(made.kind === 'COLOR' ? { subtype: 'COLOR', min: 0, max: 1 } : {}) };
    made.name = '';
    set(name, value);
  };
  const more = (key) => [
    button('', () => askOp(app, 'wm.properties_edit', { height: 420, values: { ...propertySettings(holder, key), data_path: path } }), { icon: 'settings', title: t('Edit', '편집'), testid: `custom-edit-${key}` }),
    button('', () => app.op('wm.properties_remove', { data_path: path, property_name: key }), { icon: 'delete', title: t('Remove', '제거'), testid: `custom-remove-${key}` }),
  ];
  const tail = (key) => h('span', { className: 'custom-more' }, more(key));
  return panel(id, t('Custom Properties', '사용자 속성'), [
    ...Object.entries(list).map(([key, v]) => { const r = row(key, field(key, v), tail(key)); r.title = ui(holder, key).description || key; r._prop = { target: list, key }; r.dataset.prop = key; return r; }),
    row(t('Name', '이름'), textField({ value: made.name ?? '', placeholder: t('New property', '새 속성'), testid: 'custom-name', onChange: (x) => { made.name = x.trim(); } })),
    row(t('Kind', '종류'), select({ value: made.kind, options: KINDS, testid: 'custom-kind', onChange: (x) => { made.kind = x; } })),
    button(t('Add Property', '속성 추가'), add, { className: 'block', icon: 'add', testid: 'custom-add' }),
  ], { closed: !Object.keys(list).length });
}
/** What tabs other than Object's show of it. */
export function ownPanels(app, state, obj) {
  const { doc } = app;
  if (state.tab === 'scene') return [customPanel(app, doc, 'scene', 's-props')];
  if (state.tab === 'world') return [customPanel(app, doc.world, 'world', 'w-props')];
  if (state.tab === 'data' && obj?.data) return [customPanel(app, obj.data, 'object.data', 'd-props')];
  const mat = state.tab === 'material' && obj ? getMaterial(doc, obj.materials[state.slot]) : null;
  return mat ? [customPanel(app, mat, `material:${mat.id}`, 'm-props')] : [];
}
