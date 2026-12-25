// The code a finding is about, in a window of its own: the file at that place, every finding of the file
// beside it, and an editor. Saving writes the file; what somebody else changed in the meantime is asked
// about first. One window for each file (platform/native.js openCodeWindow).
import { api, errorCode, errorText } from './core.js';
import { ctx } from './context.js';
import { L, getLanguage, t } from './i18n.js';
import { icon } from './icons.js';
import { escapeHtml as e } from './ui/dom.js';
import { confirmDialog, dialogOpen } from './ui/dialog.js';
import { createEditor } from './ui/codeeditor.js';
import { iconButton } from './ui/formkit.js';
import { fieldItems, installTextMenus } from './ui/textmenu.js';
import { severityMark, statusMark } from './sec/parts.js';
import { richHtml } from './sec/richtext.js';
import { severityRank } from './format.js';
import { setupSatellite, callMain } from './satellite.js';
import * as native from './platform/native.js';
import { tauriApi } from './platform/tauriapi.js';

const root = document.querySelector('#app');
const { desktop } = native;
const query = new URLSearchParams(location.search);
let asked = window.__MYSECCHECK_CODE__ ?? Object.fromEntries(['scan', 'finding', 'file', 'name', 'version'].map((k) => [k, query.get(k)]).filter(([, v]) => v));
const args = (p) => ({ scan: Number(p.scan), ...(p.finding ? { finding: Number(p.finding) } : { file: p.file, name: p.name, version: p.version }), language: getLanguage() });

let doc = null; // what the engine read
let editor = null;
let saved = ''; // the text as it is in the file
let chosen = 0; // the finding shown on the right
let label = '';
let finding = false; // the search bar is open
const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="20" cy="20" r="2"/><circle cx="14" cy="20" r="2"/><circle cx="20" cy="14" r="2"/><circle cx="8" cy="20" r="2"/><circle cx="14" cy="14" r="2"/><circle cx="20" cy="8" r="2"/></svg>';
const $ = (q) => root.querySelector(q);
const dirty = () => Boolean(editor) && editor.text !== saved;
const key = (k) => ` (${k})`;

const TOOLS = () => [
  [['save', 'save', `${L('파일 저장', 'Save the file')}${key('Ctrl+S')}`], ['reload', 'revert', L('파일에서 다시 읽기', 'Read the file again')]],
  [['undo', 'undo', `${L('실행 취소', 'Undo')}${key('Ctrl+Z')}`], ['redo', 'redo', `${L('다시 실행', 'Redo')}${key('Ctrl+Y')}`]],
  [['find', 'search', `${L('찾기', 'Find')}${key('Ctrl+F')}`], ['line', 'goTo', `${L('줄로 가기', 'Go to a line')}${key('Ctrl+G')}`]],
  [['back', 'chevronUp', `${L('이전 발견 항목', 'Previous finding')}${key('Shift+F8')}`], ['next', 'chevronDown', `${L('다음 발견 항목', 'Next finding')}${key('F8')}`]],
  [['copy', 'copy', L('파일 경로 복사', 'Copy the path of the file')], ['scan', 'scan', L('이 대상 다시 검사', 'Check this target again')]],
];

