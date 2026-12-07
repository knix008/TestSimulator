// Standard commands every workbench shares: files, editing, the view (standard views, display styles,
// visibility), tools (measure, units, dependency graph), macros, windows and help. They run app methods;
// the menu bar's File, Edit, View, Tools, Macro, Window and Help menus are built from STD_MENUS.
import { defineCommand } from './registry.js';

const hasDoc = (app) => app.hasDoc();
const hasSel = (app) => app.hasDoc() && app.selectedObjects().length > 0;
/** Copy and cut also work on the selected elements of an open sketch. */
const hasSelOrSketch = (app) => hasSel(app) || (app.sketchEditor?.()?.selection?.length ?? 0) > 0;

const C = (id, icon, ko, en, run, extra = {}) => defineCommand(id, { icon, ko, en, run, ...extra });

// ── File
C('std.new', 'fileNew', '새 문서', 'New', (app) => app.newDocument(), { key: 'Ctrl+N', tipKo: '빈 문서를 새로 만듭니다.', tipEn: 'Creates an empty document.' });
C('std.open', 'folderOpen', '열기…', 'Open…', (app) => app.openWithDialog(), { key: 'Ctrl+O', tipKo: '문서나 CAD 파일(STEP·IGES·BREP·STL·DXF·SCAD·FCStd …)을 엽니다.', tipEn: 'Opens a document or a CAD file (STEP, IGES, BREP, STL, DXF, SCAD, FCStd …).' });
C('std.recent', 'recent', '최근 파일', 'Recent files', (app) => app.showRecent(), { tipKo: '최근에 연 파일 목록을 엽니다.', tipEn: 'Shows the recently opened files.' });
C('std.import', 'importFile', '가져오기…', 'Import…', (app) => app.importWithDialog(), { enabled: hasDoc, key: 'Ctrl+I', tipKo: '파일의 객체를 지금 문서에 넣습니다.', tipEn: 'Adds the objects of a file to this document.' });
C('std.export', 'exportFile', '내보내기…', 'Export…', (app) => app.exportWithDialog(), { enabled: hasDoc, key: 'Ctrl+E', tipKo: '선택한 객체(없으면 전체)를 다른 형식으로 저장합니다.', tipEn: 'Saves the selected objects (or all) in another format.' });
C('std.save', 'save', '저장', 'Save', (app) => app.save(), { enabled: hasDoc, key: 'Ctrl+S' });
C('std.saveAs', 'saveAs', '다른 이름으로 저장…', 'Save as…', (app) => app.saveAs(), { enabled: hasDoc, key: 'Ctrl+Shift+S' });
C('std.saveCopy', 'saveCopy', '사본 저장…', 'Save a copy…', (app) => app.saveAs({ copy: true }), { enabled: hasDoc });
C('std.saveAll', 'saveAll', '모두 저장', 'Save all', (app) => app.saveAll(), { enabled: hasDoc, key: 'Ctrl+Alt+S' });
C('std.revert', 'revert', '되돌리기(다시 읽기)', 'Revert', (app) => app.revert(), { enabled: (app) => app.hasDoc() && Boolean(app.activeTab()?.path) });
C('std.close', 'closeTab', '닫기', 'Close', (app) => app.closeActive(), { enabled: hasDoc, key: 'Ctrl+W' });
C('std.closeAll', 'closeAll', '모두 닫기', 'Close all', (app) => app.closeAll(), { enabled: hasDoc });
C('std.print', 'print', '인쇄…', 'Print…', (app) => app.print(), { enabled: hasDoc, key: 'Ctrl+P' });
C('std.exportPdf', 'pdf', 'PDF로 내보내기…', 'Export PDF…', (app) => app.exportPdf(), { enabled: hasDoc });
C('std.screenshot', 'exportImage', '화면 그림 저장…', 'Save picture…', (app) => app.saveScreenshot(), { enabled: hasDoc });
C('std.projectInfo', 'projectInfo', '문서 정보…', 'Document information…', (app) => app.documentInfo(), { enabled: hasDoc });
C('std.exit', 'exit', '끝내기', 'Exit', (app) => app.exit(), { key: 'Ctrl+Q' });

