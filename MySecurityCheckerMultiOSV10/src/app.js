// The main window: title and menus, the icon toolbar with the search box and the AI choice, the rail of
// screens (overview, findings, standards, assets, rules, vulnerability data), the targets on the left,
// the start page and the status bar; the commands behind them, the engine's news, and Undo.
import { api, onNews, errorText } from './core.js';
import { ctx, loadState, loadScan, attempt, targetOf, scanOf, scansOf, aiInUse } from './context.js';
import { setLanguage, getLanguage, t, L } from './i18n.js';
import { icon, missingIcons } from './icons.js';
import { switchFlag } from './flags.js';
import { applyFont, applyTheme, resolveTheme, nextThemeId } from './themes.js';
import { loadSettings, storeSettings, ANIMATIONS, MODULES, PANEL_MIN } from './domain/settings.js';
import { alertDialog, confirmDialog, dialogOpen, formDialog } from './ui/dialog.js';
import { escapeHtml as e, keyLabel } from './ui/dom.js';
import { showMenu, menuKey, menuOpen } from './ui/menu.js';
import { showThemePicker, closeThemePicker } from './ui/themepicker.js';
import { startPageHtml } from './ui/startpage.js';
import { createTutorial } from './ui/tutorial.js';
import { closeWindows, useWindows } from './ui/winbridge.js';
import { startBoard } from './ui/startboard.js';
import { AnimatedBackground } from './ui/background.js';
import { play, playPreview, transitionRunning } from './ui/transition.js';
import { openDialogKind } from './dialogs/open.js';
import { closed, count } from './format.js';
import { fetching, createAssetsView, createDataView, createRulesView } from './sec/lists.js';
import { createDashboardView } from './sec/dashboard.js';
import { createResultsView } from './sec/results.js';
import { createComplianceView } from './sec/compliance.js';
import { createTrendView } from './sec/trend.js';
import { tellUpdate, updateNow } from './sec/updates.js';
import { chooseTarget, chosenTarget, forgetTargets, draw as drawLeft, drawProgress as drawLeftProgress, leftHtml, mountLeft } from './sec/left.js';
import { ask } from './sec/details.js';
import * as act from './sec/actions.js';
import * as proj from './sec/project.js';
import { drawProgress, mountPanels, panelHtml, refreshPanels, rightShown, selectionChanged as panelSelection, showRight, toggleRight, note as logNote, layout as layoutPanels, searchPanel } from './sidepanels.js';
import { installContextMenus } from './contextmenus.js';
import { showHeads } from './ui/columns.js';
import * as native from './platform/native.js';

const VERSION = globalThis.__MYSECCHECK_BUILD__?.version ?? '1.0.0';
const appIconUrl = 'assets/icon-256.png';
const root = document.querySelector('#app');
const store = globalThis.localStorage;
const { desktop } = native;
const prefersDark = () => Boolean(globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches);
// Every start shows the side panels at their smallest width; a width dragged later is good until the end.
const state = { settings: { ...loadSettings(store), leftWidth: PANEL_MIN, rightWidth: PANEL_MIN }, showStart: true, transitioning: false, maximized: false, notice: null, undo: [], redo: [], minWidth: 0 };
const views = {};
const s = () => state.settings;
const view = () => views[s().module];
let ruleNames = {};

// ───────────────────────── settings, notices, undo

/** What the open screen shows differently: it follows also when the Settings window changes it. */
const SHOWN = ['density', 'shown', 'grouping'];
function updateSettings(patch, { quiet = false } = {}) {
  const before = state.settings;
  state.settings = loadSettings({ getItem: () => JSON.stringify({ ...before, ...patch }) });
  storeSettings(store, state.settings);
  const changed = (...keys) => keys.some((k) => k in patch && JSON.stringify(patch[k]) !== JSON.stringify(before[k]));
  if (changed('language')) { setLanguage(s().language); native.setBackendLanguage(s().language); api('saveSettings', { settings: { language: s().language } }).catch(() => {}); }
  if (changed('headAlign')) showHeads();
  if (changed('theme', 'customTheme')) applyTheme(resolveTheme(s().theme, prefersDark(), s().customTheme));
  if (changed('fontFamily', 'fontSize', 'fontWeight', 'fontStyle')) applyFont(s());
  if (changed('language')) { rebuild(); return; }
  if (changed('fontSize', 'fontFamily', 'fontWeight')) { state.minWidth = 0; updateMinimumWidth(); }
  renderChrome();
  if (state.showStart) {
    const cards = changed('startShowTransition', 'startShowBackground', 'startShowState', 'animation', 'backgroundKind', 'theme', 'customTheme', 'animationInterval', 'fontSize', 'fontFamily') || (!quiet && changed('startLayout'));
    if (cards) renderStartPage(); else syncTransitionCard();
  } else if (!quiet || changed(...SHOWN)) view()?.settingsChanged(patch);
}
/** The start page's screen change card shows the settings (they may have been changed in Settings). */
function syncTransitionCard() {
  const card = root.querySelector('#start-page [data-card="transition"]');
  if (!card) return;
  for (const chip of card.querySelectorAll('[data-start="transition"]')) { const on = chip.dataset.value === s().transition; chip.classList.toggle('active', on); chip.setAttribute('aria-checked', String(on)); }
  for (const b of card.querySelectorAll('[data-start-transition-speed]')) b.classList.toggle('active', Number(b.dataset.startTransitionSpeed) === s().transitionMs);
  const ms = card.querySelector('[data-start-transition-ms]');
  if (ms && document.activeElement !== ms) { ms.value = s().transitionMs; (ms.closest('.range-stepper') ?? ms).nextElementSibling.textContent = `${s().transitionMs} ms`; }
}

let noticeTimer = 0;
/** A line at the bottom; `action` { label, run } puts a button in it. */
function notify(kind, text, action = null, seconds = 6, { logged = true } = {}) {
  if (logged) logNote(kind, text);
  state.notice = { kind, text, action };
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { state.notice = null; renderNotice(); }, seconds * 1000);
  renderNotice();
}
function renderNotice() {
  let bar = document.querySelector('.snackbar');
  if (!state.notice) { bar?.remove(); return; }
  if (!bar) { bar = document.createElement('div'); bar.className = 'snackbar'; bar.setAttribute('role', 'status'); document.body.append(bar); bar.addEventListener('click', (event) => { const id = event.target.closest('[data-notice]')?.dataset.notice; if (id === 'action') { const { action } = state.notice; state.notice = null; renderNotice(); action.run(); } if (id === 'close') { state.notice = null; renderNotice(); } }); }
  const n = state.notice;
  bar.innerHTML = `<span class="status-notice ${n.kind}">${icon({ success: 'check', warning: 'warning', error: 'error' }[n.kind] ?? 'info')}<span>${e(n.text)}</span></span>${n.action ? `<button type="button" class="small-button" data-notice="action">${icon(n.action.icon ?? 'undo')}<span>${e(n.action.label)}</span></button>` : ''}<button type="button" class="tool-button" data-notice="close" aria-label="${L('닫기', 'Close')}">${icon('close')}</button>`;
}
const done = (step) => {
  state.undo.push(step);
  if (state.undo.length > 100) state.undo.shift();
  state.redo = [];
  notify('success', step.label, { label: L('실행 취소', 'Undo'), run: () => commands.undo.run() });
  renderToolbarState();
};
const step = (from, to, verb) => attempt(async () => {
  const x = state[from].pop();
  if (!x) return;
  await x[verb]();
  state[to].push(x);
  notify('info', `${verb === 'undo' ? L('취소', 'Undone') : L('다시 실행', 'Redone')}: ${x.label}`);
  renderToolbarState();
});
let failing = false;
async function fail(error) {
  console.warn(error);
  if (failing) return;
  failing = true;
  const [message, ...detail] = errorText(error).split('\n');
  logNote('error', message);
  try { await alertDialog({ title: L('문제가 생겼습니다', 'Something went wrong'), message, detail: detail.join('\n'), error: true }); } finally { failing = false; }
}

// ───────────────────────── the scan on the screens

