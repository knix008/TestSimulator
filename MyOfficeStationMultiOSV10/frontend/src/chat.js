// Questions in everyday words. The answer is a card with what was found and a way to the view.
import { L, className, eventName, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, esc } from './ui.js';
import { S, get, may, post } from './api.js';
import { bars, classBadge, showEvent } from './kit.js';

let host; let app; let before = null; let talk = []; let busy = false; let whose = '';
const EXAMPLES = () => [L('어제 거부된 기록 보여줘', 'Denied entries yesterday'), L('최근 14일간 문별 출입 횟수', 'Entries per door in the last 14 days'), L('이번 주 18시 이후 출입한 사람별 횟수', 'Entries per person after 18 this week'), L('개발팀 직원 목록', 'People of Development'), L('지금 안에 있는 사람', 'Who is inside now'), L('이번 달 지각한 사람', 'Who was late this month')];

export async function mount(h, a) {
  host = h; app = a;
  // What one person asked is not for the next who signs in here.
  if (whose !== S.me.name) { talk = []; before = null; whose = S.me.name; }
  host.innerHTML = `<header>${icon('ai')}<h2>${L('묻고 찾기', 'Ask and find')}</h2><small></small><i class="grow"></i>${button('chat-new', 'plus', L('새 대화', 'New conversation'), { text: false, cls: 'bare' })}${button('chat', 'close', L('닫기', 'Close'), { text: false, cls: 'bare' })}</header><div class="talk" role="log"></div><form><textarea rows="2" placeholder="${L('예: 어제 정문에서 거부된 사람', 'e.g. who was denied at the main door yesterday')}" aria-label="${L('질문', 'Question')}"></textarea><button class="btn primary" type="submit" title="${L('보내기', 'Send')}" aria-label="${L('보내기', 'Send')}">${icon('send')}</button></form>`;
  const form = $('form', host); const box = $('textarea', host);
  form.onsubmit = (e) => { e.preventDefault(); ask(box.value); };
  box.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(box.value); } };
  host.onclick = act;
  fill();
  // Settings can change while the panel is open: asked for once here, and with every answer.
  if (may('viewer')) get('settings').then((s) => source(s.ai.kind === 'none' ? 'rules' : 'ai')).catch(() => {});
}
const source = (s) => { const at = $('header small', host); if (at) at.textContent = s === 'ai' ? L('AI 연결됨', 'by AI') : L('내장 규칙', 'built-in rules'); };
function fill() {
  const at = $('.talk', host);
  at.innerHTML = talk.length ? talk.map(card).join('') + (busy ? `<div class="answer wait">${icon('sync')}${L('찾는 중…', 'Looking…')}</div>` : '') : `<p class="hint">${L('궁금한 것을 평소 말로 물어보세요. 답과 함께 해당 화면으로 가는 버튼이 나옵니다.', 'Ask in your own words. With the answer comes a button to the view.')}</p>${EXAMPLES().map((t) => `<button type="button" class="btn example" data-ask="${esc(t)}">${icon('search')}<span>${esc(t)}</span></button>`).join('')}`;
  at.scrollTop = at.scrollHeight;
}
const names = () => ({ text: L('찾는 말', 'Text'), person: L('사용자', 'Person'), department: L('부서', 'Department'), door: L('문', 'Door'), class: L('결과', 'Result'), from: L('시작일', 'From'), to: L('종료일', 'To'), hourFrom: L('시각부터', 'After'), hourTo: L('시각까지', 'Before'), picture: L('사진', 'Picture') });
/** What was found, in one sentence of ours: numbers never come from the AI. */
function says({ plan, found }) {
  const v = plan.view;
  if (v === 'events') return L(`기록 ${found.total}건을 찾았습니다.`, `Found ${found.total} events.`);
  if (v === 'people') return L(`${found.total}명을 찾았습니다.`, `Found ${found.total} people.`);
  if (v === 'devices') return found.offline ? L(`단말기 ${found.total}대 중 ${found.offline}대가 끊겨 있습니다.`, `${found.offline} of ${found.total} terminals are offline.`) : L(`단말기 ${found.total}대가 모두 연결되어 있습니다.`, `All ${found.total} terminals are online.`);
  if (v === 'cameras') return L(`카메라 ${found.total}대가 있습니다.`, `There are ${found.total} cameras.`);
  if (v === 'visitors') return L(`방문자 ${found.total}명, 지금 방문 중 ${found.here}명입니다.`, `${found.total} visitors, ${found.here} here now.`);
  if (v === 'zones' && found.total) return L(`구역 ${found.total}개, 안에 있는 사람 ${found.inside}명입니다.`, `${found.total} zones, ${found.inside} people inside.`);
  return L(`‘${app.viewName(v)}’ 화면에서 볼 수 있습니다.`, `See the view ${app.viewName(v)}.`);
}
function card(m, i) {
  if (m.question !== undefined) return `<div class="question">${esc(m.question)}</div>`;
  if (m.error) return `<div class="answer bad">${esc(m.error)}</div>`;
  const { plan, found, problem: trouble } = m; const n = names();
  const chips = Object.entries(plan.filters).map(([k, v]) => `<span class="chip">${esc(n[k])}: ${esc(k === 'class' ? className(v) : k === 'picture' ? L('있음', 'yes') : v)}</span>`).join('');
  let list = '';
  if (found.by) list = found.by.length ? bars(found.by, plan.by === 'class' ? className : plan.by === 'hour' ? (h) => L(`${h}시`, `${h}:00`) : undefined) : '';
  else if (plan.view === 'events' && found.rows?.length) list = `<ul>${found.rows.map((e) => `<li><button type="button" data-m="${i}" data-event="${e.id}">${classBadge(e.class)}<span>${esc(e.name || e.pin || eventName(e.event))}</span><small>${esc(e.door)} · ${esc(e.at.slice(5, 16))}</small></button></li>`).join('')}</ul>`;
  else if (plan.view === 'people' && found.rows?.length) list = `<ul>${found.rows.map((p) => `<li><button type="button" data-m="${i}" data-person="${esc(p.name)}">${icon('person')}<span>${esc(p.name)}</span><small>${esc(p.department)} · ${esc(p.pin)}</small></button></li>`).join('')}</ul>`;
  return `<div class="answer">${plan.say ? `<p>${esc(plan.say)}</p>` : ''}<p><b>${esc(says(m))}</b></p>${chips ? `<div class="chips">${chips}</div>` : ''}${list}${button('chat-go', 'next', L(`${app.viewName(plan.view)} 화면으로`, `To ${app.viewName(plan.view)}`), { cls: 'goto' }).replace('data-act', `data-m="${i}" data-act`)}${trouble ? `<small class="hint">${L('AI가 답하지 않아 내장 규칙으로 찾았습니다', 'The AI did not answer; found by the built-in rules')}: ${esc(trouble)}</small>` : ''}</div>`;
}
async function ask(q) {
  q = q.trim(); if (!q || busy) return;
  $('textarea', host).value = '';
  const mine = talk;
  mine.push({ question: q }); busy = true; fill();
  try { const r = await post('assistant', { question: q, before }); before = r.plan; mine.push(r); source(r.source); } catch (e) { mine.push({ error: problem(e) }); }
  busy = false;
  if (host.isConnected) fill();
}
/** For the menu of the right button. */
export function context(at) {
  const q = at.closest('.question'); const again = q ? [{ icon: 'search', label: L('다시 묻기', 'Ask again'), run: () => ask(q.textContent) }] : [];
  return [...again, { icon: 'plus', label: L('새 대화', 'New conversation'), disabled: !talk.length, run: () => $('[data-act=chat-new]', host).click() }, { icon: 'close', label: L('닫기', 'Close'), run: () => $('[data-act=chat]', host).click() }];
}
function act(e) {
  const x = e.target.closest('[data-ask]'); if (x) { ask(x.dataset.ask); return; }
  if (e.target.closest('[data-act=chat-new]')) { talk = []; before = null; fill(); $('textarea', host).focus(); return; }
  const b = e.target.closest('[data-m]'); if (!b) return;
  const m = talk[b.dataset.m];
  if (b.dataset.event) showEvent(m.found.rows.find((r) => String(r.id) === b.dataset.event), app.go);
  else if (b.dataset.person) app.go('events', { person: b.dataset.person });
  else app.go(m.plan.view, m.plan.filters);
}
