// The year and the month in the calendar's headings: two buttons, each with a list of its own below it
// (no arrows: the words are the buttons). Arrow keys, Page Up / Page Down, Home and End move in the list,
// digits find a year, Enter chooses, Escape closes. A double click on a button lets its number be typed.
import { dateText } from '../format.js';
import { L, getLanguage } from '../i18n.js';
import { escapeHtml as e } from './dom.js';

export const FIRST_YEAR = 1971;
export const LAST_YEAR = 2100;
let shut = null;

const yearName = (y) => dateText(new Date(y, 0, 1), { year: 'numeric' });
const monthName = (m) => dateText(new Date(2024, m, 1), { month: 'long' });

/** The two buttons for `date`, in the order the language says them. prefix: what their data-act starts with. */
export function yearMonthHtml(date, prefix = 'pick') {
  const button = (part, name, tip) => `<button type="button" class="date-part" data-act="${prefix}-${part}" aria-haspopup="listbox" title="${e(tip)}"><b>${e(name)}</b></button>`;
  const year = button('year', yearName(date.getFullYear()), L('연도 고르기 — 더블클릭하면 직접 입력', 'Choose a year — double-click to type it'));
  const month = button('month', monthName(date.getMonth()), L('월 고르기 — 더블클릭하면 직접 입력', 'Choose a month — double-click to type it'));
  return `<span class="date-parts">${getLanguage() === 'ko' ? year + month : month + year}</span>`;
}

/** The button becomes a field for the number: Enter or leaving it takes it over, Escape does not. */
export function typeDatePart(anchor, part, date, pick) {
  shut?.();
  const years = part === 'year';
  const [low, high] = years ? [FIRST_YEAR, LAST_YEAR] : [1, 12];
  const input = document.createElement('input');
  Object.assign(input, { type: 'text', inputMode: 'numeric', maxLength: years ? 4 : 2, className: 'date-part-input', value: String(years ? date.getFullYear() : date.getMonth() + 1), title: `${low} – ${high}`, spellcheck: false, autocomplete: 'off' });
  input.setAttribute('aria-label', years ? L('연도', 'Year') : L('월', 'Month'));
  input.style.width = `${anchor.offsetWidth}px`;
  let done = false;
  const end = (take) => {
    if (done) return;
    const n = Number(input.value);
    const good = /^\d+$/.test(input.value) && n >= low && n <= high;
    if (take === 'enter' && !good) { input.setAttribute('aria-invalid', 'true'); input.select(); return; }
    done = true;
    anchor.hidden = false;
    input.remove();
    if (take && good) { if (years) pick(n, date.getMonth()); else pick(date.getFullYear(), n - 1); } else if (!take) anchor.focus();
  };
  input.addEventListener('input', () => { input.value = input.value.replace(/\D/g, ''); input.removeAttribute('aria-invalid'); });
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== 'Escape') return;
    event.preventDefault(); event.stopPropagation();
    end(event.key === 'Enter' ? 'enter' : '');
  });
  input.addEventListener('blur', () => end('left'));
  anchor.after(input);
  anchor.hidden = true;
  input.focus();
  input.select();
}

/** Opens the list of years or months. anchor: its button (pressed again it closes); pick(year, month 0–11). */
export function pickDatePart(anchor, part, date, pick) {
  const again = shut?.anchor === anchor.dataset.act;
  shut?.();
  if (again) return;
  const now = new Date();
  const years = part === 'year';
  const current = years ? date.getFullYear() : date.getMonth();
  const today = years ? now.getFullYear() : date.getFullYear() === now.getFullYear() ? now.getMonth() : -1;
  const values = years ? Array.from({ length: LAST_YEAR - FIRST_YEAR + 1 }, (x, i) => FIRST_YEAR + i) : Array.from({ length: 12 }, (x, i) => i);
  const box = document.createElement('div');
  box.className = 'date-part-list';
  box.setAttribute('role', 'listbox');
  box.setAttribute('aria-label', years ? L('연도', 'Year') : L('월', 'Month'));
  box.innerHTML = values.map((v) => `<button type="button" role="option" data-value="${v}" class="${v === current ? 'on' : ''} ${v === today ? 'now' : ''}" aria-selected="${v === current}">${e(years ? yearName(v) : monthName(v))}</button>`).join('');
  const items = [...box.children];

  box.addEventListener('click', (event) => {
    const value = event.target.closest('[data-value]')?.dataset.value;
    if (value === undefined) return;
    close();
    if (years) pick(Number(value), date.getMonth()); else pick(date.getFullYear(), Number(value));
  });
  let typed = '';
  let typedAt = 0;
  const onKey = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); anchor.focus(); return; }
    if (event.ctrlKey || event.altKey || event.key === 'Tab') { close(); return; } // a shortcut, often to another screen
    if (!box.contains(event.target)) return;
    const at = items.indexOf(document.activeElement);
    let to = { ArrowUp: at - 1, ArrowDown: at + 1, PageUp: at - 10, PageDown: at + 10, Home: 0, End: items.length - 1 }[event.key];
    if (to === undefined && /^\d$/.test(event.key)) {
      typed = event.timeStamp - typedAt > 1200 ? event.key : typed + event.key;
      typedAt = event.timeStamp;
      to = values.findIndex((v) => String(years ? v : v + 1).startsWith(typed));
      if (to < 0) to = at;
    }
    if (to === undefined) return;
    event.preventDefault(); event.stopPropagation();
    items[Math.max(0, Math.min(items.length - 1, to))].focus();
  };
  const away = (event) => { if (!box.contains(event.target) && !event.target.closest?.(`[data-act="${anchor.dataset.act}"]`)) close(); };
  function close() {
    if (shut !== close) return;
    shut = null;
    anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('keydown', onKey, true);
    removeEventListener('pointerdown', away, true);
    removeEventListener('resize', close);
    box.remove();
  }
  close.anchor = anchor.dataset.act;
  shut = close;
  anchor.setAttribute('aria-expanded', 'true');
  document.body.append(box);
  const r = anchor.getBoundingClientRect();
  box.style.minWidth = `${Math.max(84, r.width)}px`;
  box.style.maxHeight = `${Math.min(372, innerHeight - r.bottom - 12)}px`;
  box.style.left = `${Math.max(8, Math.min(r.left, innerWidth - box.offsetWidth - 8))}px`;
  box.style.top = `${r.bottom + 3}px`;
  // The year or month shown now stands in the middle of the list.
  const chosen = items[Math.max(0, values.indexOf(current))];
  box.scrollTop = chosen.offsetTop - (box.clientHeight - chosen.offsetHeight) / 2;
  chosen.focus({ preventScroll: true });
  document.addEventListener('keydown', onKey, true);
  addEventListener('pointerdown', away, true);
  addEventListener('resize', close);
}
