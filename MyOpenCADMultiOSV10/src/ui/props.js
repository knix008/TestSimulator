// The property editor (right panel): the selected object's properties by group, on two tabs — Data (what
// it is built from) and View (how it looks). Numbers take units ("2 cm", "45 °") and expressions: a value
// that starts with "=" binds the property to an expression (=Box.Length * 2), shown with ƒ.
// The HTML carries data-* fields; the app turns their change events into commitProp(...) calls.
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { typeOf, VIEW_PROPS, propLabel, LINK_KINDS, NUMBER_KINDS } from '../core/types.js';
import { formatQuantity, parseQuantity } from '../core/units.js';
import { normalizePlacement, toEuler, fromEuler } from '../core/placement.js';
import { isExpressionText } from '../core/expr.js';
import { groupName, optionName } from '../i18n/prop-words.js';

const groupLabel = (g, L) => groupName(g, L);
/** An enum choice as shown: the property's own optionLabels first, else the shared words (i18n/prop-words.js). */
const enumLabel = (def, o, L) => def.optionLabels?.[o]?.[L] ?? optionName(o, L);

const fmtNum = (v, d = 6) => (Number.isFinite(Number(v)) ? String(Number(Number(v).toFixed(d))) : '');

function numberText(def, value, unitSystem) {
  if (def.kind === 'length' || def.kind === 'angle') return formatQuantity(value, def.kind, { system: unitSystem, decimals: 3 });
  if (def.kind === 'percent') return `${fmtNum(value, 3)} %`;
  return fmtNum(value);
}

/** One editor row's input for a property value. */
function editorFor(def, obj, value, ctx) {
  const { L, unitSystem, doc, scope } = ctx;
  const key = def.key;
  const expr = scope === 'data' ? obj.expr?.[key] : null;
  const ro = def.readOnly ? 'readonly' : '';
  const base = `data-scope="${scope}" data-obj="${escapeHtml(obj.name)}" data-key="${escapeHtml(key)}"`;
  if (expr) {
    return `<span class="prop-expr" title="${escapeHtml(expr)}">ƒ</span><input class="prop-input" type="text" ${base} value="${escapeHtml(`=${expr}`)}" title="${escapeHtml(`${numberText(def, value, unitSystem)} = ${expr}`)}" ${ro} />`;
  }
  switch (def.kind) {
    case 'bool':
      return `<label class="prop-check"><input type="checkbox" ${base} ${value ? 'checked' : ''} ${def.readOnly ? 'disabled' : ''} /><span>${escapeHtml(value ? (L === 'ko' ? '예' : 'true') : (L === 'ko' ? '아니오' : 'false'))}</span></label>`;
    case 'enum': {
      const opts = typeof def.options === 'function' ? def.options(obj, doc) : def.options ?? [];
      return `<select class="prop-input" ${base} ${def.readOnly ? 'disabled' : ''}>${opts.map((o) => `<option value="${escapeHtml(o)}" ${o === value ? 'selected' : ''}>${escapeHtml(enumLabel(def, o, L))}</option>`).join('')}</select>`;
    }
    case 'color':
      return `<input class="prop-color" type="color" ${base} value="${escapeHtml(value ?? '#cccccc')}" ${def.readOnly ? 'disabled' : ''} /><span class="prop-color-text">${escapeHtml(value ?? '')}</span>`;
    case 'length': case 'angle': case 'float': case 'int': case 'percent':
      return `<input class="prop-input num" type="text" ${base} value="${escapeHtml(numberText(def, value, unitSystem))}" ${ro} />`;
    case 'string': case 'file': case 'material':
      return `<input class="prop-input" type="text" ${base} value="${escapeHtml(value ?? '')}" ${ro} />`;
    case 'text':
      return `<button class="prop-more" data-prop-text="${escapeHtml(obj.name)}" data-key="${escapeHtml(key)}" title="${escapeHtml(L === 'ko' ? '편집…' : 'Edit…')}">${icon('edit')}<span>${escapeHtml(String(value ?? '').split('\n')[0].slice(0, 40) || '…')}</span></button>`;
    case 'link': {
      const target = value ? doc.get(value) : null;
      return `<span class="prop-link" title="${escapeHtml(value ?? '')}">${icon(target ? typeOf(target.type)?.icon ?? 'cube' : 'link')}<span>${escapeHtml(target ? target.label : value ?? (L === 'ko' ? '(없음)' : '(none)'))}</span></span>${def.readOnly ? '' : `<button class="icon-button" data-prop-link="${escapeHtml(obj.name)}" data-key="${escapeHtml(key)}" title="${escapeHtml(L === 'ko' ? '선택한 객체로 바꾸기' : 'Set to the selected object')}">${icon('pickTarget')}</button>`}`;
    }
    case 'linkList': case 'stringList': case 'floatList': {
      const list = Array.isArray(value) ? value : [];
      const shown = def.kind === 'linkList' ? list.map((n) => doc.get(n)?.label ?? n) : list;
      return `<span class="prop-list" title="${escapeHtml(shown.join(', '))}">[${list.length}] ${escapeHtml(shown.join(', ').slice(0, 60))}</span>${def.kind === 'linkList' && !def.readOnly ? `<button class="icon-button" data-prop-link="${escapeHtml(obj.name)}" data-key="${escapeHtml(key)}" title="${escapeHtml(L === 'ko' ? '선택한 객체들로 바꾸기' : 'Set to the selected objects')}">${icon('pickTarget')}</button>` : def.kind !== 'linkList' && !def.readOnly ? `<button class="icon-button" data-prop-json="${escapeHtml(obj.name)}" data-key="${escapeHtml(key)}" title="${escapeHtml(L === 'ko' ? '편집…' : 'Edit…')}">${icon('edit')}</button>` : ''}`;
    }
    case 'linkSub': case 'linkSubList': {
      const list = def.kind === 'linkSub' ? (value ? [value] : []) : value ?? [];
      const text = list.map((v) => `${doc.get(v.obj)?.label ?? v.obj}${v.subs?.length ? ` (${v.subs.join(', ')})` : ''}`).join('; ');
      return `<span class="prop-list" title="${escapeHtml(text)}">${escapeHtml(text || (L === 'ko' ? '(없음)' : '(none)'))}</span>${def.readOnly ? '' : `<button class="icon-button" data-prop-link="${escapeHtml(obj.name)}" data-key="${escapeHtml(key)}" title="${escapeHtml(L === 'ko' ? '선택한 요소로 바꾸기' : 'Set to the selected elements')}">${icon('pickTarget')}</button>`}`;
    }
    default:
      return `<span class="muted">${escapeHtml(JSON.stringify(value)?.slice(0, 40) ?? '')}</span>`;
  }
}

