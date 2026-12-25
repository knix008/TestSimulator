// The tutorial inside the program: a card explains one thing after another while the program shows it, with
// a frame around what the card speaks of. It works on the practice shop, an example that opens on this
// computer only. The project that was open is put aside first and comes back at the end as it was, saved
// or not (project.rs `aside`, `back`), and so do the settings and what Undo knows. Meanwhile the page
// takes no other presses: Next, Previous, a chapter, play, or Esc.
import { api } from '../core.js';
import { ctx, loadScan, loadState, targetOf } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { escapeHtml as e } from './dom.js';
import { closeMenu, menuOpen } from './menu.js';
import { inPage } from './winbridge.js';

const $ = (q, from = document) => from.querySelector(q);
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function until(test, what, ms = 60000) {
  const end = performance.now() + ms;
  for (;;) { const v = test(); if (v) return v; if (performance.now() > end) throw new Error(`waited in vain: ${what}`); await sleep(50); }
}

const CHAPTERS = [
  ['start', () => L('시작', 'Start')], ['project', () => L('프로젝트', 'Project')], ['target', () => L('검사 대상', 'Target')],
  ['result', () => L('검사 결과', 'Results')], ['finding', () => L('발견 항목', 'Findings')], ['standards', () => L('규정·표준', 'Standards')],
  ['again', () => L('다시 검사', 'Check again')], ['report', () => L('보고서', 'Report')], ['more', () => L('그 밖의 기능', 'More')],
];
const field = (id) => `.target-dialog .row:has([data-f="${id}"])`;
const part = (n) => `#side-pane .d-part:nth-of-type(${n})`;

