// The sidebar: the workspace (name and menu), quick links (search, home, inbox, calendar, AI, settings),
// the page tree in sections — Favorites, Shared (pages shared with me), one per teamspace and Private —
// and templates, import and trash. Only pages the current member may see are listed.
// Pages open on click, expand with their caret, and move by dragging: between two pages (reorder),
// onto a page (nest inside it), onto a section header, or onto Favorites.
import { icon } from '../icons.js';
import { escapeHtml } from '../domain/richtext.js';
import { pageIconHtml } from './blocks-render.js';
import { canView, sharedWithMe, unreadCount, visibleTeamspaces } from '../domain/collab.js';

const esc = escapeHtml;
const EXPANDED_KEY = 'myconcept.sidebar.expanded.v1';
const SECTIONS_KEY = 'myconcept.sidebar.sections.v1';

function loadSet(key) {
  try { return new Set(JSON.parse(globalThis.localStorage?.getItem(key) ?? '[]')); } catch { return new Set(); }
}
function storeSet(key, set) {
  try { globalThis.localStorage?.setItem(key, JSON.stringify([...set])); } catch { /* storage blocked */ }
}

export class Sidebar {
  constructor(app, host) {
    this.app = app;
    this.host = host;
    this.expanded = loadSet(EXPANDED_KEY);
    this.collapsed = loadSet(SECTIONS_KEY);
    this.pending = false;
    host.addEventListener('click', (e) => this.onClick(e));
    host.addEventListener('contextmenu', (e) => this.onContext(e));
    host.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    host.addEventListener('dblclick', (e) => { const row = e.target.closest('.sb-page'); if (row && !e.target.closest('button')) this.app.renamePage(row.dataset.page); });
  }

  get ws() { return this.app.ws; }
  get t() { return this.app.t; }