/** Makes a scan the one every screen shows (0: none) and goes to the screens. */
async function openScan(id) {
  if (ctx.data?.scan.id !== id || ctx.data?.scan.state === 'running') await loadScan(id);
  if (ctx.data) chooseTarget(ctx.data.scan.targetId); else drawLeft();
  if (id && ['rules', 'data', 'trend'].includes(s().module)) { state.settings = { ...s(), module: 'dashboard' }; storeSettings(store, s()); }
  if (state.showStart) { await showMain(); return; }
  ensureView(s().module);
  view().show();
  renderChrome();
}
/** The scan and the lists again, after a judgement or news. */
async function refreshScan() {
  await loadState();
  if (ctx.data) { if (scanOf(ctx.data.scan.id)) await loadScan(ctx.data.scan.id); else ctx.data = null; }
  drawLeft();
  if (!state.showStart) view()?.draw();
  renderChrome();
}
async function openFinding(id) {
  await showModule('results');
  views.results.choose(id);
  if (rightShown()) showRight('details');
}
async function showFindings(name, ids) { await showModule('results'); views.results.limitTo(name, ids); }
async function openStandard(id) { await showModule('compliance'); views.compliance.choose(id); }
async function searchFindings(text) { await showModule('results'); setSearchText(text); }
async function askAi(what, f) { showRight('ai'); await ask(what, f); }
const loadRuleNames = async () => { ruleNames = Object.fromEntries((await api('rules', { language: getLanguage() })).map((r) => [r.id, r.title])); };

/** The drop-down of the toolbar: no AI, or one of the connections set up. */
function aiMenu() {
  const { chosen, list } = ctx.state.ai;
  const use = (id) => attempt(async () => { await api('aiUse', { id }); await reload(); const p = aiInUse(); notify('info', p ? L(`이제 ${p.name} (${p.model})을(를) 씁니다`, `Now using ${p.name} (${p.model})`) : L('이제 AI를 쓰지 않습니다', 'AI is off now')); });
  showMenu([{ label: L('AI 사용 안 함', 'No AI'), icon: 'aiOff', checked: !chosen, run: use('') }, ...(list.length ? ['sep'] : []), ...list.map((p) => ({ label: p.name === p.model || !p.model ? p.name : `${p.name} · ${p.model}`, icon: 'ai', checked: p.id === chosen, disabled: !p.model, run: use(p.id) })), 'sep', { label: L('AI 연결 설정…', 'AI connections…'), icon: 'gear', run: () => run('aiSettings') }], root.querySelector('#toolbar [data-command="aiMenu"]') ?? { left: 200, top: 80 });
}
async function askNvdKey() {
  const v = await formDialog({ title: L('NVD API 키', 'NVD API key'), icon: 'key', width: 520, note: L('비워 두고 확인을 누르면 저장한 키를 지웁니다. 키는 이 컴퓨터의 키 저장소에 암호화해 둡니다.', 'Leave it empty to remove the stored key. The key is kept encrypted in this computer’s key store.'), fields: [{ id: 'key', label: L('키', 'Key'), icon: 'key', type: 'password', value: '', autofocus: true }] });
  if (!v) return;
  await api('setKey', { name: 'nvd', value: v.key });
  await reload();
  notify('success', v.key ? L('키를 저장했습니다', 'Key stored') : L('키를 지웠습니다', 'Key removed'));
}
async function scanAll() {
  const list = ctx.state.targets;
  if (!list.length) { await act.newTarget(); return; }
  for (const x of list) if (!ctx.state.scans.some((y) => y.targetId === x.id && y.state === 'running')) await act.startScan(x);
}

// ───────────────────────── commands

const main = () => !state.showStart;
const inResults = () => main() && s().module === 'results';
const picked = () => (inResults() ? views.results?.chosen() ?? [] : []);
const some = () => picked().length > 0;
const one = () => picked().length === 1;
const ended = () => main() && Boolean(ctx.data) && ctx.data.scan.state !== 'running';
const cmd = (glyph, label, run, more = {}) => ({ icon: glyph, label, run: attempt(async (...args) => run(...args)), ...more });
const screen = (id, glyph, label, key) => cmd(glyph, label, () => showModule(id), { key, checked: () => main() && s().module === id });
const mark = (status, glyph, label, key) => cmd(glyph, label, () => act.judge(picked(), status), { key, enabled: some });
const target = () => chosenTarget() ?? ctx.state.targets[0] ?? null;

