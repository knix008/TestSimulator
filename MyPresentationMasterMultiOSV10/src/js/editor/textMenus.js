// Menu rows of the text package (Format, Arrange, the object context menu).
import { t } from '../core/i18n.js';
import { store } from '../core/store.js';
import { icon } from './uiIcons.js';
import { item } from './commands.js';
import { caseMenu, spacingMenu } from './textPackage.js';
import { applyRunProps } from './textDialogs.js';

const SEP = { separator: true };
const sub = (label, ic, items) => ({ label, icon: icon(ic), submenu: items });

export function textFormatMenu() {
  return [
    SEP,
    item('fontDialog'), item('paragraphDialog'), item('bulletsDialog'), item('tabsDialog'), item('textOptions'),
    sub(t('tx.changeCase'), 'changeCase', caseMenu), sub(t('tx.charSpacing'), 'charSpacing', spacingMenu),
    sub(t('cmd.highlight'), 'highlight', highlightMenu), item('replaceFonts'), item('textEffectsPanel'),
  ];
}
const HIGHLIGHTS = [['#ffff00', 'yellow'], ['#00ff00', 'brightGreen'], ['#00ffff', 'turquoise'], ['#ff00ff', 'pink'], ['#0000ff', 'blue'], ['#ff0000', 'red'],
  ['#000080', 'darkBlue'], ['#008080', 'teal'], ['#008000', 'green'], ['#800080', 'violet'], ['#800000', 'darkRed'], ['#808000', 'darkYellow'], ['#808080', 'gray'], ['#c0c0c0', 'lightGray'], ['#000000', 'black']];
/** Text Highlight Color (PowerPoint's 15 highlighter colours + No Color). */
export function highlightMenu() {
  const sw = (c) => `<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3" fill="${c}" stroke="#64748b"/></svg>`;
  return [...HIGHLIGHTS.map(([c, name]) => ({ label: t(`tx.hl_${name}`), icon: sw(c), action: () => applyRunProps({ highlight: c }, t('cmd.highlight')) })),
    SEP, { label: t('i.none'), icon: icon('eyeOff'), action: () => applyRunProps({ highlight: null }, t('cmd.highlight')) },
    { label: t('tx.eyedropText'), icon: icon('eyedropper'), action: async () => { const { pickScreenColor } = await import('./colorTools.js'); const c = await pickScreenColor(); if (c) applyRunProps({ highlight: c }, t('cmd.highlight')); } }];
}
export function mergeMenu() { return [item('mergeUnion'), item('mergeCombine'), item('mergeFragment'), item('mergeIntersect'), item('mergeSubtract')]; }
export function eyedropperMenu() { return [item('eyedropperFill'), item('eyedropperLine'), item('eyedropperText')]; }

/** Context-menu rows for an object. */
export function textElementItems(el) {
  const out = [SEP];
  if (el.type === 'equation') out.push(item('editEquation'));
  if (el.text || el.type === 'table') out.push(item('fontDialog'), item('paragraphDialog'), item('bulletsDialog'));
  if (el.type === 'shape' || el.type === 'freeform') out.push(item('editPoints'));
  if (store.selection.length > 1) out.push(sub(t('tx.mergeShapes'), 'mergeShapes', mergeMenu));
  out.push(item('formatPainter'), item('sizePosition'), item('editAltText'), item('selectionPane'));
  return out.filter(Boolean);
}
