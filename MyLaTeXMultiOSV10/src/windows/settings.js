// The settings. Every choice applies at once; the window always has the same size, whatever the tab.
import { openDialog, confirmDialog } from '../ui/dialog.js';
import { escapeHtml as esc } from '../ui/dom.js';
import { icon } from '../icons.js';
import { T, t, getLanguage, setLanguage } from '../i18n.js';
import { DEFAULTS, ANIMATIONS, ANIMATION_INTERVALS, TRANSITIONS, TRANSITION_EASES, TRANSITION_DEPTHS } from '../domain/settings.js';
import { TRANSITION_ICONS, previewHtml, playPreview, speedButtonsHtml } from '../ui/transition.js';
import { UI_ZOOMS } from '../uizoom.js';
import { CONTRAST_THEMES, LIGHT_THEMES, DARK_THEMES, themeName, customFrom, resolveTheme, CUSTOM_KEYS } from '../themes.js';
import * as native from '../platform/native.js';
import { intervalLabel } from '../startpage.js';
import { SERVICES, serviceOf, modelOf } from '../ai/services.js';
import { keepKey, hasKey, listModels } from '../ai/client.js';
import { packagesPane } from './packages.js';
import { ask } from '../platform/backend.js';

const row = (glyph, label, control, tip = '') => `<div class="row" ${tip ? `title="${esc(tip)}"` : ''}><span class="row-label">${icon(glyph)}<span>${esc(label)}</span></span><span class="row-control">${control}</span></div>`;
const toggle = (key, value) => `<label class="switch-wrap"><input type="checkbox" data-setting="${key}" ${value ? 'checked' : ''}/><span class="switch"></span></label>`;
const options = (value, list) => list.map(([v, label]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(label)}</option>`).join('');
const select = (key, value, list) => `<select data-setting="${key}">${options(value, list)}</select>`;
const number = (key, value, min, max, step = 1, unit = '') => `<input type="number" data-setting="${key}" value="${value}" min="${min}" max="${max}" step="${step}" ${unit ? `data-unit="${esc(unit)}"` : ''}/>`;
const range = (key, value, min, max, step, unit) => `<input type="range" data-setting="${key}" value="${value}" min="${min}" max="${max}" step="${step}"/><output>${value}${unit}</output>`;
const text = (key, value, hint = '') => `<input type="text" data-setting="${key}" value="${esc(value)}" placeholder="${esc(hint)}" spellcheck="false"/>`;
const button = (attr, glyph, label) => `<button type="button" class="small-button" ${attr} title="${esc(label)}">${icon(glyph)}<span>${esc(label)}</span></button>`;
const note = (words, glyph = 'info') => `<p class="settings-note">${icon(glyph)}<span>${esc(words)}</span></p>`;

const TABS = () => [
  ['general', 'gear', T('일반', 'General')], ['editor', 'edit', T('편집기', 'Editor')], ['engine', 'play', T('조판', 'Typesetting')], ['packages', 'embedObject', T('패키지', 'Packages')], ['files', 'save', T('파일', 'Files')], ['ai', 'aiConnect', T('AI 연결', 'AI')], ['link', 'server', T('외부 연결', 'Links')],
  ['appearance', 'palette', T('모양', 'Look')], ['custom', 'diagramThemes', T('사용자 테마', 'Own theme')], ['start', 'home', T('시작 화면', 'Start page')], ['transition', 'layers', T('화면 전환', 'Transitions')],
];
const EFFORTS = () => [['low', T('낮음', 'Low')], ['medium', T('보통', 'Medium')], ['high', T('높음', 'High')], ['xhigh', T('아주 높음', 'Very high')], ['max', T('최대', 'Highest')]];
const CLIENTS = { cursor: 'Cursor', claude: 'Claude Desktop' };

let copiedTheme = '';
/** What the tabs that ask services remember while the window is open. */
const ai = { models: {}, keys: {}, status: '', kind: '', busy: false };
const engines = { list: null };
const link = { about: null, told: '', kind: '' };

function pane(tab, s) {
  const lang = getLanguage();
  const chip = (theme) => `<span class="mini-chip" style="background:${theme.swatch[0]};border-color:${theme.swatch[2]}"><i style="background:${theme.swatch[1]}"></i><i style="background:${theme.swatch[2]}"></i></span>`;
  switch (tab) {
    case 'general': return [
      row('globe', T('언어', 'Language'), select('language', s.language, [['ko', '한국어'], ['en', 'English']])),
      row('uiScale', T('화면 크기', 'Size of the interface'), select('uiZoom', s.uiZoom, UI_ZOOMS.map((z) => [z, `${z} %`]))),
      row('contrastSystem', T('시스템의 고대비 따르기', 'Follow the system’s high contrast'), toggle('followContrast', s.followContrast)),
      row('statusBar', T('상태 표시줄', 'Status bar'), toggle('showStatusBar', s.showStatusBar)),
      row('navigator', T('왼쪽 패널 (도구)', 'Left panel (tools)'), toggle('leftOpen', s.leftOpen)),
      row('inspector', T('오른쪽 패널 (속성)', 'Right panel (properties)'), toggle('rightOpen', s.rightOpen)),
      row('history', T('아래쪽 패널', 'Bottom panel'), toggle('bottomOpen', s.bottomOpen)),
      row('mdBoth', T('미리보기', 'Preview'), toggle('previewOn', s.previewOn)),
      row('mdShow', T('미리보기 자리', 'Place of the preview'), select('previewPlace', s.previewPlace, [['beside', T('글 옆에', 'Beside the text')], ['window', T('따로 띄운 창', 'In its own window')]])),
      row('zoomIn', T('미리보기 배율', 'Zoom of the preview'), select('previewMode', s.previewMode, [['', T('마지막 배율', 'As it was')], ['width', T('폭 맞춤', 'Page width')], ['page', T('쪽 맞춤', 'Whole page')]])),
      row('mdSync', T('커서를 따라가는 미리보기', 'The preview follows the caret'), toggle('previewFollow', s.previewFollow)),
    ].join('');
    case 'editor': return [
      row('font', T('글꼴', 'Font'), text('editorFont', s.editorFont, 'Consolas, D2Coding…')),
      row('fontUp', T('글자 크기', 'Size of letters'), number('editorSize', s.editorSize, 9, 32, 1, 'px')),
      row('lineSpacing', T('줄 간격', 'Height of lines'), select('editorLine', s.editorLine, [1.3, 1.4, 1.5, 1.6, 1.8, 2].map((n) => [n, `${n}`]))),
      row('indentMore', T('들여쓰기 칸 수', 'Spaces of an indent'), select('indentSize', s.indentSize, [1, 2, 3, 4, 8].map((n) => [n, `${n}`]))),
      row('lineNumbers', T('줄 번호', 'Line numbers'), toggle('lineNumbers', s.lineNumbers)),
      row('position', T('커서가 있는 줄 밝히기', 'Light the line of the caret'), toggle('activeLine', s.activeLine)),
      row('wrapText', T('긴 줄 접기', 'Wrap long lines'), toggle('wrap', s.wrap)),
      row('spelling', T('맞춤법 표시 (시스템 사전)', 'Mark spelling (dictionary of the system)'), toggle('spellcheck', s.spellcheck)),
      row('equation', T('수식 위에 포인터를 두면 모양 보이기', 'Show a formula when the pointer is on it'), toggle('mathPreview', s.mathPreview)),
      row('embedObject', T('자동 완성이 패키지도 불러오기', 'Completion loads the package, too'), toggle('snippetsPackages', s.snippetsPackages)),
      row('user', T('지은이 (새 문서에 쓰임)', 'Author (for new documents)'), text('author', s.author)),
    ].join('');
    case 'engine': return [
      row('play', T('엔진', 'Engine'), select('engine', s.engine, [['tectonic', T('내장 엔진 (Tectonic) — 설치할 것 없음', 'Built in (Tectonic) — nothing to install')], ...['pdflatex', 'xelatex', 'lualatex'].map((e) => [e, `${{ pdflatex: 'pdfLaTeX', xelatex: 'XeLaTeX', lualatex: 'LuaLaTeX' }[e]}${engines.list ? (engines.list.some((x) => x.id === e) ? '' : ` — ${T('설치되지 않음', 'not installed')}`) : ''}`])])),
      `<p class="settings-status engine-list">${engines.list ? engines.list.map((e) => `${esc(e.version || e.id)}${e.path && native.desktop ? ` <small>${esc(e.path)}</small>` : ''}`).join('<br/>') : T('찾는 중…', 'Looking…')}</p>`,
      ...(native.desktop ? [row('folder', T('TeX이 있는 폴더 (; 로 나눔)', 'Folders of TeX (; between)'), text('enginePlaces', s.enginePlaces, 'C:\\texlive\\2025\\bin\\windows'))] : []),
      row('refresh', T('저절로 조판하기', 'Typeset by itself'), select('buildOn', s.buildOn, [['save', T('저장할 때', 'When it is saved')], ['type', T('쓰다가 멈출 때마다', 'Whenever you stop typing')], ['off', T('안 함 (F5로만)', 'Never (F5 only)')]])),
      row('downloads', T('필요한 패키지 자동 설치', 'Install missing packages by itself'), toggle('autoPackages', s.autoPackages)),
      row('language', T('한글이 있으면 kotex 넣기', 'Load kotex when there is Korean'), toggle('autoKorean', s.autoKorean)),
      row('noWifi', T('네트워크 쓰지 않기', 'Never use the network'), toggle('offline', s.offline)),
      ...(native.desktop ? [row('pdfExport', T('PDF를 원문 옆에 두기', 'Put the PDF beside the text'), toggle('copyPdf', s.copyPdf)), row('macroShield', T('문서가 다른 프로그램을 실행하게 두기', 'Let documents run other programs'), toggle('shell', s.shell), T('minted 처럼 바깥 프로그램이 필요한 패키지에만 켜세요. 믿는 문서에서만 쓰세요', 'Only for packages that need another program, such as minted, and only with documents you trust'))] : []),
      row('clock', T('오래 걸리면 멈추기', 'Stop when it takes longer than'), select('buildSeconds', s.buildSeconds, [30, 60, 120, 300, 600, 1800].map((n) => [n, n < 60 ? T(`${n}초`, `${n} s`) : T(`${n / 60}분`, `${n / 60} min`)]))),
      ...(s.shell && native.desktop ? [note(T('다른 프로그램 실행이 켜져 있습니다. 받은 문서를 조판하기 전에 끄세요.', 'Documents may run other programs. Switch this off before you typeset a document from someone else.'), 'warning')] : []),
    ].join('');
    case 'packages': return '<div class="packages-host"></div>';
    case 'files': return [
      ...(native.desktop ? [] : [note(T('서버에 있는 문서는 쓰는 대로 저장됩니다.', 'Documents on the server are saved as you write.'))]),
      row('clock', T('복구용 임시 저장', 'Keep a draft'), select('autosaveMinutes', s.autosaveMinutes, [0, 1, 2, 5, 10, 15, 30].map((n) => [n, n ? T(`${n}분마다`, `Every ${n} min`) : T('안 함', 'Never')]))),
      row('recoverDocs', T('저장하지 못한 문서 되살리기', 'Offer documents not saved'), toggle('restoreSession', s.restoreSession)),
      ...(native.desktop ? [row('openInTab', T('탐색기에서 연 파일', 'Files opened from outside'), select('openIn', s.openIn, [['tab', T('새 탭으로', 'In a new tab')], ['window', T('새 창으로', 'In a new window')]]))] : []),
    ].join('');
    case 'ai': return aiPane(s);
    case 'link': return linkPane(s);
    case 'appearance': {
      const tile = (id, lead, name) => `<button type="button" class="mini-theme ${s.theme === id ? 'on' : ''}" data-pick-theme="${id}" role="radio" aria-checked="${s.theme === id}" title="${esc(name)}">${lead}<span>${esc(name)}</span></button>`;
      const group = (glyph, title, list) => `<h4>${icon(glyph)}<span>${esc(title)}</span></h4><div class="mini-themes" role="radiogroup" aria-label="${esc(title)}">${list.map((theme) => tile(theme.id, chip(theme), theme.name[lang])).join('')}</div>`;
      return [
        `<div class="settings-themes">
          <div class="mini-themes top">${tile('system', icon('sun'), themeName('system', lang))}${tile('custom', icon('palette'), themeName('custom', lang))}${CONTRAST_THEMES.map((theme) => tile(theme.id, chip(theme), theme.name[lang])).join('')}</div>
          ${group('moon', T(`어두운 테마 ${DARK_THEMES.length}개`, `${DARK_THEMES.length} dark themes`), DARK_THEMES)}
          ${group('sun', T(`밝은 테마 ${LIGHT_THEMES.length}개`, `${LIGHT_THEMES.length} light themes`), LIGHT_THEMES)}
        </div>`,
        row('font', T('화면 글꼴', 'Font of the interface'), text('fontFamily', s.fontFamily, 'Segoe UI, Malgun Gothic…')),
        row('fontSizePick', T('화면 글자 크기', 'Size of its text'), number('fontSize', s.fontSize, 11, 18, 1, 'px')),
      ].join('');
    }
    case 'custom': {
      const custom = s.customTheme ?? customFrom(resolveTheme(s.theme === 'custom' ? 'light' : s.theme));
      const using = s.theme === 'custom';
      const group = (glyph, title, list) => `<div class="copy-themes" role="group" aria-label="${esc(title)}"><span class="copy-themes-label">${icon(glyph)}<span>${esc(title)}${T('에서 시작하기', ': start from')}</span></span>${list.map((theme) => `<button type="button" class="mini-theme ${copiedTheme === theme.id ? 'on' : ''}" data-custom-copy="${theme.id}" title="${esc(theme.name[lang])}">${chip(theme)}<span>${esc(theme.name[lang])}</span></button>`).join('')}</div>`;
      return [
        `<div class="custom-head"><span class="custom-name">${icon('palette')}<b>${esc(themeName('custom', lang))}</b></span>
          <span class="custom-state ${using ? 'on' : ''}">${icon(using ? 'check' : 'info', 'icon tiny')}<span>${using ? T('쓰는 중', 'In use') : T('쓰지 않는 중', 'Not in use')}</span></span>
          <label class="custom-dark">${icon('moon')}<span>${T('어두운 테마', 'Dark')}</span><span class="switch-wrap"><input type="checkbox" data-custom="dark" ${custom.dark ? 'checked' : ''}/><span class="switch"></span></span></label>
          ${`<button type="button" class="small-button primary-ish" data-custom-use ${using ? 'disabled' : ''}>${icon('check')}<span>${T('이 테마 쓰기', 'Use it')}</span></button>`}
        </div>`,
        `<div class="copy-halves">${group('moon', T('어두운 테마', 'Dark'), DARK_THEMES)}${group('sun', T('밝은 테마', 'Light'), LIGHT_THEMES)}</div>`,
        `<div class="custom-colors">${CUSTOM_KEYS.map((key) => `<label class="custom-color" title="${esc(t(`color.${key}`, null, key))}"><input type="color" data-custom="${key}" value="${custom[key]}"/><span>${esc(t(`color.${key}`, null, key))}</span><code>${esc(custom[key])}</code></label>`).join('')}</div>`,
        `<div class="custom-preview" style="background:${custom.bg};color:${custom.text};border-color:${custom.border}">
          <div class="cp-bar" style="background:${custom.toolbar};border-color:${custom.border}"><b>${T('미리보기', 'Preview')}</b><span class="cp-accent" style="background:${custom.accent};color:${custom.accentText}">${T('저장', 'Save')}</span></div>
          <div class="cp-body" style="background:${custom.chart}"><span>${T('본문의 글자', 'Some text')}</span> <span style="color:${custom.muted}">${T('흐린 글자', 'Muted text')}</span></div>
          <div class="cp-status" style="background:${custom.status};color:${custom.muted};border-color:${custom.border}">${T('1 / 3쪽', 'Page 1 of 3')}</div>
        </div>`,
      ].join('');
    }
    case 'transition': return [
      `<div class="settings-transition"><div class="transition-chips" role="radiogroup" aria-label="${T('화면 전환', 'Transition')}">${TRANSITIONS.map((kind) => `<button type="button" class="anim-chip ${s.transition === kind ? 'active' : ''}" data-pick-transition="${kind}" role="radio" aria-checked="${s.transition === kind}" title="${esc(t(`transition.${kind}Tip`))}">${icon(TRANSITION_ICONS[kind])}<span>${esc(t(`transition.${kind}`))}</span></button>`).join('')}</div>
        <div class="transition-side">${previewHtml({ start: T('시작 화면', 'Start page'), editor: T('편집 화면', 'Editor') })}
        <button type="button" class="button" data-transition-preview>${icon('play')}<span>${T('미리보기', 'Preview')}</span></button></div></div>`,
      row('speed', T('빠르기', 'Speed'), speedButtonsHtml(s.transitionMs, 'data-pick-speed', t, esc)),
      row('clock', T('걸리는 시간', 'Time'), number('transitionMs', s.transitionMs, 200, 2000, 50, 'ms')),
      row('routeCurved', T('움직임', 'Movement'), select('transitionEase', s.transitionEase, TRANSITION_EASES.map((v) => [v, t(`ease.${v}`)]))),
      row('layers', T('깊이', 'Depth'), select('transitionDepth', s.transitionDepth, TRANSITION_DEPTHS.map((v) => [v, t(`depth.${v}`)]))),
      row('home', T('시작 화면으로 돌아갈 때도', 'Also on the way back'), toggle('transitionBack', s.transitionBack)),
      row('launcher', T('시작 화면에 이 카드 두기', 'A card for it on the start page'), toggle('startShowTransition', s.startShowTransition)),
    ].join('');
    case 'start': return [
      row('home', T('시작 화면 보이기', 'Show the start page'), toggle('showStartPage', s.showStartPage)),
      row('tutorial', T('시작할 때 튜토리얼 묻기', 'Offer the tutorial at the start'), toggle('askTutorial', s.askTutorial)),
      row('recent', T('최근 문서 보이기', 'Show recent documents'), toggle('startShowRecent', s.startShowRecent)),
      row('list', T('최근 문서 수', 'How many of them'), number('startRecentCount', s.startRecentCount, 3, 30)),
      row('sparkles', T('배경 카드 보이기', 'A card for the background'), toggle('startShowBackground', s.startShowBackground)),
      row('play', T('배경', 'Background'), select('backgroundKind', s.backgroundKind, [['animated', T('움직이는 배경', 'Moving')], ['still', T('멈춘 배경', 'Still')]])),
      row('animWaves', T('배경 그림', 'Picture'), select('animation', s.animation, ANIMATIONS.map((kind) => [kind, t(`animation.${kind}`)]))),
      row('speed', T('배경의 빠르기', 'Its speed'), range('animationSpeed', s.animationSpeed, 0, 100, 10, '%')),
      row('opacity', T('카드의 불투명도', 'Opacity of the cards'), range('startCardOpacity', s.startCardOpacity, 20, 100, 5, '%')),
      row('clock', T('배경 바꾸기', 'Change it'), select('animationInterval', s.animationInterval, ANIMATION_INTERVALS.map((n) => [n, intervalLabel(n)]))),
      row('dice', T('시작할 때마다 다른 배경', 'Another one at each start'), toggle('animationRandom', s.animationRandom)),
    ].join('');
    default: return '';
  }
}

function aiPane(s) {
  const id = s.aiService;
  const v = serviceOf(id);
  const model = modelOf(s);
  const models = [...new Set([model, ...v.models, ...(ai.models[id] ?? [])].filter(Boolean))];
  const known = ai.keys[id];
  return [
    row('aiConnect', T('서비스', 'Service'), `<div class="ai-services" role="radiogroup" aria-label="${T('AI 서비스', 'AI service')}">${SERVICES.map((x) => `<button type="button" class="mini-theme ${x.id === id ? 'on' : ''}" data-ai-service="${x.id}" role="radio" aria-checked="${x.id === id}">${icon(x.id === 'claude' ? 'aiWrite' : x.key ? 'aiConnect' : 'server')}<span>${esc(x.id === 'custom' ? T('직접 입력', 'Custom') : x.name)}</span></button>`).join('')}</div>`),
    row('aiPanel', T('모델', 'Model'), `<span class="settings-inline"><input type="text" data-ai-model list="ai-models" value="${esc(model)}" placeholder="${T('모델 이름', 'Name of the model')}" spellcheck="false"/><datalist id="ai-models">${models.map((m) => `<option value="${esc(m)}"></option>`).join('')}</datalist>${models.length > 1 ? `<select data-ai-pick aria-label="${T('모델 고르기', 'Choose a model')}">${options(model, models.map((m) => [m, m]))}</select>` : ''}${button('data-ai="models"', 'refresh', T('목록 받기', 'Get the list'))}</span>`),
    v.key ? row('key', T('API 키', 'API key'), `<span class="settings-inline"><input type="password" data-ai-key autocomplete="off" placeholder="${known ? T('저장되어 있음 — 바꾸려면 새 키', 'Kept — type a new one to change it') : T('키를 붙여 넣으세요', 'Paste the key')}"/>${button('data-ai="key"', 'save', T('저장', 'Keep'))}${known ? button('data-ai="forget"', 'trash', T('지우기', 'Forget')) : v.page ? button('data-ai="page"', 'link', T('키 만들기', 'Get a key')) : ''}</span>`) : '',
    row('link', T('주소', 'Address'), `<input type="text" data-ai-url value="${esc(s.aiUrls[id] || v.url)}" placeholder="https://…/v1" spellcheck="false"/>`),
    v.api === 'messages' ? row('speed', T('생각의 깊이', 'Effort'), select('aiEffort', s.aiEffort, EFFORTS())) : '',
    row('eye', T('생각하는 과정 보이기', 'Show what it thinks'), toggle('aiThinking', s.aiThinking)),
    row('macroShield', T('문서를 바꾸기 전에 묻기', 'Ask before it changes the document'), toggle('aiConfirm', s.aiConfirm)),
    row('edit', T('늘 지킬 지시', 'Always keep in mind'), `<textarea data-setting="aiInstructions" rows="2" placeholder="${T('예: 존댓말로 쓰고, 표는 가운데로 맞춘다', 'e.g. Write formally, centre tables')}">${esc(s.aiInstructions)}</textarea>`),
    row('aiTest', T('연결 확인', 'Test'), `<span class="settings-inline">${button('data-ai="test"', 'aiTest', T('연결해 보기', 'Try it'))}<span class="settings-status ${ai.kind}" data-ai-status>${esc(ai.status)}</span></span>`),
    note(native.desktop ? T('키는 운영체제의 자격 증명 저장소에만 두며 화면이나 파일에는 남기지 않습니다. AI에게 시킨 일에 필요한 문서 내용은 고른 서비스로 보내집니다.', 'Keys are kept in the credential store of the system only. What a task needs of the document is sent to the chosen service.') : T('브라우저에서는 키를 이 탭이 열려 있는 동안만 기억합니다. AI에게 시킨 일에 필요한 문서 내용은 고른 서비스로 보내집니다.', 'In a browser the key is remembered only while this tab is open. What a task needs of the document is sent to the chosen service.'), 'lock'),
  ].join('');
}
function linkPane(s) {
  if (!native.desktop) return note(T('다른 AI 프로그램은 설치한 데스크톱 프로그램에만 연결할 수 있습니다.', 'Other AI programs can be connected to the installed desktop program only.'));
  const a = link.about;
  const entry = (k) => row(k === 'claude' ? 'aiWrite' : 'aiConnect', CLIENTS[k], `<span class="settings-inline"><span class="settings-status ${a?.[k] ? 'ok' : ''}">${a?.[k] ? T('등록됨', 'Registered') : T('등록되지 않음', 'Not registered')}</span>${a?.[k] ? button(`data-link="off-${k}"`, 'trash', T('등록 지우기', 'Remove')) : button(`data-link="on-${k}"`, 'plus', T('등록하기', 'Register'))}</span>`);
  return [
    row('server', T('외부 AI의 실행 허용 (MCP)', 'Let other AI run this (MCP)'), toggle('mcpOn', s.mcpOn)),
    row('edit', T('문서를 바꾸는 것도 허용', 'They may change documents'), toggle('mcpWrite', s.mcpWrite)),
    entry('claude'), entry('cursor'),
    row('mdCode', 'Claude Code', `<span class="settings-status">${T('터미널에서 한 번 실행', 'Run once in a terminal')}</span>` + button('data-link="copy-code"', 'copy', T('명령 복사', 'Copy the command'))),
    `<pre class="link-code">${esc(a?.code ?? '')}</pre>`,
    row('gear', T('그 밖의 프로그램', 'Other programs'), `<span class="settings-status">${T('설정 파일에 붙여 넣기', 'Paste into its settings')}</span>` + button('data-link="copy-json"', 'pasteText', T('설정 복사', 'Copy the entry'))),
    `<p class="settings-status ${link.kind}" role="status">${esc(link.told)}</p>`,
    note(T('등록한 다음 그 프로그램을 다시 시작하세요. 이 프로그램이 열려 있고 위의 스위치가 켜져 있을 때만, 이 컴퓨터 안에서만 연결됩니다.', 'Start that program again after registering. They connect on this computer only, while this program is open and the switch above is on.')),
  ].join('');
}

const NUMERIC = new Set(['uiZoom', 'fontSize', 'editorSize', 'editorLine', 'indentSize', 'buildSeconds', 'autosaveMinutes', 'transitionMs', 'startRecentCount', 'animationSpeed', 'startCardOpacity', 'animationInterval']);

export async function settings({ tab: first = '', name = '' }, host, { width, height }) {
  let tab = TABS().some(([id]) => id === first) ? first : 'general';
  let box = null;
  let packages = null; const now = () => host.settings();
  const draw = () => {
    if (!box?.isConnected) return;
    box.querySelector('.tabs').innerHTML = TABS().map(([id, glyph, name]) => `<button type="button" class="tab ${id === tab ? 'active' : ''}" data-settings-tab="${id}" role="tab" aria-selected="${id === tab}">${icon(glyph)}<span>${esc(name)}</span></button>`).join('');
    box.querySelector('.settings-pane').innerHTML = pane(tab, now());
    box.querySelector('.popup-head h2 span').textContent = T('설정', 'Settings');
    box.querySelector('[data-dialog-button="reset"] span').textContent = T('기본값으로', 'Defaults');
    box.querySelector('.popup-foot [data-dialog-button="close"] span').textContent = T('닫기', 'Close');
    if (tab === 'ai') learnKey(); if (tab === 'link') learnLinks(); if (tab === 'engine') learnEngines(); if (tab === 'packages') { packages = packagesPane(box.querySelector('.packages-host'), host, name); name = ''; }
  };
  const set = (patch, again = true) => { host.update(patch); if ('language' in patch) setLanguage(patch.language); if (again) draw(); };
  const setCustom = (patch) => {
    const s = now();
    set({ theme: 'custom', customTheme: { ...(s.customTheme ?? customFrom(resolveTheme(s.theme === 'custom' ? 'light' : s.theme))), ...patch } });
  };
  const preview = () => { const s = now(); playPreview(box.querySelector('.transition-preview'), { kind: s.transition, duration: s.transitionMs, ease: s.transitionEase, depth: s.transitionDepth }); };

  function status(words, kind = '') { ai.status = words; ai.kind = kind; const el = box.querySelector('[data-ai-status]'); if (el) { el.textContent = words; el.title = words; el.className = `settings-status ${kind}`; } }
  async function learnKey() { const id = now().aiService; if (id in ai.keys) return; ai.keys[id] = false; ai.keys[id] = await hasKey(id).catch(() => false); if (ai.keys[id] && tab === 'ai') draw(); }
  async function learnEngines() { const places = now().enginePlaces; if (engines.list && engines.places === places) return; engines.places = places; engines.list = await ask('engines', { places: places.split(/[;\n]/).map((x) => x.trim()).filter(Boolean) }).catch(() => []); if (tab === 'engine') draw(); }
  async function learnLinks() { if (!native.desktop || link.about) return; try { link.about = await native.invokeCommand('link_about'); if (tab === 'link') draw(); } catch (error) { link.told = String(error); link.kind = 'error'; } }
  async function aiClick(what) {
    const id = now().aiService;
    const typed = box.querySelector('[data-ai-key]')?.value.trim() ?? '';
    if (what === 'page') { native.openExternal(serviceOf(id).page); return; }
    if (what === 'key' || what === 'forget') {
      if (what === 'key' && !typed) { box.querySelector('[data-ai-key]').focus(); return; }
      await keepKey(id, what === 'key' ? typed : '');
      ai.keys[id] = what === 'key';
      draw(); status(what === 'key' ? T('키를 저장했습니다', 'The key is kept') : T('키를 지웠습니다', 'The key is gone'), 'ok');
      return;
    }
    status(T('연결하는 중…', 'Connecting…'));
    try {
      const list = await listModels(now(), id, typed || null);
      ai.models[id] = list;
      if (typed) { await keepKey(id, typed); ai.keys[id] = true; }
      const model = modelOf(now());
      if (!model && list.length) host.update({ aiModels: { ...now().aiModels, [id]: list[0] } });
      draw();
      if (model && list.length && !list.includes(model)) status(T(`연결됐지만 ‘${model}’ 모델이 목록에 없습니다`, `Connected, but there is no model “${model}”`), 'error'); else status(T(`연결됐습니다 — 모델 ${list.length}개`, `Connected — ${list.length} models`), 'ok');
    } catch (error) { status(String(error?.message ?? error), 'error'); }
  }
  async function linkClick(what) {
    const [verb, which] = what.split('-');
    try {
      if (verb === 'copy') { await native.clipboardWrite(link.about[which]); link.told = T('복사했습니다.', 'Copied.'); } else {
        await native.invokeCommand('link_enter', { which, on: verb === 'on' });
        link.about = await native.invokeCommand('link_about');
        link.told = verb === 'on' ? T(`${CLIENTS[which]}에 등록했습니다. ${CLIENTS[which]}를 다시 시작하세요.`, `Registered. Start ${CLIENTS[which]} again.`) : T(`${CLIENTS[which]}에서 지웠습니다.`, `Removed from ${CLIENTS[which]}.`);
      }
      link.kind = 'ok';
    } catch (error) { link.told = String(error?.message ?? error); link.kind = 'error'; }
    draw();
  }

  await openDialog({
    id: 'settings', title: T('설정', 'Settings'), icon: 'gear', width, height, className: 'settings-dialog',
    body: '<div class="tabs" role="tablist"></div><div class="settings-pane form-rows"></div>',
    buttons: [{ id: 'reset', label: T('기본값으로', 'Defaults'), icon: 'refresh', danger: true }, { id: 'close', label: T('닫기', 'Close'), icon: 'check', primary: true }],
    onMount: (el) => {
      box = el;
      draw();
      box.addEventListener('click', (event) => {
        const hit = (name) => event.target.closest(`[data-${name}]`);
        const go = hit('settings-tab');
        if (go) { tab = go.dataset.settingsTab; draw(); return; }
        const theme = hit('pick-theme')?.dataset.pickTheme;
        if (theme) { if (theme === 'custom') setCustom({}); else set({ theme }); return; }
        if (hit('custom-use')) { setCustom({}); return; }
        const copy = hit('custom-copy');
        if (copy) { copiedTheme = copy.dataset.customCopy; setCustom(customFrom(resolveTheme(copiedTheme))); return; }
        const move = hit('pick-transition');
        if (move) { set({ transition: move.dataset.pickTransition }); preview(); return; }
        if (hit('transition-preview')) { preview(); return; }
        const speed = hit('pick-speed');
        if (speed) { set({ transitionMs: Number(speed.dataset.pickSpeed) }); preview(); return; }
        const service = hit('ai-service');
        if (service) { ai.status = ''; set({ aiService: service.dataset.aiService }); return; }
        const act = hit('ai')?.dataset.ai;
        if (act) { aiClick(act).catch((error) => status(String(error?.message ?? error), 'error')); return; }
        const l = hit('link')?.dataset.link;
        if (l) linkClick(l);
      });
      const apply = (event) => {
        const e = event.target;
        const id = now().aiService;
        if (event.type === 'change') {
          if (e.matches('[data-ai-model], [data-ai-pick]')) { set({ aiModels: { ...now().aiModels, [id]: e.value.trim() } }); return; }
          if (e.matches('[data-ai-url]')) { const v = e.value.trim(); set({ aiUrls: { ...now().aiUrls, [id]: v === serviceOf(id).url ? '' : v } }); return; }
        }
        if (e.dataset.custom) {
          const value = e.type === 'checkbox' ? e.checked : e.value;
          // While a colour is dragged the theme follows; the tab is drawn again when the choice is made.
          if (event.type === 'input' && e.type === 'color') {
            const s = now();
            set({ theme: 'custom', customTheme: { ...(s.customTheme ?? customFrom(resolveTheme(s.theme === 'custom' ? 'light' : s.theme))), [e.dataset.custom]: value } }, false);
            const code = e.parentElement.querySelector('code');
            if (code) code.textContent = value;
          } else if (event.type === 'change') setCustom({ [e.dataset.custom]: value });
          return;
        }
        const key = e.dataset.setting;
        if (!key) return;
        const raw = e.type === 'checkbox' ? e.checked : e.value;
        const value = NUMERIC.has(key) ? Number(raw) : raw;
        if (e.type === 'range') (e.closest('.range-stepper') ?? e).nextElementSibling.textContent = `${value}%`;
        if (event.type === 'input' && e.type !== 'range') return;
        set({ [key]: value }, ['language', 'theme', 'fontSize', 'fontFamily', 'enginePlaces', 'shell'].includes(key));
        if (['transitionMs', 'transitionEase', 'transitionDepth'].includes(key)) {
          for (const b of box.querySelectorAll('[data-pick-speed]')) b.classList.toggle('active', Number(b.dataset.pickSpeed) === now().transitionMs);
          preview();
        }
      };
      box.addEventListener('change', apply);
      box.addEventListener('input', apply);
    },
    onButton: async (id) => {
      if (id !== 'reset') return true;
      if (await confirmDialog({ title: T('기본값으로', 'Defaults'), message: T('모든 설정을 처음 값으로 되돌릴까요?', 'Put every setting back as it was at first?'), detail: T('저장된 API 키는 그대로 둡니다.', 'API keys are kept.'), yes: T('되돌리기', 'Put back'), danger: true, icon: 'refresh' }) === 'yes') set({ ...DEFAULTS, language: now().language });
      return false;
    },
  });
  packages?.stop(); return null;
}
