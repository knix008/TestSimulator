// Small form controls shared by the inspector and the dialogs.
import { t } from '../core/i18n.js';
import { escapeHtml, clamp } from '../core/util.js';
import { resolveColor, THEME_COLOR_KEYS } from '../core/model.js';
import { store } from '../core/store.js';
import { icon } from './uiIcons.js';
import { popover } from './dialogs.js';

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}

export function section(title, ic, ...content) {
  return h('div', { class: 'insp-sec' }, h('h4', { html: `<span class="h-ico">${icon(ic)}</span>${escapeHtml(title)}` }), ...content);
}
export function row(label, ...ctl) {
  return h('div', { class: 'insp-row' }, h('label', { text: label, title: label }), h('div', { class: 'insp-ctl' }, ...ctl));
}

/** Number field with − / + buttons. onChange(value, { live }) */
export function numField(value, { min = -1e9, max = 1e9, step = 1, unit = '', label = '', decimals = 0, onChange, width } = {}) {
  const inp = h('input', { type: 'number', step: String(step) });
  const fmt = (v) => (v === undefined || v === null || Number.isNaN(v) ? '' : String(Math.round(v * 10 ** decimals) / 10 ** decimals));
  inp.value = fmt(value);
  if (value === undefined) inp.placeholder = '—';
  const commit = (v, live) => { if (String(v).trim() === '' || Number.isNaN(Number(v))) return; v = clamp(Number(v), min, max); if (!live) inp.value = fmt(v); onChange?.(v, { live }); };
  inp.addEventListener('change', () => (inp._liveKey ? liveSession(inp, () => commit(inp.value)) : commit(inp.value)));
  // applied while typing (user rule 2026-12-04: every Task Pane change takes effect at once), without
  // rewriting what is being typed; Enter / leaving the field tidies the number
  let liveT = 0;
  inp.addEventListener('input', () => { clearTimeout(liveT); liveT = setTimeout(() => liveSession(inp, () => commit(inp.value, true)), 120); });
  inp.dataset.live = '1';
  inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') (inp._liveKey ? liveSession(inp, () => commit(inp.value)) : commit(inp.value)); });
  const dec = h('button', { type: 'button', text: '−', title: t('cmd.smaller'), onclick: () => commit((Number(inp.value) || 0) - step) });
  const inc = h('button', { type: 'button', text: '+', title: t('cmd.bigger'), onclick: () => commit((Number(inp.value) || 0) + step) });
  const wrap = h('div', { class: 'num-field', style: width ? `width:${width}px` : '' }, label ? h('span', { class: 'nf-lbl', text: label }) : null, dec, inp, unit ? h('span', { class: 'unit', text: unit }) : null, inc);
  wrap.input = inp;
  return wrap;
}

/** Runs fn inside an editing session of this field: its changes make one undo step (store.change). */
export function liveSession(field, fn) {
  if (!field._liveKey) {
    field._liveKey = `live-${Math.random().toString(36).slice(2)}`;
    field.addEventListener('blur', () => { field._liveKey = null; if (store.liveKey?.startsWith('live-')) store.liveKey = null; }, { once: true });
  }
  const prev = store.liveKey;
  store.liveKey = field._liveKey;
  try { fn(); } finally { store.liveKey = prev; }
}
/** Any text / number field of a pane applies while typing: its own 'change' handler runs a moment after the
 *  last key (fields built by numField do this themselves). */
export function liveFields(root) {
  if (!root || root._liveFields) return;
  root._liveFields = true;
  const timers = new WeakMap();
  // the field's own 'change' when it is left (or Enter) belongs to the same edit
  root.addEventListener('change', (e) => { if (e.target._liveKey && !e.target.dataset.live && !store.liveKey) { store.liveKey = e.target._liveKey; const k = e.target._liveKey; setTimeout(() => { if (store.liveKey === k) store.liveKey = null; }, 0); } }, true);
  root.addEventListener('input', (e) => {
    const f = e.target;
    if (!f.matches?.('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]), textarea') || f.dataset.live || f.isContentEditable) return;
    clearTimeout(timers.get(f));
    timers.set(f, setTimeout(() => { if (f.isConnected) liveSession(f, () => f.dispatchEvent(new Event('change', { bubbles: true }))); }, f.type === 'color' ? 0 : 250));
  });
}

export function select(options, value, onChange, { title } = {}) {
  const s = h('select', { title });
  for (const o of options) {
    const opt = h('option', { value: o.value, text: o.label });
    if (o.style) opt.style.cssText = o.style;
    s.appendChild(opt);
  }
  s.value = value ?? '';
  s.addEventListener('change', () => onChange(s.value));
  s.addEventListener('keydown', (e) => e.stopPropagation());
  return s;
}

