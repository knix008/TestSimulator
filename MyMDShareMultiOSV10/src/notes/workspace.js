// The centre of the window: panes split side by side or one above the other, each with its tabs.
// A tab shows one view (note, canvas, graph, file) and remembers where it was (back / forward).
// Tabs can be pinned (links then open in a new tab), dragged to another pane, or dropped on a
// pane's edge to split it. The whole arrangement is saved per vault and as named workspaces.
//
// A pane's tabs can be stacked (side by side, each with its title on a spine, sliding over one
// another), tabs can be linked (a linked tab follows the file the other one opens), and a tab can move
// to a window of its own (popout.js): each such window holds a pane tree of its own, kept in `windows`
// next to the main window's `root`, and everything below works on the leaves of all of them.
import { escapeHtml } from '../domain/markdown.js';
import { isCanvas, isNote } from '../domain/paths.js';
import { icon } from '../icons.js';
import { t } from '../i18n.js';
import { NoteView } from './noteview.js';
import { CanvasView } from './canvasview.js';
import { GraphView } from './graphview.js';
import { FileView } from './fileview.js';
import { BaseView } from './baseview.js';
import { WebView } from './webview.js';

let counter = 0;
const uid = (prefix) => `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`;
const HISTORY_MAX = 50;

const CLOSED_MAX = 20;
/** The width of a stacked tab's spine (its title turned upright); notes.css --stack-spine. */
export const STACK_SPINE = 34;

const newLeaf = () => ({ kind: 'leaf', id: uid('leaf'), tabs: [], active: null, stacked: false });
const newTab = (state) => ({ id: uid('tab'), state, view: null, history: [state], hIndex: 0, pinned: false, link: null });

export class Workspace {
  constructor(app, host) {
    this.app = app;
    this.host = host;
    this.root = newLeaf();
    this.activeLeafId = this.root.id;
    this.dragTab = null;
    /** Pop-out windows: [{ id, popout (popout.js handle), host, root }]. */
    this.windows = [];
    /** Recently closed tabs, newest last: [{ state, leafId }]. */
    this.closed = [];
  }

  // ───────────────────────── finding things

  roots() { return [this.root, ...this.windows.map((w) => w.root)]; }

  leaves(node = null, out = []) {
    if (!node) { for (const r of this.roots()) this.leaves(r, out); return out; }
    if (node.kind === 'leaf') out.push(node); else for (const c of node.children) this.leaves(c, out);
    return out;
  }

  /** The pop-out window holding a node (a leaf or split), or null for the main window. */
  windowOf(node) {
    let top = node;
    for (let p = this.parentOf(top); p; p = this.parentOf(top)) top = p;
    return this.windows.find((w) => w.root === top) ?? null;
  }

  windowOfTab(tabId) { const leaf = this.leafOfTab(tabId); return leaf ? this.windowOf(leaf) : null; }

  /** Puts `next` where the root `old` was (the main window's or a pop-out window's). */
  replaceRoot(old, next) {
    if (this.root === old) { this.root = next; return; }
    const w = this.windows.find((x) => x.root === old);
    if (w) w.root = next;
  }

  hosts() { return [this.host, ...this.windows.map((w) => w.host)]; }
  find(selector) { for (const h of this.hosts()) { const el = h.querySelector(selector); if (el) return el; } return null; }

