// What this computer sends and receives, recorded for a while and looked through; and the files of a
// folder watched all the time that are not as the known state has them.
import { api, errorText } from '../core.js';
import { ctx, loadState } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { openDialog } from '../ui/dialog.js';
import { escapeHtml as e } from '../ui/dom.js';
import { control, emptyHtml, formHtml, iconButton, note, readForm, textButton } from '../ui/formkit.js';
import { chooseFile, desktop } from '../platform/native.js';
import { count } from '../format.js';
import { openDialogKind } from './open.js';

// ───────────────────────── recording the traffic

const LENGTHS = () => [[30, L('30초', '30 seconds')], [60, L('1분', '1 minute')], [180, L('3분', '3 minutes')], [300, L('5분', '5 minutes')], [600, L('10분', '10 minutes')], [900, L('15분', '15 minutes')]];
const RUNNING = ['asking', 'recording', 'reading'];
const clock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export async function recordDialog(_, dims) {
  let s = await api('recordState'); let result = null; let error = ''; let typed = { seconds: 60, iocs: '', keep: false };
  // An earlier recording is over: a new one can be made.
  if (!RUNNING.includes(s.step)) s = { ...s, step: '' };
  const form = () => `${note(L('정해진 시간 동안 이 컴퓨터가 주고받은 것을 기록해, 암호화하지 않은 비밀번호와 위험한 통신을 찾습니다. 다른 사람의 통신은 기록하지 않습니다.', 'Records what this computer sends and receives for a set time, and looks for passwords without encryption and dangerous traffic. The traffic of others is not recorded.'), 'recordTraffic')}
    <div class="form-rows">${formHtml([{ id: 'seconds', label: L('기록할 시간', 'How long'), icon: 'clock', type: 'select', value: typed.seconds, options: LENGTHS() },
    { id: 'iocs', label: L('침해 지표 목록 (선택)', 'Indicators of compromise (optional)'), icon: 'warning', type: 'html', cls: 'place-row', tip: L('목록에 있는 주소와 통신했는지 견줍니다', 'Compares the addresses with this list'), html: `${control({ id: 'iocs', label: L('침해 지표 목록', 'Indicators of compromise'), value: typed.iocs, placeholder: L('iocs.csv — 도메인, IP 주소', 'iocs.csv — domains, IP addresses') })}${iconButton('iocs', 'folderOpen', L('찾기…', 'Browse…'), { attr: 'data-pick' })}` },
    { id: 'keep', label: L('기록 파일 남기기', 'Keep the recording'), icon: 'save', type: 'switch', value: typed.keep, tip: L('끄면 분석한 뒤 바로 지웁니다', 'Off: deleted as soon as it was looked through') }])}</div>
    ${note(desktop ? L('시작하면 운영체제가 관리자 권한을 물어봅니다. 권한은 기록하는 동안에만 쓰고, 분석은 권한 없이 합니다.', 'The system asks for administrator rights when it starts. They are used for the recording only, not for looking through it.') : L('시작하면 서버가 도는 컴퓨터의 화면에서 관리자 권한을 물어봅니다. 그 컴퓨터의 통신을 기록합니다.', 'The computer the server runs on asks for administrator rights on its own screen. Its traffic is what gets recorded.'), 'key')}`;
  const progress = () => ({
    asking: [L('관리자 권한을 기다리는 중…', 'Waiting for administrator rights…'), L('운영체제의 창에서 허용하세요', 'Allow it in the system’s window')],
    recording: [clock(s.until - Date.now()), L('기록하는 중입니다. 살펴볼 프로그램이나 사이트를 지금 써 보세요.', 'Recording. Use the programs or sites you want to look at now.')],
    reading: [L('분석하는 중…', 'Looking through it…'), L('끝나면 결과를 엽니다', 'The result opens when it is done')],
  })[s.step];
  const body = () => {
    if (!s.possible) return emptyHtml('recordTraffic', L('이 컴퓨터에는 기록 도구가 없습니다', 'This computer has no tool for recording'), L('Linux와 macOS에서는 tcpdump를 설치하세요. 이미 가진 .pcap 파일은 소스 폴더 검사로 분석할 수 있습니다.', 'On Linux and macOS, install tcpdump. A .pcap file you already have can be looked through by checking its folder.'));
    if (!RUNNING.includes(s.step)) return `${form()}${error ? `<p class="test-line bad">${icon('error')}<span>${e(error)}</span></p>` : ''}`;
    const [big, small] = progress();
    return `<div class="record-now">${icon(s.step === 'recording' ? 'recordTraffic' : 'sync', `icon big ${s.step === 'recording' ? '' : 'spin'}`)}<b data-big>${e(big)}</b><p class="muted">${e(small)}</p><div class="record-acts">${s.step === 'recording' ? textButton('end', 'check', L('지금 끝내고 분석', 'End now and look through it'), { cls: 'primary' }) : ''}${s.step === 'reading' ? '' : textButton('drop', 'trash', L('그만두고 버리기', 'Stop and discard'))}</div>${s.step === 'recording' ? note(L('이 창을 닫아도 기록은 이어지고, 끝나면 알려 드립니다.', 'You can close this window: the recording goes on, and you are told when it is done.')) : ''}</div>`;
  };
  await openDialog({
    id: 'record', icon: 'recordTraffic', ...dims, className: 'record-dialog', body: `<div class="record-body">${body()}</div>`,
    buttons: [{ id: 'cancel', label: L('닫기', 'Close'), icon: 'close' }, { id: 'start', label: L('기록 시작', 'Start recording'), icon: 'play', primary: true }],
    onMount: (box, close) => {
      const host = box.querySelector('.record-body');
      const start = box.querySelector('[data-dialog-button="start"]');
      let was = '';
      const draw = () => { was = s.step; host.innerHTML = body(); start.disabled = !s.possible || RUNNING.includes(s.step); };
      const tick = async () => {
        if (!box.isConnected) return;
        if (RUNNING.includes(s.step)) {
          try { s = await api('recordState'); } catch { /* asked again in a moment */ }
          if (s.step === 'done') { result = { scan: s.scanId }; await api('recordEnd', { discard: false }).catch(() => {}); close('done'); return; }
          if (s.step === 'failed') { error = errorText(s.error).replace('\n', ' '); await api('recordEnd', { discard: false }).catch(() => {}); s = { ...s, step: '' }; }
          if (s.step !== was) draw(); else if (s.step === 'recording') host.querySelector('[data-big]').textContent = progress()[0];
        }
        setTimeout(tick, 400);
      };
      box.addEventListener('click', async (event) => {
        const act = event.target.closest('[data-act]')?.dataset.act;
        if (act === 'end' || act === 'drop') { event.target.closest('[data-act]').disabled = true; await api('recordEnd', { discard: act === 'drop' }).catch((x) => ctx.fail(x)); }
        if (event.target.closest('[data-pick]')) {
          const path = desktop ? await chooseFile([{ name: L('모든 파일', 'All files'), extensions: ['*'] }]) : (await openDialogKind('folder', { ending: 'csv' }))?.path;
          if (path) host.querySelector('[data-f="iocs"]').value = path;
        }
      });
      box.addEventListener('record-draw', draw);
      draw();
      tick();
    },
    onButton: async (id, box) => {
      if (id !== 'start') return true;
      typed = { ...typed, ...readForm(box) }; error = '';
      try { await api('recordStart', { seconds: Number(typed.seconds), iocs: typed.iocs, keep: typed.keep, name: L('내 컴퓨터의 네트워크 기록', 'Traffic of this computer') }); s = await api('recordState'); } catch (x) { error = errorText(x).replace('\n', ' '); }
      box.dispatchEvent(new Event('record-draw'));
      return false;
    },
  });
  return result;
}

