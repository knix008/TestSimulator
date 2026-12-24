// Threat lookup: what public services know about one hash, name or address. Nothing is asked until the
// button is pressed, and only what stands in the field is sent.
import { api, errorText } from '../core.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { openDialog } from '../ui/dialog.js';
import { escapeHtml as e } from '../ui/dom.js';
import { iconButton, note, textButton } from '../ui/formkit.js';
import { chooseFile, desktop, openExternal } from '../platform/native.js';

const STATES = () => ({
  bad: [L('악성으로 알려짐', 'Known to be malicious'), 'warning'], noted: [L('기록 있음', 'On record'), 'info'], known: [L('알려진 정상 파일', 'Known good file'), 'check'],
  clean: [L('신고 없음', 'Nothing reported'), 'check'], unknown: [L('자료 없음', 'Not known'), 'question'], 'needs-key': [L('키 필요', 'Needs a key'), 'key'], failed: [L('답을 받지 못함', 'No answer'), 'error'], '': [L('아직 묻지 않음', 'Not asked yet'), 'dot'],
});
const WHY = () => ({ refused: L('키가 맞지 않거나 권한이 없습니다', 'The key was refused'), busy: L('요청이 너무 많습니다. 잠시 뒤에 다시 하세요.', 'Too many requests. Try again later.'), timeout: L('시간이 지났습니다', 'It took too long'), dns: L('인터넷 연결을 확인하세요', 'Check the internet connection'), connect: L('연결할 수 없습니다', 'It cannot be reached') });
const FACTS = () => ({ ports: L('열린 포트', 'Open ports'), vulns: L('알려진 취약점', 'Known vulnerabilities'), tags: L('꼬리표', 'Tags'), names: L('이름', 'Names') });
const KINDS = () => ({ hash: L('파일 해시', 'File hash'), domain: L('도메인', 'Domain'), ip: L('IP 주소', 'IP address') });

