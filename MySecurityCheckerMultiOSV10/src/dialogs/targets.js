// A target: what is checked, how deep, and the user's word that they may. And the folder list of the
// web version, which has no folder window of its own.
import { api, errorText } from '../core.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { confirmDialog, openDialog } from '../ui/dialog.js';
import { escapeHtml as e } from '../ui/dom.js';
import { control, followInterval, formHtml, iconButton, intervalHtml, readForm, readInterval, row, textButton } from '../ui/formkit.js';
import { chooseFile, chooseFolder, desktop } from '../platform/native.js';
import { KINDS, KIND_ICONS, kindName } from '../format.js';
import { openDialogKind } from './open.js';
import { aiInUse, ctx } from '../context.js';

const ABOUT = () => ({
  host: L('업데이트, 계정과 암호 정책, 방화벽, 원격 접속, 설치된 프로그램의 취약점을 봅니다. 설정을 읽기만 하고 바꾸지 않습니다.', 'Updates, accounts and passwords, firewall, remote access and vulnerabilities of installed programs. Settings are read, never changed.'),
  network: L('살아 있는 장비와 열린 포트를 찾고, 서비스의 버전과 암호화 상태를 봅니다.', 'Finds live devices and open ports, and looks at service versions and encryption.'),
  web: L('페이지를 따라가며 보안 헤더, 쿠키, 암호화, 노출된 파일, 오래된 라이브러리를 봅니다.', 'Follows the pages and looks at security headers, cookies, encryption, exposed files and old libraries.'),
  source: L('소스 코드의 위험한 구문, 코드에 적힌 비밀번호와 키, 라이브러리의 알려진 취약점을 찾습니다.', 'Finds risky code, passwords and keys left in it, and known vulnerabilities in libraries.'),
  database: L('데이터베이스에 접속해 계정, 권한, 암호화, 감사 기록 설정을 봅니다. 읽기 전용으로 묻고 데이터는 읽지 않습니다.', 'Signs in to the database and looks at accounts, rights, encryption and audit settings. Read-only; your data is not read.'),
  cloud: L('클라우드 명령줄 도구(aws, az, gcloud)에 로그인된 자격으로 권한, 저장소, 네트워크, 기록 설정을 읽습니다. 바꾸지 않습니다.', 'Reads rights, storage, network and logging settings with the sign-in of the cloud’s own command-line tool (aws, az, gcloud). Changes nothing.'),
  image: L('컨테이너 이미지의 모든 층에서 취약한 패키지, 남은 비밀 정보, 위험한 설정을 찾습니다. 이미지를 실행하지 않습니다.', 'Looks through every layer of a container image for vulnerable packages, leftover secrets and risky settings. The image is not run.'),
});
const num = (id, label, glyph, value, min, max, unit, step = 1) => ({ id, label, icon: glyph, type: 'number', value, min, max, unit, step });
const sw = (id, label, glyph, value, tip = '') => ({ id, label, icon: glyph, type: 'switch', value, tip });

/** A text field for a file, with a button to look for it (the web version cannot see the files of its visitor). */
const pickable = (f) => (desktop ? { ...f, type: 'html', html: `${control(f)}${iconButton(f.id, 'folderOpen', L('찾기…', 'Browse…'), { attr: 'data-pick' })}`, cls: 'place-row' } : f);
/** Settings on two pages when there are many: { part: 'more' } begins the second. */
function pagesHtml(fields, page) {
  const at = fields.findIndex((f) => f?.part);
  if (at < 0) return formHtml(fields);
  const tab = (id, glyph, label) => `<button type="button" role="tab" class="tab ${page === id ? 'active' : ''}" aria-selected="${page === id}" data-page="${id}">${icon(glyph)}<span>${label}</span></button>`;
  return `<div class="tabs option-tabs" role="tablist">${tab('basic', 'scan', L('기본 검사', 'Basic checks'))}${tab('more', 'shield', L('파일 감시·위협·정책', 'File watch, threats, policy'))}</div><div data-part="basic" ${page === 'basic' ? '' : 'hidden'}>${formHtml(fields.slice(0, at))}</div><div data-part="more" ${page === 'more' ? '' : 'hidden'}>${formHtml(fields.slice(at + 1))}</div>`;
}

