// Visitors: announced, here, gone. While they are here the doors of their group open for them.
import { L, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, confirm, dialog, esc, say } from './ui.js';
import { S, del, get, may, post, put } from './api.js';
import { badge, csv, empty, head, rowsDo, saveFile, showPass, table, today } from './kit.js';

let host; let app; let all = []; let f = {}; let version = 0;
const STATES = () => ({ expected: ['info', L('예정', 'Expected')], in: ['granted', L('방문 중', 'Here')], out: ['info', L('퇴장', 'Gone')], cancelled: ['info', L('취소', 'Cancelled')] });
export async function draw(h, a) {
  host = h; app = a; f = { state: a.filters.state ?? 'open', text: a.filters.text ?? a.filters.person ?? '' };
  const tab = (v, glyph, t) => `<button type="button" class="btn ${f.state === v ? 'on' : ''}" data-state="${v}">${icon(glyph)}<span>${t}</span></button>`;
  host.innerHTML = `${head(L('방문자', 'Visitors'), `<span class="segment">${tab('open', 'visitor', L('예정·방문 중', 'Expected and here'))}${tab('all', 'list', L('모두', 'All'))}</span>${button('export', 'export', L('CSV 내보내기', 'Export CSV'))}${may('operator', 'visitors') ? button('new', 'plus', L('방문 등록', 'Register a visit'), { cls: 'primary' }) : ''}`)}
    <div class="filters"><label class="find">${icon('search')}<input type="search" data-f="text" placeholder="${L('이름, 회사, 만날 사람', 'Name, company, host')}" value="${esc(f.text)}"></label><i class="grow"></i><output></output></div><section class="card scroll" id="rows"></section>`;
  host.oninput = (e) => { if (e.target.dataset.f) { f.text = e.target.value; fill(); } };
  host.addEventListener('click', act);
  rowsDo($('#rows', host), (id) => may('operator', 'visitors') && edit(all.find((v) => String(v.id) === id)));
  await load();
}
async function load() { const h = host; const v = await get('visitors'); if (h !== host || !h.isConnected) return; all = v; fill(); }
export function live() { if (S.live && S.live.version !== version) { version = S.live.version; load().catch(() => {}); } }
const shown = () => { const t = f.text.toLowerCase(); return all.filter((v) => (f.state === 'all' || ['expected', 'in'].includes(v.state)) && (!t || [v.name, v.company, v.host_name ?? ''].some((x) => x.toLowerCase().includes(t)))); };
const move = (v) => (!may('operator', 'visitors') ? '' : v.state === 'expected' ? button('arrive', 'visitor', L('도착', 'Arrived')) : v.state === 'in' ? button('leave', 'leave', L('퇴장', 'Left')) : '');
function fill() {
  const rows = shown();
  $('output', host).textContent = L(`${rows.length}명 · 지금 방문 중 ${all.filter((v) => v.state === 'in').length}명`, `${rows.length} visitors · ${all.filter((v) => v.state === 'in').length} here now`);
  $('#rows', host).innerHTML = rows.length ? table([
    { label: L('상태', 'State'), cell: (v) => (v.late ? badge('alarm', L('시간 지남', 'Overdue')) : badge(...STATES()[v.state])) }, { label: L('이름', 'Name'), cell: (v) => `<b>${esc(v.name)}</b>` }, { label: L('회사', 'Company'), cell: (v) => esc(v.company || '–') }, { label: L('만날 사람', 'Host'), cell: (v) => esc(v.host_name ?? '–') }, { label: L('목적', 'Purpose'), cell: (v) => esc(v.purpose || '–') },
    { label: L('방문 시간', 'Time'), cls: 'time', cell: (v) => esc(`${v.starts.slice(5)} ~ ${v.ends.slice(v.ends.slice(0, 10) === v.starts.slice(0, 10) ? 11 : 5)}`) }, { label: L('카드', 'Card'), cell: (v) => esc(v.card || '–') }, { label: '', cls: 'end', cell: move },
  ], rows) : empty('visitor', all.length ? L('해당하는 방문이 없습니다.', 'No such visits.') : L('아직 방문자가 없습니다. 방문을 등록하고, 도착하면 ‘도착’을 누르세요.', 'No visitors yet: register a visit, and press Arrived when they come.'));
}
async function act(e) {
  const t = e.target.closest('[data-state]'); if (t) { app.go('visitors', t.dataset.state === 'all' ? { state: 'all' } : {}); return; }
  const b = e.target.closest('.btn'); if (!b) return;
  const v = all.find((x) => String(x.id) === b.closest('[data-row]')?.dataset.row);
  try {
    if (b.dataset.act === 'new') await edit(null);
    if (b.dataset.act === 'arrive' || b.dataset.act === 'leave') { await post(`visitors/${v.id}/${b.dataset.act}`); say(b.dataset.act === 'arrive' ? L(`‘${v.name}’ 님의 출입을 열었습니다.`, `${v.name} may come in now.`) : L(`‘${v.name}’ 님의 출입을 닫고 단말기에서 지웠습니다.`, `${v.name} is removed from the terminals.`)); await load(); }
    if (b.dataset.act === 'export') await saveFile(`visitors-${today()}.csv`, csv([[L('상태', 'State'), L('이름', 'Name'), L('회사', 'Company'), L('만날 사람', 'Host'), L('목적', 'Purpose'), L('시작', 'From'), L('끝', 'Until'), L('도착', 'Arrived'), L('퇴장', 'Left')], ...shown().map((x) => [STATES()[x.state][1], x.name, x.company, x.host_name, x.purpose, x.starts, x.ends, x.arrived, x.departed])]));
  } catch (x) { say(problem(x), true); }
}
/** For the menu of the right button; arriving and leaving come from the row itself. */
export function context(at) {
  const run = (f) => async () => { try { await f(); } catch (x) { say(problem(x), true); } };
  const v = all.find((x) => String(x.id) === at.closest('[data-row]')?.dataset.row); if (!v) return []; const op = may('operator', 'visitors'); const open = ['expected', 'in'].includes(v.state);
  return [...(op ? [{ icon: 'pen', label: L('방문 열기', 'Open the visit'), run: run(() => edit(v)) }, ...(open ? [{ icon: 'qr', label: L('QR 출입증', 'QR pass'), run: run(() => showPass('visitors', v.id)) }] : [])] : []), ...(v.pin && may('viewer', 'events') ? [{ icon: 'events', label: L('이 방문자의 기록', 'Events of this visitor'), run: () => app.go('events', { text: v.pin }) }] : []),
    ...(op ? [null, ...(v.state === 'expected' ? [{ icon: 'close', label: L('방문 취소', 'Call off'), run: run(async () => { await post(`visitors/${v.id}/cancel`); await load(); }) }] : []), ...(v.state !== 'in' ? [{ icon: 'trash', label: L('방문 삭제', 'Delete the visit'), run: run(async () => { if (await discard(v)) await load(); }) }] : [])] : [])];
}
async function discard(v) { if (!(await confirm(L('방문 삭제', 'Delete the visit'), L(`‘${v.name}’ 님의 방문을 지울까요?`, `Delete the visit of ${v.name}?`), L('삭제', 'Delete')))) return false; await del(`visitors/${v.id}`); return true; }
async function edit(v) {
  const [people, groups, phone] = await Promise.all([get('people'), get('groups'), v ? get(`visitors/${v.id}/phone`) : '']);
  const now = new Date(); const at = (h) => { const d = new Date(now.getTime() + h * 36e5); return `${today(-(h / 24))}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const u = v ? { ...v, phone } : { name: '', company: '', phone: '', purpose: '', card: '', host: people[0]?.id, grp: 0, starts: at(0), ends: at(3) };
  const over = v && !['expected', 'in'].includes(v.state);
  const t = (k, label, type = 'text', more = '') => `<label class="field"><span>${label}</span><input type="${type}" data-k="${k}" value="${esc(type === 'datetime-local' ? u[k].replace(' ', 'T') : u[k])}" ${more} ${over ? 'disabled' : ''}></label>`;
  const s = (k, label, list) => `<label class="field"><span>${label}</span><select data-k="${k}" ${over ? 'disabled' : ''}>${list.map(([i, n]) => `<option value="${i}" ${i === u[k] ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`;
  const r = await dialog({
    id: 'visitor', icon: 'visitor', title: v ? v.name : L('방문 등록', 'Register a visit'), width: 560,
    body: `${t('name', L('이름', 'Name'), 'text', 'maxlength="80" autofocus')}${t('company', L('회사', 'Company'), 'text', 'maxlength="80"')}${t('phone', L('연락처', 'Phone'), 'text', 'maxlength="40" autocomplete="off"')}${s('host', L('만날 사람', 'Host'), people.map((p) => [p.id, `${p.name}${p.department ? ` (${p.department})` : ''}`]))}${t('purpose', L('목적', 'Purpose'), 'text', 'maxlength="80"')}${t('starts', L('시작', 'From'), 'datetime-local')}${t('ends', L('끝', 'Until'), 'datetime-local')}${s('grp', L('출입 그룹', 'Access group'), [[0, L('없음 (문을 열 수 없음)', 'None (opens no door)')], ...groups.map((g) => [g.id, g.name])])}${t('card', L('빌려줄 카드', 'Lent card'), 'text', 'inputmode="numeric" maxlength="20"')}
      <p class="note">${icon('info')}<span>${L('도착을 누르면 단말기에 등록되고, 끝 시각이 지나거나 퇴장하면 지워집니다. 연락처는 암호화해 두고 목록에는 보이지 않습니다.', 'On arrival they are registered at the terminals; when the time is over or they leave they are removed. The phone number is kept encrypted and not shown in the list.')}</span></p><p class="error" role="alert"></p>`,
    buttons: [...(v && v.state !== 'in' ? [['delete', 'trash', L('삭제', 'Delete')]] : []), ...(v?.state === 'expected' ? [['cancelled', 'close', L('방문 취소', 'Call off')]] : []), ...(v && !over && may('operator', 'visitors') ? [['pass', 'qr', L('QR 출입증', 'QR pass')]] : []), ...(v?.pin ? [['events', 'events', L('기록 보기', 'Events')]] : []), ...(over ? [['', 'check', L('닫기', 'Close'), true]] : [['', 'back', L('취소', 'Cancel')], ['ok', 'save', L('저장', 'Save'), true]])],
    press: async (b, box) => {
      try {
        if (b === 'pass') { await showPass('visitors', v.id); return false; }
        if (b === 'delete' && !(await discard(v))) return false;
        if (b === 'cancelled') await post(`visitors/${v.id}/cancel`);
        if (b === 'ok') { const n = Object.fromEntries([...box.querySelectorAll('[data-k]')].map((i) => [i.dataset.k, i.value])); n.host = Number(n.host); n.grp = Number(n.grp); await (v ? put(`visitors/${v.id}`, n) : post('visitors', n)); }
        return true;
      } catch (x) { $('.error', box).textContent = problem(x); return false; }
    },
  });
  if (r === 'events') app.go('events', { text: v.pin }); else if (r) await load();
}