function render() {
  const button = (id, glyph, k) => `<button class="window-button ${id === 'close' ? 'close' : ''}" data-window="${id}" title="${e(t(k))}" aria-label="${e(t(k))}">${icon(glyph)}</button>`;
  root.className = 'guide-window code-window';
  root.innerHTML = `
    <header class="guide-titlebar" data-window-drag><img class="app-brand-icon" src="assets/icon-256.png" alt="" data-window-drag /><span class="app-brand-name" data-window-drag>MySecurityChecker</span><span class="guide-titlebar-sep" data-window-drag>—</span><span class="guide-titlebar-title ellipsis" data-window-drag></span><span class="grow" data-window-drag></span>
      ${desktop ? `<div class="window-controls">${button('minimize', 'winMinimize', 'window.minimize')}${button('maximize', 'winMaximize', 'window.maximize')}${button('close', 'winClose', 'window.close')}</div>` : ''}</header>
    <div class="code-tools" role="toolbar">${TOOLS().map((g) => g.map(([id, glyph, name]) => iconButton(id, glyph, name)).join('')).join('<span class="tool-sep"></span>')}<span class="tool-sep"></span><code class="code-path ellipsis"></code></div>
    <div class="code-body"><section class="code-main"><form class="code-find" hidden><label class="search-field">${icon('search')}<input type="text" aria-label="${L('찾을 글자', 'Text to find')}" placeholder="${L('찾을 글자', 'Text to find')}" /></label><span class="muted code-found"></span>${iconButton('find-back', 'chevronUp', `${L('이전', 'Previous')}${key('Shift+Enter')}`)}${iconButton('find-next', 'chevronDown', `${L('다음', 'Next')}${key('Enter')}`)}${iconButton('find-close', 'close', `${L('닫기', 'Close')}${key('Esc')}`)}</form><div class="code-host"></div></section>
      <aside class="code-side"><div class="panel-head">${icon('warning')}<b class="grow">${L('이 파일의 발견 항목', 'Findings in this file')}</b><span class="muted code-count"></span></div><div class="code-marks" role="listbox" tabindex="0"></div><div class="code-about details" tabindex="0"></div></aside></div>
    <footer class="guide-statusbar"><span class="code-where"></span><span class="code-form"></span><span class="grow"></span><span class="code-state"></span><div class="resize-grip in-bar ${desktop ? '' : 'static'}" ${desktop ? 'data-resize-grip' : 'aria-hidden="true"'} title="${e(t('tip.resize'))}">${GRIP}</div></footer>`;
}

/** The findings of each line, the worst first. */
function byLine() {
  const out = new Map();
  for (const m of doc.marks) { if (!m.line) continue; const l = out.get(m.line); if (l) l.push(m); else out.set(m.line, [m]); }
  for (const l of out.values()) l.sort((a, b) => severityRank(b.severity) - severityRank(a.severity));
  return out;
}
const marks = () => new Map([...byLine()].map(([n, l]) => [n, { severity: l[0].severity, title: l.slice(0, 8).map((m) => m.title).join('\n') + (l.length > 8 ? '\n…' : '') }]));

function drawSide() {
  const list = [...doc.marks].sort((a, b) => a.line - b.line || severityRank(b.severity) - severityRank(a.severity));
  $('.code-count').textContent = String(list.length);
  $('.code-marks').innerHTML = list.map((m) => `<button type="button" class="pick-row ${m.id === chosen ? 'on' : ''}" role="option" aria-selected="${m.id === chosen}" data-id="${m.id}" title="${e(m.title)}">${severityMark(m.severity, true)}<span class="num muted">${m.line || '–'}</span><span class="grow">${e(m.title)}</span></button>`).join('') || `<p class="muted code-none">${L('이 파일에서 발견된 문제가 없습니다.', 'No problem was found in this file.')}</p>`;
  const m = doc.marks.find((x) => x.id === chosen);
  $('.code-about').innerHTML = m ? `<header>${severityMark(m.severity)}${m.cwe ? `<span class="badge">${e(m.cwe)}</span>` : ''}${statusMark(m.status)}</header><h3>${e(m.title)}</h3><section class="d-part"><h4>${icon('info')}<span class="grow">${L('무슨 문제인가', 'What it means')}</span></h4>${richHtml(m.detail)}</section><section class="d-part"><h4>${icon('check')}<span class="grow">${L('어떻게 고치나', 'What to do')}</span></h4>${richHtml(m.fix)}</section>${m.line ? '' : `<p class="muted">${L('파일에서 해당하는 줄을 찾지 못했습니다.', 'The line it means was not found in the file.')}</p>`}` : `<p class="muted">${L('줄 번호 옆의 색 표시나 위의 항목을 누르면 설명이 나옵니다.', 'Press a coloured mark beside a line number, or an item above, to read about it.')}</p>`;
}
let told = null;
function drawState() {
  const on = dirty();
  const at = editor.caret();
  $('.code-where').textContent = L(`${at.line}줄 ${at.column}칸`, `Line ${at.line}, column ${at.column}`);
  $('.code-form').textContent = `${doc.encoding} · ${doc.crlf ? 'CRLF' : 'LF'}`;
  $('.code-state').innerHTML = doc.readOnly ? `${icon('lock')}${L('읽기 전용', 'Read only')}` : on ? `<span class="unsaved-dot"></span>${L('저장하지 않음', 'Not saved')}` : `${icon('check')}${L('저장됨', 'Saved')}`;
  $('[data-act="save"]').disabled = !on;
  const n = doc.marks.some((m) => m.line);
  $('[data-act="back"]').disabled = !n; $('[data-act="next"]').disabled = !n;
  for (const id of ['undo', 'redo']) $(`[data-act="${id}"]`).disabled = doc.readOnly;
  if (told === on) return;
  told = on;
  const name = doc.file.split('/').pop();
  $('.guide-titlebar-title').textContent = `${name}${on ? ' •' : ''}`;
  document.title = `${name}${on ? ' •' : ''} — MySecurityChecker`;
  native.setWindowTitle(document.title);
  // The program asks before it ends while something is not saved.
  callMain('codeState', { label, name, dirty: on });
}
function show(id, { go = true } = {}) {
  chosen = id;
  const m = doc.marks.find((x) => x.id === id);
  drawSide();
  $('.code-marks .on')?.scrollIntoView({ block: 'nearest' });
  if (go && m?.line) editor.goTo(m.line, { mark: true });
}
function step(way) {
  const lines = [...byLine().keys()].sort((a, b) => a - b);
  if (!lines.length) return;
  const at = editor.caret().line;
  const n = way > 0 ? lines.find((x) => x > at) ?? lines[0] : lines.findLast((x) => x < at) ?? lines.at(-1);
  show(byLine().get(n)[0].id);
}

