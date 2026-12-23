// Settings, About and the keyboard shortcuts. dialogs/open.js opens each: on the desktop in a window of
// its own, in the browser over the page. Settings apply as they change (a settings window sends each
// change to the main window).
import { api } from '../core.js';
import { attempt, ctx } from '../context.js';
import { openDialog, confirmDialog } from './dialog.js';
import { escapeHtml, keyLabel } from './dom.js';
import { icon } from '../icons.js';
import { t, L, getLanguage } from '../i18n.js';
import { DEFAULTS, ANIMATION_INTERVALS, TRANSITIONS, TRANSITION_EASES, TRANSITION_DEPTHS } from '../domain/settings.js';
import { TRANSITION_ICONS, previewHtml, playPreview, speedButtonsHtml } from './transition.js';
import { LIGHT_THEMES, DARK_THEMES, themeName, customFrom, resolveTheme, CUSTOM_KEYS } from '../themes.js';
import { appInfo, desktop } from '../platform/native.js';
import { intervalLabel } from './startpage.js';
import { ANIMATION_KINDS } from './background.js';
import { MAIL_FONTS } from './richtext.js';
import { REMINDERS, reminderText, weekdayName, dateText } from '../format.js';
import { openDialogKind } from '../dialogs/open.js';

// The app icon, served next to index.html (assets/).
const appIcon = 'assets/icon-256.png';
const VERSION = () => globalThis.__MYSECCHECK_BUILD__?.version ?? '1.0.0';

const TABS = () => [
  ['general', 'gear', L('일반', 'General')], ['servers', 'server', L('메일 서버', 'Mail servers')], ['mail', 'mail', L('메일 보기', 'Reading')], ['write', 'mailNew', L('메일 쓰기', 'Writing')], ['calendar', 'today', L('일정', 'Calendar')], ['appearance', 'palette', L('테마', 'Themes')], ['custom', 'diagramThemes', L('사용자 테마', 'Custom theme')], ['start', 'home', L('시작 화면', 'Start page')], ['transition', 'layers', L('화면 전환', 'Screen change')],
];

// The theme whose colours were last copied into the custom theme (marked in the custom tab's list).
let copiedTheme = '';

