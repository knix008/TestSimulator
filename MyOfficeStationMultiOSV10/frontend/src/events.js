// The history: filters, pictures, CSV.
import { L, className, eventName, methodName, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, esc, say } from './ui.js';
import { S, get, query } from './api.js';
import { csv, empty, eventColumns, head, rowsDo, saveFile, showEvent, table, today } from './kit.js';
import { suggest } from './departments.js';

let host; let app; let f = {}; let rows = []; let total = 0; let asked = 0; let timer = 0;
const KEYS = ['from', 'to', 'hourFrom', 'hourTo', 'class', 'door', 'person', 'department', 'text', 'picture'];
export async function draw(h, a) {
  host = h; app = a; f = Object.fromEntries(KEYS.filter((k) => a.filters[k]).map((k) => [k, a.filters[k]]));
  const doors = [...new Set([...(S.live?.doors ?? await get('doors')).map((d) => d.name), f.door].filter(Boolean))];
  if (!host.isConnected) return;
  const i = (k, label, type, more = '') => `<label><span>${label}</span><input type="${type}" data-f="${k}" value="${esc(f[k])}" ${more}></label>`;
  host.innerHTML = `${head(L('기록', 'Events'), `${button('export', 'export', L('CSV 내보내기', 'Export CSV'))}`)}
    <div class="filters labelled">${i('from', L('시작일', 'From'), 'date')}${i('to', L('종료일', 'To'), 'date')}${i('hourFrom', L('시각부터', 'After'), 'time')}${i('hourTo', L('시각까지', 'Before'), 'time')}
    <label><span>${L('결과', 'Result')}</span><select data-f="class"><option value="">${L('모두', 'All')}</option>${['granted', 'denied', 'alarm', 'info'].map((c) => `<option value="${c}" ${f.class === c ? 'selected' : ''}>${className(c)}</option>`).join('')}</select></label>
    <label><span>${L('출입문', 'Door')}</span><select data-f="door"><option value="">${L('모두', 'All')}</option>${doors.map((d) => `<option ${f.door === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
    ${i('person', L('사용자', 'Person'), 'text')}${i('department', L('부서', 'Department'), 'text', 'list="ways"')}<datalist id="ways"></datalist>${i('text', L('모든 칸에서', 'Anywhere'), 'text')}
    <label class="tick"><input type="checkbox" data-f="picture" ${f.picture ? 'checked' : ''}><span>${L('사진 있음', 'With picture')}</span></label>${button('clear', 'close', L('조건 지우기', 'Clear'))}<output></output></div><section class="card scroll" id="rows"></section>`; suggest(host);
  host.addEventListener('input', (e) => { const k = e.target.dataset.f; if (!k) return; f[k] = e.target.type === 'checkbox' ? (e.target.checked ? '1' : '') : e.target.value; clearTimeout(timer); timer = setTimeout(load, 250); });
  host.addEventListener('click', act);
  rowsDo($('#rows', host), (id) => showEvent(rows.find((e) => String(e.id) === id), app.go));
  await load();
}
/** New events come in only while the newest are being looked at. */
export function live(fresh) { if (fresh.length && $('#rows', host)?.scrollTop === 0) load(); }
async function load() {
  const n = ++asked;
  try {
    const v = await get(`events?${query(f)}`);
    if (n !== asked || !host.isConnected) return;
    rows = v.rows; total = v.total;
    $('output', host).textContent = total > rows.length ? L(`${total}건 중 최근 ${rows.length}건`, `the latest ${rows.length} of ${total}`) : L(`${total}건`, `${total} events`);
    $('#rows', host).innerHTML = !rows.length ? empty('events', L('조건에 맞는 기록이 없습니다.', 'Nothing matches.')) : table(eventColumns(), rows);
  } catch (e) { if (n === asked && host.isConnected) $('#rows', host).innerHTML = empty('info', problem(e)); }
}
/** For the menu of the right button. */
export function context(at) {
  const e = rows.find((x) => String(x.id) === at.closest('[data-row]')?.dataset.row); if (!e) return []; const day = e.at.slice(0, 10);
  return [{ icon: 'eye', label: L('자세히 보기', 'Look at it'), run: () => showEvent(e, app.go) }, null, ...(e.pin ? [{ icon: 'person', label: L('이 사람의 기록', 'Events of this person'), run: () => app.go('events', e.name ? { person: e.name } : { text: e.pin }) }] : []), ...(e.door ? [{ icon: 'door', label: L('이 문의 기록', 'Events at this door'), run: () => app.go('events', { door: e.door }) }] : []), { icon: 'calendar', label: L('이날의 기록', 'Events of this day'), run: () => app.go('events', { from: day, to: day }) }, { icon: 'filter', label: L(`결과가 ‘${className(e.class)}’인 것만`, `Only “${className(e.class)}”`), run: () => app.go('events', { ...f, class: e.class }) }];
}
async function act(e) {
  const b = e.target.closest('.btn')?.dataset.act;
  if (b === 'clear') app.go('events');
  if (b === 'export') await saveFile(`events-${today()}.csv`, csv([[L('시각', 'Time'), L('결과', 'Result'), L('내용', 'What'), L('번호', 'Number'), L('사용자', 'Person'), L('출입문', 'Door'), L('단말기', 'Terminal'), L('인증', 'By'), L('비고', 'Note')], ...rows.map((r) => [r.at, className(r.class), eventName(r.event), r.pin, r.name, r.door, r.device, methodName(r.method), r.note])])).catch((x) => say(problem(x), true));
}
