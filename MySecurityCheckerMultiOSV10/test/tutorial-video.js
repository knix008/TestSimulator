// The script of the tutorial video (`cargo xtask video`): how a web site is checked, from the first
// click to the report. Each step has a chapter, a sentence for the strip under the picture, and what the
// mouse and the keyboard do meanwhile. What the hands can do:
//   ['click', sel]  ['type', sel, text]  ['key', 'Ctrl+D']  ['wait', sel]  ['gone', sel]  ['move', sel]
//   ['show', sel]   a frame around what the sentence is about, until the next step
//   ['scroll', sel] ['hold', ms]  ['run', name] a function of `acts` below  ['report'] ['home']
// The site is the practice shop built into the program: nobody else's site is touched. The folders of
// this computer are not shown (disguise.js).
import './disguise.js';
const app = globalThis.__mysecuritychecker;
const { api, ctx } = app;
const $ = (s, from = document) => from.querySelector(s);
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

const row = (id) => `.target-dialog .row:has([data-f="${id}"])`;
const flip = (id) => `${row(id)} .switch`;
const finding = (rule) => `rule:${rule}`;
const save = '.dialog [data-dialog-button="ok"], .dialog [data-dialog-button="save"]';

const CHAPTERS = {
  start: ['시작하기', 'Getting started'],
  project: ['1. 프로젝트 만들기', '1. Make a project'],
  add: ['2. 웹 사이트를 대상으로 추가', '2. Add the web site'],
  options: ['3. 검사 설정 살펴보기', '3. The settings of a check'],
  run: ['4. 연습 쇼핑몰 검사', '4. Check the practice shop'],
  read: ['5. 문제 하나씩 읽기', '5. Read the findings'],
  judge: ['6. 판단 남기기', '6. Record your judgement'],
  rules: ['7. 규정·표준으로 보기', '7. Read it against standards'],
  fix: ['8. 고치고 다시 검사', '8. Repair and check again'],
  report: ['9. 보고서 만들고 저장하기', '9. Report and save'],
  real: ['10. 실제 사이트에 쓸 때', '10. On a real site'],
};

