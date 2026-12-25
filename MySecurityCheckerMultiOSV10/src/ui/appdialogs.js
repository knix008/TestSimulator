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
import { openDialogKind } from '../dialogs/open.js';
import { createFinder } from './textfind.js';
import { followInterval, intervalHtml, readForm, readInterval } from './formkit.js';
import { updateLine } from '../sec/updates.js';

// The app icon, served next to index.html (assets/).
const appIcon = 'assets/icon-256.png';
const VERSION = () => globalThis.__MYSECCHECK_BUILD__?.version ?? '1.0.0';

const TABS = () => [
  ['general', 'gear', L('일반', 'General')], ['checks', 'scan', L('검사', 'Checks')], ['rules', 'rules', L('검사 규칙', 'Rules')], ['ai', 'ai', L('AI 연계', 'AI')], ['resultsdb', 'dbSave', L('결과 DB', 'Results DB')], ['appearance', 'palette', L('테마', 'Themes')], ['custom', 'diagramThemes', L('사용자 테마', 'Custom theme')], ['start', 'home', L('시작 화면', 'Start page')], ['transition', 'layers', L('화면 전환', 'Screen change')],
];

// The theme whose colours were last copied into the custom theme (marked in the custom tab's list).
let copiedTheme = '';

const row = (glyph, label, control, tip = '') => `<div class="row" ${tip ? `title="${escapeHtml(tip)}"` : ''}><span class="row-label">${icon(glyph)}<span>${escapeHtml(label)}</span></span><span class="row-control">${control}</span></div>`;
const toggle = (key, value) => `<label class="switch-wrap"><input type="checkbox" data-setting="${key}" ${value ? 'checked' : ''}/><span class="switch"></span></label>`;
const select = (key, value, options) => `<select data-setting="${key}">${options.map(([v, label, glyph, flag]) => `<option value="${escapeHtml(v)}" ${glyph ? `data-icon="${glyph}"` : ''} ${flag ? `data-flag="${flag}"` : ''} ${String(v) === String(value) ? 'selected' : ''}>${escapeHtml(label)}</option>`).join('')}</select>`;
const number = (key, value, min, max, step = 1, unit = '') => `<input type="number" data-setting="${key}" value="${value}" min="${min}" max="${max}" step="${step}" ${unit ? `data-unit="${escapeHtml(unit)}"` : ''}/>`;
const range = (key, value, min, max, step, unit) => `<input type="range" data-setting="${key}" value="${value}" min="${min}" max="${max}" step="${step}"/><output>${value}${unit}</output>`;

