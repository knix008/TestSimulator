// Notes: coloured cards written in place.
import { api } from '../core.js';
import { attempt, ctx } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { iconButton, emptyHtml, textButton } from '../ui/formkit.js';
import { showMenu } from '../ui/menu.js';
import { listDate } from '../format.js';

export const NOTE_COLORS = ['yellow', 'green', 'blue', 'pink', 'purple', 'gray'];
const NAMES = () => ({ yellow: L('노랑', 'Yellow'), green: L('초록', 'Green'), blue: L('파랑', 'Blue'), pink: L('분홍', 'Pink'), purple: L('보라', 'Purple'), gray: L('회색', 'Grey') });

export function createNotesView(host) {
  let all = []; let search = ''; let current = null;
  host.innerHTML = `<div class="notes-view"><div class="pane-title">${icon('noteNew')}<b class="grow">${L('메모', 'Notes')}</b>${iconButton('new', 'plus', L('새 메모', 'New note'))}</div><div class="notes-board"></div></div>`;
  const board = host.querySelector('.notes-board');
  const load = attempt(async () => {
    all = (await api('items', { kind: 'note' })).sort((a, b) => Number(b.pinned ?? false) - Number(a.pinned ?? false) || (b.changed ?? 0) - (a.changed ?? 0));
    // The card being written in is left alone.
    if (!board.contains(document.activeElement)) draw();
    ctx.selectionChanged?.();
  });
  function draw() {
    const list = all.filter((x) => !search || x.text?.toLowerCase().includes(search.toLowerCase()));
    board.innerHTML = list.map((x) => `<article class="note note-${NOTE_COLORS.includes(x.color) ? x.color : 'yellow'}" data-id="${e(x.id)}"><header>${x.pinned ? icon('pin', 'icon tiny') : ''}<small class="grow">${x.changed ? e(listDate(x.changed)) : ''}</small>${iconButton('menu', 'more', L('메뉴', 'Menu'))}${iconButton('delete', 'trash', L('삭제', 'Delete'))}</header><textarea spellcheck="false" placeholder="${L('메모를 쓰세요', 'Write a note')}" aria-label="${L('메모', 'Note')}">${e(x.text ?? '')}</textarea></article>`).join('') || emptyHtml('notes', search ? L('찾은 메모가 없습니다', 'Nothing found') : L('메모가 없습니다', 'No notes'), '', search ? '' : textButton('new', 'plus', L('새 메모', 'New note')));
  }
  const create = attempt(async (text = '') => { document.activeElement?.blur?.(); const id = await api('putItem', { kind: 'note', item: { text, color: NOTE_COLORS[all.length % 3], changed: Date.now() } }); await load(); draw(); board.querySelector(`[data-id="${CSS.escape(id)}"] textarea`)?.focus(); });
  const remove = attempt(async (x) => { await api('deleteItem', { id: x.id }); document.activeElement?.blur?.(); ctx.done({ label: L('메모 삭제', 'Delete note'), undo: () => api('putItem', { kind: 'note', item: x }), redo: () => api('deleteItem', { id: x.id }) }); current = null; await load(); });
  let timer = 0;
  const keep = (area) => { const x = all.find((y) => y.id === area.closest('[data-id]')?.dataset.id); if (!x || x.text === area.value) return; x.text = area.value; x.changed = Date.now(); api('putItem', { kind: 'note', item: x }).catch(ctx.fail); };
  board.addEventListener('input', (event) => { clearTimeout(timer); timer = setTimeout(() => keep(event.target), 500); });
  board.addEventListener('focusin', (event) => { current = event.target.closest('[data-id]')?.dataset.id ?? null; ctx.selectionChanged?.(); });
  board.addEventListener('focusout', (event) => { if (event.target.matches('textarea')) { clearTimeout(timer); keep(event.target); } });
  host.addEventListener('click', (event) => {
    const b = event.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'new') { create(); return; }
    const x = all.find((y) => y.id === b.closest('[data-id]').dataset.id);
    if (b.dataset.act === 'delete') remove(x);
    if (b.dataset.act === 'menu') showMenu([...NOTE_COLORS.map((c) => ({ label: NAMES()[c], flag: `<span class="menu-swatch note-${c}"></span>`, checked: x.color === c, run: () => api('putItem', { kind: 'note', item: { ...x, color: c } }).then(load) })), 'sep',
      { label: x.pinned ? L('고정 해제', 'Unpin') : L('맨 앞에 고정', 'Pin to the front'), icon: 'pin', run: () => api('putItem', { kind: 'note', item: { ...x, pinned: !x.pinned } }).then(load) },
      { label: L('메일로 보내기', 'Send as mail'), icon: 'mailNew', run: () => ctx.compose({ kind: 'new', text: x.text, subject: x.text.split('\n')[0].slice(0, 80) }) },
      { label: L('할 일로 만들기', 'Make a task'), icon: 'taskNew', run: () => { const [first, ...rest] = x.text.split('\n'); api('putItem', { kind: 'task', item: { parent: 'tasks', title: first || L('메모', 'Note'), notes: rest.join('\n').trim(), steps: [] } }).then(() => ctx.notify('success', L('할 일에 추가했습니다', 'Added to your tasks'))); } },
      { label: L('인쇄…', 'Print…'), icon: 'print', run: () => import('../print.js').then((p) => p.printNotes([x])) },
      'sep', { label: L('삭제', 'Delete'), icon: 'trash', danger: true, run: () => remove(x) }], b);
  });
  return { el: host, commands: { newNote: () => create(), delete: () => { const x = all.find((y) => y.id === current); if (x) remove(x); }, print: () => import('../print.js').then((p) => p.printNotes(all)), refresh: load }, load, show: load, settingsChanged() {}, news(what) { if (what.has('notes')) load(); }, setSearch(text) { search = text.trim(); draw(); }, status: () => L(`메모 ${all.length}개`, `${all.length} notes`), hasSelection: () => Boolean(current) };
}
