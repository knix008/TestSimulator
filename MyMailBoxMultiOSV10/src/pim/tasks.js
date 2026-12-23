// Tasks: my day, important, planned, flagged mail and the user's lists; the chosen task's details on the right.
import { api } from '../core.js';
import { attempt, ctx } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { iconButton, textButton, emptyHtml, formHtml, readForm } from '../ui/formkit.js';
import { showMenu } from '../ui/menu.js';
import { confirmDialog, formDialog } from '../ui/dialog.js';
import { splitter } from '../ui/splitter.js';
import { catsHtml, toggleCat } from '../dialogs/people.js';
import { PALETTE, colorOf, collectionName, count, dayText, addDays, startOfDay, fromDay, dateText, wallText, DAYS } from '../format.js';

/** "보고서 내일" / "report tomorrow" → the title and the day meant. */
export function readTask(text, now = new Date()) {
  const rules = [[/(^|\s)(오늘|today)$/i, 0], [/(^|\s)(내일|tomorrow)$/i, 1], [/(^|\s)(모레)$/i, 2], [/(^|\s)(다음\s?주|next week)$/i, ((8 - now.getDay()) % 7) || 7]];
  for (const [re, n] of rules) if (re.test(text) && text.replace(re, '').trim()) return { title: text.replace(re, '').trim(), due: dayText(addDays(startOfDay(now), n)) };
  const m = /(^|\s)(\d{1,2})[/월]\s?(\d{1,2})일?$/.exec(text);
  if (m && text.replace(m[0], '').trim() && Number(m[2]) <= 12 && Number(m[3]) <= 31) { let d = new Date(now.getFullYear(), Number(m[2]) - 1, Number(m[3])); if (d < startOfDay(now)) d = new Date(d.getFullYear() + 1, d.getMonth(), d.getDate()); return { title: text.replace(m[0], '').trim(), due: dayText(d) }; }
  return { title: text.trim(), due: '' };
}

