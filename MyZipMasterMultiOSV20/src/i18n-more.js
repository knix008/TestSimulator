// Strings for the 1.0.2 window layout (menu bar, bottom panel, panel tabs) and its new commands.
// Merged into the main tables by i18n.js.

export const koMore = {
  error: {
    appimage_no_program: '리눅스에서 실행할 프로그램(ELF 또는 #! 스크립트)이 없습니다.', appimage_many_programs: '프로그램이 여러 개입니다. 실행할 프로그램을 지정하세요.', appimage_program_missing: '지정한 프로그램이 안에 없습니다.',
    appimage_arch: 'AppImage로 만들 수 없는 아키텍처의 프로그램입니다. x86_64, aarch64, armhf, i686을 지원합니다.', appimage_icon: '아이콘은 PNG, SVG, XPM 파일이어야 합니다.',
    appimage_links: '심볼릭 링크가 든 압축 파일은 AppImage로 변환할 수 없습니다. 링크가 빠지면 프로그램이 실행되지 않기 때문입니다. 리눅스에서 푼 폴더로 만드세요.',
  },
  create: {
    secApp: '리눅스 앱 (AppImage)', appProgram: '실행할 프로그램', appProgramPh: '예: usr/bin/app (비우면 자동)', appChoose: '고르세요', appHasRun: '폴더에 AppRun이 있어 그대로 씁니다.',
    appName: '앱 이름', appNamePh: '비우면 파일 이름', appIcon: '아이콘', appIconPh: 'PNG, SVG, XPM (비우면 기본 아이콘)', appIconOwn: '폴더에 든 아이콘을 씁니다', appArch: '아키텍처', appArchAuto: '자동', appArchFound: '자동 ({{arch}})',
    appHint: '리눅스용 프로그램이 든 폴더를 실행 파일 하나로 묶습니다. AppRun, .desktop, 아이콘이 없으면 만들어 넣습니다.',
    errNoProgram: '리눅스에서 실행할 프로그램(ELF 또는 #! 스크립트)이 없습니다.', errChooseProgram: '실행할 프로그램을 고르세요.',
    secFilter: '고르기', include: '넣을 파일', includePh: '예: *.docx; *.xlsx (비우면 전부)', dates: '수정한 날짜', newerThan: '이후', olderThan: '까지',
    pathMode: '경로 저장', path_relative: '상대 경로', path_none: '이름만', path_absolute: '전체 경로',
    pathTip_relative: '고른 폴더부터의 경로를 저장합니다', pathTip_none: '폴더 없이 파일 이름만 저장합니다', pathTip_absolute: '드라이브를 뺀 전체 경로를 저장합니다',
    testAfter: '압축한 뒤 테스트', estimate: '크기 예측', estimateText: '약 {{size}} (원래 {{total}}의 {{ratio}}%)', estimateTime: '약 {{seconds}}초',
    errDates: '"이후" 날짜가 "까지" 날짜보다 앞이어야 합니다.',
    splitOn: '분할 압축', splitOnHint: '압축 파일을 정한 크기의 여러 조각으로 나누어 만듭니다',
  },
  extract: {
    overRenameExisting: '있던 파일 이름 바꾸기', dropRoot: '겹치는 최상위 폴더 건너뛰기',
    dropRootHint: '압축 파일 안에 풀 곳과 같은 이름의 최상위 폴더 하나만 있으면, 그 폴더를 한 번 더 만들지 않습니다.',
  },
  result: { testedOk: '다시 읽어 보니 이상이 없습니다', testedBad: '다시 읽어 보니 {{count}}개에 문제가 있습니다' },
  settings: { dropRoot: '겹치는 최상위 폴더 건너뛰기', testAfter: '압축한 뒤 테스트' },
  ctx: {
    foldPanel: '패널 접기', openHit: '이 위치로 가기', copyEntry: '항목 경로 복사', copyArchive: '압축 파일 경로 복사', copyAllHits: '찾기 결과 모두 복사',
    copyLine: '이 줄 복사', copyAllLog: '기록 모두 복사', findHere: '여기에서 찾기…', extractFolder: '이 폴더 풀기…', extractAll: '모두 풀기…',
    copySelection: '고른 글 복사', copyPreview: '미리 보기 내용 복사', copyProperties: '속성 모두 복사', openInExplorer: '파일 탐색기에서 열기',
  },
  print: {
    title: '인쇄', print: '인쇄', guideTitle: 'MyZipMaster 사용 설명서', guideHint: '인쇄 창을 엽니다: 프린터, 용지, 여백을 고르고 미리 봅니다',
    secPrinter: '프린터', secPage: '페이지', secPrint: '인쇄 범위와 모양', printer: '프린터', default: '기본', noPrinter: '설치된 프린터가 없습니다', browserDialog: '브라우저의 인쇄 창에서 고릅니다',
    copies: '매수', paper: '용지', orientation: '방향', portrait: '세로', landscape: '가로',
    margins: '여백', margin_narrow: '좁게', margin_normal: '보통', margin_wide: '넓게', margin_custom: '직접', top: '위', bottom: '아래', left: '왼쪽', right: '오른쪽',
    scale: '배율', font: '글자 크기', range: '쪽 범위', rangeAll: '전체', rangeCustom: '지정', pagesFromTo: '쪽',
    color: '색', colorColor: '컬러', colorGrey: '흑백', headerFooter: '머리글·바닥글', pageNumbers: '쪽 번호', backgrounds: '배경색 인쇄',
    pageOf: '{{n}} / {{total}}쪽', willPrint: '{{count}}쪽 인쇄', notPrinted: '이 쪽은 인쇄하지 않음', prev: '이전 쪽', next: '다음 쪽', laying: '쪽을 나누는 중…',
    savePdf: 'PDF로 저장', preparing: '준비하는 중…', printing: '인쇄하는 중…', sent: '{{count}}쪽을 프린터로 보냈습니다', saved: '{{name}}에 저장했습니다',
    err: { 'printer-unavailable': '프린터를 사용할 수 없습니다', 'print-failed': '인쇄하지 못했습니다', 'print-timeout': '프린터가 응답하지 않습니다' },
  },
  center: { hint: '왼쪽 탐색 패널에서 압축 파일을 누르면 여기에 탭으로 열립니다. 압축 파일을 이 창에 끌어다 놓아도 됩니다.', newArchive: '새 압축 파일', open: '압축 파일 열기', extract: '압축 풀기…', find: '압축 파일에서 찾기', hash: '체크섬', guide: '사용 설명서', extractPick: '풀 압축 파일 고르기' },
  win: { newWindow: '새 창', newWindowHint: '프로그램을 하나 더 따로 실행합니다. 각 창은 별개의 프로세스로 동작합니다.', started: '새 창을 열었습니다' },
  start: { random: '시작 시 무작위', randomHint: '프로그램을 시작할 때마다 다른 배경을 무작위로 고릅니다', auto: '자동 변경', autoHint: '시작 화면이 열려 있는 동안 정한 간격마다 다른 배경으로 바꿉니다', interval: '간격', seconds: '초' },
  menubar: { start: '시작', file: '파일', edit: '편집', view: '보기', commands: '명령', tools: '도구', help: '도움말' },
  tip: {
    bottomPanel: '아래 패널 접기/펴기 (작업 기록·찾기 결과)', open: '압축 파일 열기 (Ctrl+O)', update: '업데이트: 디스크의 파일로 압축 파일을 새로 고칩니다 (Ctrl+U)',
    find: '압축 파일 안에서 찾기 (Ctrl+Shift+F)', compare: '두 압축 파일 또는 압축 파일과 폴더 비교', hash: '체크섬: 압축 파일이 열려 있으면 그 안의 파일을 계산합니다',
  },
  panel: { explorer: '탐색', details: '속성', preview: '미리 보기', previewEmpty: '압축 파일 안의 파일 하나를 고르면 여기에 내용이 나옵니다.' },
  favorites: { title: '즐겨찾기', toggle: '즐겨찾기에 추가', added: '즐겨찾기에 추가했습니다', removed: '즐겨찾기에서 뺐습니다', remove: '즐겨찾기에서 빼기', empty: '즐겨찾기가 없습니다. 파일 → 즐겨찾기에 추가로 지금 폴더나 압축 파일을 넣으세요.' },
  edit: { selectAll: '모두 선택', selectNone: '선택 해제', invert: '선택 반전', rename: '이름 바꾸기…', delete: '삭제', newFolder: '새 폴더…', addFiles: '파일 추가…', addFolder: '폴더 추가…', filter: '이름으로 거르기' },
  view: { leftPanel: '왼쪽 패널', bottomPanel: '아래 패널', rightPanel: '오른쪽 패널', log: '작업 기록', findResults: '찾기 결과', up: '상위 폴더', refresh: '새로 고침', hidden: '숨김 파일 표시', nextTheme: '다음 테마' },
  cmd: { pack: '압축…', test: '테스트', view: '보기', update: '업데이트…', convert: '변환…', repair: '복구', info: '정보와 설명…' },
  tools: { find: '압축 파일에서 찾기…', compare: '비교…', entryHash: '압축 파일 안의 체크섬…', settings: '설정…' },
  helpMenu: { guide: '사용 설명서', keys: '바로 가기 키', about: '프로그램 정보' },
  bottom: {
    log: '작업 기록', find: '찾기 결과', clearLog: '기록 지우기', clearFind: '결과 지우기', logEmpty: '아직 한 작업이 없습니다.',
    findPlaceholder: '찾을 이름 (예: *.txt)', findGo: '찾기', findIn: '찾는 곳', findNowhere: '찾을 곳이 없습니다. 압축 파일을 열거나 왼쪽에서 폴더를 고르세요.',
    findEmpty: '도구 → 압축 파일에서 찾기로 여러 압축 파일을 한꺼번에 찾을 수 있습니다.', findSummary: '{{archives}}개 압축 파일의 {{entries}}개 항목에서 {{hits}}개를 찾았습니다.',
    findTruncated: '(너무 많아 일부만 표시)', findFailed: '{{count}}개는 열지 못했습니다', archive: '압축 파일', context: '찾은 내용', openHit: '두 번 클릭하면 그 압축 파일의 해당 위치로 갑니다', findNone: '찾는 항목이 없습니다.',
  },
  status: { logCount: '기록 {{count}}' },
  logop: {
    create: '압축', extract: '풀기', test: '테스트', list: '열기', modify: '수정', convert: '변환', repair: '복구', hash: '체크섬', split: '분할', join: '합치기',
    benchmark: '벤치마크', conflicts: '겹치는 파일 확인', update: '업데이트', find: '찾기', compare: '비교', hashEntries: '압축 파일 안의 체크섬', estimate: '크기 예측',
  },
  progress: { update: '업데이트하는 중', find: '찾는 중', compare: '비교하는 중', hashEntries: '체크섬을 계산하는 중', estimate: '예측하는 중' },
  more: { remove: '빼기' },
  find: {
    title: '압축 파일에서 찾기', addArchives: '압축 파일 추가', addFolder: '폴더 추가', start: '찾기', where: '찾을 곳', whereEmpty: '압축 파일이나 폴더를 추가하세요. 폴더는 하위 폴더의 압축 파일까지 찾습니다.',
    name: '이름', text: '들어 있는 글', caseSensitive: '대소문자 구분', password: '비밀번호', hint: '이름에는 * 와 ? 를 쓸 수 있고 ; 로 여러 개를 적습니다. 글을 적으면 그 글이 들어 있는 파일만 찾습니다.',
  },
  compare: {
    title: '비교', pickFolder: '비교할 폴더', pickArchive: '비교할 압축 파일', none: '고르지 않음', archive: '압축 파일', folder: '폴더', start: '비교',
    left: '왼쪽', right: '오른쪽', hint: '압축 파일끼리, 또는 압축 파일과 폴더를 비교합니다. 내용은 CRC로 견줍니다.', resultTitle: '비교 결과',
    show_all: '전체', show_changed: '차이', show_left: '왼쪽에만', show_right: '오른쪽에만', show_same: '같음',
    summary: '같음 {{same}} · 다름 {{changed}} · 왼쪽에만 {{left}} · 오른쪽에만 {{right}}', status: '상태', leftSize: '왼쪽 크기', rightSize: '오른쪽 크기', leftTime: '왼쪽 날짜', rightTime: '오른쪽 날짜',
    status_same: '같음', status_changed: '다름', status_left: '왼쪽에만', status_right: '오른쪽에만', nothing: '보여 줄 항목이 없습니다.',
  },
  update: {
    title: '업데이트 — {{name}}', addFiles: '파일 추가', addFolder: '폴더 추가', start: '업데이트', sources: '가져올 파일', noSources: '압축 파일에 넣을 파일이나 폴더를 추가하세요.',
    mode: '방법', mode_add: '추가·바꾸기', mode_update: '새 파일만', mode_freshen: '있는 파일만', mode_sync: '동기화',
    hint_add: '모든 파일을 넣고, 같은 이름은 바꿉니다.', hint_update: '압축 파일에 없거나 더 새로운 파일만 넣습니다.', hint_freshen: '압축 파일에 이미 있는 파일 가운데 더 새로운 것만 바꿉니다. 새 파일은 넣지 않습니다.',
    hint_sync: '압축 파일을 디스크와 똑같이 맞춥니다: 새로운 것은 넣고, 디스크에 없는 항목은 지웁니다.',
    include: '넣을 파일', exclude: '뺄 파일', nothing: '바뀐 것이 없습니다', done: '업데이트했습니다', counts: '추가 {{added}} · 바꿈 {{replaced}} · 지움 {{deleted}} · 그대로 {{unchanged}}',
  },
  entryHash: { title: '압축 파일 안의 체크섬', selected: '선택한 {{count}}개 항목', all: '모든 파일' },
  report: {
    title: '목록 보고서 저장', save: '저장', archive: '압축 파일', kind: '형식', kind_html: 'HTML', kind_txt: '텍스트', kind_csv: 'CSV',
    hint_html: '웹 브라우저로 보고 인쇄하기 좋은 표입니다.', hint_txt: '줄을 맞춘 글자 표입니다. 메일이나 메모에 붙여 넣기 좋습니다.', hint_csv: '엑셀 같은 스프레드시트에서 여는 쉼표 구분 파일입니다.',
    menu: '목록 보고서 저장…', heading: '{{name}} 목록', saved: '보고서를 저장했습니다',
  },
  keys: {
    title: '바로 가기 키', newWindow: '새 창 (따로 실행)', pack: '압축', open: '압축 파일 열기', close: '압축 파일 닫기', extract: '풀기', test: '테스트', update: '업데이트', view: '미리 보기·열기', info: '정보와 설명',
    rename: '이름 바꾸기', delete: '삭제', selectAll: '모두 선택', invert: '선택 반전', selectNone: '선택 해제', filter: '이름으로 거르기', find: '압축 파일에서 찾기', up: '상위 폴더', refresh: '새로 고침', settings: '설정', guide: '사용 설명서',
  },
};