/** { id, chapter, title, text, target: what is framed, run(h) }. Every step makes the screen it needs, so that any chapter can come first. */
const STEPS = [
  { id: 'welcome', chapter: 'start', title: () => L('MySecurityChecker에 오신 것을 환영합니다', 'Welcome to MySecurityChecker'), text: () => L('연습 쇼핑몰을 검사하면서 기능을 차례로 보여 드립니다. "다음"을 누르거나 자동 재생을 켜세요. 지금 열려 있는 프로젝트는 잠시 치워 두고, 설정과 함께 끝날 때 그대로 되돌립니다.', 'We check a practice shop and see one feature after another. Press “Next”, or turn on play. Your open project is put aside meanwhile; it and your settings come back at the end as they were.'), target: '.start-hero, #start-page [data-card="actions"]', run: (h) => h.start() },
  { id: 'actions', chapter: 'start', title: () => L('바로 가기', 'Quick actions'), text: () => L('할 수 있는 일이 모여 있습니다. 이 컴퓨터, 네트워크, 웹 사이트, 소스, 데이터베이스, 클라우드, 컨테이너 이미지를 검사할 수 있습니다.', 'Everything you can do is here. This computer, networks, web sites, source code, databases, cloud accounts and container images can be checked.'), target: '#start-page [data-card="actions"]', run: (h) => h.start('actions') },
  { id: 'samples', chapter: 'start', title: () => L('예제 20개', 'Twenty examples'), text: () => L('카드를 누르면 예제가 프로젝트로 열리고 바로 검사합니다. 남의 사이트나 파일 없이 연습할 수 있습니다.', 'Press a card, and the example opens as a project and is checked at once. Practise without anybody else’s site or files.'), target: '#start-page [data-card="samples"]', run: (h) => h.start('samples') },
  { id: 'newProject', chapter: 'project', title: () => L('프로젝트 만들기', 'Make a project'), text: () => L('대상, 검사 결과, 판단을 .msec 파일 하나에 모읍니다. 이름을 적으면 저장할 파일도 정해집니다. 여기서는 보기만 하고 만들지 않습니다.', 'One .msec file holds the targets, the results and your judgements. Enter a name, and the file follows it. We only look; nothing is made.'), target: '.project-dialog', run: (h) => h.dialog('project', { isNew: true }, '.project-dialog [data-f="name"]') },
  { id: 'projectRules', chapter: 'project', title: () => L('쓸 검사 규칙 고르기', 'Choose the rules'), text: () => L('이 프로젝트에서 쓸 규칙을 종류별로, 또는 하나씩 켜고 끕니다. 처음에는 모두 켜져 있습니다.', 'Turn rules on or off for this project, by kind or one by one. At first, everything is on.'), target: '.project-dialog .popup-body', run: (h) => h.dialog('project', { isNew: true, tab: 'rules' }, '.project-dialog .rp-rule') },
  { id: 'projectStandards', chapter: 'project', title: () => L('판정 기준 고르기', 'Choose the standards'), text: () => L('주요정보통신기반시설, ISMS-P, OWASP 같은 기준 가운데 필요한 것만 고릅니다. 비워 두면 대상에 맞는 기준을 모두 씁니다.', 'Pick only the standards you need, such as ISMS-P or OWASP. Leave it empty to use all that fit the target.'), target: '.project-dialog .popup-body', run: (h) => h.dialog('project', { isNew: true, tab: 'standards' }, '.project-dialog .standard-checks') },
  { id: 'target', chapter: 'target', title: () => L('웹 사이트를 대상으로 추가', 'Add a web site'), text: () => L('위에서 종류를 고르고 주소와 이름을 적습니다. 아직 검사할 사이트가 없으면 연습 쇼핑몰을 쓰면 됩니다.', 'Choose the kind at the top, then enter an address and a name. No site to check yet? Use the practice shop.'), target: '.target-dialog', run: (h) => h.target() },
  { id: 'permission', chapter: 'target', title: () => L('허락 확인', 'Permission'), text: () => L('내 것이거나 허락받은 대상만 검사하세요. 인터넷에 있는 대상과 능동 시험은 이 확인란을 켜야 할 수 있습니다.', 'Check only what is yours or what you may test. Targets on the internet and active tests need this box.'), target: '.target-dialog .may', run: (h) => h.target() },
  { id: 'active', chapter: 'target', title: () => L('능동 시험', 'Active tests'), text: () => L('무해한 시험 입력을 보내 SQL 삽입과 스크립트 삽입을 확인합니다. 서버 기록에 남으니 운영 서버에서는 담당자에게 먼저 알리세요.', 'Harmless input is sent to look for SQL and script injection. It shows in the server’s logs, so tell the operators of a live server first.'), target: field('active'), run: (h) => h.target() },
  { id: 'schedule', chapter: 'target', title: () => L('자동 검사', 'Automatic checks'), text: () => L('1시간마다부터 매달까지 간격을 정해 두면 프로그램이 켜져 있을 때 알아서 다시 검사합니다. 모든 대상에 쓸 기본 간격은 설정에 있습니다.', 'Choose an interval, from every hour to every month, and the program repeats the check by itself while it is open. The usual interval for every target is in Settings.'), target: field('everyHours'), run: (h) => h.target('everyHours') },
  { id: 'score', chapter: 'result', title: () => L('검사 결과 요약', 'The result at a glance'), text: () => L('연습 쇼핑몰을 검사했습니다. 점수는 100점에서 시작하고, 위험한 문제일수록 많이 깎습니다.', 'The practice shop has been checked. The score starts at 100, and the more dangerous a problem, the more it costs.'), target: '.score-box', run: (h) => h.result('dashboard') },
  { id: 'counts', chapter: 'result', title: () => L('위험도별 개수', 'By severity'), text: () => L('남은 문제를 위험도별로 셉니다. 누르면 그 위험도의 항목만 목록에 나옵니다. "심각"과 "높음"부터 보세요.', 'The open problems by severity. Press one to list only those. Start with “Critical” and “High”.'), target: '.counts-box', run: (h) => h.result('dashboard') },
  { id: 'worst', chapter: 'result', title: () => L('먼저 고칠 것', 'Fix these first'), text: () => L('급한 순서로 정리한 목록입니다. 누르면 그 항목으로 갑니다.', 'In order of urgency. Press one to go to it.'), target: '.worst-box', run: (h) => h.result('dashboard') },
  { id: 'left', chapter: 'result', title: () => L('왼쪽 패널', 'The panel on the left'), text: () => L('프로젝트의 대상과 검사할 때마다의 결과가 있습니다. 대상 옆의 단추로 다시 검사하고, 오른쪽 버튼으로 메뉴를 엽니다.', 'The targets of the project, with the result of each check. The button beside a target checks it again; the right mouse button opens a menu.'), target: '#left-pane', run: (h) => h.result('dashboard') },
  { id: 'list', chapter: 'finding', title: () => L('발견 항목 목록', 'The list of findings'), text: () => L('머리글을 누르면 정렬하고, 머리글 사이의 선을 끌면 폭이 바뀝니다. 선을 두 번 누르면 내용에 맞춥니다.', 'Press a head to sort. Drag the line between two heads to change the width; press it twice to fit the contents.'), target: '.module[data-module="results"] .finding-head', run: (h) => h.result('results') },
  { id: 'search', chapter: 'finding', title: () => L('찾기', 'Search'), text: () => L('도구 모음에서 찾으면 지금 보는 목록이 걸러집니다. 아래와 오른쪽 패널에도 탭마다 찾기 칸이 있습니다.', 'The search in the toolbar filters the list you are looking at. The panels below and on the right have a search field for each tab.'), target: '#search-input', run: (h) => h.result('results') },
  { id: 'what', chapter: 'finding', title: () => L('무슨 문제인가', 'What it means'), text: () => L('스크립트 삽입(XSS)을 골랐습니다. 찾기 칸에 넣은 글자가 그대로 페이지의 코드가 됩니다. 왜 위험한지가 여기에 나옵니다.', 'Script injection (XSS) is chosen: text typed in the search box becomes part of the page’s code. Why that matters is explained here.'), target: part(1), run: (h) => h.finding('web.xss', 1) },
  { id: 'fix', chapter: 'finding', title: () => L('어떻게 고치나', 'What to do'), text: () => L('할 일이 적혀 있습니다. 그 아래 "근거"에는 실제로 보낸 요청과 돌아온 답이 있어 개발자에게 그대로 전달할 수 있습니다.', 'The remedy. “Evidence” below it holds the request that was sent and what came back: hand it to a developer as it is.'), target: part(2), run: (h) => h.finding('web.xss', 2) },
  { id: 'judge', chapter: 'finding', title: () => L('판단 남기기', 'Record your judgement'), text: () => L('확인됨, 오탐, 위험 수용, 조치 완료로 표시합니다. 메모도 쓸 수 있고, 다음 검사에도 이 판단이 이어집니다.', 'Mark it confirmed, a false alarm, accepted or fixed, with a note if you like. The next check remembers it.'), target: '#side-pane .d-status', run: (h) => h.finding('web.xss', 0) },
  { id: 'code', chapter: 'finding', title: () => L('코드 열기', 'Open the code'), text: () => L('소스 폴더에서 찾은 항목은 두 번 누르면 해당 줄의 코드가 별도 창에 열립니다. 거기서 고치고 저장할 수 있습니다. 웹 사이트의 항목은 자세한 창이 열립니다.', 'Press a finding of a source folder twice, and its code opens at that line in a window of its own, to be corrected and saved. A finding of a web site opens its details.'), target: '.module[data-module="results"] .list-scroll', run: (h) => h.finding('web.xss', 0) },
  { id: 'standards', chapter: 'standards', title: () => L('규정·표준으로 보기', 'Read it against standards'), text: () => L('같은 결과를 점검 기준별로 다시 정리합니다. 왼쪽에서 기준을 고르면 항목마다 취약인지 아닌지가 나옵니다.', 'The same result, sorted by the requirements of each standard. Choose one on the left to see which of its requirements fail.'), target: '.compliance .standards', run: (h) => h.standard() },
  { id: 'control', chapter: 'standards', title: () => L('취약한 항목 펼치기', 'Open a failed requirement'), text: () => L('취약한 항목을 펼치면 관련된 발견 항목이 나옵니다. 사람이 확인할 항목은 판정 없이 맨 끝에 나열합니다.', 'Open a failed requirement to see the findings behind it. What only people can check is listed at the end, without a verdict.'), target: '.control.wide', run: async (h) => { await h.standard(); if (!$('.control.wide')) (await until(() => $('.control:has(.state-fail) .control-row'), 'a failed requirement')).click(); await until(() => $('.control.wide'), 'the requirement opens'); } },
  { id: 'repair', chapter: 'again', title: () => L('고치고 다시 검사', 'Repair and check again'), text: () => L('문제를 고친 쇼핑몰을 다시 검사했습니다. 점수가 올랐고, 검사할 때마다 달라진 수가 막대로 나옵니다.', 'The shop has been repaired and checked again. The score is up, and the columns show how the numbers changed from check to check.'), target: '.trend-box', run: async (h) => { await h.result('dashboard', { repaired: true }); (await until(() => $('.trend-box'), 'the columns')).scrollIntoView({ block: 'nearest' }); } },
  { id: 'compare', chapter: 'again', title: () => L('앞의 검사와 비교', 'Compare the checks'), text: () => L('"없어짐"은 고친 문제입니다. "새로 생김"도 꼭 확인하세요. 고치다가 다른 문제가 생기기도 합니다.', '“Gone” is what was repaired. Look at “New” as well: a repair sometimes brings a new problem.'), target: '.compare-dialog', run: async (h) => { await h.result('dashboard', { repaired: true }); h.run('compare'); (await until(() => $('.compare-dialog [data-tab="gone"]'), 'the comparison')).click(); } },
  { id: 'report', chapter: 'report', title: () => L('보고서 만들기', 'Make a report'), text: () => L('HTML, Markdown, CSV, JSON, SARIF, 부품 목록(CycloneDX)으로 저장합니다. 함께 넣을 점검표도 고릅니다. 약점이 그대로 적히니 필요한 사람에게만 전달하세요.', 'Save it as HTML, Markdown, CSV, JSON, SARIF or a list of parts (CycloneDX), with the checklists you choose. It spells out the weaknesses: give it only to those who need it.'), target: '.report-dialog', run: async (h) => { await h.result('results'); h.run('report'); await until(() => $('.report-dialog [data-f="format"]'), 'the report'); } },
  { id: 'save', chapter: 'report', title: () => L('프로젝트 저장', 'Save the project'), text: () => L('Ctrl+S로 저장합니다. 이전 버전도 남아서 되돌릴 수 있습니다. 저장하지 않고 끝내도 다음에 그대로 이어집니다.', 'Ctrl+S saves it. Earlier versions are kept, so you can go back. Leave without saving, and your work is still there next time.'), target: '#left-pane .project-line', run: (h) => h.result('dashboard') },
  { id: 'rules', chapter: 'more', title: () => L('점검 규칙', 'The rules'), text: () => L('무엇을 어떻게 보는지 모두 펼쳐 볼 수 있습니다. 오른쪽 버튼으로 이 프로젝트에서 켜고 끕니다.', 'See everything that is looked for, and how. The right mouse button turns a rule on or off for this project.'), target: '.module[data-module="rules"] .list-scroll', run: (h) => h.screen('rules') },
  { id: 'data', chapter: 'more', title: () => L('취약점 자료', 'Vulnerability data'), text: () => L('알려진 취약점을 온라인으로 조회하거나, 자료를 내려받아 인터넷 없이 조회합니다. 조회를 끌 수도 있습니다.', 'Known vulnerabilities are looked up online, or offline in data downloaded before. The lookup can be turned off, too.'), target: '.module[data-module="data"] .list-scroll, .module[data-module="data"]', run: (h) => h.screen('data') },
  { id: 'ai', chapter: 'more', title: () => L('AI 도우미 (선택)', 'AI helper (optional)'), text: () => L('AI를 연결하면 설명을 듣거나 오탐인지 물어볼 수 있습니다. 이 컴퓨터에서 도는 모델도 쓸 수 있고, 연결하지 않아도 모든 검사가 됩니다.', 'Connect an AI to have a finding explained or ask whether it is real. A model on this computer will do, and every check works without one.'), target: '#side-pane', run: async (h) => { await h.finding('web.xss', 0); ctx.updateSettings({ rightOpen: true, rightTab: 'ai' }); } },
  { id: 'settings', chapter: 'more', title: () => L('설정', 'Settings'), text: () => L('언어, 테마, 검사, AI 연결을 바꿉니다. "시작 화면" 탭에서 튜토리얼 시작 창을 다시 켜고 끌 수 있습니다.', 'Language, themes, checks and AI connections. The tab “Start page” turns the window that offers this tutorial on or off.'), target: '.dialog[data-dialog="settings"]', run: (h) => h.dialog('settings', { tab: 'start' }, '[data-settings-tab="start"]') },
  { id: 'end', chapter: 'more', title: () => L('이제 시작해 보세요', 'Now it is your turn'), text: () => L('자세한 내용은 도움말의 "사용 설명서"와 "따라 하기"에 그림과 함께 있습니다. 튜토리얼은 F11로 언제든지 다시 볼 수 있습니다.', 'The User’s guide and the step-by-step text in Help have the details, with pictures. F11 starts this tutorial again at any time.'), target: '.start-hero-actions', run: (h) => h.start() },
];

