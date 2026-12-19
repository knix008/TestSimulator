// The keyboard alone, and screen readers: F6 goes round the parts of the window, the arrow keys move
// in the bars and in the tabs, Tab stays inside a dialog, and every control has a name.
import { H } from '../extras/host.js';

const CONTROLS = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), a[href]';
const visible = (el) => Boolean(el.offsetParent || el.getClientRects().length) && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[inert]');
const controls = (box) => [...box.querySelectorAll(CONTROLS)].filter((el) => el.tabIndex >= 0 && visible(el));

// ───────────────────────── F6: menu bar → tool bar → format bar → left panel → document → right → bottom → status

const REGIONS = ['#menubar', '#toolbar', '#formatbar', '#start-page', '#left-panel', '#tabs', '#doc-host', '#assist-panel', '#right-panel', '#bottom-panel', '#statusbar'];
export function regions() {
  return REGIONS.map((sel) => H.root.querySelector(sel)).filter((el) => el && visible(el) && (el.id === 'doc-host' || controls(el).length));
}

export function nextRegion(step = 1) {
  const list = regions();
  if (!list.length) return null;
  const now = list.findIndex((el) => el.contains(document.activeElement));
  const to = list[(now + step + list.length) % list.length] ?? list[0];
  if (to.id === 'doc-host') H.focusDoc();
  else (to.querySelector('[aria-selected="true"], .active:not(.disabled)') && controls(to).find((el) => el.matches('[aria-selected="true"], .active')) || controls(to)[0])?.focus();
  return to.id;
}

// ───────────────────────── the arrow keys in a bar

function inBar(event) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented) return;
  const bar = event.target.closest?.('#menubar, #toolbar, #formatbar, #tabs, #statusbar');
  if (!bar || event.target.matches('select, textarea') || (event.target.matches('input') && event.target.type !== 'checkbox')) return;
  const list = controls(bar);
  const at = list.indexOf(event.target);
  if (at < 0) return;
  event.preventDefault();
  const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: list.length - 1 }[event.key];
  list[(to + list.length) % list.length].focus();
}

/** A tab with the focus: Enter or Space shows its document, Delete closes it. */
function onTab(event) {
  const tab = event.target.closest?.('#tabs [data-tab]');
  if (!tab || event.target !== tab) return;
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); const id = Number(tab.dataset.tab); H.activate(H.state.docs.find((d) => d.id === id)); }
  if (event.key === 'Delete') { event.preventDefault(); tab.querySelector('[data-tab-close]').click(); }
}

// ───────────────────────── Tab stays in an open dialog

function inDialog(event) {
  if (event.key !== 'Tab' || event.ctrlKey || event.altKey) return;
  const overlay = [...document.querySelectorAll('.dialog-overlay:not(.modeless)')].pop();
  if (!overlay) return;
  const list = controls(overlay);
  if (!list.length) return;
  const at = list.indexOf(document.activeElement);
  if (at >= 0 && (event.shiftKey ? at > 0 : at < list.length - 1)) return;
  event.preventDefault();
  list[event.shiftKey ? list.length - 1 : 0].focus();
}

// ───────────────────────── names

const plain = (el) => el.textContent.replace(/\s+/g, ' ').trim();
const named = (el) => Boolean(el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.title || (el.matches('button, a') && plain(el)) || (el.placeholder ?? '') || [...(el.labels ?? [])].some((l) => plain(l)));
/** Controls without a name of their own get the one their row shows. */
export function nameControls(scope = document) {
  let n = 0;
  for (const el of scope.querySelectorAll('input:not([type="hidden"]), select, textarea')) {
    if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) continue;
    const row = el.closest('.row, .insp-row, .prop-row') ?? el.closest('label');
    // Without a row: the name of the panel or the section it stands in.
    const text = !row ? plain(el.closest('.side-panel, section, .popup')?.querySelector('h2, h3, .panel-title, .panel-head span') ?? { textContent: '' }) : plain(row.querySelector('.row-label, .insp-label, .prop-label, span:not(.switch):not(.switch-wrap)') ?? row);
    if (text) { el.setAttribute('aria-label', text.slice(0, 80)); n += 1; } else if (el.title) { el.setAttribute('aria-label', el.title); n += 1; }
  }
  return n;
}
/** The controls on the screen that have no name (for the checks). */
export const unnamed = (scope = document) => [...scope.querySelectorAll('button, input:not([type="hidden"]), select, textarea, a[href]')].filter((el) => visible(el) && !named(el));

export function watch() {
  document.addEventListener('keydown', inDialog, true);
  H.root.addEventListener('keydown', (event) => { onTab(event); inBar(event); });
  // What is drawn gets its names at once; the document's own text has no such controls.
  new MutationObserver((changes) => {
    const scopes = new Set();
    for (const { target, addedNodes } of changes) if (addedNodes.length && target.nodeType === 1 && !target.closest('#doc-host')) scopes.add(target);
    for (const scope of scopes) if (scope.isConnected) nameControls(scope);
  }).observe(document.body, { childList: true, subtree: true });
  nameControls();
}
