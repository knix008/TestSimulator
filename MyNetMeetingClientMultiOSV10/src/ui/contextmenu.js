// The right-click menus of every window, in place of the system's (WebView's or browser's) own.
//  - a text field, or a text being written: undo, cut, copy, paste, delete, select all;
//  - selected text and web links: copy, open, copy the address;
//  - everything else: what the window says for the place (setContextItems), usually the buttons of the
//    row under the pointer (buttonItems), so the menu always offers just what the row's buttons do.
// Where nothing fits, the menu of the window itself is shown, never the system's.
import { t } from '../i18n.js';
import { showMenu } from './popups.js';

const TEXT_TYPES = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number', '']);
let provider = windowItems;
let hooks = { openUrl: (url) => globalThis.open(url, '_blank', 'noopener'), notify: () => {} };

/** provider(target, event) → items for that place ('-' separates); hooks: { openUrl, notify }. */
export function setContextItems(fn, more = {}) {
  provider = fn;
  hooks = { ...hooks, ...more };
}

/** The windows of their own (documents, print, chat, about…): the message or the text under the pointer,
 *  the window's tools, the window's buttons. */
function windowItems(target) {
  const msg = target.closest('.chat-msg');
  const said = (msg?.querySelector('.chat-body')?.innerText ?? '').trim();
  const article = target.closest('.dw-article, .hw-body');
  return [
    said ? copyItem(t('ctx.copyMessage'), said) : null,
    ...(msg ? buttonItems(msg, { skip: '.chat-reaction, .chat-react-picker button' }) : []), '-',
    article ? { label: t('ctx.selectAll'), glyph: 'selectAll', run: () => getSelection().selectAllChildren(article) } : null, '-',
    ...[...document.querySelectorAll('.dw-tools, .pw-foot-bar, .cw-sub')].flatMap((bar) => buttonItems(bar, { skip: '.segment, .stepper-button' })), '-',
    ...[...document.querySelectorAll('[data-win]')].flatMap((b) => buttonItems(b)),
  ];
}

/** Separators only between items: none first, last or twice in a row. */
export function tidy(items) {
  const out = [];
  for (const item of items) if (item && (item !== '-' || (out.length && out.at(-1) !== '-'))) out.push(item);
  while (out.at(-1) === '-') out.pop();
  return out;
}

const sameButton = (a, b) => a.tagName === b.tagName && JSON.stringify(a.dataset) === JSON.stringify(b.dataset);

/** The buttons inside an element as menu items; chosen, the button is pressed (found again if it was redrawn). */
export function buttonItems(element, { skip = '' } = {}) {
  if (!element) return [];
  const seen = new Set();
  const list = element.matches('button') ? [element] : [...element.querySelectorAll('button')];
  return list.filter((b) => !(skip && b.matches(skip)) && b.getClientRects().length).map((b) => {
    const label = (b.getAttribute('aria-label') || b.title || b.textContent).trim();
    if (!label || seen.has(label)) return null;
    seen.add(label);
    return {
      label,
      html: b.querySelector('svg')?.outerHTML ?? '',
      danger: b.classList.contains('danger'),
      disabled: b.disabled,
      run: () => (b.isConnected ? b : [...document.querySelectorAll('button')].find((x) => sameButton(x, b)))?.click(),
    };
  }).filter(Boolean);
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); hooks.notify('success', t('ctx.copied')); } catch { hooks.notify('error', t('ctx.copyFailed')); }
}

export const copyItem = (label, text, glyph = 'copy') => ({ label, glyph, run: () => copy(text) });

// ───────────────────────── text being written

function fieldOf(target) {
  const field = target.closest?.('input, textarea');
  if (field) return field.tagName === 'TEXTAREA' || TEXT_TYPES.has(field.type) ? field : null;
  return target.closest?.('[contenteditable="true"]') ?? null;
}

/** Text put in at the cursor as if typed: undo works, and the field tells the page (input event). */
function insert(field, text) {
  const data = new DataTransfer();
  data.setData('text/plain', text);
  // A field with its own way of pasting (the document editor, the meeting code) takes it from the event.
  if (!field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))) return;
  document.execCommand('insertText', false, field.tagName === 'INPUT' ? text.replace(/[\r\n]+/g, ' ') : text);
}

