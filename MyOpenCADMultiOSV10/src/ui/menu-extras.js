// Context menu entries that are not commands. Each has a meaning, a ko/en label and a picture of its own;
// `same` names the command it means the same as (text Copy is the Copy command's meaning), and then it
// shows that command's picture. test/unit/menu-icons.test.js checks that no two entries of different
// meaning — commands, these, submenus, workbenches, menu headers — share a picture.
export const MENU_EXTRAS = {
  // text boxes
  'text.undo': { ko: '실행 취소', en: 'Undo', icon: 'undo', same: 'std.undo' },
  'text.redo': { ko: '다시 실행', en: 'Redo', icon: 'redo', same: 'std.redo' },
  'text.cut': { ko: '잘라내기', en: 'Cut', icon: 'cut', same: 'std.cut' },
  'text.copy': { ko: '복사', en: 'Copy', icon: 'copy', same: 'std.copy' },
  'text.paste': { ko: '붙여넣기', en: 'Paste', icon: 'paste', same: 'std.paste' },
  'text.delete': { ko: '삭제', en: 'Delete', icon: 'trash', same: 'std.delete' },
  'text.selectAll': { ko: '모두 선택', en: 'Select all', icon: 'selectAll', same: 'std.selectAll' },
  // document tabs and views
  'tab.closeOthers': { ko: '다른 탭 닫기', en: 'Close other tabs', icon: 'closeOthers' },
  'tab.closeRight': { ko: '오른쪽 탭 닫기', en: 'Close tabs to the right', icon: 'closeRight' },
  'tab.rename': { ko: '문서 이름 바꾸기', en: 'Rename document', icon: 'rename', same: 'std.rename' },
  'file.copyPath': { ko: '경로 복사', en: 'Copy path', icon: 'copyPath' },
  'file.reveal': { ko: '폴더에서 보기', en: 'Show in folder', icon: 'revealFolder' },
  'view.closeView': { ko: '이 보기 닫기', en: 'Close this view', icon: 'closeView' },
  'view.back3d': { ko: '3D 보기로', en: 'Back to the 3D view', icon: 'view3d' },
  'view.fitPage': { ko: '전체 보기', en: 'Fit all', icon: 'fitAll', same: 'view.fit' },
  'zoom.in': { ko: '확대', en: 'Zoom in', icon: 'zoomIn', same: 'view.zoomIn' },
  'zoom.out': { ko: '축소', en: 'Zoom out', icon: 'zoomOut', same: 'view.zoomOut' },
  'image.fit': { ko: '창에 맞추기', en: 'Fit to the window', icon: 'imageFit' },
  'image.actual': { ko: '실제 크기 (1:1)', en: 'Actual size (1:1)', icon: 'imageActual' },
  'sheet.clearCells': { ko: '내용 지우기', en: 'Clear contents', icon: 'clearCells' },
  // model tree, properties
  'obj.open': { ko: '열기/편집', en: 'Open / edit', icon: 'editObject' },
  'obj.task': { ko: '매개변수 편집', en: 'Edit parameters', icon: 'editParameters' },
  'obj.touch': { ko: '다시 계산 표시', en: 'Mark to recompute', icon: 'markRecompute' },
  'tree.expandAll': { ko: '모두 펼치기', en: 'Expand all', icon: 'expandAll' },
  'tree.collapseAll': { ko: '모두 접기', en: 'Collapse all', icon: 'collapseAll' },
  'prop.copyValue': { ko: '값 복사', en: 'Copy value', icon: 'copyValue' },
  'prop.copyName': { ko: '속성 이름 복사', en: 'Copy property name', icon: 'copyName' },
  // report and console
  'report.copyLine': { ko: '이 줄 복사', en: 'Copy this line', icon: 'copyLine' },
  'report.copyAll': { ko: '모두 복사', en: 'Copy all', icon: 'copyAll' },
  'report.save': { ko: '로그 저장…', en: 'Save log…', icon: 'saveLog' },
  'report.clear': { ko: '보고서 지우기', en: 'Clear the report', icon: 'clearReport' },
  'console.clear': { ko: '콘솔 지우기', en: 'Clear the console', icon: 'clearConsole' },
  // start page
  'startTile.run': { ko: '실행', en: 'Run', icon: 'runTile' },
  'startTile.newIn': { ko: '이 워크벤치로 새 문서', en: 'New document in this workbench', icon: 'newInWorkbench' },
  'startTile.openSample': { ko: '예제 열기', en: 'Open the sample', icon: 'openSample' },
  'startTile.openRecent': { ko: '이 파일 열기', en: 'Open this file', icon: 'openRecentFile' },
  'startTile.openFolder': { ko: '이 폴더에서 열기…', en: 'Open from this folder…', icon: 'recentFolder' },
  'startTile.removeRecent': { ko: '목록에서 빼기', en: 'Remove from the list', icon: 'removeRecent' },
  'startTile.clearRecent': { ko: '목록 비우기', en: 'Clear the list', icon: 'clearHistory' },
  'startTile.applyBackground': { ko: '이 배경 쓰기', en: 'Use this background', icon: 'applyBackground' },
  'startTile.shuffle': { ko: '배경 무작위로', en: 'Random background', icon: 'dice' },
  'startTile.chooseImage': { ko: '배경 그림 고르기…', en: 'Choose a background picture…', icon: 'chooseImage' },
  'startTile.arrange': { ko: '카드 자동 정렬', en: 'Arrange the cards', icon: 'cardsArrange' },
  'startTile.settings': { ko: '시작 화면 설정…', en: 'Start page settings…', icon: 'startSettings' },
  'startTile.themeSettings': { ko: '모양 설정…', en: 'Appearance settings…', icon: 'themeSettings' },
  // windows and panels
  'panel.hide': { ko: '이 패널 숨기기', en: 'Hide this panel', icon: 'hidePanel' },
  'window.minimize': { ko: '최소화', en: 'Minimize', icon: 'winMinimize' },
  'window.maximize': { ko: '최대화 / 이전 크기', en: 'Maximize / restore', icon: 'winMaximize' },
  'window.close': { ko: '닫기', en: 'Close', icon: 'winClose' },
  // theme menu
  'theme.system': { ko: '시스템 설정 따르기', en: 'Follow the system', icon: 'themeSystem' },
  'theme.customize': { ko: '사용자 정의 테마 설정…', en: 'Custom theme settings…', icon: 'themeCustomize' },
  // document windows
  'docWindow.find': { ko: '문서에서 찾기', en: 'Find in the document', icon: 'findText' },
  'docWindow.fontSmaller': { ko: '글자 작게', en: 'Smaller text', icon: 'textSmaller' },
  'docWindow.fontLarger': { ko: '글자 크게', en: 'Larger text', icon: 'textLarger' },
  'docWindow.fontReset': { ko: '글자 크기 원래대로', en: 'Default text size', icon: 'textReset' },
  'docWindow.print': { ko: '인쇄…', en: 'Print…', icon: 'print', same: 'std.print' },
  'docWindow.language': { ko: '언어 바꾸기', en: 'Switch language', icon: 'globe', same: 'std.language' },
};

/** A menu entry for an extra: `{ id: 'custom:<id>', label, icon }` plus `more` (disabled, checked …). */
export function extraItem(id, language, more = {}) {
  const x = MENU_EXTRAS[id];
  if (!x) throw new Error(`unknown menu entry ${id}`);
  return { id: `custom:${id}`, label: language === 'ko' ? x.ko : x.en, icon: x.icon, ...more };
}
