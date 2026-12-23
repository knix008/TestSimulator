// Start page: shown when the app starts (if enabled) and from the Home button. A moving background
// behind a board of translucent cards that can be moved and resized: what to do (launcher tiles),
// today at a glance, the mail servers, the moving background and the screen change. The program card
// on top stays put. Choosing a tile turns the window over to the mail screen (ui/transition.js).
import { escapeHtml } from './dom.js';
import { animationIcon, icon } from '../icons.js';
import { t, getLanguage } from '../i18n.js';
import { ANIMATION_KINDS } from './background.js';
import { ANIMATION_INTERVALS, TRANSITIONS, TRANSITION_EASES, TRANSITION_DEPTHS } from '../domain/settings.js';
import { TRANSITION_ICONS, previewHtml, speedButtonsHtml } from './transition.js';
import { switchFlag } from '../flags.js';
import { L } from '../i18n.js';
import { accountName } from '../context.js';
import { stateOf } from '../sidepanels.js';
import { serviceOf, servicePicture } from '../serviceicons.js';
import { colorOf, count, dateText, listDate, timeText } from '../format.js';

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
    ['mail', 'mail', L('메일', 'Mail'), L('받은 편지함 열기', 'Open the inbox')],
    ['new-mail', 'mailNew', L('새 메일', 'New message'), L('메일 쓰기', 'Write a message')],
    ['calendar', 'today', L('일정', 'Calendar'), L('캘린더 열기', 'Open the calendar')],
    ['new-event', 'eventNew', L('새 일정', 'New event'), L('일정이나 모임 만들기', 'Add an event or a meeting')],
    ['people', 'people', L('연락처', 'People'), L('사람과 그룹', 'Contacts and groups')],
    ['tasks', 'taskNew', L('할 일', 'Tasks'), L('할 일과 플래그한 메일', 'Tasks and flagged mail')],
    ['notes', 'notes', L('메모', 'Notes'), L('색깔 메모판', 'Coloured notes')],
    ['accounts', 'account', L('계정', 'Accounts'), L('메일 서버와 서명', 'Mail servers and signatures')],
    ['guide', 'userGuide', t('action.userGuide'), L('기능별 설명을 새 창에서', 'Every feature, in its own window')],
    ['tutorial', 'play', L('따라 하기', 'Tutorial'), L('처음부터 차근차근', 'Step by step from the start')],
    ['shortcuts', 'keyboard', t('action.shortcuts'), t('start.tipShortcuts')],
    ['language', 'globe', lang === 'ko' ? 'English' : '한국어', t('start.tipLanguage'), { flag: switchFlag(lang) }],
    ['settings', 'gear', t('action.settings').replace('…', ''), t('start.tipSettings')],
    ['about', 'info', t('action.about'), t('start.tipAbout')],
    ['import', 'importFile', L('가져오기', 'Import'), L('메일·일정·연락처 파일', 'Mail, calendar and contact files')],
    ['exit', 'exit', L('끝내기', 'Exit'), t('start.tipExit')],
  ];
  return `<div class="start-actions">${items.map(([start, glyph, label, tip, options]) => tile(start, glyph, label, tip, options)).join('')}</div>`;
}

function todayBody(today) {
  if (!today) return `<div class="start-empty">${icon('hourglass')}<span>${L('불러오는 중…', 'Loading…')}</span></div>`;
  const row = (start, value, glyph, name, detail) => `<div class="start-row"><button class="start-link" data-start="${start}" data-value="${escapeHtml(value)}" title="${escapeHtml(name)}">${icon(glyph)}<span class="name">${escapeHtml(name)}</span><span class="path">${escapeHtml(detail)}</span></button></div>`;
  const events = today.events.map((o) => row('open-day', o.startMs, 'today', o.title || L('제목 없음', 'Untitled'), o.allDay ? L('종일', 'All day') : timeText(o.startMs)));
  const tasks = today.tasks.map((x) => row('tasks', '', 'taskNew', x.title, x.due < today.day ? L('기한 지남', 'Overdue') : L('오늘까지', 'Today')));
  const mail = today.mail.map((m) => row('open-message', m.id, 'mailUnread', m.subject || L('(제목 없음)', '(no subject)'), `${m.fromName || m.fromEmail} · ${listDate(m.date)}`));
  const part = (glyph, name, list, empty) => `<h3 class="start-sub">${icon(glyph)}<span>${escapeHtml(name)}</span></h3><div class="start-list">${list.join('') || `<p class="muted start-none">${escapeHtml(empty)}</p>`}</div>`;
  return part('today', dateText(new Date(), { month: 'long', day: 'numeric', weekday: 'long' }), [...events, ...tasks], L('오늘 일정과 할 일이 없습니다', 'No events or tasks today')) + part('mailUnread', L(`읽지 않은 메일 ${count(today.unread)}`, `${count(today.unread)} unread`), mail, L('모두 읽었습니다', 'All read'));
}

/** One server in words: "imap.example.com:993 · SSL/TLS"; nothing set yet is said, too. */
const SECURITY = { tls: 'SSL/TLS', starttls: 'STARTTLS' };
export function serverText(kind, server) {
  if (!server?.host) return `<span class="server-text none"><b>${kind}</b><span>${L('서버를 정하지 않음', 'No server set')}</span></span>`;
  const words = `${server.host}:${server.port}`;
  return `<span class="server-text" title="${escapeHtml(words)}"><b>${kind}</b><span>${escapeHtml(words)}</span><small>${SECURITY[server.security] ?? L('암호화 안 함', 'Not encrypted')}</small></span>`;
}

