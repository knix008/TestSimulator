// The settings of the LaTeX editor: writing, typesetting and the preview, and the packages. Every choice applies at
// once; the window always has the same size, whatever the tab.
import { openDialog, confirmDialog } from '../../ui/dialog.js';
import { T } from '../i18n.js';
import { DEFAULTS, ENGINE, ENGINES } from '../settings.js';
import * as native from '../native.js';
import { ask } from '../backend.js';
import { packagesPane } from './packages.js';
import { esc, icon, options, row as line } from './kit.js';

const row = (glyph, label, control, tip = '') => line(glyph, label, tip ? `<span class="tip-holder" title="${esc(tip)}">${control}</span>` : control);
const toggle = (key, value) => `<label class="switch-wrap"><input type="checkbox" data-setting="${key}" ${value ? 'checked' : ''}/><span class="switch"></span></label>`;
const select = (key, value, list) => `<select data-setting="${key}">${options(value, list)}</select>`;
const number = (key, value, min, max) => `<input type="number" data-setting="${key}" value="${value}" min="${min}" max="${max}"/>`;
const text = (key, value, hint = '') => `<input type="text" data-setting="${key}" value="${esc(value)}" placeholder="${esc(hint)}" spellcheck="false"/>`;
const note = (words, glyph = 'info') => `<p class="settings-note">${icon(glyph)}<span>${esc(words)}</span></p>`;

const TABS = () => [['editor', 'edit', T('편집기', 'Editor')], ['engine', 'typeset', T('조판', 'Typesetting')], ['preview', 'mdBoth', T('미리보기', 'Preview')], ['packages', 'embedObject', T('패키지', 'Packages')]];
const NUMERIC = new Set(['editorSize', 'editorLine', 'indentSize', 'buildSeconds']);
const engines = { list: null, places: null };

function pane(tab, s) {
  if (tab === 'packages') return '<div class="packages-host"></div>';
  if (tab === 'editor') return [
    row('font', T('글꼴', 'Font'), text('editorFont', s.editorFont, 'Consolas, D2Coding…')),
    row('fontUp', T('글자 크기', 'Size of letters'), number('editorSize', s.editorSize, 9, 32)),
    row('lineSpacing', T('줄 간격', 'Height of lines'), select('editorLine', s.editorLine, [1.3, 1.4, 1.5, 1.6, 1.8, 2].map((n) => [n, `${n}`]))),
    row('indentMore', T('들여쓰기 칸 수', 'Spaces of an indent'), select('indentSize', s.indentSize, [2, 4, 8].map((n) => [n, `${n}`]))),
    row('lineNumbers', T('줄 번호', 'Line numbers'), toggle('lineNumbers', s.lineNumbers)),
    row('position', T('커서가 있는 줄 밝히기', 'Light the line of the caret'), toggle('activeLine', s.activeLine)),
    row('wrapText', T('긴 줄 접기', 'Wrap long lines'), toggle('wrap', s.wrap)),
    row('spellcheck', T('맞춤법 표시 (시스템 사전)', 'Mark spelling (dictionary of the system)'), toggle('spellcheck', s.spellcheck)),
    row('equation', T('수식 위에 포인터를 두면 모양 보이기', 'Show a formula when the pointer is on it'), toggle('mathPreview', s.mathPreview)),
    row('embedObject', T('자동 완성이 패키지도 불러오기', 'Completion loads the package, too'), toggle('snippetsPackages', s.snippetsPackages)),
    row('user', T('지은이 (새 문서에 쓰임)', 'Author (for new documents)'), text('author', s.author ?? '')),
  ].join('');
  if (tab === 'preview') return [
    row('mdBoth', T('미리보기', 'Preview'), toggle('previewOn', s.previewOn)),
    ...(native.desktop ? [row('mdShow', T('미리보기 자리', 'Place of the preview'), select('previewPlace', s.previewPlace, [['beside', T('글 옆에', 'Beside the text')], ['window', T('따로 띄운 창', 'In its own window')]])),
      row('zoomIn', T('미리보기 배율', 'Zoom of the preview'), select('previewMode', s.previewMode, [['', T('마지막 배율', 'As it was')], ['width', T('폭 맞춤', 'Page width')], ['page', T('쪽 맞춤', 'Whole page')]])),
      row('mdSync', T('커서를 따라가는 미리보기', 'The preview follows the caret'), toggle('previewFollow', s.previewFollow))] : [note(T('브라우저에서는 조판하지 않고 웹 문서로 보여 줍니다. PDF는 데스크톱 프로그램에서 만들 수 있습니다.', 'In a browser the document is shown as a web page, not typeset. The desktop program makes the PDF.'))]),
  ].join('');
  return [
    row('typeset', T('엔진', 'Engine'), select('engine', s.engine, ENGINES.map((id) => [id, id === 'tectonic' ? T('내장 엔진 (Tectonic) — 설치할 것 없음', 'Built in (Tectonic) — nothing to install') : `${ENGINE[id]}${!engines.list || engines.list.some((x) => x.id === id) ? '' : ` — ${T('설치되지 않음', 'not installed')}`}`]))),
    `<p class="settings-status engine-list">${engines.list ? engines.list.map((e) => `${esc(e.version || e.id)}${e.path && native.desktop ? ` <small>${esc(e.path)}</small>` : ''}`).join('<br/>') : T('찾는 중…', 'Looking…')}</p>`,
    ...(native.desktop ? [row('folder', T('TeX이 있는 폴더 (; 로 나눔)', 'Folders of TeX (; between)'), text('enginePlaces', s.enginePlaces))] : []),
    row('refresh', T('저절로 조판하기', 'Typeset by itself'), select('buildOn', s.buildOn, [['save', T('저장할 때', 'When it is saved')], ['type', T('쓰다가 멈출 때마다', 'Whenever you stop typing')], ['off', T('안 함 (F5로만)', 'Never (F5 only)')]])),
    row('downloads', T('필요한 패키지 자동 설치', 'Install missing packages by itself'), toggle('autoPackages', s.autoPackages)),
    row('fontKorean', T('한글이 있으면 kotex 넣기', 'Load kotex when there is Korean'), toggle('autoKorean', s.autoKorean)),
    row('noWifi', T('네트워크 쓰지 않기', 'Never use the network'), toggle('offline', s.offline)),
    ...(native.desktop ? [row('pdfExport', T('PDF를 원문 옆에 두기', 'Put the PDF beside the text'), toggle('copyPdf', s.copyPdf)), row('macroShield', T('문서가 다른 프로그램을 실행하게 두기', 'Let documents run other programs'), toggle('shell', s.shell), T('minted 처럼 바깥 프로그램이 필요한 패키지에만 켜세요. 믿는 문서에서만 쓰세요', 'Only for packages that need another program, such as minted, and only with documents you trust'))] : []),
    row('clock', T('오래 걸리면 멈추기', 'Stop when it takes longer than'), select('buildSeconds', s.buildSeconds, [30, 60, 120, 300, 600, 1800].map((n) => [n, n < 60 ? T(`${n}초`, `${n} s`) : T(`${n / 60}분`, `${n / 60} min`)]))),
    ...(s.shell && native.desktop ? [note(T('다른 프로그램 실행이 켜져 있습니다. 받은 문서를 조판하기 전에 끄세요.', 'Documents may run other programs. Switch this off before you typeset a document from someone else.'), 'warning')] : []),
  ].join('');
}