// ── Edit
C('std.undo', 'undo', '실행 취소', 'Undo', (app) => app.undo(), { enabled: (app) => app.canUndo(), key: 'Ctrl+Z' });
C('std.redo', 'redo', '다시 실행', 'Redo', (app) => app.redo(), { enabled: (app) => app.canRedo(), key: 'Ctrl+Y' });
C('std.cut', 'cut', '잘라내기', 'Cut', (app) => app.copySelection({ cut: true }), { enabled: hasSelOrSketch, key: 'Ctrl+X' });
C('std.copy', 'copy', '복사', 'Copy', (app) => app.copySelection(), { enabled: hasSelOrSketch, key: 'Ctrl+C' });
C('std.paste', 'paste', '붙여넣기', 'Paste', (app) => app.paste(), { enabled: (app) => app.hasDoc() && app.canPaste(), key: 'Ctrl+V' });
C('std.duplicate', 'duplicate', '복제', 'Duplicate selection', (app) => app.duplicate(), { enabled: hasSel, key: 'Ctrl+D' });
C('std.delete', 'trash', '삭제', 'Delete', (app) => app.deleteSelection(), { enabled: hasSel, key: 'Delete' });
C('std.rename', 'rename', '이름 바꾸기', 'Rename', (app) => app.renameSelected(), { enabled: (app) => app.selectedObjects().length === 1, key: 'F2' });
C('std.selectAll', 'selectAll', '모두 선택', 'Select all', (app) => app.selectAll(), { enabled: hasDoc, key: 'Ctrl+A' });
C('std.clearSelection', 'deselect', '선택 해제', 'Clear selection', (app) => app.select([]), { enabled: hasSel });
C('std.recompute', 'recompute', '다시 계산', 'Recompute', (app) => app.recompute({ explicit: true }), { enabled: hasDoc, key: 'Ctrl+R', tipKo: '바뀐 객체와 그에 기대는 객체를 다시 만듭니다.', tipEn: 'Rebuilds the changed objects and those that use them.' });
C('std.forceRecompute', 'recomputeAll', '모두 다시 계산', 'Force recompute', (app) => app.recompute({ force: true }), { enabled: hasDoc, key: 'Ctrl+Shift+R' });
C('std.placement', 'placement', '배치…', 'Placement…', (app) => app.editPlacement(), { enabled: (app) => app.selectedObjects().some((n) => app.doc()?.get(n)?.props?.Placement), tipKo: '선택한 객체의 위치와 회전을 바꿉니다.', tipEn: 'Moves and rotates the selected objects.' });
C('std.expression', 'expression', '수식 넣기…', 'Expression…', (app) => app.editExpression(), { enabled: (app) => app.selectedObjects().length === 1, key: '=', tipKo: '속성 하나를 수식(=Box.Length*2)으로 묶습니다.', tipEn: 'Binds a property to an expression (=Box.Length*2).' });
C('std.settings', 'gear', '설정…', 'Preferences…', (app) => app.openSettings(), { key: 'Ctrl+,' });

