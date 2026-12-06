// The task panel (left panel, "Tasks" tab): a form a command asks the user to fill (app.form), the
// parameters of an object being created or edited (app.openTask — OK keeps it, Cancel takes it back), or
// the sketch being edited (its tools, solver state and constraints). Forms are plain field lists:
//
//   { title, icon, ko/en, fields: [{ key, kind, ko, en, value, options, min, max, step, tip }], ok, cancel }
//
// kinds: length · angle · float · int · percent · bool · enum (options: values or { value, ko, en }) · string ·
// text · color · vector · objects (names; filled from the selection) · object · sub (an object's sub-elements).
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { formatQuantity, parseQuantity } from '../core/units.js';
import { typeOf, propLabel } from '../core/types.js';
import { optionName, hasOptionWord } from '../i18n/prop-words.js';

const labelOf = (f, L) => (L === 'ko' ? f.ko : f.en) ?? f.label ?? f.en ?? f.key;
const optValue = (o) => (o && typeof o === 'object' ? o.value : o);
// A bare choice ('TwoDistances') is named from the shared words when they know it; other strings (file or object
// names, a script's own choices) show as they are.
const optLabel = (o, L) => (o && typeof o === 'object' ? (L === 'ko' ? o.ko : o.en) ?? o.label ?? String(o.value) : hasOptionWord(o) ? optionName(o, L) : String(o));
const num = (v, d = 6) => (Number.isFinite(Number(v)) ? String(Number(Number(v).toFixed(d))) : '');

function fieldInput(f, value, { L, unitSystem, doc }) {
  const base = `data-task-field="${escapeHtml(f.key)}"`;
  switch (f.kind) {
    case 'bool': return `<label class="task-check"><input type="checkbox" ${base} ${value ? 'checked' : ''} /><span>${escapeHtml(labelOf(f, L))}</span></label>`;
    case 'enum': return `<select class="task-input" ${base}>${(f.options ?? []).map((o) => `<option value="${escapeHtml(optValue(o))}" ${String(optValue(o)) === String(value) ? 'selected' : ''}>${escapeHtml(optLabel(o, L))}</option>`).join('')}</select>`;
    case 'color': return `<input class="task-color" type="color" ${base} value="${escapeHtml(value ?? '#cccccc')}" />`;
    case 'text': return `<textarea class="task-input task-text" ${base} rows="${f.rows ?? 6}" spellcheck="false">${escapeHtml(value ?? '')}</textarea>`;
    case 'json': return `<textarea class="task-input task-text" ${base} rows="${f.rows ?? 5}" spellcheck="false">${escapeHtml(JSON.stringify(value ?? null))}</textarea>`;
    case 'length': case 'angle': return `<input class="task-input num" type="text" ${base} value="${escapeHtml(formatQuantity(value, f.kind, { system: unitSystem, decimals: 4 }))}" />`;
    case 'percent': case 'float': case 'int': return `<input class="task-input num" type="text" ${base} value="${escapeHtml(num(value))}" />`;
    case 'vector': return `<span class="task-vector">${[0, 1, 2].map((i) => `<input class="task-input num" type="text" ${base} data-index="${i}" value="${escapeHtml(num(value?.[i] ?? 0))}" aria-label="${'xyz'[i]}" />`).join('')}</span>`;
    case 'objects': case 'object': case 'sub': {
      const list = f.kind === 'object' ? (value ? [value] : []) : value ?? [];
      const text = list.map((v) => (typeof v === 'string' ? doc?.get(v)?.label ?? v : `${doc?.get(v.obj)?.label ?? v.obj}${v.subs?.length ? `:${v.subs.join(',')}` : ''}`)).join(', ');
      return `<span class="task-pick"><span class="task-pick-list" title="${escapeHtml(text)}">${escapeHtml(text || (L === 'ko' ? '(선택 없음)' : '(nothing)'))}</span><button class="small-button" data-task-pick="${escapeHtml(f.key)}" title="${escapeHtml(L === 'ko' ? '지금 선택한 것으로 채웁니다' : 'Fill from the current selection')}">${icon('pickTarget')}<span>${escapeHtml(L === 'ko' ? '선택 사용' : 'Use selection')}</span></button></span>`;
    }
    default: return `<input class="task-input" type="text" ${base} value="${escapeHtml(value ?? '')}" />`;
  }
}

