// What happens by itself: when this happens, do that. And what went out to mailboxes and other systems.
import { EVENT_CODES, L, className, eventName, problem } from './i18n.js';
import { icon } from './icons.js';
import { $, button, confirm, dialog, esc, say } from './ui.js';
import { S, del, get, post, put } from './api.js';
import { badge, empty, head, table } from './kit.js';

let host; let app; let all = []; let doors = []; let zones = []; let times = []; let out = []; let version = 0;
const DOES = () => ({ mail: ['mail', L('메일 보내기', 'Send a mail')], hook: ['hook', L('다른 시스템에 알리기 (웹훅)', 'Tell another system (webhook)')], lock: ['lock', L('문 잠그기', 'Lock a door')], unlock: ['unlock', L('문 잠금 풀기', 'Unlock a door')], open: ['dooropen', L('문 열기', 'Open a door')], arm: ['guard', L('경비 시작', 'Begin a guard')], disarm: ['unlock', L('경비 해제', 'End a guard')], fire: ['fire', L('화재 경보 울리기', 'Raise the fire alarm')] });
const CLASSES = ['granted', 'denied', 'alarm', 'info'];
const nameOf = (list, id) => list.find((x) => x.id === id)?.name ?? '?';

export async function draw(h, a) {
  host = h; app = a; version = S.live?.version ?? 0;
  const [r, d, z, s, o] = await Promise.all([get('rules'), get('doors'), get('zones'), get('schedules'), get('outbox')]);
  if (h !== host || !host.isConnected) return;
  [all, doors, zones, times, out] = [r, d, z, s, o];
  host.innerHTML = `${head(L('자동 동작', 'Automatic'), `${button('new', 'plus', L('새 자동 동작', 'New rule'))}<i class="line"></i>${button('mail', 'mail', L('메일 서버 설정', 'Mail server'))}`)}<section class="cards wide"></section><header class="sub"><h2>${icon('send')}${L('밖으로 보낸 것', 'What went out')}</h2></header><section class="card scroll" id="rows"></section>`;
  host.onclick = act; fill();
}
function fill() {
  $('.cards', host).innerHTML = all.map((r) => {
    const c = r.config; const when = [...c.classes.map((x) => L(`모든 ${className(x)}`, `Any: ${className(x)}`)), ...c.events.map(eventName)].join(', ');
    const at = [c.doors.length ? c.doors.map((d) => nameOf(doors, d)).join(', ') : L('모든 문', 'Every door'), ...(c.schedule ? [c.schedule === 1 ? L('항상', 'Always') : nameOf(times, c.schedule)] : [])].join(' · ');
    return `<article class="card rule ${r.active ? '' : 'off'}" data-id="${r.id}"><header>${icon('rule')}<h3 title="${esc(r.name)}">${esc(r.name)}</h3>${badge(r.active ? 'granted' : 'info', r.active ? L('켜짐', 'On') : L('꺼짐', 'Off'))}${button('toggle', r.active ? 'pause' : 'play', r.active ? L('끄기', 'Turn off') : L('켜기', 'Turn on'), { text: false, cls: 'bare' })}${button('edit', 'pen', L('바꾸기', 'Change'), { text: false, cls: 'bare' })}${button('del', 'trash', L('삭제', 'Delete'), { text: false, cls: 'bare' })}</header>
      <ul><li>${icon('bell')}<span title="${esc(when)}">${esc(when)}</span></li><li>${icon('door')}<span title="${esc(at)}">${esc(at)}</span></li>${c.does.map((d) => { const t = says(d); return `<li>${icon(DOES()[d.kind][0])}<span title="${esc(t)}">${esc(t)}</span></li>`; }).join('')}</ul></article>`;
  }).join('') || empty('rule', L('아직 없습니다. 예: 침입 경보가 나면 담당자에게 메일을 보내고 모든 문을 잠급니다.', 'None yet. For example: on an intrusion, mail the person in charge and lock every door.'));
  $('#rows', host).innerHTML = out.length ? table([{ label: L('시각', 'Time'), cls: 'time', cell: (o) => esc(o.at) }, { label: L('종류', 'Kind'), cell: (o) => (o.kind === 'mail' ? L('메일', 'Mail') : L('웹훅', 'Webhook')) }, { label: L('받는 곳', 'To'), cls: 'code', cell: (o) => `<span title="${esc(o.target)}">${esc(o.target)}</span>` }, { label: L('상태', 'State'), cell: (o) => badge(...({ sent: ['granted', L('보냄', 'Sent')], waiting: ['info', o.tries ? L(`다시 시도 (${o.tries})`, `Trying again (${o.tries})`) : L('대기', 'Waiting')], failed: ['alarm', L('실패', 'Failed')] }[o.state])) }, { label: L('문제', 'Problem'), cls: 'code', cell: (o) => `<span title="${esc(o.problem)}">${esc(problem(o.problem || '–'))}</span>` }], out) : empty('send', L('보낸 메일이나 알림이 없습니다.', 'No mails or calls yet.'));
}
const says = (d) => { const t = DOES()[d.kind][1]; return ['mail', 'hook'].includes(d.kind) ? `${t}: ${d.to}` : ['arm', 'disarm', 'fire'].includes(d.kind) ? `${t}: ${nameOf(zones, d.zone)}` : `${t}: ${d.door ? nameOf(doors, d.door) : d.kind === 'open' ? L('일이 생긴 문', 'where it happened') : L('모든 문', 'every door')}`; };
export function live() { if (S.live && S.live.version !== version && $('#rows', host)) { version = S.live.version; const h = host; get('outbox').then((o) => { if (h === host && h.isConnected) { out = o; fill(); } }).catch(() => {}); } }