/** Sub rows of a vector (x, y, z) or a placement (position, axis, angle, and yaw/pitch/roll). */
function subRows(def, obj, value, ctx) {
  const { unitSystem, scope, L } = ctx;
  const base = (part) => `data-scope="${scope}" data-obj="${escapeHtml(obj.name)}" data-key="${escapeHtml(def.key)}" data-part="${part}"`;
  const len = (v) => formatQuantity(v, 'length', { system: unitSystem, decimals: 3 });
  const ang = (v) => formatQuantity(v, 'angle', { system: unitSystem, decimals: 3 });
  const row = (label, part, text) => `<div class="prop-row sub"><span class="prop-name">${escapeHtml(label)}</span><span class="prop-value"><input class="prop-input num" type="text" ${base(part)} value="${escapeHtml(text)}" ${def.readOnly ? 'readonly' : ''} /></span></div>`;
  if (def.kind === 'vector') {
    const v = Array.isArray(value) ? value : [0, 0, 0];
    const fmt = def.unit === 'length' ? len : fmtNum;
    return ['x', 'y', 'z'].map((a, i) => row(a, `v${i}`, fmt(v[i]))).join('');
  }
  if (def.kind === 'placement') {
    const p = normalizePlacement(value);
    const e = toEuler(p);
    const k = L === 'ko';
    return [
      row(k ? '위치 x' : 'Position x', 'b0', len(p.base[0])), row(k ? '위치 y' : 'Position y', 'b1', len(p.base[1])), row(k ? '위치 z' : 'Position z', 'b2', len(p.base[2])),
      row(k ? '축 x' : 'Axis x', 'a0', fmtNum(p.axis[0], 6)), row(k ? '축 y' : 'Axis y', 'a1', fmtNum(p.axis[1], 6)), row(k ? '축 z' : 'Axis z', 'a2', fmtNum(p.axis[2], 6)),
      row(k ? '각도' : 'Angle', 'angle', ang(p.angle)),
      row(k ? '요(z)' : 'Yaw (z)', 'yaw', ang(e.yaw)), row(k ? '피치(y)' : 'Pitch (y)', 'pitch', ang(e.pitch)), row(k ? '롤(x)' : 'Roll (x)', 'roll', ang(e.roll)),
    ].join('');
  }
  return '';
}

