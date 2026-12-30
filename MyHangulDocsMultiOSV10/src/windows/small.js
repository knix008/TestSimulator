// The small windows: the password of a document, about, the shortcut keys, and the question at the start.
import { openDialog } from '../ui/dialog.js';
import { keyLabel } from '../ui/dom.js';
import { T, getLanguage } from '../i18n.js';
import * as native from '../platform/native.js';
import { FORMATS } from '../files.js';
import { esc, icon } from './kit.js';

export async function password({ name, wrong }, host, { width }) {
  let given = null;
  const r = await openDialog({
    id: 'password', title: T('문서 암호', 'Password'), icon: 'lock', width,
    body: `<div class="confirm-message">${icon('lock', 'icon big')}<div><p><b>${esc(name)}</b></p><p class="${wrong ? 'danger-text' : 'muted'}">${wrong ? T('암호가 맞지 않습니다. 다시 입력하세요.', 'That password is not right. Try again.') : T('이 문서는 암호로 잠겨 있습니다.', 'This document is locked with a password.')}</p>
      <input type="password" data-password autocomplete="off" aria-label="${T('암호', 'Password')}" autofocus/></div></div>`,
    buttons: [{ id: 'cancel', label: T('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: T('열기', 'Open'), icon: 'folderOpen', primary: true }],
    onButton: (id, box) => { given = box.querySelector('[data-password]').value; return Boolean(given); },
  });
  return r === 'ok' ? { password: given } : null;
}

export async function about({ version }, host, { width }) {
  const info = await native.appInfo().catch(() => null);
  const build = globalThis.__MYHANGULDOCS_BUILD__ ?? {};
  const built = build.date ? new Date(build.date) : null;
  const rows = [
    ['tag', T('버전', 'Version'), `v${version}`], ['calendar', T('만든 때', 'Built'), built ? built.toLocaleString(getLanguage() === 'ko' ? 'ko-KR' : 'en-US') : '—'], ['hyperlink', T('소스', 'Source'), build.commit || '—'],
    ['server', T('운영체제', 'System'), info ? `${info.os} · ${info.arch}` : `${T('브라우저', 'Browser')} · ${navigator.userAgent.match(/(Edg|Chrome|Firefox|Safari)\/[\d.]+/)?.[0] ?? ''}`], ['user', T('만든이', 'Author'), 'SHKWON (knix008@naver.com)'],
  ];
  const names = (list) => list.map((f) => f.toUpperCase()).join(', ');
  await openDialog({
    id: 'about', title: T('프로그램 정보', 'About'), icon: 'info', width,
    body: `<div class="about"><div class="about-top"><img class="about-icon" src="assets/icon-256.png" alt=""/><div class="about-text">
        <div class="about-name">MyHangulDocs <span class="about-version">v${esc(version)}</span></div>
        <p class="about-tagline">${T('한글 문서를 만들고, 고치고, 바꾸는 편집기', 'Writes, edits and converts Hangul documents')}</p>
        <p class="about-description">${T('한글 문서(HWP·HWPX)를 직접 읽고 쓰는 엔진을 Rust로 새로 만들었습니다. Markdown과 PDF를 함께 다루고, AI에게 일을 맡길 수 있습니다.', 'Its engine reads and writes HWP and HWPX itself and was written anew in Rust. It edits Markdown, works with PDF, and an AI can do the work for you.')}</p>
        <p class="about-libraries muted">${icon('star')}<span><b>${T('바탕', 'Built with')}</b> Rust (hangulcore) · WebAssembly · Tauri 2</span></p></div>
      <div class="about-build"><div class="about-section">${icon('gear')}<span>${T('이 프로그램', 'This program')}</span></div>
      <dl class="about-table">${rows.map(([glyph, label, value]) => `<dt>${icon(glyph)}<span>${esc(label)}</span></dt><dd title="${esc(value)}">${esc(value)}</dd>`).join('')}</dl></div></div>
      <div class="about-section">${icon('exportFile')}<span>${T('파일 형식', 'File formats')}</span></div>
      <dl class="about-table about-files"><dt>${icon('folderOpen')}<span>${T('열기', 'Opens')}</span></dt><dd>${esc(names(native.OPEN_EXTENSIONS))}</dd><dt>${icon('save')}<span>${T('저장', 'Saves')}</span></dt><dd>${esc(names(Object.keys(FORMATS)))}, PNG</dd></dl></div>`,
    buttons: [{ id: 'ok', label: T('확인', 'OK'), icon: 'check', primary: true }],
  });
  return null;
}

/** rows: [[menu, [[name, key, icon]]]] */
export async function shortcuts({ rows }, host, { width, height }) {
  const heads = ['file', 'edit', 'eye', 'iconInsert', 'font', 'filePage', 'macroShield', 'wrench', 'table', 'pointer'];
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
  const parts = [['hwpFile', T('한글 문서 만들고 꾸미기', 'Writing and styling a document')], ['table', T('표·그림·수식 넣기', 'Tables, pictures and equations')], ['mdFile', T('Markdown과 PDF로 바꾸기', 'To Markdown and PDF')], ['aiWrite', T('AI에게 시키기', 'Letting the AI do it')], ['print', T('인쇄하기', 'Printing')]];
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
