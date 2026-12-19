// Paragraphs whose spaces may get narrower so that more words stand on a line (data-tight, the percent of
// a space that may go), and paragraphs that stay on one line whatever their width (data-px "oneline",
// and those of table cells that squeeze their text).
//
// A browser breaks lines by the spaces as they are. So a paragraph of several lines has the narrowest
// spaces its shape allows: a justified line grows them again to its full width. A paragraph that fits on
// one line as it is keeps its own. What was found stands in data-fit, which is never saved, and in rules
// of the page's own (view.fitSheet).

export const FIT = 'data-fit';
const ONE = '[data-px~="oneline"], [data-cx*=\'"squeeze":true\'] > :is(p, h1, h2, h3, h4, h5, h6)';
const PLACES = `[data-tight], ${ONE}`;
const known = new WeakMap();

export function fitSpaces(view, scope) {
  const blocks = [...view.flow.querySelectorAll(PLACES)];
  for (const el of view.flow.querySelectorAll(`[${FIT}]`)) if (!el.matches(PLACES)) el.removeAttribute(FIT);
  if (!blocks.length) { if (view.fitSheet.textContent) view.fitSheet.textContent = ''; return; }
  // (One that kept its spaces is looked at again when its height changed: its font came late, or its letters changed.)
  const key = (el) => `${el.clientWidth}|${el.dataset.tight}|${el.dataset.px}|${el.getAttribute(FIT) === '0' ? el.clientHeight : ''}|${el.textContent}`;
  const changed = blocks.filter((el) => known.get(el) !== key(el) || !el.hasAttribute(FIT));
  if (changed.length) {
    // As they are without it, all measured in one go.
    for (const el of changed) el.setAttribute(FIT, '');
    const found = changed.map((el) => {
      if (!el.textContent.trim()) return '0';
      const cs = getComputedStyle(el);
      if (el.matches(ONE)) {
        const over = el.scrollWidth - el.clientWidth;
        return over > 0 ? `s${(over / [...el.textContent.trim()].length + 0.005).toFixed(2)}` : '0';
      }
      const inside = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      return inside > (parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5) * 1.6 ? String(Math.min(75, Math.max(0, Math.round(Number(el.dataset.tight)) || 0))) : '0';
    });
    changed.forEach((el, i) => el.setAttribute(FIT, found[i]));
    const keys = changed.map(key);
    changed.forEach((el, i) => known.set(el, keys[i]));
  }
  const used = [...new Set(blocks.map((el) => el.getAttribute(FIT)))].filter((v) => v && v !== '0').sort();
  const rules = used.map((v) => `${scope} [${FIT}="${v}"] { ${v[0] === 's' ? `letter-spacing: -${v.slice(1)}px` : `--sp: ${Number(v) / 100}`}; }`).join('\n');
  if (view.fitSheet.textContent !== rules) view.fitSheet.textContent = rules;
}