export function seg(options, value, onChange) {
  const box = h('div', { class: 'seg' });
  for (const o of options) {
    const b = h('button', { type: 'button', title: o.title || o.label || '', html: o.icon ? icon(o.icon) : escapeHtml(o.label) });
    if (o.value === value) b.classList.add('on');
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => { box.querySelectorAll('button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); onChange(o.value); });
    box.appendChild(b);
  }
  return box;
}

export function check(label, value, onChange) {
  const inp = h('input', { type: 'checkbox' });
  inp.checked = !!value;
  inp.addEventListener('change', () => onChange(inp.checked));
  return h('label', { class: 'dlg-check', style: 'display:flex;gap:6px;align-items:center;font-size:12px;cursor:pointer' }, inp, label);
}

export function ibtn(ic, label, onClick, { title, cls = '' } = {}) {
  const b = h('button', { type: 'button', class: `ibtn ${cls}`, title: title || label || '', html: `${ic ? icon(ic) : ''}${label ? `<span>${escapeHtml(label)}</span>` : ''}` });
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', onClick);
  return b;
}

/** The Task Pane's form of a slider (user rule 2026-12-04): − and + on its sides, the value in the middle (centred,
 *  typed directly, applied while typing). onChange(value, { live }) as range(); .value reads / sets the number. */
export function stepper(value, { min = 0, max = 100, step = 1, unit = '', decimals, onChange } = {}) {
  const dec = decimals ?? (String(step).split('.')[1]?.length || 0);
  const f = numField(value, { min, max, step, unit, decimals: dec, onChange });
  f.classList.add('stepper');
  Object.defineProperty(f, 'value', { get: () => Number(f.input.value), set: (v) => { f.input.value = v; } });
  return f;
}

export function range(value, { min = 0, max = 100, step = 1, onChange } = {}) {
  const r = h('input', { type: 'range', min, max, step, style: 'flex:1' });
  r.value = value;
  r.addEventListener('input', () => onChange(Number(r.value), { live: true }));
  r.addEventListener('change', () => onChange(Number(r.value), { live: false }));
  return r;
}

const STANDARD = ['#000000', '#404040', '#7f7f7f', '#bfbfbf', '#ffffff', '#c00000', '#ff0000', '#ffc000', '#ffff00', '#92d050',
  '#00b050', '#00b0f0', '#0070c0', '#002060', '#7030a0', '#f472b6', '#fb923c', '#a3e635', '#22d3ee', '#a78bfa'];

/** Colour well: theme colours, standard colours, recent, custom, none. */
let _label = null;   // package fillline: colorLabel, loaded with the picker
import('./colorPicker.js').then((m) => { _label = m.colorLabel; }).catch(() => {});
export function colorButton(value, onChange, { allowNone = true, allowTheme = true } = {}) {
  const theme = store.doc?.theme;
  const b = h('button', { type: 'button', class: 'color-btn' });
  const paint = (v) => {
    const c = v ? resolveColor(v, store.doc?.theme || theme) : null;
    const name = v ? (_label ? _label(v) : (v.startsWith('theme:') ? v.slice(6) : c)) : t('i.none');   // package fillline: "Accent 1, Darker 25%"
    b.innerHTML = `<span class="sw"><i style="background:${c || 'transparent'}"></i></span><span class="cname">${escapeHtml(name)}</span>`;
    b.title = name;
  };
  paint(value);
  b.addEventListener('mousedown', (e) => e.preventDefault());
  // package fillline: the full colour popup (theme tints, standard, recent, transparency, More Colors, eyedropper)
  b.addEventListener('click', () => {
    import('./colorPicker.js').then(({ colorPopup }) => colorPopup(b, {
      value, allowNone, allowTheme,
      onPick: (v) => { value = v; paint(v); onChange(v); },
      onLive: (v) => { paint(v); },
    }));
  });
  b.set = paint;
  return b;
}
function recent() { try { return JSON.parse(localStorage.getItem('msm.recentColors') || '[]'); } catch { return []; } }
function remember(c) { const l = [c, ...recent().filter((x) => x !== c)].slice(0, 10); localStorage.setItem('msm.recentColors', JSON.stringify(l)); }

export function fontSelect(value, fonts, onChange) {
  const opts = [{ value: '', label: t('i.body') }, { value: 'theme:heading', label: `${t('i.heading')} (${t('i.theme')})` }, { value: 'theme:body', label: `${t('i.body')} (${t('i.theme')})` }, ...fonts.map((f) => ({ value: f, label: f, style: `font-family:'${f}'` }))];
  if (value && !opts.some((o) => o.value === value)) opts.push({ value, label: value });
  return select(opts, value || '', (v) => onChange(v || null));
}
