// Dialogs around mail: choosing a folder, junk mail and senders, sweeping, the source, an attached
// message, the detailed search, automatic replies and the time to send.
import { api } from '../core.js';
import { attempt, ctx, accountName } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { openDialog } from '../ui/dialog.js';
import { escapeHtml as e } from '../ui/dom.js';
import { formHtml, readForm, iconButton, textButton, note } from '../ui/formkit.js';
import { folderIcon, folderName, fromDay, dayText, addDays, wallText, dateText, personFull, people, fullTime, sizeText, attachmentIcon, ROLE_ORDER, startOfDay } from '../format.js';
import { clipboardWrite, saveFile } from '../platform/native.js';
import { frameHtml } from '../mail/reader.js';
import { putSender, laterTimes } from '../mail/actions.js';
import { richEditor } from '../ui/richtext.js';

const okCancel = (ok = L('확인', 'OK')) => [{ id: 'cancel', label: L('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: ok, icon: 'check', primary: true }];

/** → the chosen folder's id. exclude: not offered; accountId: only this account; top: "at the top" may be chosen (0). */
export async function folderDialog({ title, exclude = 0, accountId = 0, top = false }, size) {
  let chosen = null;
  const answer = await openDialog({
    id: 'folder', icon: 'folder', ...size, title,
    body: `<label class="search-field">${icon('search')}<input type="search" placeholder="${L('폴더 찾기', 'Find a folder')}" autofocus/></label><div class="pick-list" role="listbox"></div>`,
    buttons: okCancel(),
    onMount: (box, close) => {
      const list = box.querySelector('.pick-list');
      const input = box.querySelector('input');
      const rank = (f) => { const i = ROLE_ORDER.indexOf(f.role); return i < 0 ? 99 : i; };
      const draw = () => {
        const q = input.value.trim().toLowerCase();
        list.innerHTML = `${top ? `<div class="pick-row ${chosen === 0 ? 'on' : ''}" data-id="0">${icon('folder')}<span class="grow">${L('맨 위', 'At the top')}</span></div>` : ''}${ctx.state.accounts.filter((a) => !accountId || a.id === accountId).map((a) => {
          const rows = ctx.state.folders.filter((f) => f.accountId === a.id && f.id !== exclude && f.selectable !== false && !['outbox', 'drafts'].includes(f.role) && (!q || `${folderName(f)} ${f.path}`.toLowerCase().includes(q)))
            .sort((x, y) => rank(x) - rank(y) || x.path.localeCompare(y.path));
          return rows.length ? `<h4>${icon(a.kind === 'local' ? 'desktop' : 'account')}<span>${e(accountName(a))}</span></h4>${rows.map((f) => `<div class="pick-row ${chosen === f.id ? 'on' : ''}" role="option" aria-selected="${chosen === f.id}" data-id="${f.id}" style="--depth:${f.role ? 0 : Math.max(0, f.path.split(f.delim || '/').length - 1)}">${icon(folderIcon(f))}<span class="grow">${e(folderName(f))}</span></div>`).join('')}` : '';
        }).join('')}` || `<p class="muted">${L('찾은 폴더가 없습니다', 'No folder found')}</p>`;
      };
      const rows = () => [...list.querySelectorAll('.pick-row')];
      input.addEventListener('input', () => { draw(); chosen = Number(rows()[0]?.dataset.id ?? NaN); if (!input.value || Number.isNaN(chosen)) chosen = null; draw(); });
      input.addEventListener('keydown', (event) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        const all = rows();
        const next = all[Math.max(0, all.findIndex((r) => Number(r.dataset.id) === chosen && r.classList.contains('on')) + step)];
        if (next) { chosen = Number(next.dataset.id); draw(); list.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); }
      });
      list.addEventListener('click', (event) => { const r = event.target.closest('.pick-row'); if (r) { chosen = Number(r.dataset.id); draw(); } });
      list.addEventListener('dblclick', (event) => { if (event.target.closest('.pick-row')) close('ok'); });
      draw();
    },
    onButton: (id) => (id === 'ok' && chosen === null ? false : true),
  });
  return answer === 'ok' ? chosen : null;
}

export async function sendersDialog(p, size) {
  const settings = ctx.state.settings ?? {};
  await openDialog({
    id: 'senders', icon: 'junk', ...size,
    body: `<div class="form-rows">${formHtml([
      { id: 'junkLevel', label: L('정크 메일 거르기', 'Junk filter'), icon: 'junk', type: 'select', value: settings.junkLevel ?? 'low', options: [['off', L('끄기 (서버가 표시한 것만)', 'Off (only what the server marks)')], ['low', L('낮음 — 뚜렷한 것만', 'Low — only the obvious')], ['high', L('높음 — 의심스러운 것도', 'High — the doubtful too')]] },
      { id: 'images', label: L('인터넷 그림', 'Pictures from the web'), icon: 'picture', type: 'select', value: settings.images ?? 'ask', options: [['ask', L('막기 (추적 방지)', 'Block (prevents tracking)')], ['always', L('항상 보이기', 'Always show')]] }])}</div>
      <form class="add-line"><input type="text" name="email" placeholder="${L('이메일 주소 또는 @도메인', 'E-mail address or @domain')}" spellcheck="false" autocomplete="off"/>${textButton('safe', 'shield', L('수신 허용', 'Safe'))}${textButton('block', 'shieldBad', L('차단', 'Block'))}</form><div class="pick-list senders"></div>`,
    buttons: [{ id: 'close', label: L('닫기', 'Close'), icon: 'check', primary: true }],
    onMount: (box) => {
      const list = box.querySelector('.senders');
      const draw = attempt(async () => {
        const all = await api('items', { kind: 'sender' });
        list.innerHTML = all.length ? all.sort((a, b) => a.email.localeCompare(b.email)).map((s) => `<div class="pick-row flat" data-email="${e(s.email)}" data-id="${e(s.id)}">${icon(s.junk === 'block' ? 'shieldBad' : s.junk === 'safe' ? 'shield' : 'user')}<span class="grow">${e(s.email)}</span>
          <select data-part="junk" aria-label="${L('정크', 'Junk')}">${[['', L('보통', 'Normal')], ['safe', L('수신 허용', 'Safe')], ['block', L('차단', 'Blocked')]].map(([v, n]) => `<option value="${v}" ${(s.junk ?? '') === v ? 'selected' : ''}>${n}</option>`).join('')}</select>
          <select data-part="focus" aria-label="${L('중요/기타', 'Focused/Other')}">${[['', L('자동', 'Automatic')], ['focused', L('중요', 'Focused')], ['other', L('기타', 'Other')]].map(([v, n]) => `<option value="${v}" ${(s.focus ?? '') === v ? 'selected' : ''}>${n}</option>`).join('')}</select>
          ${iconButton('images', 'picture', s.images ? L('이 사람의 그림은 항상 보임', 'Pictures from this sender are shown') : L('이 사람의 그림 항상 보이기', 'Always show this sender’s pictures'), { on: Boolean(s.images) })}${iconButton('remove', 'close', L('빼기', 'Remove'))}</div>`).join('') : `<p class="muted">${L('직접 정한 보낸 사람이 없습니다', 'No senders set yet')}</p>`;
      });
      draw();
      box.querySelector('.form-rows').addEventListener('change', attempt((event) => { const v = { [event.target.dataset.f]: event.target.value }; if (!event.target.dataset.f) return null; Object.assign(settings, v); return api('setSettings', { settings: v }); }));
      const add = attempt(async (junk) => { const input = box.querySelector('[name="email"]'); const email = input.value.trim().toLowerCase(); if (!/@/.test(email)) { input.focus(); return; } await putSender(email, { junk }); input.value = ''; await draw(); });
      box.querySelector('.add-line').addEventListener('submit', (event) => event.preventDefault());
      box.querySelector('.add-line').addEventListener('click', (event) => { const a = event.target.closest('[data-act]')?.dataset.act; if (a) add(a); });
      list.addEventListener('change', attempt(async (event) => { const part = event.target.dataset?.part; if (part) { await putSender(event.target.closest('[data-email]').dataset.email, { [part]: event.target.value }); } }));
      list.addEventListener('click', attempt(async (event) => {
        const act = event.target.closest('[data-act]');
        const r = event.target.closest('[data-email]');
        if (act?.dataset.act === 'remove') await api('deleteItem', { id: r.dataset.id });
        else if (act?.dataset.act === 'images') await putSender(r.dataset.email, { images: !act.classList.contains('active') });
        else return;
        await draw();
      }));
    },
  });
  return null;
}

export async function sweepDialog({ id, from }, size) {
  let v = null;
  const folders = ctx.state.folders.filter((f) => f.selectable !== false && !['outbox', 'drafts', 'sent'].includes(f.role));
  const answer = await openDialog({
    id: 'sweep', icon: 'sweep', ...size, buttons: okCancel(L('정리', 'Sweep')),
    body: `${note(L(`이 폴더에 있는 "${from}"의 메일을 한꺼번에 정리합니다.`, `Tidies all mail from “${from}” in this folder.`))}<div class="form-rows">${formHtml([
      { id: 'mode', label: L('정리할 메일', 'Which messages'), icon: 'mail', type: 'select', value: '', options: [['', L('모두', 'All of them')], ['latest', L('가장 최근 메일만 남기고', 'All but the newest')], ['old', L('오래된 메일만', 'Only old ones')]] },
      { id: 'days', label: L('며칠보다 오래된', 'Older than'), icon: 'clock', type: 'number', value: 10, min: 1, max: 3650, unit: L('일', 'days'), cls: 'only-old' },
      { id: 'to', label: L('옮길 곳', 'Move to'), icon: 'moveTo', type: 'select', value: 0, options: [[0, L('삭제 (휴지통)', 'Delete (trash)'), 'trash'], ...folders.map((f) => [f.id, folderName(f), folderIcon(f)])] },
      { id: 'rule', label: L('앞으로 오는 메일에도', 'Also for mail to come'), icon: 'rules', type: 'switch', value: false }])}</div>`,
    onMount: (box) => { const show = () => box.querySelector('.only-old').classList.toggle('dim', box.querySelector('[data-f="mode"]').value !== 'old'); show(); box.addEventListener('change', show); },
    onButton: (b, box) => { v = readForm(box); return true; },
  });
  if (answer !== 'ok') return null;
  const email = v.rule ? (await api('message', { id })).headers.from.email : '';
  const was = await api('sweep', { id, mode: v.mode, days: v.days, to: Number(v.to) });
  if (v.rule) {
    await api('putItem', { kind: 'rule', item: { enabled: true, name: L(`${from} 정리`, `Sweep ${from}`), match: 'all', accountId: 0, conditions: [{ field: 'from', op: 'contains', value: email }], exceptions: [], actions: [Number(v.to) ? { kind: 'move', value: v.to } : { kind: 'delete', value: '' }] } });
  }
  ctx.notify('success', L(`메일 ${was.length}개를 정리했습니다`, `Swept ${was.length} message(s)`));
  return was.length;
}

export async function sourceDialog({ id, subject }, size) {
  const answer = await api('source', { id });
  const text = typeof answer === 'string' ? answer : answer.text ?? answer.source ?? '';
  const split = text.search(/\r?\n\r?\n/);
  await openDialog({
    id: 'source', icon: 'source', ...size, className: 'source-dialog',
    body: `<div class="source-tabs">${textButton('headers', 'list', L('머리글', 'Headers'), { cls: 'on' })}${textButton('all', 'source', L('전체 원본', 'Full source'))}<span class="grow"></span><b class="muted ellipsis">${e(subject ?? '')}</b></div><pre class="source-text" tabindex="0"></pre>`,
    buttons: [{ id: 'copy', label: L('복사', 'Copy'), icon: 'copy' }, { id: 'save', label: L('저장…', 'Save…'), icon: 'save' }, { id: 'close', label: L('닫기', 'Close'), icon: 'check', primary: true }],
    onMount: (box) => {
      const pre = box.querySelector('pre');
      const show = (all) => {
        const shown = all ? text : text.slice(0, split < 0 ? undefined : split);
        pre.innerHTML = e(shown.slice(0, 2_000_000)).replace(/^([\w-]+)(:)/gm, all ? '$&' : '<b>$1</b>$2');
        box.querySelectorAll('.source-tabs [data-act]').forEach((b) => b.classList.toggle('on', (b.dataset.act === 'all') === all));
      };
      show(false);
      box.querySelector('.source-tabs').addEventListener('click', (event) => { const a = event.target.closest('[data-act]'); if (a) show(a.dataset.act === 'all'); });
    },
    onButton: async (b, box) => {
      if (b === 'copy') await clipboardWrite(box.querySelector('pre').textContent);
      if (b === 'save') { const x = await api('exportMessages', { ids: [id], format: 'eml' }); await saveFile(x.name, x.data, 'message/rfc822'); }
      return b === 'close';
    },
  });
  return null;
}

export async function attachedDialog({ id, index }, size) {
  const m = await api('openAttached', { id, index, images: false });
  await openDialog({
    id: 'attached', icon: 'mail', ...size, className: 'attached-dialog',
    body: `<div class="attached-head"><h3>${e(m.headers.subject || L('(제목 없음)', '(no subject)'))}</h3><p><b>${e(personFull(m.headers.from))}</b> <span class="muted">${e(fullTime(m.headers.date))}</span></p><p class="muted">${L('받는 사람', 'To')}: ${e(people(m.headers.to))}</p>${m.attachments.filter((a) => !a.inline).map((a) => `<span class="attachment">${icon(attachmentIcon(a.name, a.mime))}<span>${e(a.name)}</span><small>${sizeText(a.size)}</small></span>`).join('')}</div><iframe class="read-frame" sandbox="allow-same-origin" title="${L('메일 본문', 'Message')}"></iframe>`,
    buttons: [{ id: 'close', label: L('닫기', 'Close'), icon: 'check', primary: true }],
    onMount: (box) => { box.querySelector('iframe').srcdoc = frameHtml(m.html, {}); },
  });
  return null;
}

/** → the search text made from the fields. */
export async function searchDialog({ text = '' }, size) {
  let v = null;
  const answer = await openDialog({
    id: 'search', icon: 'search', ...size, buttons: [{ id: 'cancel', label: L('취소', 'Cancel'), icon: 'close' }, { id: 'folder', label: L('검색 폴더로 저장', 'Save as search folder'), icon: 'searchFolder' }, { id: 'ok', label: L('검색', 'Search'), icon: 'search', primary: true }],
    body: `<div class="form-rows">${formHtml([
      { id: 'words', label: L('찾을 말', 'Words'), icon: 'search', value: text, autofocus: true }, { id: 'from', label: L('보낸 사람', 'From'), icon: 'user' }, { id: 'to', label: L('받는 사람', 'To'), icon: 'people' }, { id: 'subject', label: L('제목', 'Subject'), icon: 'font' }, { id: 'body', label: L('본문', 'Body'), icon: 'file' },
      { id: 'after', label: L('이 날부터', 'From date'), icon: 'calDay', type: 'date' }, { id: 'before', label: L('이 날까지', 'To date'), icon: 'calWeek', type: 'date' },
      { id: 'read', label: L('읽음', 'Read'), icon: 'mailOpen', type: 'select', value: '', options: [['', L('모두', 'Any')], ['is:unread', L('읽지 않음', 'Unread')], ['is:read', L('읽음', 'Read')]] },
      { id: 'attachment', label: L('첨부 파일이 있는 것만', 'With attachments only'), icon: 'attach', type: 'switch' }, { id: 'flagged', label: L('플래그가 있는 것만', 'Flagged only'), icon: 'flag', type: 'switch' }])}</div>`,
    onButton: (b, box) => { v = readForm(box); return true; },
  });
  if (answer === 'cancel' || !v) return null;
  const q = (x) => (/\s/.test(x) ? `"${x.replace(/"/g, '')}"` : x);
  const query = [v.words.trim(), ...['from', 'to', 'subject', 'body'].filter((k) => v[k].trim()).map((k) => `${k}:${q(v[k].trim())}`), v.after && `after:${v.after}`, v.before && `before:${dayText(addDays(fromDay(v.before), 1))}`, v.read, v.attachment && 'has:attachment', v.flagged && 'is:flagged'].filter(Boolean).join(' ');
  if (!query) return null;
  if (answer === 'folder') { await api('putItem', { kind: 'searchfolder', item: { name: query, query } }); ctx.notify('success', L('검색 폴더를 만들었습니다', 'Search folder created')); }
  return query;
}

export async function awayDialog(p, size) {
  const a = ctx.state.away ?? {};
  const from = a.from || startOfDay().getTime();
  const to = a.to || addDays(startOfDay(), 7).getTime();
  let editor = null;
  let v = null;
  const answer = await openDialog({
    id: 'away', icon: 'away', ...size, buttons: okCancel(L('저장', 'Save')),
    body: `<div class="form-rows">${formHtml([
      { id: 'enabled', label: L('자동 회신 보내기', 'Send automatic replies'), icon: 'away', type: 'switch', value: a.enabled === true },
      { id: 'timed', label: L('기간 정하기', 'Only during this time'), icon: 'clock', type: 'switch', value: Boolean(a.from || a.to) },
      { id: 'period', label: L('시작 ~ 끝', 'From – to'), icon: 'calWeek', type: 'html', cls: 'away-time', html: `<input type="datetime-local" data-f="from" value="${wallText(from)}" aria-label="${L('시작', 'From')}"/><input type="datetime-local" data-f="to" value="${wallText(to)}" aria-label="${L('끝', 'To')}"/>` },
      { id: 'onlyContacts', label: L('연락처에 있는 사람에게만', 'Only to my contacts'), icon: 'contactCard', type: 'switch', value: a.onlyContacts === true },
      { id: 'subject', label: L('제목', 'Subject'), icon: 'font', value: a.subject || L('부재중입니다', 'I am away') }])}</div><div class="rich-box"></div>${note(L('같은 사람에게는 7일에 한 번만 보내고, 메일링 리스트와 광고에는 보내지 않습니다. 프로그램이 켜져 있는 동안 동작합니다.', 'Sent to each person at most once in 7 days, never to lists or bulk mail. Works while the program is running.'))}`,
    onMount: (box) => {
      editor = richEditor(box.querySelector('.rich-box'), { small: true, html: a.html || `<p>${L('메일을 보내 주셔서 감사합니다. 지금은 부재중이라 답장이 늦을 수 있습니다.', 'Thank you for your message. I am away at the moment and my answer may be late.')}</p>` });
      const show = () => { box.querySelector('.away-time').classList.toggle('dim', !box.querySelector('[data-f="timed"]').checked); };
      show(); box.addEventListener('change', show);
    },
    onButton: (b, box) => { v = readForm(box); return !v.timed || new Date(v.from) < new Date(v.to) ? true : (box.querySelector('[data-f="to"]').focus(), false); },
  });
  if (answer !== 'ok') return null;
  await api('setAway', { away: { enabled: v.enabled, from: v.timed ? new Date(v.from).getTime() : 0, to: v.timed ? new Date(v.to).getTime() : 0, onlyContacts: v.onlyContacts, subject: v.subject, html: editor.html() } });
  return true;
}

/** → the moment to send at. */
export async function scheduleDialog({ at = 0 }, size) {
  let chosen = 0;
  const answer = await openDialog({
    id: 'schedule', icon: 'sendLater', ...size, buttons: okCancel(L('예약', 'Schedule')),
    body: `<div class="pick-list flat-list">${laterTimes().map(([name, ms]) => `<button type="button" class="pick-row" data-ms="${ms}">${icon('sendLater')}<span class="grow">${e(name)}</span><small>${e(dateText(ms, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))}</small></button>`).join('')}</div><div class="form-rows">${formHtml([{ id: 'when', label: L('날짜와 시간', 'Date and time'), icon: 'today', type: 'datetime-local', value: wallText(at || Date.now() + 3600000) }])}</div>${note(L('그 시간에 프로그램이 켜져 있어야 보냅니다. 꺼져 있었다면 다음에 켤 때 보냅니다.', 'The program must be running at that time; otherwise it is sent when you next start it.'))}`,
    onMount: (box, close) => box.querySelector('.pick-list').addEventListener('click', (event) => { const b = event.target.closest('[data-ms]'); if (b) { chosen = Number(b.dataset.ms); close('ok'); } }),
    onButton: (b, box) => { const ms = new Date(readForm(box).when).getTime(); if (!(ms > Date.now())) { box.querySelector('[data-f="when"]').focus(); return false; } chosen = ms; return true; },
  });
  return answer === 'ok' ? chosen : null;
}