const commands = {
  home: cmd('home', () => L('시작 화면', 'Start page'), () => (!state.showStart ? showStartPage() : ctx.data ? showMain() : openLast(s().module)), { key: 'Alt+Home' }),
  newProject: cmd('fileNew', () => L('새 프로젝트…', 'New project…'), () => proj.newProject(), { key: 'Ctrl+N' }),
  openProject: cmd('folderOpen', () => L('프로젝트 열기…', 'Open a project…'), (file) => proj.openProject(typeof file === 'string' ? file : ''), { key: 'Ctrl+O' }),
  recentProjects: cmd('recent', () => L('최근 프로젝트', 'Recent projects'), () => {}, { items: () => proj.recentItems((file) => run('openProject', file)) }),
  saveProject: cmd('save', () => L('프로젝트 저장', 'Save the project'), () => proj.saveProject(), { key: 'Ctrl+S' }),
  saveProjectAs: cmd('saveAs', () => L('다른 이름으로 저장…', 'Save as…'), () => proj.saveProjectAs(), { key: 'Ctrl+Shift+S' }),
  versions: cmd('history', () => L('이전 버전…', 'Earlier versions…'), () => proj.showVersions(), { enabled: () => Boolean(proj.project().file) }),
  revertProject: cmd('revert', () => L('저장한 상태로 되돌리기…', 'Go back to the saved state…'), () => proj.revertProject(), { enabled: () => Boolean(proj.project().file) && proj.unsaved() }),
  projectSettings: cmd('docProps', () => L('프로젝트 설정…', 'Project settings…'), () => proj.editProject(), { key: 'Alt+Enter' }),
  projectRules: cmd('listCheck', () => L('쓸 규칙 고르기…', 'Choose the rules…'), () => proj.editProject('rules')),
  newTarget: cmd('targetAdd', () => L('대상 추가…', 'Add a target…'), () => act.newTarget(), { key: 'Insert' }),
  targetSettings: cmd('target', () => L('대상 설정…', 'Target settings…'), () => act.editTarget(target()), { enabled: () => Boolean(target()) }),
  scan: cmd('scan', () => L('고른 대상 검사', 'Check the chosen target'), () => (target() ? act.startScan(target()) : act.newTarget()), { key: 'F5' }),
  scanHost: cmd('desktop', () => L('이 컴퓨터 검사', 'Check this computer'), () => act.scanHost()),
  scanAll: cmd('sync', () => L('모든 대상 검사', 'Check every target'), scanAll),
  stop: cmd('stop', () => L('검사 중지', 'Stop the check'), () => act.stopScan(ctx.data?.scan.state === 'running' ? ctx.data.scan.id : 0), { key: 'Shift+F5', enabled: () => ctx.state.scans.some((x) => x.state === 'running') }),
  report: cmd('exportReport', () => L('보고서 저장…', 'Save a report…'), () => act.saveReport(ctx.data.scan), { key: 'Ctrl+E', enabled: ended }),
  print: cmd('print', () => L('인쇄…', 'Print…'), async () => { const own = view().commands?.print; if (own && (ctx.data || ['rules', 'trend'].includes(s().module))) await own(); else { const { printReport } = await import('./print.js'); await printReport(ctx.data.scan); } }, { key: 'Ctrl+P', enabled: () => (main() && s().module === 'trend' ? Boolean(views.trend?.canPrint()) : ended() || (main() && s().module === 'rules')) }),
  compare: cmd('compare', () => L('이전 검사와 비교…', 'Compare with the earlier check…'), () => act.compareScans(ctx.data.scan), { key: 'Ctrl+D', enabled: () => ended() && Boolean(act.earlier(ctx.data.scan)) }),
  deleteScan: cmd('trash', () => L('이 결과 삭제…', 'Delete this result…'), () => act.deleteScans([ctx.data.scan]), { enabled: ended }),
  exit: cmd('exit', () => L('끝내기', 'Exit'), () => requestExit(true), { key: 'Alt+F4' }),
  undo: cmd('undo', () => L('실행 취소', 'Undo'), step('undo', 'redo', 'undo'), { key: 'Ctrl+Z', enabled: () => state.undo.length > 0 }),
  redo: cmd('redo', () => L('다시 실행', 'Redo'), step('redo', 'undo', 'redo'), { key: 'Ctrl+Y', enabled: () => state.redo.length > 0 }),
  selectAll: cmd('selectAll', () => L('모두 선택', 'Select all'), () => views.results.selectAll(), { key: 'Ctrl+A', enabled: inResults }),
  search: cmd('search', () => L('찾기', 'Search'), async () => { if (searchPanel()) return; if (state.showStart) await showMain(); const box = root.querySelector('#search-input'); box.focus(); box.select(); }, { key: 'Ctrl+F' }),
  details: cmd('eye', () => L('새 창에서 자세히…', 'Details in a window…'), () => openDialogKind('finding', { id: picked()[0].id, scan: ctx.data.scan.id }), { key: 'Ctrl+I', enabled: one }),
  openCode: cmd('source', () => L('코드 열기', 'Open the code'), () => act.openCode({ finding: picked()[0].id }), { key: 'Ctrl+Shift+O', enabled: () => one() && act.hasCode(picked()[0]) }),
  markOpen: mark('open', 'dot', () => L('미확인으로', 'Mark as open'), 'Alt+1'),
  markConfirmed: mark('confirmed', 'flag', () => L('확인됨으로', 'Mark as confirmed'), 'Alt+2'),
  markFalse: mark('false', 'shieldBad', () => L('오탐으로', 'Mark as a false alarm'), 'Alt+3'),
  markAccepted: mark('accepted', 'hand', () => L('위험 수용으로', 'Accept the risk'), 'Alt+4'),
  markFixed: mark('fixed', 'check', () => L('조치 완료로', 'Mark as fixed'), 'Alt+5'),
  note: cmd('notes', () => L('상태와 메모…', 'Status and note…'), () => act.editNote(picked()), { key: 'Ctrl+M', enabled: some }),
  aiMenu: cmd('ai', () => L('사용할 AI 고르기', 'Choose the AI'), aiMenu),
  aiExplain: cmd('bulb', () => L('AI에게 설명 듣기', 'Explain with AI'), () => askAi('explain', picked()[0]), { key: 'Ctrl+Shift+E', enabled: () => one() && Boolean(aiInUse()) }),
  aiWeigh: cmd('question', () => L('AI에게 오탐인지 묻기', 'Ask AI whether it is real'), () => askAi('weigh', picked()[0]), { key: 'Ctrl+Shift+K', enabled: () => one() && Boolean(aiInUse()) }),
  aiSummary: cmd('ai', () => L('AI 요약 쓰기', 'Write an AI summary'), async () => { notify('info', L('AI가 요약을 쓰고 있습니다…', 'The AI is writing a summary…')); await act.summarize(ctx.data.scan); notify('success', L('요약을 썼습니다', 'The summary is ready')); }, { enabled: () => ended() && Boolean(aiInUse()) }),
  aiSettings: cmd('ai', () => L('AI 연결 설정…', 'AI connections…'), () => openDialogKind('settings', { tab: 'ai' })),
  dashboard: screen('dashboard', 'gauge', () => L('요약', 'Overview'), 'Ctrl+1'),
  results: screen('results', 'warning', () => L('발견 항목', 'Findings'), 'Ctrl+2'),
  compliance: screen('compliance', 'standard', () => L('규정·표준', 'Standards'), 'Ctrl+3'),
  assets: screen('assets', 'package', () => L('자산', 'Assets'), 'Ctrl+4'),
  rules: screen('rules', 'rules', () => L('점검 규칙', 'Rules'), 'Ctrl+5'),
  data: screen('data', 'database', () => L('취약점 자료', 'Vulnerability data'), 'Ctrl+6'),
  trend: screen('trend', 'trend', () => L('결함 추이', 'Trend'), 'Ctrl+7'),
  updateNow: cmd('updates', () => L('보안 자료 업데이트 확인', 'Look for new security data'), async () => { await updateNow(); renderStatus(); notify('info', L('업데이트를 확인하고 있습니다', 'Looking for updates')); }, { enabled: () => !ctx.state.updates?.busy && ctx.state.settings?.lookup !== 'off' }),
  resultsDb: cmd('dbSave', () => L('결과 DB 설정…', 'Results database…'), () => openDialogKind('settings', { tab: 'resultsdb' })),
  relay: cmd('relay', () => L('브라우저로 둘러보기…', 'Browse a site…'), () => act.browseTarget(target())),
  record: cmd('recordTraffic', () => L('네트워크 기록…', 'Record traffic…'), () => act.recordTraffic()),
  importResult: cmd('importFile', () => L('검사 결과 가져오기…', 'Import findings…'), () => act.importResult(target())),
  intel: cmd('search', () => L('위협 정보 조회…', 'Threat lookup…'), () => openDialogKind('intel', {})),
  samples: cmd('tutorial', () => L('예제', 'Examples'), async () => { await showStartPage(); root.querySelector('#start-page [data-card="samples"]')?.scrollIntoView({ block: 'start' }); }),
  nvdKey: cmd('key', () => L('NVD API 키…', 'NVD API key…'), askNvdKey),
  leftPanel: cmd('panelLeft', () => L('왼쪽 창', 'Left pane'), () => updateSettings({ leftOpen: !s().leftOpen }), { key: 'Ctrl+B', checked: () => s().leftOpen }),
  rightPanel: cmd('panelRight', () => L('오른쪽 창', 'Right panel'), toggleRight, { key: 'Ctrl+Alt+B', checked: rightShown }),
  bottomPanel: cmd('panelDown', () => L('아래 창', 'Bottom panel'), () => updateSettings({ bottomOpen: !s().bottomOpen }), { key: 'Ctrl+Alt+D', checked: () => s().bottomOpen }),
  statusBar: cmd('statusBar', () => L('상태 표시줄', 'Status bar'), () => updateSettings({ showStatusBar: !s().showStatusBar }), { checked: () => s().showStatusBar }),
  settings: cmd('gear', () => L('설정…', 'Settings…'), () => openDialogKind('settings', { tab: 'general' }), { key: 'Ctrl+,' }),
  theme: cmd('palette', () => L('다음 테마', 'Next theme'), () => updateSettings({ theme: nextThemeId(s().theme) })),
  themeMenu: cmd('chevronDown', () => t('action.themeChoose'), () => showThemePicker(root.querySelector('#toolbar [data-command="themeMenu"]'), { theme: () => s().theme, pick: (id) => updateSettings({ theme: id }), editCustom: () => openDialogKind('settings', { tab: 'custom' }) })),
  language: cmd('globe', () => (getLanguage() === 'ko' ? 'English' : '한국어'), () => updateSettings({ language: getLanguage() === 'ko' ? 'en' : 'ko' })),
  userGuide: cmd('userGuide', () => L('사용 설명서', 'User’s guide'), () => native.openGuideWindow('guide', t('action.userGuide')), { key: 'F1' }),
  tour: cmd('play', () => L('튜토리얼 시작', 'Start the tutorial'), () => tutorial.start(), { key: 'F11' }),
  welcome: cmd('bulb', () => L('튜토리얼 시작 창…', 'Tutorial window…'), async () => { await showStartPage(); await offerTutorial(); }),
  tutorial: cmd('tutorialDoc', () => L('따라 하기', 'Step by step'), () => native.openGuideWindow('tutorial', L('따라 하기', 'Step by step')), { key: 'Shift+F1' }),
  shortcuts: cmd('keyboard', () => L('바로 가기 키…', 'Keyboard shortcuts…'), () => openDialogKind('shortcuts', { groups: shortcutGroups() })),
  about: cmd('info', () => L('MySecurityChecker 정보…', 'About MySecurityChecker…'), () => openDialogKind('about')),
  signOut: cmd('logout', () => L('웹에서 로그아웃', 'Sign out of the web'), async () => { await fetch('logout', { method: 'POST', headers: { 'X-MySecurityChecker': '1' } }); location.reload(); }, { enabled: () => Boolean(globalThis.__MYSECCHECK_WEB__?.login) }),
};
const label = (id) => commands[id].label();
const tipOf = (id) => `${label(id).replace(/…$/, '')}${commands[id].key ? ` (${keyLabel(commands[id].key)})` : ''}`;
const enabled = (id) => commands[id].enabled?.() !== false;
const run = (id, ...args) => { if (commands[id] && enabled(id)) return commands[id].run(...args); return undefined; };

