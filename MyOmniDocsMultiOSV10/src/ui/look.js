// The top of the context menu of text (as in office programs): the font, the size and the style of
// what is selected, in fields that show the current ones (drawn by ui/menu.js).
import { t } from '../i18n.js';

// Fonts of pictures: their names cannot be read in their own letters.
const PICTURES = /marlett|symbol|dings|mdl2|fluent icons|emoji|mt extra|bookshelf|outlook/i;

/**
 * font, size, style: the current ones ('' where the selection has several). `style` (with `styles`:
 * [[id, label, icon]]) is left out where there are none.
 */
export function lookRow({ font, fonts, setFont, size, sizes, setSize, style = null, styles = null, setStyle = null }) {
  const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  return { look: [
    { kind: 'font', id: 'ctx.font', label: t('tip.font'), icon: 'font', value: font || '', items: fonts.map((f) => ({ label: f, face: PICTURES.test(f) ? undefined : f, keep: true, checked: same(f, font), run: () => setFont(f) })) },
    { kind: 'size', id: 'ctx.fontSize', label: t('tip.fontSize'), less: t('cmd.fontShrink'), more: t('cmd.fontGrow'), pick: t('ctx.pickSize'), value: size ? String(Math.round(size * 10) / 10) : '', set: setSize, items: sizes.map((n) => ({ label: String(n), keep: true, checked: Math.abs(n - (size || 0)) < 0.01 })) },
    ...(styles ? [{ kind: 'style', id: 'ctx.style', label: t('ctx.style'), icon: 'styles', value: styles.find(([id]) => id === style)?.[1] ?? '', items: styles.map(([id, label, glyph]) => ({ label, icon: glyph, keep: true, checked: id === style, run: () => setStyle(id) })) }] : []),
  ] };
}

/** The list below: what can be used now, each command once, no line first, last or twice. */
export function listed(items, taken = []) {
  const seen = new Set(taken.map((x) => x.id).filter(Boolean));
  const usable = (x) => x !== 'sep' && !x.disabled && (!x.items || x.items.some(usable));
  const out = [];
  for (const x of items) {
    if (x === 'sep') { if (out.length && out[out.length - 1] !== 'sep') out.push(x); continue; }
    if (!x || !usable(x) || (x.id && seen.has(x.id))) continue;
    if (x.id) seen.add(x.id);
    out.push(x);
  }
  if (out[out.length - 1] === 'sep') out.pop();
  return out;
}
