// The left panel: a rail of sections — Collections (tree of folders, requests and saved
// examples, drag and drop to move), Environments (globals and environments, the active one marked), History (by day),
// APIs (definitions), Mock servers, Monitors, Captures — and the list of the chosen one with a filter and "+".
import { icon } from '../icons.js';
import { t, locale } from '../i18n.js';
import { isFolder, isRequest, protocolOf } from '../workspace/model.js';
import { methodClass } from '../views/request.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const SIDEBAR_SECTIONS = [['collections', 'collection'], ['environments', 'environment'], ['history', 'history'], ['apis', 'api'], ['mocks', 'mock'], ['monitors', 'monitor'], ['flows', 'flow'], ['captures', 'capture']];
const PROTOCOL_BADGE = { graphql: 'GQL', websocket: 'WS', socketio: 'SIO', sse: 'SSE', mqtt: 'MQTT', grpc: 'gRPC' };

export function methodBadge(item) {
  const p = protocolOf(item);
  if (p !== 'http' && p !== 'graphql') return `<span class="mbadge proto p-${p}">${PROTOCOL_BADGE[p]}</span>`;
  const m = item.request?.method ?? 'GET';
  return `<span class="mbadge ${methodClass(m)} ${p === 'graphql' ? 'm-gql' : ''}">${esc(p === 'graphql' ? 'GQL' : m.length > 6 ? m.slice(0, 5) : m)}</span>`;
}

