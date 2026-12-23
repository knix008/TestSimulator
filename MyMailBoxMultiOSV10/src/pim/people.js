// People: address books and groups on the left, the list by letter, the chosen person's card.
import { api } from '../core.js';
import { attempt, ctx } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { iconButton, textButton, emptyHtml } from '../ui/formkit.js';
import { showMenu } from '../ui/menu.js';
import { confirmDialog } from '../ui/dialog.js';
import { openDialogKind } from '../dialogs/open.js';
import { avatarHtml, KIND_NAMES } from '../dialogs/people.js';
import { splitter } from '../ui/splitter.js';
import { exportItems, importFiles } from '../mail/files.js';
import { categoryName, collectionName, dateText, fromDay, listDate, count } from '../format.js';
import { clipboardWrite, openExternal } from '../platform/native.js';

const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
/** The heading a name stands under: its first consonant in Korean, else its first letter. */
export function letterOf(name) {
  const c = String(name ?? '').trim()[0] ?? '#';
  const code = c.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return CHO[Math.floor((code - 0xac00) / 588)].replace('ㄲ', 'ㄱ').replace('ㄸ', 'ㄷ').replace('ㅃ', 'ㅂ').replace('ㅆ', 'ㅅ').replace('ㅉ', 'ㅈ');
  return /[a-z]/i.test(c) ? c.toUpperCase() : '#';
}
/** Whether the text is in the name, also by first consonants (ㅎㄱㄷ finds 홍길동). */
export function nameHas(name, text) {
  const q = text.toLowerCase();
  if (String(name).toLowerCase().includes(q)) return true;
  return /^[ㄱ-ㅎ]+$/.test(text) && [...String(name)].map((c) => { const n = c.charCodeAt(0) - 0xac00; return n >= 0 && n < 11172 ? CHO[Math.floor(n / 588)] : c; }).join('').includes(text);
}

