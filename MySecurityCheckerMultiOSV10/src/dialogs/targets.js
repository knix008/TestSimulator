// A target: what is checked, how deep, and the user's word that they may. And the folder list of the
// web version, which has no folder window of its own.
import { api, errorText } from '../core.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { openDialog } from '../ui/dialog.js';
import { escapeHtml as e } from '../ui/dom.js';
import { control, formHtml, readForm, row, textButton } from '../ui/formkit.js';
import { chooseFolder, desktop } from '../platform/native.js';
import { KINDS, KIND_ICONS, kindName } from '../format.js';
import { openDialogKind } from './open.js';
import { aiInUse } from '../context.js';

const ABOUT = () => ({
  host: L('업데이트, 계정과 암호 정책, 방화벽, 원격 접속, 설치된 프로그램의 취약점을 봅니다. 설정을 읽기만 하고 바꾸지 않습니다.', 'Updates, accounts and passwords, firewall, remote access and vulnerabilities of installed programs. Settings are read, never changed.'),
  network: L('살아 있는 장비와 열린 포트를 찾고, 서비스의 버전과 암호화 상태를 봅니다.', 'Finds live devices and open ports, and looks at service versions and encryption.'),
  web: L('페이지를 따라가며 보안 헤더, 쿠키, 암호화, 노출된 파일, 오래된 라이브러리를 봅니다.', 'Follows the pages and looks at security headers, cookies, encryption, exposed files and old libraries.'),
  source: L('소스 코드의 위험한 구문, 코드에 적힌 비밀번호와 키, 라이브러리의 알려진 취약점을 찾습니다.', 'Finds risky code, passwords and keys left in it, and known vulnerabilities in libraries.'),
});
const num = (id, label, glyph, value, min, max, unit, step = 1) => ({ id, label, icon: glyph, type: 'number', value, min, max, unit, step });
const sw = (id, label, glyph, value, tip = '') => ({ id, label, icon: glyph, type: 'switch', value, tip });

/** The fields of a kind's own settings. */
function optionFields(kind, o, may) {
  const active = { ...sw('active', L('능동 시험도 하기', 'Run active tests, too'), 'speed', o.active === true && may, kind === 'web' ? L('무해한 시험 입력을 보내 SQL 삽입, 스크립트 삽입 등을 확인합니다. 서버 기록에 남습니다.', 'Sends harmless test input to look for SQL and script injection. It shows in the server’s logs.') : L('로그인 없이 열린 서비스인지 접속해 확인합니다.', 'Connects to see whether services are open without signing in.')), disabled: !may };
  const ai = aiInUse() ? [sw('aiSummary', L('끝나면 AI 요약 쓰기', 'AI summary at the end'), 'ai', o.aiSummary === true)] : [];
  switch (kind) {
    case 'host': return [sw('updates', L('보안 업데이트 확인', 'Check for updates'), 'refresh', o.updates !== false), sw('software', L('설치된 프로그램의 취약점', 'Vulnerable programs'), 'package', o.software !== false), ...ai];
    case 'network': return [{ id: 'portsKind', label: L('포트', 'Ports'), icon: 'plug', type: 'select', value: !o.ports || o.ports === 'common' ? 'common' : o.ports === 'all' ? 'all' : 'own', options: [['common', L('자주 쓰는 포트 (빠름)', 'Common ports (quick)'), 'speed'], ['all', L('모든 포트 1–65535 (오래 걸림)', 'All ports 1–65535 (slow)'), 'list'], ['own', L('직접 적기', 'My own list'), 'edit']] },
      { id: 'ports', label: L('포트 목록', 'List of ports'), icon: 'listNumber', value: ['common', 'all', undefined].includes(o.ports) ? '' : o.ports, placeholder: '22, 80, 443, 8000-8100' }, num('timeout', L('응답 대기', 'Wait for an answer'), 'clock', o.timeout ?? 700, 100, 10000, 'ms', 100), active, ...ai];
    case 'web': return [num('pages', L('볼 페이지 수', 'Pages to read'), 'htmlFile', o.pages ?? 60, 1, 2000, ''), num('pause', L('요청 사이 쉬기', 'Pause between requests'), 'pause', o.pause ?? 0, 0, 10000, 'ms', 100), active, { ...sw('forms', L('양식(POST)도 시험', 'Test forms (POST), too'), 'edit', o.forms === true && may, L('양식을 보내면 글이 등록되거나 메일이 갈 수 있습니다', 'Sending a form may create an entry or send mail')), disabled: !may },
      { id: 'headers', label: L('로그인 헤더', 'Sign-in headers'), icon: 'key', type: 'textarea', rows: 2, value: '', placeholder: o.ownHeaders ? L('저장되어 있습니다. 새로 적으면 바뀝니다.', 'Stored. Type to replace them.') : 'Cookie: session=…' }, ...(o.ownHeaders ? [sw('dropHeaders', L('저장한 헤더 지우기', 'Remove the stored headers'), 'trash', false)] : []), ...ai];
    default: return [sw('libraries', L('라이브러리의 알려진 취약점', 'Vulnerable libraries'), 'package', o.libraries !== false), sw('secrets', L('코드에 적힌 비밀 정보', 'Secrets in the code'), 'key', o.secrets !== false), sw('code', L('위험한 코드', 'Risky code'), 'bug', o.code !== false), sw('ignored', L('.gitignore로 뺀 파일도 보기', 'Also files left out by .gitignore'), 'eye', o.ignored === true), { id: 'exclude', label: L('뺄 폴더·파일', 'Leave out'), icon: 'filter', value: o.exclude ?? '', placeholder: 'node_modules, test/data' }, ...(aiInUse() ? [sw('aiReview', L('AI 코드 검토', 'AI code review'), 'sparkles', o.aiReview === true, L('위험해 보이는 파일의 내용을 고른 AI에 보냅니다. 비밀 정보는 가리고 보냅니다.', 'Sends the files that look risky to the AI you chose, with secrets masked.')), num('aiFiles', L('AI가 볼 파일 수', 'Files for the AI'), 'file', o.aiFiles ?? 20, 1, 500, '')] : []), ...ai];
  }
}
const PLACES = () => ({ network: [L('주소', 'Addresses'), '192.168.0.0/24, 10.0.0.5, server.example.com'], web: [L('주소', 'Address'), 'https://www.example.com'], source: [L('폴더', 'Folder'), desktop ? 'C:\\Projects\\my-app' : '/home/me/my-app'] });

