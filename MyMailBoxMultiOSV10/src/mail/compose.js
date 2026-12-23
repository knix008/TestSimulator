// Writing a letter: recipients as chips with suggestions, the text with its toolbar, attachments,
// pictures in the text, signatures and templates, importance and receipts, sending now or later,
// "undo send", and a draft that is saved by itself. Used by the letter's own window (viewwindow.js)
// and, in a browser, as a layer over the page.
import { api, errorCode } from '../core.js';
import { attempt, ctx, accountOf, senders } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from '../ui/dom.js';
import { iconButton } from '../ui/formkit.js';
import { showMenu } from '../ui/menu.js';
import { confirmDialog, formDialog } from '../ui/dialog.js';
import { richEditor, cleanHtml } from '../ui/richtext.js';
import { openDialogKind } from '../dialogs/open.js';
import { avatarHtml } from '../dialogs/people.js';
import { parsePeople, validEmail, personFull, person, sizeText, attachmentIcon, fullTime, htmlText, dateText } from '../format.js';
import { pickFiles, readFile } from '../platform/native.js';

const LIMIT = 25 * 1024 * 1024;
const sizeOf = (a) => Math.floor((a.data.length * 3) / 4);

/** mailto:a@b.c?subject=… → { to, cc, bcc, subject, text } */
export function parseMailto(url) {
  const [address, query = ''] = String(url).replace(/^mailto:/i, '').split('?');
  const decode = (x) => { try { return decodeURIComponent(x); } catch { return x; } };
  const q = Object.fromEntries(query.split('&').filter(Boolean).map((p) => { const [k, ...v] = p.split('='); return [k.toLowerCase(), decode(v.join('='))]; }));
  return { to: [decode(address), q.to].filter(Boolean).join(','), cc: q.cc ?? '', bcc: q.bcc ?? '', subject: q.subject ?? '', text: q.body ?? '' };
}

/** The quoted letter under an answer. */
function quoteHtml(start) {
  if (!start.quote) return start.quoted ?? '';
  const q = start.quote;
  const line = (name, value) => (value ? `<b>${name}:</b> ${e(value)}<br>` : '');
  const all = (l) => (l ?? []).map(personFull).join('; ');
  return `<div style="border-top:1px solid #a8a29e;padding-top:8px;margin-top:12px"><p style="margin:0 0 10px">${line(L('보낸 사람', 'From'), personFull(q.from))}${line(L('보낸 날짜', 'Sent'), fullTime(q.date))}${line(L('받는 사람', 'To'), all(q.to))}${line(L('참조', 'Cc'), all(q.cc))}${line(L('제목', 'Subject'), q.subject)}</p></div>${start.quoted}`;
}

/**
 * createCompose(host, params, { close, title(text) }) — close(result): 'sent' | 'saved' | 'discarded' | null.
 * params: { kind, id, to, cc, bcc, subject, html, text, attachments, mailto, answers, minimal }
 */
