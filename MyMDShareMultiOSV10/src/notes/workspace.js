// The centre of the window: panes split side by side or one above the other, each with its tabs.
// A tab shows one view (note, canvas, graph, file) and remembers where it was (back / forward).
// Tabs can be pinned (links then open in a new tab), dragged to another pane, or dropped on a
// pane's edge to split it. The whole arrangement is saved per vault and as named workspaces.
import { escapeHtml } from '../domain/markdown.js';
import { isCanvas, isNote } from '../domain/paths.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { NoteView } from './noteview.js';
import { CanvasView } from './canvasview.js';
import { GraphView } from './graphview.js';
import { FileView } from './fileview.js';

let counter = 0;
const uid = (prefix) => `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`;
const HISTORY_MAX = 50;

const newLeaf = () => ({ kind: 'leaf', id: uid('leaf'), tabs: [], active: null });
const newTab = (state) => ({ id: uid('tab'), state, view: null, history: [state], hIndex: 0, pinned: false });

export class Workspace {
  constructor(app, host) {
    this.app = app;
    this.host = host;
    this.root = newLeaf();
    this.activeLeafId = this.root.id;
    this.dragTab = null;
  }

  // ───────────────────────── finding things

  leaves(node = this.root, out = []) {
    if (node.kind === 'leaf') out.push(node); else for (const c of node.children) this.leaves(c, out);
    return out;
  }

  get activeLeaf() { return this.leaves().find((l) => l.id === this.activeLeafId) ?? this.leaves()[0]; }
  get activeTab() { const leaf = this.activeLeaf; return leaf?.tabs.find((tab) => tab.id === leaf.active) ?? null; }
  get activeView() { return this.activeTab?.view ?? null; }
  allTabs() { return this.leaves().flatMap((l) => l.tabs); }
  views() { return this.allTabs().map((tab) => tab.view).filter(Boolean); }
  leafOfTab(tabId) { return this.leaves().find((l) => l.tabs.some((tab) => tab.id === tabId)); }
  parentOf(target, node = this.root, parent = null) {
    if (node === target) return parent;
    if (node.kind === 'split') for (const c of node.children) { const p = this.parentOf(target, c, node); if (p) return p; }
    return null;
  }

  /** Tabs showing `path` (several panes may show the same file). */
  tabsOf(path) { return this.allTabs().filter((tab) => tab.state?.path === path); }

  // ───────────────────────── views

  createView(state) {
    if (state.type === 'graph' || state.type === 'localgraph') return new GraphView(this.app, { ...state, local: state.type === 'localgraph' });
    if (state.type === 'canvas' || (state.path && isCanvas(state.path) && state.type !== 'file')) return new CanvasView(this.app, state);
    if (state.type === 'note' || (state.path && isNote(state.path))) return new NoteView(this.app, state);
    if (state.type === 'empty') return new EmptyView(this.app);
    return new FileView(this.app, state);
  }

  async ensureView(tab) {
    if (tab.view) return tab.view;
    const view = this.createView(tab.state);
    tab.view = view;
    try { await view.load(tab.state); } catch (error) {
      view.el.innerHTML = `<div class="view-error">${icon('error')}<span>${escapeHtml(t('error.openFile'))}: ${escapeHtml(error?.message ?? String(error))}</span></div>`;
    }
    return view;
  }

  // ───────────────────────── opening

  /**
   * Opens a view state ({ type, path, mode, line, sub }) in: the active tab (where = false; a pinned
   * tab or an empty pane makes a new tab), a new tab ('tab'), a new pane to the right ('split') or
   * below ('split-down'). Returns the view.
   */
  async open(state, { where = false, focus = true } = {}) {
    let leaf = this.activeLeaf;
    if (where === 'split' || where === 'split-down') leaf = this.split(leaf, where === 'split' ? 'row' : 'column');
    let tab = leaf.tabs.find((x) => x.id === leaf.active);
    // The same file already showing in this pane: just go there.
    const same = state.path ? leaf.tabs.find((x) => x.state?.path === state.path && x.state?.type === state.type) : null;
    if (same && !where) {
      leaf.active = same.id;
      this.activeLeafId = leaf.id;
      const view = await this.ensureView(same);
      this.render();
      if (state.line != null) view.revealLine?.(state.line);
      if (state.sub) view.revealSub?.(state.sub);
      if (focus) view.focus();
      this.app.activeChanged();
      return view;
    }
    if (!tab || where === 'tab' || tab.pinned) {
      tab = newTab(state);
      const at = leaf.tabs.findIndex((x) => x.id === leaf.active);
      leaf.tabs.splice(at < 0 ? leaf.tabs.length : at + 1, 0, tab);
    } else {
      tab.view?.save?.();
      tab.view?.destroy();
      tab.view = null;
      tab.history = tab.history.slice(0, tab.hIndex + 1);
      tab.history[tab.hIndex] = tab.state;
      tab.history.push(state);
      if (tab.history.length > HISTORY_MAX) tab.history.shift();
      tab.hIndex = tab.history.length - 1;
      tab.state = state;
    }
    leaf.active = tab.id;
    this.activeLeafId = leaf.id;
    const view = await this.ensureView(tab);
    this.render();
    if (focus) view.focus();
    this.app.activeChanged();
    return view;
  }

