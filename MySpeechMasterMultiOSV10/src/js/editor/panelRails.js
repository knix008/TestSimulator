// Folded side panels (user rule 2026-12-04): the narrow rail still shows what is inside — the panel's
// name, then every part it is divided into (left: the stacked sections; right: the Task Pane tabs), each
// as its icon over a vertical label. A click on a part opens the panel on that part.
import { t, onLang } from '../core/i18n.js';
import { icon } from './uiIcons.js';

const $ = (id) => document.getElementById(id);

/** The parts of a side panel, read from its own markup (so they follow it). */
function partsOf(side) {
  if (side === 'left') {
    return [...document.querySelectorAll('#left-stack > .stack-section')].map((s) => ({
      id: s.dataset.section,
      icon: s.querySelector('.stack-header .panel-icon')?.dataset.icon || 'slides',
      label: s.querySelector('.stack-header .stack-title')?.textContent.trim() || s.dataset.section,
    }));
  }
  return [...document.querySelectorAll('#right-tabs .panel-tab')].filter((b) => !b.hidden).map((b) => ({
    id: b.dataset.tab,
    icon: b.querySelector('.tab-ico')?.dataset.icon || 'format',
    label: [...b.querySelectorAll(':scope > span:not(.tab-ico)')].map((x) => x.textContent).join('').trim() || b.title || b.dataset.tab,   // not the icon's own text (ABC)
  }));
}

function render(side) {
  const panel = $(`${side}-panel`);
  // the left panel: its activity bar, always shown (open or folded); the right panel: the folded rail
  const bar = side === 'left' ? $('left-actbar') : null;
  const rail = bar || panel?.querySelector(':scope > .panel-rail');
  if (!rail) return;
  const head = panel.querySelector('.panel-header');
  const name = head?.querySelector('.panel-title')?.textContent.trim() || '';
  const headIcon = head?.querySelector('.panel-icon')?.dataset.icon || 'compass';
  rail.innerHTML = '';
  rail.setAttribute('role', 'toolbar');
  rail.setAttribute('aria-orientation', 'vertical');
  const item = (cls, ic, label, part) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `rail-item ${cls}`;
    if (part) b.dataset.part = part;
    b.title = label;
    b.innerHTML = `<span class="rail-ico">${icon(ic)}</span><span class="panel-rail-title"></span>`;
    b.querySelector('.panel-rail-title').textContent = label;
    return b;
  };
  // the left activity bar has no fold / expand button (user rule 2026-12-04): a section button opens the
  // panel on it, a second click on the shown one folds it. The right panel's folded rail keeps its expand button.
  if (!bar) {
    const ex = document.createElement('button');
    ex.type = 'button';
    ex.className = 'rail-expand';
    ex.title = t('panel.unfold');
    ex.setAttribute('aria-label', t('panel.unfold'));
    ex.innerHTML = icon('panelRight');
    rail.appendChild(ex);
  }
  if (bar) {
    const open = !panel.classList.contains('folded');
    const active = $('left-stack')?._stack?.active?.();
    for (const p of partsOf(side)) {
      const b = item('rail-part', p.icon, p.label, p.id);
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(open && p.id === active));
      b.classList.toggle('active', open && p.id === active);
      rail.appendChild(b);
    }
    return;
  }
  rail.appendChild(item('rail-head', headIcon, name, ''));
  rail.appendChild(Object.assign(document.createElement('span'), { className: 'rail-sep' }));
  for (const p of partsOf(side)) rail.appendChild(item('rail-part', p.icon, p.label, p.id));
}

export function renderPanelRails() { render('left'); render('right'); }

/** Opens a folded panel on one of its parts (or just opens it). On the left activity bar, the part that is
 *  already shown folds the panel (a second click), and the top button folds / opens it. */
async function openOn(side, part) {
  const { ui } = await import('./ui.js');
  if (side === 'left' && $('left-actbar')) {
    const st = $('left-stack')?._stack;
    if (!part) { ui.togglePanel('left', !ui.panelOpen('left')); renderPanelRails(); return; }
    if (ui.panelOpen('left') && st?.active?.() === part) { ui.togglePanel('left', false); renderPanelRails(); return; }
    if (!ui.panelOpen('left')) ui.togglePanel('left', true);
    st?.setFolded(part, false);
    renderPanelRails();
    return;
  }
  if (!ui.panelOpen(side)) ui.togglePanel(side, true);
  if (!part) return;
  if (side === 'right') { ui.showInspector(part); return; }
  const st = $('left-stack')?._stack;
  if (st?.isFolded(part)) st.setFolded(part, false);
  document.querySelector(`#left-stack > .stack-section[data-section="${CSS.escape(part)}"]`)?.scrollIntoView({ block: 'nearest' });
}

export function initPanelRails() {
  for (const side of ['left', 'right']) {
    const rail = (side === 'left' && $('left-actbar')) || $(`${side}-panel`)?.querySelector(':scope > .panel-rail');
    if (!rail || rail._rails) continue;
    rail._rails = true;
    // the rail's own click (ui.js) opens the panel; a part also picks what is shown
    rail.addEventListener('click', (e) => {
      const b = e.target.closest('.rail-item, .rail-expand');
      if (rail.id === 'left-actbar') { e.stopPropagation(); if (b) openOn(side, b.dataset.part || ''); return; }
      if (b?.dataset.part) { e.stopPropagation(); openOn(side, b.dataset.part); }
    });
  }
  // the activity bar follows the panel (folded / open) and the shown section
  $('left-stack')?.addEventListener('stack-change', () => render('left'));
  new MutationObserver(() => render('left')).observe($('left-panel'), { attributes: true, attributeFilter: ['class'] });
  renderPanelRails();
  onLang(() => setTimeout(renderPanelRails, 0));   // after the panels' own labels changed
  window.__panelRails = { render: renderPanelRails, parts: partsOf };
}
