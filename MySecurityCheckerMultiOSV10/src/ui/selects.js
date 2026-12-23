// Every drop-down list is drawn as an icon drop-down (IconSelect): the native <select> stays in the
// page, hidden, and keeps its value, its events and its handlers; a button next to it shows the
// chosen option (with its icon) and opens the app's own menu (ui/menu.js) with every option.
//   <option data-icon="name">          the option's icon (else the list's data-icon)
//   <option data-flag="ko">            a language's flag in place of an icon
//   <option data-font="Family">        the option is drawn in that font (font lists)
//   <select data-native>               left alone
import { showMenu } from './menu.js';
import { icon } from '../icons.js';
import { flagOf } from '../flags.js';
import { escapeHtml } from './dom.js';

const enhanced = new WeakMap();

function optionGlyph(select, option) {
  if (option?.dataset.flag) return flagOf(option.dataset.flag);
  const name = option?.dataset.icon ?? select.dataset.icon;
  return name ? icon(name) : '';
}

function label(select, button) {
  const option = select.selectedOptions[0] ?? select.options[0];
  const font = option?.dataset.font ? ` style="font-family:'${escapeHtml(option.dataset.font)}'"` : '';
  button.innerHTML = `${optionGlyph(select, option)}<span class="icon-select-text"${font}>${escapeHtml(option?.textContent ?? '')}</span>${icon('chevronDown', 'icon tiny icon-select-arrow')}`;
  button.disabled = select.disabled;
  button.title = select.title || select.getAttribute('aria-label') || option?.textContent || '';
}

function open(select, button) {
  if (select.disabled) return;
  const items = [...select.options].map((option) => (option.dataset.sep !== undefined ? 'sep' : {
    label: option.textContent,
    icon: option.dataset.icon ?? select.dataset.icon,
    flag: option.dataset.flag ? flagOf(option.dataset.flag) : undefined,
    checked: option.selected,
    disabled: option.disabled,
    run: () => {
      if (select.value === option.value) return;
      select.value = option.value;
      label(select, button);
      select.dispatchEvent(new Event('input', { bubbles: true }));
      select.dispatchEvent(new Event('change', { bubbles: true }));
    },
  }));
  showMenu(items, button, { key: 'select' });
}

function enhance(select) {
  if (enhanced.has(select) || select.dataset.native !== undefined || select.multiple || select.size > 1) return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `icon-select ${select.className}`.trim();
  if (select.getAttribute('aria-label')) button.setAttribute('aria-label', select.getAttribute('aria-label'));
  button.setAttribute('aria-haspopup', 'listbox');
  select.classList.add('native-hidden');
  select.tabIndex = -1;
  select.after(button);
  enhanced.set(select, button);
  label(select, button);
  button.addEventListener('click', (event) => { event.stopPropagation(); open(select, button); });
  button.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(select, button); }
  });
  select.addEventListener('change', () => label(select, button));
  new MutationObserver(() => label(select, button)).observe(select, { attributes: true, childList: true, subtree: true });
}

/** Draws every list under `root` that is not drawn yet. */
export function enhanceSelects(root) {
  if (!root?.querySelectorAll) return;
  for (const select of root.querySelectorAll('select')) enhance(select);
}

/** The button drawn for a list (null for a list left native). */
export const selectButton = (select) => enhanced.get(select) ?? null;

/** Watches the document: lists drawn later are drawn with icons too. */
export function installIconSelects(doc = document) {
  let queued = false;
  const run = () => { queued = false; enhanceSelects(doc.body); };
  run();
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(run);
  }).observe(doc.body, { childList: true, subtree: true });
}

/** A value set from code: the button follows. */
export function setSelectValue(select, value) {
  select.value = value;
  const button = enhanced.get(select);
  if (button) label(select, button);
}