const MENUS = () => ({
  file: ['file', L('파일', 'File'), ['newProject', 'openProject', 'recentProjects', null, 'saveProject', 'saveProjectAs', 'versions', 'revertProject', null, 'projectSettings', null, 'report', 'print', null, ...(desktop ? ['exit'] : ['signOut'])]],
  edit: ['edit', L('편집', 'Edit'), ['undo', 'redo', null, 'selectAll', 'search', null, 'markOpen', 'markConfirmed', 'markFalse', 'markAccepted', 'markFixed', 'note']],
  view: ['eye', L('보기', 'View'), [...MODULES, null, 'openCode', 'details', null, 'leftPanel', 'rightPanel', 'bottomPanel', 'statusBar']],
  scan: ['scan', L('검사', 'Check'), ['newTarget', 'targetSettings', 'projectRules', null, 'scan', 'scanHost', 'scanAll', 'stop', null, 'compare', 'deleteScan']],
  ai: ['ai', 'AI', ['aiMenu', null, 'aiExplain', 'aiWeigh', 'aiSummary', null, 'aiSettings']],
  tools: ['gear', L('도구', 'Tools'), ['relay', 'record', 'importResult', null, 'intel', 'updateNow', 'nvdKey', 'resultsDb', null, 'theme', 'language', 'settings']],
  help: ['userGuide', L('도움말', 'Help'), ['tour', 'welcome', null, 'userGuide', 'tutorial', 'samples', 'shortcuts', null, 'about']],
});
const menuItems = (ids) => ids.map((id) => (id ? { label: label(id), icon: commands[id].icon, ...(id === 'language' ? { flag: switchFlag(getLanguage()) } : {}), key: commands[id].key ? keyLabel(commands[id].key) : '', checked: commands[id].checked?.(), disabled: !enabled(id), ...(commands[id].items ? { items: commands[id].items() } : {}), run: () => run(id) } : 'sep'));
const shortcutGroups = () => {
  const groups = Object.values(MENUS()).map(([glyph, name, ids]) => ({ name, icon: glyph, rows: ids.filter((id) => id && commands[id].key).map((id) => [commands[id].icon, label(id).replace(/…$/, ''), commands[id].key]) })).filter((g) => g.rows.length);
  groups.find((g) => g.icon === 'eye')?.rows.unshift([commands.home.icon, label('home'), commands.home.key]);
  groups.push({ name: L('발견 항목 목록', 'List of findings'), icon: 'list', rows: [['chevronDown', L('다음 / 이전', 'Next / previous'), '↑ ↓'], ['source', L('코드 열기 (코드가 없으면 자세히)', 'Open the code, or the details'), 'Enter'], ['selectAll', L('여러 개 고르기', 'Choose several'), 'Shift+↑ ↓']] });
  return groups;
};

// ───────────────────────── the shell

const GRIP_DOTS = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';
const TOOLBAR = [['newProject', 'openProject', 'saveProject'], ['newTarget', 'scan', 'stop'], ['report', 'print', 'compare'], ['undo', 'redo'], ['markConfirmed', 'markFalse', 'markAccepted', 'markFixed', 'note']];
const PANELS = ['leftPanel', 'bottomPanel', 'rightPanel'];
const TOOLBAR_RIGHT = ['themeSplit', 'language', 'settings', 'about'];
const toolButton = (id, extra = '') => `<button class="tool-button ${extra}" data-command="${id}" title="${e(tipOf(id))}" aria-label="${e(label(id))}">${id === 'language' ? switchFlag(getLanguage()) : icon(commands[id].icon)}</button>`;
/** Which AI is used, as a drop-down that keeps its width. */
function aiPickHtml() {
  const p = aiInUse();
  const words = p ? p.name || p.model : L('AI 사용 안 함', 'No AI');
  return `<button type="button" class="ai-pick ${p ? 'on' : ''}" data-command="aiMenu" aria-haspopup="true" title="${e(p ? `${label('aiMenu')}: ${p.name} · ${p.model}` : label('aiMenu'))}">${icon(p ? 'ai' : 'aiOff')}<span class="ellipsis">${e(words)}</span>${icon('chevronDown', 'icon tiny')}</button>`;
}

function renderShell() {
  closeThemePicker();
  const panels = panelHtml();
  root.innerHTML = `<nav id="menubar" role="menubar"></nav><div id="toolbar" role="toolbar" aria-label="${L('도구 모음', 'Toolbar')}"></div>
    <main id="workspace"><div id="main-view" hidden><div class="main-row"><nav id="rail" aria-label="${L('화면', 'Screens')}"></nav><div class="main-work">${leftHtml()}<div class="main-mid">${MODULES.map((m) => `<section class="module" data-module="${m}" hidden></section>`).join('')}${panels.bottom}</div>${panels.side}</div></div><footer id="statusbar" role="contentinfo"></footer></div><div id="start-page" hidden></div></main>
    <div class="resize-grip ${desktop ? '' : 'static'}" ${desktop ? 'data-resize-grip' : 'aria-hidden="true"'} title="${e(t('tip.resize'))}">${GRIP_DOTS}</div>`;
  mountLeft(root.querySelector('#left-pane'));
  mountPanels(root.querySelector('#main-view'), { views });
}
async function rebuild() {
  state.minWidth = 0;
  // The engine words the findings: they are fetched in the new language.
  if (ctx.data) await loadScan(ctx.data.scan.id).catch(fail);
  loadRuleNames().catch(() => {});
  // Only now: a screen opened while the findings were on their way would stand in the old page.
  const start = state.showStart;
  for (const m of MODULES) delete views[m];
  renderShell();
  renderToolbar();
  if (start) { root.querySelector('#start-page').hidden = false; renderChrome(); renderStartPage(); } else { root.querySelector('#main-view').hidden = false; ensureView(s().module); renderChrome(); view().show(); }
}
function ensureView(name) {
  if (!views[name]) views[name] = { dashboard: createDashboardView, results: createResultsView, compliance: createComplianceView, assets: createAssetsView, rules: createRulesView, data: createDataView, trend: createTrendView }[name](root.querySelector(`.module[data-module="${name}"]`));
  for (const m of MODULES) root.querySelector(`.module[data-module="${m}"]`).hidden = m !== name;
  return views[name];
}
async function showModule(name) {
  const same = s().module === name && !state.showStart;
  if (s().module !== name) { state.settings = { ...s(), module: name }; storeSettings(store, s()); }
  if (state.showStart) { await showMain(); return; }
  if (same) return;
  ensureView(name);
  renderToolbar();
  view().show();
  renderChrome();
}

