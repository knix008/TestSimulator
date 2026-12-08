// The colour chooser that opens under a colour button: the design's own colours, the brand kit,
// the standard swatches, gradients (where a fill can take one), no colour, and any colour by its
// code or the system picker. onPick(value, live): live while the system picker is dragged.
import { escapeHtml } from './dom.js';
import { fillRows } from './fullrows.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { SWATCHES, GRADIENTS } from '../design/library.js';

let current = null;

export function closeColorPopover() {
  current?.close();
}

export const isOpen = () => Boolean(current);

/** A gradient as CSS (for chips). */
export const gradientCss = (g) => `linear-gradient(${(g.angle ?? 90) + 90}deg, ${g.stops.map(([o, c]) => `${c} ${Math.round(o * 100)}%`).join(', ')})`;

/** "#rrggbb" or "#rrggbbaa" → { r, g, b, a } (0–255), or null. */
export function parseColor(value) {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(String(value ?? '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: m[2] ? parseInt(m[2], 16) : 255 };
}

/** { r, g, b, a } → "#rrggbb", or "#rrggbbaa" when it is not opaque. */
export function formatColor({ r, g, b, a = 255 }) {
  const h = (v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}${a < 255 ? h(a) : ''}`;
}

// The four channels of the editor: R, G, B as 0–255 and Alpha as 0–100 %.
const CHANNELS = [['r', 'R', 255], ['g', 'G', 255], ['b', 'B', 255], ['a', 'A', 100]];

export function openColorPopover(anchor, { value, design = [], brand = [], gradients = false, none = false, onPick }) {
  closeColorPopover();
  const start = parseColor(value) ?? { r: 0, g: 0, b: 0, a: 255 };
  const rgba = { ...start };
  const hex = formatColor({ ...rgba, a: 255 });
  const channelValue = (ch) => (ch === 'a' ? Math.round((rgba.a / 255) * 100) : rgba[ch]);
  const editor = `<div class="color-edit" role="group" aria-label="${escapeHtml(t('color.edit'))}">
      <div class="color-now"><span class="color-chip big"><i style="--c:${formatColor(rgba)}"></i></span><span class="color-now-text"><b class="color-now-code">${formatColor(rgba)}</b><small class="color-now-rgba"></small></span><span class="color-chip was" title="${escapeHtml(t('color.before'))}"><i style="--c:${formatColor(start)}"></i></span></div>
      ${CHANNELS.map(([ch, label, max]) => `<div class="rgba-row" data-ch="${ch}"><span class="rgba-label" title="${escapeHtml(t(`color.ch.${ch}`))}">${label}</span><input type="range" class="rgba-slider" data-no-stepper data-ch-range="${ch}" min="0" max="${max}" step="1" value="${channelValue(ch)}" aria-label="${escapeHtml(t(`color.ch.${ch}`))}"/><span class="stepper rgba-stepper"><button type="button" class="stepper-button" data-ch-step="${ch}" data-dir="-1" aria-label="${escapeHtml(t('color.less', { ch: label }))}">${icon('minus')}</button><input type="text" inputmode="numeric" class="stepper-value" data-ch-input="${ch}" value="${channelValue(ch)}" aria-label="${escapeHtml(t(`color.ch.${ch}`))}"/><button type="button" class="stepper-button" data-ch-step="${ch}" data-dir="1" aria-label="${escapeHtml(t('color.more', { ch: label }))}">${icon('plus')}</button></span></div>`).join('')}
    </div>`;
  const pop = document.createElement('div');
  pop.className = 'color-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', t('color.title'));
  const chips = (list, attr = 'data-pick') => list.map((c) => `<button type="button" class="swatch ${typeof value === 'string' && c.toLowerCase() === value.toLowerCase() ? 'on' : ''}" ${attr}="${c}" style="--c:${c}" title="${c}" aria-label="${c}"></button>`).join('');
  pop.innerHTML = `
    ${editor}
    ${design.length ? `<h4>${escapeHtml(t('color.inDesign'))}</h4><div class="swatches">${chips(design.slice(0, 16))}</div>` : ''}
    ${brand.length ? `<h4>${escapeHtml(t('color.brand'))}</h4><div class="swatches">${chips(brand)}</div>` : ''}
    <h4>${escapeHtml(t('color.standard'))}</h4><div class="swatches">${none ? `<button type="button" class="swatch none" data-pick="" title="${escapeHtml(t('color.none'))}" aria-label="${escapeHtml(t('color.none'))}"></button>` : ''}${chips(SWATCHES)}</div>
    ${gradients ? `<h4>${escapeHtml(t('color.gradients'))}</h4><div class="swatches">${GRADIENTS.map((g, i) => `<button type="button" class="swatch grad" data-gradient="${i}" style="--c:linear-gradient(${g[2] + 90}deg, ${g[0]}, ${g[1]})" aria-label="${escapeHtml(t('bg.gradientN', { n: i + 1 }))}"></button>`).join('')}</div>` : ''}
    <div class="color-custom"><input type="color" value="${hex}" aria-label="${escapeHtml(t('color.custom'))}"/><input type="text" class="color-code" value="${escapeHtml(hex)}" spellcheck="false" aria-label="${escapeHtml(t('color.code'))}"/><button type="button" class="small-button" data-apply-code>${icon('check')}<span>${escapeHtml(t('action.ok'))}</span></button></div>`;
  document.body.append(pop);
  fillRows(pop);
  const r = anchor.getBoundingClientRect();
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  pop.style.left = `${Math.max(6, Math.min(innerWidth - w - 6, r.left))}px`;
  pop.style.top = `${r.bottom + h + 6 < innerHeight ? r.bottom + 4 : Math.max(6, r.top - h - 4)}px`;
  // The editor: each change shows at once (live) and is kept as one step when the changes stop.
  let commitTimer = 0;
  let pending = false;
  const flush = () => { clearTimeout(commitTimer); if (pending) { pending = false; onPick(formatColor(rgba), false); } };
  const paintEditor = (skip) => {
    const value = formatColor(rgba);
    pop.querySelector('.color-chip.big i').style.setProperty('--c', value);
    pop.querySelector('.color-now-code').textContent = value;
    pop.querySelector('.color-now-rgba').textContent = `RGB ${rgba.r}, ${rgba.g}, ${rgba.b} · ${Math.round((rgba.a / 255) * 100)}%`;
    for (const [ch, , max] of CHANNELS) {
      const v = channelValue(ch);
      const range = pop.querySelector(`[data-ch-range="${ch}"]`);
      const input = pop.querySelector(`[data-ch-input="${ch}"]`);
      if (range !== skip) range.value = String(v);
      if (input !== skip) input.value = String(v);
      // Each slider shows the colours it runs through.
      const at = (x) => formatColor({ ...rgba, [ch]: ch === 'a' ? (x / max) * 255 : x, a: ch === 'a' ? (x / max) * 255 : 255 });
      range.style.setProperty('--track', `linear-gradient(90deg, ${at(0)}, ${at(max)})`);
      for (const b of pop.querySelectorAll(`[data-ch-step="${ch}"]`)) b.disabled = b.dataset.dir === '-1' ? v <= 0 : v >= max;
    }
    const picker = pop.querySelector('input[type="color"]');
    const code = pop.querySelector('.color-code');
    if (picker) picker.value = formatColor({ ...rgba, a: 255 });
    if (code && code !== skip) code.value = value;
  };
  const setChannel = (ch, v, skip) => {
    const max = ch === 'a' ? 100 : 255;
    const n = Math.max(0, Math.min(max, Math.round(Number(v))));
    if (!Number.isFinite(n)) return;
    rgba[ch] = ch === 'a' ? Math.round((n / 100) * 255) : n;
    paintEditor(skip);
    pending = true;
    onPick(formatColor(rgba), true);
    clearTimeout(commitTimer);
    commitTimer = setTimeout(flush, 500);
  };
  pop.addEventListener('input', (e) => {
    const range = e.target.closest('[data-ch-range]');
    if (range) setChannel(range.dataset.chRange, range.value, range);
  });
  pop.addEventListener('change', (e) => {
    const input = e.target.closest('[data-ch-input]');
    if (input) setChannel(input.dataset.chInput, input.value);
  });
  pop.addEventListener('keydown', (e) => {
    const input = e.target.closest('[data-ch-input]');
    if (!input) return;
    if (e.key === 'Enter') { e.preventDefault(); setChannel(input.dataset.chInput, input.value); flush(); }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); setChannel(input.dataset.chInput, Number(input.value) + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1)); }
  });
  paintEditor();
  const close = () => {
    flush();
    pop.remove();
    removeEventListener('pointerdown', outside, true);
    removeEventListener('keydown', key, true);
    if (current?.pop === pop) current = null;
  };
  const outside = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
  const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  addEventListener('pointerdown', outside, true);
  addEventListener('keydown', key, true);
  pop.addEventListener('click', (e) => {
    const step = e.target.closest('[data-ch-step]');
    if (step) { const ch = step.dataset.chStep; setChannel(ch, channelValue(ch) + Number(step.dataset.dir) * (e.shiftKey ? 10 : 1)); return; }
    const pick = e.target.closest('[data-pick]');
    if (pick) { pending = false; clearTimeout(commitTimer); onPick(pick.dataset.pick, false); close(); return; }
    const grad = e.target.closest('[data-gradient]');
    if (grad) { pending = false; clearTimeout(commitTimer); const g = GRADIENTS[Number(grad.dataset.gradient)]; onPick({ type: 'linear', angle: g[2], stops: [[0, g[0]], [1, g[1]]] }, false); close(); return; }
    if (e.target.closest('[data-apply-code]')) applyCode();
  });
  const picker = pop.querySelector('input[type="color"]');
  const code = pop.querySelector('.color-code');
  const fromPicker = () => { const c = parseColor(picker.value); Object.assign(rgba, { r: c.r, g: c.g, b: c.b }); paintEditor(picker); return formatColor(rgba); };
  picker.addEventListener('input', () => { onPick(fromPicker(), true); });
  picker.addEventListener('change', () => { pending = false; clearTimeout(commitTimer); onPick(fromPicker(), false); });
  const applyCode = () => {
    let v = code.value.trim();
    if (/^[0-9a-f]{6}$/i.test(v)) v = `#${v}`;
    if (/^[0-9a-f]{8}$/i.test(v)) v = `#${v}`;
    if (/^#[0-9a-f]{3}$/i.test(v)) v = `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
    if (!parseColor(v)) { code.classList.add('bad'); return; }
    pending = false;
    clearTimeout(commitTimer);
    onPick(formatColor(parseColor(v)), false);
    close();
  };
  code.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyCode(); } });
  current = { pop, close };
  return current;
}
