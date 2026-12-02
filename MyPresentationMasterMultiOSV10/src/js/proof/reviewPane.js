// The "Review" tab of the right panel (Review ribbon panes): Spelling,
// Thesaurus, Smart Lookup, design suggestions, Reading Order, Alt Text and Read Aloud. The pane
// keeps its own DOM between inspector refreshes and redraws itself on document changes.
import { store } from '../core/store.js';
import { t } from '../core/i18n.js';
import { escapeHtml, debounce } from '../core/util.js';
import { icon } from '../editor/uiIcons.js';
import { h } from '../editor/controls.js';
import { ui } from '../editor/ui.js';
import { canvas } from '../editor/canvas.js';
import { renderSpelling } from './spellPane.js';
import { renderThesaurus, renderLookup } from './lookupPane.js';

export const MODES = [
  ['spelling', 'proofSpell', 'cmd.spelling'],
  ['thesaurus', 'proofThesaurus', 'cmd.thesaurus'],
  ['lookup', 'proofLookup', 'cmd.smartLookup'],
  ['designSuggest', 'proofDesignSuggest', 'cmd.designSuggest'],
  ['readingOrder', 'proofOrder', 'cmd.readingOrder'],
  ['altText', 'proofAlt', 'cmd.altText'],
  ['readAloud', 'proofRead', 'cmd.readAloud'],
];

let mode = 'spelling';
let root = null;
let body = null;
let wired = false;
let lastSig = null;
const modeArgs = {};

export const reviewMode = () => mode;

/** Open the Review tab on a pane. args: passed to that pane (e.g. { word } for the thesaurus). */
export async function showReviewPane(m = mode, args = null) {
  mode = m;
  if (args) modeArgs[m] = args;
  await ui.showInspector('review');
  redraw();
}

/** Called by the inspector when the Review tab is shown (host = #inspector). */
export function mountReview(host) {
  if (!root) build();
  if (root.parentNode !== host) { host.innerHTML = ''; host.appendChild(root); redraw(); }
}

function build() {
  root = h('div', { class: 'review-pane' });
  const strip = h('div', { class: 'review-modes' });
  for (const [id, ic, label] of MODES) {
    const b = h('button', { type: 'button', class: 'ibtn review-mode', 'data-mode': id, title: t(label), html: `${icon(ic)}<span>${escapeHtml(t(label))}</span>` });
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => { mode = id; redraw(); });
    strip.appendChild(b);
  }
  body = h('div', { class: 'review-body' });
  root.append(strip, body);
  if (!wired) {
    wired = true;
    // never redraw between a press and its release inside the pane: a button re-made in between
    // swallows the click (synonym chips, Change / Ignore …)
    let pressed = false;
    root.addEventListener('pointerdown', () => { pressed = true; }, true);
    const release = () => setTimeout(() => { pressed = false; }, 0);
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    const re = debounce(function again() { if (pressed) { setTimeout(again, 80); return; } if (visible() && !body.contains(document.activeElement)) redraw(true); }, 120);
    store.on('change', re); store.on('slide', re); store.on('selection', re); store.on('doc', re);
    canvas.on('editEnd', re);
  }
}

const visible = () => !!root?.isConnected && !!root.offsetParent;

/** soft: a document change (the pane may keep transient state such as AI results). */
function redraw(soft = false) {
  if (!root) return;
  for (const b of root.querySelectorAll('.review-mode')) b.classList.toggle('active', b.dataset.mode === mode);
  // a document event that changed nothing this pane shows: keep the DOM (a button re-made
  // between press and release would swallow the click)
  const sig = `${mode}|${store.slide?.id}|${store.selection.join()}|${store.history?.undoLabel?.() || ''}|${store.slide ? JSON.stringify(store.slide).length : 0}|${store.doc?.modified || ''}`;
  if (soft && sig === lastSig) return;
  lastSig = sig;
  const args = modeArgs[mode];
  delete modeArgs[mode];
  const draw = PANES[mode];
  Promise.resolve(draw(body, { soft, args })).catch((e) => { console.error(e); body.textContent = String(e.message || e); });
}

const PANES = {
  spelling: (el, o) => renderSpelling(el, o),
  thesaurus: (el, o) => renderThesaurus(el, o),
  lookup: (el, o) => renderLookup(el, o),
  designSuggest: (el, o) => import('./designSuggestPane.js').then((m) => m.renderDesignSuggest(el, o)),
  readingOrder: (el, o) => import('./accessibility.js').then((m) => m.renderReadingOrder(el, o)),
  altText: (el, o) => import('./accessibility.js').then((m) => m.renderAltText(el, o)),
  readAloud: (el, o) => import('./speech.js').then((m) => m.renderReadAloud(el, o)),
};