/** app: { state, showStartPage(), showMain(), showModule(), openScan(), openDialogKind(), projectSwitched(), startScan(), run(), notify(), updateSettings() } */
export function createTutorial(app) {
  let layer = null;
  let index = 0;
  let active = false;
  let ending = null;
  let busy = false;
  let playing = false;
  let timer = 0;
  let turn = 0; // which step is being shown: an older one gives way
  let moved = null; // where the user dragged the card
  let before = null;
  let shop = null; // { target, first, repaired }: the example and its two checks
  let work = Promise.resolve();

  const closeAll = async () => {
    closeMenu();
    for (let i = 0; i < 5 && $('.dialog-overlay'); i += 1) { for (const b of [...document.querySelectorAll('.dialog .dialog-close')].reverse()) b.click(); await sleep(40); }
  };
  const standing = () => until(() => !app.state.transitioning, 'the screen change');
  const checked = async (id) => { await until(() => ctx.data?.scan.id === id && ctx.data.scan.state !== 'running', 'the check ends', 120000); };
  async function check() {
    const known = new Set(ctx.state.scans.map((s) => s.id));
    await app.startScan(targetOf(shop.target));
    const id = await until(() => ctx.data && !known.has(ctx.data.scan.id) && ctx.data.scan.id, 'the check starts');
    await checked(id);
    return id;
  }
  const h = {
    run: app.run,
    async start(card = '') {
      await closeAll(); await standing(); await app.showStartPage(); await standing();
      const el = card && await until(() => $(`#start-page [data-card="${card}"]`), 'the card');
      if (el) el.scrollIntoView({ block: 'center' }); else $('#start-page .start-scroll')?.scrollTo(0, 0);
    },
    async dialog(kind, params, ready) {
      await h.start();
      app.openDialogKind(kind, params).catch((error) => console.warn(error));
      await until(() => $(ready), kind);
    },
    async target(show = '') {
      if (!$('.target-dialog')) { await h.start(); app.openDialogKind('target', { pick: true, target: { id: 0, kind: 'web', name: L('우리 회사 홈페이지', 'Our company site'), address: 'https://www.example.com', authorized: true, options: {}, everyHours: 0 } }).catch((error) => console.warn(error)); }
      const row = await until(() => $(show ? field(show) : '.target-dialog .may'), 'the settings of the target');
      row.scrollIntoView({ block: 'nearest' });
    },
    /** The practice shop has been checked (repaired: once more), and this result is on the screen. */
    async result(module, { repaired = false } = {}) {
      await closeAll(); await standing();
      if (!shop) {
        const target = await api('sampleOpen', { id: 'web-shop', language: ctx.settings().language, discard: true });
        await loadState();
        await app.projectSwitched();
        shop = { target: target.id };
      }
      // Without rebuilding the page for the engine's news between the two.
      if (!shop.first) shop.first = await check();
      if (repaired && !shop.repaired) {
        const target = targetOf(shop.target);
        await api('saveTarget', { target: { ...target, options: { ...target.options, practiceFixed: true } } });
        await loadState();
        shop.repaired = await check();
      }
      const id = repaired ? shop.repaired : shop.first;
      if (ctx.data?.scan.id !== id) await app.openScan(id);
      await app.showModule(module); await standing();
      ctx.updateSettings({ leftOpen: true, rightOpen: true, rightTab: 'details' });
      await sleep(120);
    },
    async screen(module) { await h.result('dashboard'); await app.showModule(module); await sleep(150); },
    async finding(rule, scroll) {
      await h.result('results');
      const f = ctx.data.findings.find((x) => x.rule === rule);
      ctx.openFinding(f.id);
      await until(() => $('#side-pane .d-part'), 'the details');
      await sleep(150);
      if (scroll) $(part(scroll))?.scrollIntoView({ block: 'center' }); else $('#side-pane .details')?.scrollTo?.(0, 0);
    },
    async standard() { await h.result('compliance'); if (!$('.standard-row[data-standard="kisa-web"][aria-selected="true"]')) (await until(() => $('.standard-row[data-standard="kisa-web"]'), 'the standard')).click(); await until(() => $('.control .state-fail'), 'its requirements'); },
  };

  /** The card goes where it hides the least of what it speaks of. */
  function place(card, r) {
    const [w, height, W, H] = [card.offsetWidth, card.offsetHeight, innerWidth, innerHeight];
    const spots = [[W - w - 18, H - height - 34], [18, H - height - 34], [W - w - 18, 84], [18, 84]];
    const hidden = ([x, y]) => (r ? Math.max(0, Math.min(x + w, r.right) - Math.max(x, r.left)) * Math.max(0, Math.min(y + height, r.bottom) - Math.max(y, r.top)) : 0);
    const best = spots.reduce((a, b) => (hidden(b) < hidden(a) ? b : a));
    const [x, y] = moved ?? best;
    card.style.left = `${Math.max(0, Math.min(x, W - w))}px`;
    card.style.top = `${Math.max(0, Math.min(y, H - height))}px`;
  }
  function draw() {
    if (!layer) return;
    const step = STEPS[index];
    const mine = STEPS.filter((x) => x.chapter === step.chapter);
    const el = busy ? null : [...document.querySelectorAll(step.target)].find((x) => x.getClientRects().length);
    let r = null;
    if (el) {
      // A little around it, always inside the window.
      const b = el.getBoundingClientRect();
      const into = (v, max) => Math.min(Math.max(v, 4), max - 4);
      r = { left: into(b.left - 4, innerWidth), top: into(b.top - 4, innerHeight), right: into(b.right + 4, innerWidth), bottom: into(b.bottom + 4, innerHeight) };
    }
    const last = index === STEPS.length - 1;
    const button = (id, glyph, name, more = '') => `<button type="button" class="icon-button ${more.includes('active') ? 'active' : ''}" data-tour="${id}" title="${e(name)}" aria-label="${e(name)}" ${more.includes('off') ? 'disabled' : ''}>${icon(glyph)}</button>`;
    layer.innerHTML = `${r ? `<div class="tour-outline" style="left:${r.left}px;top:${r.top}px;width:${Math.max(12, r.right - r.left)}px;height:${Math.max(12, r.bottom - r.top)}px"></div>` : ''}
      <section class="tour-card" role="dialog" aria-label="${L('튜토리얼', 'Tutorial')}">
        <div class="tour-head" data-tour-drag title="${L('끌어서 옮기기', 'Drag to move')}">${icon('tutorial')}<b>${L('튜토리얼', 'Tutorial')}</b><span class="tour-chapter">${e(CHAPTERS.find(([id]) => id === step.chapter)[1]())} · ${mine.indexOf(step) + 1}/${mine.length}</span><span class="grow"></span>${button('stop', 'close', L('튜토리얼 끝내기 (Esc)', 'End the tutorial (Esc)'))}</div>
        <div class="tour-progress"><i style="width:${((index + 1) / STEPS.length) * 100}%"></i></div>
        <h3>${e(step.title())}</h3><p aria-live="polite">${e(step.text())}</p>
        <div class="tour-foot"><select data-tour-chapter aria-label="${L('장 고르기', 'Choose a chapter')}">${CHAPTERS.map(([id, name]) => `<option value="${id}" ${id === step.chapter ? 'selected' : ''}>${e(name())}</option>`).join('')}</select>
          <span class="tour-count">${index + 1} / ${STEPS.length}</span>${busy ? icon('sync', 'icon spin') : ''}<span class="grow"></span>
          ${button('prev', 'stepBack', L('이전 (←)', 'Previous (←)'), index ? '' : 'off')}${button('play', playing ? 'pause' : 'play', playing ? L('자동 재생 멈추기', 'Stop playing') : L('자동 재생', 'Play by itself'), playing ? 'active' : '')}
          <button type="button" class="button primary small" data-tour="next" ${busy ? 'disabled' : ''}><span>${last ? L('마치기', 'Finish') : L('다음', 'Next')}</span>${icon(last ? 'check' : 'stepForward')}</button></div>
      </section>`;
    place(layer.querySelector('.tour-card'), r);
  }

  /** Shows a step; one asked for while another is still being made waits for it, and only the last one asked for is made. */
  function go(n) {
    clearTimeout(timer);
    index = Math.max(0, Math.min(STEPS.length - 1, n));
    const mine = ++turn;
    busy = true;
    draw();
    work = work.then(async () => {
      if (mine !== turn || !active) return;
      const step = STEPS[index];
      let bad = null;
      try { await step.run(h); await sleep(250); } catch (error) { bad = error; console.error('tutorial', step.id, error); }
      if (mine !== turn || !active) return;
      busy = false;
      draw();
      if (bad) app.notify('error', ctx.errorText(bad).split('\n')[0]);
      if (playing) { if (index < STEPS.length - 1) timer = setTimeout(() => go(index + 1), 3500 + step.text().length * 55); else { playing = false; draw(); } }
    });
    return work;
  }

  // The page behind the card takes no presses, and the keys belong to the card.
  const onKey = (event) => {
    // The list of chapters is open: its own keys.
    if (menuOpen()) return;
    const inCard = event.target instanceof Element && event.target.closest('.tour-card');
    const does = { Escape: () => stop(), ArrowRight: () => next(), ArrowLeft: () => go(index - 1), PageDown: () => next(), PageUp: () => go(index - 1) }[event.key];
    if (inCard && ['Tab', 'Enter', ' '].includes(event.key)) return;
    if (inCard && event.target.closest('[aria-haspopup]') && event.key === 'ArrowDown') return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (does) does(); else if (event.key === 'Enter') next();
  };
  const next = () => { if (busy) return undefined; return index < STEPS.length - 1 ? go(index + 1) : stop(); };
  const onResize = () => draw();

  async function start({ at = 0 } = {}) {
    if (active) return go(at);
    if (ending) await ending;
    // Refused while a check is running: it would lose its project.
    await api('projectAside', {});
    active = true; playing = false; moved = null; shop = null;
    before = { settings: { ...app.state.settings }, start: app.state.showStart, scan: ctx.data?.scan.id ?? 0, undo: app.state.undo, redo: app.state.redo };
    inPage(true);
    layer = document.createElement('div');
    layer.id = 'tutorial-layer';
    layer.className = 'active';
    document.body.append(layer);
    layer.addEventListener('click', (event) => {
      const id = event.target.closest('[data-tour]')?.dataset.tour;
      if (id === 'next') next(); else if (id === 'prev') go(index - 1); else if (id === 'stop') stop();
      else if (id === 'play') { playing = !playing; clearTimeout(timer); if (playing && !busy) go(index < STEPS.length - 1 ? index + 1 : 0); else draw(); }
    });
    layer.addEventListener('change', (event) => { if (event.target.matches('[data-tour-chapter]')) go(STEPS.findIndex((x) => x.chapter === event.target.value)); });
    layer.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !event.target.closest('[data-tour-drag]') || event.target.closest('button')) return;
      const card = layer.querySelector('.tour-card');
      const b = card.getBoundingClientRect();
      const move = (ev) => { moved = [b.left + ev.clientX - event.clientX, b.top + ev.clientY - event.clientY]; place(card, null); };
      const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); };
      addEventListener('pointermove', move); addEventListener('pointerup', up);
    });
    addEventListener('keydown', onKey, true);
    addEventListener('resize', onResize);
    ctx.updateSettings({ transition: 'none' }, { quiet: true });
    return go(at);
  }

  /** Ends it and brings back what was there. */
  function stop() {
    if (!active) return ending ?? Promise.resolve();
    active = false; playing = false; turn += 1;
    clearTimeout(timer);
    layer.querySelector('.tour-card')?.setAttribute('inert', '');
    ending = (async () => {
      try {
        // A step being made is let finish; a check under way is stopped with it.
        await api('cancel', {}).catch(() => {});
        await work;
        await closeAll();
        await loadState();
        await until(() => { if (ctx.state.scans.some((s) => s.state === 'running')) { loadState(); return false; } return true; }, 'the check stops');
        await api('projectBack', {});
        // Which project: only now are the settings those of before, with the screen that was open.
        if (before.start) await app.showStartPage(); else await app.showMain();
        await standing();
        const { showTutorial } = app.state.settings;
        app.updateSettings({ ...before.settings, showTutorial });
        await loadState();
        await app.projectSwitched();
        app.state.undo = before.undo; app.state.redo = before.redo;
        if (before.scan && ctx.state.scans.some((s) => s.id === before.scan)) { if (before.start) await loadScan(before.scan); else await app.openScan(before.scan); }
        app.notify('success', L('튜토리얼을 마쳤습니다. 프로젝트와 설정은 원래대로 돌려 놓았습니다.', 'The tutorial has ended. Your project and settings are as they were.'));
      } finally {
        inPage(false);
        removeEventListener('keydown', onKey, true);
        removeEventListener('resize', onResize);
        layer.remove(); layer = null; ending = null;
      }
    })();
    return ending;
  }
  return { start, stop, go, steps: () => STEPS.map((x) => x.id), state: () => ({ active, index, busy, playing, id: STEPS[index].id, ending: Boolean(ending) }) };
}