export async function intelDialog({ value = '' }, size) {
  let services = await api('intelServices');
  let answer = null; let busy = false; let keyOf = '';
  const count = (r) => (r.total ? L(`${r.total}곳 중 ${r.count}곳이 악성으로 봄`, `${r.count} of ${r.total} say malicious`) : r.count ? L(`신고 ${r.count}${r.count >= 50 ? '건 이상' : '건'}`, `${r.count}${r.count >= 50 ? '+' : ''} reports`) : '');
  const fact = (f) => { const [k, ...rest] = f.split(': '); return FACTS()[k] ? `${FACTS()[k]}: ${rest.join(': ')}` : f; };
  const line = (s) => {
    const r = answer?.rows.find((x) => x.service === s.id);
    const [word, glyph] = STATES()[r?.state ?? (s.takesKey && !s.free && !s.hasKey ? 'needs-key' : '')];
    const facts = [r && count(r), r?.error && (WHY()[r.error] ?? r.error), ...(r?.facts ?? []).map(fact)].filter(Boolean);
    return `<div class="intel-row state-${r?.state ?? 'none'}" data-service="${s.id}">${icon(glyph)}<span class="intel-name"><b>${e(s.name)}</b><small class="muted">${e(s.kinds.map((k) => KINDS()[k]).join(' · '))}</small></span><span class="intel-state">${e(word)}</span>
      <span class="intel-acts">${s.takesKey ? iconButton(s.id, 'key', s.hasKey ? L('키 바꾸기', 'Change the key') : L('키 넣기', 'Enter a key'), { attr: 'data-key', on: s.hasKey }) : ''}${r?.link ? iconButton(r.link, 'hyperlink', L('자세한 내용을 브라우저로', 'More, in the browser'), { attr: 'data-link' }) : ''}</span>
      ${keyOf === s.id ? `<span class="intel-key"><input type="password" data-secret autocomplete="new-password" placeholder="${e(L('비워 두면 저장한 키를 지웁니다', 'Empty: removes the stored key'))}" aria-label="${e(L('키', 'Key'))}"/>${textButton('keep', 'save', L('저장', 'Save'))}</span>` : ''}
      ${facts.length ? `<ul class="intel-facts">${facts.map((f) => `<li>${e(f)}</li>`).join('')}</ul>` : ''}</div>`;
  };
  await openDialog({
    id: 'intel', icon: 'search', ...size, className: 'intel-dialog',
    body: `<form class="intel-ask"><input type="text" data-what value="${e(value)}" autofocus spellcheck="false" autocomplete="off" placeholder="${e(L('파일 해시, 도메인, 공인 IP 주소', 'A file hash, a domain or a public IP address'))}" aria-label="${e(L('조회할 것', 'What to look up'))}"/>${desktop ? textButton('file', 'file', L('파일의 해시…', 'Hash of a file…'), { tip: L('해시를 이 컴퓨터에서 계산합니다. 파일은 보내지 않습니다.', 'The hash is made on this computer. The file is not sent.') }) : ''}${textButton('ask', 'search', L('조회', 'Look up'), { cls: 'primary' })}</form>
      ${note(L('조회를 누르면 위 칸에 적은 값만 아래 서비스로 보냅니다. 파일, 경로, 프로젝트 내용은 보내지 않으며, 사설 IP 주소는 조회하지 않습니다.', 'Look up sends only what stands in the field to the services below. No file, path or project content is sent, and private IP addresses are not looked up.'), 'shield')}
      <div class="intel-said" aria-live="polite"></div><div class="intel-list" tabindex="0"></div>`,
    buttons: [{ id: 'close', label: L('닫기', 'Close'), icon: 'check', primary: true }],
    onMount: (box) => {
      const input = box.querySelector('[data-what]');
      const said = (html) => { box.querySelector('.intel-said').innerHTML = html; };
      const draw = () => { box.querySelector('.intel-list').innerHTML = (answer ? services.filter((s) => s.kinds.includes(answer.kind)) : services).map(line).join(''); };
      const wrong = (error) => said(`<p class="test-line bad">${icon('error')}<span>${e(errorText(error).split('\n')[0])}</span></p>`);
      const ask = async () => {
        if (busy) return;
        busy = true; answer = null; draw();
        said(`<p class="test-line">${icon('sync', 'icon spin')}<span>${L('묻는 중…', 'Asking…')}</span></p>`);
        try {
          answer = await api('intel', { value: input.value });
          const bad = answer.rows.some((r) => r.state === 'bad');
          said(`<p class="test-line ${bad ? 'bad' : ''}">${icon(bad ? 'warning' : 'info')}<span>${e(KINDS()[answer.kind])} <code>${e(answer.value)}</code> — ${bad ? L('악성으로 알려져 있습니다', 'known to be malicious') : L('악성이라고 한 곳은 없습니다. 안전하다는 보증은 아닙니다.', 'nobody calls it malicious. That is no proof that it is safe.')}</span></p>`);
        } catch (error) { wrong(error); } finally { busy = false; draw(); }
      };
      box.querySelector('form').addEventListener('submit', (event) => { event.preventDefault(); ask(); });
      box.addEventListener('click', async (event) => {
        const el = event.target.closest('[data-act], [data-key], [data-link]');
        if (!el) return;
        event.preventDefault();
        if (el.dataset.link) { await openExternal(el.dataset.link); return; }
        try {
          if (el.dataset.key) { keyOf = keyOf === el.dataset.key ? '' : el.dataset.key; draw(); box.querySelector('[data-secret]')?.focus(); } else if (el.dataset.act === 'keep') {
            await api('setKey', { name: keyOf, value: box.querySelector('[data-secret]').value });
            keyOf = ''; services = await api('intelServices'); draw();
          } else if (el.dataset.act === 'file') {
            const file = await chooseFile([{ name: L('모든 파일', 'All files'), extensions: ['*'] }]);
            if (file) { input.value = await api('intelHash', { file }); answer = null; said(''); draw(); }
          } else if (el.dataset.act === 'ask') await ask();
        } catch (error) { wrong(error); }
      });
      draw();
    },
  });
  return null;
}