export function createTasksView(host) {
  const s = () => ctx.settings();
  let lists = []; let all = []; let mails = []; let place = 'today'; let current = null; let search = '';
  host.innerHTML = `<div class="people-grid tasks-grid"><aside class="folder-pane"><div class="pane-title">${icon('taskNew')}<span class="grow">${L('할 일', 'Tasks')}</span>${iconButton('add-list', 'plus', L('새 목록…', 'New list…'))}${iconButton('fold', 'panelLeft', L('왼쪽 창 접기', 'Hide the left pane'), { cls: 'panel-fold' })}</div><div class="folder-list"></div></aside><div class="split" data-split="folders"></div>
    <section class="list-pane"><div class="pane-title list-title"></div><form class="add-line task-add">${icon('plus')}<input type="text" placeholder="${L('할 일 추가 — 예: 보고서 내일', 'Add a task — e.g. report tomorrow')}" autocomplete="off"/></form><div class="task-list" tabindex="0"></div></section><section class="reader-pane task-card" hidden></section></div>`;
  const grid = host.querySelector('.tasks-grid');
  const side = host.querySelector('.folder-list');
  const listEl = host.querySelector('.task-list');
  const card = host.querySelector('.task-card');
  const VIEWS = () => [['today', 'today', L('오늘', 'Today')], ['important', 'star', L('중요', 'Important')], ['planned', 'calWeek', L('기한이 있는 일', 'Planned')], ['all', 'list', L('모두', 'All')], ['flagged', 'flag', L('플래그한 메일', 'Flagged mail')]];
  const inView = (x, v) => (v === 'today' ? x.due && x.due <= dayText(new Date()) : v === 'important' ? x.important : v === 'planned' ? Boolean(x.due) : v === 'all' ? true : x.parent === v);
  const shown = (v = place) => all.filter((x) => inView(x, v) && (!search || `${x.title} ${x.notes ?? ''}`.toLowerCase().includes(search.toLowerCase())));
  const load = attempt(async () => {
    [lists, all, mails] = await Promise.all([api('items', { kind: 'tasklist' }), api('items', { kind: 'task' }), api('messages', { view: 'flagged', limit: 200 }).then((r) => r.messages.filter((m) => m.flag === 1))]);
    current = all.find((x) => x.id === current?.id) ?? null;
    draw();
  });
  const save = attempt(async (x, reload = true) => { await api('putItem', { kind: 'task', item: x }); if (reload) await load(); });
  const dueHtml = (x) => { if (!x.due) return ''; const today = dayText(new Date()); return `<span class="task-due ${!x.done && x.due < today ? 'late' : x.due === today ? 'now' : ''}">${icon('today', 'icon tiny')}${e(x.due === today ? L('오늘', 'Today') : x.due === dayText(addDays(new Date(), 1)) ? L('내일', 'Tomorrow') : dateText(fromDay(x.due), { month: 'short', day: 'numeric', weekday: 'short' }))}</span>`; };
  function drawSide() {
    const row = (id, glyph, name, n, color = '') => `<div class="folder-row ${place === id ? 'on' : ''}" data-place="${e(id)}" style="--depth:0"><span class="twist"></span>${color ? `<i class="cat-dot" style="background:${color}"></i>` : icon(glyph)}<span class="grow">${e(name)}</span>${n ? `<b class="quiet">${count(n)}</b>` : ''}</div>`;
    side.innerHTML = VIEWS().map(([id, g, name]) => row(id, g, name, id === 'flagged' ? mails.length : all.filter((x) => !x.done && inView(x, id)).length)).join('') + `<div class="folder-section"><span class="section-head">${L('목록', 'Lists')}</span>${lists.map((l) => row(l.id, 'list', collectionName({ ...l, kind: 'tasklist' }), all.filter((x) => !x.done && x.parent === l.id).length, l.color || colorOf(l.id))).join('')}</div>`;
  }
  const nameOf = () => VIEWS().find((v) => v[0] === place)?.[2] ?? collectionName({ ...lists.find((l) => l.id === place), kind: 'tasklist' });
  const rowHtml = (x) => { const steps = x.steps ?? []; return `<div class="task-row ${x.done ? 'done' : ''} ${x.id === current?.id ? 'on' : ''}" data-id="${e(x.id)}" draggable="true"><button type="button" class="task-check" data-check title="${x.done ? L('다시 할 일로', 'Not done') : L('완료', 'Done')}">${icon(x.done ? 'check' : 'dot', 'icon tiny')}</button><span class="grow two-lines"><b>${e(x.title)}</b><small class="muted">${dueHtml(x)}${steps.length ? `<span>${steps.filter((t) => t.done).length}/${steps.length}</span>` : ''}${x.reminder ? icon('bell', 'icon tiny') : ''}${x.rrule ? icon('repeat', 'icon tiny') : ''}${x.notes ? icon('notes', 'icon tiny') : ''}${place in { today: 1, important: 1, planned: 1, all: 1 } ? `<span>${e(collectionName({ ...lists.find((l) => l.id === x.parent), kind: 'tasklist' }))}</span>` : ''}</small></span>${iconButton('star', 'star', L('중요', 'Important'), { on: x.important, cls: x.important ? 'gold' : '' })}</div>`; };
  function drawList() {
    const flagged = place === 'flagged';
    host.querySelector('.task-add').hidden = flagged;
    host.querySelector('.list-title').innerHTML = `${s().leftOpen ? '' : iconButton('unfold', 'panelLeft', L('왼쪽 창 펴기', 'Show the left pane'), { cls: 'panel-fold' })}<span class="grow list-name"><b>${e(nameOf())}</b> <small>${place === 'today' ? e(dateText(new Date(), { month: 'long', day: 'numeric', weekday: 'long' })) : ''}</small></span>${flagged ? '' : iconButton('show-done', 'eye', L('완료한 일 보이기', 'Show finished tasks'), { on: s().tasksDone })}`;
    if (flagged) { listEl.innerHTML = mails.map((m) => `<div class="task-row" data-mail="${m.id}"><button type="button" class="task-check" data-check title="${L('완료', 'Done')}">${icon('dot', 'icon tiny')}</button><span class="grow two-lines"><b>${e(m.subject || L('(제목 없음)', '(no subject)'))}</b><small class="muted"><span>${e(m.fromName || m.fromEmail)}</span>${m.flagDue ? dueHtml({ due: dayText(m.flagDue) }) : ''}</small></span></div>`).join('') || emptyHtml('flag', L('플래그한 메일이 없습니다', 'No flagged mail')); return; }
    const list = shown();
    const rank = (x) => (place === 'planned' || place === 'today' ? x.due : String(x.position ?? 0).padStart(9, '0'));
    const open = list.filter((x) => !x.done).sort((a, b) => rank(a).localeCompare(rank(b)) || Number(b.important ?? 0) - Number(a.important ?? 0));
    const done = list.filter((x) => x.done).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
    listEl.innerHTML = open.map(rowHtml).join('') + (s().tasksDone && done.length ? `<h4>${L('완료', 'Finished')} ${done.length}</h4>${done.slice(0, 200).map(rowHtml).join('')}` : '') || emptyHtml('check', search ? L('찾은 일이 없습니다', 'Nothing found') : L('할 일이 없습니다', 'Nothing to do'));
  }
  const REPEATS = () => [['', L('안 함', 'Never')], ['FREQ=DAILY', L('매일', 'Daily')], [`FREQ=WEEKLY;BYDAY=${DAYS.slice(1, 6).join(',')}`, L('평일마다', 'Weekdays')], ['FREQ=WEEKLY', L('매주', 'Weekly')], ['FREQ=MONTHLY', L('매월', 'Monthly')], ['FREQ=YEARLY', L('매년', 'Yearly')]];
  function drawCard() {
    card.hidden = !current;
    grid.classList.toggle('with-card', Boolean(current));
    const x = current;
    if (!x) { card.innerHTML = ''; return; }
    card.innerHTML = `<div class="pane-title"><span class="grow">${L('자세히', 'Details')}</span>${iconButton('delete', 'trash', L('삭제', 'Delete'))}${iconButton('close-card', 'close', L('닫기', 'Close'))}</div><div class="task-details"><input type="text" class="event-title" data-f="title" value="${e(x.title)}" aria-label="${L('할 일', 'Task')}"/>
      <div class="task-steps">${(x.steps ?? []).map((t, i) => `<div class="step-row" data-step="${i}"><input type="checkbox" ${t.done ? 'checked' : ''} data-step-done aria-label="${L('완료', 'Done')}"/><input type="text" value="${e(t.title ?? t.text ?? '')}" data-step-title/>${iconButton('drop-step', 'close', L('빼기', 'Remove'))}</div>`).join('')}${textButton('add-step', 'plus', L('단계 추가', 'Add a step'))}</div>
      <div class="form-rows">${formHtml([{ id: 'due', label: L('기한', 'Due'), icon: 'today', type: 'date', value: x.due }, { id: 'reminder', label: L('미리 알림', 'Reminder'), icon: 'bell', type: 'datetime-local', value: x.reminder ? wallText(x.reminder) : '' }, { id: 'rrule', label: L('반복', 'Repeat'), icon: 'repeat', type: 'select', value: x.rrule ?? '', options: REPEATS().some((r) => r[0] === (x.rrule ?? '')) ? REPEATS() : [...REPEATS(), [x.rrule, L('사용자 지정', 'Custom')]] }, { id: 'parent', label: L('목록', 'List'), icon: 'list', type: 'select', value: x.parent, options: lists.map((l) => [l.id, collectionName({ ...l, kind: 'tasklist' })]) }, { id: 'important', label: L('중요', 'Important'), icon: 'star', type: 'switch', value: x.important }])}</div><div class="task-cats">${catsHtml(x.categories)}</div><textarea data-f="notes" rows="6" placeholder="${L('메모', 'Notes')}">${e(x.notes ?? '')}</textarea><p class="muted">${x.done && x.doneAt ? `${L('완료', 'Finished')}: ${e(dateText(x.doneAt, { year: 'numeric', month: 'short', day: 'numeric' }))}` : ''}</p></div>`;
  }
  const draw = () => { drawSide(); drawList(); if (!card.contains(document.activeElement)) drawCard(); ctx.selectionChanged?.(); };
  const finish = attempt(async (x, done) => { await api('finishTask', { id: x.id, done }); ctx.done({ label: done ? L(`"${x.title}" 완료`, `“${x.title}” done`) : L('다시 할 일로', 'Not done'), undo: () => api('finishTask', { id: x.id, done: !done }), redo: () => api('finishTask', { id: x.id, done }) }); await load(); });
  const remove = attempt(async (x) => { await api('deleteItem', { id: x.id }); ctx.done({ label: L('할 일 삭제', 'Delete task'), undo: () => api('putItem', { kind: 'task', item: x }), redo: () => api('deleteItem', { id: x.id }) }); current = null; card.innerHTML = ''; await load(); });
  const takeCard = attempt(async () => {
    if (!current) return;
    const v = readForm(card);
    if (v.title === undefined) return;
    const steps = [...card.querySelectorAll('[data-step]')].map((r) => ({ title: r.querySelector('[data-step-title]').value, done: r.querySelector('[data-step-done]').checked })).filter((t) => t.title.trim());
    Object.assign(current, { ...v, title: v.title.trim() || current.title, reminder: v.reminder ? new Date(v.reminder).getTime() : 0, steps });
    await api('putItem', { kind: 'task', item: current });
    drawSide(); drawList();
  });
  card.addEventListener('change', takeCard);
  card.addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.target.matches('[data-step-title]')) { event.preventDefault(); takeCard().then(() => { current.steps.push({ title: '', done: false }); drawCard(); [...card.querySelectorAll('[data-step-title]')].pop()?.focus(); }); } });
  card.addEventListener('click', attempt(async (event) => {
    if (toggleCat(event, current)) { await save(current, false); return; }
    const act = event.target.closest('[data-act]')?.dataset.act;
    if (act === 'close-card') { current = null; drawCard(); drawList(); } else if (act === 'delete') await remove(current);
    else if (act === 'add-step') { await takeCard(); (current.steps ??= []).push({ title: '', done: false }); drawCard(); [...card.querySelectorAll('[data-step-title]')].pop()?.focus(); } else if (act === 'drop-step') { event.target.closest('[data-step]').remove(); await takeCard(); }
  }));
  host.querySelector('.task-add').addEventListener('submit', attempt(async (event) => {
    event.preventDefault();
    const input = event.target.querySelector('input');
    const { title, due } = readTask(input.value);
    if (!title) return;
    input.value = '';
    const parent = lists.some((l) => l.id === place) ? place : 'tasks';
    await api('putItem', { kind: 'task', item: { parent, title, due: due || (place === 'today' || place === 'planned' ? dayText(new Date()) : ''), important: place === 'important', done: false, steps: [], notes: '', position: -all.length } });
    await load();
  }));
  listEl.addEventListener('click', attempt(async (event) => {
    const r = event.target.closest('.task-row');
    if (!r) return;
    if (r.dataset.mail) { const m = mails.find((x) => String(x.id) === r.dataset.mail); if (event.target.closest('[data-check]')) { await api('update', { ids: [m.id], changes: { flag: 2 } }); await load(); } else ctx.openMessage(m); return; }
    const x = all.find((y) => y.id === r.dataset.id);
    if (event.target.closest('[data-check]')) { await finish(x, !x.done); return; }
    if (event.target.closest('[data-act="star"]')) { x.important = !x.important; await save(x); return; }
    current = x; drawList(); drawCard(); ctx.selectionChanged?.();
  }));
  listEl.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const x = all.find((y) => y.id === event.target.closest('[data-id]')?.dataset.id);
    if (!x) return;
    const due = (label, d) => ({ label, icon: 'today', run: () => save({ ...x, due: d }) });
    showMenu([{ label: x.done ? L('다시 할 일로', 'Not done') : L('완료', 'Done'), icon: 'check', run: () => finish(x, !x.done) }, { label: L('중요', 'Important'), icon: 'star', checked: x.important, run: () => save({ ...x, important: !x.important }) },
      { label: L('기한', 'Due'), icon: 'calWeek', items: [due(L('오늘', 'Today'), dayText(new Date())), due(L('내일', 'Tomorrow'), dayText(addDays(new Date(), 1))), due(L('일주일 뒤', 'In a week'), dayText(addDays(new Date(), 7))), { ...due(L('없음', 'None'), ''), icon: 'close' }] },
      { label: L('목록으로 이동', 'Move to list'), icon: 'moveTo', items: lists.map((l) => ({ label: collectionName({ ...l, kind: 'tasklist' }), icon: 'list', checked: l.id === x.parent, run: () => save({ ...x, parent: l.id }) })) },
      { label: L('일정으로 만들기…', 'Make an event…'), icon: 'eventNew', run: () => ctx.newEvent({ title: x.title, description: x.notes ?? '', ...(x.due ? { allDay: true, start: x.due, end: dayText(addDays(fromDay(x.due), 1)) } : {}) }) },
      'sep', { label: L('삭제', 'Delete'), icon: 'trash', key: 'Delete', danger: true, run: () => remove(x) }], { left: event.clientX, top: event.clientY });
  });
  // Tasks are put in another order, or into another list, by dragging.
  let dragging = null;
  listEl.addEventListener('dragstart', (event) => { const r = event.target.closest?.('[data-id]'); if (r) { dragging = all.find((x) => x.id === r.dataset.id); event.dataTransfer.setData('text/plain', dragging.title); event.dataTransfer.effectAllowed = 'move'; } });
  listEl.addEventListener('dragend', () => { dragging = null; host.querySelectorAll('.drop').forEach((x) => x.classList.remove('drop')); });
  const over = (event, selector) => { const r = dragging && event.target.closest?.(selector); host.querySelectorAll('.drop').forEach((x) => x !== r && x.classList.remove('drop')); if (r) { event.preventDefault(); r.classList.add('drop'); } return r; };
  listEl.addEventListener('dragover', (event) => over(event, '[data-id]'));
  side.addEventListener('dragover', (event) => over(event, '[data-place]'));
  listEl.addEventListener('drop', attempt(async (event) => {
    const r = over(event, '[data-id]'); if (!r || !dragging || r.dataset.id === dragging.id) return;
    const ids = [...listEl.querySelectorAll('.task-row[data-id]:not(.done)')].map((x) => x.dataset.id).filter((id) => id !== dragging.id);
    ids.splice(ids.indexOf(r.dataset.id), 0, dragging.id);
    for (const [position, id] of ids.entries()) { const x = all.find((y) => y.id === id); if (x && x.position !== position) { x.position = position; await api('putItem', { kind: 'task', item: x }); } }
    await load();
  }));
  side.addEventListener('drop', attempt(async (event) => { const r = over(event, '[data-place]'); if (!r || !dragging) return; const id = r.dataset.place; const x = { ...dragging }; if (lists.some((l) => l.id === id)) x.parent = id; else if (id === 'today') x.due = dayText(new Date()); else if (id === 'important') x.important = true; else return; await save(x); }));
  listEl.addEventListener('keydown', (event) => {
    const rows = [...listEl.querySelectorAll('.task-row[data-id]')]; const i = rows.findIndex((r) => r.dataset.id === current?.id);
    const n = { ArrowDown: i + 1, ArrowUp: i - 1 }[event.key];
    if (n !== undefined && rows[n]) { event.preventDefault(); current = all.find((x) => x.id === rows[n].dataset.id); drawList(); drawCard(); ctx.selectionChanged?.(); }
    if (event.key === ' ' && current) { event.preventDefault(); finish(current, !current.done); }
  });
  const listForm = attempt(async (l) => {
    const v = await formDialog({ title: l ? L('목록 이름 바꾸기', 'Rename the list') : L('새 목록', 'New list'), icon: 'list', fields: [{ id: 'name', label: L('이름', 'Name'), icon: 'edit', value: l ? collectionName({ ...l, kind: 'tasklist' }) : '', autofocus: true }] });
    if (!v?.name.trim()) return;
    const id = await api('putItem', { kind: 'tasklist', item: { color: PALETTE[lists.length % PALETTE.length], ...l, name: v.name.trim() } });
    if (!l) place = id;
    await load();
  });
  side.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const l = lists.find((x) => x.id === event.target.closest('[data-place]')?.dataset.place);
    if (l) showMenu([{ label: L('이름 바꾸기…', 'Rename…'), icon: 'edit', run: () => listForm(l) }, { label: L('색', 'Colour'), icon: 'palette', items: PALETTE.map((c) => ({ label: c, flag: `<span class="menu-swatch" style="background:${c}"></span>`, checked: l.color === c, run: () => api('putItem', { kind: 'tasklist', item: { ...l, color: c } }).then(load) })) }, 'sep', { label: L('목록 삭제', 'Delete the list'), icon: 'trash', danger: true, disabled: l.id === 'tasks', run: attempt(async () => { if (await confirmDialog({ title: L('목록 삭제', 'Delete list'), message: L(`"${l.name}" 목록과 그 안의 할 일을 지울까요?`, `Delete “${l.name}” and its tasks?`), detail: L('되돌릴 수 없습니다.', 'This cannot be undone.'), yes: L('삭제', 'Delete'), danger: true, icon: 'trash' }) === 'yes') { await api('deleteItem', { id: l.id }); place = 'all'; await load(); } }) }], { left: event.clientX, top: event.clientY });
  });
  host.addEventListener('click', (event) => {
    const act = event.target.closest('[data-act]')?.dataset.act;
    if (act === 'fold' || act === 'unfold') ctx.updateSettings({ leftOpen: act === 'unfold' });
    if (act === 'add-list') listForm(null);
    if (act === 'show-done') { ctx.updateSettings({ tasksDone: !s().tasksDone }, { quiet: true }); drawList(); }
    const r = event.target.closest('.folder-row');
    if (r) { place = r.dataset.place; current = null; draw(); drawCard(); }
  });
  splitter(host.querySelector('.split'), { get: () => s().leftWidth, set: (v) => grid.style.setProperty('--folders', `${v}px`), done: (v) => ctx.updateSettings({ leftWidth: v }, { quiet: true }), min: 180, max: 480 });
  const layout = () => { grid.classList.toggle('no-folders', !s().leftOpen); grid.style.setProperty('--folders', `${s().leftWidth}px`); };
  const commands = { newTask: () => host.querySelector('.task-add input').focus(), newList: () => listForm(null), delete: () => { if (current) remove(current); }, print: () => import('../print.js').then((p) => p.printTasks(shown().filter((x) => s().tasksDone || !x.done), nameOf())), refresh: load };
  return { el: host, commands, load, go: (id) => { place = id; return load(); }, show() { layout(); load(); }, settingsChanged() { layout(); if (lists.length) draw(); }, news(what) { if (what.has('tasks') || what.has('mail') || what.has('lists')) load(); }, setSearch(text) { search = text.trim(); drawList(); }, status: () => L(`할 일 ${all.filter((x) => !x.done).length}개`, `${all.filter((x) => !x.done).length} open tasks`), hasSelection: () => Boolean(current) };
}
