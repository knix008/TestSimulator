// Side panel activity bars (user rules 2026-12-04): each side panel has a vertical bar on its outer edge with a
// button (icon over a vertical label) for every part of it — left: its sections (one shown at a time, the panel
// stack's single mode); right: the Task Pane tabs, so a tab is one click away (no tab strip to scroll). A click
// shows that part; a second click on the shown one folds the panel down to the bar, and a part on a folded bar
// opens the panel on it. The fold / unfold button sits at the top of the bar (user rule 2026-12-14), so the
// panel's own title row does not repeat it.
import { onLang, t } from '../core/i18n.js';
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
/** The part shown now: the left stack's section, the Task Pane's tab. */
function activeOf(side) {
  return side === 'left' ? $('left-stack')?._stack?.active?.() : document.querySelector('#right-tabs .panel-tab.active')?.dataset.tab;
}

function render(side) {
  const panel = $(`${side}-panel`);
  const bar = $(`${side}-actbar`);
  if (!panel || !bar) return;
  bar.innerHTML = '';
  bar.setAttribute('role', 'tablist');
  bar.setAttribute('aria-orientation', 'vertical');
  const open = !panel.classList.contains('folded');
  const active = activeOf(side);
  const fold = document.createElement('button');
  fold.type = 'button';
  fold.className = 'panel-hdr-btn panel-collapse-btn rail-fold';
  fold.dataset.railFold = side;
  fold.title = t(open ? 'panel.fold' : 'panel.unfold');
  fold.setAttribute('aria-expanded', String(open));
  fold.innerHTML = icon(side === 'left' ? 'panelLeft' : 'panelRight');
  bar.appendChild(fold);
  for (const p of partsOf(side)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rail-item rail-part';
    b.dataset.part = p.id;
    b.title = p.label;
    b.setAttribute('role', 'tab');
    b.innerHTML = `<span class="rail-ico">${icon(p.icon)}</span><span class="panel-rail-title"></span>`;
    b.querySelector('.panel-rail-title').textContent = p.label;
    b.setAttribute('aria-selected', String(open && p.id === active));
    b.classList.toggle('active', open && p.id === active);
    bar.appendChild(b);
  }
}

export function renderPanelRails() { render('left'); render('right'); }

/** A part's button: show it (opening a folded panel), or fold the panel when it is the one shown. */
async function openOn(side, part) {
  const { ui } = await import('./ui.js');
  if (ui.panelOpen(side) && activeOf(side) === part) { ui.togglePanel(side, false); renderPanelRails(); return; }
  if (!ui.panelOpen(side)) ui.togglePanel(side, true);
  if (side === 'right') ui.showInspector(part);
  else $('left-stack')?._stack?.setFolded(part, false);
  renderPanelRails();
}

export function initPanelRails() {
  for (const side of ['left', 'right']) {
    const bar = $(`${side}-actbar`);
    if (!bar || bar._rails) continue;
    bar._rails = true;
    bar.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target.closest('.rail-fold')) { import('./ui.js').then(({ ui }) => { ui.togglePanel(side, !ui.panelOpen(side)); renderPanelRails(); }); return; }
      const b = e.target.closest('.rail-item');
      if (b?.dataset.part) openOn(side, b.dataset.part);
    });
    // the bar follows the panel (folded / open)
    new MutationObserver(() => render(side)).observe($(`${side}-panel`), { attributes: true, attributeFilter: ['class'] });
  }
  // … and what it shows: the left stack's section, the Task Pane's tab (marked on the hidden tab strip)
  $('left-stack')?.addEventListener('stack-change', () => render('left'));
  const strip = $('right-tabs');
  if (strip) new MutationObserver(() => render('right')).observe(strip, { attributes: true, subtree: true, attributeFilter: ['class', 'hidden'] });
  renderPanelRails();
  onLang(() => setTimeout(renderPanelRails, 0));   // after the panels' own labels changed
  window.__panelRails = { render: renderPanelRails, parts: partsOf };
}
