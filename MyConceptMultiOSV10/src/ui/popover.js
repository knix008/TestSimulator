// In-page floating panels, as Notion shows them next to what they edit: the slash menu, the @ mention
// list, the selection toolbar, select options, the date picker, a property's settings, filters and sorts.
// (Whole dialogs — settings, search, templates — are OS popup windows instead: platform/popups.js.)
//
//   const pop = openPopover({ anchor, html, className, onClick, onInput, onKey, onClose, keepOpen })
//   pop.update(html)   redraws the content (the focused field keeps its focus and caret)
//   pop.close()
//
// Panels stack: a panel opened from inside another (an option's colour menu) keeps its parent open, and
// Escape / a click outside close the innermost one first. Rows with class "pop-item" can be walked with
// ↑ ↓ and chosen with Enter (navigable: true).

const stack = [];
let host = null;

function ensureHost() {
  if (host?.isConnected) return host;
  host = document.createElement('div');
  host.className = 'popover-layer';
  document.body.append(host);
  return host;
}

/** A DOMRect-like box for an element, a rect, or a point. */
function boxOf(anchor) {
  if (!anchor) return { left: innerWidth / 2, top: innerHeight / 3, right: innerWidth / 2, bottom: innerHeight / 3, width: 0, height: 0 };
  if (anchor instanceof Element) return anchor.getBoundingClientRect();
  if ('x' in anchor && !('left' in anchor)) return { left: anchor.x, top: anchor.y, right: anchor.x, bottom: anchor.y, width: 0, height: 0 };
  return anchor;
}

function place(el, anchor, placement) {
  const box = boxOf(anchor);
  const margin = 6;
  el.style.left = '0px';
  el.style.top = '0px';
  el.style.maxHeight = '';
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  let x;
  let y;
  if (placement === 'right') {
    x = box.right + 4;
    if (x + w > innerWidth - margin) x = box.left - w - 4;
    y = box.top - 6;
  } else if (placement === 'above') {
    x = box.left;
    y = box.top - h - 6;
    if (y < margin) y = box.bottom + 6;
  } else if (placement === 'center') {
    x = (innerWidth - w) / 2;
    y = Math.max(margin, innerHeight * 0.18);
  } else {
    x = box.left;
    y = box.bottom + 6;
    if (y + h > innerHeight - margin) {
      const above = box.top - h - 6;
      y = above >= margin ? above : Math.max(margin, innerHeight - h - margin);
    }
  }
  x = Math.max(margin, Math.min(x, innerWidth - w - margin));
  y = Math.max(margin, Math.min(y, innerHeight - margin - Math.min(h, innerHeight - 2 * margin)));
  if (h > innerHeight - 2 * margin) el.style.maxHeight = `${innerHeight - 2 * margin}px`;
  el.style.left = `${Math.round(x)}px`;
  el.style.top = `${Math.round(y)}px`;
}

