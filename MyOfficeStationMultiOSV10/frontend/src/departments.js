// Departments: a tree as deep as the company, beside the list of people.
import { L, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, confirm, dialog, esc, say } from './ui.js';
import { del, get, post, put } from './api.js';

/** `path` is that department or below it. */
export const under = (path, top) => path === top || path.startsWith(`${top}/`);
const depth = (d) => d.path.split('/').length - 1;
const folded = new Set();
/** For fields where the way can be typed. */
export const choices = (all, id = 'ways') => `<datalist id="${id}">${all.map((d) => `<option value="${esc(d.path)}">`).join('')}</datalist>`;
export const load = () => get('departments').catch(() => []);
/** Suggestions for the filter of another view. */
export const suggest = async (host) => { const all = await load(); const at = $('#ways', host); if (at) at.innerHTML = all.map((d) => `<option value="${esc(d.path)}">`).join(''); };
const options = (all, chosen, without) => `<option value="0">${L('(맨 위)', '(top)')}</option>${all.filter((d) => !without || !under(d.path, without)).map((d) => `<option value="${d.id}" ${d.id === chosen ? 'selected' : ''}>${'\u2003'.repeat(depth(d))}${esc(d.name)}</option>`).join('')}`;

export function tree(all, chosen, total, edit) {
  const parents = new Set(all.map((d) => d.parent));
  const hidden = (d) => all.some((x) => folded.has(x.id) && x.id !== d.id && under(d.path, x.path));
  const row = (path, label, n, level, more = '', kind = '') => `<div class="branch" style="--level:${level}">${more || '<i></i>'}<button type="button" data-way="${esc(path)}" class="${path === chosen ? 'on' : ''}" title="${esc(path || label)}"><span>${esc(label)}</span>${kind ? `<small>${esc(kind)}</small>` : ''}<em>${n}</em></button></div>`;
  const at = all.find((d) => d.path === chosen);
  return `<header><h2>${L('부서', 'Departments')}</h2>${edit ? `<span class="tools">${button('dep-new', 'plus', L('부서 추가', 'Add a department'), { text: false, cls: 'bare' })}${button('dep-edit', 'pen', L('부서 바꾸기', 'Change the department'), { text: false, cls: 'bare', off: !at })}${button('dep-del', 'trash', L('부서 삭제', 'Delete the department'), { text: false, cls: 'bare', off: !at })}</span>` : ''}</header>
    <div class="branches">${row('', L('모든 사용자', 'Everybody'), total, 0)}${all.filter((d) => !hidden(d)).map((d) => row(d.path, d.name, d.total, depth(d) + 1, parents.has(d.id) ? `<button type="button" class="fold ${folded.has(d.id) ? 'shut' : ''}" data-fold="${d.id}" aria-label="${L('접기·펴기', 'Fold')}" aria-expanded="${!folded.has(d.id)}">${icon('down')}</button>` : '', d.kind)).join('')}</div>`;
}
/** True when the tree has to be drawn again. */
export function fold(e) { const id = Number(e.target.closest('[data-fold]')?.dataset.fold); if (!id) return false; if (folded.has(id)) folded.delete(id); else folded.add(id); return true; }

/** Makes one, below `parent`, or changes `d`. Answers its way. */
export async function edit(all, d, parent = 0) {
  let out = null; const kinds = [...new Set([...all.map((x) => x.kind).filter(Boolean), ...L('본사 지사 사업부 본부 실 부 팀 파트 지점 현장', 'Head office,Branch,Division,Department,Section,Team,Site').split(/[ ,](?=\S)/)])];
  const f = (label, inner) => `<label class="field"><span>${label}</span>${inner}</label>`;
  await dialog({
    id: 'department', icon: 'tree', title: d ? L('부서 바꾸기', 'Change the department') : L('부서 추가', 'Add a department'), width: 500,
    body: `${f(L('이름', 'Name'), `<input data-k="name" value="${esc(d?.name)}" maxlength="60" autofocus>`)}${f(L('상위 부서', 'Belongs to'), `<select data-k="parent">${options(all, d?.parent ?? parent, d?.path)}</select>`)}${f(L('단계 이름', 'Kind of level'), `<input data-k="kind" value="${esc(d?.kind)}" maxlength="40" list="kinds" placeholder="${L('본부, 팀, 파트처럼', 'Division, team, …')}"><datalist id="kinds">${kinds.map((k) => `<option value="${esc(k)}">`).join('')}</datalist>`)}${f(L('부서 코드', 'Code'), `<input data-k="code" value="${esc(d?.code)}" maxlength="40">`)}${f(L('순서', 'Order'), `<input type="number" data-k="place" value="${d?.place ?? 0}" min="0" max="100000">`)}
      <p class="note">${icon('info')}<span>${L('단계는 12단계까지 만들 수 있습니다. 이름을 바꾸거나 다른 부서 아래로 옮기면 속한 사람도 함께 옮겨집니다. 순서가 작은 부서가 위에 나옵니다.', 'Up to 12 levels. When a department gets another name or place, its people go along. Smaller numbers come first.')}</span></p><p class="error" role="alert"></p>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'save', L('저장', 'Save'), true]],
    press: async (b, box) => {
      if (b !== 'ok') return true;
      const v = Object.fromEntries([...box.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, ['parent', 'place'].includes(i.dataset.k) ? Number(i.value) : i.value]));
      try { out = (await (d ? put(`departments/${d.id}`, v) : post('departments', v))).path; return true; } catch (x) { $('.error', box).textContent = problem(x); return false; }
    },
  });
  return out;
}
export async function remove(d) {
  if (!(await confirm(L('부서 삭제', 'Delete the department'), L(`‘${d.path}’을(를) 지울까요? 속한 사람과 하위 부서는 한 단계 위로 옮깁니다.`, `Delete ${d.path}? Its people and departments move one level up.`), L('삭제', 'Delete')))) return false;
  try { await del(`departments/${d.id}`); return true; } catch (x) { say(problem(x), true); return false; }
}