const openCount = () => (ctx.data ? ctx.data.findings.filter((f) => !closed(f) && f.severity !== 'info').length : 0);
function renderChrome() {
  root.classList.toggle('on-start', state.showStart);
  root.classList.toggle('no-status', !s().showStatusBar);
  layoutPanels();
  renderMenubar(); renderRail(); renderToolbarState(); renderStatus();
  if (!state.showStart) refreshPanels();
  native.setWindowTitle(`${proj.unsaved() ? '● ' : ''}${proj.projectName()}${state.showStart ? '' : ` · ${ctx.data ? ctx.data.scan.name : label(s().module)}`} — MySecurityChecker`);
}
function renderMenubar() {
  const bar = root.querySelector('#menubar');
  const button = (id, glyph, name) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${e(name)}" aria-label="${e(name)}">${icon(glyph)}</button>`;
  const open = menuKey();
  bar.innerHTML = `<div class="app-brand" data-window-drag title="MySecurityChecker v${e(VERSION)}"><img class="app-brand-icon" src="${appIconUrl}" alt="" data-window-drag/><span class="app-brand-name" data-window-drag>MySecurityChecker</span><span class="app-brand-version" data-window-drag>v${e(VERSION)}</span></div>
    <button class="menubar-item menubar-home ${state.showStart ? 'current' : ''}" data-command="home" title="${e(tipOf('home'))}" aria-pressed="${state.showStart}">${icon('home')}<span>${L('홈', 'Home')}</span></button>
    ${Object.entries(MENUS()).map(([id, [glyph, name]]) => `<button class="menubar-item ${open === id ? 'open' : ''}" data-menu="${id}" role="menuitem" aria-haspopup="true" title="${e(name)}">${icon(glyph)}<span>${e(name)}</span></button>`).join('')}
    <div class="menubar-drag" data-window-drag></div>${state.showStart ? '' : `<div class="panel-toggles" role="group" aria-label="${L('창 접기와 펴기', 'Panels')}">${PANELS.map((id) => toolButton(id)).join('')}</div>`}${desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', t('window.minimize'))}${state.maximized ? button('maximize', 'winRestore', L('이전 크기로', 'Restore')) : button('maximize', 'winMaximize', t('window.maximize'))}${button('close', 'winClose', t('window.close'))}</div>` : ''}`;
}
function openMenubarMenu(name) {
  const button = root.querySelector(`[data-menu="${name}"]`);
  if (!button) return;
  const all = MENUS();
  const names = Object.keys(all);
  showMenu(menuItems(all[name][2]), button, { key: name, onClose: () => root.querySelectorAll('.menubar-item.open').forEach((el) => el.classList.remove('open')), onSide: (d) => openMenubarMenu(names[(names.indexOf(name) + d + names.length) % names.length]), onSwitch: (key) => openMenubarMenu(key) });
  root.querySelectorAll('.menubar-item.open').forEach((el) => el.classList.remove('open'));
  button.classList.add('open');
}
const PLACEHOLDERS = () => ({ dashboard: L('발견 항목 찾기', 'Search findings'), results: L('발견 항목 찾기', 'Search findings'), compliance: L('항목 찾기', 'Search requirements'), assets: L('자산 찾기', 'Search assets'), rules: L('규칙 찾기', 'Search rules'), data: L('자료 찾기', 'Search data sets'), trend: L('결함 찾기', 'Search defects') });
const toolbarHtml = (module) => `<div class="toolbar-inner"><div class="toolbar-left">${TOOLBAR.map((group) => `<div class="tool-group">${group.map((id) => toolButton(id)).join('')}</div>`).join('<span class="tool-sep" aria-hidden="true"></span>')}</div>
  <div class="toolbar-search">${icon('search')}<input type="search" id="search-input" placeholder="${PLACEHOLDERS()[module]}" aria-label="${L('찾기', 'Search')} (${keyLabel('Ctrl+F')})" spellcheck="false" autocomplete="off"/></div>
  <div class="toolbar-right tool-group">${aiPickHtml()}<span class="tool-sep" aria-hidden="true"></span>${TOOLBAR_RIGHT.map((id) => (id === 'themeSplit' ? `<span class="split-button">${toolButton('theme')}<button class="tool-button split-arrow" data-command="themeMenu" title="${e(tipOf('themeMenu'))}" aria-label="${e(label('themeMenu'))}" aria-haspopup="true">${icon('chevronDown')}</button></span>` : toolButton(id))).join('')}</div></div>`;
function renderToolbar() { root.querySelector('#toolbar').innerHTML = toolbarHtml(s().module); updateMinimumWidth(); renderToolbarState(); }
function renderToolbarState() {
  const pick = root.querySelector('#toolbar .ai-pick');
  if (pick) pick.outerHTML = aiPickHtml();
  for (const el of root.querySelectorAll('#toolbar [data-command], .panel-toggles [data-command]')) {
    const id = el.dataset.command;
    el.disabled = !enabled(id);
    const on = commands[id].checked?.();
    if (on !== undefined) { el.classList.toggle('active', Boolean(on)); el.setAttribute('aria-pressed', String(Boolean(on))); }
  }
}
/** The window can never be so narrow that toolbar buttons or menus are hidden. */
function updateMinimumWidth() {
  if (state.minWidth) return;
  requestAnimationFrame(() => {
    if (state.minWidth || !root.querySelector('#toolbar')) return;
    const probe = document.createElement('div');
    probe.className = 'toolbar-probe';
    probe.setAttribute('aria-hidden', 'true');
    probe.innerHTML = toolbarHtml(s().module).replace('id="search-input"', '');
    root.append(probe);
    const bars = probe.querySelector('.toolbar-left').scrollWidth + probe.querySelector('.toolbar-right').scrollWidth + 210;
    probe.remove();
    const menus = [...root.querySelectorAll('.app-brand, #menubar > .menubar-item, .window-controls')].reduce((sum, el) => sum + el.offsetWidth + 2, 140);
    state.minWidth = Math.ceil(Math.max(bars + 24, menus, 900));
    document.documentElement.style.setProperty('--min-width', `${state.minWidth}px`);
    native.setMinimumSize(state.minWidth, 600);
  });
}
function renderRail() {
  const rail = root.querySelector('#rail');
  const badge = { results: openCount(), data: ctx.state.updates?.open.length ?? 0 };
  const fold = s().leftOpen ? L('왼쪽 창 접기', 'Hide the left pane') : L('왼쪽 창 펴기', 'Show the left pane');
  rail.innerHTML = `<button type="button" class="rail-button panel-fold" data-command="leftPanel" title="${e(fold)} (${keyLabel('Ctrl+B')})" aria-label="${e(fold)}" aria-expanded="${s().leftOpen}">${icon('panelLeft')}</button><span class="rail-line"></span>` + MODULES.map((id) => `<button type="button" class="rail-button ${s().module === id ? 'active' : ''}" data-command="${id}" title="${e(tipOf(id))}" aria-label="${e(label(id))}" aria-pressed="${s().module === id}">${icon(commands[id].icon)}${badge[id] ? `<b>${badge[id] > 999 ? '999+' : badge[id]}</b>` : ''}</button>`).join('');
}
function renderStatus() {
  const bar = root.querySelector('#statusbar');
  if (!bar) return;
  const running = ctx.state.scans.filter((x) => x.state === 'running').length;
  const lookup = ctx.state.settings?.lookup ?? 'online';
  const words = { online: L('온라인 조회', 'Online lookup'), offline: L('오프라인 자료', 'Offline data'), off: L('취약점 조회 안 함', 'No lookup') }[lookup];
  const p = aiInUse();
  const open = proj.project();
  bar.innerHTML = `<button class="status-item status-project ${open.dirty ? 'modified' : ''}" data-command="projectSettings" title="${e(open.file || L('아직 파일로 저장하지 않았습니다', 'Not saved to a file yet'))}">${icon('project')}<span class="ellipsis">${e(proj.projectName())}${open.dirty ? ` · ${L('저장 안 됨', 'unsaved')}` : ''}</span></button><span class="status-item">${icon(commands[s().module].icon)}<span>${e(view()?.status() ?? '')}</span></span><span class="grow"></span>
    ${running ? `<span class="status-item modified">${icon('sync', 'icon spin')}<span>${L(`검사 ${running}개 진행 중`, `${running} check(s) running`)}</span></span>` : ''}
    <button class="status-item" data-command="data" title="${e(tipOf('data'))}">${icon({ online: 'online', offline: 'database', off: 'offline' }[lookup])}<span>${e(words)}${ctx.state.updates?.busy ? ` · ${L('업데이트 확인 중', 'updating')}` : ''}</span></button>
    <button class="status-item" data-command="aiSettings" title="${e(tipOf('aiSettings'))}">${icon(p ? 'ai' : 'aiOff')}<span>${e(p ? p.model : L('AI 사용 안 함', 'No AI'))}</span></button><span class="status-grip-space"></span>`;
}

// ───────────────────────── the start page and the 3D change

let startBackground = null; let startCards = null; let rotateTimer = 0;
const appApi = { get state() { return ctx.state; }, settings: () => state.settings, version: () => VERSION };
function renderStartPage() {
  const host = root.querySelector('#start-page');
  const top = host.querySelector('.start-scroll')?.scrollTop ?? 0;
  startCards?.destroy();
  host.innerHTML = startPageHtml(appApi);
  startCards = startBoard(host.querySelector('.start-board'), { saved: s().startLayout, reduced: Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches), onSave: (layout) => { state.settings.startLayout = layout; storeSettings(store, state.settings); } });
  host.querySelector('.start-scroll').scrollTop = top;
  startBackground?.destroy();
  startBackground = null;
  if (s().startShowBackground !== false) {
    startBackground = new AnimatedBackground(host.querySelector('.start-bg'), { colors: () => { const th = resolveTheme(s().theme, prefersDark(), s().customTheme); return { bg: th.colors.bg, accent: th.colors.accent, text: th.colors.text, dark: th.dark, danger: '#e5484d' }; }, speed: () => s().animationSpeed / 100, kind: s().animation, vivid: true });
    if (s().backgroundKind === 'animated') startBackground.start(); else startBackground.draw();
  }
  clearTimeout(rotateTimer);
  if (s().animationInterval && s().backgroundKind === 'animated') rotateTimer = setTimeout(() => { if (startBackground) updateSettings({ animation: s().animationRandom ? ANIMATIONS[Math.floor(Math.random() * ANIMATIONS.length)] : ANIMATIONS[(ANIMATIONS.indexOf(s().animation) + 1) % ANIMATIONS.length] }, { quiet: true }); }, s().animationInterval * 1000);
}
function stopStartPage() { startBackground?.destroy(); startBackground = null; startCards?.destroy(); startCards = null; clearTimeout(rotateTimer); root.querySelector('#start-page').innerHTML = ''; }
const transitionOptions = (back = false) => ({ kind: s().transition, duration: s().transitionMs, ease: s().transitionEase, depth: s().transitionDepth, back });
async function showMain() {
  if (!state.showStart || state.transitioning) return;
  const start = root.querySelector('#start-page'); const main = root.querySelector('#main-view');
  state.showStart = false; state.transitioning = true;
  withdrawOffer();
  main.hidden = false;
  ensureView(s().module);
  renderToolbar(); renderChrome();
  view().show();
  try { await play(root.querySelector('#workspace'), start, main, transitionOptions()); } finally { state.transitioning = false; }
  start.hidden = true;
  stopStartPage();
}
async function showStartPage() {
  if (state.showStart || state.transitioning) return;
  const start = root.querySelector('#start-page'); const main = root.querySelector('#main-view');
  state.showStart = true; state.transitioning = true;
  start.hidden = false;
  renderChrome(); renderStartPage();
  try { if (s().transitionBack) await play(root.querySelector('#workspace'), main, start, transitionOptions(true)); } finally { state.transitioning = false; }
  main.hidden = true;
}
const onStartAction = attempt(async (el) => {
  const { value } = el.dataset;
  const map = { 'new-project': 'newProject', 'open-project': 'openProject', 'save-project': 'saveProject', 'project-settings': 'projectSettings', versions: 'versions', 'new-target': 'newTarget', 'scan-host': 'scanHost', 'scan-all': 'scanAll', guide: 'userGuide', tutorial: 'tutorial', tour: 'tour', shortcuts: 'shortcuts', language: 'language', settings: 'settings', about: 'about', exit: 'exit', ai: 'aiSettings', relay: 'relay', record: 'record', import: 'importResult', intel: 'intel', 'results-db': 'resultsDb', 'project-rules': 'projectRules' };
  const id = el.dataset.start;
  if (map[id]) { await run(map[id]); return; }
  if (MODULES.includes(id)) { if (!ctx.data && !['rules', 'data', 'trend'].includes(id)) await openLast(id); else await showModule(id); return; }
  if (id === 'recent-project') await proj.openProject(value);
  else if (id === 'forget-project') { await api('projectForget', { file: value }); await reload(); }
  else if (id === 'continue-project') await (ctx.data ? showMain() : openLast(s().module));
  else if (id === 'new-kind') await act.newTarget(value);
  else if (id === 'report') { if (!ctx.data) await openLast('results'); if (ctx.data) await run('report'); else notify('info', L('아직 검사 결과가 없습니다', 'There is no result yet')); }
  else if (id === 'open-scan') await openScan(Number(value));
  else if (id === 'open-target') { const last = scansOf(Number(value))[0]; chooseTarget(Number(value)); await openScan(last?.id ?? 0); } else if (id === 'scan-target') await act.startScan(targetOf(Number(value)));
  else if (id === 'open-sample') await proj.openSample(value);
  else if (id === 'edit-target') await act.editTarget(targetOf(Number(value)));
  else if (id === 'arrange') startCards?.arrange();
  else if (id === 'start-settings') await openDialogKind('settings', { tab: 'start' });
  else if (id === 'animation') updateSettings({ animation: value, backgroundKind: 'animated' }, { quiet: true });
  else if (id === 'shuffle') { const others = ANIMATIONS.filter((k) => k !== s().animation); updateSettings({ animation: others[Math.floor(Math.random() * others.length)], backgroundKind: 'animated' }, { quiet: true }); } else if (id === 'still') updateSettings({ backgroundKind: s().backgroundKind === 'animated' ? 'still' : 'animated' });
  else if (id === 'transition') { updateSettings({ transition: value }, { quiet: true }); preview(); } else if (id === 'transition-preview') preview();
});
// ───────────────────────── the tutorial

const tutorial = createTutorial({ state, showStartPage, showMain, showModule, openScan, projectSwitched, updateSettings, notify, openDialogKind, startScan: act.startScan, run: (id) => run(id) });
let offered = false; // its window is open
/** The window that offers it stands over the start page only: whoever leaves that page closes it. */
async function offerTutorial() {
  if (offered || !state.showStart || state.transitioning || dialogOpen() || tutorial.state().active) return;
  offered = true;
  let answer;
  try { answer = await openDialogKind('welcome'); } finally { offered = false; }
  if (!state.showStart) return;
  if (answer === 'tour') await run('tour'); else if (answer === 'samples') await run('samples');
}
function withdrawOffer() {
  if (!offered) return;
  if (useWindows()) closeWindows('welcome').catch((error) => console.warn(error)); else document.querySelector('.welcome-dialog .dialog-close')?.click();
}

/** A screen of results with nothing open yet shows the latest result. */
async function openLast(module) {
  state.settings = { ...s(), module }; storeSettings(store, s());
  await openScan(ctx.state.scans.find((x) => x.state === 'done')?.id ?? 0);
}
const preview = () => playPreview(root.querySelector('#start-page .transition-preview'), transitionOptions());

// ───────────────────────── the engine's news

let openProject = 0; // when the project on the screens was made: tells one from another
/** Another project, or another state of it, is open. */
async function projectSwitched() {
  openProject = proj.project().created;
  state.undo = []; state.redo = []; ctx.data = null;
  if (!state.showStart) await loadScan(ctx.state.scans.find((x) => x.state === 'done')?.id ?? 0);
  forgetTargets(ctx.data?.scan.targetId ?? 0);
  // The numbers of scans begin again in every project: no screen may keep what it had.
  await rebuild();
}
const redrawStart = () => { if (state.showStart && !state.transitioning && !root.querySelector('#start-page .dragging')) renderStartPage(); };
async function reload() { await loadState(); drawLeft(); renderChrome(); if (!state.showStart && s().module === 'data') view()?.draw(); redrawStart(); }
let waiting = new Set(); let newsTimer = 0;
const takeChanges = attempt(async () => {
  const what = waiting;
  waiting = new Set();
  await loadState();
  // Another window of the same program (the web version) opened another project.
  if (what.has('project') && proj.project().created !== openProject) { await projectSwitched(); return; }
  if (what.has('scans') && ctx.data) { if (scanOf(ctx.data.scan.id)) await loadScan(ctx.data.scan.id); else ctx.data = null; }
  drawLeft();
  if (!state.showStart && (what.has('scans') || s().module === 'data' || (what.has('targets') && s().module === 'dashboard') || (what.has('project') && s().module === 'rules') || (what.has('resultsDb') && s().module === 'trend'))) view()?.draw();
  renderChrome();
  redrawStart();
});
async function scanEnded(n) {
  await loadState();
  if (ctx.data?.scan.id === n.scanId) { await loadScan(n.scanId); chooseTarget(ctx.data.scan.targetId); if (!state.showStart) view()?.show(); }
  drawLeft(); renderChrome(); redrawStart();
  const open = { label: L('결과 열기', 'Open the result'), icon: 'folderOpen', run: attempt(() => openScan(n.scanId)) };
  if (n.state === 'done') { const c = n.counts ?? {}; notify('success', L(`${n.name} 검사가 끝났습니다. 점수 ${n.score}, 심각 ${count(c.critical)} · 높음 ${count(c.high)} · 보통 ${count(c.medium)}`, `${n.name}: finished. Score ${n.score}, critical ${count(c.critical)} · high ${count(c.high)} · medium ${count(c.medium)}`), ctx.data?.scan.id === n.scanId && !state.showStart ? null : open, 10); } else if (n.state === 'stopped') notify('warning', L(`${n.name} 검사를 중지했습니다`, `${n.name}: stopped`), open);
  else notify('error', `${n.name}: ${errorText(n.error).split('\n')[0]}`, open, 15);
  if (!desktop && ctx.state.settings?.notify !== false && globalThis.Notification?.permission === 'granted' && document.hidden) new Notification(L('검사가 끝났습니다', 'The check has finished'), { body: n.name, icon: appIconUrl });
}
function onEngineNews(news) {
  for (const n of news) {
    if (n.type === 'changed') waiting.add(n.what);
    else if (n.type === 'progress') { const r = ctx.state.running.findIndex((x) => x.scanId === n.scanId); if (r >= 0) ctx.state.running[r] = n; else ctx.state.running.push(n); drawLeftProgress(n); drawProgress(n); } else if (n.type === 'started') { waiting.add('started'); logNote('info', L(`${n.name} 검사 시작`, `${n.name}: check started`)); } else if (n.type === 'finished') scanEnded(n).catch(fail);
    else if (n.type === 'files') {
      if (n.error) notify('error', L(`"${n.name}"을(를) 감시할 수 없습니다: ${n.error}`, `“${n.name}” cannot be watched: ${n.error}`), null, 15);
      else { const what = n.list.map((f) => f.file).slice(0, 2).join(', '); notify('warning', L(`${n.name}: 파일 ${n.count}개가 바뀌었습니다 (${what}${n.count > 2 ? ' …' : ''})`, `${n.name}: ${n.count} file(s) changed (${what}${n.count > 2 ? ' …' : ''})`), { label: L('보기', 'Show'), icon: 'liveWatch', run: attempt(() => act.showChanged(n.targetId)) }, 15); }
    } else if (n.type === 'warning') notify('warning', errorText(n.text));
    else if (n.type === 'updating') { if (ctx.state.updates && !ctx.state.updates.busy) { ctx.state.updates.busy = true; waiting.add('updates'); } } else if (n.type === 'updated') { waiting.add('updates'); tellUpdate(n); if (!desktop && n.targets.length && ctx.state.settings?.notify !== false && globalThis.Notification?.permission === 'granted' && document.hidden) new Notification(L('새로 알려진 취약점', 'Newly known vulnerabilities'), { body: n.targets.map((x) => x.name).join(', '), icon: appIconUrl }); }
    else if (n.type === 'set') { fetching.delete(n.ecosystem); if (n.error) notify('error', `${n.ecosystem}: ${errorText(n.error).split('\n')[0]}`); else notify('success', L(`${n.ecosystem} 취약점 ${count(n.entries)}개를 받았습니다`, `${n.ecosystem}: ${count(n.entries)} entries downloaded`)); waiting.add('sets'); }
  }
  if (waiting.size) { clearTimeout(newsTimer); newsTimer = setTimeout(takeChanges, 90); }
}

// ───────────────────────── the mouse, the keys, closing

let searchTimer = 0;
const setSearch = (text) => view()?.setSearch?.(text);
function setSearchText(text) { const box = root.querySelector('#search-input'); if (box) box.value = text; setSearch(text); }

function keyOf(event) {
  const parts = [];
  if (event.ctrlKey || event.metaKey) parts.push('Ctrl');
  if (event.shiftKey) parts.push('Shift');
  if (event.altKey) parts.push('Alt');
  let key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if ((event.ctrlKey || event.altKey) && /^(Digit|Key)/.test(event.code ?? '')) key = event.code.replace(/^(Digit|Key)/, '');
  key = { Equal: '=', NumpadAdd: '=', Minus: '-', NumpadSubtract: '-', Comma: ',' }[event.code] ?? key;
  if (event.shiftKey && ['Ctrl', 'Alt'].includes(key)) key = '';
  parts.push(key);
  return parts.join('+');
}
function onKey(event) {
  if (event.isComposing || event.defaultPrevented || dialogOpen() || menuOpen()) return;
  const typing = event.target.closest?.('input:not([type="checkbox"]), textarea, select, [contenteditable="true"]');
  const key = keyOf(event);
  if (event.target.id === 'search-input') {
    if (event.key === 'Escape') { event.preventDefault(); setSearchText(''); event.target.blur(); view()?.el.querySelector('[tabindex="0"]')?.focus(); return; }
    if (event.key === 'Enter' || event.key === 'ArrowDown') { event.preventDefault(); clearTimeout(searchTimer); setSearch(event.target.value); view()?.el.querySelector('.list-scroll')?.focus(); return; }
  }
  if (typing && !/^(F\d+|Shift\+F|Ctrl\+Alt\+|Ctrl\+[1-7]$)/.test(key) && !['Ctrl+F', 'Ctrl+N', 'Ctrl+O', 'Ctrl+P', 'Ctrl+S', 'Ctrl+Shift+S', 'Ctrl+E', 'Ctrl+,'].includes(key)) return;
  const alias = { 'Ctrl+Shift+Z': 'Ctrl+Y', F3: 'Ctrl+F' }[key] ?? key;
  const hit = Object.entries(commands).find(([, c]) => c.key === alias);
  if (!hit || hit[0] === 'exit') return;
  // Text chosen with the mouse is copied and selected as text.
  event.preventDefault();
  run(hit[0]);
}
/** The code windows that are open: label → { name, dirty }. */
const codeWindows = new Map();
async function requestExit(all = false) {
  await tutorial.stop();
  if (!all && desktop && s().closeToTray) { await native.hideMain(); return; }
  const edited = [...codeWindows].filter(([, w]) => w.dirty);
  if (edited.length && await confirmDialog({ title: L('끝내기', 'Exit'), icon: 'exit', message: L('코드 창에 저장하지 않은 수정이 있습니다. 버리고 끝낼까요?', 'A code window has changes that are not saved. Throw them away and exit?'), detail: edited.map(([, w]) => w.name).join('\n'), yes: L('버리고 끝내기', 'Throw away and exit'), danger: true }) !== 'yes') { await native.openCodeWindow(edited[0][0], '', {}); return; }
  const n = ctx.state.scans.filter((x) => x.state === 'running').length;
  if (desktop && n && await confirmDialog({ title: L('끝내기', 'Exit'), message: L(`검사 ${n}개가 진행 중입니다. 끝낼까요?`, `${n} check(s) are still running. Exit anyway?`), detail: L('진행 중인 검사는 중단됩니다.', 'They are stopped.'), yes: L('끝내기', 'Exit'), danger: true, icon: 'exit' }) !== 'yes') return;
  // Nothing is lost by leaving: the work is there again at the next start.
  if (desktop && proj.unsaved()) {
    const a = await confirmDialog({ title: L('끝내기', 'Exit'), icon: 'save', message: L(`"${proj.projectName()}"을(를) 저장하고 끝낼까요?`, `Save “${proj.projectName()}” before you leave?`), detail: L('저장하지 않아도 다음에 켤 때 지금 상태로 이어집니다. 프로젝트 파일에만 반영되지 않습니다.', 'Without saving, the program opens in this state again next time; only the project file stays as it was.'), yes: L('저장하고 끝내기', 'Save and exit'), extra: { label: L('그냥 끝내기', 'Exit without saving'), icon: 'exit' } });
    if (a === 'yes') { try { if (!await proj.saveProject()) return; } catch (error) { await fail(error); return; } } else if (a !== 'extra') return;
  }
  await native.quitApp();
}

function wireEvents() {
  root.addEventListener('click', (event) => {
    const win = event.target.closest('[data-window]')?.dataset.window;
    if (win === 'close') { requestExit(); return; }
    if (win) { native.windowCommand(win); return; }
    const command = event.target.closest('[data-command]')?.dataset.command;
    if (command) { run(command); return; }
    const start = event.target.closest('button[data-start]');
    if (start) onStartAction(start);
    const speed = event.target.closest('[data-start-transition-speed]');
    if (speed) { updateSettings({ transitionMs: Number(speed.dataset.startTransitionSpeed) }, { quiet: true }); preview(); }
  });
  root.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const menu = event.target.closest('[data-menu]')?.dataset.menu;
    if (menu) { event.preventDefault(); openMenubarMenu(menu); return; }
    if (!desktop) return;
    if (event.target.closest('[data-window-drag]') && !event.target.closest('button')) native.windowDrag();
    else if (event.target.closest('[data-resize-grip]')) { event.preventDefault(); native.windowDrag('SouthEast'); }
  });
  root.addEventListener('pointerover', (event) => { const name = event.target.closest?.('[data-menu]')?.dataset.menu; if (name && menuOpen() && menuKey() && menuKey() !== name && MENUS()[menuKey()]) openMenubarMenu(name); });
  root.addEventListener('dblclick', (event) => { if (desktop && event.target.closest('[data-window-drag]')) native.windowCommand('maximize'); });
  root.addEventListener('input', (event) => {
    const el = event.target;
    if (el.id === 'search-input') { clearTimeout(searchTimer); searchTimer = setTimeout(() => setSearch(el.value), 280); return; }
    const d = el.dataset ?? {};
    const show = (text) => { (el.closest('.range-stepper') ?? el).nextElementSibling.textContent = text; };
    if ('startSpeed' in d) { show(`${el.value}%`); updateSettings({ animationSpeed: Number(el.value) }, { quiet: true }); }
    if ('startOpacity' in d) { show(`${el.value}%`); root.querySelector('.start-inner').style.setProperty('--start-card-alpha', `${el.value}%`); updateSettings({ startCardOpacity: Number(el.value) }, { quiet: true }); }
    if ('startTransitionMs' in d) { show(`${el.value} ms`); updateSettings({ transitionMs: Number(el.value) }, { quiet: true }); }
  });
  root.addEventListener('change', (event) => {
    const d = event.target.dataset ?? {}; const el = event.target;
    if ('startToggle' in d) updateSettings({ showStartPage: el.checked }, { quiet: true });
    if ('startRandom' in d) updateSettings({ animationRandom: el.checked }, { quiet: true });
    if ('startInterval' in d) updateSettings({ animationInterval: Number(el.value) }, { quiet: true });
    if ('startEase' in d) { updateSettings({ transitionEase: el.value }, { quiet: true }); preview(); }
    if ('startDepth' in d) { updateSettings({ transitionDepth: el.value }, { quiet: true }); preview(); }
    if ('startTransitionBack' in d) updateSettings({ transitionBack: el.checked }, { quiet: true });
    if ('startTransitionMs' in d) preview();
  });
  document.addEventListener('keydown', onKey);
  document.addEventListener('contextmenu', (event) => { if (!event.target.closest('input, textarea, [contenteditable="true"]')) event.preventDefault(); });
  installContextMenus({ items: menuItems, module: () => s().module, showStart: () => state.showStart, settings: s, start: onStartAction });
  document.addEventListener('dragover', (event) => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); });
  document.addEventListener('drop', (event) => event.preventDefault());
  globalThis.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => { if (s().theme === 'system') { applyTheme(resolveTheme('system', prefersDark())); renderChrome(); } });
  globalThis.addEventListener('resize', () => { if (!desktop) return; clearTimeout(wireEvents.timer); wireEvents.timer = setTimeout(async () => { const m = await native.isMaximized(); if (m !== state.maximized) { state.maximized = m; renderMenubar(); renderToolbarState(); } }, 120); });
}

/** What the program was started with: a project is opened, a folder becomes a target of the source check. */
const openArgs = attempt(async (args) => { if (args?.length) { withdrawOffer(); await tutorial.stop(); } for (const x of args ?? []) if (/\.msec$/i.test(x)) await proj.openProject(x); else await act.newTarget('source', { address: x }); });

async function boot() {
  Object.assign(ctx, {
    projectSwitched,
    settings: () => state.settings, updateSettings, notify, fail, done, run, reload, openScan, openFinding, openStandard, showFindings, searchFindings, refreshScan, chooseTarget, askAi,
    ruleTitle: (id) => ruleNames[id] ?? id,
    selectionChanged: () => { renderToolbarState(); renderStatus(); panelSelection(); },
    clearSearch: () => { const box = root.querySelector('#search-input'); if (box) box.value = ''; },
  });
  showHeads();
  setLanguage(s().language);
  native.setBackendLanguage(s().language);
  await loadState().catch((error) => { console.warn(error); state.bootError = error; });
  // The page was loaded anew in the middle of the tutorial.
  if (ctx.state.aside) await bringBack().then(loadState).catch((error) => { state.bootError ??= error; });
  openProject = proj.project().created;
  if (ctx.state.settings?.language !== s().language) api('saveSettings', { settings: { language: s().language } }).catch(() => {});
  loadRuleNames().catch(() => {});
  if (!s().showStartPage) await loadScan(ctx.state.scans.find((x) => x.state === 'done')?.id ?? 0).catch(() => {});
  renderShell();
  wireEvents();
  onNews(onEngineNews);
  if (desktop) {
    state.maximized = await native.isMaximized();
    native.onCloseRequested(() => requestExit().then(() => false));
    const codeState = ({ label, name, dirty }) => { if (name) codeWindows.set(label, { name, dirty }); else codeWindows.delete(label); };
    const allowed = { updateSettings, notify, run, reload, judge: attempt(act.judge), codeState, scanTarget };
    native.listenHere('app-call', ({ method, args } = {}) => allowed[method]?.(...(args ?? [])));
    native.onOpenArgs(openArgs);
  } else if (globalThis.Notification?.permission === 'default') document.addEventListener('click', () => { if (ctx.state.scans.length) Notification.requestPermission().catch(() => {}); }, { once: true });
  const args = await native.startupFiles().catch(() => []);
  renderToolbar();
  if (s().showStartPage && !args.length) { root.querySelector('#start-page').hidden = false; renderChrome(); renderStartPage(); } else { state.showStart = false; root.querySelector('#main-view').hidden = false; ensureView(s().module); renderChrome(); view().show(); }
  requestAnimationFrame(() => native.showWindow());
  if (native.menuWindows) setTimeout(() => native.windowOrigin().then((o) => native.prepareMenuWindow(o.label)).catch(() => {}), 1200);
  await openArgs(args);
  if (state.bootError) fail(state.bootError);
  else if (proj.project().recovered && !args.length) notify('info', L(`"${proj.projectName()}"을(를) 저장하지 않은 상태 그대로 이어서 열었습니다`, `“${proj.projectName()}” is open as you left it, not saved yet`), { label: L('저장', 'Save'), icon: 'save', run: () => run('saveProject') }, 12);
  if (s().showTutorial && state.showStart && !args.length && !state.bootError && !globalThis.__MYSECCHECK_NO_WELCOME__) setTimeout(attempt(offerTutorial), 600);
  globalThis.__mysecuritycheckerBooted = true;
}

/** The page was left in the middle of the tutorial: its check has to stop before the project can come back. */
async function bringBack() {
  for (const end = performance.now() + 30000; ;) {
    await api('cancel', {});
    try { return await api('projectBack', {}); } catch (error) { if (performance.now() > end) throw error; }
    await new Promise((r) => { setTimeout(r, 150); });
  }
}

/** Asked by a code window: check the target of its file again. */
const scanTarget = attempt(async (id) => { if (state.showStart) await showMain(); await act.startScan(targetOf(id)); });

// Tests drive the app through this.
globalThis.__mysecuritychecker = { redrawChrome: () => { drawLeft(); renderChrome(); }, scanTarget, tutorial, offerTutorial, state, ctx, commands, run, views, showModule, showMain, showStartPage, updateSettings, openDialogKind, transitionRunning, api, notify, menus: MENUS, setSearchText, native, dialogOpen, missingIcons, openScan, reload };

boot().catch((error) => {
  console.error(error);
  native.showWindow();
  root.innerHTML = `<pre class="boot-error">${e(String(error?.stack ?? error))}</pre>`;
});
