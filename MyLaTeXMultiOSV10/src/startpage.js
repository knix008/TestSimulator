// The start page: a moving background behind a board of cards that can be moved and resized - what to do,
// the recent documents, the templates and how the window looks. Opening anything turns the window
// over to the editor.
import { icon, animationIcon } from './icons.js';
import { T, t, getLanguage } from './i18n.js';
import { escapeHtml as esc } from './ui/dom.js';
import { startBoard } from './ui/startboard.js';
import { AnimatedBackground, ANIMATION_KINDS } from './ui/background.js';
import { TRANSITION_ICONS, playPreview, previewHtml, speedButtonsHtml } from './ui/transition.js';
import { ANIMATION_INTERVALS, ANIMATIONS, TRANSITIONS, TRANSITION_EASES, TRANSITION_DEPTHS, storeSettings } from './domain/settings.js';
import { themeNow } from './themes.js';
import { switchFlag } from './flags.js';
import { fileIcon } from './files.js';
import { baseName, desktop } from './platform/native.js';
import { ask } from './platform/backend.js';

const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';
export const intervalLabel = (n) => (!n ? T('안 바꿈', 'Never') : n < 60 ? T(`${n}초마다`, `Every ${n} s`) : T(`${n / 60}분마다`, `Every ${n / 60} min`));

function card(id, glyph, title, body, extra = '') {
  return `<section class="start-card start-card-${id} ${id}" data-card="${id}" aria-label="${esc(title)}"><h2><button type="button" class="card-handle" data-card-handle="${id}" title="${T('끌어서 옮기기', 'Drag to move')}" aria-label="${T('끌어서 옮기기', 'Drag to move')}">${icon('moveLines')}</button>${icon(glyph)}<span class="start-card-title">${esc(title)}</span><span class="grow"></span>${extra}</h2><div class="card-body">${body}</div><span class="card-resize" data-card-resize="${id}" title="${T('끌어서 크기 조절 (두 번 누르면 자동)', 'Drag to resize (double click: automatic)')}">${GRIP}</span></section>`;
}
const tile = (start, glyph, label, tip, { value = '', cls = 'start-tile', extra = '' } = {}) => `<button type="button" class="${cls}" data-start="${start}" data-value="${esc(value)}" title="${esc(tip)}">${extra || icon(glyph)}<b>${esc(label)}</b><small>${esc(tip)}</small></button>`;

