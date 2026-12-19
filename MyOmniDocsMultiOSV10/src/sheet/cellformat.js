// The part of the cell format dialog beyond the plain looks: kinds of underline, raised and lowered text, shrinking,
// reading order, stacked text, fill patterns and gradients.

import { formRow, opt } from '../office/common.js';
import { escapeHtml } from '../ui/dom.js';
import { PATTERN_KINDS, LINE_STYLES } from './celltext.js';
import { t } from '../i18n.js';

export { LINE_STYLES };

export const H_ALIGNS = ['general', 'left', 'center', 'right', 'justify', 'distributed', 'fill', 'centerAcross'];
export const V_ALIGNS = ['top', 'middle', 'bottom', 'justify', 'distributed'];
const UNDERLINES = ['none', 'single', 'double', 'accounting', 'doubleAccounting'];
/** The ways a gradient runs: along an angle, or from the middle outwards. */
const WAYS = { down: 90, right: 0, diagonalDown: 45, diagonalUp: 315, center: null };

const choice = (key, list, name, value) => `<select data-fc="${key}">${list.map((id) => opt(id, t(name(id)), value)).join('')}</select>`;
const check = (key, on) => `<label class="switch-wrap"><input type="checkbox" data-fc="${key}" ${on ? 'checked' : ''}/><span class="switch"></span></label>`;
const tone = (key, value) => `<input type="color" data-fc="${key}" value="${value}" aria-label="${escapeHtml(t(`sheet.fmt.${key}`))}"/>`;

/** What the text of a style is: rows for the alignment, the font and the fill. */
export function moreRows(st) {
  const g = st.gradient;
  const way = !g ? 'down' : g.kind === 'path' ? 'center' : Object.keys(WAYS).find((k) => WAYS[k] === ((g.angle ?? 0) % 360 + 360) % 360) ?? 'right';
  const kind = g ? 'gradient' : st.pattern ? st.pattern.kind : 'plain';
  return {
    align: [
      formRow('fontDown', t('sheet.fmt.shrink'), check('shrink', st.shrink)),
      formRow('valignMiddle', t('sheet.fmt.stacked'), check('stacked', st.rotate === 255)),
      formRow('alignRight', t('sheet.fmt.readOrder'), choice('readOrder', ['auto', 'ltr', 'rtl'], (id) => `sheet.fmt.order.${id}`, st.readOrder ?? 'auto')),
    ],
    font: [
      formRow('underline', t('sheet.fmt.underlineKind'), choice('underlineKind', UNDERLINES, (id) => `sheet.fmt.under.${id}`, !st.underline ? 'none' : st.underlineKind ?? 'single')),
      formRow('superscript', t('sheet.fmt.vert'), choice('vert', ['none', 'super', 'sub'], (id) => `sheet.fmt.vert.${id}`, st.vert ?? 'none')),
    ],
    fill: [
      formRow('grid', t('sheet.fmt.pattern'), `<span class="fc-fill">${choice('pattern', ['plain', ...PATTERN_KINDS, 'gradient'], (id) => `sheet.fmt.pat.${id}`, kind)}${tone('patternColor', st.pattern?.color ?? g?.stops?.at(-1)?.[1] ?? '#000000')}</span>`),
      formRow('rotateRight', t('sheet.fmt.way'), choice('way', Object.keys(WAYS), (id) => `sheet.fmt.way.${id}`, way)),
    ],
  };
}

/** The rows of the gradient's way show only for gradients. */
export function watchMore(box) {
  const get = (k) => box.querySelector(`[data-fc="${k}"]`);
  const show = () => { get('way').disabled = get('pattern').value !== 'gradient'; };
  get('pattern').addEventListener('change', show);
  get('stacked').addEventListener('change', () => { get('rotate').disabled = get('stacked').checked; });
  // The box of the plain underline and the kind say the same.
  get('underline').addEventListener('change', () => { get('underlineKind').value = get('underline').checked ? 'single' : 'none'; });
  get('underlineKind').addEventListener('change', () => { get('underline').checked = get('underlineKind').value !== 'none'; });
  get('rotate').disabled = get('stacked').checked;
  show();
}

/** The parts of the style patch these rows say; `st`: the style before. */
export function readMore(box, st) {
  const get = (k) => box.querySelector(`[data-fc="${k}"]`);
  const pattern = get('pattern').value;
  const fill = get('hasFill').checked ? get('fill').value : null;
  const second = get('patternColor').value;
  const under = get('underlineKind').value;
  const out = {
    shrink: get('shrink').checked || null,
    rotate: get('stacked').checked ? 255 : st.rotate === 255 && get('rotate').value === '255' ? null : Number(get('rotate').value) || null,
    readOrder: get('readOrder').value === 'auto' ? null : get('readOrder').value,
    underline: under === 'none' ? null : true,
    underlineKind: under === 'none' || under === 'single' ? null : under,
    vert: get('vert').value === 'none' ? null : get('vert').value,
    pattern: null,
    gradient: null,
  };
  if (pattern === 'gradient') {
    const angle = WAYS[get('way').value];
    const stops = [[0, fill ?? '#ffffff'], [1, second]];
    // Colours in between, set by another program, stay while the ends and the way are the same.
    const same = st.gradient && st.gradient.stops?.length > 2 && st.gradient.stops[0][1] === stops[0][1] && st.gradient.stops.at(-1)[1] === second;
    out.gradient = same ? st.gradient : angle === null ? { kind: 'path', angle: 0, left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, stops } : { angle, stops };
    out.fill = fill ?? '#ffffff';
  } else if (pattern !== 'plain') out.pattern = { kind: pattern, color: second };
  return out;
}
