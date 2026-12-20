// The quad view at work: its three straight views keep their direction, move together, and cut each other's room, as its switches say.
import { leaves, quadAbove } from '../core/areas.js';
import { boxPlanes, followView, quadOptions, sharedBox } from '../core/quadsync.js';
import { t } from './i18n.js';
import { panel, toggle } from './widgets.js';

export function createQuads(app) {
  const s = app.screens;
  const seen = new WeakMap();
  const mark = (v) => `${v.dist},${v.target}`;
  const viewOf = (node) => s.mounted.find((m) => m.area === node && m.type === 'view3d');
  // Asked for on every picture: looked up again only when the screens change.
  const held = new WeakMap();
  const of = (node) => {
    const was = held.get(node);
    if (was?.quad && was.split && leaves(was).includes(node)) return was;
    const root = quadAbove(s.treeOf(node), node);
    if (root) held.set(node, root);
    return root;
  };
  const straight = (root) => leaves(root).filter((n) => n.state?.straight);
  const rest = (root, node) => { for (const n of leaves(root)) if (n !== node) viewOf(n)?.instance.redraw?.(); };
  const quads = {
    of,
    options: (root) => quadOptions(root.quad),
    /** Before a view is drawn: a locked one looks its own way again, and the others follow one that moved. */
    settle(node) {
      const { state } = node;
      if (!state?.straight) return;
      const root = of(node);
      if (!root) { delete state.straight; return; }
      const o = quadOptions(root.quad);
      if (o.lock) { [state.yaw, state.pitch] = state.straight; Object.assign(state, { roll: 0, persp: false, camView: false }); }
      const now = mark(state);
      if (seen.get(state) === now) return;
      const first = !seen.has(state);
      seen.set(state, now);
      if (first) return;
      if (o.lock && o.sync) { const others = straight(root).filter((n) => n !== node).map((n) => n.state); followView(state, others); for (const x of others) seen.set(x, mark(x)); }
      if (o.sync || o.clip) rest(root, node);
    },
    /** Whether turning this view moves it instead. */
    locked: (node) => Boolean(node.state?.straight) && Boolean(of(node)) && quadOptions(of(node).quad).lock,
    /** The planes that cut this view to what the others see. */
    planes(node) {
      const root = node.state && !s.maximized && of(node);
      if (!root || !quadOptions(root.quad).clip) return [];
      return boxPlanes(sharedBox(straight(root).map((n) => { const c = viewOf(n)?.instance.api?.renderer.domElement; return { state: n.state, w: c?.clientWidth || 1, h: c?.clientHeight || 1 }; })));
    },
    set(root, key, value) {
      const o = { ...quadOptions(root.quad), [key]: value };
      // Views that move together, and the cut they make, need views that stay straight.
      if (key === 'lock' && !value) Object.assign(o, { sync: false, clip: false });
      if (key === 'sync' && !value) o.clip = false;
      root.quad = o;
      const list = straight(root);
      if (o.lock) for (const n of list) [n.state.yaw, n.state.pitch] = n.state.straight;
      if (o.sync) { followView(list[0].state, list.slice(1).map((n) => n.state)); for (const n of list) seen.set(n.state, mark(n.state)); }
      app.invalidate();
      rest(root, null);
    },
    rows(node) {
      const root = of(node);
      if (!root) return [];
      const o = quadOptions(root.quad);
      return SWITCHES().map(([key, label, symbol, needs]) => ({ label, icon: symbol, checked: o[key], disabled: needs && !o[needs], testid: `quad-${key}`, onClick: () => quads.set(root, key, !o[key]) }));
    },
    panel(node) {
      const root = of(node);
      if (!root) return [];
      const o = quadOptions(root.quad);
      return [panel('view-quad', t('Quad View', '네 방향 보기'), SWITCHES().map(([key, label, , needs]) => { const el = toggle({ value: o[key], label, testid: `quad-panel-${key}`, onChange: (v) => quads.set(root, key, v) }); if (needs && !o[needs]) { el.style.opacity = 0.5; el.querySelector('input').disabled = true; } return el; }), { icon: 'grid' })];
    },
  };
  app.quads = quads;
}
const SWITCHES = () => [['lock', t('Lock Rotation', '회전 잠그기'), 'view-lock', null], ['sync', t('Sync Zoom and Pan', '확대·이동 함께'), 'sync', 'lock'], ['clip', t('Clip to the Other Views', '다른 화면에 보이는 만큼만'), 'clip-region', 'sync']];