function actions(app) {
  const list = [
    ['new', 'fileNew', T('새 문서', 'New document'), T('예제에서 골라 시작', 'Start from a template')], ...(desktop ? [['openFolder', 'folder', T('폴더 열기', 'Open a folder'), T('여러 파일로 된 문서', 'A document of many files')]] : [app.server && !app.server.local ? ['account', 'key', T('계정', 'Account'), T('암호와 사용자', 'Password and users')] : ['packages', 'embedObject', T('패키지', 'Packages'), T('찾기, 설치, 삭제', 'Find, install, remove')]]),
    ['open', 'folderOpen', desktop ? T('파일 열기', 'Open a file') : T('올리기', 'Upload'), desktop ? T('.tex, .zip, PDF, PS, EPS', '.tex, .zip, PDF, PS, EPS') : T('ZIP 프로젝트, .tex, PDF, PS', 'A ZIP project, .tex, PDF, PS')], ...(desktop ? [['packages', 'embedObject', T('패키지', 'Packages'), T('찾기, 설치, 삭제', 'Find, install, remove')]] : [['engineSettings', 'speed', T('조판 엔진', 'Engine'), T('엔진과 자동 조판', 'Engine and when it runs')]]),
    ['aiSettings', 'aiPanel', T('AI 연결', 'AI connection'), T('서비스, 모델, 키 설정', 'Service, model and key')], ['tutorial', 'tutorial', T('튜토리얼', 'Tutorial'), T('편집기에서 단계별로', 'Step by step in the editor')],
    ['guide', 'userGuide', T('사용 설명서', "User's guide"), T('모든 기능 설명', 'Everything explained')], ['settings', 'gear', T('설정', 'Settings'), T('모양과 동작 바꾸기', 'How it looks and works')],
    ['language', 'globe', getLanguage() === 'ko' ? 'English' : '한국어', T('화면 언어 바꾸기', 'Language of the program'), { extra: `<span class="flag-slot">${switchFlag(getLanguage())}</span>` }], ['shortcuts', 'keyboard', T('단축키', 'Shortcuts'), T('모든 단축키 목록', 'Every key in one list')], ['themeMenu', 'palette', T('테마', 'Theme'), T('색과 모양 고르기', 'Colours and look')], ['about', 'info', T('정보', 'About'), T('버전과 만든 이', 'Version and author')],
  ];
  return `<div class="start-actions">${list.map(([id, glyph, label, tip, more]) => tile('command', glyph, label, tip, { value: id, ...more })).join('')}</div>`;
}
const when = (ms) => new Date(ms).toLocaleDateString(getLanguage() === 'ko' ? 'ko-KR' : 'en-GB', { month: 'short', day: 'numeric' });
/** The files opened last (desktop), or the projects of this user on the server. */
function recent(app) {
  if (!desktop) {
    const list = [...app.webProjects].sort((a, b) => b.changed - a.changed); const b = (what, r, glyph, label) => `<button class="icon-button" data-start="${what}" data-value="${esc(r.root)}" title="${esc(label)}" aria-label="${esc(label)}">${icon(glyph)}</button>`;
    return `<div class="start-list">${list.map((r) => `<div class="start-row"><button class="start-link" data-start="project" data-value="${esc(r.root)}" title="${esc(r.name)}">${icon('texFile')}<span class="name">${esc(r.name)}</span><span class="path">${[r.role === 'owner' ? '' : esc(r.owner ?? ''), r.people > 1 ? T(`${r.people}명`, `${r.people} people`) : '', when(r.changed > 1e12 ? r.changed : r.changed * 1000)].filter(Boolean).join(' · ')}</span></button>${r.role === 'owner' ? `${b('project-rename', r, 'edit', T('이름 바꾸기', 'Rename'))}${b('project-copy', r, 'copy', T('사본 만들기', 'Make a copy'))}${b('project-delete', r, 'trash', T('지우기', 'Delete'))}` : b('project-leave', r, 'exit', T('나가기', 'Leave'))}</div>`).join('') || `<div class="start-empty">${icon('info')}<span>${T('만든 문서가 여기에 나옵니다', 'Your documents are listed here')}</span></div>`}</div>`;
  }
  const list = app.recent.slice(0, app.settings.startRecentCount);
  const rows = list.length ? list.map((r) => `<div class="start-row" title="${esc(r.path)}"><button class="start-link" data-start="recent" data-value="${esc(r.path)}">${icon(fileIcon(r.path))}<span class="name">${esc(baseName(r.path))}</span><span class="path">${esc(r.path)}</span></button><button class="icon-button" data-start="forget" data-value="${esc(r.path)}" title="${T('목록에서 빼기', 'Take off the list')}" aria-label="${T('목록에서 빼기', 'Take off the list')}">${icon('close')}</button></div>`).join('')
    : `<div class="start-empty">${icon('info')}<span>${T('최근에 연 문서가 여기에 나옵니다', 'Documents you open are listed here')}</span></div>`;
  return `<div class="start-list">${rows}</div>`;
}
/** The templates under their subjects; "all" or one subject. */
function samples(app, group) {
  const groups = app.sampleGroups(); const list = groups.flatMap((g) => g.samples.map((s) => ({ ...s, g })));
  const some = group ? list.filter((s) => s.g.id === group) : list;
  return `<div class="template-grid template-all sample-grid n${some.length}">${some.map((s) => tile('sample', 'texFile', s.name, s.about || s.g.name, { value: s.id, cls: 'start-tile template-tile', extra: `<img class="template-thumb ${s.wide ? 'wide' : ''}" src="assets/thumbs/${s.id}-${getLanguage()}.png" ${s.wide ? 'width="124" height="70"' : 'width="88" height="124"'} alt="" loading="lazy" decoding="async" draggable="false"/>` })).join('')}</div>`;
}
function background(s) {
  return `<div class="anim-chips bg-grid" role="radiogroup">${ANIMATION_KINDS.map((k) => { const on = s.animation === k && s.backgroundKind === 'animated'; const name = esc(t(`animation.${k}`)); return `<button class="anim-chip bg-tile ${on ? 'active on' : ''}" data-start="animation" data-value="${k}" role="radio" aria-checked="${on}" title="${name}">${icon(animationIcon(k))}<span>${name}</span></button>`; }).join('')}</div>
    <div class="start-controls">
      <button class="start-btn" data-start="shuffle">${icon('dice')}<span>${T('아무거나', 'Any')}</span></button>
      <button class="start-btn" data-start="still">${icon(s.backgroundKind === 'animated' ? 'pause' : 'play')}<span>${s.backgroundKind === 'animated' ? T('멈추기', 'Stop') : T('움직이기', 'Move')}</span></button>
      <label class="start-speed">${icon('speed')}<span>${T('빠르기', 'Speed')}</span><input type="range" min="0" max="100" step="10" value="${s.animationSpeed}" data-start-set="animationSpeed" aria-label="${T('빠르기', 'Speed')}"/><output>${s.animationSpeed}%</output></label>
      <label class="start-speed">${icon('opacity')}<span>${T('카드 진하기', 'Cards')}</span><input type="range" min="20" max="100" step="5" value="${s.startCardOpacity}" data-start-set="startCardOpacity" aria-label="${T('카드 진하기', 'Cards')}"/><output>${s.startCardOpacity}%</output></label>
      <label class="start-interval">${icon('clock')}<span>${T('자동으로 바꾸기', 'Change by itself')}</span><select data-start-set="animationInterval" data-icon="clock" aria-label="${T('자동으로 바꾸기', 'Change by itself')}">${ANIMATION_INTERVALS.map((n) => `<option value="${n}" ${s.animationInterval === n ? 'selected' : ''}>${intervalLabel(n)}</option>`).join('')}</select></label>
      <label class="start-check"><input type="checkbox" data-start-set="animationRandom" ${s.animationRandom ? 'checked' : ''}/><span>${T('무작위로', 'At random')}</span></label>
    </div>`;
}
export function transitionBody(s) {
  const options = (list, prefix, value) => list.map((v) => `<option value="${v}" ${v === value ? 'selected' : ''}>${esc(t(`${prefix}.${v}`))}</option>`).join('');
  const names = { ease: T('움직임', 'Movement'), depth: T('깊이', 'Depth'), ms: T('시간', 'Time') };
  return `<div class="transition-card"><div class="transition-side">${previewHtml({ start: T('시작', 'Start'), editor: T('편집', 'Editor') })}<button type="button" class="start-btn" data-start="preview">${icon('play')}<span>${T('미리 보기', 'Preview')}</span></button></div>
    <div class="transition-main"><div class="transition-chips" role="radiogroup">${TRANSITIONS.map((k) => `<button type="button" class="anim-chip ${s.transition === k ? 'active' : ''}" data-start="transition" data-value="${k}" role="radio" aria-checked="${s.transition === k}">${icon(TRANSITION_ICONS[k])}<span>${esc(t(`transition.${k}`))}</span></button>`).join('')}</div>
    <div class="transition-controls"><span class="speed-row">${icon('speed')}<span>${T('빠르기', 'Speed')}</span>${speedButtonsHtml(s.transitionMs, 'data-start-ms', t, esc)}</span>
      <label>${icon('clock')}<span>${names.ms}</span><input type="range" min="200" max="2000" step="50" value="${s.transitionMs}" data-start-set="transitionMs" aria-label="${names.ms}"/><output>${s.transitionMs} ms</output></label>
      <label>${icon('routeCurved')}<span>${names.ease}</span><select data-start-set="transitionEase" data-icon="routeCurved" aria-label="${names.ease}">${options(TRANSITION_EASES, 'ease', s.transitionEase)}</select></label>
      <label>${icon('layers')}<span>${names.depth}</span><select data-start-set="transitionDepth" data-icon="layers" aria-label="${names.depth}">${options(TRANSITION_DEPTHS, 'depth', s.transitionDepth)}</select></label>
      <label class="start-check"><input type="checkbox" data-start-set="transitionBack" ${s.transitionBack ? 'checked' : ''}/><span>${T('돌아올 때도', 'On the way back too')}</span></label></div></div></div>`;
}

