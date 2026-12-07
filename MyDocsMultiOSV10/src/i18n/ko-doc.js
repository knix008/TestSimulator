// 한국어: 워드 프로세서의 낱말(명령, 속성 패널, 탐색 패널, 쪽 설정, 검토).
// en-doc.js 와 같은 키; 마지막에 펼쳐지므로 셸의 낱말 가운데 다른 것도 바꾼다.
export default {
  // 앱
  'app.name': 'MyDocs',
  'action.about': 'MyDocs 정보',
  'about.description': 'Windows, macOS, Linux 와 웹에서 쓰는 워드 프로세서: 쪽 단위 편집, 머리글·바닥글, 각주·미주, 표, 그림, 도형, 수식, 목차, 메모, 변경 내용 추적. Word(.docx), OpenDocument(.odt), RTF, HTML, Markdown, 텍스트, EPUB 를 열고 저장하며, Excel·PowerPoint·CSV 파일도 읽습니다. 자체 형식은 .mdoc 입니다.',
  'start.tagline': '문서를 쓰고, 꾸미고, 나눕니다 — Word 와 Pages 를 한곳에서',
  'start.tipNew': '빈 새 문서 (Ctrl+N)',
  'start.tipOpen': 'Word, OpenDocument, RTF, HTML, Markdown, 텍스트, Excel, PowerPoint, CSV 파일 열기 (Ctrl+O)',
  'start.tipSettings': '문서, 파일, 모양 설정',
  'start.loadingTemplates': '서식 파일을 불러오는 중…',
  'doc.untitled': '제목 없음',

  // 메뉴
  'menu.insert': '삽입', 'menu.format': '서식', 'menu.table': '표', 'menu.review': '검토', 'menu.view': '보기', 'menu.layout': '레이아웃',
  'submenu.close': '닫기', 'submenu.export': '내보내기 형식', 'submenu.fields': '필드', 'submenu.font': '글꼴', 'submenu.headerFooter': '머리글과 바닥글',
  'submenu.lists': '목록', 'submenu.page': '쪽 설정', 'submenu.paragraph': '문단', 'submenu.styles': '문단 스타일', 'submenu.zoom': '확대/축소',
  'submenu.case': '대소문자 바꾸기', 'submenu.margins': '여백', 'submenu.paper': '용지 크기', 'submenu.orientation': '용지 방향', 'submenu.columns': '단',
  'submenu.rows': '행과 열', 'submenu.cells': '셀', 'submenu.changes': '변경 내용', 'submenu.comments': '메모', 'submenu.view': '보기',
  'submenu.symbols': '기호', 'submenu.notes': '각주와 미주', 'submenu.links': '링크',

  // 명령 — 파일
  'cmd.new': '새 문서', 'cmd.newFromTemplate': '서식 파일로 새 문서', 'cmd.open': '열기…', 'cmd.openRecent': '최근 문서', 'cmd.pasteNew': '클립보드로 새 문서',
  'cmd.save': '저장', 'cmd.saveAs': '다른 이름으로 저장…', 'cmd.saveAll': '모두 저장', 'cmd.print': '인쇄…', 'cmd.closeTab': '문서 닫기', 'cmd.closeAll': '모두 닫기', 'cmd.exit': '끝내기',
  'cmd.exportDocx': 'Word 문서 (.docx)…', 'cmd.exportDotx': 'Word 서식 파일 (.dotx)…', 'cmd.exportOdt': 'OpenDocument 텍스트 (.odt)…', 'cmd.exportRtf': '서식 있는 텍스트 (.rtf)…',
  'cmd.exportHtml': '웹 페이지 (.html)…', 'cmd.exportMd': 'Markdown (.md)…', 'cmd.exportTxt': '일반 텍스트 (.txt)…', 'cmd.exportEpub': '전자책 (.epub)…', 'cmd.exportPdf': 'PDF…',
  'cmd.docProps': '문서 속성…', 'cmd.home': '시작 화면', 'cmd.settings': '설정…',
  // 편집
  'cmd.undo': '실행 취소', 'cmd.redo': '다시 실행', 'cmd.cut': '잘라내기', 'cmd.copy': '복사', 'cmd.paste': '붙여넣기', 'cmd.pasteText': '텍스트만 붙여넣기', 'cmd.selectAll': '모두 선택',
  'cmd.find': '찾기', 'cmd.replace': '찾아 바꾸기', 'cmd.findNext': '다음 찾기', 'cmd.findPrev': '이전 찾기', 'cmd.goToPage': '쪽으로 이동…', 'cmd.formatPainter': '서식 복사',
  // 삽입
  'cmd.picture': '그림…', 'cmd.insertTable': '표…', 'cmd.shapes': '도형', 'cmd.textBox': '글상자', 'cmd.link': '링크…', 'cmd.unlink': '링크 제거', 'cmd.bookmark': '책갈피…',
  'cmd.crossRef': '상호 참조…', 'cmd.equation': '수식…', 'cmd.editEquation': '수식 편집…', 'cmd.symbol': '기호', 'cmd.hrule': '가로줄', 'cmd.pageBreak': '쪽 나누기',
  'cmd.footnote': '각주', 'cmd.endnote': '미주', 'cmd.toc': '목차', 'cmd.updateToc': '목차 업데이트', 'cmd.comment': '메모',
  'cmd.editHeader': '머리글 편집', 'cmd.editFooter': '바닥글 편집', 'cmd.closeHeader': '머리글/바닥글 닫기', 'cmd.pageNumber': '쪽 번호', 'cmd.pageNumberTotal': 'X / Y 쪽',
  // 서식
  'cmd.bold': '굵게', 'cmd.italic': '기울임꼴', 'cmd.underline': '밑줄', 'cmd.strike': '취소선', 'cmd.superscript': '위 첨자', 'cmd.subscript': '아래 첨자',
  'cmd.smallCaps': '작은 대문자', 'cmd.allCaps': '모두 대문자', 'cmd.textColor': '글자 색', 'cmd.highlight': '형광펜', 'cmd.clearFormat': '서식 지우기',
  'cmd.fontGrow': '글자 크게', 'cmd.fontShrink': '글자 작게', 'cmd.alignLeft': '왼쪽 맞춤', 'cmd.alignCenter': '가운데 맞춤', 'cmd.alignRight': '오른쪽 맞춤', 'cmd.alignJustify': '양쪽 맞춤',
  'cmd.lineSpacing': '줄 간격', 'cmd.indent': '들여쓰기', 'cmd.outdent': '내어쓰기', 'cmd.bullets': '글머리 기호 목록', 'cmd.numbering': '번호 매기기 목록', 'cmd.checklist': '확인 목록',
  // 표
  'cmd.rowAbove': '위에 행 삽입', 'cmd.rowBelow': '아래에 행 삽입', 'cmd.colLeft': '왼쪽에 열 삽입', 'cmd.colRight': '오른쪽에 열 삽입',
  'cmd.deleteRow': '행 삭제', 'cmd.deleteCol': '열 삭제', 'cmd.deleteTable': '표 삭제', 'cmd.mergeRight': '오른쪽 셀과 병합', 'cmd.mergeDown': '아래 셀과 병합',
  'cmd.splitCell': '셀 나누기…', 'cmd.sortAsc': '행 정렬 가 → 하', 'cmd.sortDesc': '행 정렬 하 → 가', 'cmd.textToTable': '텍스트를 표로 변환',
  // 검토
  'cmd.trackChanges': '변경 내용 추적', 'cmd.acceptChange': '변경 내용 적용', 'cmd.rejectChange': '변경 내용 취소', 'cmd.acceptAll': '모든 변경 내용 적용', 'cmd.rejectAll': '모든 변경 내용 취소',
  'cmd.nextChange': '다음 변경 내용', 'cmd.prevChange': '이전 변경 내용', 'cmd.deleteComments': '모든 메모 삭제', 'cmd.wordCount': '단어 개수…', 'cmd.spellcheck': '맞춤법 검사',
  // 보기
  'cmd.viewPrint': '쪽 보기', 'cmd.viewWeb': '웹 보기', 'cmd.focusMode': '집중 모드', 'cmd.showRuler': '눈금자', 'cmd.showMarks': '편집 기호', 'cmd.leftPanel': '탐색 패널',
  'cmd.rightPanel': '속성 패널', 'cmd.statusBar': '상태 표시줄', 'cmd.zoomIn': '확대', 'cmd.zoomOut': '축소', 'cmd.zoom100': '실제 크기', 'cmd.fitWidth': '쪽 너비에 맞춤', 'cmd.fitPage': '쪽 전체',
  'cmd.theme': '테마', 'cmd.themeMenu': '테마', 'cmd.language': '언어', 'cmd.userGuide': '사용 설명서', 'cmd.shortcuts': '바로 가기 키', 'cmd.about': 'MyDocs 정보',

  // 문단 스타일
  'style.p': '본문', 'style.title': '제목', 'style.subtitle': '부제목', 'style.h1': '제목 1', 'style.h2': '제목 2', 'style.h3': '제목 3', 'style.h4': '제목 4',
  'style.h5': '제목 5', 'style.h6': '제목 6', 'style.quote': '인용', 'style.intense': '강한 인용', 'style.code': '코드', 'style.caption': '캡션', 'style.nospacing': '간격 없음',
  // 도형
  'shape.rect': '사각형', 'shape.roundrect': '둥근 사각형', 'shape.ellipse': '타원', 'shape.triangle': '삼각형', 'shape.diamond': '마름모', 'shape.arrow': '화살표',
  'shape.star': '별', 'shape.callout': '설명선', 'shape.line': '선', 'shape.textbox': '글상자', 'shape.textboxText': '텍스트',
  // 필드
  'field.page': '쪽 번호', 'field.pages': '전체 쪽 수', 'field.date': '날짜', 'field.time': '시간', 'field.title': '문서 제목', 'field.author': '작성자', 'field.filename': '파일 이름',
  'field.unit': '단위',
  // 대소문자
  'case.upper': '모두 대문자', 'case.lower': '모두 소문자', 'case.title': '단어 첫 글자만 대문자', 'case.sentence': '문장 첫 글자만 대문자', 'case.toggle': '대/소문자 뒤집기',
  // 형식
  'format.mdoc': 'MyDocs 문서 (.mdoc)', 'format.docx': 'Word 문서 (.docx)', 'format.dotx': 'Word 서식 파일 (.dotx)', 'format.odt': 'OpenDocument 텍스트 (.odt)', 'format.rtf': '서식 있는 텍스트 (.rtf)',
  'format.html': '웹 페이지 (.html)', 'format.md': 'Markdown (.md)', 'format.txt': '일반 텍스트 (.txt)', 'format.epub': '전자책 (.epub)', 'format.pdf': 'PDF (.pdf)',
  'filter.documents': '모든 문서', 'filter.pictures': '그림', 'filter.mdoc': 'MyDocs 문서', 'filter.word': 'Word 문서', 'filter.sheets': '스프레드시트', 'filter.slides': '프레젠테이션', 'filter.all': '모든 파일',
  // 여백과 용지
  'margins.choose': '미리 정한 여백 고르기…', 'margins.normal': '보통 (2.54 cm)', 'margins.narrow': '좁게 (1.27 cm)', 'margins.moderate': '중간', 'margins.wide': '넓게', 'margins.mirrored': '제본 (왼쪽 넓게)',
  'paper.a4': 'A4 (210 × 297 mm)', 'paper.a5': 'A5 (148 × 210 mm)', 'paper.a3': 'A3 (297 × 420 mm)', 'paper.b5': 'B5 (176 × 250 mm)', 'paper.b4': 'B4 (250 × 353 mm)',
  'paper.letter': 'Letter (8.5 × 11 in)', 'paper.legal': 'Legal (8.5 × 14 in)', 'paper.executive': 'Executive (7.25 × 10.5 in)', 'paper.tabloid': 'Tabloid (11 × 17 in)', 'paper.custom': '사용자 지정 크기',
  'layout.portrait': '세로', 'layout.landscape': '가로',
  'part.header': '머리글', 'part.footer': '바닥글', 'part.firstHeader': '첫 쪽 머리글', 'part.firstFooter': '첫 쪽 바닥글',
  // 목록, 표, 배치
  'list.none': '없음', 'list.bullet': '글머리 기호', 'list.number': '번호', 'list.check': '확인 목록',
  'listFormat.disc': '● 채운 원', 'listFormat.circle': '○ 빈 원', 'listFormat.square': '■ 사각형', 'listFormat.decimal': '1. 2. 3.', 'listFormat.lower-alpha': 'a. b. c.',
  'listFormat.upper-alpha': 'A. B. C.', 'listFormat.lower-roman': 'i. ii. iii.', 'listFormat.upper-roman': 'I. II. III.', 'listFormat.decimal-leading-zero': '01. 02. 03.', 'listFormat.hangul': '가. 나. 다.',
  'tableStyle.plain': '기본', 'tableStyle.grid': '격자', 'tableStyle.striped': '줄무늬 행', 'tableStyle.header': '머리글 행', 'tableStyle.dark': '진한 파랑', 'tableStyle.colorful': '다채로운', 'tableStyle.minimal': '간결',
  'borders.grid': '모든 테두리', 'borders.horizontal': '가로줄만', 'borders.outer': '바깥 테두리', 'borders.none': '테두리 없음',
  'border.none': '없음', 'border.thin': '가는 선', 'border.thick': '굵은 선', 'border.double': '이중선', 'border.dashed': '파선',
  'valign.top': '위', 'valign.middle': '가운데', 'valign.bottom': '아래',
  'wrap.inline': '텍스트와 같은 줄', 'wrap.left': '왼쪽에 두고 텍스트 감싸기', 'wrap.right': '오른쪽에 두고 텍스트 감싸기',
  // 색과 글꼴
  'color.none': '없음', 'color.automatic': '자동 (검정)', 'color.custom': '다른 색…', 'font.default': '문서 글꼴',

  // 대화 상자와 양식
  'form.rows': '행', 'form.cols': '열', 'form.headerRow': '첫 행을 머리글로', 'form.url': '주소 (URL)', 'form.linkText': '표시할 텍스트', 'form.target': '책갈피',
  'form.bookmarkName': '책갈피 이름', 'form.bookmarkNote': '책갈피는 이 자리를 표시합니다. 링크와 상호 참조가 이곳으로 이어질 수 있습니다.', 'form.comment': '메모', 'form.page': '쪽',
  'form.tex': '수식 (LaTeX)', 'form.texNote': '수식은 LaTeX 로 씁니다. 예: \\frac{a}{b}, x^2, \\sqrt{x}, \\sum_{i=1}^{n}. Word 파일에서는 수식으로 남습니다.',
  'confirm.unsaved': '"{name}" 의 변경 내용을 저장할까요?', 'confirm.unsavedDetail': '저장하지 않으면 변경 내용이 사라집니다.', 'confirm.closeTitle': '문서 닫기', 'confirm.dontSave': '저장 안 함',
  'error.message': '문제가 생겼습니다.',

  // 알림
  'notice.opening': '{name} 을(를) 여는 중…', 'notice.saving': '{name} 을(를) 저장하는 중…', 'notice.savedLossy': '{name} 을(를) 저장했습니다. 이 형식은 모든 것을 담지 못합니다(메모, 변경 내용, 레이아웃이 단순해질 수 있음).',
  'notice.convertedOnSave': '{name} 은(는) MyDocs 가 다시 쓸 수 없는 형식이라 .mdoc 문서로 저장합니다.',
  'notice.badPicture': '그림을 읽을 수 없습니다.', 'notice.noBookmarks': '문서에 아직 책갈피가 없습니다.', 'notice.noChanges': '추적된 변경 내용이 없습니다.',
  'notice.noToc': '문서에 목차가 없습니다.', 'notice.noteInBody': '각주를 넣으려면 커서를 본문에 두세요.', 'notice.painter': '서식 복사: 서식을 입힐 텍스트를 선택하세요 (Esc 로 끝).',
  'notice.pasteKeys': '붙여넣기는 Ctrl+V 를 쓰세요(브라우저가 페이지의 클립보드 읽기를 막습니다).', 'notice.selectForComment': '먼저 메모를 달 텍스트를 선택하세요.',
  'notice.trackOn': '변경 내용 추적을 켰습니다.', 'notice.trackOff': '변경 내용 추적을 껐습니다.',
  // 찾기
  'find.placeholder': '문서에서 찾기', 'find.replacePlaceholder': '바꿀 내용', 'find.case': '대/소문자 구분', 'find.word': '단어 단위로', 'find.regex': '정규식',
  'find.count': '{n} 개 중 {i}', 'find.none': '찾는 내용이 없습니다', 'find.replaceOne': '바꾸기', 'find.replaceAll': '모두 바꾸기', 'find.replaced': '{n} 개를 바꿨습니다',
  // 탐색 패널
  'panel.navigator': '탐색', 'panel.inspector': '속성', 'panel.formatbar': '서식 막대', 'panel.layout': '쪽 설정',
  'nav.outline': '개요', 'nav.pages': '쪽', 'nav.find': '찾아 바꾸기', 'nav.noHeadings': '아직 제목이 없습니다. 제목 스타일을 쓰면 개요가 만들어집니다.',
  'toc.title': '목차', 'toc.empty': '제목(제목 1 – 3)을 넣고 목차를 업데이트하세요.',
  // 상태 표시줄과 도움말
  'status.words': '{n} 단어', 'status.page': '{total} 쪽 중 {n} 쪽', 'status.editingPart': '편집 중: {part}', 'status.trackOn': '추적 중', 'status.trackOff': '추적 안 함', 'status.spellOn': '맞춤법', 'status.spellOff': '맞춤법 끔',
  'tip.foldPanel': '패널 접기', 'tip.font': '글꼴', 'tip.format': '파일 형식', 'tip.paragraphStyle': '문단 스타일', 'tip.tableGrid': '표 크기 고르기',
  'tip.zoom': '확대/축소 (%)', 'tip.textColor': '글자 색 고르기', 'tip.highlight': '형광펜 색 고르기', 'tip.fontSize': '글자 크기 (pt)',
  'drop.hint': '파일을 놓으면 열고, 그림을 놓으면 텍스트에 넣습니다',
  // 눈금자
  'ruler.marginLeft': '왼쪽 여백', 'ruler.marginRight': '오른쪽 여백', 'ruler.firstIndent': '첫 줄 들여쓰기', 'ruler.leftIndent': '왼쪽 들여쓰기', 'ruler.rightIndent': '오른쪽 들여쓰기',

  // 속성 패널
  'insp.tab.format': '서식', 'insp.tab.layout': '레이아웃', 'insp.tab.document': '문서', 'insp.tab.review': '검토',
  'insp.placeCaret': '서식을 바꾸려면 커서를 텍스트에 두세요.',
  'insp.style': '스타일', 'insp.paragraphStyle': '문단 스타일', 'insp.font': '글꼴', 'insp.fontFamily': '서체', 'insp.fontSize': '크기', 'insp.color': '색', 'insp.highlight': '형광펜',
  'insp.spacing': '자간', 'insp.paragraph': '문단', 'insp.align': '맞춤', 'insp.lineSpacing': '줄 간격', 'insp.spaceBefore': '문단 앞', 'insp.spaceAfter': '문단 뒤',
  'insp.indentLeft': '왼쪽 들여쓰기', 'insp.indentRight': '오른쪽 들여쓰기', 'insp.indentFirst': '첫 줄', 'insp.shading': '음영', 'insp.border': '테두리',
  'insp.breakBefore': '새 쪽에서 시작', 'insp.rtl': '오른쪽에서 왼쪽',
  'insp.list': '목록', 'insp.listKind': '종류', 'insp.listFormat': '모양', 'insp.listStart': '시작 번호',
  'insp.table': '표', 'insp.tableStyle': '스타일', 'insp.borders': '테두리', 'insp.tableAlign': '위치', 'insp.headerRows': '머리글 행', 'insp.cellShading': '셀 색', 'insp.cellAlign': '셀 맞춤',
  'insp.caption': '캡션', 'insp.picture': '그림', 'insp.width': '너비', 'insp.height': '높이', 'insp.wrap': '텍스트 배치', 'insp.alt': '대체 텍스트',
  'insp.naturalSize': '원래 크기', 'insp.replacePicture': '그림 바꾸기…', 'insp.deleteObject': '삭제',
  'insp.shape': '도형', 'insp.shapeKind': '종류', 'insp.fill': '채우기', 'insp.stroke': '선', 'insp.strokeWidth': '선 굵기', 'insp.shapeText': '텍스트', 'insp.equation': '수식',
  'insp.paper': '용지', 'insp.paperSize': '크기', 'insp.orientation': '방향', 'insp.margins': '여백', 'insp.marginPreset': '미리 정한 여백',
  'insp.marginTop': '위', 'insp.marginBottom': '아래', 'insp.marginLeft': '왼쪽', 'insp.marginRight': '오른쪽',
  'insp.columns': '단', 'insp.columnCount': '개수', 'insp.columnGap': '간격', 'insp.columnsNote': '편집 화면은 한 단으로 보여 줍니다. 인쇄와 저장한 파일은 단을 씁니다.',
  'insp.headerFooter': '머리글과 바닥글', 'insp.headerDistance': '머리글 위치', 'insp.footerDistance': '바닥글 위치', 'insp.differentFirst': '첫 쪽을 다르게', 'insp.startNumber': '첫 쪽 번호',
  'insp.properties': '속성', 'insp.look': '모양', 'insp.bodyFont': '본문 글꼴', 'insp.bodySize': '본문 크기', 'insp.pageColor': '쪽 색', 'insp.watermark': '워터마크',
  'insp.watermarkHint': '예: 초안', 'insp.pageBorder': '쪽 테두리', 'insp.lineNumbers': '줄 번호', 'insp.counts': '개수',
  'insp.trackChanges': '변경 내용 추적', 'insp.author': '작성자 이름', 'insp.comments': '메모 ({n})',
  'meta.title': '제목', 'meta.author': '작성자', 'meta.subject': '주제', 'meta.keywords': '키워드', 'meta.description': '설명', 'meta.language': '언어',
  'meta.created': '만든 날짜', 'meta.modified': '고친 날짜',
  // 검토
  'review.defaultAuthor': '작성자', 'review.resolve': '해결', 'review.reopen': '다시 열기', 'review.delete': '메모 삭제', 'review.goTo': '텍스트에서 보기',
  'review.replyHint': '답글…', 'review.noChanges': '추적된 변경 내용이 없습니다.', 'review.noComments': '메모가 없습니다.',
  // 통계
  'stats.pages': '쪽', 'stats.words': '단어', 'stats.characters': '글자', 'stats.charactersNoSpaces': '글자 (공백 제외)', 'stats.paragraphs': '문단',
  'stats.sentences': '문장', 'stats.headings': '제목', 'stats.tables': '표', 'stats.images': '그림', 'stats.reading': '읽는 시간', 'stats.minutes': '{n} 분',
  // 서식 파일
  'template.basic': '기본', 'template.letters': '편지', 'template.reports': '보고서', 'template.business': '업무', 'template.personal': '개인',
  'template.education': '교육', 'template.print': '인쇄물',
  // 설정 창
  'settings.tab.document': '새 문서', 'settings.tab.files': '파일', 'settings.tab.start': '시작 화면',
  'settings.view': '시작할 때 보기', 'settings.zoom': '확대/축소', 'settings.smartQuotes': '둥근 따옴표', 'settings.smartQuotesTip': '입력하는 곧은 따옴표를 둥근 따옴표로 바꿉니다',
  'settings.documentNote': '새 문서가 처음 갖는 값입니다. 열린 문서는 자기 용지와 글꼴을 그대로 가지며, 속성 패널에서 바꿉니다.',
  'settings.fontDefault': '기본 (맑은 고딕 / 시스템)', 'settings.authorTip': '메모와 변경 내용에 표시되고, 새 문서의 작성자로 저장됩니다',
  'settings.saveFormat': '새 문서 저장 형식', 'settings.saveFormatTip': '.mdoc 은 모든 것을 담습니다. 다른 형식은 메모, 변경 내용, 레이아웃이 단순해질 수 있습니다',
  'settings.autosave': '자동 저장', 'settings.everyMinutes': '{n} 분마다',
  'settings.transition': '편집 화면으로 바뀌는 효과', 'settings.transitionMs': '바뀌는 시간',
  'transition.flip': '뒤집기 (카드)', 'transition.flipUp': '위로 뒤집기', 'transition.cube': '정육면체', 'transition.cubeUp': '정육면체 위로', 'transition.carousel': '회전목마',
  'transition.door': '문 열기', 'transition.swing': '흔들며 내리기', 'transition.page': '책장 넘기기', 'transition.fold': '접기', 'transition.zoom': '빨려 들어가기',
  'transition.tilt': '뒤로 눕히기', 'transition.spin': '돌며 멀어지기', 'transition.slide': '밀어내기', 'transition.random': '무작위', 'transition.none': '없음',
  'transition.flipTip': '창이 카드처럼 옆으로 뒤집힙니다', 'transition.flipUpTip': '창이 위아래로 뒤집힙니다',
  'transition.cubeTip': '두 화면이 정육면체의 면이 되어 옆으로 돕니다', 'transition.cubeUpTip': '정육면체가 위로 돕니다',
  'transition.carouselTip': '두 화면이 큰 바퀴를 따라 돕니다', 'transition.doorTip': '시작 화면이 문처럼 열립니다',
  'transition.swingTip': '시작 화면이 윗변을 축으로 흔들리며 내려갑니다', 'transition.pageTip': '시작 화면이 책장처럼 넘어갑니다',
  'transition.foldTip': '시작 화면이 접히고 편집 화면이 펼쳐집니다', 'transition.zoomTip': '시작 화면이 지나가고 편집 화면이 깊은 곳에서 떠오릅니다',
  'transition.tiltTip': '시작 화면이 뒤로 누우며 떨어집니다', 'transition.spinTip': '시작 화면이 돌면서 멀어집니다',
  'transition.slideTip': '화면이 깊이를 가지고 옆으로 밀려납니다', 'transition.randomTip': '매번 다른 효과', 'transition.noneTip': '움직임 없이 바로 편집 화면이 나옵니다',
  'transition.faceStart': '시작', 'transition.faceEditor': '편집', 'transition.preview': '미리 보기', 'transition.previewTip': '고른 화면 전환을 여기서 보여 줍니다',
  'settings.tab.transition': '화면 전환', 'start.transitionCard': '화면 전환 효과',
  'settings.transitionEase': '속도 곡선', 'settings.transitionEaseTip': '움직임이 빨라지고 느려지는 모양',
  'settings.transitionDepth': '깊이', 'settings.transitionDepthTip': '돌아가는 화면과의 거리 (가깝게: 3D가 강함)',
  'settings.transitionBack': '돌아갈 때도', 'settings.transitionBackTip': '홈 단추로 시작 화면에 돌아갈 때 반대로 움직입니다',
  'settings.startShowTransition': '시작 화면에 화면 전환 카드', 'settings.startShowTransitionTip': '시작 화면에서 바로 화면 전환을 고르고 미리 봅니다',
  'settings.transitionSpeed': '속도', 'settings.transitionSpeedTip': '3D 화면 전환이 움직이는 빠르기 (옆에서 정확한 시간도 정합니다)',
  'speed.verySlow': '매우 느리게', 'speed.slow': '느리게', 'speed.normal': '보통', 'speed.fast': '빠르게', 'speed.veryFast': '매우 빠르게',
  'ease.smooth': '부드럽게', 'ease.soft': '은은하게', 'ease.snappy': '재빠르게', 'ease.spring': '튕기듯', 'ease.linear': '일정하게',
  'depth.near': '가깝게 (강함)', 'depth.normal': '보통', 'depth.far': '멀게 (약함)',
  'unit.mm': '밀리미터 (mm)', 'unit.cm': '센티미터 (cm)', 'unit.in': '인치 (in)', 'unit.pt': '포인트 (pt)',
  // 바로 가기 키 창
  'shortcut.editor': '본문에서', 'shortcut.tabCell': '다음 표 셀(끝에서는 새 행) / 목록 한 단계 아래', 'shortcut.tabCellBack': '이전 표 셀 / 목록 한 단계 위',
  'shortcut.lineBreak': '문단 안에서 줄 바꿈', 'shortcut.wheel': '휠', 'shortcut.zoom': '쪽 확대/축소', 'shortcut.escape': '머리글 닫기, 서식 복사 멈춤',
};