const row = (glyph, label, control, tip = '') => `<div class="row" ${tip ? `title="${escapeHtml(tip)}"` : ''}><span class="row-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="row-control">${control}</span></div>`;
const toggle = (key, value) => `<label class="switch-wrap"><input type="checkbox" data-setting="${key}" ${value ? 'checked' : ''}/><span class="switch"></span></label>`;
const select = (key, value, options) => `<select data-setting="${key}">${options.map(([v, label, glyph, flag]) => `<option value="${escapeHtml(v)}" ${glyph ? `data-icon="${glyph}"` : ''} ${flag ? `data-flag="${flag}"` : ''} ${String(v) === String(value) ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;
const number = (key, value, min, max, step = 1, unit = '') => `<input type="number" data-setting="${key}" value="${value}" min="${min}" max="${max}" step="${step}" ${unit ? `data-unit="${escapeHtml(unit)}"` : ''}/>`;
const range = (key, value, min, max, step, unit) => `<input type="range" data-setting="${key}" value="${value}" min="${min}" max="${max}" step="${step}"/><output>${value}${unit}</output>`;

/** The settings the engine keeps (they matter while the window is closed): data-core. */
const coreSelect = (key, value, options) => select(key, value, options).replace('data-setting=', 'data-core=');
const coreToggle = (key, value) => toggle(key, value).replace('data-setting=', 'data-core=');

function pane(tab, s) {
  const lang = getLanguage();
  const core = ctx.state.settings ?? {};
  switch (tab) {
    case 'general': return [
      row('globe', t('settings.language'), select('language', s.language, [['ko', '한국어', '', 'ko'], ['en', 'English', '', 'en']])),
      row('statusBar', L('상태 표시줄', 'Status bar'), toggle('showStatusBar', s.showStatusBar)),
      ...(desktop ? [row('minus', L('닫으면 알림 영역에서 계속 실행', 'Keep running in the tray when closed'), toggle('closeToTray', s.closeToTray), L('새 메일과 일정 알림을 계속 받습니다', 'New mail and reminders keep coming'))] : []),
      row('bell', L('새 메일 알림', 'Notify about new mail'), coreToggle('notify', core.notify !== false)),
      row('eye', L('알림에 제목과 내용 보이기', 'Show subject and text in notices'), coreToggle('notifyPreview', core.notifyPreview !== false)),
      row('inbox', L('"중요" 메일만 알리기', 'Only for focused mail'), coreToggle('notifyFocusedOnly', core.notifyFocusedOnly === true)),
      row('trash', L('삭제할 때 묻기', 'Ask before deleting'), toggle('confirmDelete', s.confirmDelete)),
      row('cleanUp', L('휴지통 자동 비우기', 'Empty the trash'), coreSelect('emptyAfterDays', core.emptyAfterDays ?? 0, [[0, L('안 함', 'Never')], [7, L('7일 지난 메일', 'After 7 days')], [30, L('30일 지난 메일', 'After 30 days')], [90, L('90일 지난 메일', 'After 90 days')]])),
      row('junk', L('정크 메일과 보낸 사람', 'Junk mail and senders'), `<button type="button" class="small-button" data-open-dialog="senders">${icon('shield')}<span>${L('열기…', 'Open…')}</span></button>`),
      ...(globalThis.__MYSECCHECK_WEB__?.login ? [row('key', L('웹 로그인 암호', 'Web sign-in password'), `<button type="button" class="small-button" data-open-dialog="webpassword">${icon('key')}<span>${L('바꾸기…', 'Change…')}</span></button>`)] : []),
    ].join('');
    case 'mail': return [
      row('readRight', L('읽기 창', 'Reading pane'), select('readingPane', s.readingPane, [['right', L('오른쪽', 'Right'), 'readRight'], ['bottom', L('아래', 'Below'), 'readBottom'], ['off', L('끄기', 'Off'), 'readOff']])),
      row('density', L('목록 간격', 'List spacing'), select('density', s.density, [['wide', L('넓게 (미리 보기 포함)', 'Roomy, with preview')], ['normal', L('보통', 'Normal')], ['compact', L('촘촘하게', 'Compact')]])),
      row('conversation', L('대화로 묶어 보기', 'Group into conversations'), toggle('conversations', s.conversations)),
      row('inbox', L('"중요"와 "기타" 탭', 'Focused and Other tabs'), toggle('focusedTab', s.focusedTab)),
      row('mailOpen', L('읽음으로 표시', 'Mark as read'), select('markRead', s.markRead, [['now', L('고르면 바로', 'At once')], ['delay', L('잠시 뒤에', 'After a moment')], ['leave', L('다른 메일로 옮길 때', 'When I leave it')], ['never', L('직접 할 때만', 'Only by hand')]])),
      row('clock', L('"잠시 뒤"의 시간', 'That moment'), number('markReadSeconds', s.markReadSeconds, 1, 60, 1, L('초', 's'))),
      row('chevronDown', L('지우거나 옮긴 뒤', 'After deleting or moving'), select('afterDelete', s.afterDelete, [['next', L('다음 메일', 'Open the next')], ['previous', L('이전 메일', 'Open the previous')], ['none', L('아무것도 열지 않기', 'Open nothing')]])),
      row('picture', L('인터넷 그림', 'Pictures from the web'), coreSelect('images', core.images ?? 'ask', [['ask', L('막기 (추적 방지)', 'Block (prevents tracking)')], ['always', L('항상 보이기', 'Always show')]])),
      row('moon', L('어두운 테마에서 메일도 어둡게', 'Dark mail in dark themes'), toggle('darkMail', s.darkMail)),
      row('zoomIn', L('읽기 창 배율', 'Reading zoom'), number('readerZoom', s.readerZoom, 50, 250, 10, '%')),
    ].join('');
    case 'write': return [
      row('font', L('글꼴', 'Font'), `<select data-setting="mailFont" data-icon="font">${MAIL_FONTS.map((f) => `<option value="${escapeHtml(f)}" ${f ? `data-font="${escapeHtml(f)}"` : ''} ${f === s.mailFont ? 'selected' : ''}>${escapeHtml(f || L('기본 글꼴', 'Default font'))}</option>`).join('')}</select>`),
      row('fontUp', L('글자 크기', 'Font size'), number('mailFontSize', s.mailFontSize, 8, 24, 1, 'pt')),
      row('undo', L('보내기 취소할 수 있는 시간', 'Time to take back a sent message'), select('undoSeconds', s.undoSeconds, [[0, L('없음 (바로 보내기)', 'None (send at once)')], ...[5, 10, 20, 30].map((n) => [n, L(`${n}초`, `${n} seconds`)])])),
      row('attach', L('첨부를 잊었는지 묻기', 'Ask about a forgotten attachment'), toggle('attachmentReminder', s.attachmentReminder)),
      row('spellcheck', L('맞춤법 검사', 'Check spelling'), toggle('spellcheck', s.spellcheck)),
      row('quoteText', L('답장을 원래 메일 위에 쓰기', 'Write answers above the quoted text'), toggle('quoteTop', s.quoteTop)),
      row('signature', L('서명', 'Signatures'), `<button type="button" class="small-button" data-open-dialog="signatures">${icon('edit')}<span>${L('관리…', 'Manage…')}</span></button>`),
      row('template', L('서식 파일', 'Templates'), `<button type="button" class="small-button" data-open-dialog="templates">${icon('edit')}<span>${L('관리…', 'Manage…')}</span></button>`),
      row('away', L('자동 회신', 'Automatic replies'), `<button type="button" class="small-button" data-open-dialog="away">${icon('edit')}<span>${L('설정…', 'Set up…')}</span></button>`),
    ].join('');
    case 'calendar': return [
      row('calWeek', L('주의 시작 요일', 'First day of the week'), select('weekStart', s.weekStart, [0, 1, 2, 3, 4, 5, 6].map((n) => [n, weekdayName(n, 'long')]))),
      row('sun', L('하루의 시작', 'Day starts'), select('dayStart', s.dayStart, Array.from({ length: 13 }, (x, i) => [i, dateText(new Date(2023, 0, 1, i), { hour: 'numeric' })]))),
      row('hourglass', L('하루의 끝', 'Day ends'), select('dayEnd', s.dayEnd, Array.from({ length: 12 }, (x, i) => [i + 13, i === 11 ? L('자정', 'Midnight') : dateText(new Date(2023, 0, 1, i + 13), { hour: 'numeric' })]))),
      row('clock', L('시간 칸', 'Time slots'), select('slotMinutes', s.slotMinutes, [15, 30, 60].map((n) => [n, L(`${n}분`, `${n} minutes`)]))),
      row('bell', L('새 일정의 미리 알림', 'Reminder for new events'), select('defaultReminder', s.defaultReminder, REMINDERS.map((n) => [n, reminderText(n)]))),
      row('listNumber', L('주 번호 보이기', 'Show week numbers'), toggle('weekNumbers', s.weekNumbers)),
      row('moon', L('음력 보이기', 'Show lunar dates'), toggle('showLunar', s.showLunar)),
      row('animSnow', L('24절기 보이기', 'Show the 24 solar terms'), toggle('showTerms', s.showTerms)),
      row('star', L('명절·복날 보이기', 'Show traditional days'), toggle('showFeasts', s.showFeasts), L('설날, 대보름, 단오, 추석, 한식, 초복·중복·말복…', 'Lunar New Year, Dano, Chuseok, Hansik and others')),
      row('place', L('장소를 지도에서 찾기', 'Find places on the map'), toggle('placeMap', s.placeMap), 'OpenStreetMap'),
      row('server', L('서버 캘린더 (CalDAV·구독)', 'Server calendars (CalDAV, subscriptions)'), `<button type="button" class="small-button" data-open-dialog="collection">${icon('plus')}<span>${L('추가…', 'Add…')}</span></button>`),
    ].join('');
    case 'appearance': {
      // Small theme buttons: the system setting and the custom theme, then 20 dark and 20 light.
      const chip = (theme) => `<span class="mini-chip" style="background:${theme.swatch[0]};border-color:${theme.swatch[2]}"><i style="background:${theme.swatch[1]}"></i><i style="background:${theme.swatch[2]}"></i></span>`;
      const tile = (id, lead, name) => `<button type="button" class="mini-theme ${s.theme === id ? 'on' : ''}" data-pick-theme="${id}" role="radio" aria-checked="${s.theme === id}" title="${escapeHtml(name)}">${lead}<span>${escapeHtml(name)}</span></button>`;
      const group = (glyph, title, list) => `<h4>${icon(glyph)}<span>${escapeHtml(title)}</span></h4><div class="mini-themes" role="radiogroup" aria-label="${escapeHtml(title)}">${list.map((theme) => tile(theme.id, chip(theme), theme.name[lang])).join('')}</div>`;
      return [
        `<div class="settings-themes">
          <div class="mini-themes top">${tile('system', icon('sun'), themeName('system', lang))}${tile('custom', icon('palette'), themeName('custom', lang))}</div>
          ${group('moon', t('theme.darkGroup', { count: DARK_THEMES.length }), DARK_THEMES)}
          ${group('sun', t('theme.lightGroup', { count: LIGHT_THEMES.length }), LIGHT_THEMES)}
        </div>`,
        row('font', t('settings.uiFont'), `<input type="text" data-setting="fontFamily" value="${escapeHtml(s.fontFamily)}" placeholder="Segoe UI, Malgun Gothic…"/>`),
        row('fontUp', t('settings.uiFontSize'), number('fontSize', s.fontSize, 11, 18, 1, 'px')),
      ].join('');
    }
    case 'custom': {
      // The custom theme's own tab: its colours, light or dark, a theme to start from, a preview. Changing a colour uses it.
      const custom = s.customTheme ?? customFrom(resolveTheme(s.theme === 'custom' ? 'light' : s.theme));
      const using = s.theme === 'custom';
      // Every theme listed, dark ones and light ones: a click copies its colours as the start of the custom theme.
      const chip = (theme) => `<span class="mini-chip" style="background:${theme.swatch[0]};border-color:${theme.swatch[2]}"><i style="background:${theme.swatch[1]}"></i><i style="background:${theme.swatch[2]}"></i></span>`;
      const group = (glyph, title, list) => `<div class="copy-themes" role="group" aria-label="${escapeHtml(title)}"><span class="copy-themes-label">${icon(glyph)}<span>${escapeHtml(title)}</span></span>${list.map((theme) => `<button type="button" class="mini-theme ${copiedTheme === theme.id ? 'on' : ''}" data-custom-copy="${theme.id}" title="${escapeHtml(`${t('settings.customCopyFrom')}: ${theme.name[lang]}`)}">${chip(theme)}<span>${escapeHtml(theme.name[lang])}</span></button>`).join('')}</div>`;
      return [
        `<div class="custom-head">${icon('palette')}<b>${escapeHtml(themeName('custom', lang))}</b>
          <span class="custom-state ${using ? 'on' : ''}">${icon(using ? 'check' : 'info', 'icon tiny')}<span>${escapeHtml(t(using ? 'settings.customInUse' : 'settings.customNotInUse'))}</span></span>
          <span class="grow"></span>
          <label class="custom-dark">${icon('moon')}<span>${escapeHtml(t('color.dark'))}</span><span class="switch-wrap"><input type="checkbox" data-custom="dark" ${custom.dark ? 'checked' : ''}/><span class="switch"></span></span></label>
          ${using ? '' : `<button type="button" class="small-button primary-ish" data-custom-use>${icon('check')}<span>${escapeHtml(t('settings.customUse'))}</span></button>`}
        </div>`,
        `<h4 class="copy-themes-title">${icon('copy')}<span>${escapeHtml(t('settings.customCopyFrom'))}</span></h4>`,
        group('moon', t('theme.darkGroup', { count: DARK_THEMES.length }), DARK_THEMES),
        group('sun', t('theme.lightGroup', { count: LIGHT_THEMES.length }), LIGHT_THEMES),
        `<div class="custom-colors">${CUSTOM_KEYS.map((key) => `<label class="custom-color" title="${escapeHtml(t(`color.${key}`, null, key))}"><input type="color" data-custom="${key}" value="${custom[key]}"/><span>${escapeHtml(t(`color.${key}`, null, key))}</span><code>${escapeHtml(custom[key])}</code></label>`).join('')}</div>`,
        `<div class="custom-preview" style="background:${custom.bg};color:${custom.text};border-color:${custom.border}">
          <div class="cp-bar" style="background:${custom.toolbar};border-color:${custom.border}"><b>${escapeHtml(t('settings.customPreview'))}</b><span class="cp-accent" style="background:${custom.accent};color:${custom.accentText}">${escapeHtml(t('action.save'))}</span></div>
          <div class="cp-body" style="background:${custom.chart}"><span>${escapeHtml(t('settings.customSampleText'))}</span> <span style="color:${custom.muted}">${escapeHtml(t('settings.customSampleMuted'))}</span></div>
          <div class="cp-status" style="background:${custom.status};color:${custom.muted};border-color:${custom.border}">${escapeHtml(L('메일 128개', '128 messages'))}</div>
        </div>`,
      ].join('');
    }
    case 'transition': {
      // Every kind as a chip (a click plays it in the preview), then its time, ease and depth.
      const chips = TRANSITIONS.map((kind) => `<button type="button" class="anim-chip ${s.transition === kind ? 'active' : ''}" data-pick-transition="${kind}" role="radio" aria-checked="${s.transition === kind}" title="${escapeHtml(t(`transition.${kind}Tip`))}">${icon(TRANSITION_ICONS[kind])}<span>${escapeHtml(t(`transition.${kind}`))}</span></button>`).join('');
      return [
        `<div class="settings-transition"><div class="transition-chips" role="radiogroup" aria-label="${escapeHtml(t('settings.transition'))}">${chips}</div>
          <div class="transition-side">${previewHtml({ start: t('transition.faceStart'), editor: L('메일', 'Mail') })}
          <button type="button" class="button" data-transition-preview title="${escapeHtml(t('transition.previewTip'))}">${icon('play')}<span>${escapeHtml(t('transition.preview'))}</span></button></div></div>`,
        row('speed', t('settings.transitionSpeed'), speedButtonsHtml(s.transitionMs, 'data-pick-speed', t, escapeHtml), t('settings.transitionSpeedTip')),
        row('clock', t('settings.transitionMs'), number('transitionMs', s.transitionMs, 200, 2000, 50, 'ms')),
        row('routeCurved', t('settings.transitionEase'), select('transitionEase', s.transitionEase, TRANSITION_EASES.map((v) => [v, t(`ease.${v}`)]))),
        row('layers', t('settings.transitionDepth'), select('transitionDepth', s.transitionDepth, TRANSITION_DEPTHS.map((v) => [v, t(`depth.${v}`)]))),
        row('home', t('settings.transitionBack'), toggle('transitionBack', s.transitionBack)),
        row('launcher', t('settings.startShowTransition'), toggle('startShowTransition', s.startShowTransition), t('settings.startShowTransitionTip')),
      ].join('');
    }
    case 'start': return [
      row('home', t('settings.showStartPage'), toggle('showStartPage', s.showStartPage)),
      row('today', L('오늘 카드', 'Today card'), toggle('startShowToday', s.startShowToday)),
      row('sparkles', t('settings.startShowBackground'), toggle('startShowBackground', s.startShowBackground)),
      row('play', t('settings.backgroundMoves'), select('backgroundKind', s.backgroundKind, [['animated', t('settings.bgAnimated')], ['still', t('settings.bgStatic')]])),
      row('imageBg', t('settings.animation'), select('animation', s.animation, ANIMATION_KINDS.map((kind) => [kind, t(`animation.${kind}`)]))),
      row('speed', t('settings.animationSpeed'), range('animationSpeed', s.animationSpeed, 0, 300, 10, '%')),
      row('opacity', t('start.cardOpacity'), range('startCardOpacity', s.startCardOpacity, 20, 100, 5, '%')),
      row('clock', t('start.bgInterval'), select('animationInterval', s.animationInterval, ANIMATION_INTERVALS.map((n) => [n, intervalLabel(n)]))),
      row('dice', t('start.bgRandom'), toggle('animationRandom', s.animationRandom)),
    ].join('');
    default: return '';
  }
}

const NUMERIC = new Set(['fontSize', 'mailFontSize', 'transitionMs', 'animationSpeed', 'startCardOpacity', 'animationInterval', 'markReadSeconds', 'readerZoom', 'undoSeconds', 'weekStart', 'dayStart', 'dayEnd', 'slotMinutes', 'defaultReminder', 'emptyAfterDays']);

/** The Settings window always has the same size, whatever the tab, the language or the text size (every tab fits it without scrolling). */
export async function settingsDialog({ tab: first = 'general', account = 0 }, size) {
  const { serversPane, forgetServers } = await import('../dialogs/accounts.js');
  forgetServers();
  const app = { settings: () => ctx.settings(), updateSettings: (...a) => ctx.updateSettings(...a), notify: (...a) => ctx.notify(...a) };
  let tab = first;
  const paneFor = (id) => pane(id, app.settings());
  const draw = (box) => {
    box.querySelector('.tabs').innerHTML = TABS().map(([id, glyph, name]) => `<button type="button" class="tab ${id === tab ? 'active' : ''}" data-settings-tab="${id}">${icon(glyph)}<span>${escapeHtml(name)}</span></button>`).join('');
    box.querySelector('.settings-pane').innerHTML = tab === 'servers' ? '<div class="servers-host"></div>' : paneFor(tab);
    if (tab === 'servers') serversPane(box.querySelector('.servers-host'), account);
  };
  /** A colour of the custom theme changed (or all of them): the custom theme is used from then on. */
  const setCustom = (box, patch) => {
    const s = app.settings();
    const base = s.customTheme ?? customFrom(resolveTheme(s.theme === 'custom' ? 'light' : s.theme));
    app.updateSettings({ theme: 'custom', customTheme: { ...base, ...patch } }, { quiet: true });
    draw(box);
  };
  /** The Screen change tab's preview plays what is chosen now. */
  const preview = (box) => {
    const s = app.settings();
    playPreview(box.querySelector('.transition-preview'), { kind: s.transition, duration: s.transitionMs, ease: s.transitionEase, depth: s.transitionDepth });
  };
  await openDialog({
    id: 'settings', icon: 'gear', ...size, className: 'settings-dialog',
    body: '<div class="tabs" role="tablist"></div><div class="settings-pane form-rows"></div>',
    buttons: [{ id: 'reset', label: t('settings.reset'), icon: 'refresh', danger: true }, { id: 'close', label: t('action.close'), icon: 'check', primary: true }],
    onMount: (box) => {
      draw(box);

      box.addEventListener('click', (event) => {
        const button = event.target.closest('[data-settings-tab]');
        if (button) { tab = button.dataset.settingsTab; draw(box); return; }
        const other = event.target.closest('[data-open-dialog]');
        if (other) { openDialogKind(other.dataset.openDialog); return; }
        const pick = event.target.closest('[data-pick-theme]');
        if (pick) {
          const id = pick.dataset.pickTheme;
          if (id === 'custom') setCustom(box, {}); else { app.updateSettings({ theme: id }, { quiet: true }); draw(box); }
          return;
        }
        if (event.target.closest('[data-custom-use]')) { setCustom(box, {}); return; }
        const copy = event.target.closest('[data-custom-copy]');
        if (copy) { copiedTheme = copy.dataset.customCopy; setCustom(box, customFrom(resolveTheme(copiedTheme))); return; }
        const move = event.target.closest('[data-pick-transition]');
        if (move) { app.updateSettings({ transition: move.dataset.pickTransition }, { quiet: true }); draw(box); preview(box); return; }
        if (event.target.closest('[data-transition-preview]')) preview(box);
        const speed = event.target.closest('[data-pick-speed]');
        if (speed) { app.updateSettings({ transitionMs: Number(speed.dataset.pickSpeed) }, { quiet: true }); draw(box); preview(box); return; }
      });
      const apply = (event) => {
        const el = event.target;
        if (el.dataset.custom) {
          const value = el.type === 'checkbox' ? el.checked : el.value;
          // While a colour is dragged the theme follows; the tab is drawn again when the choice is made.
          if (event.type === 'input' && el.type === 'color') {
            const s = app.settings();
            const base = s.customTheme ?? customFrom(resolveTheme(s.theme === 'custom' ? 'light' : s.theme));
            app.updateSettings({ theme: 'custom', customTheme: { ...base, [el.dataset.custom]: value } }, { quiet: true });
            const code = el.parentElement.querySelector('code');
            if (code) code.textContent = value;
            return;
          }
          if (event.type === 'change') setCustom(box, { [el.dataset.custom]: value });
          return;
        }
        if (el.dataset.core && event.type === 'change') {
          const name = el.dataset.core;
          const v = el.type === 'checkbox' ? el.checked : NUMERIC.has(name) ? Number(el.value) : el.value;
          (ctx.state.settings ??= {})[name] = v;
          attempt(() => api('setSettings', { settings: { [name]: v } }))();
          return;
        }
        const key = el.dataset.setting;
        if (!key) return;
        let value = el.type === 'checkbox' ? el.checked : el.value;
        if (NUMERIC.has(key)) value = Number(value);
        if (el.type === 'range') (el.closest('.range-stepper') ?? el).nextElementSibling.textContent = `${value}%`;
        if (event.type === 'input' && el.type !== 'range' && el.type !== 'color') return;
        const patch = { [key]: value };
        if (key === 'theme' && value === 'custom' && !app.settings().customTheme) patch.customTheme = customFrom(resolveTheme(app.settings().theme));
        app.updateSettings(patch, { quiet: true });
        if (key === 'transitionMs' || key === 'transitionEase' || key === 'transitionDepth') {
          for (const b of box.querySelectorAll('[data-pick-speed]')) b.classList.toggle('active', Number(b.dataset.pickSpeed) === app.settings().transitionMs);
          preview(box);
        }
        // Another language or the custom theme's colours: the panel is drawn again.
        if (key === 'language' || key === 'theme' || key === 'fontSize' || key === 'fontFamily') {
          box.querySelector('.popup-head h2 span').textContent = t('action.settings');
          draw(box);
          box.querySelector('[data-dialog-button="reset"] span').textContent = t('settings.reset');
          box.querySelector('[data-dialog-button="close"] span').textContent = t('action.close');

        }
      };
      box.addEventListener('change', apply);
      box.addEventListener('input', apply);
    },
    onButton: async (id, box) => {
      if (id !== 'reset') return true;
      const answer = await confirmDialog({ title: t('settings.reset'), message: t('settings.resetConfirm'), yes: t('settings.reset'), danger: true, icon: 'refresh' });
      if (answer === 'yes') {
        const keep = { startLayout: null };
        app.updateSettings({ ...DEFAULTS, ...keep }, { quiet: true });
        draw(box);

        app.notify('success', t('settings.resetDone'));
      }
      return false;
    },
  });
}

export async function aboutDialog(p, size) {
  const info = await appInfo().catch(() => null);
  const lang = getLanguage();
  // buildinfo.js (written by `cargo xtask` next to index.html) says when and from which commit.
  const build = globalThis.__MYSECCHECK_BUILD__ ?? {};
  const built = build.date ? new Date(build.date) : null;
  const rows = [
    ['tag', t('about.version'), `v${VERSION()}`],
    ['calendar', t('about.built'), built ? built.toLocaleString(lang === 'ko' ? 'ko-KR' : 'en-US') : '—'],
    ['hyperlink', t('about.commit'), info?.commit ?? build.commit ?? '—'],
    ['server', t('about.platform'), info ? `${info.os} · ${info.arch}` : `${L('웹', 'Web')} · ${navigator.userAgent.match(/(Edg|Chrome|Firefox|Safari)\/[\d.]+/)?.[0] ?? ''}`],
    ['layers', t('about.runtime'), info ? `Tauri ${info.tauri} · ${info.profile}` : 'Web'],
    ['user', t('about.author'), 'SHKWON (knix008@naver.com)'],
    ['key', L('라이선스', 'License'), 'Apache License 2.0'],
  ];
  await openDialog({
    id: 'about', icon: 'info', ...size,
    body: `<div class="about"><div class="about-top"><img class="about-icon" src="${appIcon}" alt=""/><div class="about-text">
        <div class="about-name">MySecurityChecker <span class="about-version">v${escapeHtml(VERSION())}</span></div>
        <p class="about-tagline">${escapeHtml(t('start.tagline'))}</p>
        <p class="about-description">${escapeHtml(t('about.description'))}</p></div></div>
      <div class="about-section">${icon('info')}<span>${escapeHtml(t('about.build'))}</span></div>
      <dl class="about-table">${rows.map(([glyph, label, value]) => `<dt>${icon(glyph)}<span>${escapeHtml(label)}</span></dt><dd title="${escapeHtml(value)}">${escapeHtml(value)}</dd>`).join('')}</dl>
      <button type="button" class="small-button about-licenses" data-open-licenses>${icon('source')}<span>${L('라이선스 전문과 사용한 라이브러리…', 'License text and libraries…')}</span></button>
      <div class="about-section">${icon('star')}<span>${escapeHtml(t('about.libraries'))}</span></div>
      <p class="about-description muted">Rust · rustls · rusqlite (SQLite) · mail-parser · ammonia · quick-xml · chrono-tz · Tauri 2 · WebView2 / WebKit</p></div>`,
    buttons: [{ id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
    onMount: (box) => box.querySelector('[data-open-licenses]').addEventListener('click', () => openDialogKind('licenses')),
  });
}

/** The program's own license in full, and the license of each library built into it (assets/licenses.json). */
export async function licensesDialog(p, size) {
  const [text, list] = await Promise.all([fetch('assets/LICENSE.txt').then((r) => r.text()), fetch('assets/licenses.json').then((r) => r.json())]);
  await openDialog({
    id: 'licenses', icon: 'key', ...size, className: 'licenses-dialog',
    body: `<div class="licenses"><section><h4 class="form-title">${icon('key')}<span>MySecurityChecker — Apache License 2.0</span></h4><pre tabindex="0">${escapeHtml(text)}</pre></section>
      <section><h4 class="form-title">${icon('layers')}<span>${L(`사용한 라이브러리 ${list.length}개`, `${list.length} libraries used`)}</span></h4><div class="licenses-list" tabindex="0"><table class="pane-table"><thead><tr><th>${L('이름', 'Name')}</th><th>${L('버전', 'Version')}</th><th>${L('라이선스', 'License')}</th></tr></thead><tbody>${list.map(([n, v, l]) => `<tr><td>${escapeHtml(n)}</td><td>${escapeHtml(v)}</td><td title="${escapeHtml(l)}">${escapeHtml(l)}</td></tr>`).join('')}</tbody></table></div></section></div>`,
    buttons: [{ id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
  });
}

/** The list is made from the main window's commands (app.js); the dialog only shows it. */
export async function shortcutsDialog({ groups = [] }, size) {
  await openDialog({
    id: 'shortcuts', icon: 'keyboard', ...size, className: 'shortcuts-dialog',
    body: `<div class="shortcut-columns">${groups.map(({ name, icon: glyph, rows }) => `<section><h3>${icon(glyph)}<span>${escapeHtml(name)}</span></h3>${rows.map(([g, label, key]) => `<div class="shortcut-row">${icon(g)}<span>${escapeHtml(label)}</span><kbd>${escapeHtml(keyLabel(key))}</kbd></div>`).join('')}</section>`).join('')}</div>`,
    buttons: [{ id: 'ok', label: t('action.ok'), icon: 'check', primary: true }],
  });
}

/** The web version's own sign-in password. Other browsers have to sign in again after the change. */
export async function webPasswordDialog(params, size) {
  await openDialog({
    id: 'webpassword', icon: 'key', ...size,
    body: `<div class="form-rows">${[['old', L('지금 암호', 'Current password'), 'key'], ['next', L('새 암호 (8자 이상)', 'New password (8 or more characters)'), 'lock'], ['again', L('새 암호 다시', 'New password again'), 'repeat']].map(([id, label, glyph]) => `<div class="row"><span class="row-label">${icon(glyph)}<span>${label}</span></span><span class="row-control"><input type="password" data-p="${id}" autocomplete="${id === 'old' ? 'current-password' : 'new-password'}" ${id === 'old' ? 'autofocus' : ''}/></span></div>`).join('')}</div><div class="add-result" aria-live="polite"></div>`,
    buttons: [{ id: 'cancel', label: t('action.cancel'), icon: 'close' }, { id: 'save', label: L('바꾸기', 'Change'), icon: 'check', primary: true }],
    onButton: async (id, box) => {
      const value = (name) => box.querySelector(`[data-p="${name}"]`).value;
      const say = (text) => { box.querySelector('.add-result').innerHTML = `<p class="test-line bad">${icon('error')}<span>${escapeHtml(text)}</span></p>`; return false; };
      if (value('next').length < 8) return say(L('새 암호는 8자 이상이어야 합니다', 'Use 8 or more characters'));
      if (value('next') !== value('again')) return say(L('새 암호 두 개가 다릅니다', 'The two new passwords differ'));
      const answer = await fetch('password', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MySecurityChecker': '1' }, body: JSON.stringify({ old: value('old'), new: value('next') }) });
      return answer.ok ? undefined : say(L('지금 암호가 맞지 않습니다', 'The current password is wrong'));
    },
  });
}
