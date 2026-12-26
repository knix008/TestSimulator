// The history: filters, pictures, CSV; and from it the working days.
import { L, className, eventName, methodName, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, esc, say } from './ui.js';
import { S, get, query } from './api.js';
import { csv, empty, eventColumns, head, rowsDo, saveFile, showEvent, table, today } from './kit.js';

let host; let app; let f = {}; let rows = []; let total = 0; let days = false; let asked = 0; let timer = 0;
const KEYS = ['from', 'to', 'hourFrom', 'hourTo', 'class', 'door', 'person', 'department', 'text', 'picture'];
export async function draw(h, a) {
  host = h; app = a; f = Object.fromEntries(KEYS.filter((k) => a.filters[k]).map((k) => [k, a.filters[k]])); days = a.filters.tab === 'days';
  const doors = [...new Set([...(S.live?.doors ?? await get('doors')).map((d) => d.name), f.door].filter(Boolean))];
  if (!host.isConnected) return;
  const i = (k, label, type, more = '') => `<label><span>${label}</span><input type="${type}" data-f="${k}" value="${esc(f[k])}" ${more}></label>`;
  const tab = (v, glyph, t) => `<button type="button" class="btn ${days === v ? 'on' : ''}" data-days="${v}">${icon(glyph)}<span>${t}</span></button>`;
  host.innerHTML = `${head(L('기록', 'Events'), `<span class="segment">${tab(false, 'events', L('출입 기록', 'Events'))}${tab(true, 'report', L('출퇴근', 'Working days'))}</span>${button('export', 'export', L('CSV 내보내기', 'Export CSV'))}`)}
    <div class="filters labelled">${i('from', L('시작일', 'From'), 'date')}${i('to', L('종료일', 'To'), 'date')}${i('hourFrom', L('시각부터', 'After'), 'time')}${i('hourTo', L('시각까지', 'Before'), 'time')}
    <label ${days ? 'hidden' : ''}><span>${L('결과', 'Result')}</span><select data-f="class"><option value="">${L('모두', 'All')}</option>${['granted', 'denied', 'alarm', 'info'].map((c) => `<option value="${c}" ${f.class === c ? 'selected' : ''}>${className(c)}</option>`).join('')}</select></label>
    <label><span>${L('출입문', 'Door')}</span><select data-f="door"><option value="">${L('모두', 'All')}</option>${doors.map((d) => `<option ${f.door === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
    ${i('person', L('사용자', 'Person'), 'text')}${i('department', L('부서', 'Department'), 'text')}${i('text', L('모든 칸에서', 'Anywhere'), 'text')}
    <label class="tick"><input type="checkbox" data-f="picture" ${f.picture ? 'checked' : ''}><span>${L('사진 있음', 'With picture')}</span></label>${button('clear', 'close', L('조건 지우기', 'Clear'))}<output></output></div><section class="card scroll" id="rows"></section>`;
  host.addEventListener('input', (e) => { const k = e.target.dataset.f; if (!k) return; f[k] = e.target.type === 'checkbox' ? (e.target.checked ? '1' : '') : e.target.value; clearTimeout(timer); timer = setTimeout(load, 250); });
  host.addEventListener('click', act);
  rowsDo($('#rows', host), (id) => (days ? app.go('events', { person: rows[id].name, text: rows[id].name ? '' : rows[id].pin, from: rows[id].d, to: rows[id].d }) : showEvent(rows.find((e) => String(e.id) === id), app.go)));
  await load();
}
/** New events come in only while the newest are being looked at. */
export function live(fresh) { if (fresh.length && $('#rows', host)?.scrollTop === 0) load(); }
async function load() {
  const n = ++asked;
  try {
    const v = days ? await get(`attendance?${query(f)}`) : await get(`events?${query(f)}`);
    if (n !== asked || !host.isConnected) return;
    rows = days ? v.map((r, i) => ({ ...r, i })) : v.rows; total = days ? v.length : v.total;
    $('output', host).textContent = days ? L(`${total}줄`, `${total} lines`) : total > rows.length ? L(`${total}건 중 최근 ${rows.length}건`, `the latest ${rows.length} of ${total}`) : L(`${total}건`, `${total} events`);
    $('#rows', host).innerHTML = !rows.length ? empty('events', L('조건에 맞는 기록이 없습니다.', 'Nothing matches.')) : days ? table(dayColumns(), rows, 'i') : table(eventColumns(), rows);
  } catch (e) { if (n === asked && host.isConnected) $('#rows', host).innerHTML = empty('info', problem(e)); }
}
const stay = (r) => { const s = (new Date(r.last_at.replace(' ', 'T')) - new Date(r.first_at.replace(' ', 'T'))) / 60000; return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
const dayColumns = () => [{ label: L('날짜', 'Day'), cell: (r) => esc(r.d) }, { label: L('번호', 'Number'), cell: (r) => esc(r.pin) }, { label: L('이름', 'Name'), cell: (r) => esc(r.name || '–') }, { label: L('첫 출입', 'First'), cls: 'n', cell: (r) => esc(r.first_at.slice(11)) }, { label: L('마지막 출입', 'Last'), cls: 'n', cell: (r) => esc(r.last_at.slice(11)) }, { label: L('사이 시간', 'Between'), cls: 'n', cell: stay }, { label: L('출입 횟수', 'Entries'), cls: 'n', cell: (r) => r.n }];
async function act(e) {
  const t = e.target.closest('[data-days]');
  if (t) { app.go('events', { ...f, ...(t.dataset.days === 'true' ? { tab: 'days', class: '' } : {}) }); return; }
  const b = e.target.closest('.btn')?.dataset.act;
  if (b === 'clear') app.go('events', days ? { tab: 'days' } : {});
  if (b === 'export') await saveFile(`${days ? 'days' : 'events'}-${today()}.csv`, csv(days ? [dayColumns().map((c) => c.label), ...rows.map((r) => [r.d, r.pin, r.name, r.first_at.slice(11), r.last_at.slice(11), stay(r), r.n])] : [[L('시각', 'Time'), L('결과', 'Result'), L('내용', 'What'), L('번호', 'Number'), L('사용자', 'Person'), L('출입문', 'Door'), L('단말기', 'Terminal'), L('인증', 'By')], ...rows.map((r) => [r.at, className(r.class), eventName(r.event), r.pin, r.name, r.door, r.device, methodName(r.method)])])).catch((x) => say(problem(x), true));
}