const STEPS = [
  ['start', 'MySecurityChecker로 웹 사이트의 보안을 검사하는 방법을 처음부터 끝까지 따라 해 봅니다.', 'This video checks the security of a web site with MySecurityChecker, from the first click to the report.', ['hold', 2500]],
  ['start', '시작 화면에는 할 수 있는 검사가 모여 있습니다. 웹 사이트, 네트워크, 소스, 데이터베이스, 클라우드 등입니다.', 'The start page has every kind of check: web sites, networks, source code, databases, cloud accounts and more.', ['show', '.start-actions'], ['move', '[data-start="new-kind"][data-value="network"]']],
  ['project', '먼저 프로젝트를 만듭니다. 대상과 결과, 판단을 파일 하나에 모아 두는 곳입니다.', 'First, make a project: one file for the targets, the results and your judgements.', ['click', '[data-start="new-project"]'], ['wait', '.project-dialog']],
  ['project', '이름을 적으면 저장할 파일도 정해집니다. 확장자는 msec입니다.', 'Enter a name, and the file follows it. It ends in .msec.', ['type', '.project-dialog [data-f="name"]', { ko: '쇼핑몰 점검', en: 'Shop check' }], ['hold', 500], ['show', '.project-dialog .place-row']],
  ['project', '"검사 규칙"에서는 이 프로젝트에서 쓸 규칙을 고릅니다. 종류별로 켜고 끌 수 있고, 처음에는 모두 켜져 있습니다.', '“Rules” chooses what this project checks, by kind or one by one. At first, everything is on.', ['click', '.project-dialog [data-tab="rules"]'], ['wait', '.rp-group[data-group="web"]'], ['click', '.rp-group[data-group="web"] > span'], ['show', '.rp-list']],
  ['project', '"규정·표준"에서는 결과를 판정할 기준을 고릅니다. 비워 두면 대상에 맞는 기준을 모두 씁니다.', '“Standards” chooses what the results are judged by. Leave it empty to use all that fit.', ['click', '.project-dialog [data-tab="standards"]'], ['wait', '.project-dialog .standard-checks'], ['show', '.project-dialog .standard-checks']],
  ['project', '"만들기"를 누르면 새 프로젝트가 열립니다.', '“Create” opens the new project.', ['click', '.project-dialog [data-dialog-button="ok"]'], ['gone', '.project-dialog'], ['run', 'startPage']],
  ['add', '"웹 사이트 검사"를 누릅니다.', 'Choose “Check a web site”.', ['click', '[data-start="new-kind"][data-value="web"]'], ['wait', '.target-dialog']],
  ['add', '여기에 검사할 사이트의 주소와 알아보기 쉬운 이름을 적습니다.', 'Enter the address of the site and a name you will recognise.', ['type', '.target-dialog [data-f="address"]', 'https://www.example.com'], ['type', '.target-dialog [data-f="name"]', { ko: '우리 회사 홈페이지', en: 'Our company site' }]],
  ['add', '중요합니다. 내 사이트이거나 허락받은 사이트만 검사하세요. 허락 없는 점검은 법에 어긋날 수 있습니다.', 'Important: check only sites that are yours, or that you have permission to test. Anything else may be against the law.', ['show', '.target-dialog .may'], ['move', '.target-dialog .may']],
  ['add', '허락을 받았다면 확인란을 켭니다. 인터넷에 있는 사이트는 이것을 켜야 검사할 수 있습니다.', 'With permission, tick the box. A site on the internet is only checked once it is ticked.', ['click', '.target-dialog [data-may]'], ['wait', '.target-dialog [data-may]:checked']],
  ['options', '"볼 페이지 수"는 링크를 따라가며 읽을 페이지의 한도입니다. 큰 사이트라면 늘리세요.', '“Pages to read” limits how many pages are followed. Raise it for a large site.', ['show', row('pages')], ['move', row('pages')]],
  ['options', '"요청 사이 쉬기"는 서버가 느리거나 운영 중일 때 부담을 줄여 줍니다. 100~300 ms면 충분합니다.', '“Pause between requests” goes easy on a slow or busy server. 100 to 300 ms is usually enough.', ['show', row('pause')], ['move', row('pause')]],
  ['options', '"능동 시험"은 무해한 시험 입력을 보내 SQL 삽입과 스크립트 삽입을 확인합니다. 서버 기록에 남습니다.', '“Active tests” send harmless input to look for SQL and script injection. They show in the server’s logs.', ['show', row('active')], ['move', row('active')]],
  ['options', '"양식(POST)도 시험"을 켜면 글이 등록되거나 메일이 갈 수 있습니다. 시험용 서버에서만 켜세요.', '“Test forms (POST)” may create entries or send mail. Turn it on for a test server only.', ['show', row('forms')], ['move', row('forms')]],
  ['options', '로그인해야 보이는 페이지도 보려면 로그인한 브라우저의 쿠키를 여기에 적습니다. 암호화해서 보관합니다.', 'To check pages behind a sign-in, paste the cookie of a signed-in browser here. It is kept encrypted.', ['show', row('headers')], ['move', row('headers')]],
  ['run', '이제 실제로 검사해 봅니다. 남의 사이트 대신, 프로그램에 들어 있는 연습 쇼핑몰을 쓰겠습니다.', 'Now for a real check. Instead of somebody’s site we use the practice shop built into the program.', ['show', '.practice-line'], ['move', '[data-act="practice"]']],
  ['run', '"연습 쇼핑몰로 해 보기"를 누르면 주소가 채워집니다. 이 컴퓨터 안에서만 열리는 사이트입니다.', '“Try the practice shop” fills in the address. The shop opens on this computer only.', ['click', '[data-act="practice"]'], ['wait', row('practiceFixed')], ['show', '.target-dialog .place-row']],
  ['run', '"저장하고 검사"를 누릅니다.', 'Press “Save and check”.', ['click', '.target-dialog [data-dialog-button="start"]'], ['gone', '.target-dialog'], ['run', 'done']],
  ['run', '검사가 끝났습니다. 점수는 100점에서 시작하고, 가장 위험한 문제가 가장 크게 깎습니다.', 'Done. The score starts at 100, and the most dangerous problem costs the most.', ['show', '.score-box'], ['move', '.score-box .score-line']],
  ['run', '위험도별로 남은 문제의 수가 나옵니다. "심각"과 "높음"부터 봅니다.', 'Here are the open problems by severity. Start with “Critical” and “High”.', ['show', '.counts-box'], ['move', '.counts-box .sev-tile']],
  ['run', '"먼저 고칠 것"은 급한 순서로 정리한 목록입니다.', '“Fix these first” lists them in order of urgency.', ['show', '.worst-box'], ['move', '.worst-box .pick-row']],
  ['read', '왼쪽에서 "발견 항목"을 누르면 전체 목록이 나옵니다.', '“Findings” on the left opens the whole list.', ['click', '#rail [data-command="results"]'], ['wait', '.finding-row']],
  ['read', '열 이름을 누르면 정렬하고, 열 사이의 선을 끌면 폭이 바뀝니다.', 'Press the name of a column to sort by it. Drag the line between two columns to change their width.', ['click', '.finding-head [data-sort="location"]'], ['hold', 900], ['move', '.finding-head [data-col="title"] .col-grip'], ['hold', 700], ['click', '.finding-head [data-sort="severity"]']],
  ['read', '첫 번째로 스크립트 삽입(XSS)을 골라 보겠습니다. 오른쪽에 자세한 설명이 나옵니다.', 'First, script injection (XSS). The details appear on the right.', ['click', finding('web.xss')], ['wait', '#side-pane .details']],
  ['read', '"무슨 문제인가"는 왜 위험한지 알려 줍니다. 찾기 칸에 넣은 글자가 그대로 페이지의 코드가 됩니다.', '“What it means” says why it matters: text typed in the search box becomes part of the page’s code.', ['show', '#side-pane .d-part:nth-of-type(1)'], ['move', '#side-pane .d-part:nth-of-type(1)']],
  ['read', '"어떻게 고치나"에는 할 일이 적혀 있습니다. 화면에 내보내기 전에 특수 문자를 바꾸면 됩니다.', '“What to do” gives the remedy: escape special characters before writing them to the page.', ['show', '#side-pane .d-part:nth-of-type(2)'], ['move', '#side-pane .d-part:nth-of-type(2)']],
  ['read', '"근거"는 실제로 보낸 주소와 돌아온 답입니다. 개발자에게 그대로 전달할 수 있습니다.', '“Evidence” is the address that was sent and what came back. Hand it to a developer as it is.', ['scroll', '#side-pane .d-part:nth-of-type(3)'], ['show', '#side-pane .d-part:nth-of-type(3)'], ['move', '#side-pane .d-part:nth-of-type(3)']],
  ['read', '다음은 SQL 삽입입니다. 상품 번호에 따옴표를 넣었더니 데이터베이스 오류가 그대로 나왔습니다.', 'Next, SQL injection: a quote in the product number brought back a database error.', ['click', finding('web.sqli-error')], ['wait', '#side-pane .details'], ['hold', 600], ['show', '#side-pane .details h3']],
  ['read', '이것은 노출된 설정 파일입니다. 누구나 주소만 알면 데이터베이스 비밀번호를 읽을 수 있습니다.', 'This one is an exposed settings file: anyone who knows the address can read the database password.', ['click', finding('web.exposed-env')], ['hold', 600], ['show', '#side-pane .details h3']],
  ['read', '보안 헤더가 빠진 것처럼 서버 설정 한 줄로 고칠 수 있는 문제도 많습니다.', 'Many findings, such as a missing security header, are fixed with one line in the server’s settings.', ['click', finding('web.csp')], ['hold', 600], ['show', '#side-pane .d-part:nth-of-type(2)']],
  ['judge', '진짜 문제로 확인했다면 "확인됨"으로 표시합니다.', 'When you have verified a problem, mark it “Confirmed”.', ['click', finding('web.xss')], ['hold', 500], ['show', '#side-pane .d-status'], ['click', '#side-pane [data-status="confirmed"]'], ['wait', '#side-pane [data-status="confirmed"].on']],
  ['judge', '바로 고칠 수 없는 것은 이유를 남깁니다. 항목을 고르고 Ctrl+M을 누릅니다.', 'If something cannot be fixed now, say why. Choose it and press Ctrl+M.', ['click', finding('web.no-https')], ['hold', 400], ['key', 'Ctrl+M'], ['wait', '.dialog[data-dialog="judge"]']],
  ['judge', '상태를 "위험 수용"으로 바꾸고 이유를 적어 저장합니다. 다음 검사에도 이 판단이 이어집니다.', 'Set it to “Accepted”, write the reason and save. The next check remembers it.', ['run', 'accept'], ['hold', 500], ['type', '.dialog [data-f="note"]', { ko: '연습용이라 이 컴퓨터 안에서만 열립니다.', en: 'Practice only: it opens on this computer.' }], ['click', save], ['gone', '.dialog']],
  ['rules', '"규정·표준"은 같은 결과를 점검 기준별로 다시 정리합니다. 이 검사에 해당하는 기준만 나옵니다.', '“Standards” sorts the same result by the requirements of each standard that applies.', ['click', '#rail [data-command="compliance"]'], ['wait', '.standard-row[data-standard="kisa-web"]']],
  ['rules', '주요정보통신기반시설의 웹 서비스 점검 항목을 골라 봅니다.', 'Here is Korea’s checklist for web applications in critical infrastructure. OWASP, PCI DSS and others work the same way.', ['click', '.standard-row[data-standard="kisa-web"]'], ['wait', '.control .state-fail'], ['show', '.compliance .view-bar']],
  ['rules', '"취약"인 항목을 펼치면 관련된 발견 항목이 나옵니다. 감사 자료를 만들 때 편리합니다.', 'Open a failed requirement to see the findings behind it. Handy when preparing for an audit.', ['click', '.control:has(.state-fail) .control-row'], ['wait', '.control.wide .control-more'], ['show', '.control.wide']],
  ['fix', '이제 개발자가 문제를 고쳤다고 해 봅시다. 대상 설정에서 "문제를 고친 모습으로"를 켭니다.', 'Say the developers have repaired the site. In the target’s settings, turn on “Repaired shop”.', ['click', '#left-pane .target-row'], ['run', 'settings'], ['wait', row('practiceFixed')], ['click', flip('practiceFixed')], ['show', row('practiceFixed')]],
  ['fix', '실제 사이트라면 이 자리에서 서버의 코드를 고치면 됩니다. "저장하고 검사"로 다시 검사합니다.', 'On a real site this is where the code is corrected. Check again with “Save and check”.', ['run', 'mark'], ['click', '.target-dialog [data-dialog-button="start"]'], ['gone', '.target-dialog'], ['run', 'done']],
  ['fix', '요약을 보면 점수가 올랐습니다. 검사할 때마다 달라진 수도 막대로 보여 줍니다.', 'The score has gone up, and the columns show how the numbers changed from check to check.', ['click', '#rail [data-command="dashboard"]'], ['wait', '.trend-col'], ['show', '.trend-box'], ['move', '.trend-box']],
  ['fix', '남은 하나는 암호를 암호화하지 않고 보내는 로그인입니다. 실제 서버라면 인증서를 설치해 HTTPS로 바꾸면 됩니다.', 'What is left is a sign-in without encryption. On a real server, install a certificate and move to HTTPS.', ['show', '.worst-box'], ['move', '.worst-box .pick-row']],
  ['fix', 'Ctrl+D를 누르면 이전 검사와 비교합니다. "없어짐"이 이번에 고친 것입니다.', 'Ctrl+D compares with the earlier check. “Gone” is what was repaired.', ['key', 'Ctrl+D'], ['wait', '.compare-dialog'], ['hold', 700], ['click', '.compare-dialog [data-tab="gone"]'], ['show', '.compare-list']],
  ['fix', '"새로 생김"이 비어 있는지도 꼭 확인하세요. 고치다가 다른 문제가 생기는 일이 많습니다.', 'Make sure “New” is empty as well: a repair often brings a new problem.', ['click', '.compare-dialog [data-tab="new"]'], ['hold', 1200], ['click', '.compare-dialog [data-dialog-button="ok"]'], ['gone', '.compare-dialog']],
  ['report', 'Ctrl+S로 프로젝트를 저장합니다. 다음에는 이 파일을 열어 이어서 합니다.', 'Ctrl+S saves the project. Open the file next time and go on from here.', ['key', 'Ctrl+S'], ['hold', 900], ['show', '#left-pane .project-line']],
  ['report', '보고서는 Ctrl+E로 만듭니다. 처음 결과를 골라 보겠습니다.', 'Ctrl+E makes a report. Let us take the first result.', ['click', '#left-pane .scan-row:nth-of-type(3), #left-pane .scan-row + .scan-row'], ['run', 'opened'], ['key', 'Ctrl+E'], ['wait', '.report-dialog']],
  ['report', '형식을 고릅니다. 읽고 전달하기에는 HTML이 좋고, 표 계산에는 CSV, 개발 도구에는 SARIF가 있습니다.', 'Choose a format: HTML to read and pass on, CSV for spreadsheets, SARIF for developer tools.', ['show', '.report-dialog .row:has([data-f="format"])'], ['move', '.report-dialog [data-f="format"]']],
  ['report', '함께 넣을 점검표를 고르고 저장합니다.', 'Tick the checklists to include, and save.', ['scroll', '.report-dialog [data-standard="kisa-web"]'], ['run', 'untick'], ['click', '.report-dialog [data-standard="kisa-web"]'], ['hold', 700], ['click', '.report-dialog [data-dialog-button="ok"]'], ['gone', '.report-dialog']],
  ['report', '저장한 보고서입니다. 요약, 점검표, 문제마다의 설명과 조치가 들어 있습니다.', 'The saved report: a summary, the checklist, and every problem with its remedy.', ['report'], ['hold', 1500], ['scroll-by', 700], ['hold', 1200], ['scroll-by', 900]],
  ['report', '보고서에는 약점이 그대로 적혀 있습니다. 필요한 사람에게만 전달하세요.', 'A report spells out the weaknesses. Give it only to those who need it.', ['hold', 800]],
  ['real', '로그인해야 보이는 페이지는 "브라우저로 둘러보기"로 검사합니다. 이 주소로 브라우저를 열어 로그인합니다.', 'Pages behind a sign-in are checked with “Browse the site”. Open this address in the browser and sign in.', ['home'], ['run', 'relay'], ['wait', '.relay-dialog'], ['show', '.relay-top'], ['move', '.relay-dialog [data-act="open"]']],
  ['real', '둘러본 요청이 여기에 쌓입니다. 오른쪽에서 요청을 고쳐 다시 보내 볼 수도 있습니다.', 'The requests you make appear here. On the right, one can be changed and sent again.', ['run', 'visits'], ['show', '.relay-list'], ['click', '.relay-row:last-child'], ['hold', 900], ['show', '.relay-right']],
  ['real', '"로그인과 본 주소로 검사"를 누르면 로그인한 화면까지 검사합니다. 여기서는 닫겠습니다.', '“Check with this sign-in and pages” includes what lies behind the sign-in. We close it here.', ['show', '.relay-dialog [data-dialog-button="check"]'], ['hold', 900], ['click', '.relay-dialog [data-dialog-button="cancel"]'], ['gone', '.relay-dialog']],
  ['real', '실제 사이트는 이 순서로 시작하세요. 먼저 능동 시험을 끈 채로 검사합니다.', 'On a real site, begin like this: first a check without active tests.', ['home'], ['run', 'company'], ['wait', '.target-dialog'], ['show', row('active')], ['move', row('active')]],
  ['real', '다음으로 시험용 서버에서 능동 시험을 켭니다. 운영 서버라면 한가한 시간에 하고 담당자에게 미리 알리세요.', 'Then turn them on against a test server. For a live server, choose a quiet hour and tell its operators.', ['click', flip('active')], ['hold', 800]],
  ['real', '"자동 검사"를 매주로 정해 두면 프로그램이 켜져 있을 때 알아서 다시 검사합니다.', 'Set “Automatic check” to every week, and the program repeats it by itself while it is open.', ['scroll', row('everyHours')], ['show', row('everyHours')], ['run', 'weekly'], ['move', row('everyHours')]],
  ['real', '프로그램 안에서 직접 배우려면 시작 화면의 "튜토리얼 시작"을 누르세요. 자세한 설명은 "사용 설명서"에 있습니다. 시청해 주셔서 감사합니다.', 'To learn inside the program, choose “Start the tutorial” on the start page. The User’s guide has the details. Thank you for watching.', ['click', '.target-dialog [data-dialog-button="cancel"]'], ['gone', '.target-dialog'], ['run', 'startPage'], ['show', '.start-docs'], ['hold', 2500]],
];