export async function targetDialog({ target, pick = false, ask = false }, size) {
  let t = structuredClone(target);
  let result = null;
  const needs = () => ['network', 'web'].includes(t.kind);
  const body = () => {
    const place = PLACES()[t.kind];
    return `${pick ? `<div class="kind-tiles" role="radiogroup">${KINDS.map((k) => `<button type="button" class="kind-tile ${t.kind === k ? 'on' : ''}" data-kind="${k}" role="radio" aria-checked="${t.kind === k}">${icon(KIND_ICONS[k])}<b>${e(kindName(k))}</b></button>`).join('')}</div>` : ''}<p class="settings-note">${icon(KIND_ICONS[t.kind])}<span>${e(ABOUT()[t.kind])}</span></p>
      <div class="form-rows">${place ? row('place', place[0], `${control({ id: 'address', label: place[0], value: t.address, placeholder: place[1], autofocus: true })}${t.kind === 'source' ? textButton('browse', 'folderOpen', L('찾기…', 'Browse…')) : ''}`) : ''}${formHtml([{ id: 'name', label: L('이름', 'Name'), icon: 'tag', value: t.name, placeholder: L('비우면 주소를 씁니다', 'Empty: the address') }])}
      ${needs() ? `<label class="may ${ask && !t.authorized ? 'asked' : ''}"><input type="checkbox" data-may ${t.authorized ? 'checked' : ''}/><span><b>${L('이 대상은 내 것이거나, 점검해도 된다는 허락을 받았습니다', 'This target is mine, or I have permission to test it')}</b><small>${L('인터넷에 있는 대상과 능동 시험에 필요합니다. 허락 없는 점검은 법에 어긋날 수 있습니다.', 'Needed for targets on the internet and for active tests. Testing without permission may be against the law.')}</small></span></label>` : ''}
      ${formHtml(optionFields(t.kind, t.options ?? {}, t.authorized))}${formHtml([{ id: 'everyHours', label: L('자동 검사', 'Automatic check'), icon: 'calendar', type: 'select', value: t.everyHours, options: [[0, L('안 함', 'Never')], [24, L('매일', 'Every day')], [168, L('매주', 'Every week')], [720, L('30일마다', 'Every 30 days')]], tip: L('프로그램이 켜져 있을 때 검사합니다', 'Runs while the program is open') }])}</div><div class="add-result" aria-live="polite"></div>`;
  };
  /** What is typed now, into t. */
  const take = (box) => {
    const v = readForm(box);
    const o = { ...t.options };
    for (const [k, x] of Object.entries(v)) if (!['name', 'address', 'everyHours', 'portsKind', 'ports', 'headers', 'dropHeaders'].includes(k)) o[k] = x;
    if (t.kind === 'network') o.ports = v.portsKind === 'own' ? v.ports.trim() || 'common' : v.portsKind;
    delete o.headers;
    if (t.kind === 'web') { if (v.headers?.trim()) o.headers = v.headers; else if (v.dropHeaders) o.headers = ''; }
    t = { ...t, name: v.name ?? t.name, address: v.address ?? '', everyHours: Number(v.everyHours ?? 0), authorized: needs() ? box.querySelector('[data-may]').checked : true, options: o };
  };
  const answer = await openDialog({
    id: 'target', icon: 'target', ...size, className: 'target-dialog', body: `<div class="target-form">${body()}</div>`,
    buttons: [{ id: 'cancel', label: L('취소', 'Cancel'), icon: 'close' }, { id: 'save', label: L('저장만', 'Save only'), icon: 'save' }, { id: 'start', label: L('저장하고 검사', 'Save and check'), icon: 'scan', primary: true }],
    onMount: (box) => {
      const host = box.querySelector('.target-form');
      const follow = () => { const own = host.querySelector('[data-f="portsKind"]'); if (own) host.querySelector('[data-f="ports"]').closest('.row').hidden = own.value !== 'own'; };
      const draw = () => { host.innerHTML = body(); follow(); };
      follow();
      host.addEventListener('click', async (event) => {
        const k = event.target.closest('[data-kind]')?.dataset.kind;
        if (k && k !== t.kind) { const { name } = readForm(host); t = { ...t, kind: k, name, address: '', options: {}, authorized: false }; draw(); host.querySelector('[data-f="address"]')?.focus(); }
        if (event.target.closest('[data-act="browse"]')) { const input = host.querySelector('[data-f="address"]'); const path = desktop ? await chooseFolder(input.value) : (await openDialogKind('folder', { path: input.value }))?.path; if (path) input.value = path; }
      });
      host.addEventListener('change', (event) => {
        if (event.target.matches('[data-may]')) { take(box); if (!t.authorized) { t.options.active = false; t.options.forms = false; } draw(); }
        follow();
      });
    },
    onButton: async (id, box) => {
      take(box);
      const say = (text) => { box.querySelector('.add-result').innerHTML = `<p class="test-line bad">${icon('error')}<span>${e(text)}</span></p>`; return false; };
      if (t.kind !== 'host' && !t.address.trim()) return say(L('주소를 적으세요', 'Enter the address'));
      if (t.kind === 'web' && !/^https?:\/\//i.test(t.address.trim())) t.address = `https://${t.address.trim()}`;
      if (ask && needs() && !t.authorized) return say(L('점검해도 되는 대상인지 확인란으로 알려 주세요', 'Tick the box to confirm you may test it'));
      try { result = { target: await api('saveTarget', { target: t }), start: id === 'start' }; return true; } catch (error) { return say(errorText(error).split('\n')[0]); }
    },
  });
  return answer === 'cancel' ? null : result;
}

export async function folderDialog({ path = '' }, size) {
  let at = path;
  const answer = await openDialog({
    id: 'folder', icon: 'folderOpen', ...size, className: 'folder-dialog',
    body: '<div class="folder-at"></div><div class="folder-list" tabindex="0"></div>',
    buttons: [{ id: 'cancel', label: L('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: L('이 폴더 고르기', 'Choose this folder'), icon: 'check', primary: true }],
    onMount: (box) => {
      const go = async (to) => {
        let r;
        try { r = await api('folders', { path: to }); } catch { r = await api('folders', { path: '' }); }
        at = r.path;
        box.querySelector('.folder-at').innerHTML = `${icon('folderOpen')}<code>${e(at || L('이 서버', 'This server'))}</code>`;
        box.querySelector('.folder-list').innerHTML = `${r.up === null || r.up === undefined ? '' : `<button type="button" class="pick-row" data-path="${e(r.up)}">${icon('chevronUp')}<span class="grow">${L('위로', 'Up')}</span></button>`}${r.folders.map((f) => `<button type="button" class="pick-row" data-path="${e(f)}">${icon('folder')}<span class="grow">${e(f.split(/[\\/]/).filter(Boolean).pop() ?? f)}</span></button>`).join('') || `<p class="muted">${L('폴더가 없습니다', 'No folders here')}</p>`}`;
      };
      go(at);
      box.addEventListener('click', (event) => { const p = event.target.closest('[data-path]')?.dataset.path; if (p !== undefined) go(p); });
    },
    onButton: () => Boolean(at),
  });
  return answer === 'ok' ? { path: at } : null;
}