export async function createCompose(host, params, { close, title = () => {} }) {
  const kind = params.kind ?? 'new';
  const start = params.id ? await api('reply', { id: params.id, kind }) : { message: {}, draftId: 0 };
  const m = { to: [], cc: [], bcc: [], replyTo: [], subject: '', importance: 1, sensitivity: '', readReceipt: false, deliveryReceipt: false, attachments: [], ...start.message };
  const from = params.mailto ? parseMailto(params.mailto) : params;
  for (const key of ['to', 'cc', 'bcc']) { const more = Array.isArray(from[key]) ? from[key] : parsePeople(from[key] ?? ''); m[key] = [...(m[key] ?? []), ...more]; }
  if (from.subject) m.subject = from.subject;
  const list = senders();
  const wanted = m.from?.email ? list.find((x) => x.email.toLowerCase() === m.from.email.toLowerCase()) : list.find((x) => x.accountId === params.accountId);
  let me = wanted ?? list[0] ?? null;
  let answers = params.answers ?? start.answers ?? null;
  let draftId = start.draftId ?? 0;
  let dirty = false;
  let sending = false;
  let files = [...(m.attachments ?? []), ...(params.attachments ?? [])].map((a) => ({ cid: '', ...a }));
  let sendAt = 0;
  let plain = m.plain === true;
  const templates = await api('items', { kind: 'template' }).catch(() => []);
  const signatureOf = (sender) => { const a = accountOf(sender?.accountId); const id = ['reply', 'replyAll', 'forward', 'attach'].includes(kind) ? a?.signatureReply : a?.signatureNew; return templates.find((x) => x.signature && x.id === id)?.html ?? ''; };
  const signatureBlock = (html) => `<div data-signature>${html}</div>`;

  // Pictures in the text come as cid: names; while writing they are shown from their data.
  const shown = new Set();
  const show = (html) => files.reduce((text, a) => {
    if (!a.cid || !text.includes(`cid:${a.cid}`)) return text;
    shown.add(a);
    return text.split(`cid:${a.cid}`).join(`data:${a.mime};base64,${a.data}`);
  }, html);
  const own = ['edit', 'again'].includes(kind) ? show(m.html ?? '') : '';
  const written = from.html ?? (from.text ? `<p>${e(from.text).replace(/\n/g, '<br>')}</p>` : '');
  const quote = own ? '' : show(quoteHtml(start));
  // A picture the text shows is not listed as an attachment as well.
  files = files.filter((a) => !shown.has(a));
  const top = ctx.settings().quoteTop;
  const sign = signatureOf(me);
  const body = own || `${top ? '' : quote}${written || '<p><br></p>'}${sign ? `<p><br></p>${signatureBlock(sign)}` : ''}${top && quote ? `<p><br></p>${quote}` : ''}`;

  host.classList.add('compose');
  host.innerHTML = `<div class="compose-bar" role="toolbar" aria-label="${L('메일 쓰기', 'Writing')}">
      <button type="button" class="button primary send-button" data-act="send" title="${L('보내기', 'Send')} (Ctrl+Enter)">${icon('sentBox')}<span>${L('보내기', 'Send')}</span></button>${iconButton('send-menu', 'caretDown', L('나중에 보내기…', 'Send later…'), { cls: 'send-more' })}
      <span class="tool-sep"></span>${iconButton('attach', 'attach', L('파일 첨부', 'Attach files'))}${iconButton('signature', 'signature', L('서명', 'Signature'))}${iconButton('template', 'template', L('서식 파일', 'Templates'))}
      <span class="tool-sep"></span>${iconButton('high', 'importanceHigh', L('중요도 높음', 'High importance'))}${iconButton('low', 'importanceLow', L('중요도 낮음', 'Low importance'))}${iconButton('options', 'gear', L('보내기 옵션', 'Sending options'))}
      <span class="tool-sep"></span>${iconButton('save', 'save', L('임시 보관함에 저장', 'Save the draft'))}${iconButton('print', 'print', L('인쇄', 'Print'))}${iconButton('discard', 'trash', L('버리기', 'Discard'))}
      <span class="grow"></span><span class="compose-state muted" aria-live="polite"></span></div>
    <div class="compose-head">
      <div class="compose-line"><span class="compose-label">${L('보내는 사람', 'From')}</span><button type="button" class="from-button" data-act="from"></button><span class="grow"></span><button type="button" class="link-button" data-act="cc">${L('참조', 'Cc')}</button><button type="button" class="link-button" data-act="bcc">${L('숨은 참조', 'Bcc')}</button></div>
      ${[['to', L('받는 사람', 'To')], ['cc', L('참조', 'Cc')], ['bcc', L('숨은 참조', 'Bcc')]].map(([key, name]) => `<div class="compose-line" data-line="${key}" ${key !== 'to' && !m[key].length ? 'hidden' : ''}><button type="button" class="compose-label pick" data-act="book" title="${L('주소록에서 고르기', 'Choose from the address book')}">${name}</button><div class="chips" data-chips="${key}"><input type="text" aria-label="${name}" autocomplete="off" spellcheck="false"/></div></div>`).join('')}
      <div class="compose-line"><span class="compose-label">${L('제목', 'Subject')}</span><input type="text" class="subject-input" value="${e(m.subject)}" aria-label="${L('제목', 'Subject')}"/></div>
      <div class="compose-notes"></div><div class="attachments compose-files"></div></div>
    <div class="compose-text"></div><div class="drop-here" hidden>${icon('attach')}<b>${L('여기에 놓으면 첨부합니다', 'Drop here to attach')}</b></div>`;
  const $ = (q) => host.querySelector(q);
  const editor = richEditor($('.compose-text'), {
    html: body, spellcheck: ctx.settings().spellcheck, font: ctx.settings().mailFont, size: ctx.settings().mailFontSize,
    onChange: () => touch(), onFiles: (l) => addFiles(l),
  });
  // Pasted text loses its ids: the signature is found again by its marker.
  if (sign) { const block = [...editor.el.querySelectorAll('[data-signature]')][0]; if (block) block.dataset.signature = ''; }

  // ───────────── recipients
  const chips = { to: [], cc: [], bcc: [] };
  for (const key of Object.keys(chips)) chips[key] = m[key].filter((x) => x.email);
  const drawChips = (key) => {
    const box = $(`[data-chips="${key}"]`);
    box.querySelectorAll('.chip').forEach((x) => x.remove());
    const input = box.querySelector('input');
    chips[key].forEach((p, i) => {
      const chip = document.createElement('span');
      chip.className = `chip ${validEmail(p.email) ? '' : 'bad'}`;
      chip.draggable = true;
      chip.dataset.i = i;
      chip.title = p.email.startsWith('group:') ? p.name : personFull(p);
      chip.innerHTML = `${p.email.startsWith('group:') ? icon('people', 'icon tiny') : ''}<span>${e(person(p))}</span><button type="button" data-remove aria-label="${L('빼기', 'Remove')}">${icon('close', 'icon tiny')}</button>`;
      box.insertBefore(chip, input);
    });
  };
  const addPeople = (key, people) => {
    for (const p of people) if (p.email && !chips[key].some((x) => x.email.toLowerCase() === p.email.toLowerCase())) chips[key].push({ name: p.name ?? '', email: p.email });
    $(`[data-line="${key}"]`).hidden = false;
    drawChips(key); touch();
  };
  let suggest = null;
  const closeSuggest = () => { suggest?.el.remove(); suggest = null; };
  const takeInput = (key) => { const input = $(`[data-chips="${key}"] input`); const text = input.value.trim().replace(/[,;]$/, ''); if (text) { input.value = ''; addPeople(key, parsePeople(text)); } closeSuggest(); };
  for (const key of Object.keys(chips)) {
    drawChips(key);
    const box = $(`[data-chips="${key}"]`);
    const input = box.querySelector('input');
    let asked = 0;
    const offer = async () => {
      const text = input.value.trim();
      const mine = ++asked;
      if (!text) { closeSuggest(); return; }
      const found = await api('suggest', { text }).catch(() => []);
      if (mine !== asked || input !== document.activeElement) return;
      closeSuggest();
      if (!found.length) return;
      const el = document.createElement('div');
      el.className = 'suggest popup-menu';
      el.innerHTML = found.slice(0, 8).map((x, i) => `<button type="button" class="suggest-row ${i ? '' : 'on'}" data-i="${i}">${avatarHtml(x.group ? { group: true, name: x.name } : { name: x.name || x.email, photo: x.photo })}<span class="two-lines"><b>${e(x.name || x.email)}</b><small class="muted">${e(x.group ? L(`그룹 · ${x.count}명`, `Group · ${x.count}`) : x.email)}</small></span></button>`).join('');
      document.body.append(el);
      const r = input.getBoundingClientRect();
      el.style.left = `${Math.min(r.left, innerWidth - el.offsetWidth - 8)}px`;
      el.style.top = `${Math.min(r.bottom + 4, innerHeight - el.offsetHeight - 8)}px`;
      suggest = { el, found, at: 0, pick: (i) => { input.value = ''; addPeople(key, [found[i]]); closeSuggest(); input.focus(); } };
      el.addEventListener('pointerdown', (event) => { event.preventDefault(); const b = event.target.closest('[data-i]'); if (b) suggest.pick(Number(b.dataset.i)); });
    };
    input.addEventListener('input', () => { if (/[,;]\s*$/.test(input.value) && !/"[^"]*$/.test(input.value)) takeInput(key); else offer(); touch(); });
    input.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (suggest && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) { event.preventDefault(); suggest.at = (suggest.at + (event.key === 'ArrowDown' ? 1 : -1) + suggest.found.length) % Math.min(8, suggest.found.length); suggest.el.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i === suggest.at)); } else if (['Enter', 'Tab'].includes(event.key) && input.value.trim() && !event.ctrlKey) {
        event.preventDefault();
        if (suggest && !validEmail(input.value.trim())) suggest.pick(suggest.at); else takeInput(key);
      } else if (event.key === 'Escape' && suggest) { event.stopPropagation(); closeSuggest(); } else if (event.key === 'Backspace' && !input.value && chips[key].length) { chips[key].pop(); drawChips(key); touch(); }
    });
    input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) takeInput(key); }, 120));
    input.addEventListener('paste', (event) => { const text = event.clipboardData.getData('text/plain'); if (/[,;\n<]/.test(text)) { event.preventDefault(); addPeople(key, parsePeople(text)); } });
    box.addEventListener('click', (event) => {
      const chip = event.target.closest('.chip');
      if (event.target.closest('[data-remove]')) { chips[key].splice(Number(chip.dataset.i), 1); drawChips(key); touch(); } else if (chip) chipMenu(key, Number(chip.dataset.i), chip); else input.focus();
    });
    // Chips move between To, Cc and Bcc.
    box.addEventListener('dragstart', (event) => { const chip = event.target.closest?.('.chip'); if (chip) event.dataTransfer.setData('application/x-recipient', JSON.stringify([key, Number(chip.dataset.i)])); });
    box.addEventListener('dragover', (event) => { if (event.dataTransfer.types.includes('application/x-recipient')) event.preventDefault(); });
    box.addEventListener('drop', (event) => { const x = event.dataTransfer.getData('application/x-recipient'); if (!x) return; event.preventDefault(); const [k, i] = JSON.parse(x); if (k === key) return; const [p] = chips[k].splice(i, 1); drawChips(k); addPeople(key, [p]); });
  }
  const chipMenu = (key, i, chip) => {
    const p = chips[key][i];
    showMenu([
      { label: L('편집…', 'Edit…'), icon: 'edit', run: async () => { const v = await formDialog({ title: L('받는 사람', 'Recipient'), icon: 'user', fields: [{ id: 'who', label: L('이름과 주소', 'Name and address'), icon: 'mail', value: personFull(p), autofocus: true }] }); const [x] = parsePeople(v?.who ?? ''); if (x) { chips[key][i] = x; drawChips(key); touch(); } } },
      ...['to', 'cc', 'bcc'].filter((k) => k !== key).map((k) => ({ label: { to: L('받는 사람으로', 'Move to To'), cc: L('참조로', 'Move to Cc'), bcc: L('숨은 참조로', 'Move to Bcc') }[k], icon: { to: 'user', cc: 'copy', bcc: 'privateMark' }[k], run: () => { chips[key].splice(i, 1); drawChips(key); addPeople(k, [p]); } })),
      ...(p.email.startsWith('group:') ? [{ label: L('구성원으로 펼치기', 'Expand to members'), icon: 'people', run: attempt(async () => { const g = await api('item', { id: p.email.slice(6) }); chips[key].splice(i, 1); drawChips(key); addPeople(key, (g?.members ?? []).map((x) => (typeof x === 'string' ? { email: x } : x))); }) }] : []),
      'sep', { label: L('빼기', 'Remove'), icon: 'close', run: () => { chips[key].splice(i, 1); drawChips(key); touch(); } },
    ], chip);
  };

  // ───────────── the head
  const drawFrom = () => { $('.from-button').innerHTML = me ? `<span>${e(personFull(me))}</span>${icon('caretDown', 'icon tiny')}` : `<span class="danger-text">${L('메일 계정이 없습니다', 'No mail account')}</span>`; };
  const drawNotes = () => {
    host.querySelector('[data-act="high"]').classList.toggle('active', m.importance === 2);
    host.querySelector('[data-act="low"]').classList.toggle('active', m.importance === 0);
    const words = [m.importance === 2 && ['importanceHigh', L('중요도 높음', 'High importance')], m.importance === 0 && ['importanceLow', L('중요도 낮음', 'Low importance')], m.readReceipt && ['receipt', L('읽음 확인 요청', 'Read receipt requested')], m.deliveryReceipt && ['sentCheck', L('배달 확인 요청', 'Delivery receipt requested')], m.sensitivity && ['privateMark', { private: L('개인', 'Private'), personal: L('사적인 메일', 'Personal'), 'company-confidential': L('회사 비밀', 'Confidential') }[m.sensitivity.toLowerCase()] ?? m.sensitivity], plain && ['textFile', L('일반 텍스트', 'Plain text')], m.replyTo?.length && ['reply', `${L('답장 받을 주소', 'Reply to')}: ${m.replyTo.map(person).join(', ')}`], sendAt && ['sendLater', `${L('보낼 시간', 'Send at')}: ${dateText(sendAt, { month: 'short', day: 'numeric', weekday: 'short', hour: 'numeric', minute: '2-digit' })}`]].filter(Boolean);
    $('.compose-notes').innerHTML = words.map(([g, text]) => `<span class="compose-note">${icon(g, 'icon tiny')}${e(text)}</span>`).join('');
  };
  const drawFiles = () => {
    const total = files.reduce((n, a) => n + sizeOf(a), 0);
    $('.compose-files').innerHTML = files.map((a, i) => `<span class="attachment" data-file="${i}" title="${e(a.name)}">${icon(attachmentIcon(a.name, a.mime))}<span>${e(a.name)}</span><small>${sizeText(sizeOf(a))}</small>${iconButton('drop-file', 'close', L('빼기', 'Remove'))}</span>`).join('') + (files.length > 1 ? `<small class="muted ${total > LIMIT ? 'danger-text' : ''}">${L('모두', 'Total')} ${sizeText(total)}</small>` : '');
  };
  const addFiles = attempt(async (l) => {
    for (const f of l) { const x = await readFile(f); files.push({ name: x.name, mime: x.mime || 'application/octet-stream', data: x.data, cid: '' }); }
    drawFiles(); touch();
    if (files.reduce((n, a) => n + sizeOf(a), 0) > LIMIT) ctx.notify('warning', L('첨부 파일이 25MB를 넘습니다. 받는 서버가 거절할 수 있습니다.', 'The attachments are over 25 MB; many servers refuse that.'));
  });

  // ───────────── the draft
  const say = (text) => { $('.compose-state').textContent = text; };
  let saveTimer = 0;
  let saving = Promise.resolve();
  function touch() {
    dirty = true;
    clearTimeout(saveTimer);
    if (!sending) saveTimer = setTimeout(() => save(), 8000);
    title($('.subject-input').value.trim());
  }
  /** The letter as the engine wants it: pictures in the text become attachments with a name. */
  function outgoing() {
    const page = editor.el.cloneNode(true);
    page.querySelectorAll('[data-signature]').forEach((x) => x.removeAttribute('data-signature'));
    const attachments = files.map((a) => ({ name: a.name, mime: a.mime, data: a.data, cid: '' }));
    const known = new Map();
    page.querySelectorAll('img[src^="data:"]').forEach((img) => {
      const found = /^data:([^;,]+);base64,(.*)$/s.exec(img.getAttribute('src'));
      if (!found) return;
      let cid = known.get(found[2]);
      if (!cid) { cid = `img${known.size + 1}.${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}@mymailbox`; known.set(found[2], cid); attachments.push({ name: img.alt || `image${known.size}.${found[1].split('/')[1].replace('jpeg', 'jpg')}`, mime: found[1], data: found[2], cid }); }
      img.setAttribute('src', `cid:${cid}`);
    });
    const font = ctx.settings().mailFont;
    const html = `<div style="font-family:${font ? `'${font.replace(/['"<>;]/g, '')}',` : ''}'Malgun Gothic','Segoe UI',sans-serif;font-size:${ctx.settings().mailFontSize}pt">${page.innerHTML}</div>`;
    return { ...m, accountId: me?.accountId ?? 0, from: { name: me?.name ?? '', email: me?.email ?? '' }, to: chips.to, cc: chips.cc, bcc: chips.bcc, subject: $('.subject-input').value.trim(), html: plain ? '' : html, text: plain ? editor.text() : htmlText(page.innerHTML), plain, attachments };
  }
  const empty = () => !chips.to.length && !chips.cc.length && !$('.subject-input').value.trim() && !files.length && !editor.text().replace(htmlText(sign), '').trim() && !editor.el.querySelector('img');
  function save(quiet = true) {
    clearTimeout(saveTimer);
    if (!me || (quiet && (!dirty || empty()))) return saving;
    saving = saving.then(async () => {
      dirty = false;
      try { draftId = await api('saveDraft', { message: outgoing(), draftId }); say(L(`임시 저장됨 ${dateText(Date.now(), { hour: 'numeric', minute: '2-digit' })}`, `Draft saved ${dateText(Date.now(), { hour: 'numeric', minute: '2-digit' })}`)); } catch (error) { dirty = true; if (!quiet) await ctx.fail(error); }
    });
    return saving;
  }
  const send = attempt(async () => {
    if (sending) return;
    for (const key of Object.keys(chips)) takeInput(key);
    const all = [...chips.to, ...chips.cc, ...chips.bcc];
    if (!me) { await openDialogKind('addaccount'); return; }
    if (!all.length) { ctx.notify('warning', L('받는 사람을 한 명 이상 넣으세요', 'Add at least one recipient')); $('[data-chips="to"] input').focus(); return; }
    const bad = all.find((x) => !validEmail(x.email));
    if (bad) { ctx.notify('warning', L(`"${bad.email}"은(는) 이메일 주소가 아닙니다`, `“${bad.email}” is not an e-mail address`)); return; }
    if (!$('.subject-input').value.trim() && await confirmDialog({ title: L('제목 없음', 'No subject'), message: L('제목 없이 보낼까요?', 'Send without a subject?'), yes: L('보내기', 'Send'), icon: 'question' }) !== 'yes') { $('.subject-input').focus(); return; }
    // The writer's own words only: the quoted letter may well speak of attachments.
    const words = editor.text().split(/\n[^\n]*(보낸 사람|From):/)[0];
    if (ctx.settings().attachmentReminder && !files.length && /첨부|붙임|attach(ed|ment|ing)?\b|enclosed/i.test(`${words} ${$('.subject-input').value}`) && await confirmDialog({ title: L('첨부 파일', 'Attachment'), message: L('첨부한다고 쓰셨는데 첨부 파일이 없습니다. 그대로 보낼까요?', 'You wrote about an attachment, but there is none. Send anyway?'), yes: L('그대로 보내기', 'Send anyway'), icon: 'attach' }) !== 'yes') return;
    sending = true;
    clearTimeout(saveTimer);
    await saving;
    host.classList.add('sending');
    try {
      const delay = ctx.settings().undoSeconds * 1000;
      const id = await api('send', { message: outgoing(), sendAt: sendAt || (delay ? Date.now() + delay : 0), draftId, answers });
      ctx.sending?.(id, { scheduled: Boolean(sendAt), at: sendAt, seconds: sendAt ? 0 : ctx.settings().undoSeconds });
      dirty = false;
      close('sent');
    } catch (error) { sending = false; host.classList.remove('sending'); await ctx.fail(error); if (errorCode(error) === 'recipient') $('[data-chips="to"] input').focus(); }
  });
  const leave = attempt(async () => {
    for (const key of Object.keys(chips)) takeInput(key);
    if (sending) return;
    if (!dirty || empty()) { close(draftId ? 'saved' : 'discarded'); return; }
    const a = await confirmDialog({ title: L('메일 쓰기', 'Writing'), message: L('쓰던 메일을 임시 보관함에 저장할까요?', 'Save this letter as a draft?'), yes: L('저장', 'Save'), no: L('저장 안 함', 'Don’t save'), icon: 'drafts' });
    if (a === 'yes') { await save(false); if (!dirty) close('saved'); } else if (a === 'no') { if (draftId && kind !== 'edit') await api('delete', { ids: [draftId], forever: true }).catch(() => {}); dirty = false; close('discarded'); }
  });

  // ───────────── the toolbar
  const signMenu = (anchor) => showMenu([
    ...templates.filter((x) => x.signature).map((x) => ({ label: x.name, icon: 'signature', run: () => setSignature(x.html) })),
    { label: L('서명 없음', 'No signature'), icon: 'close', run: () => setSignature('') }, 'sep',
    { label: L('서명 관리…', 'Manage signatures…'), icon: 'gear', run: async () => { await openDialogKind('signatures'); const l = await api('items', { kind: 'template' }); templates.splice(0, templates.length, ...l); } },
  ], anchor);
  function setSignature(html) {
    let block = editor.el.querySelector('[data-signature]');
    if (!html) { block?.remove(); touch(); return; }
    if (!block) { block = document.createElement('div'); block.dataset.signature = ''; const quoted = [...editor.el.children].find((x) => /^border-top/.test(x.getAttribute('style') ?? '')); editor.el.insertBefore(block, quoted ?? null); }
    block.innerHTML = cleanHtml(html);
    touch();
  }
  const optionsMenu = (anchor) => showMenu([
    { label: L('읽음 확인 요청', 'Request a read receipt'), icon: 'receipt', checked: m.readReceipt, run: () => { m.readReceipt = !m.readReceipt; drawNotes(); touch(); } },
    { label: L('배달 확인 요청', 'Request a delivery receipt'), icon: 'sentCheck', checked: m.deliveryReceipt, run: () => { m.deliveryReceipt = !m.deliveryReceipt; drawNotes(); touch(); } },
    { label: L('민감도', 'Sensitivity'), icon: 'privateMark', items: [['', L('보통', 'Normal')], ['Personal', L('사적인 메일', 'Personal')], ['Private', L('개인', 'Private')], ['Company-Confidential', L('회사 비밀', 'Confidential')]].map(([v, name]) => ({ label: name, checked: m.sensitivity === v, run: () => { m.sensitivity = v; drawNotes(); touch(); } })) },
    { label: L('일반 텍스트로 보내기', 'Send as plain text'), icon: 'textFile', checked: plain, run: () => { plain = !plain; drawNotes(); touch(); } },
    { label: L('답장 받을 주소…', 'Reply-to address…'), icon: 'reply', run: async () => { const v = await formDialog({ title: L('답장 받을 주소', 'Reply-to address'), icon: 'reply', fields: [{ id: 'who', label: L('주소', 'Address'), icon: 'mail', value: (m.replyTo ?? []).map(personFull).join(', '), autofocus: true }] }); if (v) { m.replyTo = parsePeople(v.who).filter((x) => validEmail(x.email)); drawNotes(); touch(); } } },
  ], anchor);
  const templateMenu = (anchor) => showMenu([
    ...templates.filter((x) => !x.signature).map((x) => ({ label: x.name, icon: 'template', run: () => { editor.focus(); editor.insertHtml(cleanHtml(x.html)); if (x.subject && !$('.subject-input').value.trim()) $('.subject-input').value = x.subject; touch(); } })),
    ...(templates.some((x) => !x.signature) ? ['sep'] : []),
    { label: L('이 메일을 서식으로 저장…', 'Save this letter as a template…'), icon: 'save', run: () => openDialogKind('templates', { subject: $('.subject-input').value.trim(), html: editor.html() }).then(async () => templates.splice(0, templates.length, ...await api('items', { kind: 'template' }))) },
    { label: L('서식 관리…', 'Manage templates…'), icon: 'gear', run: () => openDialogKind('templates').then(async () => templates.splice(0, templates.length, ...await api('items', { kind: 'template' }))) },
  ], anchor);
  const schedule = async () => { const at = await openDialogKind('schedule', { at: sendAt }); if (at) { sendAt = at; drawNotes(); await send(); } };
  host.addEventListener('click', attempt(async (event) => {
    const b = event.target.closest('[data-act]');
    if (!b || !host.contains(b)) return;
    const act = b.dataset.act;
    if (act === 'send') await send();
    else if (act === 'send-menu') showMenu([{ label: L('보내기', 'Send'), icon: 'sentBox', key: 'Ctrl+Enter', run: () => { sendAt = 0; send(); } }, { label: L('나중에 보내기…', 'Send later…'), icon: 'sendLater', run: schedule }], b);
    else if (act === 'attach') await addFiles(await pickFiles());
    else if (act === 'signature') signMenu(b);
    else if (act === 'template') templateMenu(b);
    else if (act === 'high' || act === 'low') { const v = act === 'high' ? 2 : 0; m.importance = m.importance === v ? 1 : v; drawNotes(); touch(); } else if (act === 'options') optionsMenu(b);
    else if (act === 'save') await save(false);
    else if (act === 'print') { const { print } = await import('../print.js'); await print($('.subject-input').value || L('새 메일', 'New message'), `<h1>${e($('.subject-input').value)}</h1><table class="head"><tr><td>${L('보내는 사람', 'From')}</td><td>${e(personFull(me))}</td></tr><tr><td>${L('받는 사람', 'To')}</td><td>${e(chips.to.map(personFull).join('; '))}</td></tr></table><div class="letter">${cleanHtml(editor.html())}</div>`); } else if (act === 'discard') {
      if (!empty() && await confirmDialog({ title: L('메일 버리기', 'Discard the letter'), message: L('쓰던 메일을 버릴까요?', 'Discard this letter?'), yes: L('버리기', 'Discard'), danger: true, icon: 'trash' }) !== 'yes') return;
      clearTimeout(saveTimer); dirty = false; await saving;
      if (draftId) await api('delete', { ids: [draftId], forever: false }).catch(() => {});
      close('discarded');
    } else if (act === 'cc' || act === 'bcc') { const line = $(`[data-line="${act}"]`); line.hidden = !line.hidden && !chips[act].length; if (!line.hidden) line.querySelector('input').focus(); } else if (act === 'book') { const r = await openDialogKind('addressbook', {}); if (r) for (const key of Object.keys(chips)) if (r[key]?.length) addPeople(key, r[key]); } else if (act === 'from') showMenu(list.map((x) => ({ label: personFull(x), icon: 'account', checked: x === me, run: () => { me = x; drawFrom(); if (editor.el.querySelector('[data-signature]') || !own) setSignature(signatureOf(me)); touch(); } })), b);
    else if (act === 'drop-file') { files.splice(Number(b.closest('[data-file]').dataset.file), 1); drawFiles(); touch(); }
  }));
  $('.subject-input').addEventListener('input', touch);
  host.addEventListener('keydown', (event) => {
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); send(); }
    if (ctrl && event.key.toLowerCase() === 's') { event.preventDefault(); event.stopPropagation(); save(false); }
    if (event.key === 'Escape' && !suggest && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); leave(); }
  });
  // Files dropped anywhere on the letter; a picture dropped on the text goes into the text.
  const drop = $('.drop-here');
  let inside = 0;
  host.addEventListener('dragenter', (event) => { if (event.dataTransfer.types.includes('Files')) { inside += 1; drop.hidden = false; } });
  host.addEventListener('dragleave', (event) => { if (event.dataTransfer.types.includes('Files')) { inside -= 1; if (inside <= 0) { inside = 0; drop.hidden = true; } } });
  host.addEventListener('dragover', (event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); });
  host.addEventListener('drop', (event) => { if (!event.dataTransfer.files.length) return; event.preventDefault(); inside = 0; drop.hidden = true; addFiles([...event.dataTransfer.files]); }, true);

  drawFrom(); drawNotes(); drawFiles();
  title(m.subject);
  setTimeout(() => { dirty = false; if (chips.to.length) editor.focus(top); else $('[data-chips="to"] input').focus(); }, 30);
  return { leave, send, save, dirty: () => dirty && !empty(), editor, chips, files: () => files, addPeople, outgoing, setSubject: (text) => { $('.subject-input').value = text; touch(); } };
}
