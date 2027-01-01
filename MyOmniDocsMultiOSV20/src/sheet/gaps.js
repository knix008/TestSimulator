// (filled in by its feature work)
import { t } from '../i18n.js';

export function gapsPart(ctx) {
  const commands = {};
  /** Adds this part's items to the menus { key: items }. */
  const extendMenus = (m) => m;
  const cellMenuItems = () => [];
  return { commands, extendMenus, cellMenuItems, t };
}