export const enMore = {
  error: {
    appimage_no_program: 'There is no program for Linux here (ELF or a #! script).', appimage_many_programs: 'There are several programs. Say which one to start.', appimage_program_missing: 'The program named is not among the files.',
    appimage_arch: 'The program is for a machine AppImages cannot be made for. Supported: x86_64, aarch64, armhf, i686.', appimage_icon: 'The icon must be a PNG, SVG or XPM file.',
    appimage_links: 'An archive with symbolic links cannot be converted to an AppImage: the program would not start without them. Make it from a folder extracted on Linux.',
  },
  create: {
    secApp: 'Linux application (AppImage)', appProgram: 'Program to start', appProgramPh: 'Like usr/bin/app (empty: automatic)', appChoose: 'Choose one', appHasRun: 'The folder has an AppRun, which is used as it is.',
    appName: 'Application name', appNamePh: 'Empty: the file name', appIcon: 'Icon', appIconPh: 'PNG, SVG or XPM (empty: a default icon)', appIconOwn: 'The icon in the folder is used', appArch: 'Architecture', appArchAuto: 'Automatic', appArchFound: 'Automatic ({{arch}})',
    appHint: 'Packs a folder with a Linux program into a single file that runs. AppRun, the .desktop file and the icon are made when missing.',
    errNoProgram: 'There is no program for Linux here (ELF or a #! script).', errChooseProgram: 'Choose the program to start.',
    secFilter: 'Selection', include: 'Include', includePh: 'e.g. *.docx; *.xlsx (empty: everything)', dates: 'Modified', newerThan: 'from', olderThan: 'to',
    pathMode: 'Paths', path_relative: 'Relative', path_none: 'Names only', path_absolute: 'Full paths',
    pathTip_relative: 'Store paths from the chosen folders', pathTip_none: 'Store file names only, without folders', pathTip_absolute: 'Store the whole path, without the drive',
    testAfter: 'Test after compressing', estimate: 'Estimate size', estimateText: 'About {{size}} ({{ratio}}% of {{total}})', estimateTime: 'about {{seconds}} s',
    errDates: 'The "from" date must come before the "to" date.',
    splitOn: 'Split into volumes', splitOnHint: 'Make the archive as several parts of the chosen size',
  },
  extract: {
    overRenameExisting: 'Rename the existing file', dropRoot: 'Skip a doubled top folder',
    dropRootHint: 'When the archive holds a single top folder named like the destination, it is not made a second time.',
  },
  result: { testedOk: 'Read back without errors', testedBad: 'Read back: {{count}} with errors' },
  settings: { dropRoot: 'Skip a doubled top folder', testAfter: 'Test after compressing' },
  ctx: {
    foldPanel: 'Fold the panel', openHit: 'Go to it', copyEntry: 'Copy entry path', copyArchive: 'Copy archive path', copyAllHits: 'Copy all results',
    copyLine: 'Copy this line', copyAllLog: 'Copy the whole log', findHere: 'Find here…', extractFolder: 'Extract this folder…', extractAll: 'Extract all…',
    copySelection: 'Copy selected text', copyPreview: 'Copy the preview', copyProperties: 'Copy all properties', openInExplorer: 'Open in the file manager',
  },
  print: {
    title: 'Print', print: 'Print', guideTitle: "MyZipMaster User's Guide", guideHint: 'Open the print window: choose the printer, paper and margins, and preview the pages',
    secPrinter: 'Printer', secPage: 'Page', secPrint: 'Range and look', printer: 'Printer', default: 'default', noPrinter: 'No printer is installed', browserDialog: "Chosen in the browser's print dialog",
    copies: 'Copies', paper: 'Paper', orientation: 'Orientation', portrait: 'Portrait', landscape: 'Landscape',
    margins: 'Margins', margin_narrow: 'Narrow', margin_normal: 'Normal', margin_wide: 'Wide', margin_custom: 'Custom', top: 'Top', bottom: 'Bottom', left: 'Left', right: 'Right',
    scale: 'Scale', font: 'Text size', range: 'Pages', rangeAll: 'All', rangeCustom: 'Range', pagesFromTo: 'From – to',
    color: 'Colour', colorColor: 'Colour', colorGrey: 'Greyscale', headerFooter: 'Header and footer', pageNumbers: 'Page numbers', backgrounds: 'Background colours',
    pageOf: 'Page {{n}} of {{total}}', willPrint: '{{count}} pages to print', notPrinted: 'this page is not printed', prev: 'Previous page', next: 'Next page', laying: 'Laying out pages…',
    savePdf: 'Save as PDF', preparing: 'Preparing…', printing: 'Printing…', sent: 'Sent {{count}} pages to the printer', saved: 'Saved to {{name}}',
    err: { 'printer-unavailable': 'The printer is not available', 'print-failed': 'Printing failed', 'print-timeout': 'The printer did not answer' },
  },
  center: { hint: 'Click an archive in the Explorer panel on the left to open it here as a tab. You can also drop an archive on this window.', newArchive: 'New archive', open: 'Open archive', extract: 'Extract…', find: 'Find in archives', hash: 'Checksums', guide: "User's guide", extractPick: 'Choose an archive to extract' },
  win: { newWindow: 'New window', newWindowHint: 'Start another copy of the program. Each window runs in a process of its own.', started: 'Opened a new window' },
  start: { random: 'Random at start', randomHint: 'Pick a different background at random every time the program starts', auto: 'Auto change', autoHint: 'While the start screen is open, change to another background at the set interval', interval: 'Every', seconds: 's' },
  menubar: { start: 'Start', file: 'File', edit: 'Edit', view: 'View', commands: 'Commands', tools: 'Tools', help: 'Help' },
  tip: {
    bottomPanel: 'Show or hide the bottom panel (log, search results)', open: 'Open an archive (Ctrl+O)', update: 'Update: refresh the archive from files on disk (Ctrl+U)',
    find: 'Find in archives (Ctrl+Shift+F)', compare: 'Compare two archives, or an archive and a folder', hash: 'Checksums: of the files inside the open archive, if one is open',
  },
  panel: { explorer: 'Explorer', details: 'Properties', preview: 'Preview', previewEmpty: 'Select one file inside an archive to see what it holds.' },
  favorites: { title: 'Favorites', toggle: 'Add to favorites', added: 'Added to favorites', removed: 'Removed from favorites', remove: 'Remove from favorites', empty: 'No favorites yet. Use File → Add to favorites for the folder or archive on screen.' },
  edit: { selectAll: 'Select all', selectNone: 'Select none', invert: 'Invert selection', rename: 'Rename…', delete: 'Delete', newFolder: 'New folder…', addFiles: 'Add files…', addFolder: 'Add folder…', filter: 'Filter by name' },
  view: { leftPanel: 'Left panel', bottomPanel: 'Bottom panel', rightPanel: 'Right panel', log: 'Log', findResults: 'Search results', up: 'Up one level', refresh: 'Refresh', hidden: 'Show hidden files', nextTheme: 'Next theme' },
  cmd: { pack: 'Compress…', test: 'Test', view: 'View', update: 'Update…', convert: 'Convert…', repair: 'Repair', info: 'Details and comment…' },
  tools: { find: 'Find in archives…', compare: 'Compare…', entryHash: 'Checksums inside the archive…', settings: 'Settings…' },
  helpMenu: { guide: "User's guide", keys: 'Keyboard shortcuts', about: 'About' },
  bottom: {
    log: 'Log', find: 'Search results', clearLog: 'Clear the log', clearFind: 'Clear the results', logEmpty: 'Nothing done yet.',
    findPlaceholder: 'Name to find (e.g. *.txt)', findGo: 'Find', findIn: 'Looks in', findNowhere: 'Nowhere to look: open an archive or pick a folder on the left.',
    findEmpty: 'Tools → Find in archives searches many archives at once.', findSummary: 'Found {{hits}} in {{entries}} entries of {{archives}} archives.',
    findTruncated: '(too many: some are not shown)', findFailed: '{{count}} could not be opened', archive: 'Archive', context: 'Found text', openHit: 'Double-click to go to it in its archive', findNone: 'Nothing found.',
  },
  status: { logCount: 'Log {{count}}' },
  logop: {
    create: 'Compressed', extract: 'Extracted', test: 'Tested', list: 'Opened', modify: 'Changed', convert: 'Converted', repair: 'Repaired', hash: 'Checksums', split: 'Split', join: 'Joined',
    benchmark: 'Benchmark', conflicts: 'Checked for existing files', update: 'Updated', find: 'Searched', compare: 'Compared', hashEntries: 'Checksums inside the archive', estimate: 'Estimated size',
  },
  progress: { update: 'Updating', find: 'Searching', compare: 'Comparing', hashEntries: 'Calculating checksums', estimate: 'Estimating' },
  more: { remove: 'Remove' },
  find: {
    title: 'Find in archives', addArchives: 'Add archives', addFolder: 'Add folder', start: 'Find', where: 'Look in', whereEmpty: 'Add archives or folders. A folder is searched for archives, subfolders included.',
    name: 'Name', text: 'Containing text', caseSensitive: 'Match case', password: 'Password', hint: 'Names take * and ?, several separated by ;. With text, only files that contain it are found.',
  },
  compare: {
    title: 'Compare', pickFolder: 'Folder to compare', pickArchive: 'Archive to compare', none: 'Not chosen', archive: 'Archive', folder: 'Folder', start: 'Compare',
    left: 'Left', right: 'Right', hint: 'Compares two archives, or an archive with a folder. Contents are compared by CRC.', resultTitle: 'Comparison',
    show_all: 'All', show_changed: 'Differences', show_left: 'Left only', show_right: 'Right only', show_same: 'Same',
    summary: 'Same {{same}} · Different {{changed}} · Left only {{left}} · Right only {{right}}', status: 'Status', leftSize: 'Left size', rightSize: 'Right size', leftTime: 'Left date', rightTime: 'Right date',
    status_same: 'Same', status_changed: 'Different', status_left: 'Left only', status_right: 'Right only', nothing: 'Nothing to show.',
  },
  update: {
    title: 'Update — {{name}}', addFiles: 'Add files', addFolder: 'Add folder', start: 'Update', sources: 'Files to take', noSources: 'Add the files or folders to put in the archive.',
    mode: 'Mode', mode_add: 'Add and replace', mode_update: 'Newer only', mode_freshen: 'Existing only', mode_sync: 'Synchronize',
    hint_add: 'Puts every file in, replacing those with the same name.', hint_update: 'Puts in files the archive lacks, and those newer than its copy.', hint_freshen: 'Replaces files already in the archive with newer copies. Adds nothing new.',
    hint_sync: 'Makes the archive match the disk: newer files go in, entries no longer on disk are deleted.',
    include: 'Include', exclude: 'Exclude', nothing: 'Nothing changed', done: 'Updated', counts: 'Added {{added}} · Replaced {{replaced}} · Deleted {{deleted}} · Unchanged {{unchanged}}',
  },
  entryHash: { title: 'Checksums inside the archive', selected: '{{count}} selected entries', all: 'Every file' },
  report: {
    title: 'Save listing report', save: 'Save', archive: 'Archive', kind: 'Format', kind_html: 'HTML', kind_txt: 'Text', kind_csv: 'CSV',
    hint_html: 'A table to read and print in a web browser.', hint_txt: 'An aligned plain-text table, good for mail and notes.', hint_csv: 'Comma-separated values for Excel and other spreadsheets.',
    menu: 'Save listing report…', heading: 'Contents of {{name}}', saved: 'Report saved',
  },
  keys: {
    title: 'Keyboard shortcuts', newWindow: 'New window (separate copy)', pack: 'Compress', open: 'Open an archive', close: 'Close the archive', extract: 'Extract', test: 'Test', update: 'Update', view: 'Preview or open', info: 'Details and comment',
    rename: 'Rename', delete: 'Delete', selectAll: 'Select all', invert: 'Invert selection', selectNone: 'Select none', filter: 'Filter by name', find: 'Find in archives', up: 'Up one level', refresh: 'Refresh', settings: 'Settings', guide: "User's guide",
  },
};

// Adds `more` into `base`, table by table: existing keys stay unless `more` names them again.
export function mergeStrings(base, more) {
  for (const [k, v] of Object.entries(more)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object') mergeStrings(base[k], v);
    else base[k] = v;
  }
  return base;
}
