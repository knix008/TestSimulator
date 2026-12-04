// Right-click on a ruler: units (px · cm · in · pt), where 0 is (top left / centre), and the rulers, grid,
// guides and snap switches with Grid and Guides.
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { icon } from './uiIcons.js';
import { item } from './commands.js';

const SEP = { separator: true };
const radio = (key, value, label) => ({ label, checked: settings.get(key) === value, action: () => settings.set(key, value) });

export function rulerMenu() {
  const unit = (v) => radio('rulerUnit', v, t(`ruler.${v}`));
  return [
    { label: t('ruler.unit'), icon: icon('ruler'), submenu: () => [unit('px'), unit('cm'), unit('in'), unit('pt')] },
    { label: t('ruler.origin'), icon: icon('guides'), submenu: () => [radio('rulerOrigin', 'topLeft', t('ruler.topLeft')), radio('rulerOrigin', 'center', t('ruler.center'))] },
    SEP,
    item('rulers'), item('grid'), item('guides'), item('snap'), SEP,
    item('addGuideV'), item('addGuideH'), item('dfGridGuides'),
  ].filter(Boolean);
}