  async navigate(direction) {
    const tab = this.activeTab;
    if (!tab) return;
    const next = tab.hIndex + direction;
    if (next < 0 || next >= tab.history.length) return;
    if (tab.view) tab.history[tab.hIndex] = tab.view.state();
    tab.view?.save?.();
    tab.view?.destroy();
    tab.view = null;
    tab.hIndex = next;
    tab.state = tab.history[next];
    // A file that is gone since: skip it.
    if (tab.state.path && !this.app.session?.exists(tab.state.path)) tab.state = { type: 'empty' };
    await this.ensureView(tab);
    this.render();
    this.app.activeChanged();
  }

  canGo(direction) { const tab = this.activeTab; return Boolean(tab) && tab.hIndex + direction >= 0 && tab.hIndex + direction < tab.history.length; }

  async activate(tabId) {
    const leaf = this.leafOfTab(tabId);
    if (!leaf) return;
    leaf.active = tabId;
    this.activeLeafId = leaf.id;
    const tab = leaf.tabs.find((x) => x.id === tabId);
    const view = await this.ensureView(tab);
    this.render();
    view.focus();
    this.app.activeChanged();
  }

  focusLeaf(leafId) {
    if (this.activeLeafId === leafId) return;
    this.activeLeafId = leafId;
    this.renderHeaders();
    this.app.activeChanged();
  }

  cycle(direction) {
    const leaf = this.activeLeaf;
    if (!leaf || leaf.tabs.length < 2) return;
    const at = leaf.tabs.findIndex((x) => x.id === leaf.active);
    this.activate(leaf.tabs[(at + direction + leaf.tabs.length) % leaf.tabs.length].id);
  }

  // ───────────────────────── closing

  async close(tabId = this.activeTab?.id) {
    const leaf = this.leafOfTab(tabId);
    if (!leaf) return;
    const at = leaf.tabs.findIndex((x) => x.id === tabId);
    const [tab] = leaf.tabs.splice(at, 1);
    await tab.view?.save?.();
    tab.view?.destroy();
    if (leaf.active === tabId) leaf.active = leaf.tabs[Math.min(at, leaf.tabs.length - 1)]?.id ?? null;
    if (!leaf.tabs.length && this.leaves().length > 1) this.removeLeaf(leaf);
    const next = this.activeTab;
    if (next) await this.ensureView(next);
    this.render();
    this.app.activeChanged();
  }

  async closeOthers(tabId) {
    const leaf = this.leafOfTab(tabId);
    for (const tab of [...leaf.tabs]) if (tab.id !== tabId && !tab.pinned) await this.close(tab.id);
  }

  async closeAll() {
    for (const tab of this.allTabs()) { await tab.view?.save?.(); tab.view?.destroy(); }
    this.root = newLeaf();
    this.activeLeafId = this.root.id;
    this.render();
    this.app.activeChanged();
  }

  /** A file was deleted: its tabs close (or go back where they were). */
  async fileDeleted(path) {
    for (const tab of this.allTabs()) {
      if (tab.state?.path && (tab.state.path === path || tab.state.path.startsWith(`${path}/`))) await this.close(tab.id);
    }
  }

  fileRenamed(moved) {
    const map = new Map(moved);
    for (const tab of this.allTabs()) {
      for (const state of [tab.state, ...tab.history]) if (state?.path && map.has(state.path)) state.path = map.get(state.path);
      if (tab.view?.path && map.has(tab.view.path)) tab.view.renamed?.(map.get(tab.view.path));
    }
    this.renderHeaders();
  }

