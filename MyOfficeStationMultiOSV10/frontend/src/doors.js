// Doors kept open by hand: now or at a time that is set, until it is ended or the time is over.
import { L, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, confirm, dialog, esc, say } from './ui.js';
import { S, post } from './api.js';

const ALWAYS = '9999';
/** Of a door: { from, until, now } when it is kept open or will be, else nothing. */
export function holding(d) {
  if (!d?.forced) return null;
  const [from, until] = d.forced.split('|'); return { from: from.slice(0, 16), until: until.startsWith(ALWAYS) ? '' : until.slice(0, 16), now: d.mode === 'force' };
}
/** The same in words. */
export function holdWords(d) {
  const h = holding(d); if (!h) return ''; const day = new Date().toLocaleDateString('sv'); const short = (t) => (t.startsWith(day) ? t.slice(11) : t.slice(5));
  return h.now ? (h.until ? L(`${short(h.until)}까지 강제 개방`, `Kept open until ${short(h.until)}`) : L('끝낼 때까지 강제 개방', 'Kept open until it is ended')) : L(`${short(h.from)} ~ ${h.until ? short(h.until) : ''} 강제 개방 예약`, `To be kept open ${short(h.from)} ~ ${h.until ? short(h.until) : ''}`);
}
const pad = (n) => String(n).padStart(2, '0');
const stamp = (hours) => { const d = new Date(Date.now() + hours * 36e5); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/** Asks which doors and for how long. `chosen`: numbers of doors that are ticked already. */
export async function holdWindow(chosen = []) {
  const doors = S.live?.doors ?? [];
  if (!doors.length) { say(L('아직 문이 없습니다. 단말기를 먼저 연결하세요.', 'No doors yet: connect a terminal first.')); return; }
  const spans = [[10, L('10분', '10 minutes')], [30, L('30분', '30 minutes')], [60, L('1시간', '1 hour')], [120, L('2시간', '2 hours')], [480, L('8시간', '8 hours')], [0, L('직접 끝낼 때까지', 'Until it is ended by hand')], ['at', L('날짜와 시각 정하기', 'At a date and time')]];
  const field = (k, label, inner) => `<label class="field" data-of="${k}"><span>${label}</span>${inner}</label>`;
  await dialog({
    id: 'hold', icon: 'hold', title: L('강제 개방', 'Keep doors open'), width: 560,
    body: `<p class="note">${icon('info')}<span>${L('고른 문을 일정과 관계없이 열어 둡니다. 그동안 누구나 드나들 수 있고, 단말기가 끊긴 문은 열지 않습니다. 나중에 문을 잠그면 개방도 끝납니다.', 'The chosen doors stay open whatever their schedule says. Anybody can pass meanwhile. Doors whose terminal is away are left as they are. Locking a door later ends it.')}</span></p>
      <h3>${L('문', 'Doors')}</h3><label class="tick"><input type="checkbox" data-every><span>${L('모든 문', 'Every door')}</span></label><div class="cols ticks tall">${doors.map((d) => `<label class="tick"><input type="checkbox" data-door="${d.id}" ${chosen.includes(d.id) ? 'checked' : ''}><span>${esc(d.name)}</span></label>`).join('')}</div>
      <h3>${L('시간', 'How long')}</h3>${field('span', L('열어 둘 시간', 'Kept open for'), `<select data-k="span">${spans.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>`)}${field('at', L('시작', 'From'), `<input type="datetime-local" data-k="from" value="${stamp(1)}">`)}${field('at', L('끝', 'Until'), `<input type="datetime-local" data-k="until" value="${stamp(3)}">`)}<p class="error" role="alert"></p>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'hold', L('열어 두기', 'Keep open'), true]],
    mount: (box) => {
      const every = $('[data-every]', box); const all = [...box.querySelectorAll('[data-door]')];
      const show = (e) => { if (e?.target === every) for (const i of all) i.checked = every.checked; every.checked = all.every((i) => i.checked); for (const f of box.querySelectorAll('[data-of=at]')) f.hidden = $('[data-k=span]', box).value !== 'at'; };
      box.addEventListener('change', show); show();
    },
    press: async (b, box) => {
      if (b !== 'ok') return true;
      const bad = $('.error', box); const ids = [...box.querySelectorAll('[data-door]:checked')].map((i) => Number(i.dataset.door)); const v = (k) => $(`[data-k=${k}]`, box).value;
      if (!ids.length) { bad.textContent = L('문을 하나 이상 고르세요.', 'Choose at least one door.'); return false; }
      if (ids.length > 1 && !(await confirm(L('강제 개방', 'Keep doors open'), L(`문 ${ids.length}개를 열어 둡니다. 그동안 누구나 들어올 수 있습니다. 열까요?`, `${ids.length} doors will stand open, and anybody can come in. Open them?`), L('열어 두기', 'Keep open')))) return false;
      try {
        const r = await post('doors/hold', { on: true, doors: ids, ...(v('span') === 'at' ? { from: v('from'), until: v('until') } : { minutes: Number(v('span')) }) });
        say(r.away.length ? L(`단말기가 끊겨 열지 못한 문: ${r.away.join(', ')}`, `Not opened, as the terminal is away: ${r.away.join(', ')}`) : v('span') === 'at' ? L('강제 개방을 예약했습니다.', 'It is set.') : L(`문 ${r.doors}개를 열어 둡니다.`, `${r.doors} doors are kept open.`), r.away.length > 0);
        return true;
      } catch (x) { bad.textContent = `${problem(x)}${x.message === 'interlock' ? L(' ‘구역’에서 함께 열리지 않게 묶은 문은 하나만 고르세요.', ' Of doors tied together under “Zones”, choose only one.') : ''}`; return false; }
    },
  });
}
/** Ends it for these doors, or for all. The clock and the locks count again. */
export async function release(ids = []) {
  const { doors } = await post('doors/hold', { on: false, doors: ids });
  say(doors ? L('강제 개방을 끝냈습니다.', 'They are no longer kept open.') : L('강제 개방 중인 문이 없습니다.', 'No door is kept open.'));
}
/** Locks every door, or lets them go; asked before, as people will stand before them. */
export async function lockAll(on) {
  if (on && !(await confirm(L('모든 문 잠그기', 'Lock every door'), L('잠금을 풀 때까지 아무도 들어올 수 없습니다. 나가기 버튼과 화재 경보는 그대로 동작합니다. 잠글까요?', 'Nobody can come in until they are unlocked. Exit buttons and fire alarms work as before. Lock them?'), L('잠그기', 'Lock')))) return;
  try { await post('lockdown', { on }); say(on ? L('모든 문을 잠갔습니다.', 'Every door is locked.') : L('손으로 잠근 문을 모두 풀었습니다.', 'Doors locked by hand are unlocked.')); } catch (e) { say(problem(e), true); }
}
