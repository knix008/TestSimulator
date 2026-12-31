// Everything the menus, the bars, the keyboard and the assistant's buttons can do, once: a command has a
// name in both languages, a picture, keys, what it does, and when it can be used or is switched on.
// Keys: 'Ctrl+B'; several with ' | '; one after the other with ', ' ('Ctrl+N, T').
// What is put into a text comes from inserts.js: each entry there is a command `i_<id>`.
import { T, getLanguage } from './i18n.js';
import { fileIcon } from './files.js';
import { TEXT, MATH, SIGNS, HEADS, SIZES } from './inserts.js';
import { themeName, LIGHT_THEMES, DARK_THEMES, CONTRAST_THEMES } from './themes.js';
import { baseName, desktop } from './platform/native.js';

export function makeCommands(app) {
  const c = {};
  // What a command works on: LaTeX ('tex'), any text ('text'), any open file ('doc'), or nothing ('').
  const add = (id, ko, en, icon, key, fn, more = {}) => { c[id] = { id, get label() { return T(ko, en); }, icon, key, run: fn, for: 'text', ...more }; };
  const always = { for: '' }; const any = { for: 'doc' }; const tex = { for: 'tex' };
  const flip = (id, ko, en, icon, key, name, more) => add(id, ko, en, icon, key, () => app.set({ [name]: !app.settings[name] }), { checked: () => app.settings[name], for: '', ...more });
  const write = (fn) => () => Boolean(app.view && !app.view.readOnly && (!fn || fn()));
  const deed = (id, ko, en, icon, key, what, more) => add(id, ko, en, icon, key, () => app.view.deed(what), { when: write(), ...more });
  const kind = (k) => () => app.doc?.kind === k && !app.onStart;
  const typeset = { for: 'doc', when: () => Boolean(app.project) };
  const made = { for: 'doc', when: () => Boolean(app.pdfNow()) };

  // ───────────────────────── files
  add('home', '홈', 'Home', 'home', '', () => app.home(), { ...always, checked: () => app.onStart });
  add('new', '새 문서…', 'New document…', 'fileNew', 'Ctrl+N', () => app.newProject(), always);
  add('newMenu', '새로 만들기', 'New', 'plus', '', () => app.menu('new', 'newMenu'), always);
  add('newFile', '프로젝트에 새 파일…', 'New file in the project…', 'add', 'Ctrl+Alt+N', () => app.newFile(), { ...typeset, when: () => Boolean(app.project && !app.project.readOnly) });
  add('open', '열기…', 'Open…', 'folderOpen', 'Ctrl+O', () => app.open(), always);
  add('openFolder', '폴더 열기…', 'Open a folder…', 'folder', '', () => app.openFolder(), { for: '', when: () => desktop });
  add('save', '저장', 'Save', 'save', 'Ctrl+S', () => app.save(), any);
  add('saveAs', '사본 저장…', 'Save a copy…', 'saveAs', 'Ctrl+Shift+S', () => app.saveAs(), any);
  add('saveAll', '모두 저장', 'Save all', 'saveAll', '', () => app.saveAll(), any);
  add('exportPdf', 'PDF로 저장…', 'Save as PDF…', 'pdfExport', '', () => app.exportTo('pdf'), { for: 'doc', when: () => Boolean(app.project || app.pdfNow()) });
  add('exportPs', 'PostScript(PS)로 저장…', 'Save as PostScript (PS)…', 'printBooklet', '', () => app.exportTo('ps'), { for: 'doc', when: () => Boolean(app.project || app.pdfNow()) });
  add('exportEps', '쪽을 EPS 그림으로 저장…', 'Save a page as an EPS picture…', 'areaSave', '', () => app.exportTo('eps'), { for: 'doc', when: () => Boolean(app.project || app.pdfNow()) });
  add('exportPng', '쪽을 그림(PNG)으로 저장…', 'Save pages as pictures (PNG)…', 'exportImage', '', () => app.exportTo('png'), { for: 'doc', when: () => Boolean(app.project || app.pdfNow()) });
  add('exportDocx', 'Word(DOCX)로 저장…', 'Save as Word (DOCX)…', 'wordFile', '', () => app.exportTo('docx'), tex);
  add('exportHtml', 'HTML로 저장…', 'Save as HTML…', 'htmlFile', '', () => app.exportTo('html'), tex);
  add('exportMd', 'Markdown으로 저장…', 'Save as Markdown…', 'mdFile', '', () => app.exportTo('md'), tex);
  add('exportTxt', '텍스트로 저장…', 'Save as plain text…', 'textFile', '', () => app.exportTo('txt'), tex);
  add('exportZip', '프로젝트를 ZIP으로 저장…', 'Save the project as a ZIP…', 'exportFile', '', () => app.exportTo('zip'), typeset);
  add('toLatex', 'LaTeX 문서로 바꾸기', 'Turn into LaTeX', 'convertKind', '', () => app.toLatex(), { when: () => app.mode === 'md' });
  add('print', '인쇄…', 'Print…', 'print', 'Ctrl+P', () => app.print(), { for: '', when: () => app.docs.length > 0 });
  add('share', '공유…', 'Share…', 'sharePeople', '', () => app.share(), { for: 'doc', when: () => Boolean(app.server && !app.server.local && app.project?.role === 'owner') });
  add('close', '닫기', 'Close', 'closeTab', 'Ctrl+F4 | Ctrl+W', () => app.close(), any);
  add('closeOthers', '다른 탭 닫기', 'Close the others', 'tabsCloseOthers', '', () => app.closeOthers(), { for: 'doc', when: () => app.docs.length > 1 });
  add('closeAll', '모두 닫기', 'Close all', 'closeAll', '', () => app.closeAll(), any);
  add('exit', '끝내기', 'Exit', 'exit', 'Alt+X', () => app.exit(), { for: '', when: () => desktop });
  add('reveal', '파일 위치 열기', 'Show in folder', 'fileReveal', '', () => app.reveal(), { for: 'doc', when: () => desktop && Boolean(app.doc?.file) });

  // ───────────────────────── editing
  add('undo', '되돌리기', 'Undo', 'undo', 'Ctrl+Z', () => app.view.undo(-1), { when: () => app.view?.can(-1) });
  add('redo', '다시 실행', 'Redo', 'redo', 'Ctrl+Y | Ctrl+Shift+Z', () => app.view.undo(1), { when: () => app.view?.can(1) });
  add('cut', '오려 두기', 'Cut', 'cut', 'Ctrl+X', () => app.clipboard('cut'), { when: write() });
  add('copy', '복사하기', 'Copy', 'copy', 'Ctrl+C', () => app.clipboard('copy'), { for: 'doc', when: () => app.doc?.kind === 'tex' || app.hasSelection() });
  add('paste', '붙이기', 'Paste', 'paste', 'Ctrl+V', () => app.clipboard('paste'), { when: write() });
  add('selectAll', '모두 선택', 'Select all', 'selectAll', 'Ctrl+A', () => app.doc.view.selectAll(), { for: 'doc', when: () => app.doc?.kind !== 'image' });
  add('find', '찾기', 'Find', 'search', 'Ctrl+F', () => app.find(false), any);
  add('replace', '찾아 바꾸기', 'Replace', 'replace', 'Ctrl+H', () => app.find(true));
  add('findNext', '다음 찾기', 'Find next', 'stepForward', 'F3', () => app.panels.findStep(1), any);
  add('findPrev', '이전 찾기', 'Find previous', 'stepBack', 'Shift+F3', () => app.panels.findStep(-1), any);
  add('goTo', '줄로 가기…', 'Go to a line…', 'goTo', 'Ctrl+G', () => app.goTo());
  add('openTarget', '가리키는 곳으로', 'Go to what it names', 'openTarget', 'F12', () => app.openTarget(), { for: 'tex' });
  deed('indentMore', '들여쓰기', 'Indent', 'indentMore', 'Ctrl+]', 'more'); deed('indentLess', '내어쓰기', 'Outdent', 'hangingIndent', 'Ctrl+[', 'less');
  deed('lineUp', '줄을 위로', 'Move the line up', 'moveUp', 'Alt+ArrowUp', 'up'); deed('lineDown', '줄을 아래로', 'Move the line down', 'moveDown', 'Alt+ArrowDown', 'down');
  deed('lineCopy', '줄 한 벌 더', 'Copy the line below', 'duplicate', 'Alt+Shift+ArrowDown', 'copy'); deed('lineDelete', '줄 지우기', 'Delete the line', 'trash', 'Ctrl+Shift+K', 'delete');
  deed('nextSame', '같은 말 하나 더 선택', 'Select the next same word', 'nextSame', 'Ctrl+D', 'next'); deed('complete', '자동 완성', 'Complete', 'completeWord', 'Ctrl+Space', 'complete');
  const see = { when: null };
  deed('fold', '접기', 'Fold', 'mdFold', 'Ctrl+Alt+[', 'fold', see); deed('unfold', '펴기', 'Unfold', 'chevronDown', 'Ctrl+Alt+]', 'unfold', see); deed('foldAll', '모두 접기', 'Fold all', 'foldAll', '', 'foldAll', see); deed('unfoldAll', '모두 펴기', 'Unfold all', 'unfoldAll', '', 'unfoldAll', see);
  add('tidy', '원문 정돈', 'Tidy the source', 'autoArrange', 'Alt+Shift+F', () => app.tidy(), { for: 'text', when: write(() => ['tex', 'bib'].includes(app.mode)) });
  add('removeComments', '주석 모두 지우기', 'Take away every comment', 'clearFormat', '', () => app.removeComments(), { for: 'tex', when: write() });

  // ───────────────────────── typesetting and its result
  add('build', '조판하기', 'Typeset', 'play', 'F5 | Ctrl+Shift+B', () => app.build(), { for: 'doc', when: () => Boolean(app.project) && !app.project.busy });
  add('buildAgain', '처음부터 다시 조판', 'Typeset from the beginning', 'refresh', '', () => app.build({ clean: true }), { for: 'doc', when: () => Boolean(app.project) && !app.project.busy });
  add('buildStop', '조판 멈추기', 'Stop typesetting', 'stop', 'Shift+F5', () => app.project.stop(), { for: 'doc', when: () => Boolean(app.project?.busy) });
  add('preview', '미리보기 켜기/끄기', 'Preview on/off', 'mdBoth', 'Ctrl+Alt+P', () => app.previewSwitch(), { for: 'doc', when: kind('tex'), checked: () => app.settings.previewOn });
  add('previewWindow', '미리보기를 따로 띄우기', 'Preview in its own window', 'mdShow', 'Ctrl+Alt+W', () => app.previewWindow(), { for: 'doc', when: kind('tex'), checked: () => app.settings.previewOn && app.settings.previewPlace === 'window' });
  add('syncForward', '이 줄을 미리보기에서 보기', 'Show this line in the preview', 'mdSync', 'Ctrl+Alt+J', () => app.syncForward(), { for: 'tex', when: () => Boolean(app.project?.pdf?.sync) });
  add('mainFile', '이 파일을 주 파일로', 'Typeset from this file', 'star', '', () => app.setMain(app.doc.path), { for: 'tex', checked: () => app.project?.main(app.doc?.path) === app.doc?.path });
  add('problemNext', '다음 문제로', 'Next problem', 'problems', 'F8', () => app.panels.nextProblem(1), typeset);
  add('problemPrev', '이전 문제로', 'Previous problem', 'warning', 'Shift+F8', () => app.panels.nextProblem(-1), typeset);
  add('showLog', '조판 기록', 'Log of the engine', 'console', '', () => app.panel('bottom', 'log'), typeset);
  add('packages', '패키지 관리…', 'Packages…', 'embedObject', '', () => app.settingsWindow('packages'), always);
  add('engineSettings', '조판 엔진 설정…', 'Settings of the engine…', 'engineSettings', '', () => app.settingsWindow('engine'), always);

  // ───────────────────────── putting things in
  for (const [, , , list] of [...TEXT, ...MATH]) {
    for (const entry of list) { const [id, ko, en, icon, , more] = entry; add(`i_${id}`, ko, en, icon, more.key ?? '', () => app.insert(entry), { for: 'tex', when: write() }); }
  }
  for (const s of SIZES) add(`size_${s}`, `\\${s}`, `\\${s}`, `text:${{ tiny: '5', scriptsize: '7', footnotesize: '8', small: '9', normalsize: '10', large: '12', Large: '14', LARGE: '17', huge: '20', Huge: '25' }[s]}`, '', () => app.view.wrap(`{\\${s} `, '}'), { for: 'tex', when: write() });
  add('symbols', '문자표…', 'Table of characters…', 'symbol', 'Ctrl+F10', () => app.symbols(), { when: write() });
  add('fonts', '글꼴…', 'Fonts…', 'font', 'Alt+L', () => app.fonts(), { for: 'tex', when: write(() => Boolean(app.project)) });
  add('addSource', '문헌 추가…', 'Add a source…', 'database', '', () => app.source(), typeset);

  // ───────────────────────── what the caret stands in
  const inside = (test) => ({ for: 'tex', when: write(() => app.items().some(test)) });
  const cells = inside((x) => x.tools.includes('rowAdd'));
  add('editTable', '표 편집기로 열기…', 'Open in the table editor…', 'tableProperties', '', () => app.table(true), inside((x) => x.tools.includes('editTable')));
  for (const [id, ko, en, icon] of [['rowAdd', '줄 추가', 'Add a row', 'rowBelow'], ['colAdd', '칸 추가', 'Add a column', 'colRight'], ['rowDrop', '줄 지우기', 'Delete the row', 'rowDelete'], ['colDrop', '칸 지우기', 'Delete the column', 'colDelete'], ['tidyTable', '칸 맞추어 정돈', 'Line the cells up', 'cellOptions']]) add(id, ko, en, icon, '', () => app.cells(id === 'tidyTable' ? 'tidy' : id), cells);
  add('editFormula', '수식 편집기…', 'Formula editor…', 'equationEdit', 'Ctrl+Alt+E', () => app.formula(), always);
  add('replacePicture', '그림 바꾸기…', 'Another picture…', 'imageReplace', '', () => app.insertPicture(true), inside((x) => x.tools.includes('replacePicture')));
  add('promote', '제목 한 단계 위로', 'Heading one level up', 'promote', 'Alt+Shift+ArrowLeft', () => app.level(-1), inside((x) => x.tools.includes('promote')));
  add('demote', '제목 한 단계 아래로', 'Heading one level down', 'demote', 'Alt+Shift+ArrowRight', () => app.level(1), inside((x) => x.tools.includes('demote')));
  add('unwrap', '모양 벗기기', 'Take the look away', 'clear', '', () => app.unwrap(), inside((x) => x.tools.includes('unwrap')));
  add('packageSettings', '이 패키지 관리…', 'Manage this package…', 'wrench', '', () => app.settingsWindow('packages', app.packageHere()), { for: 'tex', when: () => app.items().some((x) => x.tools.includes('packageSettings')) });
  add('bibliographyPanel', '문헌 목록 보기', 'Show the sources', 'bookFile', '', () => app.panel('right', 'sources'), typeset);

  // ───────────────────────── tools
  add('aiPanel', 'AI 도우미', 'AI assistant', 'aiPanel', 'Ctrl+Shift+Space', () => app.panel('right', 'ai'), { ...always, checked: () => app.settings.rightOpen && app.settings.rightTab === 'ai' });
  add('aiSettings', 'AI 연결 설정…', 'AI connection…', 'aiConnect', '', () => app.settingsWindow('ai'), always);
  add('history', '이전 버전…', 'Earlier versions…', 'history', '', () => app.panel('bottom', 'history'), typeset);
  add('stats', '문서 통계', 'Statistics', 'docStats', '', () => app.panel('bottom', 'stats'), typeset);
  flip('spellcheck', '맞춤법 밑줄', 'Underline spelling', 'spellcheck', '', 'spellcheck');

  // ───────────────────────── view
  add('zoomIn', '크게 보기', 'Zoom in', 'zoomIn', 'Ctrl+= | Ctrl+Num+', () => app.zoomStep(1), any); add('zoomOut', '작게 보기', 'Zoom out', 'zoomOut', 'Ctrl+- | Ctrl+Num-', () => app.zoomStep(-1), any); add('zoom100', '원래 크기', 'Usual size', 'zoomReset', 'Ctrl+0', () => app.zoomTo(1), any);
  const pages = (extra) => ({ for: 'doc', when: () => Boolean(app.pager), checked: extra });
  add('zoomWidth', '폭 맞춤', 'Fit the width', 'fitWidth', '', () => app.zoomTo('width'), pages(() => app.pager?.mode === 'width')); add('zoomPage', '쪽 맞춤', 'Fit the page', 'fitPage', '', () => app.zoomTo('page'), pages(() => app.pager?.mode === 'page'));
  add('onePage', '한 쪽씩', 'One page', 'viewPrint', '', () => app.across(1), pages(() => app.pager?.across === 1)); add('twoPages', '두 쪽씩', 'Two pages', 'woSidePages', '', () => app.across(2), pages(() => app.pager?.across === 2));
  add('areaSelect', '영역 선택 (그림으로 복사)', 'Choose an area (copy as a picture)', 'areaSelect', '', () => { const v = app.pager; v.setAreaMode(!v.areaMode); }, { ...made, checked: () => Boolean(app.pager?.areaMode) });
  add('areaSave', '영역을 그림으로 저장…', 'Save the area as a picture…', 'pictureSave', '', () => app.saveArea(), { for: 'doc', when: () => Boolean(app.pager?.area) });
  flip('wrap', '자동 줄 바꿈', 'Wrap lines', 'noWrap', 'Alt+Z', 'wrap'); flip('lineNumbers', '줄 번호', 'Line numbers', 'lineNumbers', '', 'lineNumbers');
  flip('statusBar', '상태 표시줄', 'Status bar', 'statusBar', '', 'showStatusBar');
  flip('leftPanel', '왼쪽 패널', 'Left panel', 'panelLeft', 'Ctrl+Alt+1', 'leftOpen'); flip('rightPanel', '오른쪽 패널', 'Right panel', 'panelRight', 'Ctrl+Alt+2', 'rightOpen'); flip('bottomPanel', '아래쪽 패널', 'Bottom panel', 'panelBottom', 'Ctrl+Alt+3', 'bottomOpen');
  add('focusMode', '집중 모드', 'Focus mode', 'focusMode', 'F11', () => app.focusMode(), { for: 'doc', checked: () => app.focused }); add('fullscreen', '전체 화면', 'Full screen', 'fullscreen', 'Alt+F11', () => app.fullscreen(), always);
  add('theme', '다음 테마', 'Next theme', 'palette', '', () => app.nextTheme(), always); add('themeMenu', '테마 고르기', 'Choose a theme', 'design', '', () => app.themes(), always);
  add('language', 'English', '한국어', 'globe', '', () => app.set({ language: getLanguage() === 'ko' ? 'en' : 'ko' }), always); add('settings', '설정…', 'Settings…', 'gear', 'Ctrl+,', () => app.settingsWindow(), always);
  add('account', '계정…', 'Account…', 'key', '', () => app.account.window(), { for: '', when: () => Boolean(app.server && !app.server.local) });
  add('guide', '사용 설명서', "User's guide", 'userGuide', 'F1', () => app.guide('guide'), always); add('tutorialDoc', '튜토리얼 문서', 'Tutorial (document)', 'tutorialDoc', '', () => app.guide('tutorial'), always); add('tutorial', '편집기에서 따라하기', 'Tutorial in the editor', 'tutorial', '', () => app.tutorial(), always); add('shortcuts', '단축키', 'Shortcuts', 'keyboard', 'Ctrl+F1', () => app.shortcuts(), always); add('about', 'MyLaTeX 정보', 'About MyLaTeX', 'info', '', () => app.about(), always);
  c.language.flag = true;
  return c;
}