export function createPeopleView(host) {
  const s = () => ctx.settings();
  let books = []; let all = []; let place = 'all'; let current = null; let search = '';
  host.innerHTML = `<div class="people-grid"><aside class="folder-pane"><div class="pane-title">${icon('people')}<span class="grow">${L('연락처', 'People')}</span>${iconButton('add-book', 'plus', L('주소록 추가…', 'Add an address book…'))}</div><div class="folder-list"></div></aside><div class="split" data-split="folders"></div>
    <section class="list-pane"><div class="pane-title list-title"></div><div class="people-list" tabindex="0" role="listbox"></div></section><div class="split" data-split="list"></div><section class="reader-pane person-card"></section></div>`;
  const grid = host.querySelector('.people-grid');
  const side = host.querySelector('.folder-list');
  const listEl = host.querySelector('.people-list');
  const card = host.querySelector('.person-card');
  const sortName = (c) => (s().peopleSort === 'company' ? c.company || '\uffff' : s().peopleSort === 'last' ? `${c.lastName || c.name} ${c.firstName ?? ''}` : c.name) || '';
  const shown = () => all.filter((c) => (place === 'all' ? true : place === 'favorite' ? c.favorite : place === 'groups' ? c.group : place.startsWith('group:') ? memberOf(c, place.slice(6)) : c.parent === place))
    .filter((c) => !search || nameHas(c.name, search) || `${c.company ?? ''} ${c.nickname ?? ''} ${c.notes ?? ''} ${[...(c.emails ?? []), ...(c.phones ?? [])].map((x) => x.value).join(' ')}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => sortName(a).localeCompare(sortName(b), L('ko', 'en')));
  const memberOf = (c, id) => { const g = all.find((x) => x.id === id); return Boolean(g?.members?.some((m) => c.emails?.some((x) => x.value.toLowerCase() === (m.email ?? m).toLowerCase()))); };
  const load = attempt(async () => { [books, all] = await Promise.all([api('items', { kind: 'book' }), api('items', { kind: 'contact' })]); current = all.find((c) => c.id === current?.id) ?? null; draw(); });
  function drawSide() {
    const row = (id, glyph, name, n, extra = '') => `<div class="folder-row ${place === id ? 'on' : ''}" data-place="${e(id)}" style="--depth:0"><span class="twist"></span>${icon(glyph)}<span class="grow">${e(name)}</span>${n ? `<b class="quiet">${count(n)}</b>` : ''}${extra}</div>`;
    side.innerHTML = row('all', 'people', L('모든 연락처', 'All contacts'), all.length) + row('favorite', 'star', L('즐겨찾기', 'Favorites'), all.filter((c) => c.favorite).length)
      + `<div class="folder-section"><span class="section-head">${L('주소록', 'Address books')}</span>${books.map((b) => row(b.id, b.source?.kind === 'carddav' ? 'server' : 'contactCard', collectionName({ ...b, kind: 'book' }), all.filter((c) => c.parent === b.id).length)).join('')}</div>`
      + (all.some((c) => c.group) ? `<div class="folder-section"><span class="section-head">${L('그룹', 'Groups')}</span>${all.filter((c) => c.group).map((g) => row(`group:${g.id}`, 'people', g.name, g.members?.length ?? 0)).join('')}</div>` : '');
  }
  function drawList() {
    const list = shown();
    host.querySelector('.list-title').innerHTML = `<span class="grow list-name"><b>${e(search ? L('검색 결과', 'Search results') : place === 'all' ? L('모든 연락처', 'All contacts') : place === 'favorite' ? L('즐겨찾기', 'Favorites') : all.find((c) => `group:${c.id}` === place)?.name ?? collectionName({ ...books.find((b) => b.id === place), kind: 'book' }))}</b> <small>${count(list.length)}</small></span>${iconButton('sort', 'sort', L('정렬', 'Sort'))}`;
    let letter = '';
    listEl.innerHTML = list.map((c) => { const l = s().peopleSort === 'company' ? c.company || L('회사 없음', 'No company') : letterOf(sortName(c)); const head = l === letter ? '' : `<h4>${e(l)}</h4>`; letter = l; return `${head}<div class="person-row ${c.id === current?.id ? 'on' : ''}" role="option" aria-selected="${c.id === current?.id}" data-id="${e(c.id)}">${avatarHtml(c)}<span class="grow two-lines"><b>${e(c.name)}</b><small class="muted">${e(c.group ? L(`구성원 ${c.members?.length ?? 0}명`, `${c.members?.length ?? 0} members`) : [c.job, c.company].filter(Boolean).join(' · ') || c.emails?.[0]?.value || c.phones?.[0]?.value || '')}</small></span>${c.favorite ? icon('star', 'icon tiny gold') : ''}</div>`; }).join('') || emptyHtml('people', search ? L('찾은 사람이 없습니다', 'Nobody found') : L('연락처가 없습니다', 'No contacts'), '', `<span class="empty-actions">${textButton('new', 'personAdd', L('새 연락처', 'New contact'))}${textButton('import', 'importFile', L('파일에서 가져오기', 'Import from a file'))}</span>`);
  }
  const drawCard = attempt(async () => {
    const c = current;
    if (!c) { card.innerHTML = emptyHtml('contactCard', L('사람을 고르세요', 'Choose a person')); return; }
    const line = (glyph, name, html) => `<div class="card-line">${icon(glyph)}<span class="muted">${e(name)}</span><span class="grow">${html}</span></div>`;
    const cats = (c.categories ?? []).map((id) => ctx.state.categories.find((x) => x.id === id)).filter(Boolean).map((x) => `<span class="cat-chip" style="--cat:${x.color}"><i></i><span>${e(categoryName(x))}</span></span>`).join('');
    card.innerHTML = `<div class="card-top">${avatarHtml(c, 'huge')}<div><h2>${e(c.name)}${iconButton('favorite', 'star', L('즐겨찾기', 'Favorite'), { on: c.favorite, cls: c.favorite ? 'gold' : '' })}</h2><p class="muted">${e([c.job, c.department, c.company].filter(Boolean).join(' · '))}</p>${cats}</div></div>
      <div class="card-actions">${textButton('mail', 'mailNew', L('메일 쓰기', 'Write mail'))}${c.group ? '' : textButton('meet', 'meeting', L('모임 만들기', 'New meeting'))}${textButton('edit', 'edit', L('편집', 'Edit'))}${textButton('share', 'attach', L('명함 보내기', 'Send card'))}${textButton('print', 'print', L('인쇄', 'Print'))}${textButton('delete', 'trash', L('삭제', 'Delete'), { cls: 'danger' })}</div>
      <div class="card-lines">${(c.emails ?? []).map((x) => line('mail', KIND_NAMES()[x.kind] ?? '', `<button type="button" class="link-button" data-mail="${e(x.value)}">${e(x.value)}</button>${iconButton('copy', 'copy', L('복사', 'Copy'))}`)).join('')}${(c.phones ?? []).map((x) => line('phone', KIND_NAMES()[x.kind] ?? '', `<a href="tel:${e(x.value.replace(/[^\d+*#]/g, ''))}">${e(x.value)}</a>`)).join('')}${(c.addresses ?? []).map((x) => line('place', KIND_NAMES()[x.kind] ?? '', e(x.value))).join('')}${c.birthday ? line('cake', L('생일', 'Birthday'), `${e(dateText(fromDay(c.birthday), { month: 'long', day: 'numeric', ...(c.birthday.startsWith('1604') ? {} : { year: 'numeric' }) }))}${iconButton('birthday', 'eventNew', L('해마다 일정으로 넣기', 'Add to the calendar every year'))}`) : ''}${c.web ? line('globe', L('웹', 'Web'), `<button type="button" class="link-button" data-web="${e(c.web)}">${e(c.web)}</button>`) : ''}${c.group ? (c.members ?? []).map((m) => line('user', '', `<button type="button" class="link-button" data-mail="${e(m.email ?? m)}">${e(m.name ? `${m.name} <${m.email}>` : m.email ?? m)}</button>`)).join('') : ''}${c.notes ? line('notes', L('메모', 'Notes'), `<pre>${e(c.notes)}</pre>`) : ''}</div><div class="card-mail"></div>`;
    const address = c.emails?.[0]?.value;
    if (!address) return;
    const r = await api('messages', { view: 'all', search: `from:${address}`, limit: 5 });
    if (current !== c || !r.messages.length) return;
    card.querySelector('.card-mail').innerHTML = `<h4 class="form-title">${icon('mail')}<span>${L('최근 메일', 'Recent mail')}</span></h4>${r.messages.map((m) => `<button type="button" class="pick-row flat" data-message="${m.id}">${icon(m.seen ? 'mailOpen' : 'mailUnread')}<span class="grow ellipsis">${e(m.subject || L('(제목 없음)', '(no subject)'))}</span><small class="muted">${e(listDate(m.date))}</small></button>`).join('')}`;
    card.querySelector('.card-mail').onclick = (event) => { const m = r.messages.find((x) => String(x.id) === event.target.closest('[data-message]')?.dataset.message); if (m) ctx.openMessage(m); };
  });
  const draw = () => { drawSide(); drawList(); drawCard(); ctx.selectionChanged?.(); };
  const pick = (id) => { current = all.find((c) => c.id === id) ?? null; drawList(); drawCard(); ctx.selectionChanged?.(); };
  const edit = attempt(async (c) => { const id = await openDialogKind(c.group ? 'group' : 'contact', { item: c }); if (!id) return; if (id === 'deleted') current = null; else current = { id }; await load(); });
  const create = (item = {}) => edit({ parent: books.some((b) => b.id === place) ? place : 'contacts', ...item });
  const remove = attempt(async (c) => {
    if (await confirmDialog({ title: L('삭제', 'Delete'), message: L(`"${c.name}"을(를) 삭제할까요?`, `Delete “${c.name}”?`), yes: L('삭제', 'Delete'), danger: true, icon: 'trash' }) !== 'yes') return;
    await api('deleteItem', { id: c.id });
    ctx.done({ label: L('연락처 삭제', 'Delete contact'), undo: () => api('putItem', { kind: 'contact', item: c }), redo: () => api('deleteItem', { id: c.id }) });
    current = null; await load();
  });
  const mail = (c) => ctx.compose({ kind: 'new', to: c.group ? [{ name: c.name, email: `group:${c.id}` }] : c.emails?.[0] ? [{ name: c.name, email: c.emails[0].value }] : [] });
  const act = attempt(async (id, el) => {
    const c = current;
    if (id === 'new') create(); else if (id === 'import') await commands.import();
    else if (id === 'mail') mail(c); else if (id === 'edit') await edit(c); else if (id === 'delete') await remove(c);
    else if (id === 'print') (await import('../print.js')).printPeople([c]);
    else if (id === 'favorite') { await api('putItem', { kind: 'contact', item: { ...c, favorite: !c.favorite } }); await load(); } else if (id === 'meet') ctx.newEvent({ attendees: (c.emails ?? []).slice(0, 1).map((x) => ({ name: c.name, email: x.value, status: 'NEEDS-ACTION', optional: false })) });
    else if (id === 'share') { const x = await api('exportItems', { format: 'vcf', id: c.id }); ctx.compose({ kind: 'new', subject: c.name, attachments: [{ name: `${c.name}.vcf`, mime: 'text/vcard', data: x.data }] }); } else if (id === 'copy') { await clipboardWrite(el.parentElement.querySelector('[data-mail]').dataset.mail); ctx.notify('success', L('복사했습니다', 'Copied')); } else if (id === 'birthday') {
      const now = new Date(); const d = c.birthday.slice(4);
      await api('saveEvent', { event: { title: L(`${c.name} 생일`, `${c.name}’s birthday`), calendarId: 'calendar', allDay: true, start: `${now.getFullYear()}${d}`, end: nextDay(`${now.getFullYear()}${d}`), rrule: 'FREQ=YEARLY', reminder: 1440, showAs: 'free', attendees: [], importance: 1 }, scope: 'all', key: '', invite: false });
      ctx.notify('success', L('생일을 일정에 넣었습니다', 'Added to the calendar'));
    }
  });
  const nextDay = (text) => { const d = fromDay(text); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  host.addEventListener('click', (event) => {
    const b = event.target.closest('[data-act]');
    const id = b?.dataset.act;
    if (id === 'sort') showMenu([['name', L('이름', 'Name'), 'user'], ['last', L('성', 'Last name'), 'people'], ['company', L('회사', 'Company'), 'work']].map(([v, name, g]) => ({ label: name, icon: g, checked: s().peopleSort === v, run: () => { ctx.updateSettings({ peopleSort: v }, { quiet: true }); drawList(); } })), b);
    else if (id === 'add-book') openDialogKind('collection', { contacts: true }).then((x) => x && load());
    else if (id) act(id, b);
    const address = event.target.closest('[data-mail]')?.dataset.mail;
    if (address) ctx.compose({ kind: 'new', to: [{ name: current?.group ? '' : current?.name, email: address }] });
    const web = event.target.closest('[data-web]')?.dataset.web;
    if (web) openExternal(/^https?:/i.test(web) ? web : `https://${web}`);
  });
  side.addEventListener('click', (event) => { const r = event.target.closest('[data-place]'); if (r) { place = r.dataset.place; if (place.startsWith('group:')) current = all.find((c) => c.id === place.slice(6)); drawSide(); drawList(); drawCard(); } });
  side.addEventListener('contextmenu', (event) => {
    const r = event.target.closest('[data-place]');
    event.preventDefault();
    const b = books.find((x) => x.id === r?.dataset.place);
    const g = all.find((x) => `group:${x.id}` === r?.dataset.place);
    if (g) { event.stopPropagation(); showMenu([{ label: L('그룹에 메일 쓰기', 'Write to the group'), icon: 'mailNew', run: () => mail(g) }, { label: L('편집…', 'Edit…'), icon: 'edit', run: () => edit(g) }, 'sep', { label: L('삭제', 'Delete'), icon: 'trash', danger: true, run: () => remove(g) }], { left: event.clientX, top: event.clientY }); return; }
    if (b) event.stopPropagation();
    if (b) showMenu([
      { label: L('이름 바꾸기…', 'Rename…'), icon: 'edit', run: () => openDialogKind('collection', { contacts: true, item: b }).then((x) => x && load()) },
      { label: L('vCard로 내보내기…', 'Export as vCard…'), icon: 'exportFile', run: attempt(() => exportItems('vcf', { parent: b.id })) }, { label: L('CSV로 내보내기…', 'Export as CSV…'), icon: 'sheetFile', run: attempt(() => exportItems('csv', { parent: b.id })) },
      { label: L('파일에서 가져오기…', 'Import from a file…'), icon: 'importFile', run: attempt(async () => { await importFiles({ accept: '.vcf,.csv', parent: b.id }); await load(); }) },
      'sep', { label: L('주소록 삭제', 'Delete the address book'), icon: 'trash', danger: true, disabled: b.id === 'contacts', run: attempt(async () => { if (await confirmDialog({ title: L('주소록 삭제', 'Delete address book'), message: L(`"${b.name}" 주소록과 그 안의 연락처를 지울까요?`, `Delete “${b.name}” and its contacts?`), detail: b.source?.kind === 'carddav' ? L('서버의 연락처는 남습니다.', 'The contacts on the server stay.') : L('되돌릴 수 없습니다.', 'This cannot be undone.'), yes: L('삭제', 'Delete'), danger: true, icon: 'trash' }) === 'yes') { await api('deleteItem', { id: b.id }); place = 'all'; await load(); } }) },
    ], { left: event.clientX, top: event.clientY });
  });
  listEl.addEventListener('click', (event) => { const r = event.target.closest('[data-id]'); if (r) pick(r.dataset.id); });
  listEl.addEventListener('dblclick', (event) => { if (event.target.closest('[data-id]') && current) edit(current); });
  listEl.addEventListener('contextmenu', (event) => { const r = event.target.closest('[data-id]'); event.preventDefault(); if (!r) return; pick(r.dataset.id); showMenu([{ label: L('메일 쓰기', 'Write mail'), icon: 'mailNew', run: () => mail(current) }, { label: L('편집…', 'Edit…'), icon: 'edit', key: 'Enter', run: () => edit(current) }, { label: L('파일로 저장…', 'Save as a file…'), icon: 'save', run: attempt(() => exportItems('vcf', { id: current.id })) }, 'sep', { label: L('삭제', 'Delete'), icon: 'trash', key: 'Delete', danger: true, run: () => remove(current) }], { left: event.clientX, top: event.clientY }); });
  listEl.addEventListener('keydown', (event) => {
    const list = shown(); const i = list.findIndex((c) => c.id === current?.id);
    const n = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: list.length - 1 }[event.key];
    if (n !== undefined && list[n]) { event.preventDefault(); pick(list[n].id); listEl.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); }
    if (event.key === 'Enter' && current) { event.preventDefault(); edit(current); }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) { const c = list.find((x) => nameHas(String(x.name)[0] ?? '', event.key)); if (c) { pick(c.id); listEl.querySelector('.on')?.scrollIntoView({ block: 'center' }); } }
  });
  splitter(host.querySelector('[data-split="folders"]'), { get: () => s().leftWidth, set: (v) => grid.style.setProperty('--folders', `${v}px`), done: (v) => ctx.updateSettings({ leftWidth: v }, { quiet: true }), min: 180, max: 480 });
  splitter(host.querySelector('[data-split="list"]'), { get: () => s().listWidth, set: (v) => grid.style.setProperty('--list', `${v}px`), done: (v) => ctx.updateSettings({ listWidth: v }, { quiet: true }), min: 260, max: () => grid.clientWidth - 560 });
  const layout = () => { grid.classList.toggle('no-folders', !s().leftOpen); grid.style.setProperty('--folders', `${s().leftWidth}px`); grid.style.setProperty('--list', `${Math.max(260, Math.min(s().listWidth, grid.clientWidth - (s().leftOpen ? s().leftWidth : 0) - 330 || 360))}px`); };
  new ResizeObserver(layout).observe(grid);
  const commands = {
    newContact: () => create(), newGroup: () => edit({ group: true, name: '', members: [], parent: 'contacts' }), delete: () => { if (current) remove(current); }, print: () => import('../print.js').then((p) => p.printPeople(shown())),
    import: attempt(async () => { await importFiles({ accept: '.vcf,.csv', parent: books.some((b) => b.id === place) ? place : 'contacts' }); await load(); }), refresh: attempt(async () => { await api('refreshCollections'); await load(); }),
    mailTo: () => { if (current) mail(current); }, edit: () => { if (current) edit(current); },
  };
  return { el: host, commands, load, pick, show() { layout(); load(); listEl.focus({ preventScroll: true }); }, settingsChanged() { layout(); if (books.length) draw(); }, news(what) { if (what.has('contacts') || what.has('lists')) load(); }, setSearch(text) { search = text.trim(); drawList(); }, status: () => L(`연락처 ${count(shown().length)}개`, `${count(shown().length)} contacts`), hasSelection: () => Boolean(current), create };
}
