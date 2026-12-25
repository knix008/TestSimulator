// Start page: shown when the app starts (if enabled) and from the Home button. A moving background
// behind a board of translucent cards that can be moved and resized: what to do (launcher tiles),
// how safe things are, the targets, the moving background and the screen change. The program card on
// top stays put. Choosing a tile turns the window over to the results (ui/transition.js).
import { projectName } from '../sec/project.js';
import { escapeHtml } from './dom.js';
import { animationIcon, icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { ANIMATION_KINDS } from './background.js';
import { ANIMATION_INTERVALS, TRANSITIONS, TRANSITION_EASES, TRANSITION_DEPTHS } from '../domain/settings.js';
import { TRANSITION_ICONS, previewHtml, speedButtonsHtml } from './transition.js';
import { switchFlag } from '../flags.js';
import { L } from '../i18n.js';
import { scansOf, runningFor } from '../context.js';
import { countsHtml, scoreHtml } from '../sec/parts.js';
import { KIND_ICONS, SEVERITIES, count, listDate, severityName, targetAddress } from '../format.js';

// The app icon, served next to index.html (assets/).
const appIcon = 'assets/icon-256.png';

const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';

/** "Every 30 s" / "Every 2 min" / "Off" for the automatic background change. */
export const intervalLabel = (seconds) => (!seconds ? t('start.never') : seconds < 60 ? t('start.everySeconds', { n: seconds }) : t('start.everyMinutes', { n: seconds / 60 }));

/** One card: its handle and title (none on a bare card), its body and its resize corner. */
function card(id, glyph, title, body, { extra = '', bare = false, classes = '', fixed = false } = {}) {
  const handle = `<button type="button" class="card-handle" data-card-handle="${id}" title="${escapeHtml(t('start.moveCard'))}" aria-label="${escapeHtml(t('start.moveCard'))}">${icon('menu')}</button>`;
  return `<section class="start-card start-card-${id} ${id} ${classes} ${bare ? 'bare' : ''}" data-card="${id}" ${title ? `aria-label="${escapeHtml(title)}"` : ''}>
    ${bare ? (fixed ? '' : `<span class="card-handle-float">${handle}</span>`) : `<h2>${handle}${icon(glyph)}<span class="start-card-title">${escapeHtml(title)}</span><span class="grow"></span>${extra}</h2>`}
    <div class="card-body">${body}</div>
    ${fixed ? '' : `<span class="card-resize" data-card-resize="${id}" title="${escapeHtml(t('start.resizeCard'))}">${GRIP}</span>`}
  </section>`;
}

const tile = (start, glyph, label, tip, { value = '', flag = '', cls = 'start-tile', extra = '' } = {}) => `<button type="button" class="${cls}" data-start="${start}" ${value ? `data-value="${escapeHtml(value)}"` : ''} title="${escapeHtml(tip)}">${flag ? `<span class="flag-slot">${flag}</span>` : extra || icon(glyph)}<b>${escapeHtml(label)}</b><small>${escapeHtml(tip)}</small></button>`;

function actionsBody(lang) {
  const items = [
    ['new-project', 'fileNew', L('새 프로젝트', 'New project'), L('이름, 규칙, 규정 고르기', 'Name, rules, standards')],
    ['open-project', 'folderOpen', L('프로젝트 열기', 'Open a project'), L('저장한 .msec 파일', 'A saved .msec file')],
    ['save-project', 'save', L('프로젝트 저장', 'Save the project'), L('대상과 결과를 파일로', 'Targets and results in a file')],
    ['project-settings', 'docProps', L('프로젝트 설정', 'Project settings'), L('적용할 규칙과 규정', 'Rules and standards to apply')],
    ['project-rules', 'listCheck', L('쓸 규칙 고르기', 'Choose the rules'), L('이 프로젝트에 적용할 것', 'What this project applies')],
    ['scan-host', 'desktop', L('이 컴퓨터 검사', 'Check this computer'), L('설정과 프로그램 점검', 'Settings and programs')],
    ['new-kind', 'tplNetwork', L('네트워크 검사', 'Check a network'), L('장비와 열린 포트', 'Devices and open ports'), { value: 'network' }],
    ['new-kind', 'globe', L('웹 사이트 검사', 'Check a web site'), L('헤더, 암호화, 노출된 파일', 'Headers, encryption, exposed files'), { value: 'web' }],
    ['new-kind', 'source', L('소스 검사', 'Check source code'), L('코드, 비밀 정보, 라이브러리', 'Code, secrets, libraries'), { value: 'source' }],
    ['new-kind', 'database', L('데이터베이스 검사', 'Check a database'), L('계정, 권한, 암호화, 기록', 'Accounts, rights, encryption, logs'), { value: 'database' }],
    ['new-kind', 'online', L('클라우드 검사', 'Check a cloud account'), L('권한, 저장소, 공개된 자원', 'Rights, storage, public resources'), { value: 'cloud' }],
    ['new-kind', 'layers', L('이미지 검사', 'Check an image'), L('컨테이너 이미지의 층마다', 'Every layer of a container image'), { value: 'image' }],
    ['versions', 'history', L('이전 버전', 'Earlier versions'), L('저장한 프로젝트의 지난 모습', 'The project as saved before')],
    ['relay', 'relay', L('브라우저로 둘러보기', 'Browse a site'), L('로그인한 화면까지 검사', 'Checks behind the sign-in')],
    ['record', 'recordTraffic', L('네트워크 기록', 'Record traffic'), L('이 컴퓨터가 주고받는 것', 'What this computer sends and gets')],
    ['import', 'importFile', L('결과 가져오기', 'Import findings'), L('모의해킹·다른 도구의 결과', 'Of tests or other tools')],
    ['intel', 'search', L('위협 정보 조회', 'Threat lookup'), L('해시, 도메인, IP 주소', 'Hash, domain, IP address')],
    ['scan-all', 'sync', L('모두 검사', 'Check all'), L('모든 대상을 지금 검사', 'Every target, now')],
    ['dashboard', 'gauge', L('검사 결과', 'Results'), L('점수와 가장 급한 일', 'The score and what is urgent')],
    ['results', 'warning', L('발견 항목', 'Findings'), L('최근 검사의 문제', 'Problems of the latest check')],
    ['compliance', 'standard', L('규정·표준', 'Standards'), L('항목별 점검 결과', 'Results by requirement')],
    ['assets', 'package', L('자산', 'Assets'), L('찾은 프로그램과 장비', 'Programs and devices found')],
    ['report', 'exportReport', L('보고서', 'Report'), L('마지막 결과를 파일로', 'The latest result as a file')],
    ['rules', 'rules', L('점검 규칙', 'Rules'), L('무엇을 어떻게 보는지', 'What is checked, and how')],
    ['data', 'database', L('취약점 자료', 'Vulnerability data'), L('온라인·오프라인 조회', 'Online and offline lookup')],
    ['trend', 'trend', L('결함 추이', 'Trend'), L('날짜별 비교와 차트', 'Dates compared, with charts')],
    ['results-db', 'dbSave', L('결과 DB', 'Results database'), L('결과를 저장할 곳', 'Where results are kept')],
    ['ai', 'ai', L('AI 연계', 'AI'), L('연결할 모델 (선택)', 'Models to connect (optional)')],
    ['guide', 'userGuide', t('action.userGuide'), L('기능별 설명을 새 창에서', 'Every feature, in its own window')],
    ['tutorial', 'tutorialDoc', L('따라 하기', 'Step by step'), L('그림이 있는 자세한 글', 'The tutorial as a text')],
    ['shortcuts', 'keyboard', t('action.shortcuts'), t('start.tipShortcuts')],
    ['language', 'globe', lang === 'ko' ? 'English' : '한국어', t('start.tipLanguage'), { flag: switchFlag(lang) }],
    ['new-target', 'targetAdd', L('대상 추가', 'Add a target'), L('종류를 골라 추가', 'Of any kind')],
    ['settings', 'gear', t('action.settings').replace('…', ''), t('start.tipSettings')],
    ['about', 'info', L('정보', 'About'), t('start.tipAbout')],
    ['exit', 'exit', L('끝내기', 'Exit'), t('start.tipExit')],
  ];
  return `<div class="start-actions">${items.map(([start, glyph, label, tip, options]) => tile(start, glyph, label, tip, options)).join('')}</div>`;
}

/** Examples to try: each opens as a project of its own and is checked at once. */
function samplesBody(state, lang) {
  const n = lang === 'en' ? 1 : 0;
  return `<p class="muted start-lead">${L('누르면 예제 프로젝트를 열고 바로 검사합니다. 예제 파일은 프로그램의 자료 폴더에만 만들며, 이 컴퓨터 밖으로 나가지 않습니다.', 'Opens an example as a project and checks it at once. Its files are made only in the program’s own data folder and never leave this computer.')}</p>
    <div class="start-samples">${(state.samples ?? []).map((x) => tile('open-sample', x.icon, x.name[n], x.about[n], { value: x.id })).join('')}</div>`;
}

/** The open project, and the ones used lately. */
function projectBody(state) {
  const p = state.project ?? {};
  const button = (start, glyph, name, tip, cls = '') => `<button type="button" class="start-btn ${cls}" data-start="${start}" title="${escapeHtml(tip)}">${icon(glyph)}<span>${escapeHtml(name)}</span></button>`;
  const recent = (state.recent ?? []).slice(0, 6).map((r) => `<div class="start-row"><button type="button" class="start-link" data-start="recent-project" data-value="${escapeHtml(r.file)}" ${r.there ? '' : 'disabled'} title="${escapeHtml(r.file)}">${icon('project')}<span class="name">${escapeHtml(r.name || r.file.split(/[\\/]/).pop())}</span><span class="path">${escapeHtml(r.there ? r.file : `${r.file} · ${L('파일 없음', 'not there')}`)}</span></button><button type="button" class="icon-button" data-start="forget-project" data-value="${escapeHtml(r.file)}" title="${L('목록에서 빼기', 'Remove from the list')}" aria-label="${L('목록에서 빼기', 'Remove from the list')}">${icon('close')}</button></div>`).join('');
  return `<div class="project-card"><div class="project-now"><div class="project-head">${icon('project')}<span class="two-lines"><b>${escapeHtml(projectName(p))}</b><small class="muted ellipsis" title="${escapeHtml(p.file ?? '')}">${escapeHtml(p.file || L('아직 파일로 저장하지 않았습니다', 'Not saved to a file yet'))}</small></span></div>
      <p class="muted">${L(`대상 ${count(state.targets.length)}개 · 검사 결과 ${count(state.scans.length)}개`, `Targets: ${count(state.targets.length)} · results: ${count(state.scans.length)}`)}${p.dirty ? ` · ${L('저장하지 않은 변경 있음', 'unsaved changes')}` : ''}</p>
      <div class="start-controls">${button('continue-project', 'folderOpen', L('계속하기', 'Continue'), L('이 프로젝트의 결과 화면으로', 'To the results of this project'))}${button('save-project', 'save', L('저장', 'Save'), L('프로젝트를 .msec 파일로 저장', 'Save the project as a .msec file'))}${button('versions', 'history', L('이전 버전', 'Earlier versions'), L('저장하기 전의 파일로 되돌리기', 'Go back to a file as it was'))}</div></div>
    <div class="project-recent"><h3 class="start-sub">${icon('recent')}<span>${L('최근 프로젝트', 'Recent projects')}</span></h3><div class="start-list">${recent || `<p class="muted start-none">${L('저장하거나 연 프로젝트가 여기에 나옵니다', 'Projects you save or open appear here')}</p>`}</div></div></div>`;
}

/** All targets together: what is open in their latest results, and the latest checks. */
function stateBody(state) {
  const latest = state.targets.map((x) => scansOf(x.id).find((s) => s.state === 'done')).filter(Boolean);
  const sum = (k) => latest.reduce((n, s) => n + (s.counts[k] ?? 0), 0);
  const tiles = `<div class="start-tiles">${SEVERITIES.slice(0, 4).map((k) => `<span class="sev-tile sev-${k}"><b>${count(sum(k))}</b><span>${escapeHtml(severityName(k))}</span></span>`).join('')}</div>`;
  const rows = state.scans.filter((s) => s.state !== 'running').slice(0, 5).map((s) => `<div class="start-row"><button class="start-link" data-start="open-scan" data-value="${s.id}" title="${escapeHtml(s.name)}">${icon(KIND_ICONS[s.kind])}<span class="name">${escapeHtml(s.name)}</span><span class="path">${escapeHtml(listDate(s.started))}</span></button>${scoreHtml(s.score)}</div>`);
  return `<h3 class="start-sub">${icon('warning')}<span>${L('남은 문제 (대상별 마지막 검사)', 'Open problems (latest checks)')}</span></h3>${tiles}<h3 class="start-sub">${icon('history')}<span>${L('최근 검사', 'Recent checks')}</span></h3><div class="start-list">${rows.join('') || `<p class="muted start-none">${L('아직 검사한 적이 없습니다', 'Nothing has been checked yet')}</p>`}</div>`;
}
/** Every target with its latest result, and what can be done with it. */
function targetsBody(state) {
  const small = (start, glyph, name, id, disabled = false) => `<button type="button" class="icon-button" data-start="${start}" data-value="${id}" title="${escapeHtml(name)}" aria-label="${escapeHtml(name)}" ${disabled ? 'disabled' : ''}>${icon(glyph)}</button>`;
  const rows = state.targets.map((x) => {
    const last = scansOf(x.id).find((s) => s.state === 'done');
    const busy = runningFor(x.id);
    return `<div class="target-line" data-target-row="${x.id}" role="listitem"><button type="button" class="target-main" data-start="open-target" data-value="${x.id}" title="${escapeHtml(L('마지막 결과 열기', 'Open the last result'))}">${icon(KIND_ICONS[x.kind])}<span class="two-lines"><b>${escapeHtml(x.name)}</b><small>${escapeHtml(targetAddress(x))}</small></span></button>
      <span class="target-counts">${busy ? `${icon('sync', 'icon spin')}<span>${L('검사 중', 'Running')}</span>` : last ? countsHtml(last.counts) || `<span class="muted">${L('발견 없음', 'Nothing found')}</span>` : `<span class="muted">${L('아직 검사 안 함', 'Not checked yet')}</span>`}</span><span class="muted target-when">${last ? escapeHtml(listDate(last.started)) : ''}</span>${last ? scoreHtml(last.score) : '<span class="score"></span>'}
      <span class="server-acts">${small('scan-target', 'scan', L('지금 검사', 'Check now'), x.id, Boolean(busy))}${small('edit-target', 'gear', L('대상 설정…', 'Target settings…'), x.id)}</span></div>`;
  }).join('');
  const button = (start, glyph, name, tip) => `<button type="button" class="start-btn" data-start="${start}" title="${escapeHtml(tip)}">${icon(glyph)}<span>${escapeHtml(name)}</span></button>`;
  return `${rows ? `<div class="target-lines" role="list">${rows}</div>` : `<p class="muted start-none">${L('검사할 대상을 추가하면 여기에 나옵니다. 이 컴퓨터부터 검사해 볼 수 있습니다.', 'Targets you add appear here. You can start with this computer.')}</p>`}
    <div class="start-controls">${button('new-target', 'targetAdd', L('대상 추가…', 'Add a target…'), L('컴퓨터, 네트워크, 웹 사이트, 소스, 데이터베이스, 클라우드, 이미지', 'A computer, network, web site, source folder, database, cloud account or image'))}${rows ? button('scan-all', 'sync', L('모두 검사', 'Check all'), L('모든 대상을 지금 검사합니다', 'Checks every target now')) : button('scan-host', 'desktop', L('이 컴퓨터 검사', 'Check this computer'), L('설정을 읽기만 합니다', 'Only reads settings'))}</div>`;
}

function backgroundBody(settings) {
  return `<div class="anim-chips bg-grid" role="radiogroup">${ANIMATION_KINDS.map((kind) => `<button class="anim-chip bg-tile ${settings.animation === kind && settings.backgroundKind === 'animated' ? 'active on' : ''}" data-start="animation" data-value="${kind}" role="radio" aria-checked="${settings.animation === kind}" title="${escapeHtml(t(`animation.${kind}`))}">${icon(animationIcon(kind))}<span>${escapeHtml(t(`animation.${kind}`))}</span></button>`).join('')}</div>
    <div class="start-controls">
      <button class="start-btn" data-start="shuffle" title="${escapeHtml(t('action.shuffleBackground'))}">${icon('dice')}<span>${escapeHtml(t('action.shuffleBackground'))}</span></button>
      <button class="start-btn" data-start="still" title="${escapeHtml(t('start.stillTip'))}">${icon(settings.backgroundKind === 'animated' ? 'pause' : 'play')}<span>${escapeHtml(t(settings.backgroundKind === 'animated' ? 'start.still' : 'start.move'))}</span></button>
      <label class="start-speed" title="${escapeHtml(t('settings.animationSpeed'))}">${icon('speed')}<span>${escapeHtml(t('settings.animationSpeed'))}</span><input type="range" min="0" max="300" step="10" value="${settings.animationSpeed}" data-start-speed /><output>${settings.animationSpeed}%</output></label>
      <label class="start-speed" title="${escapeHtml(t('start.cardOpacity'))}">${icon('opacity')}<span>${escapeHtml(t('start.cardOpacity'))}</span><input type="range" min="20" max="100" step="5" value="${settings.startCardOpacity}" data-start-opacity /><output>${settings.startCardOpacity}%</output></label>
      <label class="start-check" title="${escapeHtml(t('start.bgRandomTip'))}"><input type="checkbox" data-start-random ${settings.animationRandom ? 'checked' : ''} /><span>${escapeHtml(t('start.bgRandom'))}</span></label>
      <label class="start-interval" title="${escapeHtml(t('start.bgIntervalTip'))}">${icon('clock')}<span>${escapeHtml(t('start.bgInterval'))}</span><select data-start-interval data-icon="clock" aria-label="${escapeHtml(t('start.bgInterval'))}">${ANIMATION_INTERVALS.map((n) => `<option value="${n}" ${settings.animationInterval === n ? 'selected' : ''}>${escapeHtml(intervalLabel(n))}</option>`).join('')}</select></label>
    </div>`;
}

/** The screen change card: every kind as a chip, a preview that plays the choice, its time, ease and depth. */
export function transitionBody(settings) {
  const chips = TRANSITIONS.map((kind) => `<button type="button" class="anim-chip ${settings.transition === kind ? 'active' : ''}" data-start="transition" data-value="${kind}" role="radio" aria-checked="${settings.transition === kind}" title="${escapeHtml(t(`transition.${kind}Tip`))}">${icon(TRANSITION_ICONS[kind])}<span>${escapeHtml(t(`transition.${kind}`))}</span></button>`).join('');
  const options = (list, prefix, value) => list.map((v) => `<option value="${v}" ${v === value ? 'selected' : ''}>${escapeHtml(t(`${prefix}.${v}`))}</option>`).join('');
  return `<div class="transition-card">
      <div class="transition-side">${previewHtml({ start: t('transition.faceStart'), editor: L('검사 결과', 'Results') })}
        <button type="button" class="start-btn" data-start="transition-preview" title="${escapeHtml(t('transition.previewTip'))}">${icon('play')}<span>${escapeHtml(t('transition.preview'))}</span></button></div>
      <div class="transition-main"><div class="transition-chips" role="radiogroup" aria-label="${escapeHtml(t('settings.transition'))}">${chips}</div>
        <div class="transition-controls">
          <span class="speed-row" title="${escapeHtml(t('settings.transitionSpeedTip'))}">${icon('speed')}<span>${escapeHtml(t('settings.transitionSpeed'))}</span>${speedButtonsHtml(settings.transitionMs, 'data-start-transition-speed', t, escapeHtml)}</span>
          <label title="${escapeHtml(t('settings.transitionMs'))}">${icon('clock')}<span>${escapeHtml(t('settings.transitionMs'))}</span><input type="range" min="200" max="2000" step="50" value="${settings.transitionMs}" data-start-transition-ms /><output>${settings.transitionMs} ms</output></label>
          <label title="${escapeHtml(t('settings.transitionEaseTip'))}">${icon('routeCurved')}<span>${escapeHtml(t('settings.transitionEase'))}</span><select data-start-ease data-icon="routeCurved" aria-label="${escapeHtml(t('settings.transitionEase'))}">${options(TRANSITION_EASES, 'ease', settings.transitionEase)}</select></label>
          <label title="${escapeHtml(t('settings.transitionDepthTip'))}">${icon('layers')}<span>${escapeHtml(t('settings.transitionDepth'))}</span><select data-start-depth data-icon="layers" aria-label="${escapeHtml(t('settings.transitionDepth'))}">${options(TRANSITION_DEPTHS, 'depth', settings.transitionDepth)}</select></label>
          <label class="start-check" title="${escapeHtml(t('settings.transitionBackTip'))}"><input type="checkbox" data-start-transition-back ${settings.transitionBack ? 'checked' : ''} /><span>${escapeHtml(t('settings.transitionBack'))}</span></label>
        </div></div>
    </div>`;
}

/** app: { state (the engine's), settings(), version() } */
export function startPageHtml(app) {
  const lang = getLanguage();
  const settings = app.settings();
  const version = app.version();
  const some = app.state.scans.some((s) => s.state === 'done');
  const hero = `
    <img src="${appIcon}" alt="" class="start-icon" />
    <div class="start-hero-text">
      <h1><span>MySecurityChecker</span> <small>v${escapeHtml(version)}</small></h1>
      <p>${escapeHtml(t('start.tagline'))}</p>
    </div>
    <div class="start-hero-actions">
      <div class="start-docs" role="group" aria-label="${L('도움말', 'Help')}">
        <button class="button big doc-button" data-start="guide" title="${escapeHtml(t('action.userGuide'))}">${icon('userGuide')}<span>${escapeHtml(t('action.userGuide'))}</span></button>
        <button class="button big doc-button" data-start="tour" title="${L('튜토리얼 시작', 'Start the tutorial')} (F11)">${icon('play')}<span>${L('튜토리얼 시작', 'Start the tutorial')}</span></button>
      </div>
      <button class="button big" data-start="new-project">${icon('fileNew')}<span>${L('새 프로젝트', 'New project')}</span></button>
      <button class="button big" data-start="open-project">${icon('folderOpen')}<span>${L('열기', 'Open')}</span></button>
      ${some ? `<button class="button primary big" data-start="dashboard">${icon('gauge')}<span>${L('검사 결과', 'Results')}</span></button>` : `<button class="button primary big" data-start="new-target">${icon('targetAdd')}<span>${L('대상 추가', 'Add a target')}</span></button>`}
    </div>`;
  const cards = [
    card('project', 'project', L('프로젝트', 'Project'), projectBody(app.state)),
    card('actions', 'launcher', t('start.actions'), actionsBody(lang)),
    settings.startShowState === false ? '' : card('state', 'gauge', L('보안 상태', 'Security state'), stateBody(app.state)),
    card('samples', 'tutorial', L(`예제 ${app.state.samples?.length ?? 0}개`, `${app.state.samples?.length ?? 0} examples`), samplesBody(app.state, lang)),
    card('targets', 'target', L('검사 대상', 'Targets'), targetsBody(app.state)),
    settings.startShowBackground === false ? '' : card('background', 'sparkles', L('움직이는 배경', 'Moving background'), backgroundBody(settings)),
    settings.startShowTransition === false ? '' : card('transition', 'layers', t('start.transitionCard'), transitionBody(settings)),
  ];
  return `
    <canvas class="start-bg" aria-hidden="true"></canvas>
    <div class="start-scroll">
      <div class="start-inner" style="--start-card-alpha:${settings.startCardOpacity}%">
        <div class="start-tools">
          <label class="start-btn start-startup check-row" title="${escapeHtml(t('settings.showStartPage'))}"><input type="checkbox" data-start-toggle ${settings.showStartPage ? 'checked' : ''} /><span>${escapeHtml(t('settings.showStartPage'))}</span></label>
          <button class="start-btn" data-start="start-settings" title="${escapeHtml(t('start.tipStartSettings'))}">${icon('gear')}<span>${escapeHtml(t('start.settings'))}</span></button>
          <button class="start-btn" data-start="arrange" title="${escapeHtml(t('start.arrangeTip'))}">${icon('autoArrange')}<span>${escapeHtml(t('start.arrange'))}</span></button>
        </div>
        <div class="start-hero-fixed">${card('hero', '', '', hero, { bare: true, fixed: true, classes: 'start-hero' })}</div>
        <div class="start-board">${cards.join('')}</div>
        <footer class="start-foot">
          ${icon('info')}<span class="grow">MySecurityChecker v${escapeHtml(version)}</span>
          <span class="muted">© SHKWON (knix008@naver.com)</span>
        </footer>
      </div>
    </div>`;
}
