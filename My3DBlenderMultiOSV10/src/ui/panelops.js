// The Properties editor as a whole: an object it stays with, its search, and the menu of the setting under the pointer.
import { getObject } from '../core/doc.js';
import { getOp, register } from '../core/ops.js';
import { activeObject } from '../core/doc.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';

let current = null; // the editor the pointer was in last

/**
 * Lets an editor stay with one object whatever is selected. `within(fn)` runs with that object as the active one; `app` is the program for the editor's
 * own rows: what they start works on the pinned object too.
 */
export function pinnable(app, state) {
  const held = () => (state.pin ? getObject(app.doc, state.pin) ?? (delete state.pin, null) : null);
  let inside = false;
  const within = (fn, changes = false) => {
    const obj = held();
    const { doc } = app;
    if (!obj || inside || doc.activeId === obj.id) return fn();
    const [active, selected, rev] = [doc.activeId, doc.selected, doc._rev];
    Object.assign(doc, { activeId: obj.id, selected: [obj.id] });
    inside = true;
    try { return fn(); } finally {
      inside = false;
      if (app.doc === doc && doc.activeId === obj.id) Object.assign(doc, { activeId: active, selected });
      if (changes && app.doc === doc && doc._rev !== rev) app.commitSelection();
    }
  };
  const mine = new Proxy(app, {
    get: (target, key) => (key === 'op' ? (id, props) => within(() => target.op(id, props), true) : key === 'canRun' ? (id) => within(() => target.canRun(id)) : target[key]),
    set: (target, key, value) => { target[key] = value; return true; },
  });
  return { app: mine, within, held };
}

/** Puts an editor's search, pin and menu where the operators find them. `el`: the editor; `content`: its panels. */
export function servePanel(app, state, { el, content, pins, update }) {
  const search = () => content.querySelector('[data-testid=props-search]');
  // What a row does at once, without an operator, is meant for the pinned object as well.
  for (const type of ['click', 'change', 'input']) content.addEventListener(type, (e) => {
    const obj = pins.held();
    const { doc } = app;
    if (!obj || doc.activeId === obj.id || e.target.closest('.props-head')) return;
    const [active, selected] = [doc.activeId, doc.selected];
    const back = () => { content.removeEventListener(type, back); if (app.doc === doc && doc.activeId === obj.id && doc.selected.length === 1 && doc.selected[0] === obj.id) { Object.assign(doc, { activeId: active, selected }); app.commitSelection(); } };
    Object.assign(doc, { activeId: obj.id, selected: [obj.id] });
    content.addEventListener(type, back);
    setTimeout(back);
  }, true);
  const api = {
    el, state,
    filter: () => { const s = search(); s?.focus(); s?.select(); return Boolean(s); },
    clear: () => { if (!state.search) return false; state.search = ''; update(); return true; },
    pin: () => { const obj = pins.held() ? null : activeObject(app.doc); if (obj) state.pin = obj.id; else if (state.pin) delete state.pin; else return false; update(); return true; },
    menu: () => { const at = el.querySelector('[data-prop]:hover') ?? content.querySelector('[data-prop]:hover'); if (!at) return false; const r = at.getBoundingClientRect(); at.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); return true; },
    onKey: (e) => {
      const ctrl = e.ctrlKey || e.metaKey;
      if (e.code !== 'KeyF' || e.shiftKey || ctrl === e.altKey) return false;
      current = api;
      app.op(ctrl ? 'buttons.start_filter' : 'buttons.clear_filter');
      return true;
    },
  };
  el.addEventListener('pointerenter', () => { current = api; });
  el.addEventListener('pointerdown', () => { current = api; }, true);
  current ??= api;
  registerPanelOps();
  return api;
}
/** The button in the editor's head. */
export const pinButton = (app, state) => h('button', {
  type: 'button', className: `icon-btn${state.pin ? ' on' : ''}`, title: state.pin ? t('Follow the active object again', '다시 활성 오브젝트를 따라가기') : t('Stay with this object', '이 오브젝트에 고정'), dataset: { testid: 'props-pin' },
  disabled: !state.pin && !activeObject(app.doc), onClick: (e) => { e.stopPropagation(); app.op('buttons.toggle_pin'); },
}, icon('pin', 12));

function registerPanelOps() {
  if (getOp('buttons.toggle_pin')) return;
  const op = (id, en, ko, name, key, run, poll = () => true) => register({ id: `buttons.${id}`, en, ko, icon: name, key, undo: false, poll: () => Boolean(current?.el.isConnected) && poll(current), exec: () => (run(current) ? undefined : 'CANCELLED') });
  op('start_filter', 'Search Settings', '설정 검색', 'search', 'Ctrl+F', (p) => p.filter());
  op('clear_filter', 'Clear the Search', '검색 지우기', 'clear', 'Alt+F', (p) => p.clear(), (p) => Boolean(p.state.search));
  op('toggle_pin', 'Pin the Object Shown', '보이는 오브젝트 고정', 'pin', undefined, (p) => p.pin());
  op('context_menu', 'Menu of This Setting', '이 설정의 메뉴', 'ed-properties', undefined, (p) => p.menu());
}