function open(d, first = null) {
  doc = d;
  saved = d.text;
  chosen = first?.finding ? Number(first.finding) : 0;
  $('.code-path').textContent = d.path;
  $('.code-path').title = d.path;
  if (editor) { editor.replace(d.text); editor.setReadOnly(d.readOnly); } else {
    editor = createEditor($('.code-host'), { file: d.file, text: d.text, readOnly: d.readOnly, label: d.file, marks, onChange: () => { if (editor) drawState(); }, onMark: (n) => show(byLine().get(n)?.[0].id ?? 0) });
    editor.onMoved((from, count) => { for (const m of doc.marks) if (m.line > from) m.line = Math.max(from, 1, m.line + count); setTimeout(drawSide); });
  }
  told = null;
  if (!chosen && d.line) chosen = byLine().get(d.line)?.[0].id ?? 0;
  drawSide();
  $('.code-marks .on')?.scrollIntoView({ block: 'nearest' });
  if (d.line) editor.goTo(d.line, { mark: true }); else editor.goTo(1);
  editor.paint();
  drawState();
}
async function reload() {
  if (dirty() && await confirmDialog({ title: L('파일에서 다시 읽기', 'Read the file again'), message: L('저장하지 않은 수정을 버릴까요?', 'Throw away the changes that are not saved?'), yes: L('버리기', 'Throw away'), danger: true, icon: 'revert' }) !== 'yes') return;
  const at = editor.caret().line;
  open(await api('codeRead', args({ scan: doc.scan, file: doc.file })), { finding: chosen });
  editor.goTo(at);
}
let saving = false;
async function save(force = false) {
  if (saving || doc.readOnly || (!dirty() && !force)) return !dirty();
  saving = true;
  const text = editor.text;
  try {
    const r = await api('codeSave', { ...args({ scan: doc.scan, file: doc.file }), path: doc.path, hash: doc.hash, text, force });
    doc.hash = r.hash; saved = text;
    drawState();
    return !dirty();
  } catch (error) {
    saving = false;
    if (errorCode(error) !== 'code-changed') { await ctx.fail(error); return false; }
    const a = await confirmDialog({ title: L('파일이 바뀌었습니다', 'The file has changed'), message: L('이 창에서 연 뒤에 다른 프로그램이 파일을 바꿨습니다. 덮어쓸까요?', 'Another program has changed the file since it was opened here. Overwrite it?'), detail: L('덮어쓰면 그 프로그램이 바꾼 내용은 사라집니다. 취소한 뒤 "파일에서 다시 읽기"를 누르면 바뀐 내용을 볼 수 있습니다.', 'Its changes are lost then. Cancel, and “Read the file again” shows them.'), yes: L('덮어쓰기', 'Overwrite'), danger: true, icon: 'save' });
    return a === 'yes' ? save(true) : false;
  } finally { saving = false; }
}
/** May the window close? Asks when something is not saved. */
async function leave() {
  if (dirty()) {
    const a = await confirmDialog({ title: L('저장하지 않은 수정', 'Changes that are not saved'), icon: 'save', message: L(`"${doc.file}"의 수정을 저장할까요?`, `Save the changes in “${doc.file}”?`), yes: L('저장', 'Save'), extra: { label: L('저장 안 함', 'Do not save'), icon: 'close' } });
    if (a === 'yes') { if (!await save()) return false; } else if (a !== 'extra') return false;
  }
  await callMain('codeState', { label, name: '', dirty: false }).catch(() => {});
  return true;
}

