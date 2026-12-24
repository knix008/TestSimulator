// Browsing the user's own site through the program: every request and answer in a list, each of them to
// look at, change and send once more; and the sign-in and the pages seen, for the next check. The way
// is open as long as this dialog is.
import { api, errorText } from '../core.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { openDialog } from '../ui/dialog.js';
import { escapeHtml as e } from '../ui/dom.js';
import { emptyHtml, iconButton, note, textButton } from '../ui/formkit.js';
import { clipboardWrite, desktop, openExternal } from '../platform/native.js';
import { count } from '../format.js';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
/** Pictures, styles and scripts: many, and seldom what one looks for. */
const plain = (x) => /^(image|font|audio|video)\//.test(x.kind) || /css|javascript/.test(x.kind);
const size = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
/** This computer is the one the page is looked at on; the way is open to it alone. */
const here = () => desktop || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

/** `opened`: what relayStart answered. Who opened the way closes it after this dialog. */
export async function relayDialog({ target, opened }, dims) {
  let rows = []; let last = 0; let chosen = 0; let words = ''; let all = false; let busy = false; let result = null;
  const shown = () => rows.filter((x) => (all || !plain(x)) && (!words || `${x.method} ${x.path} ${x.status}`.toLowerCase().includes(words)));
  const rowHtml = (x) => `<button type="button" class="relay-row ${x.id === chosen ? 'on' : ''} ${x.error || x.status >= 500 ? 'bad' : x.status >= 400 ? 'odd' : ''}" data-n="${x.id}" title="${e(`${x.method} ${x.path}`)}"><span>${x.again ? icon('sendLater', 'icon tiny') : ''}</span><b>${e(x.method)}</b><span class="ellipsis">${e(x.path)}</span><span>${x.error ? '–' : x.status}</span><span>${size(x.size)}</span><span>${count(x.ms)} ms</span></button>`;
  const editor = `<div class="relay-line"><select data-what="method" data-icon="moveTo" aria-label="${L('방식', 'Method')}">${METHODS.map((m) => `<option>${m}</option>`).join('')}</select><input type="text" data-what="path" value="/" spellcheck="false" autocomplete="off" data-own-enter aria-label="${L('주소', 'Path')}"/>${textButton('send', 'sentBox', L('보내기', 'Send'), { cls: 'primary' })}</div>
    <label class="relay-label">${icon('header')}<span>${L('요청 헤더 (한 줄에 하나)', 'Request headers (one a line)')}</span></label><textarea data-what="headers" rows="5" spellcheck="false" aria-label="${L('요청 헤더', 'Request headers')}"></textarea>
    <label class="relay-label">${icon('textFile')}<span>${L('보낼 내용', 'Body')}</span></label><textarea data-what="body" rows="3" spellcheck="false" aria-label="${L('보낼 내용', 'Body')}"></textarea>
    <label class="relay-label">${icon('reply')}<span class="grow" data-status>${L('답', 'Answer')}</span></label><pre class="relay-answer" tabindex="0"></pre>`;
  await openDialog({
    id: 'relay', icon: 'relay', ...dims, className: 'relay-dialog',
    body: `<div class="relay-top">${textButton('open', 'globe', L('브라우저로 열기', 'Open in the browser'), { cls: 'primary' })}<code class="ellipsis" title="${e(opened.url)}">${e(opened.url)}</code>${iconButton('copy', 'copy', L('주소 복사', 'Copy the address'))}<span class="relay-to ellipsis" title="${e(opened.site)}">${icon('target')}<span class="ellipsis">${e(opened.site)}</span></span></div>
      ${note(here() ? L('이 주소로 사이트를 둘러보고 로그인하세요. 오가는 요청과 답이 아래에 쌓입니다. 이 컴퓨터에서만, 이 창이 열려 있는 동안만 열리며, 내용은 메모리에만 두고 창을 닫으면 지웁니다.', 'Browse the site at this address and sign in. Every request and answer appears below. It is open on this computer only, and only while this window is; nothing is written to disk, and all is gone when it closes.') : L('이 주소는 서버가 도는 컴퓨터의 브라우저에서만 열립니다. 여기서는 요청을 고쳐 보내는 것만 할 수 있습니다.', 'This address opens only in a browser on the computer the server runs on. From here you can only write and send requests.'), here() ? 'shield' : 'warning')}
      <div class="relay-split"><section class="relay-left"><div class="relay-bar"><span class="relay-search">${icon('filter')}<input type="search" data-what="filter" placeholder="${L('주소·상태로 거르기', 'Filter by path or status')}" aria-label="${L('거르기', 'Filter')}" spellcheck="false" autocomplete="off"/></span>${iconButton('all', 'picture', L('그림·스타일·스크립트도 보기', 'Also pictures, styles and scripts'))}${iconButton('clear', 'sweep', L('목록 비우기', 'Empty the list'))}</div><div class="relay-list" tabindex="0"></div></section><section class="relay-right">${editor}</section></div>
      <div class="relay-said" aria-live="polite"></div>`,
    buttons: [{ id: 'cancel', label: L('닫기', 'Close'), icon: 'close' }, { id: 'check', label: L('로그인과 본 주소로 검사', 'Check with this sign-in and pages'), icon: 'scan' }],
    onMount: (box) => {
      const $ = (s) => box.querySelector(s);
      const what = (id) => $(`[data-what="${id}"]`);
      const say = (html = '') => { $('.relay-said').innerHTML = html; };
      const wrong = (error) => say(`<p class="test-line bad">${icon('error')}<span>${e(errorText(error).replace('\n', ' '))}</span></p>`);
      const draw = () => {
        const list = $('.relay-list'); const low = list.scrollTop + list.clientHeight >= list.scrollHeight - 30;
        const now = shown();
        list.innerHTML = now.length ? now.map(rowHtml).join('') : emptyHtml('relay', rows.length ? L('거른 결과가 없습니다', 'Nothing matches') : L('아직 오간 것이 없습니다', 'Nothing yet'), rows.length ? '' : L('"브라우저로 열기"를 눌러 둘러보거나, 오른쪽에서 요청을 써서 보내세요', 'Open the site in the browser, or write a request on the right'));
        if (low) list.scrollTop = list.scrollHeight;
      };
      const take = (s) => { rows = [...rows.filter((x) => x.id >= s.first), ...s.list.filter((x) => x.id > last)]; last = Math.max(last, s.last); };
      const poll = async () => {
        if (!box.isConnected) return;
        try {
          const s = await api('relayState', { since: last });
          if (!s.on) { wrong('relay-off'); return; }
          if (s.list.length) { take(s); draw(); }
        } catch (error) { wrong(error); }
        setTimeout(poll, 800);
      };
      const show = (x) => {
        chosen = x.id;
        const select = what('method');
        if (![...select.options].some((o) => o.value === x.method)) select.add(new Option(x.method, x.method));
        select.value = x.method; select.dispatchEvent(new Event('change', { bubbles: true }));
        what('path').value = x.path; what('headers').value = x.asked; what('body').value = x.body ?? '';
        what('body').placeholder = x.body === null ? L('글이 아닌 내용이라 보여 줄 수 없습니다', 'Not text: it cannot be shown') : '';
        $('[data-status]').textContent = x.error ? L('답을 받지 못했습니다', 'No answer') : `${L('답', 'Answer')} ${x.status} · ${size(x.size)} · ${count(x.ms)} ms`;
        $('.relay-answer').textContent = x.error ? errorText(x.error) : `${x.heads}\n\n${x.answer ?? L('(글이 아닌 내용입니다)', '(Not text)')}${x.cut ? L('\n\n… 뒷부분은 보여 주지 않습니다', '\n\n… the rest is not shown') : ''}`;
        $('.relay-answer').scrollTop = 0;
      };
      const send = async () => {
        if (busy) return;
        busy = true; say();
        try {
          const x = await api('relaySend', { method: what('method').value, path: what('path').value, headers: what('headers').value, body: what('body').value });
          take(await api('relayState', { since: last })); show(x);
        } catch (error) { wrong(error); } finally { busy = false; draw(); }
      };
      box.addEventListener('click', async (event) => {
        const row = event.target.closest('[data-n]')?.dataset.n;
        const act = event.target.closest('[data-act]')?.dataset.act;
        try {
          if (row) { show(await api('relayGet', { n: Number(row) })); draw(); }
          if (act === 'open') await openExternal(opened.url);
          if (act === 'copy') { await clipboardWrite(opened.url); say(`<p class="test-line good">${icon('check')}<span>${L('복사했습니다', 'Copied')}</span></p>`); }
          if (act === 'all') { all = !all; event.target.closest('[data-act]').classList.toggle('active', all); draw(); }
          if (act === 'clear') { await api('relayClear'); rows = []; chosen = 0; draw(); }
          if (act === 'send') await send();
        } catch (error) { wrong(error); }
      });
      what('filter').addEventListener('input', (event) => { words = event.target.value.trim().toLowerCase(); draw(); });
      box.addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.target === what('path') && !event.isComposing) { event.preventDefault(); send(); } });
      box.addEventListener('relay-wrong', (event) => wrong(event.detail));
      draw();
      poll();
    },
    onButton: async (id, box) => {
      if (id !== 'check') return true;
      try {
        const kept = await api('relayKeep');
        if (!kept.signedIn && !kept.pages) { box.querySelector('.relay-said').innerHTML = `<p class="test-line bad">${icon('warning')}<span>${L('먼저 브라우저로 사이트를 둘러보세요. 아직 본 주소가 없습니다.', 'Browse the site first: no page has been seen yet.')}</span></p>`; return false; }
        result = { check: target.id, ...kept };
        return true;
      } catch (error) { box.dispatchEvent(new CustomEvent('relay-wrong', { detail: error })); return false; }
    },
  });
  return result;
}
