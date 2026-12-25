// Rows of a form from plain descriptions, and their values back:
//   { id, label, icon, type, value, options, min, max, step, unit, placeholder, tip, wide, disabled }
// type: text (default) · email · password · number · select · switch · textarea · date · time · color ·
//       colors (round buttons) · html (own control in `html`) · note (a sentence) · title (a heading)
import { escapeHtml } from './dom.js';
import { icon } from '../icons.js';
import { PALETTE } from '../format.js';
import { L } from '../i18n.js';

const e = escapeHtml;
export const row = (glyph, label, control, { tip = '', cls = '' } = {}) => `<div class="row ${cls}" ${tip ? `title="${e(tip)}"` : ''}><span class="row-label">${icon(glyph)}<span>${e(label)}</span></span><span class="row-control">${control}</span></div>`;
export const note = (text, glyph = 'info') => `<p class="settings-note">${icon(glyph)}<span>${e(text)}</span></p>`;
export const switchHtml = (attrs, on) => `<label class="switch-wrap"><input type="checkbox" ${attrs} ${on ? 'checked' : ''}/><span class="switch"></span></label>`;
export const optionsHtml = (options, value) => options.map(([v, label, glyph]) => `<option value="${e(v)}" ${glyph ? `data-icon="${glyph}"` : ''} ${String(v) === String(value) ? 'selected' : ''}>${e(label)}</option>`).join('');

export function control(f) {
  const a = `data-f="${e(f.id)}" ${f.disabled ? 'disabled' : ''} aria-label="${e(f.label ?? f.id)}"`;
  switch (f.type) {
    case 'select': return `<select ${a} ${f.icon ? `data-icon="${f.icon}"` : ''}>${optionsHtml(f.options, f.value)}</select>`;
    case 'switch': return switchHtml(a, f.value);
    case 'textarea': return `<textarea ${a} rows="${f.rows ?? 4}" placeholder="${e(f.placeholder ?? '')}">${e(f.value ?? '')}</textarea>`;
    case 'number': return `<input type="number" ${a} value="${e(f.value ?? 0)}" ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.max !== undefined ? `max="${f.max}"` : ''} step="${f.step ?? 1}" ${f.unit ? `data-unit="${e(f.unit)}"` : ''}/>`;
    case 'colors': return `<span class="color-dots" data-f="${e(f.id)}" data-colors data-value="${e(f.value ?? '')}" role="radiogroup" aria-label="${e(f.label ?? '')}">${PALETTE.map((c) => `<button type="button" class="color-dot ${c === f.value ? 'on' : ''}" data-color="${c}" style="background:${c}" role="radio" aria-checked="${c === f.value}" title="${c}"></button>`).join('')}</span>`;
    case 'html': return f.html;
    default: return `<input type="${f.type ?? 'text'}" ${a} value="${e(f.value ?? '')}" placeholder="${e(f.placeholder ?? '')}" autocomplete="${f.type === 'password' ? 'new-password' : 'off'}" ${f.autofocus ? 'autofocus' : ''} spellcheck="false"/>`;
  }
}
// ───────── how often
/** Hours in words: "every day", "every 6 hours". */
export const intervalText = (h) => (!h ? L('안 함', 'Never') : h === 24 ? L('매일', 'Every day') : h === 168 ? L('매주', 'Every week') : h % 24 === 0 ? L(`${h / 24}일마다`, `Every ${h / 24} days`) : h === 1 ? L('1시간마다', 'Every hour') : L(`${h}시간마다`, `Every ${h} hours`));
const HOURS = [1, 3, 6, 12, 24, 72, 168, 720];
/** An interval: the usual ones, or a number of one's own. `follow`: hours that are used with "as in the settings". */
export function intervalHtml(id, hours, { label, follow = null } = {}) {
  const own = hours > 0 && !HOURS.includes(hours);
  const unit = hours > 0 && hours % 168 === 0 ? 168 : hours > 0 && hours % 24 === 0 ? 24 : 1;
  const options = [...(follow === null ? [] : [[-1, L(`설정의 기본 간격 (${intervalText(follow)})`, `As in the settings (${intervalText(follow).toLowerCase()})`)]]), [0, L('안 함', 'Never')], ...HOURS.map((h) => [h, intervalText(h)]), ['own', L('직접 정하기…', 'Another interval…')]];
  return `${control({ id, label, type: 'select', value: own ? 'own' : hours, options })}<span class="interval-own" data-own-of="${id}" ${own ? '' : 'hidden'}><input type="number" data-f="${id}N" value="${hours > 0 ? hours / unit : 1}" min="1" max="8760" step="1" aria-label="${L('간격', 'Interval')}"/><select data-f="${id}Unit" aria-label="${L('단위', 'Unit')}">${optionsHtml([[1, L('시간', 'hours')], [24, L('일', 'days')], [168, L('주', 'weeks')]], unit)}</select></span>`;
}
/** The hours chosen, from the values of the form. */
export const readInterval = (v, id) => (v[id] === 'own' ? Math.min(8760, Math.max(1, Math.round((Number(v[`${id}N`]) || 1) * Number(v[`${id}Unit`])))) : Number(v[id] ?? 0));
/** Shows the number when "another" is chosen. */
export const followInterval = (box, id) => { const s = box.querySelector(`[data-f="${id}"]`); if (s) box.querySelector(`[data-own-of="${id}"]`).hidden = s.value !== 'own'; };

export function formHtml(fields) {
  return fields.filter(Boolean).map((f) => {
    if (f.type === 'note') return note(f.label, f.icon);
    if (f.type === 'title') return `<h4 class="form-title">${icon(f.icon)}<span>${e(f.label)}</span></h4>`;
    return row(f.icon ?? 'edit', f.label, control(f), { tip: f.tip, cls: `${f.wide || f.type === 'textarea' ? 'wide-row' : ''} ${f.cls ?? ''}` });
  }).join('');
}
/** Every field under `box` by its id. */
export function readForm(box) {
  const out = {};
  for (const el of box.querySelectorAll('[data-f]')) {
    out[el.dataset.f] = el.dataset.colors !== undefined ? el.dataset.value : el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
  }
  return out;
}
/** The round colour buttons choose on a click (one listener for a whole window). */
export function installColorDots(doc = document) {
  doc.addEventListener('click', (event) => {
    const dot = event.target.closest?.('.color-dot');
    if (!dot) return;
    const box = dot.closest('.color-dots');
    box.dataset.value = dot.dataset.color;
    for (const d of box.children) { d.classList.toggle('on', d === dot); d.setAttribute('aria-checked', String(d === dot)); }
    box.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
export const emptyHtml = (glyph, title, detail = '', action = '') => `<div class="empty-state">${icon(glyph, 'icon')}<b>${e(title)}</b>${detail ? `<span>${e(detail)}</span>` : ''}${action}</div>`;
export const iconButton = (id, glyph, label, { cls = '', on = false, disabled = false, attr = 'data-act' } = {}) => `<button type="button" class="tool-button ${cls} ${on ? 'active' : ''}" ${attr}="${id}" ${disabled ? 'disabled' : ''} title="${e(label)}" aria-label="${e(label)}">${icon(glyph)}</button>`;
export const textButton = (id, glyph, label, { cls = '', tip = label, attr = 'data-act' } = {}) => `<button type="button" class="small-button ${cls}" ${attr}="${id}" title="${e(tip)}">${icon(glyph)}<span>${e(label)}</span></button>`;
export const deleteWords = () => ({ yes: L('삭제', 'Delete'), danger: true, icon: 'trash' });
