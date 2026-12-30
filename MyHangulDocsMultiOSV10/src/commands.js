// Everything the menus, the bars, the keyboard and the assistant's buttons can do, once: a command has a
// name in both languages, a picture, keys, what it does, and when it can be used or is switched on.
// Keys: 'Ctrl+B'; several with ' | '; one after the other with ', ' ('Ctrl+N, T').
import { markdownSettings } from './markdown/mdeditor.js';
import { mdTags, mdTools } from './markdownview.js';
import { T, getLanguage } from './i18n.js';
import * as L from './lists.js';
import { shapeIcon } from './shapeicons.js';
import { fileIcon } from './files.js';
import { themeName, LIGHT_THEMES, DARK_THEMES, CONTRAST_THEMES } from './themes.js';
import { baseName, desktop } from './platform/native.js';

export function makeCommands(app) {
  const s = () => app.view?.state;
  const f = () => s()?.format ?? { char: {}, para: {} };
  const run = (method, args) => () => app.run(method, args);
  const c = {};
  // What a command works on: a document of pages ('hwp'), any open file ('doc'), or nothing ('').
  const add = (id, ko, en, icon, key, fn, more = {}) => { c[id] = { id, get label() { return T(ko, en); }, icon, key, run: fn, for: 'hwp', ...more }; };
  const always = { for: '' }; const any = { for: 'doc' };
  const inTable = { when: () => Boolean(s()?.table) };
  const cells = { when: () => Boolean(s()?.cells) };
  const chosen = { when: () => Boolean(s()?.objs.length) };
  const several = { when: () => (s()?.objs.length ?? 0) > 1 };
  const set = (key, value) => () => app.set({ [key]: value });
  const flip = (id, ko, en, icon, key, name, more) => add(id, ko, en, icon, key, () => app.set({ [name]: !app.settings[name] }), { checked: () => app.settings[name], for: '', ...more });
  const d = app.dialogs;

  // ───────────────────────── files
  add('home', '홈', 'Home', 'home', '', () => app.home(), { ...always, checked: () => app.onStart });
  add('new', '새 문서', 'New document', 'fileNew', 'Alt+N', () => app.newDoc(), always);
  add('newMarkdown', '새 Markdown 문서', 'New Markdown document', 'mdFile', 'Ctrl+Alt+N', () => app.newMarkdown(), always);
  add('newMenu', '새로 만들기', 'New', 'plus', '', () => app.menu('new', 'newMenu'), always);
  add('open', '열기…', 'Open…', 'folderOpen', 'Ctrl+O | Alt+O', () => app.open(), always);
  add('save', '저장', 'Save', 'save', 'Ctrl+S | Alt+S', () => app.save(), any);
  add('saveAs', '다른 이름으로 저장…', 'Save as…', 'saveAs', 'Alt+V | Ctrl+Shift+S', () => app.saveAs(), any);
  add('saveAll', '모두 저장', 'Save all', 'saveAll', '', () => app.saveAll(), any);
  add('exportPdf', 'PDF로 저장…', 'Save as PDF…', 'pdfExport', '', () => app.exportTo('pdf'), { for: 'doc', when: () => app.doc?.kind !== 'pdf' });
  add('exportMd', 'Markdown으로 저장…', 'Save as Markdown…', 'mdFile', '', () => app.exportTo('md'), any);
  add('exportHwp', 'HWP로 변환…', 'Convert to HWP…', 'hwpFile', '', () => app.exportTo('hwp'), any);
  add('exportHwpx', 'HWPX로 변환…', 'Convert to HWPX…', 'convertKind', '', () => app.exportTo('hwpx'), any);
  add('exportDocx', 'Word 문서(DOCX)로 변환…', 'Convert to DOCX…', 'wordFile', '', () => app.exportTo('docx'), any);
  add('exportOdt', 'ODT로 변환…', 'Convert to ODT…', 'exportXps', '', () => app.exportTo('odt'), any);
  add('exportRtf', 'RTF로 변환…', 'Convert to RTF…', 'textFile', '', () => app.exportTo('rtf'), any);
  add('exportHtml', 'HTML로 변환…', 'Convert to HTML…', 'htmlFile', '', () => app.exportTo('html'), any);
  add('exportEpub', '전자책(EPUB)으로 변환…', 'Convert to EPUB…', 'bookFile', '', () => app.exportTo('epub'), any);
  add('exportTxt', '텍스트로 변환…', 'Convert to text…', 'pasteText', '', () => app.exportTo('txt'), any);
  add('exportPng', '쪽을 그림으로 저장…', 'Save pages as pictures…', 'exportImage', '', () => app.exportPages(), any);
  add('convertFiles', '여러 파일 한꺼번에 변환…', 'Convert many files…', 'batchConvert', '', () => app.convertMany(), always);
  add('toHwp', '편집할 수 있는 문서로 바꾸기', 'Turn into an editable document', 'convertKind', '', () => app.toDocument(), { for: 'doc', when: () => app.doc && app.doc.kind !== 'hwp' });
  add('toMarkdown', 'Markdown 편집기로 열기', 'Open in the Markdown editor', 'mdWrite', '', () => app.toMarkdown(), { for: 'doc', when: () => app.doc && app.doc.kind !== 'md' });
  add('docInfo', '문서 정보…', 'Document properties…', 'docProps', 'Ctrl+Q, I', () => d.documentInfo());
  add('password', '문서 암호…', 'Password…', 'fileLock', '', () => d.password());
  add('print', '인쇄…', 'Print…', 'print', 'Ctrl+P | Alt+P', () => app.print(), any);
  add('close', '닫기', 'Close', 'closeTab', 'Ctrl+F4 | Ctrl+W', () => app.close(), any);
  add('closeOthers', '다른 탭 닫기', 'Close the others', 'tabsCloseOthers', '', () => app.closeOthers(), { for: 'doc', when: () => app.docs.length > 1 });
  add('closeAll', '모두 닫기', 'Close all', 'closeAll', '', () => app.closeAll(), any);
  add('exit', '끝내기', 'Exit', 'exit', 'Alt+X', () => app.exit(), always);
  add('reveal', '파일 위치 열기', 'Show in folder', 'fileReveal', '', () => app.reveal(), { for: 'doc', when: () => desktop && Boolean(app.doc?.path) });

  // ───────────────────────── editing
  add('undo', '되돌리기', 'Undo', 'undo', 'Ctrl+Z', () => app.undo(-1), { for: 'doc', when: () => app.can(-1) });
  add('redo', '다시 실행', 'Redo', 'redo', 'Ctrl+Shift+Z | Ctrl+Y', () => app.undo(1), { for: 'doc', when: () => app.can(1) });
  add('cut', '오려 두기', 'Cut', 'cut', 'Ctrl+X', () => app.clipboard('cut'), { for: 'doc', when: () => app.hasSelection() && app.doc.kind !== 'pdf' });
  add('copy', '복사하기', 'Copy', 'copy', 'Ctrl+C', () => app.clipboard('copy'), { for: 'doc', when: () => app.hasSelection() });
  add('paste', '붙이기', 'Paste', 'paste', 'Ctrl+V', () => app.clipboard('paste'), { for: 'doc', when: () => app.doc?.kind !== 'pdf' });
  add('pasteText', '글자만 붙이기', 'Paste text only', 'pasteText', 'Ctrl+Shift+V | Ctrl+Alt+V', () => app.clipboard('plain'));
  add('copyLook', '모양 복사', 'Copy look', 'formatPainter', 'Alt+C', () => app.copyLook());
  add('pasteLook', '모양 붙이기', 'Paste look', 'styleGallery', 'Alt+Shift+C', run('paste_format', { what: 'both' }));
  add('delete', '지우기', 'Delete', 'trash', '', run('delete', {}), { when: () => app.hasSelection() });
  const inPdf = () => app.doc?.kind === 'pdf' && !app.onStart;
  add('areaSelect', '영역 선택 (그림으로 복사)', 'Choose an area (copy as a picture)', 'areaSelect', '', () => { const v = app.doc.view; v.setAreaMode(!v.areaMode); }, { for: 'doc', when: inPdf, checked: () => inPdf() && app.doc.view.areaMode });
  add('areaSave', '영역을 그림으로 저장…', 'Save the area as a picture…', 'areaSave', '', () => app.saveArea(), { for: 'doc', when: () => inPdf() && Boolean(app.doc.view.area) });
  add('selectAll', '모두 선택', 'Select all', 'selectAll', 'Ctrl+A', () => app.selectAll(), any);
  add('selectPara', '문단 선택', 'Select the paragraph', 'paragraphMark', '', run('select_para', {}));
  add('find', '찾기', 'Find', 'search', 'Ctrl+F', () => app.find(false), any);
  add('replace', '찾아 바꾸기', 'Replace', 'replace', 'Ctrl+H | Ctrl+F2', () => app.find(true), { for: 'doc', when: () => app.doc?.kind !== 'pdf' });
  add('findNext', '다음 찾기', 'Find next', 'stepForward', 'F3 | Ctrl+L', () => app.findStep(1), any);
  add('findPrev', '이전 찾기', 'Find previous', 'stepBack', 'Shift+F3', () => app.findStep(-1), any);
  add('goTo', '찾아가기…', 'Go to…', 'goTo', 'Alt+G', () => d.goTo());
  add('readOnly', '읽기 전용', 'Read only', 'readMode', '', () => app.readOnly(), { checked: () => s()?.read_only });

  // ───────────────────────── letters
  add('charShape', '글자 모양…', 'Letters…', 'letterShape', 'Alt+L', () => d.charShape());
  const mark = (id, ko, en, icon, key, name, off = false, value = true) => add(id, ko, en, icon, key, () => app.run('set_char', { [name]: f().char[name] !== off && f().char[name] ? off : value }), { checked: () => Boolean(f().char[name]) && f().char[name] !== off });
  mark('bold', '진하게', 'Bold', 'bold', 'Ctrl+B | Alt+Shift+B', 'bold'); mark('italic', '기울임', 'Italic', 'italic', 'Ctrl+I | Alt+Shift+I', 'italic');
  mark('underline', '밑줄', 'Underline', 'underline', 'Ctrl+U | Alt+Shift+U', 'underline', 'none', 'bottom'); mark('strike', '취소선', 'Strikethrough', 'strike', '', 'strike');
  mark('superscript', '위 첨자', 'Superscript', 'superscript', 'Alt+Shift+P', 'super'); mark('subscript', '아래 첨자', 'Subscript', 'subscript', 'Alt+Shift+S', 'sub');
  mark('outlineText', '외곽선', 'Outline', 'artOutline', '', 'outline'); mark('emboss', '양각', 'Emboss', 'letterStyle', '', 'emboss'); mark('engrave', '음각', 'Engrave', 'textEffects', '', 'engrave');
  add('grow', '글자 크게', 'Larger', 'fontUp', 'Alt+Shift+E | Ctrl+]', run('grow', { by: 1 })); add('shrink', '글자 작게', 'Smaller', 'fontDown', 'Alt+Shift+R | Ctrl+[', run('grow', { by: -1 }));
  add('spaceWider', '자간 넓게', 'Wider spacing', 'letterSpacing', 'Alt+Shift+W', run('set_char', { spacing_step: 1 })); add('spaceNarrower', '자간 좁게', 'Narrower spacing', 'lettersNarrower', 'Alt+Shift+N', run('set_char', { spacing_step: -1 }));
  add('widthWider', '장평 넓게', 'Wider letters', 'lettersWider', 'Alt+Shift+K', run('set_char', { ratio_step: 1 })); add('widthNarrower', '장평 좁게', 'Narrower letters', 'sizeWidth', 'Alt+Shift+J', run('set_char', { ratio_step: -1 }));
  add('textColor', '글자 색', 'Text colour', 'textColor', '', () => app.run('set_char', { color: app.lastColor }), { menu: 'colors' });
  add('highlight', '형광펜', 'Highlighter', 'highlight', '', () => app.run('highlight', { color: app.lastMark }), { menu: 'marks' });
  add('clearFormat', '모양 지우기', 'Clear the look', 'clearFormat', 'Ctrl+Space', run('clear_format', {}));
  add('dropCap', '문단 첫 글자 장식…', 'Drop cap…', 'dropCap', '', () => d.dropCap());
  // ───────────────────────── paragraphs
  add('paraShape', '문단 모양…', 'Paragraphs…', 'paraShape', 'Alt+T', () => d.paraShape());
  const KEYS = { justify: 'Ctrl+Shift+M', left: 'Ctrl+Shift+L', right: 'Ctrl+Shift+R', center: 'Ctrl+Shift+C', distribute: 'Ctrl+Shift+T' };
  const NAMES = { justify: ['양쪽 정렬', 'Justify'], left: ['왼쪽 정렬', 'Align left'], right: ['오른쪽 정렬', 'Align right'], center: ['가운데 정렬', 'Center'], distribute: ['배분 정렬', 'Distribute'], divide: ['나눔 정렬', 'Divide'] };
  for (const [a,, icon] of L.aligns()) add(`align_${a}`, ...NAMES[a], icon, KEYS[a] ?? '', run('set_para', { align: a }), { checked: () => f().para.align === a });
  add('indentMore', '들여쓰기 늘리기', 'Indent more', 'indentMore', 'Ctrl+Alt+F6', run('set_para', { left_step: 10 })); add('indentLess', '들여쓰기 줄이기', 'Indent less', 'indentLess', 'Ctrl+Alt+F5', run('set_para', { left_step: -10 }));
  add('hangIndent', '내어쓰기를 커서 자리로', 'Hang at the caret', 'tabStops', 'Shift+Tab', () => app.hang());
  add('linesWider', '줄 간격 늘리기', 'More line spacing', 'lineSpacing', 'Alt+Shift+Z', run('set_para', { line_spacing_step: 10 })); add('linesNarrower', '줄 간격 줄이기', 'Less line spacing', 'paraSpacing', 'Alt+Shift+A', run('set_para', { line_spacing_step: -10 }));
  add('bullets', '글머리표', 'Bullets', 'listBullet', 'Ctrl+Shift+Delete', () => app.run('set_para', f().para.head === 'bullet' ? { head: 'none' } : { bullet: app.lastBullet ?? '•' }), { checked: () => f().para.head === 'bullet', menu: 'bullets' });
  add('numbering', '문단 번호', 'Numbering', 'listNumber', 'Ctrl+Shift+Insert', () => app.run('set_para', f().para.head === 'number' ? { head: 'none' } : { number_format: app.lastNumbers ?? L.numberings()[0][1], level: 0 }), { checked: () => f().para.head === 'number', menu: 'numbers' });
  add('outlineOn', '개요 적용/해제', 'Outline on/off', 'outline', 'Ctrl+Insert', () => app.run('set_para', { head: f().para.head === 'outline' ? 'none' : 'outline' }), { checked: () => f().para.head === 'outline' });
  add('levelDown', '한 수준 증가', 'One level up', 'promote', 'Ctrl+-', run('set_para', { level_step: -1 }), { when: () => f().para.head !== 'none' }); add('levelUp', '한 수준 감소', 'One level down', 'demote', 'Ctrl+=', run('set_para', { level_step: 1 }), { when: () => f().para.head !== 'none' });
  add('styles', '스타일…', 'Styles…', 'styles', 'F6', () => app.panel('right', 'format'), {}); add('newStyle', '새 스타일…', 'New style…', 'newStyle', '', () => d.editStyle()); add('editStyle', '스타일 편집…', 'Edit this style…', 'styleGallery', '', () => d.editStyle(f().style?.id ?? f().style ?? 0));
  add('deleteStyle', '현재 스타일 지우기', 'Delete this style', 'deleteStyle', '', () => app.run('delete_style', { id: f().style?.id ?? f().style }), { danger: true });

  // ───────────────────────── insert
  add('shapes', '도형', 'Shape', 'shapes', '', () => app.place(app.lastShape ?? 'rect'), { menu: 'shapes' });
  add('table', '표…', 'Table…', 'table', 'Ctrl+N, T', () => d.newTable(), { menu: 'tableGrid' }); add('picture', '그림…', 'Picture…', 'picture', 'Ctrl+N, I', () => app.insertPicture());
  add('textBox', '글상자', 'Text box', 'textBoxIcon', 'Ctrl+N, B', () => app.place('textbox')); add('textArt', '글맵시…', 'Text art…', 'wordArt', '', () => d.textArt());
  add('chart', '차트…', 'Chart…', 'chartIcon', '', () => app.chart()); add('equation', '수식…', 'Equation…', 'equation', 'Ctrl+N, M', () => app.equation()); add('symbol', '문자표…', 'Symbols…', 'symbol', 'Ctrl+F10', () => app.symbols());
  add('hanja', '한자로 바꾸기…', 'Hanja…', 'hanja', 'F9', () => app.hanja()); add('footnote', '각주', 'Footnote', 'footnote', 'Ctrl+N, N', run('insert_note', { text: '' })); add('endnote', '미주', 'Endnote', 'endnote', 'Ctrl+N, E', run('insert_note', { end: true, text: '' }));
  add('memo', '메모…', 'Memo…', 'commentAdd', '', () => d.memo()); add('caption', '캡션…', 'Caption…', 'caption', 'Ctrl+N, C', () => d.caption());
  add('link', '하이퍼링크…', 'Link…', 'hyperlink', 'Ctrl+K, H', () => d.link()); add('bookmark', '책갈피…', 'Bookmark…', 'bookmark', 'Ctrl+K, B', () => d.bookmark()); add('crossRef', '상호 참조…', 'Cross-reference…', 'crossRef', 'Ctrl+K, R', () => d.crossRef());
  add('pressHere', '누름틀…', 'Press-here field…', 'field', 'Ctrl+K, E', () => d.pressHere()); add('dateTime', '날짜/시간…', 'Date and time…', 'dateTime', 'Ctrl+K, D', () => d.dateTime()); add('mergeField', '메일 머지 표시…', 'Merge field…', 'mergeField', 'Ctrl+K, M', () => d.mergeField());
  add('ruby', '덧말…', 'Ruby text…', 'rubyText', '', () => d.ruby()); add('overlap', '글자 겹치기…', 'Overlapped letters…', 'encloseChars', '', () => d.overlap()); add('insertFile', '문서 끼워 넣기…', 'Insert a file…', 'textFromFile', 'Ctrl+O, I', () => app.insertFile()); add('insertMarkdown', 'Markdown 넣기…', 'Insert Markdown…', 'mdPutText', '', () => d.markdownIn());
  add('toc', '차례 만들기…', 'Table of contents…', 'toc', '', () => d.contents()); add('tocUpdate', '차례 새로 고침', 'Refresh the contents', 'tocUpdate', '', run('insert_toc', { update: true })); add('indexMark', '찾아보기 표시…', 'Index mark…', 'indexMark', 'Ctrl+K, I', () => d.indexMark()); add('index', '찾아보기 만들기', 'Make the index', 'indexList', '', run('insert_index', {})); add('updateFields', '필드 새로 고침', 'Refresh the fields', 'refresh', 'Ctrl+K, F', run('update_fields', {}));
  for (const [k, ko, en, icon] of [['button', '명령 단추…', 'Button…', 'formButton'], ['check', '선택 상자…', 'Check box…', 'formCheckBox'], ['radio', '라디오 단추…', 'Radio button…', 'formRadio'], ['combo', '콤보 상자…', 'Combo box…', 'formCombo'], ['edit', '입력 상자…', 'Edit box…', 'formEdit']]) add(`form_${k}`, ko, en, icon, '', () => d.formObject(k));

  // ───────────────────────── pages
  add('pageSetup', '편집 용지…', 'Page setup…', 'pageSetup', 'F7', () => d.pageSetup()); add('columnsSetup', '다단 설정…', 'Columns…', 'columnSettings', '', () => d.pageSetup('columns')); add('sectionSetup', '구역 설정…', 'Section…', 'sectionSettings', '', () => d.pageSetup('section')); add('pageBorder', '쪽 테두리/배경…', 'Page border…', 'pageBorders', '', () => d.pageSetup('border')); add('noteSetup', '각주/미주 모양…', 'Shape of notes…', 'noteShape', '', () => d.pageSetup('notes'));
  for (const n of [1, 2, 3]) add(`columns${n}`, `${['', '하나로', '둘로', '셋으로'][n]}`, ['', 'One', 'Two', 'Three'][n], ['', 'alignJustify', 'columns', 'woSidePages'][n], '', () => app.columns(n));
  add('newPage', '새 쪽 추가', 'New page', 'newPage', '', run('new_page')); add('pageBreak', '쪽 나누기', 'Page break', 'pageBreak', 'Ctrl+Enter', run('break', { kind: 'page' })); add('columnBreak', '단 나누기', 'Column break', 'columnBreak', 'Ctrl+Shift+Enter', run('break', { kind: 'column' })); add('columnsBreak', '다단 설정 나누기', 'New set of columns', 'sectionContinuous', 'Ctrl+Alt+Enter', run('break', { kind: 'columns' })); add('sectionBreak', '구역 나누기', 'Section break', 'sectionBreak', 'Alt+Shift+Enter', run('break', { kind: 'section' })); add('lineBreak', '줄 나누기', 'Line break', 'stepForward', 'Shift+Enter', run('break', { kind: 'line' }));
  add('header', '머리말', 'Header', 'header', 'Ctrl+N, H', run('header', { foot: false, apply: 0 })); add('footer', '꼬리말', 'Footer', 'footer', 'Ctrl+N, F', run('header', { foot: true, apply: 0 }));
  for (const [a, ko, en, icon] of [[1, '짝수 쪽 머리말', 'Header of even pages', 'masterEven'], [2, '홀수 쪽 머리말', 'Header of odd pages', 'masterOdd']]) add(`header${a}`, ko, en, icon, '', run('header', { foot: false, apply: a }));
  for (const [a, ko, en, icon] of [[1, '짝수 쪽 꼬리말', 'Footer of even pages', 'oddEven'], [2, '홀수 쪽 꼬리말', 'Footer of odd pages', 'headerLink']]) add(`footer${a}`, ko, en, icon, '', run('header', { foot: true, apply: a }));
  add('headerDelete', '머리말 지우기', 'Delete the header', 'trash', '', () => app.removeHeader(false)); add('footerDelete', '꼬리말 지우기', 'Delete the footer', 'clear', '', () => app.removeHeader(true));
  add('pageNumber', '쪽 번호 매기기…', 'Page numbers…', 'pageNumber', 'Ctrl+N, P', () => d.pageNumber()); add('newNumber', '새 번호로 시작…', 'Start with a new number…', 'newPageNumber', '', () => d.newNumber()); add('hideOnPage', '현재 쪽만 감추기…', 'Hide on this page…', 'hideOnPage', 'Ctrl+N, S', () => d.hideOnPage()); add('oddPage', '홀수 쪽에서 시작', 'Begin on an odd page', 'sectionBreakOdd', '', run('insert_misc', { what: 'page_odd', kind: 1 }));
  for (const [k, , icon] of L.masterApplies()) add(`master_${k}`, { both: '바탕쪽 (양쪽)', odd: '바탕쪽 (홀수 쪽)', even: '바탕쪽 (짝수 쪽)', last: '바탕쪽 (마지막 쪽)' }[k], { both: 'Master page', odd: 'Master page, odd', even: 'Master page, even', last: 'Master page, last' }[k], icon, '', run('insert_master', { apply: k }));
  add('masterDelete', '바탕쪽 지우기', 'Delete the master page', 'pageDelete', '', run('insert_master', { apply: 'both', delete: true }), { when: () => Boolean(app.view?.call('page_info').masters?.length) });
  add('leave', '본문으로 돌아가기', 'Back to the text', 'stepBack', 'Shift+Esc', run('leave', {}), { when: () => s()?.zone !== 'body' });

  // ───────────────────────── tables
  const t = (id, ko, en, icon, key, op, args = {}, more = inTable) => add(id, ko, en, icon, key, run('table', { op, ...args }), more);
  add('tableProps', '표/셀 속성…', 'Table and cells…', 'tableProperties', '', () => d.tableProps(), inTable); add('cellBorder', '셀 테두리/배경…', 'Borders and fill…', 'cellBorders', '', () => d.tableProps('border'), inTable); add('tableStyle', '표 마당…', 'Table looks…', 'tableStyles', '', () => d.tableStyle(), inTable);
  t('rowAbove', '위쪽에 줄 추가', 'Row above', 'rowAbove', '', 'insert_row_above'); t('rowBelow', '아래쪽에 줄 추가', 'Row below', 'rowBelow', 'Ctrl+Enter', 'insert_row_below'); t('colLeft', '왼쪽에 칸 추가', 'Column left', 'colLeft', '', 'insert_col_left'); t('colRight', '오른쪽에 칸 추가', 'Column right', 'colRight', '', 'insert_col_right');
  t('rowDelete', '줄 지우기', 'Delete row', 'rowDelete', 'Ctrl+Backspace', 'delete_row'); t('colDelete', '칸 지우기', 'Delete column', 'colDelete', '', 'delete_col'); t('tableDelete', '표 지우기', 'Delete table', 'tableDelete', '', 'delete_table', {}, { ...inTable, danger: true });
  t('merge', '셀 합치기', 'Merge cells', 'mergeCells', '', 'merge', {}, cells); add('split', '셀 나누기…', 'Split cells…', 'splitCell', '', () => d.splitCell(), inTable); t('sameHeight', '셀 높이를 같게', 'Same height', 'rowsEven', '', 'same_height', {}, cells); t('sameWidth', '셀 너비를 같게', 'Same width', 'colsEven', '', 'same_width', {}, cells);
  add('formula', '계산식…', 'Formula…', 'tableFormula', 'Ctrl+N, 1', () => d.formula(), inTable); t('sumAuto', '합계', 'Sum', 'blockSum', 'Ctrl+Shift+S', 'formula', { kind: 'sum', commas: true }); t('avgAuto', '평균', 'Average', 'blockAverage', 'Ctrl+Shift+A', 'formula', { kind: 'avg', commas: true }); t('productAuto', '곱', 'Product', 'blockProduct', 'Ctrl+Shift+P', 'formula', { kind: 'product', commas: true });
  t('fillSeries', '자동 채우기', 'Fill the series', 'cellSeries', '', 'fill_series', {}, cells); add('sortTable', '줄 정렬…', 'Sort rows…', 'tableSort', '', () => d.sortTable(), inTable); add('recalc', '다시 계산', 'Work out again', 'tableRecalc', '', run('recalc', {}), {});
  t('transpose', '줄/칸 바꾸기', 'Swap rows and columns', 'tableTranspose', '', 'transpose'); t('tableSplit', '표 나누기', 'Split the table', 'tableBreak', 'Ctrl+N, A', 'split_table'); t('tableJoin', '표 붙이기', 'Join with the next', 'tableJoin', 'Ctrl+N, Z', 'join_table'); t('tableToText', '표를 문자열로', 'Table to text', 'tableToText', '', 'to_text', { separator: '\t' }); t('clearCells', '셀 내용 지우기', 'Empty the cells', 'cellsDelete', '', 'clear');
  add('textToTable', '문자열을 표로…', 'Text to table…', 'wdChartFromTable', '', () => d.textToTable(), { when: () => s()?.range }); add('cellBlock', '셀 블록', 'Cell block', 'cellBlock', 'F5', () => app.cellBlock(), inTable);
  for (const [k, , icon] of [['top', 0, 'valignTop'], ['center', 0, 'valignMiddle'], ['bottom', 0, 'valignBottom']]) add(`cell_${k}`, { top: '셀 위쪽', center: '셀 가운데', bottom: '셀 아래쪽' }[k], { top: 'Top of the cell', center: 'Middle of the cell', bottom: 'Bottom of the cell' }[k], icon, '', run('set_cells', { valign: k }), { ...inTable, checked: () => s()?.table?.cell?.valign === k });

  // ───────────────────────── objects
  add('objectProps', '개체 속성…', 'Object…', 'objectProps', 'P', () => d.objectProps(), { when: () => Boolean(s()?.objs.length === 1 || s()?.table) }); add('editObject', '내용 편집', 'Edit', 'edit', '', () => app.editObject(), { when: () => ['equation', 'chart', 'textart', 'textbox'].includes(s()?.object?.type) });
  add('inline', '글자처럼 취급', 'In the line of text', 'imageInline', '', () => app.run('set_object', { inline: !s().object?.inline }), { ...chosen, checked: () => Boolean(s()?.object?.inline) });
  for (const [k, , icon] of L.wraps().filter((w) => w[0] !== 'tight')) add(`wrap_${k}`, { square: '어울림', topbottom: '자리 차지', behind: '글 뒤로', front: '글 앞으로' }[k], { square: 'Square', topbottom: 'Top and bottom', behind: 'Behind the text', front: 'In front of the text' }[k], icon, '', run('set_object', { inline: false, wrap: k }), { ...chosen, checked: () => s()?.object && !s().object.inline && s().object.wrap === k });
  for (const [k, ko, en, icon] of [['front', '맨 앞으로', 'To the front', 'bringFront'], ['forward', '앞으로', 'Forward', 'bringForward'], ['backward', '뒤로', 'Backward', 'sendBackward'], ['back', '맨 뒤로', 'To the back', 'sendBack']]) add(`order_${k}`, ko, en, icon, '', run('order', { to: k }), chosen);
  for (const [k, ko, en, icon] of [['left', '왼쪽 맞춤', 'Line up left', 'objectAlignLeft'], ['center', '가운데 맞춤', 'Line up centers', 'objectAlignCenter'], ['right', '오른쪽 맞춤', 'Line up right', 'objectAlignRight'], ['top', '위쪽 맞춤', 'Line up tops', 'objectAlignTop'], ['middle', '중간 맞춤', 'Line up middles', 'objectAlignMiddle'], ['bottom', '아래쪽 맞춤', 'Line up bottoms', 'objectAlignBottom'], ['across', '가로 간격을 같게', 'Same space across', 'objectSpaceAcross'], ['down', '세로 간격을 같게', 'Same space down', 'objectSpaceDown']]) add(`arrange_${k}`, ko, en, icon, '', run('align_objects', { how: k }), several);
  add('group', '개체 묶기', 'Group', 'groupShapes', 'Ctrl+G', run('group', {}), several); add('ungroup', '개체 풀기', 'Ungroup', 'ungroup', 'Ctrl+Shift+G', run('ungroup', {}), { when: () => s()?.object?.type === 'group' });
  add('flipH', '좌우 대칭', 'Mirror across', 'flipH', '', () => app.run('set_object', { flip_h: !s().object?.flip_h }), { when: () => s()?.object?.angle !== undefined }); add('flipV', '상하 대칭', 'Mirror down', 'flipV', '', () => app.run('set_object', { flip_v: !s().object?.flip_v }), { when: () => s()?.object?.angle !== undefined });
  add('turnRight', '오른쪽으로 90° 돌리기', 'Turn right', 'rotateRight', '', () => app.run('set_object', { angle: ((s().object?.angle ?? 0) + 90) % 360 }), { when: () => s()?.object?.angle !== undefined }); add('turnLeft', '왼쪽으로 90° 돌리기', 'Turn left', 'rotateLeft', '', () => app.run('set_object', { angle: ((s().object?.angle ?? 0) + 270) % 360 }), { when: () => s()?.object?.angle !== undefined });
  add('replacePicture', '그림 바꾸기…', 'Another picture…', 'imageReplace', '', () => app.replacePicture(), { when: () => s()?.object?.type === 'picture' }); add('savePicture', '그림 저장…', 'Save the picture…', 'pictureSave', '', () => app.savePicture(), { when: () => s()?.object?.type === 'picture' }); add('cropPicture', '그림 자르기…', 'Crop…', 'pictureCrop', '', () => d.objectProps('picture'), { when: () => s()?.object?.type === 'picture' });
  add('realSize', '원래 크기로', 'Real size', 'resetSize', '', () => app.realSize(), { when: () => s()?.object?.type === 'picture' });

  // ───────────────────────── tools
  add('aiPanel', 'AI 도우미', 'AI assistant', 'aiPanel', 'Ctrl+Shift+Space', () => app.panel('right', 'ai'), { ...always, checked: () => app.settings.rightOpen && app.settings.rightTab === 'ai' }); add('aiSettings', 'AI 연결 설정…', 'AI connection…', 'aiConnect', '', () => app.settingsWindow('ai'), always);
  add('macroRecord', '매크로 기록', 'Record a macro', 'macroRecord', 'Alt+Shift+H', () => app.macro('record'), { checked: () => s()?.recording }); add('macroRun', '매크로 실행…', 'Run a macro…', 'macroRun', 'Alt+Shift+L', () => app.macro('run')); add('commandRun', '명령 직접 실행…', 'Run commands…', 'macroEditor', '', () => app.macro('write'));
  add('mailMerge', '메일 머지…', 'Mail merge…', 'mergeDoc', 'Alt+M', () => d.mailMerge()); add('fillFields', '필드 채우기…', 'Fill the fields…', 'fillMode', '', () => d.fillFields()); add('formMode', '양식 모드', 'Form mode', 'formRun', '', run('form_mode', {}), { checked: () => s()?.form_mode });
  add('track', '변경 내용 추적', 'Track changes', 'trackChanges', 'Ctrl+Shift+E', run('track', {}), { checked: () => s()?.track }); add('accept', '변경 적용', 'Accept', 'acceptChange', '', run('settle', { accept: true })); add('reject', '변경 취소', 'Reject', 'rejectChange', '', run('settle', { accept: false })); add('acceptAll', '모두 적용', 'Accept all', 'acceptShown', '', run('settle', { accept: true, all: true })); add('rejectAll', '모두 취소', 'Reject all', 'rejectShown', '', run('settle', { accept: false, all: true })); add('compare', '문서 비교…', 'Compare…', 'compareDocs', '', () => app.compare());
  add('stats', '문서 통계', 'Statistics', 'docStats', '', () => app.panel('bottom', 'stats'), any);

  // ───────────────────────── view
  add('zoomIn', '크게 보기', 'Zoom in', 'zoomIn', 'Ctrl+Num+', () => app.zoomStep(1), any); add('zoomOut', '작게 보기', 'Zoom out', 'zoomOut', 'Ctrl+Num-', () => app.zoomStep(-1), any); add('zoom100', '100%', '100%', 'zoomReset', 'Ctrl+0', () => app.zoomTo(1), any);
  add('zoomWidth', '폭 맞춤', 'Fit the width', 'fitWidth', 'Ctrl+G, W', () => app.zoomTo('width'), { for: 'doc', checked: () => app.pager?.mode === 'width' }); add('zoomPage', '쪽 맞춤', 'Fit the page', 'fitPage', 'Ctrl+G, P', () => app.zoomTo('page'), { for: 'doc', checked: () => app.pager?.mode === 'page' });
  add('onePage', '한 쪽', 'One page', 'viewPrint', '', () => app.across(1), { for: 'doc', checked: () => app.pager?.across === 1 }); add('twoPages', '두 쪽', 'Two pages', 'woSidePages', '', () => app.across(2), { for: 'doc', checked: () => app.pager?.across === 2 });
  // How a Markdown document is seen, and how its pictures are saved.
  const md = { for: 'doc', when: () => app.doc?.kind === 'md' }; const seen = () => markdownSettings().mode;
  add('mdPreview', '미리보기 켜기/끄기', 'Preview on/off', 'mdBoth', 'Ctrl+Alt+P', () => app.doc.view.deed(seen() === 'edit' ? 'mode:both' : 'mode:edit'), { ...md, checked: () => app.doc?.kind === 'md' && seen() !== 'edit' });
  add('mdOnlyPreview', '미리보기만', 'Preview only', 'mdShow', '', () => app.doc.view.deed(seen() === 'show' ? 'mode:both' : 'mode:show'), { ...md, checked: () => app.doc?.kind === 'md' && seen() === 'show' });
  add('mdPictures', '그림 저장 방식…', 'How pictures are saved…', 'mdPutFiles', '', () => app.doc.view.askPut(), md);
  add('mdTags', 'Markdown 태그', 'Markdown marks', 'mdCode', '', () => app.menuAt(app.menus.parts.mdTags(), 'mdTags'), md);
  flip('ruler', '눈금자', 'Ruler', 'ruler', '', 'showRuler'); flip('statusBar', '상태 표시줄', 'Status bar', 'statusBar', '', 'showStatusBar');
  flip('leftPanel', '왼쪽 패널', 'Left panel', 'panelLeft', 'Ctrl+Alt+1', 'leftOpen'); flip('rightPanel', '오른쪽 패널', 'Right panel', 'panelRight', 'Ctrl+Alt+2', 'rightOpen'); flip('bottomPanel', '아래쪽 패널', 'Bottom panel', 'panelBottom', 'Ctrl+Alt+3', 'bottomOpen');
  add('focusMode', '집중 모드', 'Focus mode', 'focusMode', 'F11', () => app.focusMode(), { for: 'doc', checked: () => app.focused }); add('fullscreen', '전체 화면', 'Full screen', 'fullscreen', 'Alt+F11', () => app.fullscreen(), always);
  add('theme', '다음 테마', 'Next theme', 'palette', '', () => app.nextTheme(), always); add('themeMenu', '테마 고르기', 'Choose a theme', 'design', '', () => app.themes(), always);
  add('language', 'English', '한국어', 'globe', '', () => app.set({ language: getLanguage() === 'ko' ? 'en' : 'ko' }), always); add('settings', '설정…', 'Settings…', 'gear', 'Ctrl+,', () => app.settingsWindow(), always);
  add('guide', '사용 설명서', "User's guide", 'userGuide', 'F1', () => app.guide('guide'), always); add('tutorialDoc', '튜토리얼 문서', 'Tutorial (document)', 'tutorialDoc', '', () => app.guide('tutorial'), always); add('tutorial', '편집기에서 따라하기', 'Tutorial in the editor', 'tutorial', '', () => app.tutorial(), always); add('shortcuts', '단축키', 'Shortcuts', 'keyboard', 'Ctrl+F1', () => app.shortcuts(), always); add('about', 'MyHangulDocs 정보', 'About MyHangulDocs', 'info', '', () => app.about(), always);
  c.language.flag = true;
  return c;
}

