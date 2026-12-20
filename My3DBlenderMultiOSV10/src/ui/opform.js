// A form for an operator's adjustable properties (the Adjust Last Operation panel and "run with options").
import { h } from './dom.js';
import { enumName, nameOf, t } from './i18n.js';
import { colorField, numField, row, select, textField, toggle, vecField } from './widgets.js';

/** Lists a form offers that come from the document; the program fills them in. */
export const formSources = { images: () => [] };

export function propsForm(op, values, onChange) {
  const out = [];
  let part = null; // a heading waits for the first row under it
  for (const p of op.props) {
    if (p.part) part = p.part;
    if (p.hidden || (p.when && !p.when(values))) continue;
    if (part) { out.push(h('div', { className: 'note-line form-part' }, t(...part))); part = null; }
    const change = (v) => onChange({ [p.name]: v });
    const label = nameOf(p);
    const testid = `op-${p.name}`;
    if (p.type === 'number' || p.type === 'int') out.push(row(label, numField({ value: values[p.name], step: p.step ?? 0.1, min: p.min, max: p.max, int: p.type === 'int', testid, onChange: (v, final) => { if (final) change(v); } })));
    else if (p.type === 'bool') out.push(toggle({ value: values[p.name], label, testid, onChange: change }));
    else if (p.type === 'enum') out.push(row(label, select({ value: values[p.name], options: p.names ? p.options.map((v) => [v, p.names[v] ? t(...p.names[v]) : enumName(v)]) : p.options, testid, onChange: change })));
    else if (p.type === 'vec3') out.push(h('div', { className: 'note-line' }, label), vecField({ value: [...values[p.name]], step: p.step ?? 0.1, testid, onChange: (v, final) => { if (final) change(v); } }));
    else if (p.type === 'vec2') out.push(h('div', { className: 'note-line' }, label), vecField({ value: [...values[p.name]], step: p.step ?? 0.1, min: p.min, max: p.max, testid, onChange: (v, final) => { if (final) change(v); } }));
    else if (p.type === 'color') out.push(row(label, colorField({ value: values[p.name], testid, onChange: (v, final) => { if (final) change([...v.slice(0, 3), values[p.name]?.[3] ?? 1]); } })));
    else if (p.type === 'flags') out.push(h('div', { className: 'note-line' }, label), ...p.options.map((v) => toggle({ value: values[p.name].includes(v), label: enumName(v), testid: `${testid}-${v}`, onChange: (on) => change(p.options.filter((x) => (x === v ? on : values[p.name].includes(x)))) })));
    else if (p.type === 'image') out.push(row(label, select({ value: values[p.name], options: [['', t('(last one fitting)', '(알맞은 마지막 것)')], ...formSources.images().map((i) => [i.id, i.name])], testid, onChange: change })));
    else if (p.type === 'string') out.push(row(label, textField({ value: values[p.name], testid, onChange: change })));
  }
  return out;
}
