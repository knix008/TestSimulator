// The settings of a camera whose lens is a script: the text it is read from, what its parameters are set to, and what is wrong with it.
import { lensParameters, lensProblem } from '../core/customcamera.js';
import { h } from './dom.js';
import { t } from './i18n.js';
import { button, colorField, numField, row, select, textField, toggle, vecField } from './widgets.js';

export function lensRows(app, d) {
  const script = (d.script ??= { text: null, source: '', values: {} });
  const texts = app.doc.texts ?? [];
  const set = (key, value, final) => { script.values[key] = value; app.changed('Camera Parameter', final); };
  const field = (s) => {
    const value = script.values[s.name] ?? s.def;
    const testid = `lens-${s.name}`;
    const label = s.meta?.label ?? s.name;
    if (s.type === 'string') return row(label, textField({ value: String(value ?? ''), testid, onChange: (x) => set(s.name, x, true) }));
    if (s.type === 'int' && /^(checkBox|boolean)$/i.test(s.meta?.widget ?? '')) return row(label, toggle({ value: Boolean(value), testid, onChange: (x) => set(s.name, x ? 1 : 0, true) }));
    if (s.type === 'color') return row(label, colorField({ value: [...value], testid, onChange: (x, final) => set(s.name, x.slice(0, 3), final) }));
    if (Array.isArray(value)) return row(label, vecField({ value: [...value], labels: ['X', 'Y', 'Z'], step: 0.1, testid, onChange: (x, final) => set(s.name, value.map((was, i) => x[i] ?? was), final) }));
    if (typeof value === 'number') return row(label, numField({ value, int: s.type === 'int', step: s.meta?.sensitivity || (s.type === 'int' ? 1 : 0.05), min: s.meta?.min, max: s.meta?.max, testid, onChange: (x, final) => set(s.name, x, final) }));
    return null;
  };
  const problem = lensProblem(script);
  const now = texts.find((x) => x.id === script.text);
  return [
    row(t('Text', '텍스트'), select({ value: script.text ?? '', options: [['', t('(none)', '(없음)')], ...texts.map((x) => [x.id, x.name])], testid: 'lens-text', onChange: (id) => { script.text = id || null; if (id) app.op('object.camera_custom_update'); else { script.source = ''; app.changed('Camera Script', true); } } })),
    h('div', { className: 'btn-row' },
      button(t('New Script', '새 스크립트'), () => app.op('object.camera_custom_update', { create: true }), { icon: 'new', testid: 'lens-new' }),
      button(t('Read Again', '다시 읽기'), () => app.op('object.camera_custom_update'), { icon: 'refresh', testid: 'lens-update', disabled: !now })),
    now && now.body !== script.source ? h('div', { className: 'note-line' }, t('The text has changed since it was read.', '읽은 뒤에 텍스트가 바뀌었습니다.')) : null,
    problem ? h('div', { className: 'osl-error', dataset: { testid: 'lens-problem' } }, problem) : null,
    ...lensParameters(script).map(field),
    h('div', { className: 'note-line' }, t('Path-traced pictures go through the script, on the processor. The other views look through a plain lens.', '패스 트레이싱 렌더만 스크립트를 따르며 CPU로 계산합니다. 다른 보기는 일반 렌즈로 보여 줍니다.')),
  ];
}