// ───────────────────────── files that changed

const HOW = () => ({ changed: ['edit', L('바뀜', 'Changed')], added: ['plus', L('새로 생김', 'New')], removed: ['trash', L('없어짐', 'Gone')] });

export async function changedDialog({ target }, dims) {
  const of = () => ctx.state.live?.find((x) => x.targetId === target) ?? { count: 0, list: [] };
  const name = ctx.state.targets.find((t) => t.id === target)?.name ?? '';
  const html = () => {
    const l = of();
    return l.count ? `<p class="changed-sum">${icon('warning')}<span>${e(L(`"${name}"에서 기억한 상태와 다른 파일 ${count(l.count)}개`, `${count(l.count)} file(s) of “${name}” differ from the known state`))}</span></p><div class="changed-list" tabindex="0">${l.list.map((f) => `<div class="changed-row how-${f.how}">${icon(HOW()[f.how][0])}<b>${HOW()[f.how][1]}</b><code title="${e(f.file)}">${e(f.file)}</code></div>`).join('')}${l.count > l.list.length ? `<p class="muted">${L(`외 ${count(l.count - l.list.length)}개`, `and ${count(l.count - l.list.length)} more`)}</p>` : ''}</div>${note(L('내가 바꾼 것이 맞으면, 검사한 뒤 대상의 메뉴에서 "지금 상태를 기준으로"를 고르세요. 그러면 더 알리지 않습니다.', 'If these changes are yours, run a check and then choose “Take the present state as known” in the target’s menu.'))}` : emptyHtml('shield', L('기억한 상태 그대로입니다', 'Everything is as known'), name);
  };
  const answer = await openDialog({
    id: 'changed', icon: 'liveWatch', ...dims, className: 'changed-dialog', body: `<div class="changed-body">${html()}</div>`,
    buttons: [{ id: 'cancel', label: L('닫기', 'Close'), icon: 'close' }, { id: 'scan', label: L('지금 검사', 'Check now'), icon: 'scan', primary: true }],
    onMount: (box) => {
      let was = html();
      const look = async () => { if (!box.isConnected) return; await loadState().catch(() => {}); const now = html(); if (now !== was) { was = now; box.querySelector('.changed-body').innerHTML = now; } setTimeout(look, 1500); };
      setTimeout(look, 1500);
    },
  });
  return answer === 'scan' ? { scan: true } : null;
}