/** The fields of a kind's own settings. */
function optionFields(kind, o, may) {
  const active = { ...sw('active', L('능동 시험도 하기', 'Run active tests, too'), 'speed', o.active === true && may, kind === 'web' ? L('무해한 시험 입력을 보내 SQL 삽입, 스크립트 삽입 등을 확인합니다. 서버 기록에 남습니다.', 'Sends harmless test input to look for SQL and script injection. It shows in the server’s logs.') : L('로그인 없이 열린 서비스인지 접속해 확인합니다.', 'Connects to see whether services are open without signing in.')), disabled: !may };
  const ai = aiInUse() ? [sw('aiSummary', L('끝나면 AI 요약 쓰기', 'AI summary at the end'), 'ai', o.aiSummary === true)] : [];
  switch (kind) {
    case 'host': return [sw('updates', L('보안 업데이트 확인', 'Check for updates'), 'refresh', o.updates !== false), sw('software', L('설치된 프로그램의 취약점', 'Vulnerable programs'), 'package', o.software !== false), ...ai];
    case 'network': return [{ id: 'portsKind', label: L('포트', 'Ports'), icon: 'plug', type: 'select', value: !o.ports || o.ports === 'common' ? 'common' : o.ports === 'all' ? 'all' : 'own', options: [['common', L('자주 쓰는 포트 (빠름)', 'Common ports (quick)'), 'speed'], ['all', L('모든 포트 1–65535 (오래 걸림)', 'All ports 1–65535 (slow)'), 'list'], ['own', L('직접 적기', 'My own list'), 'edit']] },
      { id: 'ports', label: L('포트 목록', 'List of ports'), icon: 'listNumber', value: ['common', 'all', undefined].includes(o.ports) ? '' : o.ports, placeholder: '22, 80, 443, 8000-8100' }, num('timeout', L('응답 대기', 'Wait for an answer'), 'clock', o.timeout ?? 700, 100, 10000, 'ms', 100), active, ...ai];
    case 'web': return [...(o.practice ? [sw('practiceFixed', L('문제를 고친 모습으로 (연습용)', 'Repaired shop (practice)'), 'shield', o.practiceFixed === true, L('연습 쇼핑몰을 고친 상태로 바꿉니다. 다시 검사해 결과를 비교해 보세요.', 'Turns the practice shop into its repaired self. Check it again and compare.'))] : []), num('pages', L('볼 페이지 수', 'Pages to read'), 'htmlFile', o.pages ?? 60, 1, 2000, ''), num('pause', L('요청 사이 쉬기', 'Pause between requests'), 'pause', o.pause ?? 0, 0, 10000, 'ms', 100), active, { ...sw('forms', L('양식(POST)도 시험', 'Test forms (POST), too'), 'edit', o.forms === true && may, L('양식을 보내면 글이 등록되거나 메일이 갈 수 있습니다', 'Sending a form may create an entry or send mail')), disabled: !may },
      pickable({ id: 'apiDoc', label: L('API 설명 (선택)', 'API description (optional)'), icon: 'file', value: o.apiDoc ?? '', placeholder: L('/openapi.json — 비우면 흔한 위치에서 찾기', '/openapi.json — empty: the usual places'), tip: L('OpenAPI·Swagger JSON에서 읽기(GET) 주소를 얻어 함께 검사합니다. 이 사이트의 주소나 파일을 적으세요.', 'Takes the addresses that read (GET) from an OpenAPI or Swagger JSON and checks them, too. An address on this site, or a file.') }),
      { id: 'headers', label: L('로그인 헤더', 'Sign-in headers'), icon: 'key', type: 'textarea', rows: 2, value: '', placeholder: o.ownHeaders ? L('저장되어 있습니다. 새로 적으면 바뀝니다.', 'Stored. Type to replace them.') : 'Cookie: session=…' }, ...(o.ownHeaders ? [sw('dropHeaders', L('저장한 헤더 지우기', 'Remove the stored headers'), 'trash', false)] : []), ...(o.seeds ? [sw('dropSeeds', L(`둘러본 주소 ${o.seeds.split('\n').length}개 지우기`, `Forget ${o.seeds.split('\n').length} browsed page(s)`), 'sweep', false, L('브라우저로 둘러볼 때 본 주소입니다. 검사가 이 주소들도 봅니다.', 'Pages seen while browsing. A check looks at them, too.'))] : []), ...ai];
    case 'database': return [{ id: 'password', label: L('비밀번호', 'Password'), icon: 'key', type: 'password', value: '', placeholder: o.ownPassword ? L('저장되어 있습니다. 새로 적으면 바뀝니다.', 'Stored. Type to replace it.') : L('이 컴퓨터의 키 저장소에 암호화해 둡니다', 'Kept encrypted in this computer’s key store') }, ...(o.ownPassword ? [sw('dropPassword', L('저장한 비밀번호 지우기', 'Remove the stored password'), 'trash', false)] : []),
      { id: 'caFile', label: L('인증서 파일', 'Certificate file'), icon: 'standard', value: o.caFile ?? '', placeholder: L('사내 인증 기관을 쓸 때만 (PEM)', 'Only for a private issuer (PEM)') }, sw('anyCertificate', L('모든 인증서 받아들이기', 'Accept any certificate'), 'shieldBad', o.anyCertificate === true, L('서버가 진짜인지 확인하지 않습니다. 믿는 네트워크에서만 켜세요.', 'The server’s identity is not verified. Only on a network you trust.')), ...ai];
    case 'cloud': return [{ id: 'regions', label: L('지역', 'Regions'), icon: 'globe', value: o.regions ?? '', placeholder: L('비우면 쓰고 있는 모든 지역 (예: ap-northeast-2, us-east-1)', 'Empty: every region in use (e.g. ap-northeast-2, us-east-1)') }, ...ai];
    case 'image': return [sw('libraries', L('라이브러리의 알려진 취약점', 'Vulnerable libraries'), 'package', o.libraries !== false), sw('secrets', L('이미지에 남은 비밀 정보', 'Secrets left in the image'), 'key', o.secrets !== false), ...ai];
    default: return [sw('libraries', L('라이브러리의 알려진 취약점', 'Vulnerable libraries'), 'package', o.libraries !== false), sw('secrets', L('코드에 적힌 비밀 정보', 'Secrets in the code'), 'key', o.secrets !== false), sw('history', L('Git 기록의 비밀 정보', 'Secrets in Git history'), 'history', o.history !== false), sw('personal', L('파일에 적힌 개인정보', 'Personal data in files'), 'user', o.personal !== false), sw('code', L('위험한 코드', 'Risky code'), 'bug', o.code !== false), sw('ignored', L('.gitignore로 뺀 파일도 보기', 'Also files left out by .gitignore'), 'eye', o.ignored === true), { id: 'exclude', label: L('뺄 폴더·파일', 'Leave out'), icon: 'filter', value: o.exclude ?? '', placeholder: 'node_modules, test/data' }, ...(aiInUse() ? [sw('aiReview', L('AI 코드 검토', 'AI code review'), 'sparkles', o.aiReview === true, L('위험해 보이는 파일의 내용을 고른 AI에 보냅니다. 비밀 정보는 가리고 보냅니다.', 'Sends the files that look risky to the AI you chose, with secrets masked.')), num('aiFiles', L('AI가 볼 파일 수', 'Files for the AI'), 'file', o.aiFiles ?? 20, 1, 500, '')] : []), ...ai, { part: 'more' },
      sw('watch', L('파일이 바뀌면 알리기', 'Tell when files change'), 'shield', o.watch === true, L('첫 검사의 상태를 기억해 두고, 바뀌거나 새로 생기거나 없어진 파일을 알립니다', 'Remembers the state at the first check, and tells which files changed, are new or are gone')),
      { ...sw('live', L('실시간으로 감시하기', 'Watch all the time'), 'liveWatch', o.live === true && o.watch === true, L('프로그램이 켜져 있는 동안 파일이 바뀌면 다음 검사를 기다리지 않고 바로 알립니다', 'While the program is open, a change is told at once, not only at the next check')), disabled: o.watch !== true },
      pickable({ id: 'sums', label: L('체크섬 목록 (선택)', 'List of checksums (optional)'), icon: 'listNumber', value: o.sums ?? '', placeholder: L('SHA256SUMS — 비우면 첫 검사를 기준으로', 'SHA256SUMS — empty: the first check counts'), tip: L('배포할 때 만든 SHA-256·SHA-1·MD5 목록과 견줍니다', 'Compares with a SHA-256, SHA-1 or MD5 list made at release') }),
      pickable({ id: 'iocs', label: L('침해 지표 목록', 'Indicators of compromise'), icon: 'warning', value: o.iocs ?? '', placeholder: L('iocs.csv — 해시, 도메인, IP 주소', 'iocs.csv — hashes, domains, IP addresses'), tip: L('한 줄에 하나, CSV, hosts, STIX JSON 형식을 읽습니다', 'Reads one a line, CSV, hosts and STIX JSON') }),
      sw('capture', L('네트워크 기록(pcap) 분석', 'Recorded traffic (pcap)'), 'tplNetwork', o.capture !== false, L('폴더에 있는 .pcap, .pcapng 파일에서 평문 암호와 위험한 통신을 찾습니다', 'Looks for clear-text passwords and dangerous traffic in .pcap and .pcapng files of the folder')),
      { id: 'denyLicenses', label: L('쓰지 않을 라이선스', 'Unwanted licences'), icon: 'standard', value: o.denyLicenses ?? '', placeholder: 'AGPL-3.0, GPL-3.0', tip: L('라이브러리 목록에 라이선스가 적혀 있을 때 견줍니다 (npm, Composer, SBOM)', 'Compared where the list of libraries tells the licence (npm, Composer, SBOM)') },
      { id: 'denyPackages', label: L('쓰지 않을 라이브러리', 'Unwanted libraries'), icon: 'package', value: o.denyPackages ?? '', placeholder: 'event-stream, lodash@4.17.15, @old/*' }];
  }
}
const PLACES = () => ({ network: [L('주소', 'Addresses'), '192.168.0.0/24, 10.0.0.5, server.example.com'], web: [L('주소', 'Address'), 'https://www.example.com'], source: [L('폴더', 'Folder'), desktop ? 'C:\\Projects\\my-app' : '/home/me/my-app'],
  database: [L('주소', 'Address'), 'postgres://auditor@db.example.com:5432/shop'], cloud: [L('주소', 'Address'), 'aws:my-profile'], image: [L('이미지', 'Image'), desktop ? 'C:\\images\\shop.tar' : 'my-app:1.0'] });