export function makeStart(app) {
  let host = null; let board = null; let moving = null; let timer = 0; let group = '';
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function mount(el) {
    hidden(); host = el;
    host.addEventListener('click', click); host.addEventListener('input', input); host.addEventListener('change', input);
  }
  function html() {
    const s = app.settings; const groups = app.sampleGroups(); const n = groups.reduce((a, g) => a + g.samples.length, 0);
    const doc = (id, glyph, label) => `<button class="button big doc-button" data-start="command" data-value="${id}" title="${esc(label)}">${icon(glyph)}<span>${esc(label)}</span></button>`;
    const filter = `<select data-start-group data-icon="filter" aria-label="${T('종류', 'Subject')}"><option value="">${T(`모든 예제 (${n})`, `All examples (${n})`)}</option>${groups.map((g) => `<option value="${g.id}" data-icon="${g.icon}" ${g.id === group ? 'selected' : ''}>${esc(g.name)} (${g.samples.length})</option>`).join('')}</select>`;
    const clear = desktop && app.recent.length ? `<button class="small-button danger" data-start="clear" title="${T('목록 비우기', 'Clear the list')}">${icon('clearHistory')}<span>${T('비우기', 'Clear')}</span></button>` : '';
    return `<canvas class="start-bg" aria-hidden="true"></canvas><div class="start-scroll"><div class="start-inner" style="--start-card-alpha:${s.startCardOpacity}%">
      <div class="start-tools"><label class="start-btn start-startup check-row"><input type="checkbox" data-start-set="showStartPage" ${s.showStartPage ? 'checked' : ''}/><span>${T('시작할 때 이 화면 보이기', 'Show this page at the start')}</span></label>
        <button class="start-btn" data-start="start-settings">${icon('gear')}<span>${T('시작 화면 설정', 'Start page settings')}</span></button><button class="start-btn" data-start="arrange">${icon('autoArrange')}<span>${T('카드 정돈', 'Tidy the cards')}</span></button></div>
      ${app.docs.length ? `<div class="start-banner">${icon('fileNew')}<span>${T(`열린 문서 ${app.docs.length}개`, `${app.docs.length} ${app.docs.length === 1 ? 'document' : 'documents'} open`)}</span><button class="small-button" data-start="back">${icon('edit')}<span>${T('편집으로 돌아가기', 'Back to the editor')}</span></button></div>` : ''}
      <div class="start-hero-fixed"><section class="start-card start-card-hero hero start-hero bare" data-card="hero"><div class="card-body"><img src="assets/icon-256.png" alt="" class="start-icon"/><div class="start-hero-text"><h1><span>MyLaTeX</span> <small>v${app.version}</small></h1><p>${T('LaTeX 문서를 쓰면서 바로 미리 보고, PDF와 PostScript로 만듭니다', 'Write LaTeX beside its pages, and make PDF and PostScript of it')}</p></div>
        <div class="start-hero-actions"><div class="start-docs" role="group">${doc('guide', 'userGuide', T('사용 설명서', "User's guide"))}${doc('shortcuts', 'keyboard', T('단축키', 'Shortcuts'))}</div><button class="button big" data-start="command" data-value="open">${icon('folderOpen')}<span>${T('열기', 'Open')}</span></button><button class="button primary big" data-start="command" data-value="new">${icon('fileNew')}<span>${T('새 문서', 'New document')}</span></button></div></div></section></div>
      <div class="start-board">${[card('actions', 'launcher', T('시작하기', 'Begin'), actions(app)), s.startShowRecent ? card('recent', desktop ? 'recent' : 'folder', desktop ? T('최근 문서', 'Recent documents') : T('내 문서', 'My documents'), recent(app), clear) : '', card('samples', 'template', T('예제', 'Examples'), samples(app, group), filter), s.startShowBackground ? card('background', 'sparkles', T('배경', 'Background'), background(s)) : '', s.startShowTransition ? card('transition', 'layers', T('화면 바뀜', 'Screen change'), transitionBody(s)) : ''].join('')}</div>
      <footer class="start-foot">${icon('info')}<span class="grow">MyLaTeX v${app.version}</span><span class="muted">© SHKWON</span></footer></div></div>`;
  }
  function render() {
    if (!host) return;
    const top = host.querySelector('.start-scroll')?.scrollTop ?? 0;
    board?.destroy(); host.innerHTML = html();
    board = startBoard(host.querySelector('.start-board'), { saved: app.settings.startLayout, reduced: reduced(), onSave: (layout) => { app.settings.startLayout = layout; storeSettings(localStorage, app.settings); } });
    host.querySelector('.start-scroll').scrollTop = top;
    if (moving) paint();
  }
  const colors = () => { const th = themeNow(app.settings); return { bg: th.colors.bg, accent: th.colors.accent, text: th.colors.text, dark: th.dark, danger: '#e5484d' }; };
  function paint() {
    moving?.destroy(); moving = null; clearTimeout(timer);
    const canvas = host.querySelector('.start-bg'); const s = app.settings;
    if (!canvas) return;
    moving = new AnimatedBackground(canvas, { colors, speed: () => app.settings.animationSpeed / 100, kind: s.animation, vivid: true });
    if (s.backgroundKind === 'animated' && !globalThis.__mylatexStill) moving.start(); else moving.draw();
    if (s.animationInterval && s.backgroundKind === 'animated') timer = setTimeout(() => { const n = ANIMATIONS.length; app.set({ animation: ANIMATIONS[s.animationRandom ? Math.floor(Math.random() * n) : (ANIMATIONS.indexOf(s.animation) + 1) % n] }); }, s.animationInterval * 1000);
  }
  function shown() { if (!host.firstChild) render(); board?.arrange?.(); paint(); }
  function hidden() { moving?.destroy(); moving = null; clearTimeout(timer); board?.destroy(); board = null; if (host) host.innerHTML = ''; }
  /** After a setting changed: the page as it is now, but not while a slider of it is held. */
  function refresh() { if (host && !document.activeElement?.matches?.('#start-page input[type="range"]')) render(); }
  function input(event) {
    const x = event.target;
    if (x.matches('[data-start-group]')) { if (event.type === 'change') { group = x.value; render(); } return; }
    const key = x.dataset.startSet; if (!key) return;
    if (x.type === 'range') {
      app.settings[key] = Number(x.value); storeSettings(localStorage, app.settings);
      const out = x.closest('label').querySelector('output'); if (out) out.textContent = key === 'transitionMs' ? `${x.value} ms` : `${x.value}%`;
      if (key === 'startCardOpacity') host.querySelector('.start-inner').style.setProperty('--start-card-alpha', `${x.value}%`);
      return;
    }
    if (event.type === 'change') app.set({ [key]: x.type === 'checkbox' ? x.checked : key === 'animationInterval' ? Number(x.value) : x.value });
  }
  function click(event) {
    const ms = event.target.closest('[data-start-ms]'); if (ms) { app.set({ transitionMs: Number(ms.dataset.startMs || ms.dataset.value) }); preview(); return; }
    const x = event.target.closest('[data-start]'); if (!x) return;
    const { start: what, value } = x.dataset;
    if (what === 'command') app.act(value, x);
    else if (what === 'sample') app.newProject(value).catch((error) => app.failed(error));
    else if (what === 'project') { const r = app.webProjects.find((p) => p.root === value); app.openWeb(value, r.name, r.role); }
    else if (what.startsWith('project-')) project(what.slice(8), app.webProjects.find((p) => p.root === value)).catch((error) => app.failed(error));
    else if (what === 'recent') app.openPath(value);
    else if (what === 'forget') app.forget(value);
    else if (what === 'clear') app.clearRecent();
    else if (what === 'back') app.home();
    else if (what === 'arrange') { app.settings.startLayout = null; storeSettings(localStorage, app.settings); render(); }
    else if (what === 'start-settings') app.settingsWindow('start');
    else if (what === 'animation') app.set({ animation: value, backgroundKind: 'animated' });
    else if (what === 'shuffle') { const rest = ANIMATIONS.filter((a) => a !== app.settings.animation); app.set({ animation: rest[Math.floor(Math.random() * rest.length)], backgroundKind: 'animated' }); }
    else if (what === 'still') app.set({ backgroundKind: app.settings.backgroundKind === 'animated' ? 'still' : 'animated' });
    else if (what === 'transition') { app.set({ transition: value }); preview(); }
    else if (what === 'preview') preview();
  }
  async function project(what, p) {
    const send = (method, v = {}) => ask(method, { root: p.root, ...v });
    if (what === 'rename' || what === 'copy') { const r = await app.form(what === 'copy' ? T('사본 만들기', 'Make a copy') : T('이름 바꾸기', 'Rename'), what === 'copy' ? 'copy' : 'edit', [{ id: 'name', label: T('이름', 'Name'), icon: 'edit', type: 'text', value: what === 'copy' ? T(`${p.name} 사본`, `${p.name} copy`) : p.name, autofocus: true }]); if (!r?.name.trim()) return; await send(`project_${what}`, { name: r.name.trim() }); const open = [...app.projects.values()].find((x) => x.root === p.root); if (open && what === 'rename') open.name = r.name.trim(); } else {
      const drop = what === 'delete'; if (await app.confirm({ title: drop ? T('문서 지우기', 'Delete a document') : T('프로젝트에서 나가기', 'Leave the project'), message: drop ? T(`"${p.name}"을(를) 지울까요?`, `Delete "${p.name}"?`) : T(`"${p.name}"에서 나갈까요?`, `Leave "${p.name}"?`), detail: drop ? T('파일과 이전 버전이 모두 지워지며 되돌릴 수 없습니다. 함께 쓰던 사람도 볼 수 없습니다.', 'All its files and earlier versions go and cannot be brought back, for everybody it is shared with, too.') : T('다시 들어오려면 초대가 필요합니다.', 'You need an invitation to come back.'), icon: drop ? 'trash' : 'exit', yes: drop ? T('지우기', 'Delete') : T('나가기', 'Leave'), danger: true }) !== 'yes') return;
      await send(`project_${what}`);
    }
    await app.learnProjects();
  }
  function preview() { const s = app.settings; playPreview(host.querySelector('.transition-preview'), { kind: s.transition, duration: s.transitionMs, ease: s.transitionEase, depth: s.transitionDepth }); }
  /** At the first starts: whether the tutorial shall be shown. */
  async function askTutorial() {
    if (!app.settings.askTutorial || !app.onStart || desktop && app.docs.length) return;
    const { openWindow } = await import('./windows.js');
    const r = await openWindow('tutorialAsk', {});
    if (!r) return;
    if (!r.again) app.set({ askTutorial: false });
    if (r.yes) app.tutorial();
  }
  return { mount, render, shown, hidden, refresh, askTutorial };
}
