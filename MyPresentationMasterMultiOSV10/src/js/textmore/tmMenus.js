// Package textmore — menu rows (menus.js passes its `item` builder) and the Outline View's context menu.
import { t } from '../core/i18n.js';
import { icon } from '../editor/uiIcons.js';
import { isDiagram } from '../extras/diagram.js';

const SEP = { separator: true };
const sub = (label, ic, items) => ({ label, icon: icon(ic), submenu: items });

export const tmSectionItems = (item) => [item('addSection'), item('renameSection'), item('removeSection'), item('removeSectionSlides'), item('removeAllSections'), SEP, item('moveSectionUp'), item('moveSectionDown'), SEP, item('collapseAllSections'), item('expandAllSections')];
export const tmSectionMenu = (item) => sub(t('cmd.sections'), 'section', () => tmSectionItems(item));
export const tmDiagramItems = (item, layoutItems) => [item('saAddAfter'), item('saAddBefore'), item('saAddAbove'), item('saAddBelow'), item('saAddAssistant'), SEP,
  item('saPromote'), item('saDemote'), item('saMoveUp'), item('saMoveDown'), item('saRtl'), item('saDeleteShape'), SEP,
  item('saTextPane'), sub(t('xsa.layout'), 'diagram', layoutItems), item('saColors'), item('saStyles'), item('saReset')];
export const tmDiagramMenu = (item) => sub(t('sa.design'), 'saDesign', () => tmDiagramItems(item, () => window.__msmSaLayouts?.() || []));
export const tmEquationMenu = (item) => sub(t('eq.conversions'), 'eqProfessional', [item('eqToProfessional'), item('eqToLinear'), SEP, item('inlineEquation')]);
export const tmStyleMenu = (item) => sub(t('sty.menu'), 'styles', [item('stylesPane'), SEP, item('newParaStyle'), item('newCharStyle'), item('newListStyle')]);
export const tmFieldItems = (item) => [item('slideNumberField'), item('slideCountField')];

/** Context-menu rows for an element (SmartArt design). */
export function tmElementItems(el, item, parent = null) {
  if (isDiagram(el) || isDiagram(parent)) return [tmDiagramMenu(item), SEP];
  return [];
}

/** Outline View context menu. */
export function outlineMenu() {
  const it = (id) => window.__msmItem?.(id);
  return [it('olPromote'), it('olDemote'), it('olMoveUp'), it('olMoveDown'), SEP, it('olCollapse'), it('olExpand'), it('olCollapseAll'), it('olExpandAll'), SEP, it('olShowFormatting'), SEP, it('newSlide'), it('deleteSlide'), SEP, it('cut'), it('copy'), it('paste')].filter(Boolean);
}