/** The task panel's HTML for a form; values: the current values by key. */
export function formHtml(form, values, { L = 'ko', unitSystem = 'mm', doc = null } = {}) {
  const title = (L === 'ko' ? form.ko : form.en) ?? form.title ?? '';
  const rows = (form.fields ?? []).map((f) => {
    if (f.kind === 'heading') return `<h4 class="task-heading">${escapeHtml(labelOf(f, L))}</h4>`;
    if (f.kind === 'note') return `<p class="task-note">${escapeHtml(labelOf(f, L))}</p>`;
    const tip = f.tip ? (L === 'ko' ? f.tip.ko : f.tip.en) ?? '' : '';
    const input = fieldInput(f, values[f.key], { L, unitSystem, doc });
    return f.kind === 'bool' ? `<div class="task-row wide" title="${escapeHtml(tip)}">${input}</div>` : `<label class="task-row ${f.kind === 'text' || f.kind === 'json' ? 'tall' : ''}" title="${escapeHtml(tip)}"><span class="task-label">${escapeHtml(labelOf(f, L))}</span>${input}</label>`;
  }).join('');
  const ok = form.okLabel ? (L === 'ko' ? form.okLabel.ko : form.okLabel.en) : L === 'ko' ? '확인' : 'OK';
  return `<div class="task-box">
    <div class="task-title">${icon(form.icon ?? 'task')}<b>${escapeHtml(title)}</b></div>
    ${form.message ? `<p class="task-note">${escapeHtml(L === 'ko' ? form.message.ko ?? form.message : form.message.en ?? form.message)}</p>` : ''}
    <div class="task-fields">${rows}</div>
    ${form.preview ? `<div class="task-preview">${form.preview}</div>` : ''}
    <div class="task-buttons">
      ${form.noCancel ? '' : `<button class="button" data-task-cancel title="${escapeHtml(L === 'ko' ? '취소 (Esc)' : 'Cancel (Esc)')}">${icon('close')}<span>${escapeHtml(L === 'ko' ? '취소' : 'Cancel')}</span></button>`}
      <button class="button primary" data-task-ok title="${escapeHtml(L === 'ko' ? '확인 (Enter)' : 'OK (Enter)')}">${icon('check')}<span>${escapeHtml(ok)}</span></button>
    </div>
  </div>`;
}

/** Reads one field input into its value (null when the text does not parse). */
export function readField(f, input, current) {
  if (f.kind === 'bool') return input.checked;
  if (f.kind === 'json') { try { return JSON.parse(input.value); } catch { return null; } }
  if (f.kind === 'length' || f.kind === 'angle') { const n = parseQuantity(input.value, f.kind); return Number.isFinite(n) ? clampNum(f, n) : null; }
  if (f.kind === 'float' || f.kind === 'percent') { const n = Number(String(input.value).replace(/%\s*$/, '')); return Number.isFinite(n) ? clampNum(f, n) : null; }
  if (f.kind === 'int') { const n = Math.round(Number(input.value)); return Number.isFinite(n) ? clampNum(f, n) : null; }
  if (f.kind === 'vector') { const v = Array.isArray(current) ? [...current] : [0, 0, 0]; const n = Number(input.value); if (!Number.isFinite(n)) return null; v[Number(input.dataset.index)] = n; return v; }
  if (f.kind === 'enum') { const o = (f.options ?? []).find((x) => String(optValue(x)) === input.value); return o == null ? input.value : optValue(o); }
  return input.value;
}

const clampNum = (f, n) => Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, n));

/** A property's enum choices for a form, named like the property editor names them (optionLabels first). */
function enumChoices(p, obj) {
  const opts = typeof p.options === 'function' ? p.options(obj) : p.options;
  if (!Array.isArray(opts)) return opts;
  return opts.map((o) => (o && typeof o === 'object' ? o : { value: o, ko: p.optionLabels?.[o]?.ko ?? optionName(o, 'ko'), en: p.optionLabels?.[o]?.en ?? optionName(o, 'en') }));
}

/** A form for an object's own parameters (the properties marked task: true, else its Data properties). */
export function objectForm(obj, { L = 'ko' } = {}) {
  const def = typeOf(obj.type);
  const marked = (def?.props ?? []).filter((p) => p.task);
  const props = (marked.length ? marked : (def?.props ?? []).filter((p) => !p.hidden && p.kind !== 'data' && p.kind !== 'placement' && p.kind !== 'text'));
  const KIND = { linkList: 'objects', link: 'object', linkSub: 'sub', linkSubList: 'sub' };
  return {
    title: obj.label, icon: def?.icon ?? 'cube',
    ko: `${def?.ko ?? obj.type}: ${obj.label}`, en: `${def?.en ?? obj.type}: ${obj.label}`,
    fields: props.filter((p) => !['floatList', 'vectorList', 'stringList', 'file', 'material'].includes(p.kind)).map((p) => ({
      key: p.key, kind: KIND[p.kind] ?? p.kind, ko: propLabel(p, 'ko'), en: propLabel(p, 'en'), options: enumChoices(p, obj), min: p.min, max: p.max, tip: p.tip,
    })),
    L,
  };
}
