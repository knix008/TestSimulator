// Choosing a year and a month at once: opens under the month's name in the calendar. Twelve months with
// the year above them; the year opens a page of years. Arrow keys move, Page Up / Page Down and the
// wheel turn the year (or the page of years), Escape closes.
import { dateText } from '../format.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from './dom.js';

const YEARS = 12; // on one page
const FIRST = 1900;
const LAST = 2199;
let shut = null;
export const closeMonthPicker = () => shut?.();

/** anchor: the button it belongs to (pressed again it closes); date: what is shown now; pick(year, month 0–11). */
export function monthPicker(anchor, date, pick) {
  const again = shut?.anchor === anchor.dataset.act;
  closeMonthPicker();
  if (again) return;
  let year = date.getFullYear();
  let years = false;
  const now = new Date();
  const box = document.createElement('div');
  box.className = 'month-picker';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', L('연도와 월 고르기', 'Choose a year and month'));
  const page = () => year - (((year - FIRST) % YEARS) + YEARS) % YEARS;
  const yearName = (y) => dateText(new Date(y, 0, 1), { year: 'numeric' });

  function draw(focus = true) {
    const button = (act, glyph, name) => `<button type="button" class="tool-button" data-pick="${act}" title="${e(name)}" aria-label="${e(name)}">${icon(glyph)}</button>`;
    const cells = years
      ? Array.from({ length: YEARS }, (x, i) => page() + i).map((y) => [y, String(y), y === date.getFullYear(), y === now.getFullYear()])
      : Array.from({ length: 12 }, (x, i) => [i, dateText(new Date(year, i, 1), { month: 'short' }), year === date.getFullYear() && i === date.getMonth(), year === now.getFullYear() && i === now.getMonth()]);
    box.innerHTML = `<header>${button('back', 'chevronLeft', years ? L('이전 연도들', 'Earlier years') : L('이전 해', 'Previous year'))}
      <button type="button" class="month-picker-year" data-pick="years" aria-expanded="${years}" title="${years ? L('월 고르기로', 'Back to the months') : L('연도 고르기', 'Choose a year')}"><b>${e(years ? `${page()} – ${page() + YEARS - 1}` : yearName(year))}</b>${icon('chevronDown')}</button>
      ${button('on', 'chevronRight', years ? L('다음 연도들', 'Later years') : L('다음 해', 'Next year'))}</header>
      <div class="month-picker-grid">${cells.map(([v, name, on, today]) => `<button type="button" data-value="${v}" class="${on ? 'on' : ''} ${today ? 'now' : ''}" ${on ? 'aria-current="true"' : ''}>${e(name)}</button>`).join('')}</div>
      <footer><button type="button" class="small-button" data-pick="now">${icon('today')}<span>${L('이번 달', 'This month')}</span></button></footer>`;
    if (focus) (box.querySelector('.month-picker-grid .on') ?? box.querySelector('.month-picker-grid button')).focus();
  }
  const turn = (n, focus) => { year = Math.min(LAST, Math.max(FIRST, year + n * (years ? YEARS : 1))); draw(focus); };
  const choose = (y, m) => { close(); pick(y, m); };

  box.addEventListener('click', (event) => {
    const act = event.target.closest('[data-pick]')?.dataset.pick;
    const value = event.target.closest('[data-value]')?.dataset.value;
    if (act === 'back') turn(-1, false);
    if (act === 'on') turn(1, false);
    if (act === 'years') { years = !years; draw(); }
    if (act === 'now') choose(now.getFullYear(), now.getMonth());
    if (value === undefined) return;
    if (years) { year = Number(value); years = false; draw(); } else choose(year, Number(value));
  });
  box.addEventListener('wheel', (event) => { event.preventDefault(); turn(event.deltaY > 0 ? 1 : -1, false); }, { passive: false });
  const onKey = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.ctrlKey || event.altKey) { close(); return; } // a shortcut, often to another screen
    if (!box.contains(event.target)) return;
    if (event.key === 'PageUp' || event.key === 'PageDown') { event.preventDefault(); event.stopPropagation(); turn(event.key === 'PageDown' ? 1 : -1, true); return; }
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 }[event.key];
    const cells = [...box.querySelectorAll('.month-picker-grid button')];
    const at = cells.indexOf(event.target);
    if (!step || at < 0) return;
    event.preventDefault(); event.stopPropagation();
    if (cells[at + step]) { cells[at + step].focus(); return; }
    // Past the edge: into the next or the previous year.
    turn(Math.sign(step), false);
    box.querySelectorAll('.month-picker-grid button')[(at + step + 12) % 12].focus();
  };
  const away = (event) => { if (!box.contains(event.target) && !event.target.closest?.(`[data-act="${anchor.dataset.act}"]`)) close(); };
  function close() {
    if (shut !== close) return;
    shut = null;
    document.removeEventListener('keydown', onKey, true);
    removeEventListener('pointerdown', away, true);
    removeEventListener('resize', close);
    box.remove();
  }
  close.anchor = anchor.dataset.act;
  shut = close;
  document.body.append(box);
  draw();
  const r = anchor.getBoundingClientRect();
  box.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - box.offsetWidth / 2, innerWidth - box.offsetWidth - 8))}px`;
  box.style.top = `${Math.max(8, Math.min(r.bottom + 4, innerHeight - box.offsetHeight - 8))}px`;
  document.addEventListener('keydown', onKey, true);
  addEventListener('pointerdown', away, true);
  addEventListener('resize', close);
}