const pick = (el, value) => { el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
async function until(test, what) { const end = performance.now() + 30000; for (;;) { const v = await test(); if (v) return v; if (performance.now() > end) throw new Error(`waited in vain: ${what}`); await sleep(60); } }
let asked = 0;
export const acts = {
  /** The check just started has ended, and its result is on the screen. */
  async done() { await until(() => ctx.data && ctx.data.scan.id !== asked && ctx.data.scan.state === 'done', 'the check ends'); await sleep(400); if (ctx.settings().module === 'dashboard') await until(() => $('.standards-box .sums'), 'the standards'); },
  mark() { asked = ctx.data.scan.id; },
  async opened() { const first = Math.min(...ctx.state.scans.map((s) => s.id)); if (ctx.data.scan.id !== first) await ctx.openScan(first); await sleep(300); },
  accept() { pick($('.dialog [data-f="status"]') ?? $('.dialog select'), 'accepted'); },
  relay() { app.run('relay'); },
  async visits() { const url = $('.relay-top code').textContent; for (const p of ['', 'login', 'item?id=2', 'search?q=helmet']) { const n = document.querySelectorAll('.relay-row').length; new Image().src = url + p; await until(() => document.querySelectorAll('.relay-row').length > n, 'the visit'); } },
  settings() { app.run('targetSettings'); },
  untick() { $('.report-dialog [data-none]').click(); },
  weekly() { pick($('.target-dialog [data-f="everyHours"]'), '168'); },
  company() { app.openDialogKind('target', { target: { id: 0, kind: 'web', name: ctx.settings().language === 'en' ? 'Our company site' : '우리 회사 홈페이지', address: 'https://www.example.com', authorized: true, options: {}, everyHours: 0 } }); },
  async startPage() { await app.showStartPage(); await sleep(500); },
};
/** [chapter, sentence, actions] in the language of the page. */
export const steps = () => { const en = ctx.settings().language === 'en'; const say = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v[en ? 'en' : 'ko'] : v); return STEPS.map(([c, ko, e, ...does]) => [CHAPTERS[c][en ? 1 : 0], en ? e : ko, does.map((d) => d.map(say))]); };

