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
  const commit = (v, live) => { v = clamp(Number(v), min, max); if (Number.isNaN(v)) return; inp.value = fmt(v); onChange?.(v, { live }); };
  inp.addEventListener('change', () => commit(inp.value));
  inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') commit(inp.value); });
  const dec = h('button', { type: 'button', text: '−', title: t('cmd.smaller'), onclick: () => commit((Number(inp.value) || 0) - step) });
  const inc = h('button', { type: 'button', text: '+', title: t('cmd.bigger'), onclick: () => commit((Number(inp.value) || 0) + step) });
  const wrap = h('div', { class: 'num-field', style: width ? `width:${width}px` : '' }, label ? h('span', { class: 'nf-lbl', text: label }) : null, dec, inp, unit ? h('span', { class: 'unit', text: unit }) : null, inc);
  wrap.input = inp;
  return wrap;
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
export function colorButton(value, onChange, { allowNone = true, allowTheme = true } = {}) {
  const theme = store.doc?.theme;
  const b = h('button', { type: 'button', class: 'color-btn' });
  const paint = (v) => {
    const c = v ? resolveColor(v, theme) : null;
    b.innerHTML = `<span class="sw"><i style="background:${c || 'transparent'}"></i></span><span class="cname">${escapeHtml(v ? (v.startsWith('theme:') ? v.slice(6) : c) : t('i.none'))}</span>`;
  };
  paint(value);
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', () => {
    const pop = h('div', { class: 'color-pop' });
    const pick = (v) => { paint(v); onChange(v); p.close(); if (v && !v.startsWith('theme:')) remember(v); };
    if (allowTheme && theme) {
      pop.appendChild(h('div', { class: 'cp-head', text: t('i.themeColors') }));
      const g = h('div', { class: 'cp-grid' });
      for (const k of THEME_COLOR_KEYS) g.appendChild(h('div', { class: 'cp-cell', title: k, style: `background:${theme.colors[k]}`, onclick: () => pick(`theme:${k}`) }));
      pop.appendChild(g);
    }
    pop.appendChild(h('div', { class: 'cp-head', text: t('i.color') }));
    const g2 = h('div', { class: 'cp-grid' });
    for (const c of STANDARD) g2.appendChild(h('div', { class: 'cp-cell', title: c, style: `background:${c}`, onclick: () => pick(c) }));
    pop.appendChild(g2);
    const rec = recent();
    if (rec.length) {
      pop.appendChild(h('div', { class: 'cp-head', text: '★' }));
      const g3 = h('div', { class: 'cp-grid' });
      for (const c of rec) g3.appendChild(h('div', { class: 'cp-cell', title: c, style: `background:${c}`, onclick: () => pick(c) }));
      pop.appendChild(g3);
    }
    const custom = h('input', { type: 'color', style: 'width:60px;height:26px;padding:0;border:none;background:none' });
    const cur = value ? resolveColor(value, theme) : '#000000';
    custom.value = /^#[0-9a-f]{6}/i.test(cur) ? cur.slice(0, 7) : '#000000';
    custom.addEventListener('change', () => pick(custom.value));
    const alpha = h('input', { type: 'range', min: 0, max: 100, value: 100, style: 'flex:1', title: t('i.opacity') });
    const applyAlpha = h('button', { type: 'button', class: 'ibtn', text: '%' , title: t('i.opacity'), onclick: () => { const a = Math.round(Number(alpha.value) * 2.55).toString(16).padStart(2, '0'); pick(`${custom.value}${a === 'ff' ? '' : a}`); } });
    pop.appendChild(h('div', { style: 'display:flex;gap:6px;align-items:center;margin-top:8px' }, custom, alpha, applyAlpha));
    // Eyedropper (text package): a colour from anywhere on screen, else from the slide
    const dropper = ibtn('eyedropper', t('tx.eyedropper'), async () => {
      p.close();
      const { pickScreenColor } = await import('./colorTools.js');
      const c = await pickScreenColor(b.ownerDocument.defaultView);
      if (c) { paint(c); onChange(c); remember(c); }
    }, { cls: 'cp-eyedropper' });
    pop.appendChild(h('div', { style: 'margin-top:6px;display:flex;gap:4px;flex-wrap:wrap' }, dropper, allowNone ? ibtn('eyeOff', t('i.none'), () => pick(null)) : null));
    const p = popover(b, pop);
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