export function openPopover({ anchor = null, html = '', className = '', placement = 'below', onClick = null, onInput = null, onChange = null, onKey = null, onClose = null, navigable = false, nested = false, focus = null, width = null, modal = false } = {}) {
  if (!nested) closeAllPopovers();
  const layer = ensureHost();
  const el = document.createElement('div');
  el.className = `popover ${className}`;
  el.setAttribute('role', 'dialog');
  if (width) el.style.width = typeof width === 'number' ? `${width}px` : width;
  el.innerHTML = html;
  layer.append(el);
  let shield = null;
  if (modal) {
    shield = document.createElement('div');
    shield.className = 'popover-shield';
    layer.insertBefore(shield, el);
  }
  const pop = {
    el,
    anchor,
    closed: false,
    update(next, { keepScroll = true } = {}) {
      if (pop.closed) return;
      const active = document.activeElement;
      const key = active && el.contains(active) ? (active.dataset.focusKey ?? active.getAttribute('name') ?? active.id ?? null) : null;
      const caret = key && 'selectionStart' in active ? [active.selectionStart, active.selectionEnd] : null;
      const scroll = el.querySelector('.pop-scroll')?.scrollTop ?? 0;
      el.innerHTML = next;
      if (key) {
        const again = el.querySelector(`[data-focus-key="${CSS.escape(key)}"], [name="${CSS.escape(key)}"], #${CSS.escape(key)}`);
        if (again) { again.focus(); if (caret && 'setSelectionRange' in again) try { again.setSelectionRange(...caret); } catch { /* not a text field */ } }
      }
      if (keepScroll && el.querySelector('.pop-scroll')) el.querySelector('.pop-scroll').scrollTop = scroll;
      pop.reposition();
      if (navigable) highlight(el.querySelector('.pop-item.active') ?? el.querySelector('.pop-item:not([disabled])'), false);
    },
    reposition(nextAnchor = pop.anchor) {
      pop.anchor = nextAnchor;
      place(el, nextAnchor, placement);
    },
    close(reason = 'close') {
      if (pop.closed) return;
      pop.closed = true;
      const index = stack.indexOf(pop);
      // Closing a panel closes the ones opened from it.
      if (index >= 0) for (const child of stack.splice(index + 1)) child.close('parent');
      if (index >= 0) stack.splice(index, 1);
      el.remove();
      shield?.remove();
      onClose?.(reason);
    },
    move(direction) {
      const items = [...el.querySelectorAll('.pop-item:not([disabled])')];
      if (!items.length) return;
      const current = items.indexOf(el.querySelector('.pop-item.active'));
      highlight(items[(current + direction + items.length) % items.length], true);
    },
    active() { return el.querySelector('.pop-item.active'); },
  };
  const highlight = (item, scroll) => {
    for (const other of el.querySelectorAll('.pop-item.active')) other.classList.remove('active');
    if (!item) return;
    item.classList.add('active');
    if (scroll) item.scrollIntoView({ block: 'nearest' });
  };
  el.addEventListener('pointerdown', (event) => {
    // Keep the editor's selection when a menu row is pressed (the row acts on it).
    if (!event.target.closest('input, textarea, select, [contenteditable="true"]')) event.preventDefault();
  });
  el.addEventListener('click', (event) => {
    const target = event.target.closest('[data-pop], .pop-item');
    if (!target || target.disabled || target.getAttribute('aria-disabled') === 'true') return;
    onClick?.(target, event, pop);
  });
  el.addEventListener('mousemove', (event) => {
    if (!navigable) return;
    const item = event.target.closest('.pop-item');
    if (item && !item.disabled && !item.classList.contains('active')) highlight(item, false);
  });
  el.addEventListener('input', (event) => onInput?.(event.target, event, pop));
  el.addEventListener('change', (event) => onChange?.(event.target, event, pop));
  el.addEventListener('keydown', (event) => {
    if (onKey?.(event, pop) === true) return;
    if (navigable && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); pop.move(event.key === 'ArrowDown' ? 1 : -1); }
    else if (navigable && event.key === 'Enter' && !event.isComposing && pop.active() && !event.target.matches('textarea')) { event.preventDefault(); onClick?.(pop.active(), event, pop); }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); pop.close('escape'); }
  });
  stack.push(pop);
  place(el, anchor, placement);
  if (navigable) highlight(el.querySelector('.pop-item:not([disabled])'), false);
  const target = focus ? el.querySelector(focus) : null;
  if (target) requestAnimationFrame(() => { target.focus(); target.select?.(); });
  return pop;
}

export function closeAllPopovers(reason = 'close') {
  for (const pop of [...stack].reverse()) pop.close(reason);
}

export const topPopover = () => stack[stack.length - 1] ?? null;
export const popoverOpen = () => stack.length > 0;

/** Is the element inside an open panel? */
export const inPopover = (element) => Boolean(element?.closest?.('.popover-layer'));

// A press outside every panel closes them (innermost first: only the ones it is outside of).
globalThis.addEventListener?.('pointerdown', (event) => {
  if (!stack.length) return;
  for (const pop of [...stack].reverse()) {
    if (pop.el.contains(event.target)) break;
    if (pop.anchor instanceof Element && pop.anchor.contains(event.target) && pop === stack[stack.length - 1]) { pop.close('toggle'); event.__popoverToggle = true; break; }
    pop.close('outside');
  }
}, true);

globalThis.addEventListener?.('resize', () => { for (const pop of stack) pop.reposition(); });
globalThis.addEventListener?.('scroll', (event) => {
  for (const pop of stack) if (!pop.el.contains(event.target)) pop.reposition();
}, true);

/** Escape on the page (focus not in a panel) closes the innermost panel. Returns true when one closed. */
export function escapePopover() {
  const pop = topPopover();
  if (!pop) return false;
  pop.close('escape');
  return true;
}
