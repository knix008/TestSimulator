// Stacked panel sections (package cliplib): a side panel split into sections one above the
// other, each with its own header (icon, title, fold button), with a draggable divider between
// neighbours. Generic: any number of `.stack-section` children with `.stack-divider` between.
//
//   <div class="panel-stack" id="left-stack">
//     <section class="stack-section" data-section="nav">
//       <div class="stack-header">…<button class="stack-fold"></button></div>
//       <div class="stack-body">…</div>
//     </section>
//     <div class="stack-divider"></div>
//     <section class="stack-section" data-section="imglib">…</section>
//   </div>
//
// Heights are flex weights (px at the time of the last drag) saved in settings[key] as
// { weights: { [section]: number }, folded: { [section]: bool } }. A folded section shrinks to its
// header and gives its space to the others; with everything folded the headers stack at the top.
// Divider: drag with the mouse, arrow keys when focused, double-click = default sizes.
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { icon } from './uiIcons.js';

export const STACK_MIN_BODY = 72;   // px a section's body keeps while unfolded

// single: true — one section at a time fills the panel (the left panel's activity bar picks it, user rule
// 2026-12-04: the stacked sections made the panel too long); setFolded(id, false) then shows that section.
export function initPanelStack(root, { key, defaults, single = false }) {
  if (!root || root._stack) return root?._stack;
  const sections = () => [...root.querySelectorAll(':scope > .stack-section')];
  const dividers = () => [...root.querySelectorAll(':scope > .stack-divider')];
  const read = () => {
    const v = settings.get(key) || {};
    return { weights: { ...defaults.weights, ...(v.weights || {}) }, folded: { ...defaults.folded, ...(v.folded || {}) }, active: v.active || defaults.active || null };
  };
  let state = read();
  const save = () => settings.set(key, { weights: state.weights, folded: state.folded, active: state.active });
  const headerH = (s) => s.querySelector(':scope > .stack-header')?.offsetHeight || 28;
  // a section may ask for more (data-min-body: px): Insert & Shapes keeps its tool rows and two rows of shapes
  const minH = (s) => headerH(s) + (Number(s.dataset.minBody) || STACK_MIN_BODY);

  function apply() {
    const list = sections();
    if (single) {
      if (!list.some((s) => s.dataset.section === state.active)) state.active = list[0]?.dataset.section || null;
      for (const s of list) {
        const on = s.dataset.section === state.active;
        s.classList.toggle('stack-hidden', !on);
        s.classList.remove('folded');
        s.style.flex = on ? '1 1 0px' : '';
        s.style.minHeight = '';
      }
      for (const d of dividers()) { d.classList.add('inactive'); d.tabIndex = -1; }
      root.classList.add('stack-single');
      root.classList.remove('all-folded');
      root.dispatchEvent(new CustomEvent('stack-change'));
      return;
    }
    for (const s of list) {
      const id = s.dataset.section;
      const folded = !!state.folded[id];
      s.classList.toggle('folded', folded);
      s.style.flex = folded ? '0 0 auto' : `${Math.max(1, state.weights[id] || 1)} 1 0px`;
      s.style.minHeight = folded ? '' : `${minH(s)}px`;
      const b = s.querySelector('.stack-fold');
      if (b) {
        b.innerHTML = icon(folded ? 'clUnfold' : 'clFold');
        b.title = t(folded ? 'cl.unfoldSection' : 'cl.foldSection');
        b.setAttribute('aria-expanded', String(!folded));
      }
    }
    // a divider works between the open section right above it and the nearest open one below it
    // (a folded middle section is stepped over; its own divider then rests)
    for (const d of dividers()) {
      const [a, b] = partners(d);
      const live = !!(a && b && a === d.previousElementSibling);
      d.classList.toggle('inactive', !live);
      d.tabIndex = live ? 0 : -1;
    }
    root.classList.toggle('all-folded', list.every((s) => s.classList.contains('folded')));
    root.dispatchEvent(new CustomEvent('stack-change'));
  }
  /** Takes the open sections' current pixel heights as their weights. */
  function measure() {
    for (const s of sections()) if (!s.classList.contains('folded')) state.weights[s.dataset.section] = Math.max(1, Math.round(s.getBoundingClientRect().height));
  }
  function partners(d) {
    const open = (s) => s && s.classList.contains('stack-section') && !s.classList.contains('folded');
    let a = d.previousElementSibling; while (a && !open(a)) a = a.previousElementSibling;
    let b = d.nextElementSibling; while (b && !open(b)) b = b.nextElementSibling;
    return [a, b];
  }
  function resizeAt(d, dy) {
    const [a, b] = partners(d);
    if (!a || !b) return;
    measure();
    const ha = state.weights[a.dataset.section], hb = state.weights[b.dataset.section];
    const lo = minH(a), hi = ha + hb - minH(b);
    const na = Math.max(lo, Math.min(hi, ha + dy));
    state.weights[a.dataset.section] = na;
    state.weights[b.dataset.section] = ha + hb - na;
    apply();
  }
  function setFolded(id, folded) {
    if (single) { if (!folded) { state.active = id; apply(); save(); } return; }
    // weights change only by dragging a divider, so a section unfolds to the size it had
    state.folded[id] = !!folded;
    apply();
    save();
  }

  for (const s of sections()) {
    const b = s.querySelector('.stack-fold');
    b?.addEventListener('click', (e) => { e.stopPropagation(); setFolded(s.dataset.section, !state.folded[s.dataset.section]); });
    // double-click on a header toggles too (like a title bar)
    s.querySelector(':scope > .stack-header')?.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) setFolded(s.dataset.section, !state.folded[s.dataset.section]); });
  }
  for (const d of dividers()) {
    d.setAttribute('role', 'separator');
    d.setAttribute('aria-orientation', 'horizontal');
    d.addEventListener('pointerdown', (e) => {
      if (d.classList.contains('inactive') || e.button !== 0) return;
      e.preventDefault();
      d.setPointerCapture(e.pointerId);
      d.classList.add('dragging');
      let y0 = e.clientY;
      const mv = (ev) => { const dy = ev.clientY - y0; if (dy) { resizeAt(d, dy); y0 = ev.clientY; } };
      const up = () => { d.classList.remove('dragging'); d.removeEventListener('pointermove', mv); d.removeEventListener('pointerup', up); d.removeEventListener('pointercancel', up); save(); };
      d.addEventListener('pointermove', mv);
      d.addEventListener('pointerup', up);
      d.addEventListener('pointercancel', up);
    });
    d.addEventListener('dblclick', () => { state.weights = { ...defaults.weights }; apply(); save(); });
    d.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      resizeAt(d, e.key === 'ArrowUp' ? -16 : 16);
      save();
    });
  }
  apply();
  const api = {
    root, apply, setFolded,
    isFolded: (id) => (single ? state.active !== id : !!state.folded[id]),
    single,
    active: () => state.active,
    setActive: (id) => setFolded(id, false),
    reset() { state = { weights: { ...defaults.weights }, folded: { ...defaults.folded } }; apply(); save(); },
    reload() { state = read(); apply(); },
    sectionHeights: () => Object.fromEntries(sections().map((s) => [s.dataset.section, Math.round(s.getBoundingClientRect().height)])),
  };
  root._stack = api;
  return api;
}
