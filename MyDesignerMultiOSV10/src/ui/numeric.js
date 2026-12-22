// Every number field and every slider gets − and + buttons, in every window (main, dialogs, guide):
//   number field  →  [ − | value (unit), centred | + ]      (the unit from data-unit)
//   slider        →  [ − ]━━━━━●━━━━[ + ]  (its <output>, if any, stays after it)
// The fields keep their own type, value and handlers: a button sets the value one step (the field's
// step, else 1) within min and max, and sends the same input and change events typing would.
// Fields already drawn as steppers (.stepper) and fields marked data-no-stepper are left alone.
import { icon } from '../icons.js';

const decimals = (step) => (String(step).includes('.') ? String(step).split('.')[1].length : 0);

/** The value one step up (dir 1) or down (dir −1), inside min and max, on the step's grid. */
export function stepValue(input, dir) {
  const step = Number(input.step) > 0 ? Number(input.step) : 1;
  const min = input.min !== '' && Number.isFinite(Number(input.min)) ? Number(input.min) : -Infinity;
  const max = input.max !== '' && Number.isFinite(Number(input.max)) ? Number(input.max) : Infinity;
  const current = Number.isFinite(Number.parseFloat(input.value)) ? Number.parseFloat(input.value) : (Number.isFinite(min) ? min : 0);
  const next = Math.min(max, Math.max(min, current + dir * step));
  return Number(next.toFixed(Math.max(decimals(step), decimals(current) > 6 ? 6 : 0)));
}

/** What a field is called, for the tooltips of its − and + buttons. */
const nameOf = (input) => (input.getAttribute('aria-label') || input.closest('.prop-row, .field-row, .grad-row, .row-mini')?.title || input.title.split(': ')[0] || '').trim();

const button = (dir, cls, label, name) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.dataset.autoStep = String(dir);
  b.tabIndex = -1;
  b.setAttribute('aria-label', name ? `${name} ${label}` : label);
  b.title = name ? `${name} ${label}` : label;
  b.innerHTML = icon(dir < 0 ? 'minus' : 'plus');
  return b;
};

function wrapNumber(input) {
  const wrap = document.createElement('span');
  wrap.className = 'stepper auto-stepper';
  const name = nameOf(input);
  input.replaceWith(wrap);
  input.classList.add('stepper-value');
  wrap.append(button(-1, 'stepper-button', '−', name), input);
  if (input.dataset.unit) {
    const unit = document.createElement('span');
    unit.className = 'stepper-unit';
    unit.textContent = input.dataset.unit;
    wrap.append(unit);
  }
  wrap.append(button(1, 'stepper-button', '+', name));
  if (input.disabled) wrap.classList.add('disabled');
}

function wrapRange(input) {
  const wrap = document.createElement('span');
  wrap.className = 'range-stepper';
  const name = nameOf(input);
  input.replaceWith(wrap);
  wrap.append(button(-1, 'range-step', '−', name), input, button(1, 'range-step', '+', name));
}

/** Adds the buttons to the fields under `root` that have none yet. */
export function enhanceNumbers(root) {
  if (!root?.querySelectorAll) return;
  for (const input of root.querySelectorAll('input[type="number"]:not([data-no-stepper])')) {
    if (!input.closest('.stepper')) wrapNumber(input);
  }
  for (const input of root.querySelectorAll('input[type="range"]:not([data-no-stepper])')) {
    if (!input.closest('.range-stepper')) wrapRange(input);
  }
}

/** Watches the document: fields drawn later get their buttons too; the buttons step their field. */
export function installNumericControls(doc = document) {
  let queued = false;
  const run = () => { queued = false; enhanceNumbers(doc.body); };
  run();
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(run);
  }).observe(doc.body, { childList: true, subtree: true });
  doc.addEventListener('click', (event) => {
    const b = event.target.closest?.('[data-auto-step]');
    if (!b) return;
    const input = b.parentElement?.querySelector('input[type="number"], input[type="range"]');
    if (!input || input.disabled) return;
    event.preventDefault();
    event.stopPropagation();
    const value = stepValue(input, Number(b.dataset.autoStep));
    if (String(value) === input.value) return;
    input.value = String(value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, true);
}