// ── View
for (const [id, icon, ko, en, key] of [
  ['iso', 'viewIso', '등각 보기', 'Isometric', '0'], ['front', 'viewFront', '정면', 'Front', '1'], ['top', 'viewTop', '평면(위)', 'Top', '2'], ['right', 'viewRight', '우측면', 'Right', '3'],
  ['rear', 'viewRear', '배면', 'Rear', '4'], ['bottom', 'viewBottom', '저면', 'Bottom', '5'], ['left', 'viewLeft', '좌측면', 'Left', '6'], ['dimetric', 'viewDimetric', '2등각 보기', 'Dimetric', ''], ['trimetric', 'viewTrimetric', '부등각 보기', 'Trimetric', ''],
]) C(`view.${id}`, icon, ko, en, (app) => app.setView(id === 'rear' ? 'back' : id), { enabled: hasDoc, key });
C('view.fit', 'fitAll', '모두 맞춤', 'Fit all', (app) => app.fitAll(), { enabled: hasDoc, key: 'V F' });
C('view.fitSelection', 'fitSelection', '선택에 맞춤', 'Fit selection', (app) => app.fitSelection(), { enabled: hasSel, key: 'V S' });
C('view.zoomIn', 'zoomIn', '확대', 'Zoom in', (app) => app.zoomBy(1 / 1.25), { enabled: hasDoc, key: 'Ctrl+=' });
C('view.zoomOut', 'zoomOut', '축소', 'Zoom out', (app) => app.zoomBy(1.25), { enabled: hasDoc, key: 'Ctrl+-' });
C('view.perspective', 'perspective', '원근 보기', 'Perspective view', (app) => app.togglePerspective(), { enabled: hasDoc, checked: (app) => app.settings().perspectiveView });
for (const [style, icon, ko, en] of [
  ['shadedEdges', 'styleShadedEdges', '모서리와 음영', 'Flat lines'], ['shaded', 'styleShaded', '음영', 'Shaded'], ['hiddenRemoved', 'styleHiddenRemoved', '숨은선 제거', 'Hidden line'],
  ['hiddenVisible', 'styleHiddenVisible', '숨은선 보임', 'Hidden lines visible'], ['wireframe', 'styleWireframe', '와이어프레임', 'Wireframe'],
]) C(`view.style.${style}`, icon, ko, en, (app) => app.setDisplayStyle(style), { enabled: hasDoc, checked: (app) => app.settings().displayStyle === style });
C('view.toggleVisibility', 'eye', '보이기/숨기기', 'Toggle visibility', (app) => app.toggleVisibility(), { enabled: hasSel, key: 'Space' });
C('view.showAll', 'eyeAll', '모두 보이기', 'Show all', (app) => app.showAll(), { enabled: hasDoc });
C('view.hideSelection', 'eyeOff', '선택 숨기기', 'Hide selection', (app) => app.setVisibility(app.selectedObjects(), false), { enabled: hasSel });
C('view.isolate', 'isolate', '선택만 보기', 'Isolate selection', (app) => app.isolate(), { enabled: hasSel });
C('view.section', 'section', '단면 보기', 'Clipping plane', (app) => app.toggleSection(), { enabled: hasDoc, checked: (app) => Boolean(app.sectionOn()) });
C('view.leftPanel', 'panelLeft', '왼쪽 패널(모델·작업)', 'Combo view', (app) => app.togglePanel('showLeftPanel'), { checked: (app) => app.settings().showLeftPanel, key: 'Ctrl+Shift+1' });
C('view.rightPanel', 'panelRight', '오른쪽 패널(속성)', 'Property view', (app) => app.togglePanel('showRightPanel'), { checked: (app) => app.settings().showRightPanel, key: 'Ctrl+Shift+2' });
C('view.bottomPanel', 'panelBottom', '아래 패널(보고서·콘솔)', 'Report view', (app) => app.togglePanel('showBottomPanel'), { checked: (app) => app.settings().showBottomPanel, key: 'Ctrl+J' });
C('view.statusBar', 'statusBar', '상태 표시줄', 'Status bar', (app) => app.togglePanel('showStatusBar'), { checked: (app) => app.settings().showStatusBar });
C('view.rulers', 'rulers', '눈금자', 'Rulers', (app) => app.toggleSetting('showRulers'), { checked: (app) => app.settings().showRulers !== false, tipKo: '3D 보기 위와 왼쪽의 눈금자를 켜고 끕니다(포인터 위치는 붉은 선)', tipEn: 'Shows or hides the rulers along the top and left of the 3D view (a red line marks the pointer)' });
C('view.scaleBar', 'scaleBar', '축척 막대', 'Scale bar', (app) => app.toggleSetting('showScaleBar'), { checked: (app) => app.settings().showScaleBar !== false, tipKo: '축척 막대를 켜고 끕니다. 막대는 마우스로 끌어 옮깁니다', tipEn: 'Shows or hides the scale bar; drag the bar with the mouse to move it' });
C('view.axisCross', 'axisCross', '축 표시', 'Axis cross', (app) => app.toggleSetting('showAxes'), { checked: (app) => app.settings().showAxes !== false });
C('view.grid', 'grid', '격자', 'Grid', (app) => app.toggleSetting('showGrid'), { checked: (app) => app.settings().showGrid !== false, tipKo: '5 × 5 칸 격자를 켜고 끕니다. 확대·축소하면 칸 크기가 다시 정해져 늘 5 × 5 로 그려집니다', tipEn: 'Shows or hides the 5 × 5 grid; zooming picks a new cell size, so it is always drawn 5 × 5' });
C('view.startPage', 'home', '시작 화면', 'Start page', (app) => app.showStartPage(true), { key: 'Ctrl+Shift+H' });