/** A project made elsewhere is checked by itself only when the user says so. */
async function askAutomatic() {
  if (ctx.state.project?.foreign) await (await import('../sec/project.js')).askTrust();
}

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
      row('density', L('목록 간격', 'List spacing'), select('density', s.density, [['normal', L('보통', 'Normal')], ['compact', L('촘촘하게', 'Compact')]])),
      row('textAlignCenter', L('목록 머리글 맞춤', 'Heads of the lists'), select('headAlign', s.headAlign, [['left', L('왼쪽', 'Left'), 'textAlignLeft'], ['center', L('가운데', 'Middle'), 'textAlignCenter'], ['right', L('오른쪽', 'Right'), 'textAlignRight']])),
      ...(desktop ? [row('minus', L('닫으면 알림 영역에서 계속 실행', 'Keep running in the tray when closed'), toggle('closeToTray', s.closeToTray), L('예약한 자동 검사가 계속됩니다', 'Scheduled checks go on'))] : []),
      row('bell', L('검사가 끝나면 알리기', 'Tell me when a check ends'), coreToggle('notify', core.notify !== false)),
      row('trash', L('대상을 지울 때 묻기', 'Ask before deleting a target'), toggle('confirmDelete', s.confirmDelete)),
      ...(globalThis.__MYSECCHECK_WEB__?.login ? [row('lock', L('웹 로그인 암호', 'Web sign-in password'), `<button type="button" class="small-button" data-open-dialog="webpassword">${icon('edit')}<span>${L('바꾸기…', 'Change…')}</span></button>`)] : []),
    ].join('');
    case 'checks': return [
      row('online', L('공개 취약점 조회', 'Public vulnerabilities'), coreSelect('lookup', core.lookup ?? 'online', [['online', L('온라인 (OSV·NVD)', 'Online (OSV, NVD)'), 'online'], ['offline', L('내려받은 자료만', 'Downloaded data only'), 'database'], ['off', L('조회 안 함', 'Off'), 'offline']]), L('온라인에서는 라이브러리와 제품의 이름과 버전만 보냅니다', 'Online, only names and versions of libraries and products are sent')),
      row('key', L('NVD API 키 (선택)', 'NVD API key (optional)'), `<input type="password" data-nvd autocomplete="new-password" placeholder="${escapeHtml(ctx.state.nvdKey ? L('저장되어 있습니다 (바꾸려면 입력)', 'Stored (type to change it)') : L('없어도 됩니다', 'Not required'))}"/>${ctx.state.nvdKey ? `<button type="button" class="small-button" data-nvd-remove>${icon('trash')}<span>${L('지우기', 'Remove')}</span></button>` : ''}`),
      row('updates', L('보안 자료 업데이트 확인', 'Look for new security data'), intervalHtml('updateHours', core.updateHours ?? 24, { label: L('보안 자료 업데이트 확인', 'Look for new security data') }), L('내려받은 취약점 자료, 실제 악용 목록, 지난 검사에서 찾은 라이브러리와 프로그램의 새 취약점을 확인합니다', 'Downloaded data, the list of what is exploited, and new vulnerabilities of the libraries and programs found in the last checks')),
      row('sync', L('새 소식이 있으면', 'When there is news'), coreSelect('afterUpdate', core.afterUpdate ?? 'ask', [['ask', L('알려 주고 고르게 하기', 'Tell me, I choose'), 'bell'], ['affected', L('관련된 대상만 다시 검사', 'Check the concerned targets again'), 'target'], ['all', L('모든 대상 다시 검사', 'Check every target again'), 'scan']]), L('새로 알려진 취약점이 지난 검사에서 찾은 것과 관련될 때', 'When something newly known concerns what the last checks found')),
      row('clock', L('업데이트 상태', 'State of the updates'), `<span class="update-state ellipsis" data-update-state></span><button type="button" class="small-button" data-update-now>${icon('refresh')}<span>${L('지금 확인', 'Look now')}</span></button>`),
      row('calendar', L('기본 검사 간격', 'Usual interval of checks'), intervalHtml('scanHours', core.scanHours ?? 0, { label: L('기본 검사 간격', 'Usual interval of checks') }), L('프로그램이 켜져 있을 때 이 간격으로 다시 검사합니다. 대상마다 다르게 정할 수도 있습니다', 'Targets are checked again at this interval while the program is open. Each target can have its own')),
      row('speed', L('동시에 확인할 수', 'Checks at the same time'), number('threads', core.threads ?? 64, 1, 256, 1).replace('data-setting=', 'data-core='), L('네트워크 장비에 부담이 되면 줄이세요', 'Lower it when it is too much for the network')),
      row('history', L('대상마다 남길 결과 수', 'Results kept for each target'), number('keepScans', core.keepScans ?? 200, 5, 5000, 5).replace('data-setting=', 'data-core=')),
      row('save', L('검사가 끝나면 프로젝트 저장', 'Save the project after a check'), coreToggle('autoSave', core.autoSave !== false), L('파일로 저장한 적이 있는 프로젝트만 저장합니다', 'Only a project that has a file')),
      `<p class="settings-note">${icon('shield')}<span>${L('검사는 읽기만 하며 아무것도 바꾸지 않습니다. 시험 입력을 보내는 능동 시험은 대상 설정에서 "점검 허락을 받았음"을 확인한 대상에만 할 수 있습니다.', 'Checks only read and change nothing. Active tests, which send test input, run only on targets you confirmed you may test.')}</span></p>`,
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
          <div class="cp-status" style="background:${custom.status};color:${custom.muted};border-color:${custom.border}">${escapeHtml(L('발견 128개', '128 findings'))}</div>
        </div>`,
      ].join('');
    }
    case 'transition': {
      // Every kind as a chip (a click plays it in the preview), then its time, ease and depth.
      const chips = TRANSITIONS.map((kind) => `<button type="button" class="anim-chip ${s.transition === kind ? 'active' : ''}" data-pick-transition="${kind}" role="radio" aria-checked="${s.transition === kind}" title="${escapeHtml(t(`transition.${kind}Tip`))}">${icon(TRANSITION_ICONS[kind])}<span>${escapeHtml(t(`transition.${kind}`))}</span></button>`).join('');
      return [
        `<div class="settings-transition"><div class="transition-chips" role="radiogroup" aria-label="${escapeHtml(t('settings.transition'))}">${chips}</div>
          <div class="transition-side">${previewHtml({ start: t('transition.faceStart'), editor: L('검사 결과', 'Results') })}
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
      row('tutorial', L('튜토리얼 시작 창: 다시 시작 시 보여주기', 'Tutorial window: show at the next start'), toggle('showTutorial', s.showTutorial), L('시작 화면이 나올 때만 그 위에 열립니다', 'It opens over the start page only')),
      row('gauge', L('보안 상태 카드', 'Security state card'), toggle('startShowState', s.startShowState)),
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

const NUMERIC = new Set(['fontSize', 'transitionMs', 'animationSpeed', 'startCardOpacity', 'animationInterval', 'threads', 'keepScans']);

/** The Settings window always has the same size, whatever the tab, the language or the text size (every tab fits it without scrolling). */
export async function settingsDialog({ tab: first = 'general' }, size) {
  const { aiPane } = await import('../dialogs/ai.js');
  const { rulesPane } = await import('../dialogs/rulespane.js');
  const { resultsDbPane } = await import('../dialogs/resultsdb.js');
  const app = { settings: () => ctx.settings(), updateSettings: (...a) => ctx.updateSettings(...a), notify: (...a) => ctx.notify(...a) };
  let tab = first;
  const paneFor = (id) => pane(id, app.settings());
  let wanted = ''; let finder = null;
  /** The words of a tab, also of those that draw themselves when they are opened. */
  const wordsOf = (id, name) => {
    const own = { ai: L('AI 연결 제공자 주소 API 키 모델 추가 로컬', 'AI connection provider address API key model add local'), rules: L('검사 규칙 켜기 끄기 종류', 'check rules on off kinds'), resultsdb: L('검사 결과 저장 데이터베이스 서버 주소 포트 계정 비밀번호 인증서 추이 SQLite MySQL MariaDB PostgreSQL SQL Server MS-SQL', 'store results database server port account password certificate trend SQLite MySQL MariaDB PostgreSQL SQL Server MS-SQL') }[id];
    const box = document.createElement('template');
    if (!own) box.innerHTML = paneFor(id);
    return `${name} ${own ?? `${box.content.textContent} ${[...box.content.querySelectorAll('[title]')].map((x) => x.title).join(' ')}`}`.toLowerCase();
  };
  const hits = () => new Set(TABS().filter(([id, , name]) => !wanted || wordsOf(id, name).includes(wanted)).map(([id]) => id));
  const markTabs = (box) => { const h = hits(); for (const b of box.querySelectorAll('[data-settings-tab]')) { b.classList.toggle('found', Boolean(wanted) && h.has(b.dataset.settingsTab)); b.classList.toggle('missed', !h.has(b.dataset.settingsTab)); } finder?.find(wanted, { keep: true }); };
  const draw = (box) => {
    box.querySelector('.tabs').innerHTML = TABS().map(([id, glyph, name]) => `<button type="button" class="tab ${id === tab ? 'active' : ''}" data-settings-tab="${id}">${icon(glyph)}<span>${escapeHtml(name)}</span></button>`).join('');
    box.querySelector('.settings-pane').dataset.pane = tab;
    box.querySelector('.settings-pane').innerHTML = tab === 'ai' ? '<div class="ai-host"></div>' : tab === 'rules' ? '<div class="rules-pane"></div>' : tab === 'resultsdb' ? '<div class="rdb-host form-rows"></div>' : paneFor(tab);
    if (tab === 'checks') showUpdates(box).catch(ctx.fail);
    if (tab === 'rules') rulesPane(box.querySelector('.rules-pane'));
    if (tab === 'resultsdb') resultsDbPane(box.querySelector('.rdb-host')).catch(ctx.fail);
    if (tab === 'ai') aiPane(box.querySelector('.ai-host'));
    if (wanted) setTimeout(() => markTabs(box));
  };
  /** A colour of the custom theme changed (or all of them): the custom theme is used from then on. */
  const setCustom = (box, patch) => {
    const s = app.settings();
    const base = s.customTheme ?? customFrom(resolveTheme(s.theme === 'custom' ? 'light' : s.theme));
    app.updateSettings({ theme: 'custom', customTheme: { ...base, ...patch } }, { quiet: true });
    draw(box);
  };
  /** The line of the updates follows them while the tab is open. */
  const showUpdates = async (box) => {
    const el = box.querySelector('[data-update-state]');
    while (el?.isConnected) {
      const u = await api('updateState', {});
      if (!el.isConnected) return;
      const [text] = updateLine(u, ctx.state.settings);
      el.textContent = u.open.length && !u.busy ? `${L(`관련된 대상 ${u.open.length}개`, `${u.open.length} target(s) concerned`)} · ${text}` : text;
      el.title = el.textContent;
      box.querySelector('[data-update-now]').disabled = u.busy || ctx.state.settings.lookup === 'off';
      await new Promise((r) => { setTimeout(r, 1000); });
    }
  };
  const setNvd = attempt(async (box, value) => { await api('setKey', { name: 'nvd', value }); ctx.state.nvdKey = Boolean(value); draw(box); await ctx.reload(); });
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
      box.querySelector('.popup-foot').insertAdjacentHTML('afterbegin', `<label class="search-field settings-search">${icon('search')}<input type="search" placeholder="${L('설정 찾기', 'Find a setting')}" aria-label="${L('설정 찾기', 'Find a setting')}" spellcheck="false" autocomplete="off"/></label>`);
      const field = box.querySelector('.settings-search input');
      finder = createFinder(box.querySelector('.settings-pane'));
      field.addEventListener('input', (event) => {
        event.stopPropagation();
        wanted = field.value.trim().toLowerCase();
        const h = hits();
        // The first tab that has it comes up by itself.
        if (wanted && h.size && !h.has(tab)) { tab = [...h][0]; draw(box); }
        markTabs(box);
      });
      field.addEventListener('keydown', (event) => {
        if (event.isComposing) return;
        if (event.key === 'Escape' && field.value) { event.preventDefault(); event.stopPropagation(); field.value = ''; field.dispatchEvent(new Event('input', { bubbles: true })); }
        if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); const list = [...hits()]; if (wanted && list.length) { tab = list[(list.indexOf(tab) + 1) % list.length]; draw(box); } }
      });
      box.addEventListener('keydown', (event) => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') { event.preventDefault(); field.focus(); field.select(); } });

      box.addEventListener('click', (event) => {
        const button = event.target.closest('[data-settings-tab]');
        if (button) { tab = button.dataset.settingsTab; draw(box); return; }
        const other = event.target.closest('[data-open-dialog]');
        if (other) { openDialogKind(other.dataset.openDialog); return; }
        if (event.target.closest('[data-update-now]')) { event.target.closest('button').disabled = true; api('updateNow', {}).catch(ctx.fail); return; }
        if (event.target.closest('[data-nvd-remove]')) { setNvd(box, ''); return; }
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
        if ('nvd' in el.dataset) { if (event.type === 'change' && el.value.trim()) setNvd(box, el.value.trim()); return; }
        const interval = ['updateHours', 'scanHours'].find((k) => el.dataset.f?.startsWith(k));
        if (interval) {
          followInterval(box, interval);
          if (event.type !== 'change') return;
          const v = readInterval(readForm(el.closest('.row')), interval);
          (ctx.state.settings ??= {})[interval] = v;
          attempt(async () => { await api('saveSettings', { settings: { [interval]: v } }); await askAutomatic(); })();
          return;
        }
        if (el.dataset.core && event.type === 'change') {
          const name = el.dataset.core;
          const v = el.type === 'checkbox' ? el.checked : NUMERIC.has(name) ? Number(el.value) : el.value;
          (ctx.state.settings ??= {})[name] = v;
          attempt(async () => { await api('saveSettings', { settings: { [name]: v } }); if (name === 'afterUpdate') await askAutomatic(); })();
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

/** Over the start page when the program starts: the tutorial, an example, or later. */
export async function welcomeDialog(p, size) {
  const rows = [
    ['play', L('튜토리얼: 연습 쇼핑몰을 검사하며 기능을 차례로 봅니다. 도움말 › 튜토리얼 시작 (F11)', 'Tutorial: check a practice shop and see each feature. Help › Start the tutorial (F11)')],
    ['samples', L('예제 20개: 시작 화면의 예제 카드에서 골라 바로 검사합니다.', 'Twenty examples: choose one on the start page, and it is checked at once.')],
    ['userGuide', L('사용 설명서: 도움말 › 사용 설명서 (F1)', 'User’s guide: Help › User’s guide (F1)')],
  ];
  return openDialog({
    id: 'welcome', icon: 'tutorial', ...size, className: 'welcome-dialog',
    body: `<div class="welcome"><div class="about-top"><img class="about-icon small" src="${appIcon}" alt=""/><div class="about-text">
        <div class="about-name">MySecurityChecker <span class="about-version">v${escapeHtml(VERSION())}</span></div>
        <p class="about-description">${L('보안 검사가 처음이라면 튜토리얼부터 시작해 보세요. 대상 추가, 검사, 결과 읽기, 다시 검사, 보고서까지 화면에서 직접 보여 드립니다. 열려 있는 프로젝트는 바뀌지 않습니다.', 'New here? Begin with the tutorial. It shows on the screen how to add a target, check it, read the result, check again and make a report. Your open project is not changed.')}</p></div></div>
      <ul class="welcome-list">${rows.map(([glyph, text]) => `<li>${icon(glyph)}<span>${escapeHtml(text)}</span></li>`).join('')}</ul>
      <label class="welcome-again" title="${L('설정 › 시작 화면에서도 켜고 끌 수 있습니다', 'Also in Settings › Start page')}"><input type="checkbox" data-again ${ctx.settings().showTutorial ? 'checked' : ''}/><span>${L('다시 시작 시 보여주기', 'Show at the next start')}</span></label></div>`,
    buttons: [{ id: 'later', label: L('나중에', 'Later'), icon: 'close' }, { id: 'samples', label: L('예제 고르기', 'Choose an example'), icon: 'samples' }, { id: 'tour', label: L('튜토리얼 시작', 'Start the tutorial'), icon: 'play', primary: true }],
    onMount: (box) => {
      box.querySelector('[data-again]').addEventListener('change', (event) => ctx.updateSettings({ showTutorial: event.target.checked }, { quiet: true }));
      box.querySelector('.button.primary').setAttribute('autofocus', ''); // openDialog looks for it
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
      <p class="about-description muted">Rust · rustls · rusqlite (SQLite) · regex · Tauri 2 · WebView2 / WebKit</p></div>`,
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