  togglePin(tabId = this.activeTab?.id) {
    const leaf = this.leafOfTab(tabId);
    const tab = leaf?.tabs.find((x) => x.id === tabId);
    if (!tab) return;
    tab.pinned = !tab.pinned;
    // Pinned tabs go first.
    leaf.tabs.sort((a, b) => Number(b.pinned) - Number(a.pinned));
    this.renderHeaders();
  }

  // ───────────────────────── splitting

  split(leaf = this.activeLeaf, dir = 'row') {
    const fresh = newLeaf();
    const parent = this.parentOf(leaf);
    if (parent && parent.dir === dir) {
      const at = parent.children.indexOf(leaf);
      parent.children.splice(at + 1, 0, fresh);
      parent.sizes = parent.children.map(() => 1 / parent.children.length);
    } else {
      const node = { kind: 'split', id: uid('split'), dir, children: [leaf, fresh], sizes: [0.5, 0.5] };
      if (parent) parent.children[parent.children.indexOf(leaf)] = node; else this.root = node;
    }
    this.activeLeafId = fresh.id;
    return fresh;
  }

  /** Splits the active tab's view into a new pane showing the same file. */
  async splitActive(dir = 'row') {
    const tab = this.activeTab;
    const state = tab?.view?.state() ?? tab?.state ?? { type: 'empty' };
    await this.open({ ...state }, { where: dir === 'row' ? 'split' : 'split-down' });
  }

  removeLeaf(leaf) {
    const parent = this.parentOf(leaf);
    if (!parent) return;
    const at = parent.children.indexOf(leaf);
    parent.children.splice(at, 1);
    parent.sizes.splice(at, 1);
    const total = parent.sizes.reduce((a, b) => a + b, 0) || 1;
    parent.sizes = parent.sizes.map((s) => s / total);
    if (parent.children.length === 1) {
      const only = parent.children[0];
      const grand = this.parentOf(parent);
      if (grand) grand.children[grand.children.indexOf(parent)] = only; else this.root = only;
    }
    if (this.activeLeafId === leaf.id) this.activeLeafId = this.leaves()[0].id;
  }

  async moveTab(tabId, targetLeafId, index = null, splitSide = null) {
    const from = this.leafOfTab(tabId);
    let to = this.leaves().find((l) => l.id === targetLeafId);
    if (!from || !to) return;
    const tab = from.tabs.find((x) => x.id === tabId);
    if (splitSide) {
      if (from === to && from.tabs.length === 1) return;
      const dir = splitSide === 'left' || splitSide === 'right' ? 'row' : 'column';
      const fresh = this.split(to, dir);
      if (splitSide === 'left' || splitSide === 'top') {
        const parent = this.parentOf(fresh);
        const i = parent.children.indexOf(fresh);
        const j = parent.children.indexOf(to);
        [parent.children[i], parent.children[j]] = [parent.children[j], parent.children[i]];
      }
      to = fresh;
    }
    from.tabs.splice(from.tabs.indexOf(tab), 1);
    if (from.active === tabId) from.active = from.tabs[0]?.id ?? null;
    to.tabs.splice(index ?? to.tabs.length, 0, tab);
    to.active = tabId;
    this.activeLeafId = to.id;
    if (!from.tabs.length && from !== to && this.leaves().length > 1) this.removeLeaf(from);
    this.render();
    this.app.activeChanged();
  }

  // ───────────────────────── drawing

  render() {
    const shown = new Set();
    const build = (node) => {
      if (node.kind === 'leaf') {
        const el = document.createElement('div');
        el.className = `ws-leaf${node.id === this.activeLeafId ? ' is-active' : ''}`;
        el.dataset.leaf = node.id;
        el.innerHTML = `<div class="ws-tabs"></div><div class="view-header"></div><div class="ws-content"><div class="ws-drop" hidden></div></div>`;
        const tab = node.tabs.find((x) => x.id === node.active);
        const content = el.querySelector('.ws-content');
        if (tab?.view) { content.prepend(tab.view.el); shown.add(tab.view); } else if (!tab) {
          content.prepend(emptyPane(this.app));
        }
        return el;
      }
      const el = document.createElement('div');
      el.className = `ws-split ${node.dir}`;
      node.children.forEach((child, i) => {
        if (i) {
          const bar = document.createElement('div');
          bar.className = `ws-splitter ${node.dir}`;
          bar.dataset.splitIndex = String(i);
          bar.title = t('tip.panelSplitter');
          bar.addEventListener('pointerdown', (e) => this.dragSplitter(e, node, i, el));
          el.append(bar);
        }
        const childEl = build(child);
        childEl.style.flex = `${node.sizes[i] ?? 1 / node.children.length} 1 0`;
        el.append(childEl);
      });
      return el;
    };
    // Views not shown keep their DOM (and state) detached.
    const tree = build(this.root);
    this.host.replaceChildren(tree);
    for (const view of this.views()) if (!shown.has(view)) view.el.remove();
    this.renderHeaders();
  }

