// The mail screen: folders | the message list | the reading pane (right, below, or off).
// The list draws only the rows in sight and asks the engine for them a hundred at a time.
import { api } from '../core.js';
import { ctx, attempt, folderOf, accountOf, accountName, mailAccounts, roleFolder } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { iconButton, emptyHtml, textButton } from '../ui/formkit.js';
import { showMenu } from '../ui/menu.js';
import { confirmDialog, formDialog } from '../ui/dialog.js';
import { openDialogKind } from '../dialogs/open.js';
import { createReader } from './reader.js';
import { exportFolder, importFiles } from './files.js';
import { splitter } from '../ui/splitter.js';
import * as act from './actions.js';
import { ROLE_ORDER, folderName, folderIcon, viewName, viewIcon, listDate, dateGroup, count, colorOf, initials, inkOn, people, sizeText } from '../format.js';

const PAGE = 100;
const HEIGHTS = { wide: 76, normal: 62, compact: 30 };
const COLLAPSED = 'mymailbox.collapsed';

export function createMailView(host) {
  const s = () => ctx.settings();
  host.innerHTML = `<div class="mail-grid">
    <aside class="folder-pane" aria-label="${L('폴더', 'Folders')}"><div class="pane-title">${icon('mail')}<span class="grow">${L('폴더', 'Folders')}</span>${iconButton('new-folder', 'folderAdd', L('새 폴더', 'New folder'))}</div><div class="folder-list" role="tree" tabindex="0"></div></aside>
    <div class="split" data-split="folders" role="separator" title="${L('끌어서 폭 조절', 'Drag to resize')}"></div>
    <section class="list-pane"><div class="pane-title list-title"></div><div class="list-tabs"></div><div class="list-scroll" tabindex="0" role="listbox" aria-multiselectable="true" aria-label="${L('메일 목록', 'Messages')}"><div class="list-space"></div><div class="list-rows"></div></div><div class="list-group" hidden></div></section>
    <div class="split" data-split="list" role="separator" title="${L('끌어서 폭 조절', 'Drag to resize')}"></div>
    <section class="reader-pane" aria-label="${L('읽기 창', 'Reading pane')}"></section></div>`;
  const grid = host.querySelector('.mail-grid');
  const folderList = host.querySelector('.folder-list');
  const title = host.querySelector('.list-title');
  const tabs = host.querySelector('.list-tabs');
  const scroll = host.querySelector('.list-scroll');
  const space = host.querySelector('.list-space');
  const rowsEl = host.querySelector('.list-rows');
  const groupEl = host.querySelector('.list-group');
  const reader = createReader(host.querySelector('.reader-pane'), { onGone: () => {}, onShown: (m) => { const r = rows.find((x) => x?.id === m.id); if (r) Object.assign(r, { preview: m.preview }); } });

  let place = null; // { folderId } or { view, accountId } or { search folder: query }
  let search = ''; let scope = 'here';
  let filter = ''; let tab = 'focused';
  let rows = []; let total = 0; let pages = new Map(); let version = 0;
  const selected = new Set(); let focus = -1; let anchorRow = -1;
  let folders = []; let searchFolders = [];
  let collapsed = new Set((() => { try { return JSON.parse(localStorage.getItem(COLLAPSED) ?? '[]'); } catch { return []; } })());

  // ───────────────────────── folders

  const inboxHere = () => (place?.folderId ? folderOf(place.folderId)?.role === 'inbox' : place?.view === 'inbox');
  const samePlace = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const badgeOf = (f) => (['drafts', 'outbox'].includes(f.role) ? f.total : f.role === 'trash' || f.role === 'sent' ? 0 : f.unread);
  function folderRow(f, depth, hasChildren) {
    const id = `f${f.id}`;
    const n = badgeOf(f);
    const on = place?.folderId === f.id && !place.query;
    return `<div class="folder-row ${on ? 'on' : ''} ${f.unread ? 'unread' : ''}" role="treeitem" aria-selected="${on}" data-folder="${f.id}" style="--depth:${depth}" title="${e(folderName(f))} · ${L('전체', 'Total')} ${count(f.total)} · ${L('읽지 않음', 'Unread')} ${count(f.unread)}">
      ${hasChildren ? `<button type="button" class="twist" data-twist="${id}" aria-label="${L('접기/펼치기', 'Fold')}">${icon(collapsed.has(id) ? 'caretRight' : 'caretDown', 'icon tiny')}</button>` : '<span class="twist"></span>'}${icon(folderIcon(f))}<span class="grow">${e(folderName(f))}</span>${n ? `<b>${count(n)}</b>` : ''}</div>`;
  }
  const viewRow = (p, glyph, name, n = 0, extra = '') => `<div class="folder-row ${samePlace(place, p) ? 'on' : ''} ${n ? 'unread' : ''}" role="treeitem" aria-selected="${samePlace(place, p)}" data-place="${e(JSON.stringify(p))}" ${extra} style="--depth:0" title="${e(name)}"><span class="twist"></span>${icon(glyph)}<span class="grow">${e(name)}</span>${n ? `<b>${count(n)}</b>` : ''}</div>`;
  function drawFolders() {
    folders = ctx.state.folders;
    const sum = (role) => folders.filter((f) => f.role === role).reduce((n, f) => n + f.unread, 0);
    const accounts = ctx.state.accounts.filter((a) => a.kind === 'local' ? folders.some((f) => f.accountId === a.id && (f.total || !f.role)) || ctx.state.accounts.length === 1 : true);
    const favorites = folders.filter((f) => f.favorite);
    const section = (id, label, inner, extra = '') => `<div class="folder-section" data-section="${id}"><button type="button" class="section-head" data-twist="${id}">${icon(collapsed.has(id) ? 'caretRight' : 'caretDown', 'icon tiny')}<span class="grow">${e(label)}</span>${extra}</button>${collapsed.has(id) ? '' : inner}</div>`;
    const views = [
      ...(mailAccounts().length > 1 ? [viewRow({ view: 'inbox' }, 'inbox', viewName('inbox'), sum('inbox'))] : []),
      viewRow({ view: 'unread' }, 'mailUnread', viewName('unread')), viewRow({ view: 'flagged' }, 'flag', viewName('flagged')), viewRow({ view: 'snoozed' }, 'snooze', viewName('snoozed')),
      ...favorites.map((f) => folderRow(f, 0, false)),
    ].join('');
    const tree = (a) => {
      const list = folders.filter((f) => f.accountId === a.id);
      const parentOf = (f) => list.filter((p) => p.id !== f.id && f.path.startsWith(p.path + (p.delim || '/'))).sort((x, y) => y.path.length - x.path.length)[0];
      const kids = new Map();
      // A folder with a role of its own stands at the top wherever the server keeps it.
      for (const f of list) { const p = f.role ? null : parentOf(f); const key = p?.id ?? 0; kids.set(key, [...(kids.get(key) ?? []), f]); }
      const rank = (f) => { const i = ROLE_ORDER.indexOf(f.role); return i < 0 ? 99 : i; };
      const walk = (key, depth) => (kids.get(key) ?? []).sort((x, y) => rank(x) - rank(y) || folderName(x).localeCompare(folderName(y))).filter((f) => f.role !== 'outbox' || f.total).map((f) => folderRow(f, depth, kids.has(f.id)) + (kids.has(f.id) && !collapsed.has(`f${f.id}`) ? walk(f.id, depth + 1) : '')).join('');
      return walk(0, 0);
    };
    folderList.innerHTML = section('views', L('즐겨찾기', 'Favorites'), views)
      + (searchFolders.length ? section('search', L('검색 폴더', 'Search folders'), searchFolders.map((f) => viewRow({ query: f.query, view: 'all', id: f.id, name: f.name }, 'searchFolder', f.name, 0, `data-search-folder="${f.id}"`)).join('')) : '')
      + accounts.map((a) => section(`a${a.id}`, accountName(a), tree(a), a.kind === 'local' ? '' : `<span class="account-state" style="--c:${a.color || colorOf(a.email)}" title="${e(statusText(a))}">${a.status?.error ? icon('warning', 'icon tiny') : a.status?.state === 'busy' || a.status?.state === 'syncing' ? icon('sync', 'icon tiny spin') : '<i></i>'}</span>`)).join('');
  }
  const statusText = (a) => (a.status?.error ? ctx.errorText(a.status.error) : a.email);

  const folderMenu = (f, at) => {
    const system = Boolean(f.role);
    const bin = ['trash', 'junk'].includes(f.role);
    showMenu([
      { label: L('새 하위 폴더…', 'New subfolder…'), icon: 'folderAdd', disabled: ['trash', 'outbox', 'drafts'].includes(f.role), run: () => newFolder(f.accountId, f.id) },
      { label: L('이름 바꾸기…', 'Rename…'), icon: 'edit', key: 'F2', disabled: system, run: () => renameFolder(f) },
      { label: L('다른 폴더 아래로…', 'Move under…'), icon: 'moveTo', disabled: system, run: attempt(async () => { const to = await openDialogKind('folder', { title: L('어느 폴더 아래로 옮길까요?', 'Move under which folder?'), exclude: f.id, accountId: f.accountId, top: true }); if (to !== null && to !== undefined) await api('renameFolder', { id: f.id, name: f.name, parent: to }); }) },
      'sep',
      { label: f.favorite ? L('즐겨찾기에서 빼기', 'Remove from favorites') : L('즐겨찾기에 추가', 'Add to favorites'), icon: 'star', run: attempt(() => api('favoriteFolder', { id: f.id, favorite: !f.favorite })) },
      { label: L('모두 읽음으로 표시', 'Mark all as read'), icon: 'mailOpen', disabled: !f.unread, run: () => readAll(f.id) },
      { label: L('이 폴더로 쓰기', 'Use this folder as'), icon: 'gear', items: ['sent', 'drafts', 'trash', 'junk', 'archive'].map((role) => ({ label: viewName(role), icon: viewIcon(role), checked: f.role === role, run: attempt(() => api('setFolderRole', { id: f.id, role: f.role === role ? '' : role })) })) },
      'sep',
      { label: L('중복 답장 정리', 'Clean up conversations'), icon: 'cleanUp', run: attempt(async () => { const n = await api('cleanUp', { id: f.id }); ctx.notify('success', L(`다른 메일에 이미 들어 있는 메일 ${Array.isArray(n) ? n.length : n}개를 치웠습니다`, `Tidied ${Array.isArray(n) ? n.length : n} message(s) already quoted in later ones`)); }) },
      { label: L('규칙 지금 실행…', 'Run rules now…'), icon: 'rules', run: attempt(async () => { const n = await api('runRules', { folderId: f.id, ruleIds: [] }); ctx.notify('success', L(`규칙이 메일 ${n}개를 처리했습니다`, `Rules handled ${n} message(s)`)); }) },
      { label: L('메일 파일 가져오기…', 'Import mail files…'), icon: 'importFile', run: attempt(() => importFiles({ accept: '.eml,.mbox', folderId: f.id })) },
      { label: L('파일로 내보내기…', 'Export to a file…'), icon: 'exportFile', disabled: !f.total, run: attempt(() => exportFolder(f.id)) },
      'sep',
      { label: bin ? L('비우기', 'Empty') : L('모두 삭제', 'Delete all'), icon: 'cleanUp', danger: true, disabled: !f.total, run: () => emptyFolder(f) },
      { label: L('폴더 삭제', 'Delete the folder'), icon: 'trash', danger: true, disabled: system, run: () => deleteFolder(f) },
    ], at);
  };
  const newFolder = attempt(async (accountId, parent = 0) => {
    const v = await formDialog({ title: L('새 폴더', 'New folder'), icon: 'folderAdd', fields: [{ id: 'name', label: L('이름', 'Name'), icon: 'folder', value: '', autofocus: true }], ok: L('만들기', 'Create') });
    if (!v?.name.trim()) return;
    const id = await api('createFolder', { accountId, parent, name: v.name.trim() });
    await ctx.reload(); go({ folderId: id });
  });
  const renameFolder = attempt(async (f) => {
    if (f.role) return;
    const v = await formDialog({ title: L('폴더 이름 바꾸기', 'Rename the folder'), icon: 'edit', fields: [{ id: 'name', label: L('이름', 'Name'), icon: 'folder', value: f.name, autofocus: true }], ok: L('바꾸기', 'Rename') });
    if (v?.name.trim() && v.name.trim() !== f.name) await api('renameFolder', { id: f.id, name: v.name.trim() });
  });
  const deleteFolder = attempt(async (f) => {
    const answer = await confirmDialog({ title: L('폴더 삭제', 'Delete the folder'), message: L(`"${folderName(f)}" 폴더와 그 안의 메일 ${count(f.total)}개를 삭제할까요?`, `Delete “${folderName(f)}” and its ${count(f.total)} message(s)?`), detail: L('되돌릴 수 없습니다.', 'This cannot be undone.'), yes: L('삭제', 'Delete'), danger: true, icon: 'trash' });
    if (answer !== 'yes') return;
    if (place?.folderId === f.id) go({ folderId: roleFolder(f.accountId, 'inbox')?.id ?? 0 });
    await api('deleteFolder', { id: f.id });
  });
  const emptyFolder = attempt(async (f) => {
    const forever = ['trash', 'junk'].includes(f.role);
    const answer = await confirmDialog({ title: forever ? L('비우기', 'Empty') : L('모두 삭제', 'Delete all'), message: L(`"${folderName(f)}"의 메일 ${count(f.total)}개를 ${forever ? '완전히 삭제' : '휴지통으로 이동'}할까요?`, forever ? `Delete all ${count(f.total)} message(s) in “${folderName(f)}” for good?` : `Move all ${count(f.total)} message(s) in “${folderName(f)}” to the trash?`), detail: forever ? L('되돌릴 수 없습니다.', 'This cannot be undone.') : '', yes: L('삭제', 'Delete'), danger: true, icon: 'trash' });
    if (answer !== 'yes') return;
    const was = await api('emptyFolder', { id: f.id });
    if (!forever && was?.length) ctx.done({ label: L('모두 삭제', 'Delete all'), undo: () => api('moveBack', { was }), redo: () => api('emptyFolder', { id: f.id }) });
  });
  const readAll = attempt(async (id) => {
    const ids = await api('readFolder', { id });
    if (ids.length) ctx.done({ label: L(`메일 ${ids.length}개 읽음`, `Marked ${ids.length} as read`), undo: () => api('update', { ids, changes: { seen: false } }), redo: () => api('update', { ids, changes: { seen: true } }) });
  });

  folderList.addEventListener('click', (event) => {
    const twist = event.target.closest('[data-twist]');
    if (twist) {
      const id = twist.dataset.twist;
      if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id);
      try { localStorage.setItem(COLLAPSED, JSON.stringify([...collapsed])); } catch { /* private mode */ }
      drawFolders();
      return;
    }
    const row = event.target.closest('.folder-row');
    if (row) go(row.dataset.folder ? { folderId: Number(row.dataset.folder) } : JSON.parse(row.dataset.place));
  });
  folderList.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const at = { left: event.clientX, top: event.clientY };
    const row = event.target.closest('.folder-row');
    const f = row?.dataset.folder && folderOf(Number(row.dataset.folder));
    if (f) { folderMenu(f, at); return; }
    if (row?.dataset.searchFolder) { showMenu([{ label: L('검색 폴더 관리…', 'Manage search folders…'), icon: 'searchFolder', run: () => openDialogKind('searchfolders') }, { label: L('삭제', 'Delete'), icon: 'trash', danger: true, run: attempt(() => api('deleteItem', { id: row.dataset.searchFolder })) }], at); return; }
    const section = event.target.closest('.folder-section')?.dataset.section;
    const a = section?.startsWith('a') ? accountOf(Number(section.slice(1))) : null;
    if (a) event.stopPropagation();
    if (a) showMenu([
      { label: L('새 폴더…', 'New folder…'), icon: 'folderAdd', run: () => newFolder(a.id) },
      ...(a.kind === 'local' ? [] : [{ label: L('지금 받기', 'Get mail now'), icon: 'sync', run: attempt(() => api('syncNow', { accountId: a.id })) }, { label: L('계정 설정…', 'Account settings…'), icon: 'account', run: () => openDialogKind('accounts', { id: a.id }) }, { label: L('메일 서버 설정…', 'Mail server settings…'), icon: 'server', run: () => openDialogKind('settings', { tab: 'servers', account: a.id }) }]),
    ], at);
  });
  folderList.addEventListener('keydown', (event) => {
    const list = [...folderList.querySelectorAll('.folder-row')];
    const i = list.findIndex((r) => r.classList.contains('on'));
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); list[i + (event.key === 'ArrowDown' ? 1 : -1)]?.click(); folderList.querySelector('.folder-row.on')?.scrollIntoView({ block: 'nearest' }); }
    const f = folderOf(Number(list[i]?.dataset.folder));
    if (event.key === 'F2' && f) { event.preventDefault(); renameFolder(f); }
    if (event.key === 'ArrowRight') { event.preventDefault(); scroll.focus(); }
  });
  // Messages dragged from the list (with Ctrl: a copy), and mail files from the computer.
  const dropRow = (event) => { const r = event.target.closest?.('.folder-row[data-folder]'); return r && folderOf(Number(r.dataset.folder))?.role !== 'outbox' ? r : null; };
  folderList.addEventListener('dragover', (event) => {
    const r = dropRow(event);
    folderList.querySelectorAll('.drop').forEach((x) => x !== r && x.classList.remove('drop'));
    if (!r) return;
    event.preventDefault();
    r.classList.add('drop');
    event.dataTransfer.dropEffect = event.ctrlKey || !dragging ? 'copy' : 'move';
  });
  folderList.addEventListener('dragleave', (event) => event.target.closest?.('.folder-row')?.classList.remove('drop'));
  folderList.addEventListener('drop', attempt(async (event) => {
    const r = dropRow(event);
    folderList.querySelectorAll('.drop').forEach((x) => x.classList.remove('drop'));
    if (!r) return;
    event.preventDefault();
    const to = Number(r.dataset.folder);
    if (dragging) {
      const list = await targets(dragging);
      if (event.ctrlKey) await act.copy(list, to); else if (list[0]?.folderId !== to) { const after = leaving(); await act.move(list, to); after(); }
    } else if (event.dataTransfer.files.length) {
      const { readFile } = await import('../platform/native.js');
      await importFiles({ files: await Promise.all([...event.dataTransfer.files].map(readFile)), folderId: to });
    }
  }));

  // ───────────────────────── the list

  function query(offset, limit) {
    const q = { offset, limit, filter, sort: s().sort, ascending: s().ascending, conversations: s().conversations && !search && s().sort === 'date' };
    if (search) {
      q.search = [place?.query, search].filter(Boolean).join(' ');
      if (scope === 'here' && place?.folderId) q.folderId = place.folderId; else if (scope === 'here' && place?.view) q.view = place.view; else q.view = 'all';
      if (scope === 'account') q.accountId = folderOf(place?.folderId)?.accountId ?? 0;
    } else if (place?.query) { q.search = place.query; q.view = 'all'; } else if (place?.folderId) q.folderId = place.folderId; else if (place?.view) { q.view = place.view; if (place.accountId) q.accountId = place.accountId; }
    if (s().focusedTab && inboxHere() && !search) q.tab = tab;
    return q;
  }
  const rowHeight = () => HEIGHTS[s().density] ?? 62;
  function fetchPage(n) {
    if (pages.has(n)) return pages.get(n);
    const mine = version;
    const work = api('messages', query(n * PAGE, PAGE)).then((r) => {
      if (mine !== version) return;
      total = r.total;
      r.messages.forEach((m, i) => { rows[n * PAGE + i] = m; });
      if (rows.length > total) rows.length = total;
      drawRows();
    }).catch((error) => { if (mine === version) { pages.delete(n); ctx.fail(error); } });
    pages.set(n, work);
    return work;
  }
  /** Reads the list again. `keep`: the same place after a change (scroll and selection stay). */
  let latest = null;
  /** A reading overtaken by a newer one ends with that one, so whoever waits finds the rows in place. */
  function load(keep = false) { latest = read(keep); return latest; }
  async function read(keep) {
    if (!place) return;
    version += 1;
    pages = new Map();
    if (!keep) { rows = []; total = 0; selected.clear(); focus = -1; anchorRow = -1; scroll.scrollTop = 0; rowsEl.innerHTML = `<div class="list-wait">${icon('hourglass')}</div>`; space.style.height = '0'; }
    const first = Math.floor(scroll.scrollTop / rowHeight() / PAGE);
    const old = rows;
    if (keep) rows = [];
    const mine = version;
    if (keep) rows = old.slice();
    await fetchPage(first);
    if (mine !== version) return latest;
    if (keep) {
      // Rows of other pages may have shifted: they are asked again when they come into sight.
      rows = rows.map((r, i) => (Math.floor(i / PAGE) === first ? r : undefined));
      const at = rows.findIndex((r) => r && selected.has(r.id));
      if (at >= 0) focus = at;
      drawRows();
      const last = Math.floor((scroll.scrollTop + scroll.clientHeight) / rowHeight() / PAGE);
      if (last !== first) fetchPage(last);
    }
    drawTitle();
    ctx.selectionChanged?.();
  }
  let reloadTimer = 0;
  const reload = () => { clearTimeout(reloadTimer); reloadTimer = setTimeout(() => load(true), 60); };

  function placeName() {
    if (place?.name) return place.name;
    if (place?.folderId) return folderName(folderOf(place.folderId) ?? { name: '' });
    return viewName(place?.view ?? 'all');
  }
  const FILTERS = () => [['', L('모두', 'All'), 'mail'], ['unread', L('읽지 않음', 'Unread'), 'mailUnread'], ['flagged', L('플래그 있음', 'Flagged'), 'flag'], ['attachments', L('첨부 파일 있음', 'Has attachments'), 'attach'], ['toMe', L('나에게 온 메일', 'Sent to me'), 'user'], ['pinned', L('고정됨', 'Pinned'), 'pin'], ['high', L('중요함', 'Important'), 'importanceHigh'], ['meeting', L('모임 초대', 'Meetings'), 'meeting']];
  const SORTS = () => [['date', L('날짜', 'Date'), 'clock'], ['from', L('보낸 사람', 'From'), 'user'], ['subject', L('제목', 'Subject'), 'font'], ['size', L('크기', 'Size'), 'database'], ['importance', L('중요도', 'Importance'), 'importanceHigh'], ['flag', L('플래그', 'Flag'), 'flag'], ['attachments', L('첨부 파일', 'Attachments'), 'attach']];
  function drawTitle() {
    const f = FILTERS().find((x) => x[0] === filter);
    title.innerHTML = `${icon(place?.folderId ? folderIcon(folderOf(place.folderId) ?? {}) : place?.query ? 'searchFolder' : viewIcon(place?.view))}<span class="grow list-name"><b>${e(search ? L('검색 결과', 'Search results') : placeName())}</b> <small>${count(total)}</small></span>
      ${filter ? textButton('clear-filter', 'filterClear', f[1], { cls: 'primary-ish', tip: L('필터 지우기', 'Clear the filter') }) : ''}${iconButton('filter', 'filter', L('필터', 'Filter'), { on: Boolean(filter) })}${iconButton('sort', 'sort', L('정렬과 보기', 'Sort and view'))}`;
    const showTabs = s().focusedTab && inboxHere() && !search;
    tabs.innerHTML = search ? [['here', placeName()], ['account', L('이 계정', 'This account')], ['all', L('모든 메일', 'All mail')]].filter(([id]) => id !== 'account' || place?.folderId).map(([id, name]) => `<button type="button" class="list-tab ${scope === id ? 'on' : ''}" data-scope="${id}">${e(name)}</button>`).join('')
      : showTabs ? [['focused', L('중요', 'Focused')], ['other', L('기타', 'Other')]].map(([id, name]) => `<button type="button" class="list-tab ${tab === id ? 'on' : ''}" data-tab="${id}">${name}</button>`).join('') : '';
    tabs.hidden = !tabs.innerHTML;
  }

  const outgoing = (m) => ['sent', 'drafts', 'outbox'].includes(folderOf(m.folderId)?.role);
  function rowHtml(m, i) {
    const h = rowHeight();
    if (!m) return `<div class="mail-row waiting" style="top:${i * h}px;height:${h}px"><i></i><i></i></div>`;
    const mode = s().density;
    const out = outgoing(m);
    const who = out ? `${folderOf(m.folderId)?.role === 'drafts' ? `<em>${L('[임시 저장]', '[Draft]')}</em> ` : ''}${e(people(m.headers?.to) || L('(받는 사람 없음)', '(no recipient)'))}` : e(m.fromName || m.fromEmail || L('(보낸 사람 없음)', '(no sender)'));
    const color = colorOf(out ? m.headers?.to?.[0]?.email ?? '' : m.fromEmail);
    const marks = [m.pinned && ['pin', L('고정됨', 'Pinned')], m.importance > 1 && ['importanceHigh', L('중요함', 'Important')], m.meeting && ['meeting', L('모임', 'Meeting')], m.answered && ['reply', L('답장함', 'Replied')], m.forwarded && ['forward', L('전달함', 'Forwarded')], m.attachments && ['attach', L('첨부 파일', 'Attachment')], m.note && ['notes', m.note], m.error && ['error', ctx.errorText(m.error)]].filter(Boolean).map(([g, tip]) => `<span class="mark mark-${g}" title="${e(tip)}">${icon(g, 'icon tiny')}</span>`).join('');
    const cats = (m.categories ?? []).map((id) => ctx.state.categories.find((c) => c.id === id)).filter(Boolean).map((c) => `<i class="cat-dot" style="background:${c.color}"></i>`).join('');
    const unread = m.count > 1 ? m.unread > 0 : !m.seen;
    const subject = `${m.count > 1 ? `<span class="thread-count" title="${L('대화의 메일 수', 'Messages in the conversation')}">${m.count}</span>` : ''}<span class="subject">${e(m.subject || L('(제목 없음)', '(no subject)'))}</span>`;
    const quick = `<span class="row-quick">${iconButton('read', m.seen ? 'mailUnread' : 'mailOpen', m.seen ? L('읽지 않음으로', 'Mark as unread') : L('읽음으로', 'Mark as read'), { attr: 'data-quick' })}${iconButton('flag', 'flag', L('플래그', 'Flag'), { attr: 'data-quick', on: m.flag === 1 })}${iconButton('archive', 'archive', L('보관', 'Archive'), { attr: 'data-quick' })}${iconButton('delete', 'trash', L('삭제', 'Delete'), { attr: 'data-quick' })}</span>`;
    const flag = m.flag ? `<span class="mark flagged ${m.flag === 2 ? 'done' : m.flagDue && m.flagDue < Date.now() - 86400000 ? 'late' : ''}" title="${m.flag === 2 ? L('완료', 'Done') : L('플래그', 'Flagged')}">${icon(m.flag === 2 ? 'check' : 'flag', 'icon tiny')}</span>` : '';
    const when = m.sendAt ? `<time title="${L('보낼 시간', 'Send at')}">${icon('sendLater', 'icon tiny')}${e(listDate(m.sendAt))}</time>` : m.snooze > Date.now() ? `<time class="snoozed">${icon('snooze', 'icon tiny')}${e(listDate(m.snooze))}</time>` : `<time>${e(s().sort === 'size' ? sizeText(m.size) : listDate(m.date))}</time>`;
    const cls = `mail-row ${mode} ${unread ? 'unread' : ''} ${selected.has(m.id) ? 'on' : ''} ${i === focus ? 'focus' : ''}`;
    const open = `<div class="${cls}" role="option" aria-selected="${selected.has(m.id)}" draggable="true" data-row="${i}" data-id="${m.id}" style="top:${i * h}px;height:${h}px">`;
    if (mode === 'compact') return `${open}<span class="who">${who}</span><span class="line">${subject}<span class="preview">${e(m.preview)}</span></span><span class="marks">${cats}${marks}${flag}</span>${when}${quick}</div>`;
    return `${open}<span class="avatar" style="background:${color};color:${inkOn(color)}">${e(initials(out ? people(m.headers?.to) : m.fromName || m.fromEmail))}</span>
      <span class="row-text"><span class="row-top"><span class="who">${who}</span><span class="marks">${cats}${marks}${flag}</span>${when}</span><span class="line">${subject}</span>${mode === 'wide' ? `<span class="preview">${e(m.preview)}</span>` : ''}</span>${quick}</div>`;
  }
  function drawRows() {
    const h = rowHeight();
    space.style.height = `${total * h}px`;
    if (!total) {
      groupEl.hidden = true;
      rowsEl.innerHTML = pages.size && !rows.length ? emptyHtml(search ? 'search' : 'inbox', search ? L('찾은 메일이 없습니다', 'Nothing found') : filter ? L('조건에 맞는 메일이 없습니다', 'No messages match the filter') : L('메일이 없습니다', 'No messages'), search ? L('"보낸사람:이름", "첨부:파일" 처럼 찾을 수도 있습니다', 'Try from:name or has:attachment') : '', filter ? textButton('clear-filter', 'filterClear', L('필터 지우기', 'Clear the filter')) : '') : '';
      return;
    }
    const first = Math.max(0, Math.floor(scroll.scrollTop / h) - 4);
    const last = Math.min(total - 1, Math.ceil((scroll.scrollTop + scroll.clientHeight) / h) + 4);
    let html = '';
    for (let i = first; i <= last; i += 1) html += rowHtml(rows[i], i);
    rowsEl.innerHTML = html;
    for (let n = Math.floor(first / PAGE); n <= Math.floor(last / PAGE); n += 1) if (!pages.has(n)) fetchPage(n);
    const top = rows[Math.floor(scroll.scrollTop / h)];
    groupEl.hidden = !top || s().sort !== 'date' || scroll.scrollTop < 4;
    if (top) groupEl.textContent = top.pinned && place?.folderId ? L('고정됨', 'Pinned') : dateGroup(top.date);
    groupEl.style.top = `${scroll.offsetTop}px`;
  }
  // Read or unread: the colour changes with the click; the list read again afterwards says the same.
  document.addEventListener('mymailbox:read', ({ detail: { list, seen } }) => {
    let any = false;
    for (const m of list) {
      const r = rows.find((x) => x && (x.id === m.id || (x.count > 1 && x.thread === m.thread)));
      if (!r) continue;
      if (r.id === m.id) r.seen = seen;
      if (r.count > 1) r.unread = Math.max(0, r.unread + (seen ? -1 : 1));
      any = true;
    }
    if (any) drawRows();
  });
  let scrollQueued = false;
  scroll.addEventListener('scroll', () => { if (!scrollQueued) { scrollQueued = true; requestAnimationFrame(() => { scrollQueued = false; drawRows(); }); } });
  new ResizeObserver(() => drawRows()).observe(scroll);

  const chosen = () => { const list = rows.filter((r) => r && selected.has(r.id)); return list.length ? list : reader.current() && selected.has(reader.current().id) ? [reader.current()] : []; };
  /** The messages a step is meant for: a conversation's row stands for its messages in this place. */
  async function targets(list = chosen()) {
    const out = [];
    for (const m of list) {
      if (!(m.count > 1)) { out.push(m); continue; }
      const role = folderOf(m.folderId)?.role;
      const all = (await api('messages', { thread: m.thread, limit: 500 })).messages;
      out.push(...all.filter((x) => (place?.folderId ? x.folderId === m.folderId : folderOf(x.folderId)?.role === role)));
    }
    return out;
  }
  /** Before rows leave the list: which one is read next. Call the result afterwards. */
  function leaving() {
    const gone = new Set(selected);
    const indexes = rows.map((r, i) => (r && gone.has(r.id) ? i : -1)).filter((i) => i >= 0);
    const mode = s().afterDelete;
    let next = null;
    if (indexes.length && mode !== 'none') {
      const after = rows.slice(indexes[indexes.length - 1] + 1).find((r) => r && !gone.has(r.id));
      const before = rows.slice(0, indexes[0]).reverse().find((r) => r && !gone.has(r.id));
      next = mode === 'previous' ? before ?? after : after ?? before;
    }
    return () => {
      selected.clear();
      rows = rows.filter((r) => !r || !gone.has(r.id));
      total = Math.max(0, total - indexes.length);
      if (next) { selected.add(next.id); focus = rows.findIndex((r) => r?.id === next.id); anchorRow = focus; showChosen(); } else { focus = -1; reader.show(null); }
      drawRows();
    };
  }
  const unreadOnly = () => filter === 'unread' || place?.view === 'unread' || /\bunread\b/i.test(`${place?.query ?? ''} ${search}`);
  const readerOpen = () => s().readingPane !== 'off';
  let showTimer = 0;
  function showChosen(delay = 0) {
    clearTimeout(showTimer);
    ctx.selectionChanged?.();
    if (!readerOpen()) return;
    if (selected.size !== 1) { reader.showEmpty(selected.size); return; }
    const m = rows.find((r) => r && selected.has(r.id));
    if (m) showTimer = setTimeout(() => reader.show(m, { search: search || place?.query || '', stays: unreadOnly() }), delay);
  }
  function select(i, { extend = false, toggle = false, delay = 0 } = {}) {
    if (i < 0 || i >= total || !rows[i]) return;
    if (extend && anchorRow >= 0) {
      if (!toggle) selected.clear();
      for (let k = Math.min(anchorRow, i); k <= Math.max(anchorRow, i); k += 1) if (rows[k]) selected.add(rows[k].id);
    } else if (toggle) { if (selected.has(rows[i].id)) selected.delete(rows[i].id); else selected.add(rows[i].id); anchorRow = i; } else { selected.clear(); selected.add(rows[i].id); anchorRow = i; }
    focus = i;
    drawRows();
    showChosen(delay);
  }
  function reveal(i) {
    const h = rowHeight();
    if (i * h < scroll.scrollTop) scroll.scrollTop = i * h;
    else if ((i + 1) * h > scroll.scrollTop + scroll.clientHeight) scroll.scrollTop = (i + 1) * h - scroll.clientHeight;
  }
  const open = (m) => {
    const role = folderOf(m.folderId)?.role;
    if (role === 'drafts') ctx.compose({ kind: 'edit', id: m.id });
    else if (role === 'outbox') act.takeBack(m.id);
    else ctx.openMessage(m);
  };
  rowsEl.addEventListener('click', attempt(async (event) => {
    if (event.target.closest('[data-act="clear-filter"]')) { setFilter(''); return; }
    const row = event.target.closest('[data-row]');
    if (!row) return;
    const i = Number(row.dataset.row);
    const quick = event.target.closest('[data-quick]')?.dataset.quick;
    if (quick) {
      const m = rows[i];
      const list = await targets([m]);
      if (quick === 'read') await act.setRead(list, !m.seen);
      else if (quick === 'flag') await act.setFlag([m], m.flag === 1 ? 0 : 1);
      else {
        const only = !selected.has(m.id);
        const kept = [...selected];
        if (only) { selected.clear(); selected.add(m.id); }
        const after = leaving();
        const ok = quick === 'archive' ? await act.archive(list) : await act.remove(list, event.shiftKey);
        if (!only && ok) after();
        else { selected.clear(); kept.forEach((id) => selected.add(id)); if (ok) reload(); drawRows(); }
      }
      return;
    }
    scroll.focus({ preventScroll: true });
    select(i, { extend: event.shiftKey, toggle: event.ctrlKey || event.metaKey });
  }));
  rowsEl.addEventListener('dblclick', (event) => { const row = event.target.closest('[data-row]'); if (row && !event.target.closest('[data-quick]')) open(rows[Number(row.dataset.row)]); });
  scroll.addEventListener('contextmenu', attempt(async (event) => {
    event.preventDefault();
    const row = event.target.closest('[data-row]');
    if (!row) return;
    const i = Number(row.dataset.row);
    if (!selected.has(rows[i].id)) select(i);
    const list = await targets();
    act.messageMenu(list.length === 1 ? list : selected.size === 1 && list.length ? withFirst(list, rows[i]) : list, { left: event.clientX, top: event.clientY }, { after: leaving(), print: () => print() });
  }));
  const withFirst = (list, m) => [m, ...list.filter((x) => x.id !== m.id)];
  let dragging = null;
  rowsEl.addEventListener('dragstart', (event) => {
    const row = event.target.closest('[data-row]');
    if (!row) return;
    const i = Number(row.dataset.row);
    if (!selected.has(rows[i].id)) select(i, { delay: 200 });
    dragging = chosen();
    event.dataTransfer.effectAllowed = 'copyMove';
    event.dataTransfer.setData('text/plain', dragging.map((m) => m.subject).join('\n'));
    const ghost = document.createElement('div');
    ghost.className = 'drag-ghost';
    ghost.innerHTML = `${icon('mail')}<span>${dragging.length > 1 ? L(`메일 ${dragging.length}개`, `${dragging.length} messages`) : e(dragging[0].subject || L('(제목 없음)', '(no subject)'))}</span>`;
    document.body.append(ghost);
    event.dataTransfer.setDragImage(ghost, -12, -12);
    setTimeout(() => ghost.remove(), 0);
  });
  rowsEl.addEventListener('dragend', () => { dragging = null; });
  scroll.addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: Math.floor(scroll.clientHeight / rowHeight()), PageUp: -Math.floor(scroll.clientHeight / rowHeight()), Home: -total, End: total }[event.key];
    if (step) {
      event.preventDefault();
      const i = Math.min(total - 1, Math.max(0, focus + step));
      reveal(i);
      Promise.resolve(rows[i] ? null : fetchPage(Math.floor(i / PAGE))).then(() => select(i, { extend: event.shiftKey, delay: 120 }));
    } else if (event.key === 'Enter' && rows[focus]) { event.preventDefault(); event.stopPropagation(); open(rows[focus]); } else if (event.key === ' ' && rows[focus]) {
      event.preventDefault();
      const doc = host.querySelector('.read-frame')?.contentDocument;
      const pane = host.querySelector('.reader-pane');
      if (doc) (pane.querySelector('.read') ?? pane).scrollBy({ top: pane.clientHeight * 0.8 });
    } else if (event.key.toLowerCase() === 'a' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); selectAll(); }
  });
  async function selectAll() {
    for (let n = 0; n * PAGE < Math.min(total, 5000); n += 1) await fetchPage(n);
    rows.forEach((r) => r && selected.add(r.id));
    drawRows(); showChosen();
  }

  function setFilter(value) { filter = value; load(); }
  function setSearch(text) {
    const next = text.trim();
    if (next === search) return;
    if (!search && next) scope = 'here';
    search = next;
    load();
  }
  title.addEventListener('click', (event) => {
    const b = event.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'clear-filter') setFilter('');
    if (b.dataset.act === 'filter') showMenu(FILTERS().map(([id, label, glyph]) => ({ label, icon: glyph, checked: filter === id, run: () => setFilter(id) })), b);
    if (b.dataset.act === 'sort') showMenu([
      ...SORTS().map(([id, label, glyph]) => ({ label, icon: glyph, checked: s().sort === id, run: () => { ctx.updateSettings({ sort: id }); load(); } })),
      'sep',
      { label: L('오래된 것부터 / 오름차순', 'Oldest first / ascending'), icon: 'chevronUp', checked: s().ascending, run: () => { ctx.updateSettings({ ascending: !s().ascending }); load(); } },
      { label: L('대화로 묶기', 'Group into conversations'), icon: 'conversation', checked: s().conversations, run: () => { ctx.updateSettings({ conversations: !s().conversations }); load(); } },
      { label: L('중요 · 기타 나누기', 'Focused and Other tabs'), icon: 'inbox', checked: s().focusedTab, run: () => { ctx.updateSettings({ focusedTab: !s().focusedTab }); load(); } },
      'sep',
      ...[['wide', L('넓게 (미리 보기 포함)', 'Roomy (with preview)'), 'densityWide'], ['normal', L('보통', 'Normal'), 'readOff'], ['compact', L('촘촘하게', 'Compact'), 'density']].map(([id, label, glyph]) => ({ label, icon: glyph, checked: s().density === id, run: () => { ctx.updateSettings({ density: id }); drawRows(); } })),
    ], b);
  });
  tabs.addEventListener('click', (event) => {
    const b = event.target.closest('button');
    if (b?.dataset.tab) tab = b.dataset.tab; else if (b?.dataset.scope) scope = b.dataset.scope; else return;
    load();
  });
  host.querySelector('.folder-pane > .pane-title').addEventListener('click', (event) => {
    const b = event.target.closest('[data-act]')?.dataset.act;
    if (b === 'new-folder') newFolder(folderOf(place?.folderId)?.accountId ?? mailAccounts()[0]?.id ?? 1);
  });
  host.querySelector('.reader-pane').addEventListener('reader-act', async (event) => { const c = { 'sel-read': 'read', 'sel-archive': 'archive', 'sel-move': 'move', 'sel-delete': 'delete' }[event.detail]; if (c) commands[c](); });

  splitter(host.querySelector('[data-split="folders"]'), { get: () => s().leftWidth, set: (v) => { grid.style.setProperty('--folders', `${v}px`); }, done: (v) => ctx.updateSettings({ leftWidth: v }, { quiet: true }), min: 180, max: 480 });
  splitter(host.querySelector('[data-split="list"]'), {
    vertical: () => s().readingPane === 'bottom', inverse: () => s().readingPane === 'bottom',
    get: () => (s().readingPane === 'bottom' ? s().readerHeight : s().listWidth), set: (v) => { grid.style.setProperty(s().readingPane === 'bottom' ? '--reader' : '--list', `${v}px`); },
    done: (v) => ctx.updateSettings(s().readingPane === 'bottom' ? { readerHeight: v } : { listWidth: v }, { quiet: true }), min: () => (s().readingPane === 'bottom' ? 140 : 260), max: () => (s().readingPane === 'bottom' ? grid.clientHeight - below() - 160 : grid.clientWidth - (s().leftOpen ? s().leftWidth : 0) - 330),
  });

  /** The height the bottom panel takes. */
  function below() { return document.querySelector('#bottom-pane')?.offsetHeight ?? 0; }
  function layout() {
    grid.dataset.reading = s().readingPane;
    grid.classList.toggle('no-folders', !s().leftOpen);
    grid.style.setProperty('--folders', `${s().leftWidth}px`);
    // The list gives way before the reading pane becomes too narrow to read.
    const room = grid.clientWidth - (s().leftOpen ? s().leftWidth : 0) - 330;
    grid.style.setProperty('--list', `${Math.max(260, Math.min(s().listWidth, room > 0 ? room : s().listWidth))}px`);
    grid.style.setProperty('--reader', `${Math.max(140, Math.min(s().readerHeight, grid.clientHeight - below() - 160))}px`);
  }
  new ResizeObserver(layout).observe(grid);

  /** Shows a folder or a view. */
  function go(next) {
    if (!next || (!next.folderId && !next.view)) next = { view: 'all' };
    const same = samePlace(place, next) && !search;
    place = next;
    search = ''; filter = same ? filter : ''; ctx.clearSearch?.();
    drawFolders();
    reader.show(null);
    try { localStorage.setItem('mymailbox.place', JSON.stringify(place)); } catch { /* private mode */ }
    return load();
  }
  async function print() {
    const { printMessages, printList } = await import('../print.js');
    const list = chosen();
    if (!list.length) await printList(rows.filter(Boolean).slice(0, 300), placeName()); else await printMessages(list);
  }

  const leavingStep = (work) => attempt(async () => { const list = await targets(); if (!list.length) return; const after = leaving(); if (await work(list)) after(); });
  const anchorOf = (id) => document.querySelector(`#toolbar [data-command="${id}"]`) ?? title;
  const one = () => { const list = chosen(); return list.length === 1 ? list[0] : null; };
  const reply = (kind) => () => { const m = reader.current() && selected.has(one()?.id) && one()?.count > 1 ? reader.current() : one(); if (m) ctx.compose({ kind, id: m.id }); };
  const commands = {
    reply: reply('reply'), replyAll: reply('replyAll'), forward: reply('forward'),
    delete: leavingStep((l) => act.remove(l)), deleteForever: leavingStep((l) => act.remove(l, true)), archive: leavingStep((l) => act.archive(l)), junk: leavingStep((l) => act.junk(l, folderOf(l[0].folderId)?.role !== 'junk')),
    move: leavingStep((l) => act.moveSomewhere(l)),
    moveMenu: attempt(async () => { const l = await targets(); if (l.length) act.moveMenu(l, anchorOf('move').getBoundingClientRect(), leaving()); }),
    read: attempt(async () => { const l = await targets(); await act.setRead(l, l.some((m) => !m.seen)); }), markRead: attempt(async () => act.setRead(await targets(), true)), markUnread: attempt(async () => act.setRead(await targets(), false)),
    flag: attempt(async () => { const l = chosen(); if (l.length) await act.setFlag(l, l.every((m) => m.flag === 1) ? 0 : 1); }), flagMenu: () => { const l = chosen(); if (l.length) act.flagMenu(l, anchorOf('flag').getBoundingClientRect()); },
    category: () => { const l = chosen(); if (l.length) act.categoryMenu(l, anchorOf('category').getBoundingClientRect()); }, snooze: () => { const l = chosen(); if (l.length) act.snoozeMenu(l, anchorOf('snooze').getBoundingClientRect(), leaving()); }, pin: () => { const l = chosen(); if (l.length) act.setPinned(l, !l.every((m) => m.pinned)); },
    selectAll, print, readAll: () => { if (place?.folderId) readAll(place.folderId); }, newFolder: () => newFolder(folderOf(place?.folderId)?.accountId ?? mailAccounts()[0]?.id ?? 1),
    quickSteps: attempt(async () => {
      const steps = await api('items', { kind: 'quickstep' });
      const list = await targets();
      showMenu([...steps.map((x) => ({ label: x.name, icon: x.icon || 'quickStep', disabled: !list.length, run: () => act.runQuickStep(x, list, leaving()) })), ...(steps.length ? ['sep'] : []), { label: L('빠른 단계 관리…', 'Manage quick steps…'), icon: 'gear', run: () => openDialogKind('quicksteps') }], anchorOf('quickSteps').getBoundingClientRect());
    }),
    openMessage: () => { const m = one(); if (m) open(m); }, source: () => { const m = one(); if (m) openDialogKind('source', { id: m.id, subject: m.subject }); }, saveMessage: () => { const l = chosen(); if (l.length) act.saveMessages(l, l.length > 1 ? 'mbox' : 'eml'); },
    zoomIn: () => reader.setZoom(s().readerZoom + 10), zoomOut: () => reader.setZoom(s().readerZoom - 10), zoom100: () => reader.setZoom(100),
    exportFolder: attempt(() => (place?.folderId ? exportFolder(place.folderId) : null)), importMail: attempt(() => importFiles({ accept: '.eml,.mbox', folderId: place?.folderId ?? 0 })),
    next: () => { select(focus + 1); reveal(focus); }, previous: () => { select(focus - 1); reveal(focus); },
  };

  return {
    el: host, commands, go, reader, setSearch, chosen, rows: () => rows, total: () => total, place: () => place, targets, load,
    hasSelection: () => selected.size > 0, selectedCount: () => selected.size,
    /** Opens a message by its id, wherever it is. */
    async open(m) { await go({ folderId: m.folderId }); const i = rows.findIndex((r) => r?.id === m.id || (r?.thread && r.thread === m.thread)); if (i >= 0) { select(i); reveal(i); } else reader.show(m); },
    show() { layout(); if (!place) { let last = null; try { last = JSON.parse(localStorage.getItem('mymailbox.place') ?? 'null'); } catch { /* none */ } const inbox = roleFolder(mailAccounts()[0]?.id, 'inbox'); go(last && (last.view || folderOf(last.folderId)) ? last : inbox ? { folderId: inbox.id } : { view: 'all' }); } else { drawFolders(); drawTitle(); drawRows(); } scroll.focus({ preventScroll: true }); },
    settingsChanged() { layout(); drawFolders(); drawTitle(); drawRows(); if (!readerOpen()) reader.show(null); else if (reader.full()) reader.redraw(); else showChosen(); },
    async news(what) {
      if (what.has('folders') || what.has('accounts') || what.has('mail')) { drawFolders(); drawTitle(); }
      if (what.has('mail') || what.has('previews')) { reload(); reader.refresh(); }
      if (what.has('lists')) { searchFolders = await api('items', { kind: 'searchfolder' }).catch(() => []); drawFolders(); drawRows(); reader.refresh(); }
    },
    async start() { searchFolders = await api('items', { kind: 'searchfolder' }).catch(() => []); drawFolders(); },
    status: () => `${count(total)}${L('개', ' items')}${selected.size > 1 ? ` · ${L(`${selected.size}개 선택`, `${selected.size} selected`)}` : ''}`,
  };
}