/**
 * The editor's HTML for the selected objects (the first one is edited; several selected of one type edit
 * together). tab: 'data' | 'view'. collapsed: Set of group names folded.
 */
export function propertiesHtml(doc, names, { tab = 'data', L = 'ko', collapsed = new Set(), unitSystem = 'mm' } = {}) {
  const objs = names.map((n) => doc?.get(n)).filter(Boolean);
  const tabs = `<div class="prop-tabs" role="tablist">
    <button class="prop-tab ${tab === 'view' ? '' : 'active'}" data-prop-tab="data" role="tab" aria-selected="${tab !== 'view'}">${icon('table')}<span>${escapeHtml(L === 'ko' ? '데이터' : 'Data')}</span></button>
    <button class="prop-tab ${tab === 'view' ? 'active' : ''}" data-prop-tab="view" role="tab" aria-selected="${tab === 'view'}">${icon('eye')}<span>${escapeHtml(L === 'ko' ? '보기' : 'View')}</span></button>
  </div>`;
  if (!objs.length) {
    const info = doc ? `<div class="prop-doc"><div class="prop-row"><span class="prop-name">${escapeHtml(L === 'ko' ? '문서' : 'Document')}</span><span class="prop-value">${escapeHtml(doc.label)}</span></div>
      <div class="prop-row"><span class="prop-name">${escapeHtml(L === 'ko' ? '객체 수' : 'Objects')}</span><span class="prop-value">${doc.list().length}</span></div>
      ${['author', 'company', 'comment', 'license'].map((k) => `<div class="prop-row"><span class="prop-name">${escapeHtml({ author: ['만든 이', 'Author'], company: ['회사', 'Company'], comment: ['설명', 'Comment'], license: ['라이선스', 'License'] }[k][L === 'ko' ? 0 : 1])}</span><span class="prop-value"><input class="prop-input" type="text" data-doc-meta="${k}" value="${escapeHtml(doc.meta[k] ?? '')}" /></span></div>`).join('')}</div>` : '';
    return `${tabs}<div class="prop-empty">${icon('info')}<span>${escapeHtml(L === 'ko' ? '모델 트리나 3D 보기에서 객체를 고르면 속성이 여기에 나옵니다.' : 'Select an object in the tree or the 3D view to see its properties here.')}</span></div>${info}`;
  }
  const obj = objs[0];
  const def = typeOf(obj.type);
  const defs = tab === 'view' ? VIEW_PROPS : (def?.props ?? []).filter((p) => !(typeof p.hidden === 'function' ? p.hidden(obj, doc) : p.hidden) && p.kind !== 'data');
  const values = tab === 'view' ? obj.view : obj.props;
  const groups = new Map();
  for (const p of defs) { if (!groups.has(p.group)) groups.set(p.group, []); groups.get(p.group).push(p); }
  const ctx = { L, unitSystem, doc, scope: tab === 'view' ? 'view' : 'data' };
  const head = `<div class="prop-head">${icon(def?.icon ?? 'cube')}<b title="${escapeHtml(obj.name)}">${escapeHtml(obj.label)}</b><span class="muted">${escapeHtml((L === 'ko' ? def?.ko : def?.en) ?? obj.type)}${objs.length > 1 ? ` · ${objs.length}` : ''}</span></div>`;
  const rows = [];
  if (tab !== 'view') {
    rows.push(`<div class="prop-row"><span class="prop-name">${escapeHtml(L === 'ko' ? '이름(라벨)' : 'Label')}</span><span class="prop-value"><input class="prop-input" type="text" data-label-of="${escapeHtml(obj.name)}" value="${escapeHtml(obj.label)}" /></span></div>`);
  }
  for (const [g, list] of groups) {
    const folded = collapsed.has(g);
    rows.push(`<button class="prop-group ${folded ? 'folded' : ''}" data-prop-group="${escapeHtml(g)}" aria-expanded="${!folded}">${icon(folded ? 'chevronRight' : 'chevronDown')}<span>${escapeHtml(groupLabel(g, L))}</span></button>`);
    if (folded) continue;
    for (const p of list) {
      const value = values[p.key];
      const tip = p.tip ? (L === 'ko' ? p.tip.ko : p.tip.en) : '';
      const expandable = p.kind === 'vector' || p.kind === 'placement';
      rows.push(`<div class="prop-row ${expandable ? 'has-sub' : ''}" title="${escapeHtml(tip || p.key)}"><span class="prop-name">${escapeHtml(propLabel(p, L))}</span><span class="prop-value">${expandable ? `<span class="muted">${escapeHtml(p.kind === 'placement' ? placementSummary(value, unitSystem) : (value ?? []).map((v) => fmtNum(v, 3)).join(', '))}</span>` : editorFor(p, obj, value, ctx)}</span></div>`);
      if (expandable) rows.push(subRows(p, obj, value, ctx));
    }
  }
  return `${tabs}${head}<div class="prop-list-body" role="table">${rows.join('')}</div>`;
}

