// The row of workspaces: a tab each, dragged into another order, renamed with a double click; the rest in their context menu. The list itself is workspaces.js.
import { register } from '../core/ops.js';
import { given } from '../core/opprops.js';
import { WORKSPACES } from './layouts.js';
import { h } from './dom.js';
import { getLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import { openMenu, openMenuBelow } from './menus.js';

const ICONS = { layout: 'ed-view3d', modeling: 'mesh', sculpting: 'tool-brush', uv: 'ed-uv', paint: 'texture', shading: 'material', animation: 'ed-timeline', rendering: 'render', compositing: 'ed-node', geonodes: 'mod-nodes', video: 'ed-sequencer', tracking: 'ed-clip', assets: 'ed-assets', scripting: 'ed-console' };

export function connectWorkspaceBar(app) {
  const s = app.screens;
  const { workspaces } = s;
  const korean = () => getLanguage() === 'ko';
  const nameOfWs = (w) => workspaces.label(w, korean());
  let tabs = null;
  let row = null;
  let renaming = null;
  let pressed = { id: null, at: 0 };
  const plus = h('button', { type: 'button', className: 'ws-add', dataset: { testid: 'ws-add' }, onClick: (e) => openMenuBelow(e.currentTarget, s.addItems()) }, icon('add', 12));

  const rename = (w, tab) => {
    renaming = w.id;
    const input = h('input', { type: 'text', className: 'ws-name', value: nameOfWs(w), spellcheck: false, dataset: { testid: 'ws-name' } });
    input.style.width = `${Math.max(60, tab.offsetWidth - 20)}px`;
    let over = false;
    const end = (keep) => {
      if (over) return;
      over = true; renaming = null;
      const name = input.value.trim();
      if (keep && name) { if (name === (korean() ? w.ko : w.en)) w.name = null; else w.name = name; }
      s.buildTabs();
    };
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') end(true); if (e.key === 'Escape') end(false); });
    input.addEventListener('blur', () => end(true));
    tab.replaceChildren(icon(ICONS[w.kind] ?? 'ed-view3d', 13), input);
    input.focus(); input.select();
  };
  const drag = (w, tab) => (e) => {
    if (e.button !== 0 || e.target.closest('input')) return;
    const x0 = e.clientX;
    let moved = false;
    const move = (m) => {
      if (!moved && Math.abs(m.clientX - x0) < 6) return;
      moved = true;
      tab.classList.add('moving');
      const others = [...tabs.querySelectorAll('.ws-tab')];
      const to = others.filter((x) => x !== tab).findIndex((x) => { const r = x.getBoundingClientRect(); return m.clientX < r.left + r.width / 2; });
      const at = to < 0 ? others.length - 1 : to;
      if (at === others.indexOf(tab)) return;
      const rest = others.filter((x) => x !== tab);
      tabs.insertBefore(tab, rest[at] ?? null);
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerup', up, true);
      tab.classList.remove('moving');
      if (!moved) return;
      pressed = { id: null, at: 0 };
      tab.dataset.dragged = '1';
      setTimeout(() => { delete tab.dataset.dragged; }, 0);
      workspaces.reorder(w, [...tabs.querySelectorAll('.ws-tab')].indexOf(tab));
      s.buildTabs();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  };
  s.buildWorkspaceBar = (bar, el, go) => {
    tabs = el;
    if (renaming) return;
    row = bar;
    if (!bar.contains(el)) bar.prepend(el, plus);
    plus.title = t('Add Workspace', '워크스페이스 추가');
    const left = el.scrollLeft;
    el.replaceChildren(...workspaces.list.map((w) => {
      const tab = h('button', { type: 'button', className: `ws-tab${w.id === s.workspaceId ? ' on' : ''}`, title: w.scene ? `${nameOfWs(w)} (${app.doc.scenes?.find((x) => x.id === w.scene)?.name ?? '-'})` : nameOfWs(w), dataset: { testid: `ws-${w.id}` } }, icon(ICONS[w.kind] ?? 'ed-view3d', 13), h('span', null, nameOfWs(w)), w.scene ? icon('pin', 10) : null);
      tab.addEventListener('click', () => {
        if (tab.dataset.dragged || renaming) return;
        // The tabs are made again by a click, so a double click is two on the same workspace.
        const now = performance.now();
        if (pressed.id === w.id && now - pressed.at < 400) { pressed = { id: null, at: 0 }; rename(w, tab); return; }
        pressed = { id: w.id, at: now };
        go(w.id);
      });
      tab.addEventListener('pointerdown', drag(w, tab));
      tab.addEventListener('contextmenu', (e) => { e.preventDefault(); openMenu(s.workspaceItems(w), e.clientX, e.clientY); });
      return tab;
    }));
    s.fitWorkspaceBar();
    el.scrollLeft = left;
    const on = el.querySelector('.ws-tab.on');
    if (on && el.scrollWidth > el.clientWidth) { if (on.offsetLeft < el.scrollLeft) el.scrollLeft = on.offsetLeft; else if (on.offsetLeft + on.offsetWidth > el.scrollLeft + el.clientWidth) el.scrollLeft = on.offsetLeft + on.offsetWidth - el.clientWidth; }
  };
  const besides = () => { const style = getComputedStyle(row); return parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + plus.getBoundingClientRect().width + 14 + (row.querySelector('.bar-tools')?.getBoundingClientRect().width ?? 0); };
  /** With too little room the tabs show their icons only, but for the one in use: the tools at the right end stay whole. */
  s.fitWorkspaceBar = () => {
    if (!row || renaming) return;
    row.classList.remove('compact');
    const all = [...tabs.children].reduce((sum, x) => sum + x.getBoundingClientRect().width + 1, 0);
    row.classList.toggle('compact', all + besides() > row.clientWidth);
  };
  /** The least the row needs: the tabs that come with the program as icons, the longest name, and the tools. More tabs are reached by scrolling. */
  s.barWidth = () => {
    if (!row) return 0;
    const was = row.classList.contains('compact');
    row.classList.remove('compact');
    const names = [...tabs.querySelectorAll('.ws-tab > span')].map((x) => x.getBoundingClientRect().width + 5);
    const need = s.tabsWidth() - names.reduce((a, b) => a + b, 0) + Math.max(0, ...names) + besides();
    row.classList.toggle('compact', was);
    return need;
  };
  s.tabsWidth = () => {
    if (!tabs) return 0;
    const own = [...tabs.querySelectorAll('.ws-tab')].filter((x) => { const w = workspaces.byId(x.dataset.testid.slice(3)); return w && !w.name && !w.scene && w.id === w.kind; });
    return own.reduce((sum, x) => sum + x.getBoundingClientRect().width + 1, 0) + plus.getBoundingClientRect().width + 6;
  };
  s.renameWorkspace = (w) => { const tab = tabs?.querySelector(`[data-testid="ws-${w.id}"]`); if (!tab) return false; rename(w, tab); return true; };
  document.addEventListener('wheel', (e) => { if (tabs?.contains(e.target) && tabs.scrollWidth > tabs.clientWidth) tabs.scrollLeft += e.deltaY || e.deltaX; }, { passive: true });

  s.addItems = () => [
    { heading: t('Add Workspace', '워크스페이스 추가') },
    ...WORKSPACES.map((w) => ({ label: korean() ? w.ko : w.en, icon: ICONS[w.id], testid: `ws-add-${w.id}`, onClick: () => app.op('workspace.add', { kind: w.id }) })),
    null,
    { label: t('Copy of This One', '지금 것 복제'), icon: 'duplicate', testid: 'ws-add-copy', onClick: () => app.op('workspace.duplicate') },
  ];
  s.workspaceItems = (w) => {
    const i = workspaces.list.indexOf(w);
    const row = (id, label, name) => ({ label, icon: name, op: id, testid: `ws-${id.split('.')[1]}`, onClick: () => app.op(id, { id: w.id }) });
    return [
      { label: t('Rename', '이름 바꾸기'), icon: 'rename', testid: 'ws-rename', onClick: () => s.renameWorkspace(w) },
      row('workspace.duplicate', t('Duplicate', '복제'), 'duplicate'),
      ...(workspaces.list.length > 1 ? [row('workspace.delete', t('Delete', '삭제'), 'delete')] : []),
      ...(i > 0 ? [row('workspace.reorder_to_front', t('To the Front', '맨 앞으로'), 'first')] : []),
      ...(i < workspaces.list.length - 1 ? [row('workspace.reorder_to_back', t('To the Back', '맨 뒤로'), 'last')] : []),
      row('workspace.scene_pin_toggle', w.scene ? t('Unpin Scene', '장면 고정 풀기') : t('Pin This Scene', '지금 장면에 고정'), w.scene ? 'unlink' : 'pin'),
    ];
  };
}

export function registerWorkspaceOps(app) {
  const s = app.screens;
  const { workspaces } = s;
  const korean = () => getLanguage() === 'ko';
  const op = (id, en, ko, name, exec, props = [], more = {}) => register({ id: `workspace.${id}`, en, ko, icon: name, undo: false, props: [...props, given('id', '')], exec: (_, p) => (exec(workspaces.byId(p.id) ?? s.workspace, p) === false ? 'CANCELLED' : undefined), ...more });
  const drawn = () => { s.buildTabs(); app.invalidate(); return true; };
  op('add', 'Add Workspace', '워크스페이스 추가', 'add', (w, p) => {
    if (!p.kind) { openMenu(s.addItems(), app.pointer.x, app.pointer.y); return true; }
    if (!WORKSPACES.some((x) => x.id === p.kind)) return false;
    app.setWorkspace(workspaces.add(p.kind, w, korean()).id);
    return true;
  }, [given('kind', '')]);
  op('append_activate', 'Append and Activate Workspace', '워크스페이스 가져와 열기', 'import', (w, p) => {
    // From those the program comes with: by Blender's name or the one here.
    const kind = WORKSPACES.find((x) => [x.id, x.en, x.ko].some((n) => n.toLowerCase() === p.idname.toLowerCase()));
    if (!kind) return false;
    app.setWorkspace((workspaces.byId(kind.id) ?? workspaces.add(kind.id, w, korean())).id);
    return true;
  }, [given('idname', ''), given('filepath', '')]);
  op('duplicate', 'Duplicate Workspace', '워크스페이스 복제', 'duplicate', (w) => { app.setWorkspace(workspaces.duplicate(w, korean()).id); return true; });
  op('delete', 'Delete Workspace', '워크스페이스 삭제', 'delete', (w) => { const open = w === s.workspace; const next = workspaces.remove(w); if (!next) return false; if (open) app.setWorkspace(next.id); return drawn(); }, [], { poll: () => workspaces.list.length > 1 });
  op('reorder_to_front', 'Workspace to Front', '워크스페이스를 맨 앞으로', 'first', (w) => workspaces.reorder(w, 0) && drawn());
  op('reorder_to_back', 'Workspace to Back', '워크스페이스를 맨 뒤로', 'last', (w) => workspaces.reorder(w, workspaces.list.length) && drawn());
  op('scene_pin_toggle', 'Pin Scene to Workspace', '장면을 워크스페이스에 고정', 'pin', (w) => { w.scene = w.scene ? null : app.doc.activeScene ?? null; return drawn(); });
}