async function act(e) {
  const b = e.target.closest('.btn'); if (!b) return;
  const r = all.find((x) => String(x.id) === b.closest('[data-id]')?.dataset.id);
  try {
    if (b.dataset.act === 'mail') { app.go('settings', { page: 'mail' }); return; }
    if (b.dataset.act === 'new' || b.dataset.act === 'edit') { if (!(await edit(r))) return; }
    if (b.dataset.act === 'toggle') await put(`rules/${r.id}`, { ...r, active: !r.active });
    if (b.dataset.act === 'del') { if (!(await confirm(L('자동 동작 삭제', 'Delete rule'), L(`‘${r.name}’을(를) 지울까요?`, `Delete ${r.name}?`), L('삭제', 'Delete')))) return; await del(`rules/${r.id}`); }
    if (['new', 'edit', 'toggle', 'del'].includes(b.dataset.act)) await draw(host, app);
  } catch (x) { say(problem(x), true); }
}
const options = (list, v) => list.map(([i, t]) => `<option value="${esc(i)}" ${String(i) === String(v ?? '') ? 'selected' : ''}>${esc(t)}</option>`).join('');
async function edit(r) {
  const c = structuredClone(r?.config ?? { events: [], classes: ['alarm'], doors: [], schedule: 0, pause: 10, does: [{ kind: 'mail', to: '', door: 0, zone: 0 }] });
  const tick = (attr, v, on, text) => `<label class="tick"><input type="checkbox" ${attr}="${v}" ${on ? 'checked' : ''}><span>${esc(text)}</span></label>`;
  const target = (d) => {
    if (['mail', 'hook'].includes(d.kind)) return `<input data-part="to" value="${esc(d.to)}" placeholder="${d.kind === 'mail' ? 'name@example.com' : 'https://'}" spellcheck="false" aria-label="${L('받는 곳', 'To')}">`;
    if (['arm', 'disarm', 'fire'].includes(d.kind)) { const list = zones.filter((z) => z.kind === (d.kind === 'fire' ? 'fire' : 'guard')); return `<select data-part="zone" aria-label="${L('구역', 'Zone')}">${options(list.length ? list.map((z) => [z.id, z.name]) : [[0, L('먼저 구역을 만드세요', 'Make a zone first')]], d.zone)}</select>`; }
    return `<select data-part="door" aria-label="${L('문', 'Door')}">${options([[0, d.kind === 'open' ? L('일이 생긴 문', 'Where it happened') : L('모든 문', 'Every door')], ...doors.map((x) => [x.id, x.name])], d.door)}</select>`;
  };
  const result = await dialog({
    id: 'rule', icon: 'rule', title: r?.name ?? L('새 자동 동작', 'New rule'), width: 640,
    body: `<label class="field"><span>${L('이름', 'Name')}</span><input data-k="name" maxlength="80" value="${esc(r?.name)}" autofocus></label>
      <h3>${L('이런 일이 생기면', 'When this happens')}</h3><div class="cols">${CLASSES.map((x) => tick('data-class', x, c.classes.includes(x), L(`모든 ${className(x)}`, `Any: ${className(x)}`))).join('')}</div><details ${c.events.length ? 'open' : ''}><summary>${L('하나씩 고르기', 'Choose single events')}</summary><div class="ticks tall">${EVENT_CODES.map((n) => tick('data-event', n, c.events.includes(n), eventName(n))).join('')}</div></details>
      <h3>${L('어디서, 언제', 'Where and when')}</h3><div class="cols">${doors.map((d) => tick('data-door', d.id, c.doors.includes(d.id), d.name)).join('')}</div><p class="hint">${L('아무 문도 고르지 않으면 모든 문입니다.', 'No door chosen: every door.')}</p><label class="field"><span>${L('일정', 'Schedule')}</span><select data-k="schedule">${options([[0, L('항상', 'Always')], ...times.filter((s) => s.id !== 1).map((s) => [s.id, s.name])], c.schedule)}</select></label><label class="field"><span>${L('다시 하기까지 (초)', 'Not again for (s)')}</span><input type="number" min="0" max="86400" data-k="pause" value="${c.pause}"></label>
      <h3>${L('이렇게 하기', 'Do this')}</h3><div class="does"></div><p class="error" role="alert"></p>`,
    buttons: [['cancel', 'close', L('취소', 'Cancel')], ['ok', 'save', L('저장', 'Save'), true]],
    mount: (box) => {
      const at = $('.does', box);
      const paint = () => { at.innerHTML = `<table class="edit"><tbody>${c.does.map((d, i) => `<tr data-n="${i}"><td style="width:44%"><select data-part="kind" aria-label="${L('할 일', 'What')}">${options(Object.entries(DOES()).map(([k, [, t]]) => [k, t]), d.kind)}</select></td><td>${target(d)}</td><td style="width:36px">${button('less', 'trash', L('지우기', 'Remove'), { text: false, cls: 'bare' })}</td></tr>`).join('')}</tbody></table>${button('more', 'plus', L('할 일 추가', 'Add'))}`; };
      paint();
      at.oninput = at.onchange = (e) => { const t = e.target; const d = c.does[t.closest('[data-n]').dataset.n]; const k = t.dataset.part; const v = ['door', 'zone'].includes(k) ? Number(t.value) : t.value; if (k === 'kind' && d.kind !== v) { Object.assign(d, { kind: v, to: '', door: 0, zone: 0 }); paint(); } else d[k] = v; };
      at.onclick = (e) => { const b = e.target.closest('.btn')?.dataset.act; if (b === 'more') c.does.push({ kind: 'mail', to: '', door: 0, zone: 0 }); else if (b === 'less') c.does.splice(e.target.closest('[data-n]').dataset.n, 1); else return; box.edited = true; paint(); };
    },
    press: async (b, box) => {
      if (b !== 'ok') return true;
      const on = (a) => [...box.querySelectorAll(`[data-${a}]:checked`)].map((i) => i.dataset[a]);
      // A list with one zone shows it: what is seen is what is meant.
      for (const row of box.querySelectorAll('[data-n]')) { const z = $('[data-part=zone]', row); if (z) c.does[row.dataset.n].zone = Number(z.value); }
      const events = on('event').map(Number); const classes = on('class');
      const names = Object.fromEntries(EVENT_CODES.map((n) => [n, eventName(n)]));
      const v = { name: $('[data-k=name]', box).value, active: r?.active !== 0, config: { events, classes, doors: on('door').map(Number), schedule: Number($('[data-k=schedule]', box).value), pause: Number($('[data-k=pause]', box).value), names, does: c.does } };
      try { await (r ? put(`rules/${r.id}`, v) : post('rules', v)); return true; } catch (x) { $('.error', box).textContent = problem(x); return false; }
    },
  });
  return result === 'ok';
}