  renderHeaders() {
    for (const leaf of this.leaves()) {
      const el = this.host.querySelector(`[data-leaf="${leaf.id}"]`);
      if (!el) continue;
      el.classList.toggle('is-active', leaf.id === this.activeLeafId);
      el.querySelector('.ws-tabs').innerHTML = this.tabsHtml(leaf);
      el.querySelector('.view-header').innerHTML = this.viewHeaderHtml(leaf);
    }
  }

  tabsHtml(leaf) {
    const tabs = leaf.tabs.map((tab) => {
      const view = tab.view;
      const name = view?.title() ?? tabTitle(tab.state);
      const glyph = view?.icon() ?? 'note';
      const dirty = view?.dirty ? ' is-dirty' : '';
      return `<div class="tab${tab.id === leaf.active ? ' active' : ''}${tab.pinned ? ' pinned' : ''}${dirty}" role="tab" draggable="true" aria-selected="${tab.id === leaf.active}" data-tab="${tab.id}" title="${escapeHtml(tab.state?.path ?? name)}">${icon(glyph)}<span class="tab-name">${escapeHtml(name)}</span>${tab.pinned ? `<button class="tab-pin" data-tab-pin="${tab.id}" title="${escapeHtml(t('tabs.unpin'))}">${icon('pin', 'icon tiny')}</button>` : `<button class="tab-close" data-tab-close="${tab.id}" title="${escapeHtml(t('tabs.close'))}" aria-label="${escapeHtml(t('tabs.close'))}">${icon('close', 'icon tiny')}</button>`}</div>`;
    }).join('');
    return `<div class="tab-strip"><div class="tab-list" role="tablist" data-tab-list="${leaf.id}">${tabs}</div></div>
      <button class="tab-add" data-tab-new="${leaf.id}" title="${escapeHtml(t('tabs.new'))}" aria-label="${escapeHtml(t('tabs.new'))}">${icon('plus')}</button>
      ${this.leaves().length > 1 ? `<button class="tab-add" data-leaf-close="${leaf.id}" title="${escapeHtml(t('tabs.closePane'))}" aria-label="${escapeHtml(t('tabs.closePane'))}">${icon('close')}</button>` : ''}`;
  }

  viewHeaderHtml(leaf) {
    const tab = leaf.tabs.find((x) => x.id === leaf.active);
    if (!tab) return '';
    const view = tab.view;
    const button = (id, glyph, key, { active = false, disabled = false } = {}) => `<button class="icon-button${active ? ' active' : ''}" data-view-action="${id}" data-leaf-id="${leaf.id}" title="${escapeHtml(this.app.commandTip?.(id) ?? t(key))}" aria-label="${escapeHtml(t(key))}" ${disabled ? 'disabled' : ''}>${icon(glyph)}</button>`;
    const path = tab.state?.path ?? '';
    const parts = path ? path.split('/') : [];
    const crumbs = parts.length > 1 ? `<span class="view-crumbs">${parts.slice(0, -1).map((p) => `<span>${escapeHtml(p)}</span>`).join('<i>/</i>')}<i>/</i></span>` : '';
    const title = `<span class="view-title" data-view-title title="${escapeHtml(path || (view?.title() ?? ''))}">${crumbs}<b>${escapeHtml(view?.title() ?? tabTitle(tab.state))}</b></span>`;
    const back = button('navBack', 'navBack', 'action.navBack', { disabled: !(tab.hIndex > 0) });
    const fwd = button('navForward', 'navForward', 'action.navForward', { disabled: !(tab.hIndex < tab.history.length - 1) });
    let actions = '';
    if (view?.type === 'note') {
      actions = button('toggleReading', view.mode === 'reading' ? 'edit' : 'readingView', view.mode === 'reading' ? 'action.editMode' : 'action.readingView')
        + button('toggleSource', 'sourceMode', 'action.sourceMode', { active: view.mode === 'source', disabled: view.mode === 'reading' });
    }
    actions += button('viewMenu', 'more', 'action.moreOptions');
    return `<div class="view-nav">${back}${fwd}</div>${title}<div class="view-actions">${actions}</div>`;
  }