  /** Redraws at the next frame (many changes in a row draw once). */
  update() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => { this.pending = false; this.render(); });
  }

  render() {
    // Folded: a vertical strip with the unfold button, the icon and the title.
    if (!this.app.settings.showLeftPanel && this.app.panelRail && !globalThis.matchMedia?.('(max-width: 900px)').matches) { this.host.innerHTML = this.app.panelRail('left'); return; }
    const ws = this.ws;
    const t = this.t;
    const current = this.app.currentPageId();
    // The open page's ancestors are shown expanded.
    for (const page of ws.path(current).slice(0, -1)) this.expanded.add(page.id);
    const scroll = this.host.querySelector('.sb-scroll')?.scrollTop ?? 0;
    const wsIcon = ws.data.icon ? (/^(file:|https?:|data:)/.test(ws.data.icon) ? `<img src="${esc(ws.fileUrl(ws.data.icon))}" alt="">` : esc(ws.data.icon)) : esc((ws.data.name || 'W').slice(0, 1).toUpperCase());
    const link = (act, glyph, label, extra = '', key = '') => `<button class="sb-link" data-act="${act}" title="${esc(label)}${key ? ` (${key})` : ''}">${icon(glyph)}<span>${esc(label)}</span>${extra}${key ? `<kbd>${esc(key)}</kbd>` : ''}</button>`;
    const visible = (p) => p && !ws.isDeleted(p.id) && canView(ws, p.id);
    const favorites = ws.data.favorites.map((id) => ws.page(id)).filter(visible);
    const unread = unreadCount(ws);
    const shared = sharedWithMe(ws);
    const teamspaces = visibleTeamspaces(ws);
    const trashCount = ws.trash().length;
    this.host.innerHTML = `${this.app.panelHeader ? this.app.panelHeader('left') : ''}
      <div class="sb-top">
        <button class="sb-workspace" data-act="workspace-menu" title="${esc(t('sidebar.workspaceMenu'))}"><span class="sb-ws-icon">${wsIcon}</span><span class="sb-ws-name">${esc(ws.data.name)}</span>${icon('chevronDown')}</button>
        <button class="icon-button" data-act="new-page" title="${esc(t('action.newPage'))} (Ctrl+N)">${icon('newPage')}</button>
      </div>
      <nav class="sb-links">
        ${link('search', 'quickFind', t('action.search'), '', 'Ctrl+P')}
        ${link('home', 'home', t('sidebar.home'))}
        ${link('inbox', 'inbox', t('inbox.title'), unread ? `<span class="sb-count unread">${unread > 99 ? '99+' : unread}</span>` : '', 'Ctrl+Alt+U')}
        ${link('calendar', 'calendarMonth', t('calendar.title'), '', 'Ctrl+Alt+C')}
        ${link('ask-ai', 'aiAsk', t('ai.askWorkspace'))}
        ${link('recent', 'recent', t('sidebar.updates'))}
        ${link('settings', 'gear', t('action.settings'))}
      </nav>
      <div class="sb-scroll">
        ${favorites.length ? this.sectionHtml('favorites', t('sidebar.favorites'), favorites, { favorites: true }) : ''}
        ${shared.length ? this.sectionHtml('shared', t('sidebar.shared'), shared, { shared: true }) : ''}
        ${teamspaces.map((ts) => this.sectionHtml(ts.id, ts.name || t('sidebar.teamspace'), ws.rootPages(ts.id).filter(visible), { teamspace: ts })).join('')}
        <button class="sb-link sb-new-ts" data-act="new-teamspace" title="${esc(t('teamspace.new'))}">${icon('teamspaceAdd')}<span>${esc(t('teamspace.new'))}</span></button>
        ${this.sectionHtml('private', t('sidebar.private'), ws.rootPages('private').filter(visible))}
        <nav class="sb-links bottom">
          ${link('templates', 'templates', t('action.templates'))}
          ${link('import', 'importPage', t('action.import'))}
          ${link('trash', 'trashPage', t('action.trash'), trashCount ? `<span class="sb-count">${trashCount}</span>` : '')}
        </nav>
      </div>
      <div class="sb-foot">
        <button class="sb-new" data-act="new-page">${icon('plus')}<span>${esc(t('action.newPage'))}</span></button>
      </div>`;
    this.host.querySelector('.sb-scroll').scrollTop = scroll;
  }

  sectionHtml(key, title, pages, { favorites = false, shared = false, teamspace = null } = {}) {
    const t = this.t;
    const closed = this.collapsed.has(key);
    const rows = pages.map((page) => this.rowHtml(page, 0, { favorites: favorites || shared, section: key })).join('');
    const tsIcon = teamspace ? `<span class="sb-ts-icon">${esc(teamspace.icon || '🏢')}</span>` : '';
    return `<section class="sb-section ${closed ? 'closed' : ''}${teamspace ? ' teamspace' : ''}" data-section="${key}">
      <div class="sb-section-head" data-act="section" data-section="${key}" title="${esc(teamspace?.description || title)}">${tsIcon}<span>${esc(title)}</span>${teamspace ? `<small class="sb-ts-count">${teamspace.members.length}</small>` : ''}<span class="grow"></span>
        ${teamspace ? `<button class="icon-button tiny" data-act="teamspace-menu" data-section="${key}" title="${esc(t('teamspace.settings'))}">${icon('menu')}</button>` : ''}
        ${favorites || shared ? '' : `<button class="icon-button tiny" data-act="section-add" data-section="${key}" title="${esc(t('sidebar.addPage'))}">${icon('plus')}</button>`}</div>
      ${closed ? '' : `<div class="sb-tree">${rows || (favorites ? '' : `<div class="sb-empty">${esc(t('sidebar.empty'))}</div>`)}</div>`}
    </section>`;
  }

  rowHtml(page, depth, { favorites = false, section = 'private' } = {}) {
    const ws = this.ws;
    const t = this.t;
    const children = page.database && !page.database.inline ? [] : ws.childPages(page.id);
    const key = favorites ? `fav:${page.id}` : page.id;
    const open = this.expanded.has(key);
    const active = this.app.currentPageId() === page.id;
    const caret = `<button class="sb-caret ${open ? 'open' : ''}" data-act="expand" data-key="${key}" tabindex="-1" aria-expanded="${open}" title="${esc(t(open ? 'sidebar.collapsePage' : 'sidebar.expandPage'))}">${icon('caretRight')}</button>`;
    const kids = open ? (children.length ? children.map((child) => this.rowHtml(child, depth + 1, { favorites, section })).join('') : `<div class="sb-none" style="--depth:${depth + 1}">${esc(t(page.database ? 'sidebar.noRows' : 'sidebar.noPages'))}</div>`) : '';
    return `<div class="sb-item" data-page="${page.id}" data-key="${key}">
      <div class="sb-page ${active ? 'active' : ''}" data-page="${page.id}" data-section="${section}" data-favorite="${favorites}" style="--depth:${depth}" title="${esc(ws.title(page.id, t('common.untitled')))}">
        ${caret}${pageIconHtml(page, { ws }, 'sb-icon')}<span class="sb-title">${esc(ws.title(page.id, t('common.untitled')))}</span>
        <span class="sb-actions"><button class="icon-button tiny" data-act="page-menu" data-page="${page.id}" title="${esc(t('sidebar.pageMenu'))}">${icon('menu')}</button>${page.database && !page.database.inline ? '' : `<button class="icon-button tiny" data-act="add-child" data-page="${page.id}" title="${esc(t('sidebar.addChild'))}">${icon('plus')}</button>`}</span>
      </div>${kids}</div>`;
  }

  onClick(e) {
    const target = e.target.closest('[data-act]');
    const row = e.target.closest('.sb-page');
    if (!target && row) { this.app.openPage(row.dataset.page, { newTab: e.ctrlKey || e.metaKey || e.button === 1 }); return; }
    if (!target) return;
    const act = target.dataset.act;
    switch (act) {
      case 'expand': {
        const key = target.dataset.key;
        if (this.expanded.has(key)) this.expanded.delete(key); else this.expanded.add(key);
        storeSet(EXPANDED_KEY, this.expanded);
        this.render();
        break;
      }
      case 'section': if (!e.target.closest('button')) { const key = target.dataset.section; if (this.collapsed.has(key)) this.collapsed.delete(key); else this.collapsed.add(key); storeSet(SECTIONS_KEY, this.collapsed); this.render(); } break;
      case 'section-add': this.app.newPage({ parent: { type: 'workspace', section: target.dataset.section } }); break;
      case 'add-child': {
        const id = target.dataset.page;
        this.expanded.add(id);
        storeSet(EXPANDED_KEY, this.expanded);
        this.app.newPage({ parent: { type: 'page', id } });
        break;
      }
      case 'page-menu': this.app.pageMenu(target.dataset.page, target); break;
      case 'workspace-menu': this.app.workspaceMenu(target); break;
      case 'new-page': this.app.newPage(); break;
      case 'collapse': this.app.run('leftPanel'); break;
      case 'search': this.app.run('search'); break;
      case 'home': this.app.run('startPage'); break;
      case 'recent': this.app.run('recentPages', { anchor: target }); break;
      case 'settings': this.app.run('settings'); break;
      case 'templates': this.app.run('templates'); break;
      case 'inbox': this.app.run('inbox', { anchor: target }); break;
      case 'calendar': this.app.run('calendar'); break;
      case 'ask-ai': this.app.run('askWorkspace', { anchor: target }); break;
      case 'new-teamspace': this.app.run('newTeamspace'); break;
      case 'teamspace-menu': this.app.teamspaceSettings?.(target.dataset.section, target); break;
      case 'import': this.app.run('import'); break;
      case 'trash': this.app.run('trash'); break;
      default: break;
    }
  }

  onContext(e) {
    // Text fields and the folded strip / header: the window's own handler (src/app.js contextMenu).
    if (e.target.closest('input, textarea, [contenteditable="true"], .pane-rail, .pane-head')) return;
    e.preventDefault();
    const at = { x: e.clientX, y: e.clientY };
    const t = this.t;
    const row = e.target.closest('.sb-page');
    if (row) { this.app.pageMenu(row.dataset.page, at); return; }
    const head = e.target.closest('.sb-section-head');
    if (head) {
      const key = head.dataset.section;
      const closed = this.collapsed.has(key);
      const canAdd = Boolean(head.querySelector('[data-act="section-add"]'));
      this.app.menu(at, [
        ...(canAdd ? [{ label: t('sidebar.addPage'), icon: 'newPage', run: () => this.app.newPage({ parent: { type: 'workspace', section: key } }) }] : []),
        { label: t(closed ? 'ctx.expandSection' : 'ctx.collapseSection'), icon: closed ? 'chevronDown' : 'chevronRight', run: () => { if (this.collapsed.has(key)) this.collapsed.delete(key); else this.collapsed.add(key); storeSet(SECTIONS_KEY, this.collapsed); this.render(); } },
        ...(head.querySelector('[data-act="teamspace-menu"]') ? [{ separator: true }, { label: t('teamspace.settings'), icon: 'teamspace', run: () => this.app.teamspaceSettings?.(key, head) }] : []),
      ], { title: head.textContent.trim() || t('sidebar.title'), icon: 'workspace' });
      return;
    }
    const link = e.target.closest('.sb-link[data-act], .sb-workspace');
    if (link) {
      const act = link.dataset.act;
      this.app.menu(at, [
        { label: link.textContent.trim() || link.title, icon: 'openPage', run: () => link.click() },
        { separator: true },
        { label: this.app.t('action.newPage'), icon: 'newPage', run: () => this.app.newPage() },
        ...(act === 'workspace-menu' ? [{ separator: true }, ...this.app.menuItemsOf(['switchWorkspace', 'newWorkspace', 'members', 'settingsDatabase'])] : []),
      ], { title: t('sidebar.title'), icon: 'workspace' });
      return;
    }
    this.app.menu(at, this.app.menuItemsOf(['newPage', 'newDatabase', 'newTeamspace', '-', 'search', 'templates', 'import', 'trash', '-', 'leftPanel']), { title: t('sidebar.title'), icon: 'workspace' });
  }

  // ───────────────────────── drag pages

  onPointerDown(e) {
    const row = e.target.closest('.sb-page');
    if (!row || e.button !== 0 || e.target.closest('button')) return;
    const id = row.dataset.page;
    const fromFavorites = row.dataset.favorite === 'true';
    const startX = e.clientX;
    const startY = e.clientY;
    let dragging = false;
    let ghost = null;
    let drop = null;
    const move = (ev) => {
      if (!dragging && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
      if (!dragging) {
        dragging = true;
        ghost = document.createElement('div');
        ghost.className = 'drag-ghost';
        ghost.textContent = this.ws.title(id, this.t('common.untitled'));
        document.body.append(ghost);
        document.body.classList.add('dragging-pages');
      }
      ghost.style.left = `${ev.clientX + 12}px`;
      ghost.style.top = `${ev.clientY + 8}px`;
      drop = this.dropAt(ev, id, fromFavorites);
      this.showDrop(drop);
    };
    const up = () => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      ghost?.remove();
      document.body.classList.remove('dragging-pages');
      this.showDrop(null);
      if (!dragging) return;
      // The click that follows a drag must not open the page.
      const swallow = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
      this.host.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => this.host.removeEventListener('click', swallow, true), 50);
      if (drop) this.applyDrop(id, drop, fromFavorites);
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  }

  /** Where a dragged page would go: { kind: 'before'|'after'|'inside'|'section'|'favorite', id?, section?, el }. */
  dropAt(ev, id, fromFavorites) {
    const el = document.elementFromPoint(ev.clientX, ev.clientY);
    if (!el || !this.host.contains(el)) return null;
    const head = el.closest('.sb-section-head');
    if (head?.dataset.section === 'shared') return null;
    if (head) return head.dataset.section === 'favorites' ? { kind: 'favorite', index: 0, el: head } : { kind: 'section', section: head.dataset.section, el: head };
    const row = el.closest('.sb-page');
    if (!row) {
      const section = el.closest('.sb-section');
      if (section?.dataset.section === 'shared') return null;
      if (section) return section.dataset.section === 'favorites' ? { kind: 'favorite', index: this.ws.data.favorites.length, el: section } : { kind: 'section', section: section.dataset.section, el: section };
      return null;
    }
    const target = row.dataset.page;
    if (target === id && row.dataset.favorite === String(fromFavorites)) return null;
    const r = row.getBoundingClientRect();
    const y = (ev.clientY - r.top) / r.height;
    if (row.dataset.favorite === 'true') {
      const index = this.ws.data.favorites.indexOf(target);
      return { kind: 'favorite', index: y < 0.5 ? index : index + 1, el: row, edge: y < 0.5 ? 'before' : 'after' };
    }
    if (this.ws.descendants(id).some((p) => p.id === target) || target === id) return null;
    const kind = y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'inside';
    if (kind === 'inside' && this.ws.page(target)?.database && !this.ws.page(target).database.inline) return { kind: y < 0.5 ? 'before' : 'after', id: target, el: row };
    return { kind, id: target, el: row };
  }

  showDrop(drop) {
    for (const el of this.host.querySelectorAll('.drop-before, .drop-after, .drop-inside')) el.classList.remove('drop-before', 'drop-after', 'drop-inside');
    if (!drop?.el) return;
    if (drop.kind === 'inside' || drop.kind === 'section') drop.el.classList.add('drop-inside');
    else if (drop.kind === 'favorite') drop.el.classList.add(drop.edge === 'after' ? 'drop-after' : drop.edge === 'before' ? 'drop-before' : 'drop-inside');
    else drop.el.classList.add(`drop-${drop.kind}`);
  }

  applyDrop(id, drop, fromFavorites) {
    const ws = this.ws;
    if (drop.kind === 'favorite') {
      if (!ws.isFavorite(id)) ws.toggleFavorite(id);
      ws.moveFavorite(id, drop.index > ws.data.favorites.indexOf(id) && fromFavorites ? drop.index - 1 : drop.index);
      return;
    }
    if (fromFavorites && drop.kind !== 'inside') return;
    if (drop.kind === 'section') { ws.movePage(id, { type: 'workspace', section: drop.section }); return; }
    if (drop.kind === 'inside') {
      this.expanded.add(drop.id);
      storeSet(EXPANDED_KEY, this.expanded);
      ws.movePage(id, { type: 'page', id: drop.id });
      return;
    }
    // Before / after a page: same parent as that page.
    const target = ws.page(drop.id);
    const parent = target.parent;
    if (parent.type === 'workspace') {
      const list = ws.data.sections[parent.section ?? 'private'].filter((x) => x !== id);
      const at = list.indexOf(drop.id) + (drop.kind === 'after' ? 1 : 0);
      ws.movePage(id, { type: 'workspace', section: parent.section ?? 'private' }, { index: at });
    } else if (parent.type === 'page') {
      const host = ws.page(parent.id);
      const index = host.blocks.findIndex((b) => b.props?.pageId === drop.id);
      const own = host.blocks.findIndex((b) => b.props?.pageId === id);
      const at = index + (drop.kind === 'after' ? 1 : 0) - (own >= 0 && own < index ? 1 : 0);
      ws.movePage(id, { type: 'page', id: parent.id }, { index: Math.max(0, at) });
    }
  }

  /** Blocks dragged from the editor: the page under the pointer (highlighted while live). */
  dragOver(ev, live) {
    const el = document.elementFromPoint(ev.clientX, ev.clientY);
    const row = el && this.host.contains(el) ? el.closest('.sb-page') : null;
    for (const other of this.host.querySelectorAll('.sb-page.drop-inside')) if (other !== row) other.classList.remove('drop-inside');
    if (live) row?.classList.add('drop-inside');
    else row?.classList.remove('drop-inside');
    const page = row ? this.ws.page(row.dataset.page) : null;
    return page && !(page.database && !page.database.inline) ? page.id : null;
  }
}