/** The mail servers card: every account with its two servers and its state, and what can be done with them. */
export function serversBody(app) {
  const list = app.state.accounts.filter((a) => a.kind !== 'local');
  const small = (start, glyph, name, id) => `<button type="button" class="icon-button" data-start="${start}" data-value="${id}" title="${escapeHtml(name)}" aria-label="${escapeHtml(name)}">${icon(glyph)}</button>`;
  const rows = list.map((a) => {
    const inbox = app.state.folders.find((f) => f.accountId === a.id && f.role === 'inbox');
    const color = a.color || colorOf(a.email);
    const [glyph, cls, words] = stateOf(a);
    return `<div class="server-row" data-server-row="${a.id}" role="listitem">
      <button type="button" class="server-account" data-start="open-account" data-value="${a.id}" title="${escapeHtml(L(`${a.email} — 받은 편지함 열기`, `${a.email} — open the inbox`))}">${servicePicture(serviceOf(a), color)}<span class="two-lines"><b>${escapeHtml(accountName(a))}</b><small>${escapeHtml(a.email)} · ${L(`읽지 않음 ${count(inbox?.unread)}`, `${count(inbox?.unread)} unread`)}</small></span></button>
      <span class="server-pair">${serverText(a.kind === 'pop3' ? 'POP3' : 'IMAP', a.incoming)}${serverText('SMTP', a.outgoing)}</span>
      <span class="server-state ${cls}" title="${escapeHtml(words)}">${icon(glyph, glyph === 'sync' ? 'icon spin' : 'icon')}<span>${escapeHtml(words)}</span>${a.status?.error ? small('server-remedy', 'question', L('해결 방법…', 'What to do…'), a.id) : ''}</span>
      <span class="server-acts">${small('server-settings', 'gear', L('이 계정의 메일 서버 설정…', 'Mail server settings of this account…'), a.id)}${small('server-test', 'hyperlink', L('연결 시험', 'Test connection'), a.id)}${small('server-sync', 'sync', L('지금 보내고 받기', 'Send and receive now'), a.id)}</span></div>`;
  }).join('');
  const button = (start, glyph, name, tip) => `<button type="button" class="start-btn" data-start="${start}" title="${escapeHtml(tip)}">${icon(glyph)}<span>${escapeHtml(name)}</span></button>`;
  return `${rows ? `<div class="server-list" role="list">${rows}</div>` : `<p class="muted start-none">${L('설정한 메일 서버가 없습니다. 계정을 추가하면 받는 서버와 보내는 서버가 여기에 나옵니다.', 'No mail server is set up. Add an account, and its incoming and outgoing servers appear here.')}</p>`}
    <div class="start-controls">${button('add-account', 'accountAdd', L('계정 추가…', 'Add an account…'), L('Gmail, 네이버, Daum, iCloud, 회사 메일…', 'Gmail, iCloud, work mail and more'))}${rows ? button('server-settings', 'server', L('메일 서버 설정…', 'Mail server settings…'), L('받는 서버와 보내는 서버, 확인 간격', 'Incoming and outgoing servers, how often to check')) + button('accounts', 'account', L('계정 관리…', 'Manage accounts…'), L('이름, 서명, 받기 설정, 계정 삭제', 'Names, signatures, receiving, removing')) : button('demo', 'demo', L('예제로 둘러보기', 'Look around with examples'), L('계정 없이 예제 메일과 일정을 넣어 봅니다', 'Fills in sample mail and events, no account needed'))}</div>`;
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
      <div class="transition-side">${previewHtml({ start: t('transition.faceStart'), editor: L('메일', 'Mail') })}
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

/** app: { state: { accounts, folders }, settings(), version(), today } */
export function startPageHtml(app) {
  const lang = getLanguage();
  const settings = app.settings();
  const version = app.version();
  const some = app.state.accounts.some((a) => a.kind !== 'local') || app.state.folders.some((f) => f.total);
  const hero = `
    <img src="${appIcon}" alt="" class="start-icon" />
    <div class="start-hero-text">
      <h1><span>MySecurityChecker</span> <small>v${escapeHtml(version)}</small></h1>
      <p>${escapeHtml(t('start.tagline'))}</p>
    </div>
    <div class="start-hero-actions">
      <div class="start-docs" role="group" aria-label="${L('도움말', 'Help')}">
        <button class="button big doc-button" data-start="guide" title="${escapeHtml(t('action.userGuide'))}">${icon('userGuide')}<span>${escapeHtml(t('action.userGuide'))}</span></button>
        <button class="button big doc-button" data-start="tutorial" title="${L('따라 하기', 'Tutorial')}">${icon('play')}<span>${L('따라 하기', 'Tutorial')}</span></button>
      </div>
      ${some ? `<button class="button big" data-start="new-mail">${icon('mailNew')}<span>${L('새 메일', 'New message')}</span></button><button class="button primary big" data-start="mail">${icon('inbox')}<span>${L('메일 열기', 'Open mail')}</span></button>` : `<button class="button primary big" data-start="add-account">${icon('accountAdd')}<span>${L('계정 추가', 'Add an account')}</span></button>`}
    </div>`;
  const cards = [
    card('actions', 'launcher', t('start.actions'), actionsBody(lang)),
    settings.startShowToday === false ? '' : card('today', 'sun', L('오늘', 'Today'), todayBody(app.today)),
    card('accounts', 'server', L('메일 서버', 'Mail servers'), serversBody(app)),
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