function find(on = true) {
  finding = on;
  $('.code-find').hidden = !on;
  if (!on) { editor.focus(); return; }
  const box = $('.code-find input');
  const text = editor.selected();
  if (text && !text.includes('\n')) box.value = text;
  box.focus(); box.select();
}
function look(options) {
  const box = $('.code-find input');
  const r = editor.find(box.value, options);
  $('.code-found').textContent = !box.value ? '' : r.count ? `${r.at} / ${r.count}` : L('없음', 'None');
}
async function goLine() {
  const { formDialog } = await import('./ui/dialog.js');
  const v = await formDialog({ title: L('줄로 가기', 'Go to a line'), icon: 'goTo', width: 380, fields: [{ id: 'line', label: L(`줄 번호 (1–${editor.lines})`, `Line (1–${editor.lines})`), icon: 'listNumber', type: 'number', min: 1, max: editor.lines, value: editor.caret().line }], ok: L('가기', 'Go') });
  if (v?.line) editor.goTo(Number(v.line));
}
const ACTS = {
  save: () => save(), reload, undo: () => editor.undo(), redo: () => editor.redo(), find: () => find(), line: goLine, back: () => step(-1), next: () => step(1),
  copy: () => native.clipboardWrite(doc.path),
  async scan() {
    if (dirty() && !await save()) return;
    const main = desktop ? null : globalThis.opener?.__mysecuritychecker;
    if (desktop) await callMain('scanTarget', doc.target);
    else if (main) main.scanTarget(doc.target);
    else await api('start', { id: doc.target });
  },
  'find-next': () => look(), 'find-back': () => look({ back: true }), 'find-close': () => find(false),
};
const act = async (id) => { try { await ACTS[id]?.(); } catch (error) { await ctx.fail(error); } };