  dragSplitter(e, node, i, el) {
    e.preventDefault();
    const horizontal = node.dir === 'row';
    const rect = el.getBoundingClientRect();
    const total = horizontal ? rect.width : rect.height;
    const startSizes = [...node.sizes];
    const start = horizontal ? e.clientX : e.clientY;
    const move = (ev) => {
      const delta = ((horizontal ? ev.clientX : ev.clientY) - start) / total;
      const a = Math.max(0.1, Math.min(startSizes[i - 1] + startSizes[i] - 0.1, startSizes[i - 1] + delta));
      node.sizes[i - 1] = a;
      node.sizes[i] = startSizes[i - 1] + startSizes[i] - a;
      const children = [...el.children].filter((c) => !c.classList.contains('ws-splitter'));
      children[i - 1].style.flex = `${node.sizes[i - 1]} 1 0`;
      children[i].style.flex = `${node.sizes[i]} 1 0`;
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); this.app.layoutChanged?.(); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  // ───────────────────────── saving and restoring

  toJSON() {
    const save = (node) => (node.kind === 'leaf'
      ? { kind: 'leaf', active: node.tabs.findIndex((x) => x.id === node.active), tabs: node.tabs.map((tab) => ({ state: tab.view?.state() ?? tab.state, pinned: tab.pinned })) }
      : { kind: 'split', dir: node.dir, sizes: node.sizes, children: node.children.map(save) });
    const leaves = this.leaves();
    return { root: save(this.root), activeLeaf: leaves.indexOf(this.activeLeaf) };
  }

  async restore(data) {
    for (const view of this.views()) view.destroy();
    const exists = (state) => !state?.path || this.app.session?.exists(state.path);
    const load = (node) => {
      if (node?.kind === 'split' && Array.isArray(node.children) && node.children.length) {
        const children = node.children.map(load);
        return { kind: 'split', id: uid('split'), dir: node.dir === 'column' ? 'column' : 'row', children, sizes: Array.isArray(node.sizes) && node.sizes.length === children.length ? node.sizes : children.map(() => 1 / children.length) };
      }
      const leaf = newLeaf();
      for (const saved of node?.tabs ?? []) {
        if (!saved?.state || !exists(saved.state)) continue;
        const tab = newTab(saved.state);
        tab.pinned = Boolean(saved.pinned);
        leaf.tabs.push(tab);
      }
      leaf.active = leaf.tabs[Math.max(0, Math.min(node?.active ?? 0, leaf.tabs.length - 1))]?.id ?? null;
      return leaf;
    };
    this.root = load(data?.root);
    const leaves = this.leaves();
    this.activeLeafId = (leaves[data?.activeLeaf] ?? leaves[0]).id;
    for (const leaf of leaves) { const tab = leaf.tabs.find((x) => x.id === leaf.active); if (tab) await this.ensureView(tab); }
    this.render();
    this.app.activeChanged();
  }

  // ───────────────────────── events (bound once by the app)

  bind() {
    const host = this.host;
    host.addEventListener('pointerdown', (e) => {
      const leafEl = e.target.closest('[data-leaf]');
      if (leafEl && !e.target.closest('.ws-tabs')) this.focusLeaf(leafEl.dataset.leaf);
    }, true);
    host.addEventListener('click', (e) => {
      const close = e.target.closest('[data-tab-close]');
      if (close) { e.stopPropagation(); this.close(close.dataset.tabClose); return; }
      const pin = e.target.closest('[data-tab-pin]');
      if (pin) { e.stopPropagation(); this.togglePin(pin.dataset.tabPin); return; }
      const tab = e.target.closest('[data-tab]');
      if (tab) { this.activate(tab.dataset.tab); return; }
      const add = e.target.closest('[data-tab-new]');
      if (add) { this.activeLeafId = add.dataset.tabNew; this.open({ type: 'empty' }, { where: 'tab' }); return; }
      const leafClose = e.target.closest('[data-leaf-close]');
      if (leafClose) { const leaf = this.leaves().find((l) => l.id === leafClose.dataset.leafClose); if (leaf) { for (const x of leaf.tabs) { x.view?.save?.(); x.view?.destroy(); } leaf.tabs = []; this.removeLeaf(leaf); this.render(); this.app.activeChanged(); } return; }
      const action = e.target.closest('[data-view-action]');
      if (action && !action.disabled) { this.activeLeafId = action.dataset.leafId; this.app.viewAction(action.dataset.viewAction, action); }
    });
    host.addEventListener('auxclick', (e) => { const tab = e.target.closest('[data-tab]'); if (tab && e.button === 1) { e.preventDefault(); this.close(tab.dataset.tab); } });
    host.addEventListener('contextmenu', (e) => {
      const tab = e.target.closest('[data-tab]');
      if (tab) { e.preventDefault(); e.stopPropagation(); this.app.contextMenu(e, 'tab', { tabId: tab.dataset.tab }); }
    });
    host.addEventListener('dragstart', (e) => {
      const tab = e.target.closest?.('[data-tab]');
      if (!tab) return;
      this.dragTab = tab.dataset.tab;
      const state = this.allTabs().find((x) => x.id === this.dragTab)?.state;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/x-mymdshare-tab', this.dragTab);
      if (state?.path) e.dataTransfer.setData('text/x-mymdshare-path', state.path);
    });
    host.addEventListener('dragend', () => { this.dragTab = null; for (const z of host.querySelectorAll('.ws-drop')) z.hidden = true; });
    host.addEventListener('dragover', (e) => {
      if (!this.dragTab) return;
      const content = e.target.closest('.ws-content');
      const strip = e.target.closest('.ws-tabs');
      if (strip || content) e.preventDefault();
      for (const z of host.querySelectorAll('.ws-drop')) z.hidden = true;
      if (content) {
        const side = dropSide(content, e);
        const zone = content.querySelector('.ws-drop');
        zone.hidden = false;
        zone.dataset.side = side ?? 'center';
      }
    });
    host.addEventListener('drop', (e) => {
      if (!this.dragTab) return;
      e.preventDefault();
      e.stopPropagation();
      const leafEl = e.target.closest('[data-leaf]');
      if (!leafEl) return;
      const strip = e.target.closest('.ws-tabs');
      let index = null;
      if (strip) {
        const over = e.target.closest('[data-tab]');
        const leaf = this.leaves().find((l) => l.id === leafEl.dataset.leaf);
        index = over ? leaf.tabs.findIndex((x) => x.id === over.dataset.tab) : leaf.tabs.length;
      }
      const content = e.target.closest('.ws-content');
      const side = content ? dropSide(content, e) : null;
      const id = this.dragTab;
      this.dragTab = null;
      this.moveTab(id, leafEl.dataset.leaf, index, side);
    });
  }
}

function dropSide(content, e) {
  const r = content.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width;
  const y = (e.clientY - r.top) / r.height;
  if (x < 0.25) return 'left';
  if (x > 0.75) return 'right';
  if (y < 0.25) return 'top';
  if (y > 0.75) return 'bottom';
  return null;
}

function tabTitle(state) {
  if (!state) return t('tabs.newTab');
  if (state.type === 'graph') return t('graph.title');
  if (state.type === 'empty') return t('tabs.newTab');
  return String(state.path ?? '').split('/').pop().replace(/\.md$/, '');
}

/** A pane with nothing open: what to do next. */
function emptyPane(app) {
  const el = document.createElement('div');
  el.className = 'view empty-view';
  el.innerHTML = EmptyView.html();
  el.addEventListener('click', (e) => { const b = e.target.closest('[data-command]'); if (b) app.run(b.dataset.command); });
  return el;
}

class EmptyView {
  constructor(app) {
    this.app = app;
    this.type = 'empty';
    this.el = emptyPane(app);
  }

  static html() {
    const row = (id, glyph, key) => `<button class="empty-action" data-command="${id}">${icon(glyph)}<span>${escapeHtml(t(key))}</span></button>`;
    return `<div class="empty-inner">${icon('note', 'icon huge')}<h2>${escapeHtml(t('empty.title'))}</h2>
      ${row('newNote', 'noteNew', 'action.newNote')}${row('quickSwitcher', 'switcher', 'action.quickSwitcher')}${row('dailyNote', 'daily', 'action.dailyNote')}${row('openGraph', 'graph', 'action.openGraph')}${row('closeTab', 'close', 'action.closeTab')}</div>`;
  }

  title() { return t('tabs.newTab'); }
  icon() { return 'newTab'; }
  state() { return { type: 'empty' }; }
  async load() {}
  focus() {}
  vaultChanged() {}
  settingsChanged() {}
  destroy() { this.el.remove(); }
}