// ── Tools
C('tools.measure', 'measure', '측정', 'Measure', (app) => app.measure(), { enabled: hasSel, tipKo: '선택한 요소 하나(길이·넓이·반지름)나 둘(거리·각도)을 잽니다.', tipEn: 'Measures one element (length, area, radius) or two (distance, angle).' });
C('tools.massProps', 'massProps', '부피·질량 특성', 'Mass properties', (app) => app.massProperties(), { enabled: hasSel });
C('tools.units', 'units', '단위계…', 'Units…', (app) => app.chooseUnits(), { enabled: hasDoc });
C('tools.dependency', 'dependency', '의존 관계', 'Dependency graph', (app) => app.dependencyReport(), { enabled: hasDoc });
C('tools.listObjects', 'table', '객체 목록', 'Object list', (app) => app.objectListReport(), { enabled: hasDoc });
C('tools.colorPick', 'colorPick', '색 바꾸기…', 'Set color…', (app) => app.pickColor(), { enabled: hasSel });
C('tools.console', 'console', '콘솔', 'Console', (app) => app.focusConsole(), { key: 'Ctrl+`' });
C('tools.commandSearch', 'search', '명령 찾기…', 'Command search…', (app) => app.commandSearch(), { key: 'Ctrl+K' });

// ── Macro (JavaScript run with the app's API: `app`, `doc`, `R`)
C('macro.record', 'record', '매크로 기록', 'Record macro', (app) => app.macroRecord(), { checked: (app) => app.macroRecording(), tipKo: '실행한 명령과 속성 변경을 매크로로 기록합니다 (콘솔 언어에 따라 Python 또는 JavaScript).', tipEn: 'Records the commands run and the properties changed as a macro (Python or JavaScript, by the console language).' });
C('macro.stop', 'stop', '기록 멈춤', 'Stop recording', (app) => app.macroStop(), { enabled: (app) => app.macroRecording() });
C('macro.run', 'play', '매크로 실행…', 'Run macro…', (app) => app.macroRun(), { enabled: hasDoc, tipKo: 'Python 또는 JavaScript 매크로 파일을 골라 실행합니다.', tipEn: 'Runs a Python or JavaScript macro file.' });
C('macro.edit', 'code', '매크로 편집', 'Macro editor', (app) => app.macroEdit(), { tipKo: '색 구분 편집기에서 매크로를 쓰고 열고 저장하고 실행합니다.', tipEn: 'Writes, opens, saves and runs macros in an editor with syntax colouring.' });

// ── Window
C('window.next', 'tabNext', '다음 문서', 'Next document', (app) => app.cycleDoc(1), { enabled: (app) => app.docCount() > 1, key: 'Ctrl+Tab' });
C('window.prev', 'tabPrev', '이전 문서', 'Previous document', (app) => app.cycleDoc(-1), { enabled: (app) => app.docCount() > 1, key: 'Ctrl+Shift+Tab' });
C('window.newWindow', 'newWindow', '새 창', 'New window', (app) => app.newWindow(), {});

// ── Help
C('help.guide', 'userGuide', '사용 설명서', "User's guide", (app) => app.openDocWindow('guide'), { key: 'F1' });
C('help.tutorialDoc', 'tutorialDoc', '튜토리얼 문서', 'Tutorial', (app) => app.openDocWindow('tutorial'));
C('help.tutorial', 'tutorial', '따라 하기', 'Guided tour', (app) => app.startTutorial(), { key: 'F11' });
C('help.shortcuts', 'keyboard', '단축키', 'Keyboard shortcuts', (app) => app.shortcutReport());
C('help.about', 'info', '프로그램 정보…', 'About…', (app) => app.openAbout());

// Theme, language and the workbench picker (toolbar right and Tools menu).
C('std.theme', 'palette', '테마', 'Theme', (app) => app.openThemePicker(), { tipKo: '테마를 고릅니다.', tipEn: 'Chooses a theme.' });
C('std.language', 'globe', 'English', '한국어', (app) => app.toggleLanguage(), { key: 'Ctrl+Shift+L' });
C('std.workbench', 'workbench', '워크벤치', 'Workbench', (app, context) => app.workbenchMenu(context));

