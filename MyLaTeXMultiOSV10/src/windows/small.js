// The small windows: about, the shortcut keys, and the question at the start.
import { openDialog } from '../ui/dialog.js';
import { keyLabel } from '../ui/dom.js';
import { T, getLanguage } from '../i18n.js';
import * as native from '../platform/native.js';
import { esc, icon } from './kit.js';

export async function about({ version }, host, { width }) {
  const info = await native.appInfo().catch(() => null);
  const build = globalThis.__MYLATEX_BUILD__ ?? {};
  const built = build.date ? new Date(build.date) : null;
  const rows = [
    ['tag', T('버전', 'Version'), `v${version}`], ['calendar', T('만든 때', 'Built'), built ? built.toLocaleString(getLanguage() === 'ko' ? 'ko-KR' : 'en-US') : '—'], ['hyperlink', T('소스', 'Source'), build.commit || '—'],
    ['server', T('운영체제', 'System'), info ? `${info.os} · ${info.arch}` : `${T('브라우저', 'Browser')} · ${navigator.userAgent.match(/(Edg|Chrome|Firefox|Safari)\/[\d.]+/)?.[0] ?? ''}`], ['star', T('바탕', 'Built with'), 'Rust · WebAssembly · Tectonic · Tauri 2'], ['user', T('만든이', 'Author'), 'SHKWON (knix008@naver.com)'],
  ];
  const names = (list) => list.map((f) => f.toUpperCase()).join(', ');
  await openDialog({
    id: 'about', title: T('프로그램 정보', 'About'), icon: 'info', width,
    body: `<div class="about"><div class="about-top"><img class="about-icon" src="assets/icon-256.png" alt=""/><div class="about-text">
        <div class="about-name">MyLaTeX <span class="about-version">v${esc(version)}</span></div>
        <p class="about-tagline">${T('LaTeX 문서를 쉽게 쓰고 조판하는 편집기', 'Writing and typesetting LaTeX made easy')}</p>
        <p class="about-description">${T('조판 엔진이 들어 있어 따로 설치할 것이 없습니다. 필요한 패키지는 저절로 내려받고, 미리보기와 원문을 오가며, 여럿이 함께 쓸 수 있습니다.', 'The typesetting engine is built in, so there is nothing else to install. Packages are fetched when they are needed, the preview and the text lead to each other, and several people can write together.')}</p>
        </div></div>
      <div class="about-section">${icon('gear')}<span>${T('이 프로그램', 'This program')}</span></div>
      <dl class="about-table">${rows.map(([glyph, label, value]) => `<dt>${icon(glyph)}<span>${esc(label)}</span></dt><dd title="${esc(value)}">${esc(value)}</dd>`).join('')}</dl>
      <div class="about-section">${icon('exportFile')}<span>${T('파일 형식', 'File formats')}</span></div>
      <dl class="about-table about-files"><dt>${icon('folderOpen')}<span>${T('열기', 'Opens')}</span></dt><dd>${esc(names(native.OPEN_EXTENSIONS))}</dd><dt>${icon('save')}<span>${T('저장', 'Saves')}</span></dt><dd>PDF, PS, EPS, PNG, MD, TXT, ZIP</dd></dl></div>`,
    buttons: [{ id: 'ok', label: T('확인', 'OK'), icon: 'check', primary: true }],
  });
  return null;
}

/** rows: [[menu, [[name, key, icon]]]] */
export async function shortcuts({ rows }, host, { width, height }) {
  const heads = ['file', 'edit', 'iconInsert', 'equation', 'table', 'play', 'eye', 'wrench', 'helpMenu', 'pointer'];
  await openDialog({
    id: 'shortcuts', title: T('바로 가기 키', 'Keyboard shortcuts'), icon: 'keyboard', width, height, className: 'shortcuts-dialog',
    body: `<div class="shortcut-columns">${rows.map(([name, list], i) => `<section><h3>${icon(i === rows.length - 1 ? 'pointer' : heads[i] ?? 'keyboard')}<span>${esc(name)}</span></h3>${list.map(([label, key, glyph]) => `<div class="shortcut-row">${icon(glyph ?? 'dot')}<span>${esc(label)}</span><kbd>${esc(keyLabel(key))}</kbd></div>`).join('')}</section>`).join('')}</div>`,
    buttons: [{ id: 'ok', label: T('확인', 'OK'), icon: 'check', primary: true }],
  });
  return null;
}

/** → { yes: run it now, again: ask at the next start too } */
export async function tutorialAsk(params, host, { width }) {
  let again = true;
  const parts = [['fileNew', T('예제로 문서 만들기', 'A document from a template')], ['heading', T('제목·글자·목록 쓰기', 'Headings, letters and lists')], ['equation', T('수식·표·그림 넣기', 'Formulas, tables and pictures')], ['play', T('조판하고 미리보기', 'Typesetting and the preview')], ['pdfExport', T('PDF로 내보내기', 'Making a PDF')]];
  const r = await openDialog({
    id: 'tutorialAsk', title: T('튜토리얼', 'Tutorial'), icon: 'tutorial', width, className: 'tutorial-ask',
    body: `<div class="tutorial-ask-main"><span class="tutorial-ask-icon">${icon('tutorial')}</span><div class="tutorial-ask-text">
        <strong>${T('튜토리얼을 해 볼까요?', 'Take the tutorial?')}</strong>
        <p>${T('편집기에서 한 단계씩 직접 해 보며 익힙니다. 언제든 그만둘 수 있습니다.', 'You try each step yourself in the editor, and may stop at any time.')}</p>
        <ul class="tutorial-ask-parts">${parts.map(([glyph, name]) => `<li>${icon(glyph)}<span>${esc(name)}</span></li>`).join('')}</ul></div></div>
      <label class="tutorial-ask-show"><span class="switch-wrap"><input type="checkbox" data-again checked/><span class="switch"></span></span><span>${T('시작할 때마다 묻기', 'Ask at every start')}</span></label>`,
    buttons: [{ id: 'later', label: T('나중에', 'Later'), icon: 'clock' }, { id: 'yes', label: T('시작하기', 'Start'), icon: 'play', primary: true }],
    onMount: (box) => box.querySelector('[data-again]').addEventListener('change', (event) => { again = event.target.checked; }),
  });
  return { yes: r === 'yes', again };
}