  get activeLeaf() { return this.leaves().find((l) => l.id === this.activeLeafId) ?? this.leaves()[0]; }
  get activeTab() { const leaf = this.activeLeaf; return leaf?.tabs.find((tab) => tab.id === leaf.active) ?? null; }
  get activeView() { return this.activeTab?.view ?? null; }
  allTabs() { return this.leaves().flatMap((l) => l.tabs); }
  views() { return this.allTabs().map((tab) => tab.view).filter(Boolean); }
  leafOfTab(tabId) { return this.leaves().find((l) => l.tabs.some((tab) => tab.id === tabId)); }
  parentOf(target, node = null, parent = null) {
    if (!node) { for (const r of this.roots()) { const p = this.parentOf(target, r, null); if (p) return p; } return null; }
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
    if (state.type === 'base' || (state.path && /\.base$/i.test(state.path) && state.type !== 'file')) return new BaseView(this.app, state);
    if (state.type === 'empty') return new EmptyView(this.app);
    if (state.type === 'web') return new WebView(this.app, state);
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
    } else this.replaceState(tab, state);
    leaf.active = tab.id;
    this.activeLeafId = leaf.id;
    const view = await this.ensureView(tab);
    if (leaf.stacked) await this.ensureStack(leaf);
    this.render();
    if (focus) view.focus();
    this.revealStacked(tab.id);
    await this.followLinked(tab, state);
    this.app.activeChanged();
    return view;
  }

  /** A tab shows another state (its old view saved and closed; back goes to the old one). */
  replaceState(tab, state) {
    const was = tab.view?.state?.() ?? tab.state;
    tab.view?.save?.();
    tab.view?.destroy();
    tab.view = null;
    tab.history = tab.history.slice(0, tab.hIndex + 1);
    tab.history[tab.hIndex] = was;
    tab.history.push(state);
    if (tab.history.length > HISTORY_MAX) tab.history.shift();
    tab.hIndex = tab.history.length - 1;
    tab.state = state;
  }

  // ───────────────────────── linked tabs

  /** Links two tabs: from then on each follows the file the other one opens. */
  linkTabs(a, b) {
    const ta = this.allTabs().find((x) => x.id === a);
    const tb = this.allTabs().find((x) => x.id === b);
    if (!ta || !tb || ta === tb) return;
    const group = ta.link ?? tb.link ?? uid('link');
    // Joining two groups: the other group's tabs come along.
    for (const x of this.allTabs()) if (x.link && (x.link === ta.link || x.link === tb.link)) x.link = group;
    ta.link = group;
    tb.link = group;
    this.renderHeaders();
    this.app.layoutChanged?.();
  }

  unlinkTab(tabId) {
    const tab = this.allTabs().find((x) => x.id === tabId);
    if (!tab?.link) return;
    const group = tab.link;
    tab.link = null;
    const rest = this.allTabs().filter((x) => x.link === group);
    if (rest.length === 1) rest[0].link = null;
    this.renderHeaders();
    this.app.layoutChanged?.();
  }

  linkedTabs(tab) { return tab?.link ? this.allTabs().filter((x) => x !== tab && x.link === tab.link) : []; }

  /** The tabs linked with `source` open the file it just opened (each keeps its own kind of view). */
  async followLinked(source, state) {
    if (!state?.path || this.following) return;
    const others = this.linkedTabs(source);
    if (!others.length) return;
    this.following = true;
    try {
      for (const tab of others) {
        if (tab.state?.path === state.path) continue;
        const kind = tab.state?.type;
        const next = kind === 'localgraph' ? { type: 'localgraph', path: state.path }
          : kind === 'note' && state.type === 'note' ? { ...state, mode: tab.view?.mode ?? tab.state.mode, line: undefined }
            : { ...state };
        this.replaceState(tab, next);
        const leaf = this.leafOfTab(tab.id);
        if (leaf?.active === tab.id || leaf?.stacked) await this.ensureView(tab);
      }
      this.render();
    } finally { this.following = false; }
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
    await this.followLinked(tab, tab.state);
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
    this.revealStacked(tabId);
    this.windowOf(leaf)?.popout.window.focus();
    this.app.activeChanged();
  }

  /** The n-th tab (1…8) of the active pane, or its last tab (9). */
  goToTab(n) {
    const leaf = this.activeLeaf;
    const tab = n >= 9 ? leaf?.tabs[leaf.tabs.length - 1] : leaf?.tabs[n - 1];
    if (tab) this.activate(tab.id);
  }

  focusLeaf(leafId) {
    if (this.activeLeafId === leafId) return;
    this.activeLeafId = leafId;
    this.renderHeaders();
    this.app.activeChanged();
  }

  /** The previous (-1) or next (1) tab of the active pane, without wrapping round; brought into sight. */
  step(direction) {
    const leaf = this.activeLeaf;
    if (!leaf) return;
    const at = leaf.tabs.findIndex((x) => x.id === leaf.active);
    const next = leaf.tabs[at + direction];
    if (!next) return;
    this.activate(next.id).then(() => this.find(`[data-tab="${next.id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  }

  /** Closes a pane of a split (its tabs are saved and closed); the other panes take its room. */
  closeLeaf(leafId = this.activeLeafId) {
    if (this.leaves().length < 2) return false;
    const leaf = this.leaves().find((l) => l.id === leafId);
    if (!leaf) return false;
    for (const x of leaf.tabs) { x.view?.save?.(); x.view?.destroy(); }
    leaf.tabs = [];
    this.removeLeaf(leaf);
    this.render();
    this.app.activeChanged();
    return true;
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
    const last = tab.view?.state?.() ?? tab.state;
    if (last && last.type !== 'empty') { this.closed.push({ state: last, leafId: leaf.id }); if (this.closed.length > CLOSED_MAX) this.closed.shift(); }
    await tab.view?.save?.();
    tab.view?.destroy();
    if (tab.link) { const rest = this.allTabs().filter((x) => x.link === tab.link); if (rest.length === 1) rest[0].link = null; tab.link = null; }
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

  /** Closes the tabs to the right of a tab (pinned ones stay). */
  async closeRight(tabId) {
    const leaf = this.leafOfTab(tabId);
    if (!leaf) return;
    const at = leaf.tabs.findIndex((x) => x.id === tabId);
    for (const tab of leaf.tabs.slice(at + 1)) if (!tab.pinned) await this.close(tab.id);
  }

  /** Opens the tab closed last again (in its pane when that is still there). */
  async reopenClosed() {
    const entry = this.closed.pop();
    if (!entry) return null;
    if (entry.state.path && !this.app.session?.exists(entry.state.path)) return this.reopenClosed();
    if (this.leaves().some((l) => l.id === entry.leafId)) this.activeLeafId = entry.leafId;
    return this.open(entry.state, { where: 'tab' });
  }

  async closeAll() {
    for (const tab of this.allTabs()) { await tab.view?.save?.(); tab.view?.destroy(); }
    for (const w of [...this.windows]) { w.root = newLeaf(); this.closeWindow(w); }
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
    for (const entry of this.closed) if (entry.state?.path && map.has(entry.state.path)) entry.state.path = map.get(entry.state.path);
    this.renderHeaders();
  }

  // ───────────────────────── stacked tabs

  /** Stacks a pane's tabs side by side (or lays them on one another again). */
  async toggleStack(leafId = this.activeLeafId) {
    const leaf = this.leaves().find((l) => l.id === leafId);
    if (!leaf) return;
    leaf.stacked = !leaf.stacked;
    if (leaf.stacked) await this.ensureStack(leaf);
    this.render();
    this.revealStacked(leaf.active);
    this.app.activeChanged();
    this.app.layoutChanged?.();
  }

  async ensureStack(leaf) { for (const tab of leaf.tabs) await this.ensureView(tab); }

  /** Slides a stacked pane's tab into sight. */
  revealStacked(tabId) {
    const pane = this.find(`[data-stack-tab="${tabId}"]`);
    const strip = pane?.parentElement;
    if (!pane || !strip) return;
    const k = [...strip.children].indexOf(pane);
    const n = strip.children.length;
    // Where the pane lies unstuck (a sticky pane's offsetLeft is where it is stuck): every pane is one width.
    const width = pane.offsetWidth;
    const at = k * width;
    const left = at - k * STACK_SPINE;
    const right = at + width - strip.clientWidth + (n - 1 - k) * STACK_SPINE;
    if (strip.scrollLeft > left) strip.scrollLeft = left;
    else if (strip.scrollLeft < right) strip.scrollLeft = right;
  }

  // ───────────────────────── pop-out windows

  /**
   * Moves a tab to a window of its own (copy: a new tab with the same file goes there, the tab stays).
   * Returns the view, or null when no window could be opened.
   */
  async popOut(tabId = this.activeTab?.id, { copy = false, rect = null } = {}) {
    const tab = this.allTabs().find((x) => x.id === tabId);
    if (!tab) return null;
    const from = this.leafOfTab(tabId);
    const state = tab.view?.state?.() ?? tab.state;
    const record = this.openWindow(rect, tab.view?.title?.() ?? tabTitle(state));
    if (!record) return null;
    const leaf = record.root;
    let moved = tab;
    if (copy) moved = newTab({ ...state });
    else {
      from.tabs.splice(from.tabs.indexOf(tab), 1);
      if (from.active === tab.id) from.active = from.tabs[0]?.id ?? null;
      if (!from.tabs.length && this.leaves().length > 1 && from !== this.root) this.removeLeaf(from);
    }
    leaf.tabs.push(moved);
    leaf.active = moved.id;
    this.activeLeafId = leaf.id;
    const view = await this.ensureView(moved);
    const back = from.tabs.find((x) => x.id === from.active);
    if (back) await this.ensureView(back);
    this.render();
    view.focus();
    this.app.activeChanged();
    this.app.layoutChanged?.();
    return view;
  }

  /** Opens an empty pop-out window and adds it to the workspace; null when it could not open. */
  openWindow(rect, title = '') {
    const record = { id: uid('win'), popout: null, host: null, root: newLeaf() };
    const popout = this.app.openWindow?.({
      title,
      ...(rect ?? { width: Math.min(1000, screen.availWidth - 80), height: Math.min(760, screen.availHeight - 80) }),
      onClose: () => this.windowClosed(record),
      onFocus: () => { const leaf = this.leaves(record.root).find((l) => l.id === this.activeLeafId) ?? this.leaves(record.root)[0]; if (leaf) this.focusLeaf(leaf.id); },
    });
    if (!popout) return null;
    record.popout = popout;
    record.host = popout.host;
    this.windows.push(record);
    this.bind(record.host);
    return record;
  }

  /** The window went away (closed by the user or the system): its tabs are saved and closed. */
  windowClosed(record) {
    const at = this.windows.indexOf(record);
    if (at < 0) return;
    this.windows.splice(at, 1);
    for (const tab of this.leaves(record.root).flatMap((l) => l.tabs)) {
      const last = tab.view?.state?.() ?? tab.state;
      if (last && last.type !== 'empty') this.closed.push({ state: last, leafId: null });
      tab.view?.save?.();
      tab.view?.destroy();
    }
    while (this.closed.length > CLOSED_MAX) this.closed.shift();
    if (!this.leaves().some((l) => l.id === this.activeLeafId)) this.activeLeafId = this.leaves()[0].id;
    this.render();
    this.app.activeChanged();
    this.app.layoutChanged?.();
  }

  closeWindow(record) { record.popout?.close(); this.windowClosed(record); }

  /** Moves every tab of a pop-out window back into the main window's active pane, and closes it. */
  async mergeWindow(record) {
    const target = this.leaves(this.root).find((l) => l.id === this.activeLeafId) ?? this.leaves(this.root)[0];
    for (const leaf of this.leaves(record.root)) { target.tabs.push(...leaf.tabs); leaf.tabs = []; }
    target.active = target.tabs[target.tabs.length - 1]?.id ?? target.active;
    this.activeLeafId = target.id;
    record.popout?.close();
    this.windows.splice(this.windows.indexOf(record), 1);
    const tab = target.tabs.find((x) => x.id === target.active);
    if (tab) await this.ensureView(tab);
    this.render();
    this.app.activeChanged();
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
      if (parent) parent.children[parent.children.indexOf(leaf)] = node; else this.replaceRoot(leaf, node);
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
    if (!parent) {
      // The only pane of a pop-out window: the window closes.
      const w = this.windows.find((x) => x.root === leaf);
      if (w) { w.popout?.close(); this.windows.splice(this.windows.indexOf(w), 1); if (this.activeLeafId === leaf.id) this.activeLeafId = this.leaves()[0].id; }
      return;
    }
    const at = parent.children.indexOf(leaf);
    parent.children.splice(at, 1);
    parent.sizes.splice(at, 1);
    const total = parent.sizes.reduce((a, b) => a + b, 0) || 1;
    parent.sizes = parent.sizes.map((s) => s / total);
    if (parent.children.length === 1) {
      const only = parent.children[0];
      const grand = this.parentOf(parent);
      if (grand) grand.children[grand.children.indexOf(parent)] = only; else this.replaceRoot(parent, only);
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
    if (!from.tabs.length && from !== to && this.leaves().length > 1 && from !== this.root) this.removeLeaf(from);
    if (to.stacked) await this.ensureStack(to);
    const back = from.tabs.find((x) => x.id === from.active);
    if (back) await this.ensureView(back);
    this.render();
    this.app.activeChanged();
  }

  // ───────────────────────── drawing

  render() {
    const shown = new Set();
    // A stacked pane keeps where it was slid to.
    const slid = new Map([...this.hosts()].flatMap((h) => [...h.querySelectorAll('[data-stack-leaf]')].map((s) => [s.dataset.stackLeaf, s.scrollLeft])));
    const build = (node) => {
      if (node.kind === 'leaf') {
        const el = document.createElement('div');
        el.className = `ws-leaf${node.id === this.activeLeafId ? ' is-active' : ''}${node.stacked ? ' is-stacked' : ''}`;
        el.dataset.leaf = node.id;
        el.innerHTML = `<div class="ws-tabs"></div><div class="ws-content"><div class="ws-drop" hidden></div></div>`;
        const tab = node.tabs.find((x) => x.id === node.active);
        const content = el.querySelector('.ws-content');
        if (node.stacked && node.tabs.length) content.prepend(this.stackEl(node, shown));
        else if (tab?.view) { content.prepend(tab.view.el); shown.add(tab.view); } else if (!tab) {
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
    this.host.replaceChildren(build(this.root));
    for (const w of this.windows) w.host.replaceChildren(build(w.root));
    for (const view of this.views()) if (!shown.has(view)) view.el.remove();
    // A view now in another window (moved to or from a pop-out window) sets itself up for it.
    for (const view of shown) {
      if ((view.homeDoc ?? document) !== view.el.ownerDocument) { view.homeDoc = view.el.ownerDocument; view.adopted?.(); }
    }
    for (const [id, left] of slid) { const s = this.find(`[data-stack-leaf="${id}"]`); if (s) s.scrollLeft = left; }
    this.renderHeaders();
  }

  /** A stacked pane: every tab side by side, each with its title upright on a spine. */
  stackEl(leaf, shown) {
    const strip = document.createElement('div');
    strip.className = 'ws-stack';
    strip.dataset.stackLeaf = leaf.id;
    const n = leaf.tabs.length;
    leaf.tabs.forEach((tab, k) => {
      const pane = document.createElement('div');
      pane.className = `ws-stack-pane${tab.id === leaf.active ? ' active' : ''}`;
      pane.dataset.stackTab = tab.id;
      pane.style.left = `${k * STACK_SPINE}px`;
      pane.style.right = `calc(${(n - k) * STACK_SPINE}px - var(--stack-width))`;
      const name = tab.view?.title() ?? tabTitle(tab.state);
      pane.innerHTML = `<div class="ws-stack-spine" data-stack-spine="${tab.id}" title="${escapeHtml(tab.state?.path ?? name)}">${icon(tab.view?.icon() ?? 'note', 'icon small')}<span class="ws-stack-name">${escapeHtml(name)}</span><button class="ws-stack-close" data-tab-close="${tab.id}" title="${escapeHtml(t('tabs.close'))}" aria-label="${escapeHtml(t('tabs.close'))}">${icon('close', 'icon tiny')}</button></div><div class="ws-stack-body"></div>`;
      const body = pane.querySelector('.ws-stack-body');
      if (tab.view) { body.append(tab.view.el); shown.add(tab.view); } else this.ensureView(tab).then(() => this.render());
      strip.append(pane);
    });
    return strip;
  }

  renderHeaders() {
    for (const leaf of this.leaves()) {
      const el = this.find(`[data-leaf="${leaf.id}"]`);
      if (!el) continue;
      el.classList.toggle('is-active', leaf.id === this.activeLeafId);
      el.querySelector('.ws-tabs').innerHTML = this.tabsHtml(leaf);
      for (const pane of el.querySelectorAll('[data-stack-tab]')) pane.classList.toggle('active', pane.dataset.stackTab === leaf.active);
    }
    // A pop-out window is named after its active tab.
    for (const w of this.windows) {
      const leaf = this.leaves(w.root).find((l) => l.id === this.activeLeafId) ?? this.leaves(w.root)[0];
      const tab = leaf?.tabs.find((x) => x.id === leaf.active);
      w.popout?.setTitle(`${tab?.view?.title?.() ?? tabTitle(tab?.state)} - MyMDShare`);
    }
  }

  tabsHtml(leaf) {
    const tabs = leaf.tabs.map((tab) => {
      const view = tab.view;
      const name = view?.title() ?? tabTitle(tab.state);
      const glyph = view?.icon() ?? 'note';
      const dirty = view?.dirty ? ' is-dirty' : '';
      const linked = tab.link ? `<span class="tab-link" title="${escapeHtml(t('tabs.linked'))}">${icon('link', 'icon tiny')}</span>` : '';
      return `<div class="tab${tab.id === leaf.active ? ' active' : ''}${tab.pinned ? ' pinned' : ''}${tab.link ? ' is-linked' : ''}${dirty}" role="tab" draggable="true" aria-selected="${tab.id === leaf.active}" data-tab="${tab.id}" title="${escapeHtml(tab.state?.path ?? name)}">${tab.state?.path && this.app.itemIconHtml ? this.app.itemIconHtml(tab.state.path, glyph) : icon(glyph)}<span class="tab-name">${escapeHtml(name)}</span>${linked}${tab.pinned ? `<button class="tab-pin" data-tab-pin="${tab.id}" title="${escapeHtml(t('tabs.unpin'))}">${icon('pin', 'icon tiny')}</button>` : `<button class="tab-close" data-tab-close="${tab.id}" title="${escapeHtml(t('tabs.close'))}" aria-label="${escapeHtml(t('tabs.close'))}">${icon('close', 'icon tiny')}</button>`}</div>`;
    }).join('');
    // < >: the previous and next tab of this pane; + a new tab; the last button closes the pane (when split).
    const at = leaf.tabs.findIndex((x) => x.id === leaf.active);
    const step = (dir, glyph, key) => `<button class="tab-scroll" data-tab-step="${dir}" data-leaf-id="${leaf.id}" title="${escapeHtml(t(key))}" aria-label="${escapeHtml(t(key))}"${(dir < 0 ? at <= 0 : at < 0 || at >= leaf.tabs.length - 1) ? ' disabled' : ''}>${icon(glyph)}</button>`;
    return `<div class="tab-strip"><div class="tab-list" role="tablist" data-tab-list="${leaf.id}">${tabs}</div></div>
      <span class="tab-tools">${this.viewActionsHtml(leaf)}${step(-1, 'chevronLeft', 'action.prevTab')}${step(1, 'chevronRight', 'action.nextTab')}
      <button class="tab-add" data-tab-new="${leaf.id}" title="${escapeHtml(t('tabs.new'))}" aria-label="${escapeHtml(t('tabs.new'))}">${icon('plus')}</button>
      ${this.leaves().length > 1 ? `<button class="tab-add tab-pane-close" data-leaf-close="${leaf.id}" title="${escapeHtml(t('tabs.closePane'))}" aria-label="${escapeHtml(t('tabs.closePane'))}">${icon('closePane')}</button>` : ''}</span>`;
  }

  /** The active view's own buttons at the right end of the tab row: reading / editing, source mode, more. */
  viewActionsHtml(leaf) {
    const tab = leaf.tabs.find((x) => x.id === leaf.active);
    if (!tab) return '';
    const view = tab.view;
    const button = (id, glyph, key, { active = false, disabled = false } = {}) => `<button class="tab-add view-act${active ? ' active' : ''}" data-view-action="${id}" data-leaf-id="${leaf.id}" title="${escapeHtml(this.app.commandTip?.(id) ?? t(key))}" aria-label="${escapeHtml(t(key))}" ${disabled ? 'disabled' : ''}>${icon(glyph)}</button>`;
    let actions = '';
    if (view?.type === 'note') {
      actions = button('toggleReading', view.mode === 'reading' ? 'edit' : 'readingView', view.mode === 'reading' ? 'action.editMode' : 'action.readingView')
        + button('toggleSource', 'sourceMode', 'action.sourceMode', { active: view.mode === 'source', disabled: view.mode === 'reading' });
    }
    return `${actions}${button('viewMenu', 'more', 'action.moreOptions')}<span class="tab-tools-sep" aria-hidden="true"></span>`;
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
    const win = el.ownerDocument.defaultView ?? window;
    const up = () => { win.removeEventListener('pointermove', move); win.removeEventListener('pointerup', up); this.app.layoutChanged?.(); };
    win.addEventListener('pointermove', move);
    win.addEventListener('pointerup', up);
  }

  // ───────────────────────── saving and restoring

  toJSON() {
    const save = (node) => (node.kind === 'leaf'
      ? { kind: 'leaf', active: node.tabs.findIndex((x) => x.id === node.active), stacked: node.stacked || undefined, tabs: node.tabs.map((tab) => ({ state: tab.view?.state() ?? tab.state, pinned: tab.pinned, link: tab.link ?? undefined })) }
      : { kind: 'split', dir: node.dir, sizes: node.sizes, children: node.children.map(save) });
    const leaves = this.leaves(this.root);
    const windows = this.windows.map((w) => {
      const win = w.popout?.window;
      const rect = win && !win.closed ? { left: win.screenX, top: win.screenY, width: win.outerWidth, height: win.outerHeight } : null;
      return { root: save(w.root), rect };
    });
    return { root: save(this.root), activeLeaf: Math.max(0, leaves.indexOf(this.activeLeaf)), ...(windows.length ? { windows } : {}) };
  }

  async restore(data) {
    for (const view of this.views()) view.destroy();
    for (const w of [...this.windows]) { w.popout?.close(); }
    this.windows = [];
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
        tab.link = typeof saved.link === 'string' ? saved.link : null;
        leaf.tabs.push(tab);
      }
      leaf.stacked = Boolean(node?.stacked);
      leaf.active = leaf.tabs[Math.max(0, Math.min(node?.active ?? 0, leaf.tabs.length - 1))]?.id ?? null;
      return leaf;
    };
    this.root = load(data?.root);
    const leaves = this.leaves(this.root);
    this.activeLeafId = (leaves[data?.activeLeaf] ?? leaves[0]).id;
    // Pop-out windows open again where they were; where windows cannot open (a browser blocking them),
    // their tabs come into the main window.
    for (const saved of Array.isArray(data?.windows) ? data.windows : []) {
      const tree = load(saved?.root);
      if (!this.leaves(tree).some((l) => l.tabs.length)) continue;
      const rect = saved.rect && [saved.rect.width, saved.rect.height].every((v) => Number.isFinite(v) && v > 200) ? saved.rect : null;
      const record = this.app.restoreWindows === false ? null : this.openWindow(rect);
      if (record) record.root = tree;
      else { const main = this.leaves(this.root)[0]; for (const l of this.leaves(tree)) main.tabs.push(...l.tabs); main.active ??= main.tabs[0]?.id ?? null; }
    }
    // A link whose other tab is gone is dropped.
    const groups = new Map();
    for (const tab of this.allTabs()) if (tab.link) groups.set(tab.link, (groups.get(tab.link) ?? 0) + 1);
    for (const tab of this.allTabs()) if (tab.link && groups.get(tab.link) < 2) tab.link = null;
    for (const leaf of this.leaves()) {
      if (leaf.stacked) await this.ensureStack(leaf);
      const tab = leaf.tabs.find((x) => x.id === leaf.active);
      if (tab) await this.ensureView(tab);
    }
    this.render();
    this.app.activeChanged();
  }

  // ───────────────────────── events (bound by the app for the main window, here for each pop-out window)

  bind(host = this.host) {
    host.addEventListener('pointerdown', (e) => {
      const leafEl = e.target.closest('[data-leaf]');
      if (leafEl && !e.target.closest('.ws-tabs')) this.focusLeaf(leafEl.dataset.leaf);
      // Inside a stacked pane: its tab becomes the active one.
      const pane = e.target.closest('[data-stack-tab]');
      if (pane && !e.target.closest('[data-tab-close]')) {
        const leaf = this.leafOfTab(pane.dataset.stackTab);
        if (leaf && leaf.active !== pane.dataset.stackTab) { leaf.active = pane.dataset.stackTab; this.renderHeaders(); this.app.activeChanged(); }
      }
    }, true);
    host.addEventListener('click', (e) => {
      const close = e.target.closest('[data-tab-close]');
      if (close) { e.stopPropagation(); this.close(close.dataset.tabClose); return; }
      const pin = e.target.closest('[data-tab-pin]');
      if (pin) { e.stopPropagation(); this.togglePin(pin.dataset.tabPin); return; }
      const tab = e.target.closest('[data-tab]');
      if (tab) { this.activate(tab.dataset.tab); return; }
      const spine = e.target.closest('[data-stack-spine]');
      if (spine) { this.activate(spine.dataset.stackSpine); return; }
      const add = e.target.closest('[data-tab-new]');
      if (add) { this.activeLeafId = add.dataset.tabNew; this.open({ type: 'empty' }, { where: 'tab' }); return; }
      const leafClose = e.target.closest('[data-leaf-close]');
      if (leafClose) { this.closeLeaf(leafClose.dataset.leafClose); return; }
      const stepper = e.target.closest('[data-tab-step]');
      if (stepper && !stepper.disabled) { this.activeLeafId = stepper.dataset.leafId; this.step(Number(stepper.dataset.tabStep)); return; }
      const action = e.target.closest('[data-view-action]');
      if (action && !action.disabled) { this.activeLeafId = action.dataset.leafId; this.app.viewAction(action.dataset.viewAction, action); }
    });
    host.addEventListener('auxclick', (e) => { const tab = e.target.closest('[data-tab]'); if (tab && e.button === 1) { e.preventDefault(); this.close(tab.dataset.tab); } });
    host.addEventListener('contextmenu', (e) => {
      const tab = e.target.closest('[data-tab], [data-stack-spine]');
      if (tab) { e.preventDefault(); e.stopPropagation(); this.app.contextMenu(e, 'tab', { tabId: tab.dataset.tab ?? tab.dataset.stackSpine }); }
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
    host.addEventListener('dragend', (e) => {
      const id = this.dragTab;
      this.dragTab = null;
      for (const h of this.hosts()) for (const z of h.querySelectorAll('.ws-drop')) z.hidden = true;
      // A tab dropped outside every window of the program moves to a window of its own there.
      const view = e.view ?? window;
      const outside = e.clientX < 0 || e.clientY < 0 || e.clientX > view.innerWidth || e.clientY > view.innerHeight;
      if (id && outside && e.dataTransfer?.dropEffect === 'none' && this.app.canPopOut?.()) {
        const width = 900;
        const height = 680;
        this.popOut(id, { rect: { left: e.screenX - 120, top: e.screenY - 20, width, height } });
      }
    });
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
  if (state.type === 'web') { try { return new URL(state.url).hostname; } catch { return t('web.title'); } }
  return String(state.path ?? '').split('/').pop().replace(/\.(md|base)$/, '');
}

/** A pane with nothing open: what to do next. */
function emptyPane(app) {
  const el = document.createElement('div');
  el.className = 'view empty-view';
  el.innerHTML = EmptyView.html();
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