function placementSummary(value, unitSystem) {
  const p = normalizePlacement(value);
  return `(${p.base.map((v) => formatQuantity(v, 'length', { system: unitSystem, decimals: 3 })).join(', ')}) ${formatQuantity(p.angle, 'angle', { system: unitSystem, decimals: 3 })}`;
}

/**
 * Reads an edited input into { kind: 'value' | 'expr' | 'clearExpr', value } for a property, or { error }.
 * Placement and vector parts are merged into the current value.
 */
export function readPropInput(input, def, current) {
  const raw = input.type === 'checkbox' ? input.checked : input.value;
  const part = input.dataset.part;
  if (typeof raw === 'string' && isExpressionText(raw) && !part) {
    const text = raw.trim().replace(/^=/, '').trim();
    return text ? { kind: 'expr', value: text } : { kind: 'clearExpr' };
  }
  if (part && def.kind === 'vector') {
    const v = Array.isArray(current) ? [...current] : [0, 0, 0];
    const n = def.unit === 'length' ? parseQuantity(raw, 'length') : Number(raw);
    if (!Number.isFinite(n)) return { error: raw };
    v[Number(part.slice(1))] = n;
    return { kind: 'value', value: v };
  }
  if (part && def.kind === 'placement') {
    const p = normalizePlacement(current);
    const next = { base: [...p.base], axis: [...p.axis], angle: p.angle };
    if (/^b\d$/.test(part)) { const n = parseQuantity(raw, 'length'); if (!Number.isFinite(n)) return { error: raw }; next.base[Number(part[1])] = n; }
    else if (/^a\d$/.test(part)) { const n = Number(raw); if (!Number.isFinite(n)) return { error: raw }; next.axis[Number(part[1])] = n; if (!next.axis.some((x) => Math.abs(x) > 1e-12)) return { error: raw }; }
    else if (part === 'angle') { const n = parseQuantity(raw, 'angle'); if (!Number.isFinite(n)) return { error: raw }; next.angle = n; }
    else {
      const e = toEuler(p);
      const n = parseQuantity(raw, 'angle');
      if (!Number.isFinite(n)) return { error: raw };
      e[part] = n;
      const r = fromEuler(e.yaw, e.pitch, e.roll);
      return { kind: 'value', value: { base: next.base, axis: r.axis, angle: r.angle } };
    }
    return { kind: 'value', value: next };
  }
  if (NUMBER_KINDS.has(def.kind)) {
    const kind = def.kind === 'length' ? 'length' : def.kind === 'angle' ? 'angle' : null;
    const n = kind ? parseQuantity(raw, kind) : Number(String(raw).replace(/%\s*$/, '').trim());
    if (!Number.isFinite(n)) return { error: raw };
    return { kind: 'value', value: n };
  }
  if (LINK_KINDS.has(def.kind)) return { error: raw };
  return { kind: 'value', value: raw };
}