/** Whether a command can be used now. */
export function usable(app, cmd) {
  if (cmd.for && !app.doc) return false;
  if (cmd.for && app.onStart) return false;
  if (cmd.for === 'hwp' && app.doc.kind !== 'hwp') return false;
  return cmd.when ? Boolean(cmd.when()) : true;
}
/** The first key of a command, as a menu shows it. */
export const keyOf = (cmd) => (cmd.key ?? '').split(' | ')[0].trim();

export function makeMenus(app) {
  const item = (id, more = {}) => {
    if (id === 'sep' || typeof id === 'object') return id;
    const cmd = app.commands[id];
    return { id, label: cmd.label, icon: cmd.icon, key: keyOf(cmd) || undefined, disabled: !usable(app, cmd), danger: cmd.danger, checked: cmd.checked && usable(app, cmd) ? Boolean(cmd.checked()) : undefined, run: () => app.act(id), ...more };
  };
  const list = (...ids) => ids.map((i) => item(i));
  const sub = (ko, en, icon, items, more = {}) => ({ label: T(ko, en), icon, items, disabled: !items.some((x) => x !== 'sep' && !x.disabled), ...more });
  const hwp = () => app.doc?.kind === 'hwp' && !app.onStart;
  const st = () => app.view?.state;
  const own = (label, icon, fn, more = {}) => ({ label, icon, run: fn, ...more });
  const chip = (color) => `<span class="menu-swatch" style="background:${color}"></span>`;
  const COLORS = [['#000000', T('검정', 'Black')], ['#595959', T('진회색', 'Dark grey')], ['#a6a6a6', T('회색', 'Grey')], ['#ffffff', T('흰색', 'White')], ['#c00000', T('진한 빨강', 'Dark red')], ['#ff0000', T('빨강', 'Red')], ['#ed7d31', T('주황', 'Orange')], ['#ffc000', T('노랑', 'Yellow')], ['#70ad47', T('연두', 'Light green')], ['#1f7a55', T('초록', 'Green')], ['#00b0f0', T('하늘', 'Sky')], ['#2b579a', T('파랑', 'Blue')], ['#1f3864', T('남색', 'Navy')], ['#7030a0', T('보라', 'Purple')], ['#e84a8a', T('분홍', 'Pink')]];
  const MARKS = [['#ffff00', T('노랑', 'Yellow')], ['#a5f3a0', T('연두', 'Green')], ['#9be7ff', T('하늘', 'Sky')], ['#ffc4e1', T('분홍', 'Pink')], ['#ffd7a0', T('살구', 'Apricot')], ['#d9c8ff', T('연보라', 'Lilac')], ['#e0e0e0', T('회색', 'Grey')]];
  const m = {
    colors: () => [...COLORS.map(([v, name]) => ({ label: name, flag: chip(v), checked: st()?.format.char.color === v, run: () => { app.lastColor = v; app.run('set_char', { color: v }); } })), 'sep', own(T('다른 색…', 'Another colour…'), 'eyedropper', () => app.dialogs.charShape())],
    marks: () => [...MARKS.map(([v, name]) => ({ label: name, flag: chip(v), run: () => { app.lastMark = v; app.run('highlight', { color: v }); } })), 'sep', own(T('형광펜 지우기', 'No highlighter'), 'clear', () => app.run('highlight', { color: null }))],
    bullets: () => [...L.bullets().map((b) => ({ label: `${b}  ${T('글머리표', 'bullet')}`, flag: `<b class="menu-glyph">${b}</b>`, checked: st()?.format.para.bullet === b, run: () => { app.lastBullet = b; app.run('set_para', { bullet: b }); } })), 'sep', own(T('글머리표 없음', 'No bullet'), 'clear', () => app.run('set_para', { head: 'none' }))],
    numbers: () => [...L.numberings().map(([name, form]) => own(name, `text:${name.split(/[ .]/)[0].replace('제1', '')}${/^1\. 1/.test(name) ? '.1' : ''}`, () => { app.lastNumbers = form; app.run('set_para', { number_format: form, level: 0 }); })), 'sep', own(T('번호 없음', 'No numbers'), 'clear', () => app.run('set_para', { head: 'none' })), item('levelDown'), item('levelUp')],
    lineSpacing: () => [100, 130, 150, 160, 180, 200, 250, 300].map((n) => ({ label: `${n} %`, icon: `text:${n}`, checked: st()?.format.para.line_spacing === n, run: () => app.run('set_para', { line_spacing: n, line_spacing_kind: 'percent' }) })).concat(['sep', item('paraShape')]),
    shapes: () => [item('textBox'), ...L.shapes().map(([name, kinds], i) => sub(name, name, ['lineTool', 'shapes', 'star', 'arrowEnd'][i], kinds.map(([k, label, icon]) => (i ? { label, flag: shapeIcon(k), run: () => app.place(k) } : own(label, icon, () => app.place(k))))))],
    new: () => [...list('new', 'newMarkdown'), 'sep', ...app.sampleGroups().map((g) => ({ label: g.name, icon: g.icon, items: g.samples.map((x) => own(x.name, `thumb:${String(x.n + 1).padStart(2, '0')}`, () => app.openSample(x.n))) })), 'sep', item('open')],
    recent: () => (app.recent.length ? [...app.recent.slice(0, 15).map((r) => own(baseName(r.path), fileIcon(r.path), () => app.openPath(r.path), { key: '' })), 'sep', own(T('목록 비우기', 'Clear the list'), 'clearHistory', () => app.clearRecent())] : [own(T('최근 문서가 없습니다', 'No recent documents'), 'info', () => {}, { disabled: true })]),
    styles: () => app.styles().map((x) => ({ label: x.label, icon: `text:${x.label[0]}${/\d+$/.exec(x.label)?.[0] ?? ''}`, checked: x.id === (st()?.format.style?.id ?? st()?.format.style), run: () => app.run('apply_style', { id: x.id }) })),
    zoom: () => [...[0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((z) => own(`${z * 100}%`, `text:${z * 100}`, () => app.zoomTo(z), { checked: !app.pager?.mode && Math.abs((app.pager?.zoom ?? 0) - z) < 0.005 })), 'sep', ...list('zoomWidth', 'zoomPage')],
    tableGrid: () => [item('table')],
    mdTags: () => mdTags(app.doc.view),
    theme: () => [['LIGHT', T('밝은 테마', 'Light'), 'sun', LIGHT_THEMES], ['DARK', T('어두운 테마', 'Dark'), 'moon', DARK_THEMES], ['CONTRAST', T('고대비', 'High contrast'), 'contrastSystem', CONTRAST_THEMES]].map(([, name, icon, themes]) => ({ label: name, icon, items: [...themes.slice(0, themes.length > 18 ? 17 : 18).map((x) => ({ label: themeName(x.id, getLanguage()), flag: chip(`linear-gradient(135deg, ${x.colors?.bg ?? x.bg ?? '#fff'} 50%, ${x.colors?.accent ?? x.accent ?? '#28f'} 50%)`), checked: app.settings.theme === x.id, run: () => app.set({ theme: x.id }) })), ...(themes.length > 18 ? [own(T('모든 테마…', 'All themes…'), 'palette', () => app.themes())] : [])] })),
  };
  // A Markdown document has its own marks in the menus for writing.
  const md = () => app.doc?.kind === 'md' && !app.onStart;
  const marks = () => { const [letters, lines, boxes, insert, emoji] = mdTags(app.doc.view); return { letters, lines, boxes, insert, emoji }; };
  const cells = () => mdTools()[3][3].map(([id, label, icon]) => own(label, icon, () => app.doc.view.deed(id), { disabled: !app.doc.view.allowed(id) }));
  const bar = {
    file: [T('파일', 'File'), 'folder', () => [...list('new', 'newMarkdown'), sub('예제로 시작', 'Start from an example', 'samples', app.sampleGroups().map((g) => ({ label: g.name, icon: g.icon, items: g.samples.map((x) => own(x.name, `thumb:${String(x.n + 1).padStart(2, '0')}`, () => app.openSample(x.n))) }))), item('open'), sub('최근 문서', 'Recent', 'recent', m.recent()), 'sep', ...list('save', 'saveAs', 'saveAll'),
      sub('변환하여 저장', 'Convert and save', 'exportFile', [...list('exportPdf', 'exportMd', 'exportHwp', 'exportHwpx', 'exportDocx', 'exportOdt', 'exportRtf', 'exportHtml', 'exportEpub', 'exportTxt', 'exportPng'), 'sep', ...list('convertFiles')]), sub('다른 편집기로', 'In another editor', 'convertKind', list('toHwp', 'toMarkdown')), 'sep', ...list('docInfo', 'password', 'print', 'reveal'), 'sep', ...list('close', 'closeAll', 'exit')]],
    edit: [T('편집', 'Edit'), 'edit', () => [...list('undo', 'redo'), 'sep', ...list('cut', 'copy', 'paste', 'pasteText', 'delete'), 'sep', ...list('copyLook', 'pasteLook'), 'sep', ...(app.doc?.kind === 'pdf' && !app.onStart ? list('selectAll', 'areaSelect', 'areaSave') : list('selectAll', 'selectPara')), 'sep', ...list('find', 'replace', 'findNext', 'findPrev', 'goTo'), 'sep', item('readOnly')]],
    view: [T('보기', 'View'), 'eye', () => [sub('확대/축소', 'Zoom', 'zoomIn', m.zoom()), ...(app.doc?.kind === 'md' && !app.onStart ? list('mdPreview', 'mdOnlyPreview', 'mdPictures') : list('onePage', 'twoPages')), 'sep', ...list('ruler', 'leftPanel', 'rightPanel', 'bottomPanel', 'statusBar'), 'sep', ...list('focusMode', 'fullscreen'), 'sep', sub('테마', 'Theme', 'palette', m.theme()), item('language', { flag: undefined }), item('settings')]],
    insert: [T('입력', 'Insert'), 'iconInsert', () => md() ? [...marks().insert.items, 'sep', marks().emoji] : [...list('table', 'picture'), sub('도형', 'Shapes', 'shapes', m.shapes(), { disabled: !hwp() }), ...list('textArt', 'chart', 'equation'), 'sep', ...list('symbol', 'hanja'), sub('글자 넣기', 'Words', 'rubyText', list('dateTime', 'ruby', 'overlap', 'insertFile', 'insertMarkdown')), 'sep', sub('주석', 'Notes', 'footnote', list('footnote', 'endnote', 'memo', 'noteSetup')), sub('링크와 참조', 'Links', 'hyperlink', list('link', 'bookmark', 'crossRef', 'caption')), sub('차례와 찾아보기', 'Contents and index', 'toc', list('toc', 'tocUpdate', 'indexMark', 'index')), sub('필드', 'Fields', 'field', list('pressHere', 'mergeField', 'fillFields', 'updateFields')), sub('양식 개체', 'Form objects', 'formButton', list('form_button', 'form_check', 'form_radio', 'form_combo', 'form_edit'))]],
    format: [T('서식', 'Format'), 'letterStyle', () => md() ? [...marks().letters.items, 'sep', marks().lines, marks().boxes] : [...list('charShape', 'paraShape'), sub('글자', 'Letters', 'font', list('bold', 'italic', 'underline', 'strike', 'superscript', 'subscript', 'outlineText', 'emboss', 'engrave', 'sep', 'grow', 'shrink', 'spaceWider', 'spaceNarrower', 'widthWider', 'widthNarrower')), sub('정렬', 'Alignment', 'textAlignCenter', list(...L.aligns().map(([a]) => `align_${a}`))), sub('줄 간격', 'Line spacing', 'lineSpacing', m.lineSpacing(), { disabled: !hwp() }), sub('들여쓰기', 'Indents', 'indentMore', list('indentMore', 'indentLess', 'hangIndent', 'linesWider', 'linesNarrower')), 'sep', sub('글머리표', 'Bullets', 'listBullet', m.bullets(), { disabled: !hwp() }), sub('문단 번호', 'Numbering', 'listNumber', m.numbers(), { disabled: !hwp() }), item('outlineOn'), 'sep', sub('스타일 적용', 'Apply a style', 'styles', hwp() ? m.styles() : []), ...list('newStyle', 'editStyle', 'deleteStyle'), 'sep', item('dropCap'), sub('글자 바꾸기', 'Change letters', 'caseChange', L.cases().map(([k, name, icon]) => own(name, icon, () => app.run('change_case', { to: k }), { disabled: !st()?.range }))), item('clearFormat')]],
    page: [T('쪽', 'Page'), 'pagesPanel', () => [item('pageSetup'), sub('단', 'Columns', 'columns', [...list('columns1', 'columns2', 'columns3'), 'sep', item('columnsSetup')]), ...list('sectionSetup', 'pageBorder'), 'sep', sub('머리말', 'Header', 'header', list('header', 'header2', 'header1', 'sep', 'headerDelete')), sub('꼬리말', 'Footer', 'footer', list('footer', 'footer2', 'footer1', 'sep', 'footerDelete')), sub('바탕쪽', 'Master pages', 'masterAll', list('master_both', 'master_odd', 'master_even', 'master_last', 'sep', 'masterDelete')), item('leave'), 'sep', ...list('pageNumber', 'newNumber', 'hideOnPage', 'oddPage'), 'sep', ...list('newPage', 'pageBreak', 'columnBreak', 'columnsBreak', 'sectionBreak', 'lineBreak')]],
    table: [T('표', 'Table'), 'table', () => md() ? [own(T('표 만들기…', 'New table…'), 'table', () => app.doc.view.deed('table')), 'sep', ...cells()] : [item('table'), item('textToTable'), item('tableToText'), 'sep', ...list('tableProps', 'cellBorder', 'tableStyle'), 'sep', sub('줄/칸 추가', 'Add rows and columns', 'rowBelow', list('rowAbove', 'rowBelow', 'colLeft', 'colRight')), sub('지우기', 'Delete', 'rowDelete', list('rowDelete', 'colDelete', 'clearCells', 'tableDelete')), sub('합치기와 나누기', 'Merge and split', 'mergeCells', list('merge', 'split', 'tableSplit', 'tableJoin')), sub('셀 크기와 정렬', 'Size and alignment', 'cellOptions', list('sameHeight', 'sameWidth', 'cell_top', 'cell_center', 'cell_bottom')), 'sep', ...list('formula'), sub('쉬운 계산', 'Quick sums', 'blockSum', list('sumAuto', 'avgAuto', 'productAuto', 'recalc')), ...list('fillSeries', 'sortTable', 'transpose', 'cellBlock')]],
    tools: [T('도구', 'Tools'), 'toolsMenu', () => [...list('aiPanel', 'aiSettings'), 'sep', ...list('macroRecord', 'macroRun', 'commandRun'), 'sep', ...list('mailMerge', 'fillFields', 'formMode', 'updateFields'), 'sep', ...list('track'), sub('변경 내용 처리', 'Settle changes', 'acceptChange', list('accept', 'reject', 'acceptAll', 'rejectAll')), ...list('compare'), 'sep', ...list('convertFiles', 'stats', 'settings')]],
    help: [T('도움말', 'Help'), 'question', () => [...list('guide', 'tutorialDoc', 'tutorial', 'shortcuts'), 'sep', item('about')]],
  };
  return { item, list, sub, own, parts: m, bar };
}