export async function settings({ tab: first = '', name = '' }, host, { width, height }) {
  let tab = TABS().some(([id]) => id === first) ? first : 'editor'; let box = null; let packages = null; const now = () => host.settings();
  const draw = () => {
    if (!box?.isConnected) return; packages?.stop(); packages = null;
    box.querySelector('.tabs').innerHTML = TABS().map(([id, glyph, label]) => `<button type="button" class="tab ${id === tab ? 'active' : ''}" data-settings-tab="${id}" role="tab" aria-selected="${id === tab}">${icon(glyph)}<span>${esc(label)}</span></button>`).join('');
    box.querySelector('.settings-pane').innerHTML = pane(tab, now());
    if (tab === 'engine') learnEngines(); if (tab === 'packages') { packages = packagesPane(box.querySelector('.packages-host'), host, name); name = ''; }
  };
  const set = (patch, again = true) => { host.update(patch); if (again) draw(); };
  async function learnEngines() { const places = now().enginePlaces; if (engines.list && engines.places === places) return; engines.places = places; engines.list = await ask('engines', { places: places.split(/[;\n]/).map((x) => x.trim()).filter(Boolean) }).catch(() => []); if (tab === 'engine') draw(); }

  await openDialog({
    id: 'latex-settings', title: T('LaTeX 설정', 'LaTeX settings'), icon: 'gear', width, height, className: 'settings-dialog latex-settings',
    body: '<div class="tabs" role="tablist"></div><div class="settings-pane form-rows"></div>',
    buttons: [{ id: 'reset', label: T('기본값으로', 'Defaults'), icon: 'refresh', danger: true }, { id: 'close', label: T('닫기', 'Close'), icon: 'check', primary: true }],
    onMount: (el) => {
      box = el; draw();
      box.addEventListener('click', (event) => { const go = event.target.closest('[data-settings-tab]'); if (go) { tab = go.dataset.settingsTab; draw(); } });
      box.addEventListener('change', (event) => {
        const e = event.target; const key = e.dataset.setting; if (!key) return;
        const raw = e.type === 'checkbox' ? e.checked : e.value; const value = NUMERIC.has(key) ? Number(raw) : raw;
        set({ [key]: value }, ['enginePlaces', 'shell', 'editorSize'].includes(key));
      });
    },
    onButton: async (id) => {
      if (id !== 'reset') return true;
      if (await confirmDialog({ title: T('기본값으로', 'Defaults'), message: T('LaTeX 설정을 모두 처음 값으로 되돌릴까요?', 'Put every LaTeX setting back as it was at first?'), yes: T('되돌리기', 'Put back'), danger: true, icon: 'refresh' }) === 'yes') set({ ...DEFAULTS });
      return false;
    },
  });
  packages?.stop(); return null;
}
