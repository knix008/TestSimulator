// The menus in an editor's header: each with its title, or all in one where the header is too narrow for them.
import { getOp } from '../core/ops.js';
import { h } from './dom.js';
import { fitHeader } from './headerfit.js';
import { nameOf, t } from './i18n.js';
import { menuTitle } from './menus.js';

/** `titles`: [[id, name, items, icon]]. Returns { els, watch(hdr) → { fit, stop } }. */
export function headMenus(kind, titles) {
  const short = menuTitle(t('Menu', '메뉴'), () => titles.map(([id, label, items, icon]) => ({ label, icon, testid: `menu-${kind}-${id}`, items: items() })), `menu-${kind}-all`);
  short.classList.add('hdr-short');
  const group = h('span', { className: 'hdr-menus' }, titles.map(([id, label, items]) => menuTitle(label, items, `menu-${kind}-${id}`)));
  return {
    els: [short, group],
    watch(hdr) {
      const fit = () => fitHeader(hdr);
      const w = new ResizeObserver(fit);
      w.observe(hdr);
      return { fit, stop: () => w.disconnect() };
    },
  };
}
/** A menu row that runs an operator. `run(id, props)` takes the place of app.op. */
export function opRow(app, id, props = {}, { label = null, shortcut = null, run = null, icon = null } = {}) {
  const op = getOp(id);
  return { label: label ?? nameOf(op), icon: icon ?? op.icon, shortcut: shortcut ?? op.key, op: id, testid: `op-${id}`, disabled: !app.canRun(id), onClick: () => (run ?? app.op)(id, props) };
}