function fieldItems(field) {
  const rich = field.isContentEditable;
  const selection = getSelection();
  const range = rich && selection.rangeCount && field.contains(selection.anchorNode) ? selection.getRangeAt(0).cloneRange() : null;
  // (A number or email field does not tell its selection: the browser's own commands know it.)
  const opaque = !rich && field.selectionStart === null;
  const from = field.selectionStart;
  const to = field.selectionEnd;
  const secret = field.type === 'password';
  const readonly = Boolean(field.readOnly || field.disabled);
  const has = opaque ? Boolean(field.value) : rich ? Boolean(range && !range.collapsed) : from !== to;
  const some = rich ? Boolean(field.textContent) : Boolean(field.value);
  // The menu took the focus: back to the field, with what was selected there.
  const back = () => {
    field.focus();
    if (range) { selection.removeAllRanges(); selection.addRange(range); } else if (!rich && !opaque) field.setSelectionRange(from, to);
  };
  const command = (name) => () => { back(); if (opaque && name !== 'undo') field.select(); document.execCommand(name); };
  const paste = async () => {
    let text;
    try { text = await navigator.clipboard.readText(); } catch { back(); hooks.notify('info', t('ctx.pasteByKey')); return; }
    back();
    if (text) insert(field, text);
  };
  return [
    rich ? null : { label: t('ctx.undo'), glyph: 'undo', key: 'Ctrl+Z', disabled: readonly, run: command('undo') },
    '-',
    { label: t('ctx.cut'), glyph: 'cut', key: 'Ctrl+X', disabled: !has || readonly || secret, run: command('cut') },
    { label: t('ctx.copy'), glyph: 'copy', key: 'Ctrl+C', disabled: !has || secret, run: command('copy') },
    { label: t('ctx.paste'), glyph: 'paste', key: 'Ctrl+V', disabled: readonly, run: paste },
    { label: t('ctx.delete'), glyph: 'trash', key: 'Del', disabled: !has || readonly, run: command('delete') },
    '-',
    { label: t('ctx.selectAll'), glyph: 'selectAll', key: 'Ctrl+A', disabled: !some, run: () => { field.focus(); if (rich) selection.selectAllChildren(field); else field.select(); } },
  ];
}

// ───────────────────────── everything else

/** In a popup: the buttons of the row under the pointer, else those at its foot. */
function popupItems(target, popup) {
  const row = target.closest('.pref-row, .field, .row, dd, .list-row, .person-row');
  const own = row && popup.contains(row) ? buttonItems(row, { skip: '[role="switch"]' }) : [];
  return [...own, '-', ...buttonItems(popup.querySelector('.popup-foot'))];
}

function placeItems(target, event) {
  const items = [];
  const selected = String(getSelection()).trim();
  if (selected) items.push(copyItem(t('ctx.copySelection'), selected));
  const link = target.closest('a[href]');
  if (link && /^(https?|mailto):/.test(link.href)) {
    items.push({ label: t('ctx.openLink'), glyph: 'globe', run: () => hooks.openUrl(link.href) }, copyItem(t('ctx.copyLink'), link.href, 'copyLink'));
  }
  const shield = target.closest('.popup-shield');
  const popup = shield ? shield.querySelector('.popup') : null;
  items.push('-', ...(popup ? popupItems(target, popup) : provider(target, event) ?? []));
  return items;
}

/** One listener for the whole window; a place with a menu of its own cancels the event before it gets here. */
export function installContextMenus(doc = document) {
  doc.addEventListener('contextmenu', (event) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    const target = event.target instanceof Element ? event.target : doc.body;
    if (target.closest('.menu-shield, .dd-list')) return;
    const field = fieldOf(target);
    let items = tidy(field ? fieldItems(field) : placeItems(target, event));
    if (!items.length) items = [{ label: t('ctx.copy'), glyph: 'copy', key: 'Ctrl+C', disabled: true }];
    const before = doc.activeElement;
    // Opened by the keyboard (the menu key, Shift+F10) there is no pointer: at the element then.
    const box = target.getBoundingClientRect();
    const at = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : { x: box.left + 8, y: Math.min(box.bottom, innerHeight - 40) };
    showMenu(items, at, {
      className: 'context-menu',
      onClose: () => { if (before instanceof HTMLElement && before.isConnected && before !== doc.body) before.focus({ preventScroll: true }); },
    });
  });
}