function find(sel) {
  if (sel.startsWith('rule:')) { const f = ctx.data.findings.find((x) => x.rule === sel.slice(5)); return f && $(`.module[data-module="results"] [data-finding="${f.id}"]`); }
  return $(sel);
}
export const seen = (sel) => { const el = find(sel); return Boolean(el && el.getClientRects().length); };
/** The middle of an element, brought into view; its box for a frame around it. */
export function place(sel) {
  const el = find(sel);
  if (!el) return null;
  let r = el.getBoundingClientRect();
  if (r.top < 0 || r.bottom > innerHeight || el.closest('.popup-body, .list-scroll, #side-pane, .dash-scroll')) { el.scrollIntoView({ block: 'nearest', behavior: 'instant' }); r = el.getBoundingClientRect(); }
  const text = el.matches('.row, .d-part, .control, .dash-box');
  return { x: Math.round(text ? r.left + Math.min(r.width * 0.5, 260) : r.left + r.width / 2), y: Math.round(r.top + Math.min(r.height / 2, 60)), left: r.left, top: r.top, width: r.width, height: r.height };
}
/** The page as every recording starts: nothing in it, no lookups on the internet. */
export async function prepare() {
  await api('saveSettings', { settings: { lookup: 'off' } });
  // An open project in the throw-away folder: the new one is proposed beside it, never in the user's own folders.
  if (!globalThis.__work) throw new Error('no throw-away folder');
  const file = `${globalThis.__work}/start.msec`;
  await api('projectNew', { name: '', file, discard: true, replace: true });
  await api('projectForget', { file }); await ctx.reload(); await ctx.projectSwitched();
  app.updateSettings({ transition: 'none', module: 'dashboard', leftOpen: true, bottomOpen: false, shown: 'open', grouping: 'none' });
  await ctx.reload(); await app.showStartPage(); await sleep(500);
}
/** The report as it would be saved. */
export const report = async () => (await api('export', { scan: Math.min(...ctx.state.scans.map((s) => s.id)), language: ctx.settings().language, format: 'html', from: 'info', assets: true, closed: false, standards: ['kisa-web'] })).text;