/** Whether a command can be used now. */
export function usable(app, cmd) {
  if (cmd.for && (!app.doc || app.onStart)) return false;
  if ((cmd.for === 'text' || cmd.for === 'tex') && app.doc.kind !== 'tex') return false;
  if (cmd.for === 'tex' && app.mode !== 'tex') return false;
  return cmd.when ? Boolean(cmd.when()) : true;
}
/** The first key of a command, as a menu shows it. */
export const keyOf = (cmd) => (cmd.key ?? '').split(' | ')[0].trim().replace('ArrowUp', '↑').replace('ArrowDown', '↓').replace('ArrowLeft', '←').replace('ArrowRight', '→').replace('Num+', '+').replace('Num-', '-');

export const headName = (id) => ({ part: T('부', 'Part'), chapter: T('장', 'Chapter'), section: T('절', 'Section'), subsection: T('소절', 'Subsection'), subsubsection: T('소소절', 'Subsubsection'), paragraph: T('문단 제목', 'Paragraph'), subparagraph: T('작은 문단 제목', 'Subparagraph') })[id];

export function makeMenus(app) {
  const item = (id, more = {}) => {
    if (id === 'sep' || typeof id === 'object') return id;
    const cmd = app.commands[id];
    return { id, label: cmd.label, icon: cmd.icon, key: keyOf(cmd) || undefined, disabled: !usable(app, cmd), danger: cmd.danger, checked: cmd.checked && usable(app, cmd) ? Boolean(cmd.checked()) : undefined, run: () => app.act(id), ...more };
  };
  const list = (...ids) => ids.map((i) => item(i));
  const sub = (ko, en, icon, items, more = {}) => ({ label: T(ko, en), icon, items, disabled: !items.some((x) => x !== 'sep' && !x.disabled), ...more });
  const own = (label, icon, fn, more = {}) => ({ label, icon, run: fn, ...more });
  const chip = (color) => `<span class="menu-swatch" style="background:${color}"></span>`;
  const group = (from, id) => { const g = from.find((x) => x[0] === id); return sub(g[1], g[2], { letters: 'letterShape', parts: 'outline', lists: 'list', floats: 'imageInline', refs: 'crossRef', boxes: 'textBoxIcon', formulas: 'equation', shapes: 'slObjects', big: 'blockSum', matrices: 'grid', accents: 'latinLetters' }[id], list(...g[3].map((x) => `i_${x[0]}`))); };
  const signs = (id) => { const g = SIGNS.find((x) => x[0] === id); return { label: T(g[1], g[2]), icon: `sign:${g[3][0][1]}`, disabled: !usable(app, app.commands.i_inline), items: g[3].slice(0, 36).map((s) => ({ label: `${s[1]}   ${s[0]}`, icon: `sign:${s[1]}`, run: () => app.sign(s) })) }; };
  const COLORS = [['red', T('빨강', 'Red'), '#e53935'], ['blue', T('파랑', 'Blue'), '#1e40ff'], ['green', T('초록', 'Green'), '#00a000'], ['orange', T('주황', 'Orange'), '#ff8000'], ['purple', T('보라', 'Purple'), '#b00050'], ['violet', T('제비꽃', 'Violet'), '#800080'], ['teal', T('청록', 'Teal'), '#008080'], ['brown', T('갈색', 'Brown'), '#bf8040'], ['gray', T('회색', 'Grey'), '#808080']];
  const m = {
    new: () => [item('new'), item('newFile'), 'sep', ...app.sampleGroups().map((g) => ({ label: g.name, icon: g.icon, items: g.samples.map((x) => own(x.name, `thumb:${x.id}-${getLanguage()}`, () => app.newProject(x.id))) })), 'sep', ...list('open', 'openFolder').filter((x) => !x.disabled)],
    recent: () => (app.recent.length ? [...app.recent.slice(0, 15).map((r) => own(r.name ?? baseName(r.path), fileIcon(r.path), () => app.openRecent(r), { key: '' })), 'sep', own(T('목록 비우기', 'Clear the list'), 'clearHistory', () => app.clearRecent())] : [own(T('최근 문서가 없습니다', 'No recent documents'), 'info', () => {}, { disabled: true })]),
    colors: () => [...COLORS.map(([v, name, look]) => ({ label: name, flag: chip(look), run: () => { app.view.wrap(`\\textcolor{${v}}{`, '}'); app.need('xcolor'); } }))],
    sizes: () => list(...SIZES.map((s) => `size_${s}`)),
    greek: () => signs('greek').items, relations: () => signs('relations').items, operators: () => signs('operators').items, arrows: () => signs('arrows').items, logic: () => signs('logic').items,
    engines: () => [['tectonic', T('내장 엔진', 'Built-in engine')], ['pdflatex', 'pdfLaTeX'], ['xelatex', 'XeLaTeX'], ['lualatex', 'LuaLaTeX']].filter(([id]) => id === 'tectonic' || (app.engines ?? []).some((e) => e.id === id)).map(([id, name]) => ({ label: name, icon: id === 'tectonic' ? 'embedObject' : 'wrench', checked: (app.project?.own.engine || app.settings.engine) === id, run: () => { app.project?.choose({ engine: id }); app.build(); } })),
    zoom: () => (app.pager ? [...[0.5, 0.75, 1, 1.25, 1.5, 2, 3].map((z) => own(`${z * 100}%`, `text:${z * 100}`, () => app.zoomTo(z), { checked: !app.pager.mode && Math.abs(app.pager.zoom - z) < 0.005 })), 'sep', ...list('zoomWidth', 'zoomPage', 'onePage', 'twoPages')] : list('zoomIn', 'zoomOut', 'zoom100')),
    theme: () => [['LIGHT', T('밝은 테마', 'Light'), 'sun', LIGHT_THEMES], ['DARK', T('어두운 테마', 'Dark'), 'moon', DARK_THEMES], ['CONTRAST', T('고대비', 'High contrast'), 'contrastSystem', CONTRAST_THEMES]].map(([, name, icon, themes]) => ({ label: name, icon, items: [...themes.slice(0, themes.length > 18 ? 17 : 18).map((x) => ({ label: themeName(x.id, getLanguage()), flag: chip(`linear-gradient(135deg, ${x.colors?.bg ?? '#fff'} 50%, ${x.colors?.accent ?? '#28f'} 50%)`), checked: app.settings.theme === x.id, run: () => app.set({ theme: x.id }) })), ...(themes.length > 18 ? [own(T('모든 테마…', 'All themes…'), 'palette', () => app.themes())] : [])] })),
    heads: () => [...HEADS.map((h) => ({ label: headName(h), icon: `text:${HEADS.indexOf(h) + 1}`, run: () => app.view.heading(h) })), 'sep', own(T('본문', 'Text'), 'clear', () => app.view.heading(''))],
  };
  const bar = {
    file: [T('파일', 'File'), 'folder', () => [item('new'), sub('서식으로 시작', 'Start from a template', 'samples', app.sampleGroups().map((g) => ({ label: g.name, icon: g.icon, items: g.samples.map((x) => own(x.name, `thumb:${x.id}-${getLanguage()}`, () => app.newProject(x.id))) }))), item('newFile'), 'sep', ...list('open', 'openFolder').filter((x) => !(x.id === 'openFolder' && !desktop)), sub('최근 문서', 'Recent', 'recent', m.recent()), 'sep', ...list('save', 'saveAs', 'saveAll'),
      sub('내보내기', 'Export', 'exportFile', [...list('exportPdf', 'exportPs', 'exportEps', 'exportPng'), 'sep', ...list('exportDocx', 'exportHtml', 'exportMd', 'exportTxt', 'exportZip')]), item('toLatex'), 'sep', item('print'), ...(app.server ? [item('share')] : [item('reveal')]), 'sep', ...list('close', 'closeAll', ...(desktop ? ['exit'] : []))]],
    edit: [T('편집', 'Edit'), 'edit', () => [...list('undo', 'redo'), 'sep', ...list('cut', 'copy', 'paste', 'selectAll'), 'sep', ...list('find', 'replace', 'findNext', 'findPrev', 'goTo', 'openTarget'), 'sep', sub('줄', 'Lines', 'lineNumbers', [...list('i_comment', 'indentMore', 'indentLess'), 'sep', ...list('lineUp', 'lineDown', 'lineCopy', 'lineDelete'), 'sep', item('nextSame')]), sub('접기', 'Folding', 'mdFold', list('fold', 'unfold', 'foldAll', 'unfoldAll')), 'sep', ...list('complete', 'tidy', 'removeComments')]],
    insert: [T('입력', 'Insert'), 'iconInsert', () => [group(TEXT, 'parts'), group(TEXT, 'letters'), sub('글자 크기', 'Size of letters', 'fontUp', m.sizes()), item('fonts'), group(TEXT, 'lists'), 'sep', ...list('i_picture', 'i_table'), group(TEXT, 'floats'), group(TEXT, 'refs'), group(TEXT, 'boxes'), 'sep', ...list('addSource', 'symbols')]],
    math: [T('수식', 'Formulas'), 'equation', () => [item('editFormula'), 'sep', ...MATH.map((g) => group(MATH, g[0])), 'sep', ...SIGNS.slice(0, 5).map((g) => signs(g[0]))]],
    table: [T('표', 'Table'), 'table', () => [...list('i_table', 'editTable'), 'sep', ...list('rowAdd', 'colAdd', 'rowDrop', 'colDrop'), 'sep', item('tidyTable'), ...list('i_longtable', 'i_tabularx')]],
    build: [T('조판', 'Typeset'), 'play', () => [...list('build', 'buildAgain', 'buildStop'), 'sep', ...list('preview', 'previewWindow', 'syncForward'), 'sep', ...list('problemNext', 'problemPrev', 'showLog'), 'sep', item('mainFile'), sub('엔진', 'Engine', 'speed', m.engines(), app.project ? {} : { disabled: true }), ...list('packages', 'engineSettings')]],
    view: [T('보기', 'View'), 'eye', () => [sub('확대/축소', 'Zoom', 'zoomIn', m.zoom()), ...list('areaSelect', 'areaSave'), 'sep', ...list('wrap', 'lineNumbers', 'spellcheck'), 'sep', ...list('leftPanel', 'rightPanel', 'bottomPanel', 'statusBar'), 'sep', ...list('focusMode', 'fullscreen'), 'sep', sub('테마', 'Theme', 'palette', m.theme()), item('language', { flag: undefined }), item('settings')]],
    tools: [T('도구', 'Tools'), 'toolsMenu', () => [...list('aiPanel', 'aiSettings'), 'sep', ...list('bibliographyPanel', 'history', 'stats'), 'sep', ...list('packages', 'settings'), ...(app.server && !app.server.local ? ['sep', item('account')] : [])]],
    help: [T('도움말', 'Help'), 'question', () => [...list('guide', 'tutorialDoc', 'tutorial', 'shortcuts'), 'sep', item('about')]],
  };
  return { item, list, sub, own, parts: m, bar };
}