const HINTS = () => ({
  database: L('postgres, mysql, mariadb, mssql, oracle, redis 주소를 씁니다. 비밀번호는 아래 칸에 넣으세요.', 'postgres, mysql, mariadb, mssql, oracle or redis. The password goes in its own field below.'),
  cloud: L('aws 또는 aws:프로필, azure 또는 azure:구독, gcp:프로젝트', 'aws or aws:profile, azure or azure:subscription, gcp:project'),
  image: L('docker save나 OCI 형식의 tar 파일, 또는 이 컴퓨터의 docker·podman에 있는 이미지 이름', 'A tar file (docker save or OCI), or the name of an image in docker or podman on this computer'),
});

export async function targetDialog({ target, pick = false, ask = false }, size) {
  let t = structuredClone(target);
  let page = 'basic';
  let result = null;
  const needs = () => ['network', 'web', 'database', 'cloud'].includes(t.kind);
  const picks = () => ['source', 'image'].includes(t.kind);
  const body = () => {
    const place = PLACES()[t.kind];
    return `${pick ? `<div class="kind-tiles" role="radiogroup">${KINDS.map((k) => `<button type="button" class="kind-tile ${t.kind === k ? 'on' : ''}" data-kind="${k}" role="radio" aria-checked="${t.kind === k}">${icon(KIND_ICONS[k])}<b>${e(kindName(k))}</b></button>`).join('')}</div>` : ''}<p class="settings-note">${icon(KIND_ICONS[t.kind])}<span>${e(ABOUT()[t.kind])}</span></p>
      <div class="form-rows">${place ? row('place', place[0], `${control({ id: 'address', label: place[0], value: t.address, placeholder: place[1], autofocus: true })}${picks() ? textButton('browse', 'folderOpen', L('찾기…', 'Browse…')) : ''}`, { cls: 'place-row' }) : ''}${t.kind === 'web' && !t.id && !t.options?.practice ? `<div class="practice-line"><span class="muted">${L('검사해도 되는 사이트가 아직 없나요?', 'No site you may check yet?')}</span>${textButton('practice', 'demo', L('연습 쇼핑몰로 해 보기', 'Try the practice shop'))}</div>` : ''}${HINTS()[t.kind] ? `<p class="row-hint muted">${e(HINTS()[t.kind])}</p>` : ''}${formHtml([{ id: 'name', label: L('이름', 'Name'), icon: 'tag', value: t.name, placeholder: L('비우면 주소를 씁니다', 'Empty: the address') }])}
      ${needs() ? `<label class="may ${ask && !t.authorized ? 'asked' : ''}"><input type="checkbox" data-may ${t.authorized ? 'checked' : ''}/><span><b>${L('이 대상은 내 것이거나, 점검해도 된다는 허락을 받았습니다', 'This target is mine, or I have permission to test it')}</b><small>${L('인터넷에 있는 대상과 능동 시험에 필요합니다. 허락 없는 점검은 법에 어긋날 수 있습니다.', 'Needed for targets on the internet and for active tests. Testing without permission may be against the law.')}</small></span></label>` : ''}
      ${pagesHtml(optionFields(t.kind, t.options ?? {}, t.authorized), page)}${row('calendar', L('자동 검사', 'Automatic check'), intervalHtml('everyHours', t.everyHours, { label: L('자동 검사', 'Automatic check'), follow: ctx.state.settings?.scanHours ?? 0 }), { tip: L('프로그램이 켜져 있을 때 검사합니다. 기본 간격은 설정 › 검사에서 정합니다', 'Runs while the program is open. Settings › Checks has the usual interval') })}</div><div class="add-result" aria-live="polite"></div>`;
  };
  /** What is typed now, into t. */
  const take = (box) => {
    const v = readForm(box);
    const o = { ...t.options };
    for (const [k, x] of Object.entries(v)) if (!['name', 'address', 'everyHours', 'everyHoursN', 'everyHoursUnit', 'portsKind', 'ports', 'headers', 'dropHeaders', 'dropSeeds', 'password', 'dropPassword'].includes(k)) o[k] = x;
    if (t.kind === 'network') o.ports = v.portsKind === 'own' ? v.ports.trim() || 'common' : v.portsKind;
    delete o.headers; delete o.password;
    if (t.kind === 'database') { if (v.password) o.password = v.password; else if (v.dropPassword) o.password = ''; }
    if (t.kind === 'web') { if (v.headers?.trim()) o.headers = v.headers; else if (v.dropHeaders) o.headers = ''; }
    if (v.dropSeeds) delete o.seeds;
    if (o.practice && v.address !== o.practice) { delete o.practice; delete o.practiceFixed; }
    t = { ...t, name: v.name ?? t.name, address: v.address ?? '', everyHours: readInterval(v, 'everyHours'), authorized: needs() ? box.querySelector('[data-may]').checked : true, options: o };
  };
  const answer = await openDialog({
    id: 'target', icon: 'target', ...size, className: 'target-dialog', body: `<div class="target-form">${body()}</div>`,
    buttons: [{ id: 'cancel', label: L('취소', 'Cancel'), icon: 'close' }, { id: 'save', label: L('저장만', 'Save only'), icon: 'save' }, { id: 'start', label: L('저장하고 검사', 'Save and check'), icon: 'scan', primary: true }],
    onMount: (box) => {
      const host = box.querySelector('.target-form');
      const follow = () => { followInterval(host, 'everyHours'); const live = host.querySelector('[data-f="live"]'); if (live) { live.disabled = !host.querySelector('[data-f="watch"]').checked; if (live.disabled) live.checked = false; } const own = host.querySelector('[data-f="portsKind"]'); if (own) host.querySelector('[data-f="ports"]').closest('.row').hidden = own.value !== 'own'; };
      const draw = () => { host.innerHTML = body(); follow(); };
      follow();
      host.addEventListener('click', async (event) => {
        const k = event.target.closest('[data-kind]')?.dataset.kind;
        if (k && k !== t.kind) { const { name } = readForm(host); t = { ...t, kind: k, name, address: '', options: {}, authorized: false }; draw(); host.querySelector('[data-f="address"]')?.focus(); }
        const to = event.target.closest('[data-page]')?.dataset.page;
        if (to) { page = to; for (const x of host.querySelectorAll('[data-page]')) { x.classList.toggle('active', x.dataset.page === to); x.setAttribute('aria-selected', String(x.dataset.page === to)); } for (const x of host.querySelectorAll('[data-part]')) x.hidden = x.dataset.part !== to; }
        const pick = event.target.closest('[data-pick]')?.dataset.pick;
        if (pick) { const path = await chooseFile([{ name: L('모든 파일', 'All files'), extensions: ['*'] }]); if (path) host.querySelector(`[data-f="${pick}"]`).value = path; }
        if (event.target.closest('[data-act="practice"]')) { const { address } = await api('practice', {}); take(box); t = { ...t, name: L('연습 쇼핑몰', 'Practice shop'), address, authorized: true, options: { ...t.options, practice: address, active: true } }; draw(); }
        if (event.target.closest('[data-act="browse"]')) { const input = host.querySelector('[data-f="address"]'); const image = t.kind === 'image'; const path = desktop ? await (image ? chooseFile([{ name: L('컨테이너 이미지', 'Container image'), extensions: ['tar'] }]) : chooseFolder(input.value)) : (await openDialogKind('folder', image ? { ending: 'tar' } : { path: input.value }))?.path; if (path) input.value = path; }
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

/** A folder of the server; with an ending, a file in one; with a name, too, the file to save. */
export async function folderDialog({ path = '', ending = '', name = '' }, size) {
  let at = path; let file = ''; let there = [];
  const join = (n) => `${at}${/[\\/]$/.test(at) ? '' : at.includes('\\') ? '\\' : '/'}${n}`;
  const answer = await openDialog({
    id: 'folder', icon: 'folderOpen', ...size, className: 'folder-dialog',
    body: `<div class="folder-at"></div><div class="folder-list" tabindex="0"></div>${name ? `<div class="form-rows folder-name">${formHtml([{ id: 'name', label: L('파일 이름', 'File name'), icon: 'file', value: name }])}</div>` : ''}`,
    buttons: [{ id: 'cancel', label: L('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: name ? L('여기에 저장', 'Save here') : ending ? L('이 파일 고르기', 'Choose this file') : L('이 폴더 고르기', 'Choose this folder'), icon: 'check', primary: true }],
    onMount: (box) => {
      const go = async (to) => {
        let r;
        try { r = await api('folders', { path: to, ending }); } catch { r = await api('folders', { path: '' }); }
        at = r.path; file = ''; there = r.files ?? [];
        box.querySelector('.folder-at').innerHTML = `${icon('folderOpen')}<code>${e(at || L('이 서버', 'This server'))}</code>`;
        box.querySelector('.folder-list').innerHTML = `${r.up === null || r.up === undefined ? '' : `<button type="button" class="pick-row" data-path="${e(r.up)}">${icon('chevronUp')}<span class="grow">${L('위로', 'Up')}</span></button>`}${r.folders.map((f) => `<button type="button" class="pick-row" data-path="${e(f)}">${icon('folder')}<span class="grow">${e(f.split(/[\\/]/).filter(Boolean).pop() ?? f)}</span></button>`).join('')}${(r.files ?? []).map((f) => `<button type="button" class="pick-row" data-file="${e(f)}">${icon('file')}<span class="grow">${e(f.split(/[\\/]/).pop())}</span></button>`).join('')}${r.folders.length || r.files?.length ? '' : `<p class="muted">${L('폴더가 없습니다', 'No folders here')}</p>`}`;
      };
      go(at);
      box.addEventListener('click', (event) => { const f = event.target.closest('[data-file]'); if (f) { file = f.dataset.file; if (name) box.querySelector('[data-f="name"]').value = file.split(/[\\/]/).pop(); for (const x of box.querySelectorAll('[data-file]')) x.classList.toggle('on', x === f); return; } const p = event.target.closest('[data-path]')?.dataset.path; if (p !== undefined) go(p); });
    },
    onButton: async (id, box) => {
      if (!name) return Boolean(ending ? file : at);
      const typed = box.querySelector('[data-f="name"]').value.trim();
      if (!typed || !at) return false;
      file = join(typed.toLowerCase().endsWith(`.${ending}`) ? typed : `${typed}.${ending}`);
      return !there.some((x) => x.toLowerCase() === file.toLowerCase()) || await confirmDialog({ title: L('이미 있는 파일', 'The file exists'), icon: 'warning', message: L(`"${typed}"을(를) 덮어쓸까요?`, `Overwrite “${typed}”?`), detail: L('지금 파일은 이전 버전으로 남습니다.', 'The present file is kept as an earlier version.'), yes: L('덮어쓰기', 'Overwrite'), danger: true }) === 'yes';
    },
  });
  return answer === 'ok' ? { path: ending ? file : at } : null;
}