root.addEventListener('click', async (event) => {
  const win = event.target.closest('[data-window]')?.dataset.window;
  if (win === 'close') { (await tauriApi('window')).getCurrentWindow().close(); return; }
  if (win) { native.windowCommand(win); return; }
  const id = event.target.closest('[data-act]')?.dataset.act;
  if (id) { act(id); return; }
  const row = event.target.closest('.code-marks [data-id]');
  if (row) show(Number(row.dataset.id));
});
root.addEventListener('submit', (event) => event.preventDefault());
root.addEventListener('input', (event) => { if (event.target.closest('.code-find')) look({ from: 0 }); });
root.addEventListener('pointerdown', (event) => {
  // The buttons leave the cursor in the text.
  if (event.target.closest('.code-tools button, .code-find button')) event.preventDefault();
  if (event.button !== 0 || !desktop) return;
  if (event.target.closest('[data-window-drag]') && !event.target.closest('button')) native.windowDrag();
  else if (event.target.closest('[data-resize-grip]')) { event.preventDefault(); native.windowDrag('SouthEast'); }
});
root.addEventListener('dblclick', (event) => { if (event.target.closest('[data-window-drag]')) native.windowCommand('maximize'); });
document.addEventListener('keydown', (event) => {
  if (dialogOpen() || !editor) return;
  const k = event.key.toLowerCase();
  const mod = event.ctrlKey || event.metaKey;
  const id = mod && !event.altKey ? { s: 'save', f: 'find', g: 'line' }[k] : event.key === 'F8' ? (event.shiftKey ? 'back' : 'next') : event.key === 'F3' ? (event.shiftKey ? 'find-back' : 'find-next') : event.key === 'Escape' && finding ? 'find-close' : event.key === 'Enter' && event.target.closest?.('.code-find input') ? (event.shiftKey ? 'find-back' : 'find-next') : '';
  if (id) { event.preventDefault(); act(id); }
});
/** What the right button offers: at the code, at a finding, and at the rest of the window. */
function menuOf(target) {
  if (target.closest('.popup, .code-find input')) return null;
  if (!doc || !editor) return [];
  const item = (id) => { const [, glyph, name] = TOOLS().flat().find(([x]) => x === id); const k = / \(([^)]*)\)$/.exec(name); return { label: k ? name.slice(0, k.index) : name, icon: glyph, key: k?.[1] ?? '', disabled: $(`[data-act="${id}"]`).disabled, run: () => act(id) }; };
  const row = target.closest('.code-marks [data-id]');
  const about = target.closest('.code-about') && chosen ? chosen : 0;
  const m = doc.marks.find((x) => x.id === (row ? Number(row.dataset.id) : about));
  if (m) {
    const text = String(getSelection() ?? '');
    return [{ label: L('이 줄로 가기', 'Go to its line'), icon: 'goTo', disabled: !m.line, run: () => show(m.id) }, 'sep', { label: L('복사', 'Copy'), icon: 'copy', disabled: !text, run: () => native.clipboardWrite(text) }, { label: L('설명 복사', 'Copy the explanation'), icon: 'paste', run: () => native.clipboardWrite([m.title, `${doc.file}:${m.line}`, m.detail, m.fix].join('\n')) }];
  }
  const code = target.closest('.code-host');
  return [...(code ? [...fieldItems(code.querySelector('textarea')), 'sep'] : []), item('undo'), item('redo'), 'sep', item('find'), item('line'), item('back'), item('next'), 'sep', item('save'), item('reload'), ...(code ? [] : [item('copy')]), item('scan')];
}
installTextMenus(menuOf);

/** Asked for again while it is open: goes there; what was typed stays. */
function go(p) {
  if (!doc || !p.scan) return;
  asked = { ...asked, ...p };
  const m = doc?.marks.find((x) => x.id === Number(p.finding));
  if (m && Number(p.scan) === doc.scan) { show(m.id); return; }
  // A later check numbers its findings anew.
  api('codeRead', args(p)).then((d) => {
    if (dirty() || d.path !== doc.path) { if (d.line) editor.goTo(d.line, { mark: true }); return; }
    open(d, p);
  }).catch((error) => ctx.fail(error));
}

async function main() {
  let spoken = getLanguage();
  // Other colours or letters: only drawn again, so that Undo keeps what it knows.
  await setupSatellite({ onLook: () => { if (doc && spoken === getLanguage()) editor.paint(); else if (doc) { spoken = getLanguage(); const [text, at, before] = [editor.text, editor.caret().line, saved]; editor.close(); editor = null; render(); open({ ...doc, line: at }, { finding: chosen }); if (text !== before) { editor.replace(text); saved = before; told = null; editor.goTo(at); } } } });
  if (desktop) { label = (await tauriApi('window')).getCurrentWindow().label; await native.listenHere('code-goto', (p) => go(typeof p === 'string' ? JSON.parse(p) : p)); }
  render();
  leave.hasUnsaved = dirty;
  await native.onCloseRequested(leave);
  globalThis.__code = { go, act, get editor() { return editor; }, get doc() { return doc; }, dirty };
  try { open(await api('codeRead', args(asked)), asked); } catch (error) {
    $('.code-body').innerHTML = `<div class="empty-state">${icon('warning')}<b>${L('코드를 열 수 없습니다', 'The code cannot be opened')}</b><span>${e(errorText(error))}</span></div>`;
    for (const b of root.querySelectorAll('.code-tools button')) b.disabled = true;
  }
  await native.showWindow();
}
main().catch((error) => { console.error(error); native.showWindow(); });
