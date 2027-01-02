// The menu of the right button. What is under the pointer decides: first what the view knows of it,
// then the buttons it has itself, then those of the card around it; on a free place the tools of the
// panel and of the view. Only what can be done now is in it.
import { L } from './i18n.js';
import { closeMenu, say, showMenu } from './ui.js';

/** What counts as one thing, and by what it is found again after the view was drawn anew. */
const KEYS = ['row', 'door', 'id', 'sn', 'pin', 'one', 'n'];
const ITEM = `${KEYS.map((k) => `[data-${k}]:not(input, select, button)`).join(', ')}, .branch, .question, .answer`;
/** Buttons that lead somewhere: tiles, tabs, entries of a list. */
const WAY = '[data-to], [data-page], [data-plan], [data-state], [data-films], [data-tab], [data-ask], [data-event], [data-person]';
/** They open what is here already, or only belong to their place. */
const SKIP = new Set(['more', 'toggle-more']);

const esc = (v) => CSS.escape(String(v));
const keyOf = (el) => { const k = KEYS.find((x) => x in el.dataset); return k ? `[data-${k}="${esc(el.dataset[k])}"]` : ''; };
const words = (b) => b.getAttribute('aria-label') || b.textContent.trim() || b.title;
const visible = (b) => b.offsetParent !== null && !b.disabled;

/** Presses a button; when the view was drawn anew meanwhile, the one that stands there now. */
function press(b, item) {
  const [k, v] = Object.entries(b.dataset)[0] ?? []; const attr = k && `[data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${esc(v)}"]`; const inside = item && keyOf(item);
  return () => { const x = b.isConnected ? b : attr && document.querySelector(`${inside ? `${inside} ` : ''}button${attr}`); if (x && !x.disabled) x.click(); };
}
/** The buttons of `root` that belong to it and not to a thing inside. */
const buttons = (root, item = null) => [...root.querySelectorAll('.btn')].filter((b) => visible(b) && b.querySelector('svg') && !SKIP.has(b.dataset.act) && !('x' in b.dataset) && !b.closest('.views, .props, .window, form') && b.closest(ITEM) === item)
  .map((b) => ({ flag: b.querySelector('svg').outerHTML, label: words(b), checked: b.classList.contains('on'), run: press(b, item) }));

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); } catch {
    // Without HTTPS a browser gives no clipboard.
    const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.append(t); t.select(); document.execCommand('copy'); t.remove();
  }
  say(L('복사했습니다.', 'Copied.'));
}
/** What a thing says: the cells of a row, or the lines of a card without its buttons. */
function textOf(el) {
  if (el.tagName === 'TR') return [...el.cells].map((c) => (c.querySelector('button, select') && !c.textContent.trim() ? '' : c.innerText.trim())).filter(Boolean).join('\t');
  const c = el.cloneNode(true); for (const x of c.querySelectorAll('button, select, svg, .live')) x.remove();
  const out = []; const walk = (n) => { if (n.nodeType === 3) { const t = n.textContent.trim(); if (t) out.push(t); } else n.childNodes.forEach(walk); }; walk(c); return out.join('\n');
}
/** One line between groups, none at the ends; what cannot be done and what is there already is left out. */
function tidy(groups) {
  const names = new Set(); const out = [];
  for (const g of groups) {
    const part = []; for (const m of g) { if (!m) { if (part.length) part.push(null); continue; } if (m.disabled || names.has(m.label)) continue; names.add(m.label); part.push(m); }
    while (part.length && !part.at(-1)) part.pop(); if (!part.length) continue; if (out.length) out.push(null); out.push(...part);
  }
  return out.filter((m, i) => m || (out[i - 1] && i < out.length - 1));
}

/** of: { view() → the element with the tools, context(target) → items, false for no menu, or nothing,
 *  frame(target) → items for what stands around the views, again() → draws the view anew, or nothing }. */
export function start(of) {
  const gather = (target) => {
    const dialog = target.closest('.dialog'); const view = of.view(); const inView = !dialog && view?.contains(target); const groups = [];
    const selected = String(getSelection()).trim(); const marked = selected && getSelection().containsNode(target, true);
    if (marked) groups.push([{ icon: 'copy', label: L('고른 글자 복사', 'Copy the selected text'), run: () => copyText(selected) }]);
    const own = dialog ? null : inView ? of.context?.(target) : of.frame?.(target); if (own === false) return null; const first = target.closest(ITEM); if (own?.length && !(first && !dialog)) groups.push(own);
    const root = dialog ?? (inView ? view : target.closest('.card, aside, nav, #bar, #title, #status')); if (!root) return tidy(groups);
    const way = target.closest(WAY); if (way && root.contains(way) && visible(way)) groups.push([{ icon: 'next', label: way.textContent.trim() && !way.matches('[data-event], [data-person], [data-ask]') ? L(`열기: ${way.querySelector('span')?.textContent.trim() || way.textContent.trim()}`, `Open: ${way.querySelector('span')?.textContent.trim() || way.textContent.trim()}`) : way.matches('[data-ask]') ? L('이렇게 묻기', 'Ask this') : L('열기', 'Open'), run: press(way) }]);
    let item = first;
    while (item && root.contains(item)) { groups.push(buttons(item, item)); item = item.parentElement.closest(ITEM); if (own?.length && !groups.includes(own)) groups.push(own); }
    if (own?.length && !groups.includes(own)) groups.push(own);
    if (first && root.contains(first)) { const text = textOf(first); if (text && !marked) groups.push([{ icon: 'copy', label: L('내용 복사', 'Copy what it says'), run: () => copyText(text) }]); return tidy(groups); }
    if (dialog) { groups.push([...dialog.querySelectorAll('footer .btn'), ...dialog.querySelectorAll('[data-x]')].filter(visible).filter((b, i, all) => all.findIndex((x) => x.querySelector('svg').innerHTML === b.querySelector('svg').innerHTML) === i || b.dataset.b).map((b) => ({ flag: b.querySelector('svg').outerHTML, label: words(b), run: () => b.click() }))); return tidy(groups); }
    if (!inView) { if (root.matches('.card')) groups.push(buttons(root)); return tidy(groups); }
    // A free place: the panel it is in, then the view.
    const panel = target.closest('.card, aside, .filters, .halves > section'); if (panel && view.contains(panel)) groups.push(buttons(panel));
    const tools = view.querySelector('.head'); if (tools) groups.push(buttons(tools));
    const again = of.again?.(); if (again) groups.push([{ icon: 'sync', label: L('새로 고침', 'Refresh'), run: again }]);
    return tidy(groups);
  };
  document.addEventListener('contextmenu', (e) => {
    // Fields keep the menu that can paste; so does a link.
    if (e.target.closest('input:not([type=checkbox], [type=range]), textarea, a[href^="http"]')) return;
    e.preventDefault(); if (e.target.closest('.menu')) return;
    const items = gather(e.target); closeMenu(); if (!items?.length) return;
    // From the keyboard there is no pointer: below what has the focus.
    const r = e.target.getBoundingClientRect(); const at = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: r.left + 8, y: r.bottom };
    showMenu(items, at, 'strip');
  });
}
