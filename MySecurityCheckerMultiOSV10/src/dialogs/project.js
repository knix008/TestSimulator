// A project's window (new, or its settings) and the list of its earlier versions.
import { api, errorCode, errorText } from '../core.js';
import { ctx, loadState } from '../context.js';
import { L } from '../i18n.js';
import { icon } from '../icons.js';
import { confirmDialog, openDialog } from '../ui/dialog.js';
import { escapeHtml as e } from '../ui/dom.js';
import { control, emptyHtml, formHtml, note, row, textButton } from '../ui/formkit.js';
import { baseName, chooseSavePath, desktop, dirOf } from '../platform/native.js';
import { count, fullTime } from '../format.js';
import { openDialogKind } from './open.js';
import { rulePicker, standardPicker } from './rulepicker.js';

const TABS = () => [['basic', 'project', L('기본', 'General')], ['rules', 'rules', L('검사 규칙', 'Rules')], ['standards', 'standard', L('규정·표준', 'Standards')]];

export async function projectDialog({ isNew = false, tab: first = 'basic' }, size) {
  await loadState();
  const now = ctx.state.project;
  const start = isNew ? ctx.state.settings : now;
  let place = isNew ? await api('projectPlace', { name: L('보안 점검', 'Security checks') }) : now.file;
  let own = false; // the user chose the place: the name no longer changes it
  let result = null; let rules = null; let standards = null; let tab = first;
  const known = { rulesOff: start.rulesOff ?? [], standards: start.standards ?? [] };
  const basic = () => `<div class="form-rows">${formHtml([
    { id: 'name', label: L('이름', 'Name'), icon: 'tag', value: isNew ? '' : now.name, placeholder: isNew ? L('보안 점검', 'Security checks') : L('이름 없는 프로젝트', 'Untitled project'), autofocus: true },
    { id: 'description', label: L('설명', 'Description'), icon: 'notes', type: 'textarea', rows: 5, value: isNew ? '' : now.description, placeholder: L('점검 목적, 범위, 담당자…', 'Purpose, scope, who is in charge…') }])}
    ${isNew ? row('folderOpen', L('저장할 파일', 'File'), `${control({ id: 'file', label: L('저장할 파일', 'File'), value: place })}${textButton('browse', 'folder', L('찾기…', 'Browse…'))}`, { cls: 'place-row' }) : `${row('file', L('파일', 'File'), `<span class="ellipsis selectable" title="${e(now.file)}">${e(now.file || L('아직 저장하지 않았습니다', 'Not saved yet'))}</span>`)}${row('calendar', L('만든 때', 'Created'), `<span>${e(fullTime(now.created))}</span>`)}${row('save', L('저장한 때', 'Saved'), `<span>${e(fullTime(now.saved))}</span>`)}${row('target', L('내용', 'Contents'), `<span>${L(`대상 ${count(ctx.state.targets.length)}개, 검사 결과 ${count(ctx.state.scans.length)}개`, `Targets: ${count(ctx.state.targets.length)} · results: ${count(ctx.state.scans.length)}`)}</span>`)}`}</div>
    ${note(L('프로젝트 파일(.msec)에는 대상, 검사 결과, 판단과 메모, 고른 규칙이 들어갑니다. 비밀번호와 로그인 헤더는 넣지 않고 이 컴퓨터의 키 저장소에만 둡니다.', 'The project file (.msec) holds the targets, results, judgements, notes and chosen rules. Passwords and sign-in headers are not in it; they stay in this computer’s key store.'), 'lock')}`;
  const answer = await openDialog({
    id: 'project', icon: 'project', ...size, className: 'project-dialog',
    body: `<div class="tabs" role="tablist">${TABS().map(([id, glyph, name]) => `<button type="button" class="tab" role="tab" data-tab="${id}">${icon(glyph)}<span>${e(name)}</span></button>`).join('')}</div>
      <section data-page="basic">${basic()}</section><section data-page="rules"><div class="rules-host"></div></section><section data-page="standards"><div class="standards-host"></div></section><div class="add-result" aria-live="polite"></div>`,
    buttons: [{ id: 'cancel', label: L('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: isNew ? L('만들기', 'Create') : L('저장', 'Save'), icon: 'check', primary: true }],
    onMount: (box) => {
      const show = () => { for (const b of box.querySelectorAll('[data-tab]')) { b.classList.toggle('active', b.dataset.tab === tab); b.setAttribute('aria-selected', String(b.dataset.tab === tab)); } for (const p of box.querySelectorAll('[data-page]')) p.hidden = p.dataset.page !== tab; };
      show();
      standardPicker(box.querySelector('.standards-host'), { chosen: known.standards }).then((x) => { standards = x; });
      rulePicker(box.querySelector('.rules-host'), { off: known.rulesOff, standards: () => standards?.value() ?? known.standards }).then((x) => { rules = x; });
      const file = box.querySelector('[data-f="file"]');
      box.addEventListener('click', async (event) => {
        const t = event.target.closest('[data-tab]')?.dataset.tab;
        if (t) { tab = t; show(); return; }
        if (!event.target.closest('[data-act="browse"]')) return;
        const chosen = desktop ? await chooseSavePath(file.value, [{ name: L('MySecurityChecker 프로젝트', 'MySecurityChecker project'), extensions: ['msec'] }]) : (await openDialogKind('folder', { ending: 'msec', path: dirOf(file.value), name: baseName(file.value) }))?.path;
        if (chosen) { file.value = chosen; own = true; }
      });
      let timer = 0;
      box.addEventListener('input', (event) => {
        if (event.target === file) own = true;
        // The file follows the name until a place was chosen.
        if (isNew && !own && event.target.dataset.f === 'name') { clearTimeout(timer); timer = setTimeout(async () => { const p = await api('projectPlace', { name: event.target.value.trim() || L('보안 점검', 'Security checks') }); if (!own) { place = p; file.value = p; } }, 150); }
      });
    },
    onButton: async (id, box) => {
      const get = (f) => box.querySelector(`[data-f="${f}"]`)?.value.trim() ?? '';
      const say = (text) => { box.querySelector('.add-result').innerHTML = `<p class="test-line bad">${icon('error')}<span>${e(text)}</span></p>`; return false; };
      const v = { name: get('name') || (isNew ? L('보안 점검', 'Security checks') : ''), description: get('description'), rulesOff: rules?.value() ?? known.rulesOff, standards: standards?.value() ?? known.standards };
      try {
        if (!isNew) { const { before } = await api('projectEdit', v); result = { before, after: v }; return true; }
        // The name was typed a moment ago: its file may not be there yet.
        let file = get('file');
        if (!own && file) file = await api('projectPlace', { name: v.name });
        // The main window has asked about unsaved changes already.
        try { result = await api('projectNew', { ...v, file, discard: true }); } catch (error) {
          if (errorCode(error) !== 'project-exists') throw error;
          if (await confirmDialog({ title: L('이미 있는 파일', 'The file exists'), icon: 'warning', message: L(`"${baseName(file)}" 프로젝트가 이미 있습니다. 새 프로젝트로 바꿀까요?`, `The project “${baseName(file)}” is already there. Replace it with the new one?`), yes: L('바꾸기', 'Replace'), danger: true }) !== 'yes') return false;
          result = await api('projectNew', { ...v, file, discard: true, replace: true });
        }
        return true;
      } catch (error) { return say(errorText(error).split('\n')[0]); }
    },
  });
  return answer === 'cancel' ? null : result;
}

export async function versionsDialog(_, size) {
  const list = await api('projectVersions', {});
  let at = 0;
  const kb = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${count(Math.max(1, Math.round(n / 1024)))} KB`);
  const answer = await openDialog({
    id: 'versions', icon: 'history', ...size, className: 'folder-dialog versions-dialog',
    body: `<p class="settings-note">${icon('info')}<span>${L('저장할 때마다 그 전의 파일을 이 컴퓨터에 남깁니다(최근 20개). 고른 버전을 불러온 뒤 저장해야 파일이 바뀝니다.', 'Each time you save, the file as it was is kept on this computer (the latest 20). A version you bring back changes the file only when you save.')}</span></p>
      <div class="folder-list" tabindex="0">${list.map((v) => `<button type="button" class="pick-row" data-at="${v.at}">${icon('clock')}<span class="grow">${e(fullTime(v.at))}</span><small>${L(`대상 ${count(v.targets)} · 결과 ${count(v.scans)}`, `Targets: ${count(v.targets)} · results: ${count(v.scans)}`)}</small><small class="num">${kb(v.size)}</small></button>`).join('') || emptyHtml('history', L('이전 버전이 없습니다', 'No earlier versions'), L('한 번 저장한 프로젝트를 다시 저장하면 생깁니다', 'They appear when a saved project is saved again'))}</div>`,
    buttons: [{ id: 'cancel', label: L('취소', 'Cancel'), icon: 'close' }, { id: 'ok', label: L('이 버전으로 되돌리기', 'Go back to this version'), icon: 'history', primary: true }],
    onMount: (box, close) => {
      const ok = box.querySelector('[data-dialog-button="ok"]');
      ok.disabled = true;
      const choose = (b) => { at = Number(b.dataset.at); ok.disabled = false; for (const x of box.querySelectorAll('[data-at]')) x.classList.toggle('on', x === b); };
      box.addEventListener('click', (event) => { const b = event.target.closest('[data-at]'); if (b) choose(b); });
      box.addEventListener('dblclick', (event) => { const b = event.target.closest('[data-at]'); if (b) { choose(b); close('ok'); } });
    },
    onButton: (id) => id !== 'ok' || at > 0,
  });
  return answer === 'ok' ? { at } : null;
}
