// Task Pane › Design: the galleries that were sub-menus of the Design menu (themes, variants, colours,
// fonts, effects, background styles) as picture cards, plus the design dialogs. The cards come from the
// same menu builders (designUi.js), so choosing one does exactly what the menu row did.
import { t } from '../core/i18n.js';
import { store } from '../core/store.js';
import { h, section, ibtn } from '../editor/controls.js';
import { run, COMMANDS } from '../editor/commands.js';
import * as D from './designUi.js';

let selectedOnly = false;   // "apply to the selected slides only" (the old Apply Design to Selected Slides menu)

/** Menu rows → cards: columns become sub-headings, separators a thin rule, the rest a card each. */
function cards(rows, refresh) {
  const box = h('div', { class: 'dp-cards' });
  const add = (it) => {
    if (!it) return;
    if (it.separator) { box.appendChild(h('div', { class: 'dp-rule' })); return; }
    if (it.columns) { for (const col of it.columns) { if (col.title) box.appendChild(h('div', { class: 'dp-sub', text: col.title })); (col.items || []).forEach(add); } return; }
    if (it.submenu) { const s = typeof it.submenu === 'function' ? it.submenu() : it.submenu; if (it.label) box.appendChild(h('div', { class: 'dp-sub', text: it.label })); (s || []).forEach(add); return; }
    const wide = !/^<svg/.test(it.icon || '') || /…$/.test(it.label || '');   // a command row (Customize Colours…), not a swatch
    const b = h('button', { type: 'button', class: `dp-card${wide ? ' dp-cmd' : ''}${it.checked ? ' on' : ''}`, title: it.label || '', 'aria-pressed': it.checked ? 'true' : 'false', disabled: it.disabled ? true : null },
      h('span', { class: 'dp-pic', html: it.icon || '' }), h('span', { class: 'dp-lbl', text: it.label || '' }));
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => { it.action?.(); setTimeout(refresh, 60); });
    // a set of one's own (custom colours / fonts) can be deleted from its card, as from its menu row
    if (it.remove) {
      const x = h('span', { class: 'dp-remove', role: 'button', title: it.remove.title || '', 'aria-label': it.remove.title || '', text: '×' });
      x.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
      x.addEventListener('click', (e) => { e.stopPropagation(); it.remove.action?.(); setTimeout(refresh, 60); });
      b.appendChild(x);
    }
    box.appendChild(b);
  };
  rows.forEach(add);
  return box;
}

/** The Design tab of the Task Pane. */
export function designTab(refresh) {
  if (!store.doc) return [];
  const out = [];
  const scope = h('label', { class: 'dlg-check dp-scope', title: t('df.applySelected') },
    (() => { const c = h('input', { type: 'checkbox' }); c.checked = selectedOnly; c.addEventListener('change', () => { selectedOnly = c.checked; refresh(); }); return c; })(),
    t('df.applySelected'));
  out.push(section(t('df.themes'), 'theme', scope, cards(selectedOnly ? D.themesSelectedMenu() : D.themesMenu(), refresh)));
  out.push(section(t('df.variants'), 'dfVariants', cards(D.variantsMenu(), refresh)));
  out.push(section(t('df.colors'), 'dfColors', cards(D.colorsMenu(), refresh)));
  out.push(section(t('df.fonts'), 'dfFonts', cards(D.fontsMenu(), refresh)));
  out.push(section(t('df.effects'), 'dfEffects', cards(D.effectsMenu(), refresh)));
  out.push(section(t('df.bgStyles'), 'dfBgStyles', cards(D.bgStylesMenu(), refresh)));
  const cmd = (id) => (COMMANDS[id] ? ibtn(COMMANDS[id].icon, t(COMMANDS[id].label), () => run(id)) : null);
  out.push(section(t('dp.more'), 'dfDesignTab', h('div', { class: 'ibtn-row dp-btns' },
    cmd('dfCustomizeColors'), cmd('dfCustomizeFonts'), cmd('dfSaveTheme'), cmd('dfBrowseThemes'), cmd('dfBrowseThemesSelected'), cmd('slideSize'), cmd('background'), cmd('designSuggest'))));
  return out;
}
