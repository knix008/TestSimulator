// package designfile — pin / unpin files in the recent list (start page and File › Open Recent).
// A pinned entry stays on top and is kept when the list is cleared or grows past 20.
import { settings } from '../core/settings.js';
import { t } from '../core/i18n.js';
import { icon } from '../editor/uiIcons.js';

export function togglePinRecent(path, on = null) {
  const list = (settings.get('recent') || []).map((r) => (r.path === path ? { ...r, pinned: on === null ? !r.pinned : !!on } : r));
  settings.set('recent', list);
  return list.find((r) => r.path === path)?.pinned || false;
}
/** File › Open Recent › Pin / Unpin: one row per recent file (checked = pinned). */
export function recentPinItems() {
  const list = settings.get('recent') || [];
  if (!list.length) return [{ label: t('sp.noRecent'), icon: icon('info'), disabled: true }];
  return list.slice(0, 20).map((r) => ({ label: r.name || r.path, detail: r.path, icon: icon(r.pinned ? 'dfPin' : 'dfUnpin'), checked: !!r.pinned, action: () => togglePinRecent(r.path) }));
}
