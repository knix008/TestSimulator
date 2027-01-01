// Every number of the program is typed in the same kind of field: less on the left, the number in
// the middle, its unit and more on the right. With `data-slide` a bar to drag stands before the number. Fields are found as they appear, in every window.
import { L } from './i18n.js';

/** Units of values by their key. A label that ends in "(kN/m²)" says its own. */
const UNIT = Object.fromEntries(Object.entries({
  mm: 'width depth height sill at offset overhang peak tread riser panel row fin fall:mm/m rise thick gap bulge fascia gutter bar tie cover bolt step base off height2 offset2 dx dy top mullion edge edgeWidth t h z x y w d cw ch q r1 lap insul lining curb railHeight lip sheetWidth sheetLength size1 storey crop r by cut',
  '°': 'rot turn arc angle lean', kN: 'fx fy fz', 'L/s': 'flow',
}).flatMap(([u, l]) => l.split(' ').map((k) => { const [a, b] = k.split(':'); return [a, b ?? u]; })));
const IN_LABEL = /\s*\((°|°C|%|mm|cm|m|m²|m³|px|kN|kNm|kN\/m²|kN\/m|W|W\/m²|W\/m²K|W\/mK|W\/K|kg\/m³|m\/s|mm\/m|L\/s|l\/s|g|분|min|초|s|회\/h|1\/h|MPa|km)\)\s*$/;

function unitOf(i) {
  const d = i.dataset;
  if (d.unit !== undefined) return d.unit;
  if (d.level) return 'mm';
  // The unit moves from the words beside the field, or from the head of its column, into the field.
  const words = i.closest('label')?.querySelector('span:not(.num)');
  const text = words && [...words.childNodes].reverse().find((n) => n.nodeType === 3 && IN_LABEL.test(n.data));
  if (text) { const u = text.data.match(IN_LABEL)[1]; text.data = text.data.replace(IN_LABEL, ''); return u; }
  const head = i.closest('table')?.querySelectorAll('thead th')[i.closest('td')?.cellIndex];
  if (head && IN_LABEL.test(head.textContent)) { head.dataset.unit = head.textContent.match(IN_LABEL)[1]; head.textContent = head.textContent.replace(IN_LABEL, ''); }
  return head?.dataset.unit ?? UNIT[d.key ?? d.k ?? d.value ?? ''] ?? '';
}

/** How much one press adds: a sensible share of what stands there. */
function stepOf(i, now) {
  const s = Number(i.dataset.by ?? i.step);
  if (s > 0) return s;
  const v = Math.abs(now);
  if (i.nextElementSibling?.textContent === 'mm') return v >= 1000 ? 100 : v >= 100 ? 10 : 1;
  return v && v < 1 ? 0.05 : v >= 1000 ? 100 : 1;
}
const tell = (i, type) => i.dispatchEvent(new Event(type, { bubbles: true }));
function add(i, way) {
  const now = i.value === '' ? Number(i.placeholder) || 0 : Number(i.value);
  const s = stepOf(i, now);
  let v = now + way * s;
  if (i.min !== '') v = Math.max(Number(i.min), v);
  if (i.max !== '') v = Math.min(Number(i.max), v);
  i.value = +v.toFixed(6);
  tell(i, 'input');
}

function wrap(i) {
  if (i.parentNode.classList.contains('num')) return;
  const had = document.activeElement === i;
  const box = document.createElement('span');
  box.className = 'num';
  const unit = unitOf(i);
  const off = i.readOnly || i.disabled;
  i.before(box);
  const b = (way, sign, word) => `<button type="button" tabindex="-1" data-by="${way}" title="${word}" aria-label="${word}" ${off ? 'disabled' : ''}>${sign}</button>`;
  const slide = 'slide' in i.dataset ? `<input type="range" tabindex="-1" min="${i.min}" max="${i.max}" step="${i.step}" value="${i.value}" aria-label="${i.getAttribute('aria-label') ?? ''}" ${off ? 'disabled' : ''}>` : '';
  // The number comes first, so that its label belongs to it; the style sheet puts it in the middle.
  box.append(i);
  box.insertAdjacentHTML('beforeend', `${slide}${unit ? `<i>${unit}</i>` : ''}${b(-1, '−', L('줄이기', 'Less'))}${b(1, '+', L('늘리기', 'More'))}`);
  if (had) i.focus();
}
const all = (el) => { if (el.nodeType !== 1) return; if (el.matches('input[type=number]')) wrap(el); else for (const i of el.querySelectorAll('input[type=number]')) wrap(i); };

export function watchNumbers(doc = document) {
  all(doc.documentElement);
  new MutationObserver((l) => { for (const m of l) for (const n of m.addedNodes) if (n.isConnected) all(n); }).observe(doc.documentElement, { childList: true, subtree: true });
  // The bar and the number follow each other; the page hears of the number only.
  const bar = (i) => i.parentNode?.querySelector?.(':scope > input[type=range]');
  for (const kind of ['input', 'change']) {
    doc.addEventListener(kind, (e) => {
      const r = e.target;
      if (!r.matches?.('.num > input[type=range]')) return;
      e.stopPropagation();
      const i = r.parentNode.firstChild; i.value = r.value; tell(i, kind);
    }, true);
    doc.addEventListener(kind, (e) => { const i = e.target; if (i.matches?.('.num > input[type=number]') && bar(i)) queueMicrotask(() => { bar(i).value = i.value; }); });
  }
  let held = null;
  const end = () => { if (!held) return; clearTimeout(held.timer); const { i } = held; held = null; tell(i, 'change'); };
  doc.addEventListener('pointerdown', (e) => {
    const b = e.target.closest?.('.num > button');
    if (!b || b.disabled || e.button) return;
    e.preventDefault();
    const i = b.parentNode.firstChild;
    const way = Number(b.dataset.by);
    add(i, way);
    held = { i, timer: 0 };
    const more = () => { add(i, way); held.timer = setTimeout(more, 60); };
    held.timer = setTimeout(more, 420);
  });
  doc.addEventListener('pointerup', end);
  doc.addEventListener('pointercancel', end);
  doc.addEventListener('click', (e) => {
    const b = e.target.closest?.('.num > button');
    if (!b) return;
    e.preventDefault();
    // Pressed without a pointer: by a program or a reading aid.
    if (!e.detail && !b.disabled) { const i = b.parentNode.firstChild; add(i, Number(b.dataset.by)); tell(i, 'change'); }
  });
}