export function createSidebar(app) {
  const ws = () => app.workspace.state;
  const open = () => new Set(app.settings().sidebarOpen ?? []);
  const isOpen = (id) => open().has(id);
  const toggleOpen = (id, on) => { const s = open(); if (on ?? !s.has(id)) s.add(id); else s.delete(id); app.updateSettings({ sidebarOpen: [...s].slice(-2000) }, { quiet: true }); };
  let filter = '';
  let dragging = null;

  const match = (text) => !filter || String(text ?? '').toLowerCase().includes(filter.toLowerCase());
  const itemMatches = (item) => match(item.name) || (isRequest(item) && match(item.request?.url?.raw ?? item.request?.url)) || (isFolder(item) && (item.item ?? []).some(itemMatches));

  function treeRows(colId, node, depth) {
    return (node.item ?? []).filter(itemMatches).map((item) => {
      const active = app.activeRef() === item.id;
      const pad = `style="--depth:${depth}"`;
      if (isFolder(item)) {
        const expanded = isOpen(item.id) || Boolean(filter);
        return `<div class="tree-row folder ${active ? 'active' : ''}" ${pad} data-node="${item.id}" data-col="${colId}" data-kind="folder" draggable="true" title="${esc(item.name)}">
          <button class="tree-caret" data-toggle="${item.id}">${icon(expanded ? 'chevronDown' : 'chevronRight')}</button>${icon(expanded ? 'folderOpen' : 'folder')}<span class="tree-name">${esc(item.name)}</span>
          <button class="icon-button tree-more" data-node-menu="${item.id}" title="${esc(t('common.more'))}">${icon('more')}</button></div>${expanded ? treeRows(colId, item, depth + 1) : ''}`;
      }
      const examples = item.response ?? [];
      const expanded = isOpen(item.id);
      return `<div class="tree-row request ${active ? 'active' : ''} ${app.isDirtyRef(item.id) ? 'dirty' : ''}" ${pad} data-node="${item.id}" data-col="${colId}" data-kind="request" draggable="true" title="${esc(`${item.request?.method ?? ''} ${item.request?.url?.raw ?? ''}`)}">
          <button class="tree-caret ${examples.length ? '' : 'none'}" ${examples.length ? `data-toggle="${item.id}"` : 'tabindex="-1"'}>${examples.length ? icon(expanded ? 'chevronDown' : 'chevronRight') : ''}</button>${methodBadge(item)}<span class="tree-name">${esc(item.name)}</span>
          <button class="icon-button tree-more" data-node-menu="${item.id}" title="${esc(t('common.more'))}">${icon('more')}</button></div>
        ${expanded ? examples.map((ex) => `<div class="tree-row example ${app.activeRef() === ex.id ? 'active' : ''}" style="--depth:${depth + 1}" data-example="${ex.id}" data-node="${item.id}" data-col="${colId}" title="${esc(ex.name)}"><span class="tree-caret none"></span>${icon('example')}<span class="tree-name">${esc(ex.name)}</span><span class="mini-status s${String(ex.code ?? '')[0]}">${esc(ex.code ?? '')}</span><button class="icon-button tree-more" data-example-menu="${ex.id}" data-node="${item.id}">${icon('more')}</button></div>`).join('') : ''}`;
    }).join('');
  }

  function collectionsHtml() {
    const cols = ws().collections.filter((c) => match(c.info.name) || (c.item ?? []).some(itemMatches));
    if (!ws().collections.length) return emptyHtml('collections', 'collection', 'newCollection');
    return cols.map((c) => {
      const id = c.info._postman_id;
      const expanded = isOpen(id) || Boolean(filter);
      const fav = (app.settings().favoriteCollections ?? []).includes(id);
      return `<div class="tree-row collection ${app.activeRef() === id ? 'active' : ''}" style="--depth:0" data-node="${id}" data-col="${id}" data-kind="collection" draggable="true" title="${esc(c.info.name)}">
        <button class="tree-caret" data-toggle="${id}">${icon(expanded ? 'chevronDown' : 'chevronRight')}</button>${icon('collection')}<span class="tree-name">${esc(c.info.name)}</span>${fav ? icon('star', 'icon tiny fav') : ''}
        <button class="icon-button tree-more" data-col-run="${id}" title="${esc(t('col.run'))}">${icon('run')}</button><button class="icon-button tree-more" data-node-menu="${id}" title="${esc(t('common.more'))}">${icon('more')}</button></div>
        ${expanded ? (c.item?.length ? treeRows(id, c, 1) : `<div class="tree-empty" style="--depth:1">${esc(t('col.empty'))} <button class="link" data-add-request="${id}">${esc(t('col.addRequest'))}</button></div>`) : ''}`;
    }).join('') || `<div class="tree-empty">${esc(t('sidebar.noMatch'))}</div>`;
  }

  function environmentsHtml() {
    const active = ws().meta.activeEnvironment;
    const globals = `<div class="list-row ${app.activeRef() === 'globals' ? 'active' : ''}" data-open-env="globals">${icon('globals')}<span class="tree-name">${esc(t('env.globals'))}</span><small class="muted">${ws().globals.values.length}</small></div>`;
    const vault = `<div class="list-row" data-open-vault>${icon('vault')}<span class="tree-name">${esc(t('vault.title'))}</span><small class="muted">${esc(ws().vaultOpen ? t('vault.unlocked') : app.workspace.vaultIsSet() ? t('vault.locked') : t('vault.empty'))}</small></div>`;
    const envs = ws().environments.filter((e) => match(e.name)).map((e) => `<div class="list-row env-row ${app.activeRef() === e.id ? 'active' : ''}" data-open-env="${e.id}" title="${esc(e.name)}">
      <button class="icon-button env-check ${active === e.id ? 'on' : ''}" data-env-activate="${e.id}" title="${esc(t(active === e.id ? 'env.deactivate' : 'env.activate'))}">${icon(active === e.id ? 'checkCircle' : 'circle')}</button>
      ${e.color ? `<span class="env-color" style="background:${esc(e.color)}"></span>` : ''}<span class="tree-name">${esc(e.name)}</span><small class="muted">${e.values.length}</small>
      <button class="icon-button tree-more" data-env-menu="${e.id}">${icon('more')}</button></div>`).join('');
    return globals + vault + `<div class="list-sep"></div>` + (envs || (ws().environments.length ? `<div class="tree-empty">${esc(t('sidebar.noMatch'))}</div>` : emptyHtml('environments', 'environment', 'newEnvironment')));
  }

  function historyHtml() {
    const list = ws().history.filter((h) => match(h.item?.name) || match(h.url) || match(h.method));
    if (!ws().history.length) return `<div class="empty-side">${icon('history')}<b>${esc(t('history.empty'))}</b><span>${esc(t('history.emptyHint'))}</span></div>`;
    const days = new Map();
    for (const h of list.slice(0, 600)) { const day = new Date(h.at).toDateString(); if (!days.has(day)) days.set(day, []); days.get(day).push(h); }
    const today = new Date().toDateString();
    const yesterday = new Date(Date.now() - 864e5).toDateString();
    return [...days].map(([day, rows]) => {
      const expanded = !isOpen(`hist:${day}`);
      const label = day === today ? t('history.today') : day === yesterday ? t('history.yesterday') : new Date(rows[0].at).toLocaleDateString(locale());
      return `<div class="tree-row day" data-toggle-day="${esc(day)}"><button class="tree-caret">${icon(expanded ? 'chevronDown' : 'chevronRight')}</button>${icon('calendar')}<span class="tree-name">${esc(label)}</span><small class="muted">${rows.length}</small></div>
        ${expanded ? rows.map((h) => `<div class="tree-row history ${app.activeRef() === h.id ? 'active' : ''}" style="--depth:1" data-history="${h.id}" title="${esc(`${h.method} ${h.url}\n${new Date(h.at).toLocaleString(locale())}`)}">${h.item ? methodBadge(h.item) : ''}<span class="tree-name">${esc(h.url || h.item?.name)}</span>${h.status ? `<span class="mini-status s${String(h.status)[0]}">${h.status}</span>` : h.error ? `<span class="mini-status s5">ERR</span>` : ''}<button class="icon-button tree-more" data-history-menu="${h.id}">${icon('more')}</button></div>`).join('') : ''}`;
    }).join('');
  }

  const simpleList = (items, kind, glyph, extra) => items.filter((x) => match(x.name)).map((x) => `<div class="list-row ${app.activeRef() === x.id ? 'active' : ''}" data-open-${kind}="${x.id}" title="${esc(x.name)}">${icon(glyph)}<span class="tree-name">${esc(x.name)}</span>${extra(x)}<button class="icon-button tree-more" data-${kind}-menu="${x.id}">${icon('more')}</button></div>`).join('');
  const emptyHtml = (section, glyph, command) => `<div class="empty-side">${icon(glyph)}<b>${esc(t(`sidebar.${section}Empty`))}</b><span>${esc(t(`sidebar.${section}Hint`))}</span><button class="button small primary" data-command="${command}">${icon('plus')}<span>${esc(t(`sidebar.${section}New`))}</span></button></div>`;

  function sectionHtml(section) {
    switch (section) {
      case 'collections': return collectionsHtml();
      case 'environments': return environmentsHtml();
      case 'history': return historyHtml();
      case 'apis': return ws().apis.length ? simpleList(ws().apis, 'api', 'api', (a) => `<small class="muted">${esc(a.format ?? '')}</small>`) : emptyHtml('apis', 'api', 'newApi');
      case 'mocks': return ws().mocks.length ? simpleList(ws().mocks, 'mock', 'mock', (m) => `<span class="dot-status ${m.running ? 'on' : ''}" title="${esc(m.running ? m.url : t('mock.stopped'))}"></span>`) : emptyHtml('mocks', 'mock', 'newMock');
      case 'monitors': return ws().monitors.length ? simpleList(ws().monitors, 'monitor', 'monitor', (m) => `<span class="dot-status ${m.enabled ? 'on' : ''} ${m.lastFailed ? 'bad' : ''}" title="${esc(m.lastRun ? new Date(m.lastRun).toLocaleString(locale()) : t('monitor.never'))}"></span>`) : emptyHtml('monitors', 'monitor', 'newMonitor');
      case 'flows': return ws().flows.length ? simpleList(ws().flows, 'flow', 'flow', (f) => `<small class="muted">${(f.nodes ?? []).length}</small>`) : emptyHtml('flows', 'flow', 'newFlow');
      case 'captures': return ws().captures.length ? simpleList(ws().captures, 'capture', 'capture', (c) => `<small class="muted">${(c.entries ?? []).length}</small>`) : emptyHtml('captures', 'capture', 'capture');
      default: return '';
    }
  }

  const NEW_COMMAND = { collections: 'newCollection', environments: 'newEnvironment', history: null, apis: 'newApi', mocks: 'newMock', monitors: 'newMonitor', flows: 'newFlow', captures: 'capture' };

  return {
    setFilter(v) { filter = v; },
    html(section) {
      const counts = { collections: ws().collections.length, environments: ws().environments.length, history: ws().history.length, apis: ws().apis.length, mocks: ws().mocks.length, monitors: ws().monitors.length, flows: ws().flows.length, captures: ws().captures.length };
      const rail = `<nav class="side-rail">${SIDEBAR_SECTIONS.map(([id, glyph]) => `<button class="rail-tab ${section === id ? 'active' : ''}" data-side-section="${id}" title="${esc(t(`sidebar.${id}`))}">${icon(glyph)}<span>${esc(t(`sidebar.${id}Short`))}</span>${counts[id] && id !== 'history' ? `<small>${counts[id]}</small>` : ''}</button>`).join('')}</nav>`;
      const newCmd = NEW_COMMAND[section];
      const head = `<div class="side-head">${newCmd ? `<button class="icon-button" data-command="${newCmd}" title="${esc(t(`sidebar.${section}New`))}">${icon('plus')}</button>` : ''}
        <input type="search" class="side-filter" data-side-filter value="${esc(filter)}" placeholder="${esc(t('sidebar.filter', { what: t(`sidebar.${section}`) }))}" spellcheck="false" />
        ${section === 'history' && ws().history.length ? `<button class="icon-button" data-command="clearHistory" title="${esc(t('history.clear'))}">${icon('clearHistory')}</button>` : ''}
        ${section === 'collections' ? `<button class="icon-button" data-command="import" title="${esc(t('action.import'))}">${icon('importFile')}</button><button class="icon-button" data-side-sort title="${esc(t('sidebar.sort'))}">${icon('sort')}</button>` : ''}</div>`;
      return `<div class="sidebar">${rail}<div class="side-main">${head}<div class="side-list" data-side-list="${section}">${sectionHtml(section)}</div></div></div>`;
    },
    click(target) {
      const sec = target.closest('[data-side-section]');
      if (sec) { app.updateSettings({ sidebarSection: sec.dataset.sideSection, showLeftPanel: true }); return true; }
      const tog = target.closest('[data-toggle]');
      if (tog) { toggleOpen(tog.dataset.toggle); app.renderLeft(); return true; }
      const day = target.closest('[data-toggle-day]');
      if (day) { toggleOpen(`hist:${day.dataset.toggleDay}`); app.renderLeft(); return true; }
      const runC = target.closest('[data-col-run]');
      if (runC) { app.openRunner({ collectionId: runC.dataset.colRun }); return true; }
      const menu = target.closest('[data-node-menu], [data-env-menu], [data-history-menu], [data-api-menu], [data-mock-menu], [data-monitor-menu], [data-flow-menu], [data-capture-menu], [data-example-menu]');
      if (menu) { app.sidebarMenu(menu, null); return true; }
      const act = target.closest('[data-env-activate]');
      if (act) { const id = act.dataset.envActivate; app.workspace.setActiveEnvironment(ws().meta.activeEnvironment === id ? null : id); return true; }
      const addReq = target.closest('[data-add-request]');
      if (addReq) { app.addRequestTo(addReq.dataset.addRequest, null); return true; }
      if (target.closest('[data-side-sort]')) { app.sortCollectionsMenu(target.closest('[data-side-sort]')); return true; }
      const ex = target.closest('[data-example]');
      if (ex) { app.openExample(ex.dataset.col, ex.dataset.node, ex.dataset.example); return true; }
      const row = target.closest('[data-node]');
      if (row) {
        const kind = row.dataset.kind;
        if (kind === 'collection') { app.openCollection(row.dataset.col); if (!isOpen(row.dataset.col)) { toggleOpen(row.dataset.col, true); app.renderLeft(); } }
        else if (kind === 'folder') { app.openFolder(row.dataset.col, row.dataset.node); if (!isOpen(row.dataset.node)) { toggleOpen(row.dataset.node, true); app.renderLeft(); } }
        else app.openItem(row.dataset.col, row.dataset.node);
        return true;
      }
      const env = target.closest('[data-open-env]');
      if (env) { app.openEnvironment(env.dataset.openEnv); return true; }
      if (target.closest('[data-open-vault]')) { app.run('vault'); return true; }
      const hist = target.closest('[data-history]');
      if (hist) { app.openHistory(hist.dataset.history); return true; }
      for (const kind of ['api', 'mock', 'monitor', 'flow', 'capture']) {
        const el = target.closest(`[data-open-${kind}]`);
        if (el) { app.openSimple(kind, el.dataset[`open${kind[0].toUpperCase()}${kind.slice(1)}`]); return true; }
      }
      return false;
    },
    dblclick(target) {
      const row = target.closest('[data-node]');
      if (row && !target.closest('button')) { app.renameNode(row.dataset.col, row.dataset.node); return true; }
      return false;
    },
    input(target) {
      if (target.matches('[data-side-filter]')) { filter = target.value; const list = target.closest('.side-main').querySelector('.side-list'); list.innerHTML = sectionHtml(list.dataset.sideList); return true; }
      return false;
    },
    contextTarget(target) { return target.closest('[data-node], [data-open-env], [data-history], [data-open-api], [data-open-mock], [data-open-monitor], [data-open-flow], [data-open-capture], [data-example]'); },
    // drag and drop inside the collections tree
    dragstart(event) {
      const row = event.target.closest?.('[data-node][draggable]');
      if (!row) return false;
      dragging = { id: row.dataset.node, col: row.dataset.col, kind: row.dataset.kind };
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/x-mypm-node', dragging.id);
      return true;
    },
    dragover(event) {
      if (!dragging) return false;
      const row = event.target.closest?.('[data-node]');
      for (const el of document.querySelectorAll('.drop-before, .drop-after, .drop-into')) el.classList.remove('drop-before', 'drop-after', 'drop-into');
      if (!row || row.dataset.node === dragging.id) return false;
      event.preventDefault();
      const r = row.getBoundingClientRect();
      const y = (event.clientY - r.top) / r.height;
      const into = (row.dataset.kind === 'folder' || row.dataset.kind === 'collection') && y > 0.25 && y < 0.75;
      row.classList.add(into ? 'drop-into' : y < 0.5 ? 'drop-before' : 'drop-after');
      return true;
    },
    drop(event) {
      if (!dragging) return false;
      const row = event.target.closest?.('[data-node]');
      for (const el of document.querySelectorAll('.drop-before, .drop-after, .drop-into')) el.classList.remove('drop-before', 'drop-after', 'drop-into');
      const from = dragging;
      dragging = null;
      if (!row || row.dataset.node === from.id) return false;
      event.preventDefault();
      const r = row.getBoundingClientRect();
      const y = (event.clientY - r.top) / r.height;
      const into = (row.dataset.kind === 'folder' || row.dataset.kind === 'collection') && y > 0.25 && y < 0.75;
      app.moveNode(from, { id: row.dataset.node, col: row.dataset.col, kind: row.dataset.kind }, into ? 'into' : y < 0.5 ? 'before' : 'after');
      return true;
    },
    dragend() { dragging = null; },
  };
}