/** The menus that come before and after the workbench's own menus. */
export const STD_MENUS = {
  before: [
    { id: 'file', ko: '파일', en: 'File', icon: 'file', items: ['std.new', 'std.open', 'std.recent', '-', 'std.import', 'std.export', '-', 'std.save', 'std.saveAs', 'std.saveCopy', 'std.saveAll', 'std.revert', '-', 'std.projectInfo', 'std.print', 'std.exportPdf', 'std.screenshot', '-', 'std.close', 'std.closeAll', '-', 'std.exit'] },
    { id: 'edit', ko: '편집', en: 'Edit', icon: 'edit', items: ['std.undo', 'std.redo', '-', 'std.cut', 'std.copy', 'std.paste', 'std.duplicate', 'std.delete', 'std.rename', '-', 'std.selectAll', 'std.clearSelection', '-', 'std.recompute', 'std.forceRecompute', '-', 'std.placement', 'std.expression', '-', 'std.settings'] },
    { id: 'view', ko: '보기', en: 'View', icon: 'menuView', items: [
      { sub: { ko: '표준 보기', en: 'Standard views', icon: 'viewIso', items: ['view.fit', 'view.fitSelection', '-', 'view.iso', 'view.dimetric', 'view.trimetric', '-', 'view.front', 'view.top', 'view.right', 'view.rear', 'view.bottom', 'view.left'] } },
      { sub: { ko: '표시 방식', en: 'Draw style', icon: 'styleShadedEdges', items: ['view.style.shadedEdges', 'view.style.shaded', 'view.style.hiddenRemoved', 'view.style.hiddenVisible', 'view.style.wireframe'] } },
      'view.perspective', 'view.zoomIn', 'view.zoomOut', '-', 'view.toggleVisibility', 'view.showAll', 'view.hideSelection', 'view.isolate', 'view.section', '-',
      'std.workbench', '-', 'view.leftPanel', 'view.rightPanel', 'view.bottomPanel', 'view.statusBar', 'view.axisCross', 'view.grid', 'view.rulers', 'view.scaleBar', '-', 'view.startPage'] },
  ],
  after: [
    { id: 'tools', ko: '도구', en: 'Tools', icon: 'tools', items: ['tools.measure', 'tools.massProps', '-', 'tools.units', 'tools.colorPick', '-', 'tools.dependency', 'tools.listObjects', '-', 'tools.commandSearch', 'tools.console', 'tools.pythonConsole', 'tools.addonManager', '-', 'std.theme', 'std.language', 'std.settings'] },
    { id: 'macro', ko: '매크로', en: 'Macro', icon: 'menuMacro', items: ['macro.record', 'macro.stop', '-', 'macro.run', 'macro.edit', 'macro.macros', 'macro.stopScript', '-', 'macro.addButton', 'macro.addons'] },
    { id: 'window', ko: '창', en: 'Window', icon: 'windows', items: ['window.next', 'window.prev', '-', 'window.newWindow', '-', 'std.close', 'std.closeAll'] },
    { id: 'help', ko: '도움말', en: 'Help', icon: 'question', items: ['help.guide', 'help.tutorialDoc', 'help.tutorial', '-', 'help.shortcuts', '-', 'help.about'] },
  ],
};

/** The toolbars before the workbench's own (file, edit, view). */
export const STD_TOOLBARS = [
  { id: 'std.file', ko: '파일', en: 'File', items: ['std.new', 'std.open', 'std.save', 'std.import', 'std.export', 'std.print'] },
  { id: 'std.edit', ko: '편집', en: 'Edit', items: ['std.undo', 'std.redo', 'std.recompute', 'std.delete', 'tools.measure'] },
  { id: 'std.view', ko: '보기', en: 'View', items: ['view.fit', 'view.fitSelection', { flyout: ['view.iso', 'view.dimetric', 'view.trimetric', 'view.front', 'view.top', 'view.right', 'view.rear', 'view.bottom', 'view.left'], icon: 'viewIso', ko: '표준 보기', en: 'Standard views' }, { flyout: ['view.style.shadedEdges', 'view.style.shaded', 'view.style.hiddenRemoved', 'view.style.hiddenVisible', 'view.style.wireframe'], icon: 'styleShadedEdges', ko: '표시 방식', en: 'Draw style' }, 'view.toggleVisibility', 'view.section', 'view.grid', 'view.rulers', 'view.scaleBar'] },
];

/** Toolbar buttons at the right end (theme, language, settings, about). */
export const STD_RIGHT = ['help.tutorial', 'std.theme', 'std.language', 'std.settings', 'help.about'];
