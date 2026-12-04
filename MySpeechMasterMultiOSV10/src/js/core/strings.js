// [Korean, English] pairs. Keep both; tests/static checks every t('…') key exists here.
export const STRINGS = {
  'app.name': ['MySpeechMaster', 'MySpeechMaster'],
  'app.desc': ['프레젠테이션·포스터·카드·편지를 만들고 발표합니다. PPTX 호환, AI 도우미, DB 저장·공유.', 'Create and present slides, posters, cards and letters. PPTX-compatible, AI assistant, database storage and sharing.'],
  'home.button': ['홈', 'Home'],
  'untitled': ['제목 없음', 'Untitled'],

  // menus
  'menu.file': ['파일', 'File'], 'menu.edit': ['편집', 'Edit'], 'menu.view': ['보기', 'View'], 'menu.insert': ['삽입', 'Insert'],
  'menu.format': ['서식', 'Format'], 'menu.arrange': ['정렬', 'Arrange'], 'menu.slide': ['슬라이드', 'Slide'], 'menu.animation': ['애니메이션', 'Animation'],
  'menu.show': ['슬라이드 쇼', 'Slide Show'], 'menu.advanced': ['고급', 'Advanced'], 'ctx.more': ['더 보기', 'More'], 'menu.ai': ['AI', 'AI'], 'menu.help': ['도움말', 'Help'],

  'cmd.new': ['새 프레젠테이션', 'New Presentation'], 'cmd.newFromTemplate': ['템플릿에서 새로 만들기…', 'New from Template…'],
  'cmd.open': ['열기…', 'Open…'], 'cmd.openRecent': ['최근 파일', 'Open Recent'], 'cmd.clearRecent': ['최근 목록 지우기', 'Clear Recent'],
  'cmd.library': ['라이브러리(DB)…', 'Library (Database)…'], 'cmd.save': ['저장', 'Save'], 'cmd.saveAs': ['다른 이름으로 저장…', 'Save As…'],
  'cmd.saveToDb': ['라이브러리에 저장', 'Save to Library'], 'cmd.share': ['공유…', 'Share…'],
  'cmd.import': ['가져오기', 'Import'], 'cmd.importPptx': ['PPTX 파일(.pptx)…', 'PPTX File (.pptx)…'], 'cmd.importImages': ['이미지를 슬라이드로…', 'Images as Slides…'], 'cmd.importOutline': ['개요 텍스트(.txt/.md)…', 'Outline Text (.txt/.md)…'],
  'cmd.export': ['내보내기', 'Export'], 'cmd.exportPdf': ['PDF…', 'PDF…'], 'cmd.exportPptx': ['PPTX 프레젠테이션(.pptx)…', 'PPTX Presentation (.pptx)…'], 'cmd.exportPng': ['PNG 이미지…', 'PNG Images…'], 'cmd.exportJpg': ['JPEG 이미지…', 'JPEG Images…'],
  'cmd.exportHtml': ['웹 페이지(HTML)…', 'Web Page (HTML)…'], 'cmd.exportMovie': ['동영상(WebM)…', 'Movie (WebM)…'], 'cmd.exportOutline': ['개요 텍스트…', 'Outline Text…'],
  'cmd.print': ['인쇄…', 'Print…'], 'cmd.recover': ['복구…', 'Recover…'], 'cmd.properties': ['문서 속성…', 'Properties…'], 'cmd.close': ['문서 닫기', 'Close Document'], 'cmd.exit': ['끝내기', 'Exit'],
  'cmd.undo': ['실행 취소', 'Undo'], 'cmd.redo': ['다시 실행', 'Redo'], 'cmd.cut': ['잘라내기', 'Cut'], 'cmd.copy': ['복사', 'Copy'], 'cmd.paste': ['붙여넣기', 'Paste'],
  'cmd.pasteStyle': ['서식 붙여넣기', 'Paste Style'], 'cmd.copyStyle': ['서식 복사', 'Copy Style'], 'cmd.duplicate': ['복제', 'Duplicate'], 'cmd.delete': ['삭제', 'Delete'], 'cmd.selectAll': ['모두 선택', 'Select All'],
  'cmd.find': ['찾기…', 'Find…'], 'cmd.replace': ['바꾸기…', 'Replace…'], 'cmd.settings': ['설정…', 'Settings…'],
  'cmd.viewNormal': ['기본', 'Normal'], 'cmd.viewOutline': ['개요', 'Outline'], 'cmd.viewSorter': ['슬라이드 정렬(라이트 테이블)', 'Slide Sorter (Light Table)'], 'cmd.viewNotes': ['슬라이드 노트', 'Notes Page'], 'cmd.viewMaster': ['슬라이드 마스터', 'Slide Master'],
  'cmd.rulers': ['눈금자', 'Rulers'], 'cmd.grid': ['격자', 'Grid'], 'cmd.guides': ['안내선', 'Guides'], 'cmd.snap': ['격자에 맞춤', 'Snap to Grid'], 'cmd.smartGuides': ['스마트 안내선', 'Smart Guides'],
  'cmd.addGuideV': ['세로 안내선 추가', 'Add Vertical Guide'], 'cmd.addGuideH': ['가로 안내선 추가', 'Add Horizontal Guide'], 'cmd.clearGuides': ['안내선 모두 지우기', 'Clear Guides'],
  'cmd.zoomIn': ['확대', 'Zoom In'], 'cmd.zoomOut': ['축소', 'Zoom Out'], 'cmd.zoomFit': ['창에 맞춤', 'Fit to Window'], 'cmd.zoom100': ['실제 크기', 'Actual Size'],
  'cmd.panelLeft': ['왼쪽 패널', 'Left Panel'], 'cmd.panelRight': ['오른쪽 패널', 'Right Panel'], 'cmd.panelBottom': ['아래쪽 패널', 'Bottom Panel'],
  'cmd.uiTheme': ['프로그램 테마', 'App Theme'], 'cmd.nextTheme': ['다음 테마', 'Next Theme'], 'cmd.language': ['언어', 'Language'],
  'cmd.newSlide': ['새 슬라이드', 'New Slide'], 'cmd.duplicateSlide': ['슬라이드 복제', 'Duplicate Slide'], 'cmd.deleteSlide': ['슬라이드 삭제', 'Delete Slide'],
  'cmd.textBox': ['텍스트 상자', 'Text Box'], 'cmd.shape': ['도형', 'Shape'], 'cmd.image': ['그림…', 'Picture…'], 'cmd.table': ['표…', 'Table…'], 'cmd.chart': ['차트', 'Chart'],
  'cmd.video': ['동영상…', 'Video…'], 'cmd.audio': ['오디오…', 'Audio…'], 'cmd.icon': ['아이콘…', 'Icon…'], 'cmd.line': ['선', 'Line'], 'cmd.arrow': ['화살표', 'Arrow'], 'cmd.doubleArrow': ['양쪽 화살표', 'Double Arrow'],
  'cmd.elbow': ['꺾인 연결선', 'Elbow Connector'], 'cmd.curved': ['곡선 연결선', 'Curved Connector'], 'cmd.pen': ['펜(자유형)', 'Pen (Freeform)'], 'cmd.polygon': ['다각형', 'Polygon'],
  'cmd.diagram': ['다이어그램 그래픽', 'Diagram Graphic'], 'cmd.symbol': ['기호…', 'Symbol…'], 'cmd.link': ['하이퍼링크…', 'Hyperlink…'], 'cmd.comment': ['메모', 'Memo'],
  'cmd.date': ['날짜 및 시간', 'Date & Time'], 'cmd.slideNumber': ['슬라이드 번호', 'Slide Number'], 'cmd.artText': ['아트 텍스트', 'Art Text'], 'cmd.equation': ['수식', 'Equation'],
  'cmd.bold': ['굵게', 'Bold'], 'cmd.italic': ['기울임꼴', 'Italic'], 'cmd.underline': ['밑줄', 'Underline'], 'cmd.strike': ['취소선', 'Strikethrough'],
  'cmd.sup': ['위 첨자', 'Superscript'], 'cmd.sub': ['아래 첨자', 'Subscript'], 'cmd.bigger': ['글꼴 크게', 'Bigger'], 'cmd.smaller': ['글꼴 작게', 'Smaller'],
  'cmd.alignTextL': ['왼쪽 맞춤', 'Align Left'], 'cmd.alignTextC': ['가운데 맞춤', 'Center'], 'cmd.alignTextR': ['오른쪽 맞춤', 'Align Right'], 'cmd.alignTextJ': ['양쪽 맞춤', 'Justify'], 'cmd.textTop': ['텍스트 위쪽 맞춤', 'Text Top'], 'cmd.textMiddle': ['텍스트 세로 가운데 맞춤', 'Text Middle'], 'cmd.textBottom': ['텍스트 아래쪽 맞춤', 'Text Bottom'],
  'cmd.bullets': ['글머리 기호', 'Bullets'], 'cmd.numbering': ['번호 매기기', 'Numbering'], 'cmd.indent': ['들여쓰기', 'Increase Indent'], 'cmd.outdent': ['내어쓰기', 'Decrease Indent'],
  'cmd.textColor': ['글자 색', 'Text Color'], 'cmd.highlight': ['형광펜', 'Highlight'], 'cmd.clearFormat': ['서식 지우기', 'Clear Formatting'],
  'cmd.font': ['글꼴', 'Font'], 'cmd.textAlign': ['텍스트 맞춤', 'Text Alignment'],
  'cmd.front': ['맨 앞으로 가져오기', 'Bring to Front'], 'cmd.forward': ['앞으로 가져오기', 'Bring Forward'], 'cmd.backward': ['뒤로 보내기', 'Send Backward'], 'cmd.back': ['맨 뒤로 보내기', 'Send to Back'],
  'cmd.align': ['맞춤', 'Align'], 'cmd.alignL': ['왼쪽 맞춤', 'Align Left'], 'cmd.alignC': ['가운데 맞춤', 'Align Center'], 'cmd.alignR': ['오른쪽 맞춤', 'Align Right'],
  'cmd.alignT': ['위쪽 맞춤', 'Align Top'], 'cmd.alignM': ['중간 맞춤', 'Align Middle'], 'cmd.alignB': ['아래쪽 맞춤', 'Align Bottom'],
  'cmd.distribute': ['배분', 'Distribute'], 'cmd.distH': ['가로 간격 동일하게', 'Distribute Horizontally'], 'cmd.distV': ['세로 간격 동일하게', 'Distribute Vertically'],
  'cmd.alignToSlide': ['슬라이드에 맞춤', 'Align to Slide'],
  'cmd.group': ['그룹', 'Group'], 'cmd.ungroup': ['그룹 해제', 'Ungroup'], 'cmd.regroup': ['다시 그룹', 'Regroup'],
  'cmd.setDefaultShape': ['기본 도형으로 설정', 'Set as Default Shape'], 'cmd.setDefaultText': ['기본 텍스트 상자로 설정', 'Set as Default Text Box'], 'cmd.setDefaultLine': ['기본 선으로 설정', 'Set as Default Line'],
  'msg.defaultSet': ['이 문서에서 새로 넣는 개체가 이 서식으로 시작합니다', 'New objects in this document start with this look'],
  'cmd.commandSearch': ['명령 검색', 'Search Commands'], 'cmd.designPane': ['디자인 창', 'Design Pane'], 'guide.centre': ['가운데', 'Centre'], 'mg.text': ['텍스트', 'Text'], 'mg.shapesLines': ['도형·선', 'Shapes & Lines'], 'mg.pictures': ['그림', 'Pictures'], 'mg.media': ['미디어', 'Media'], 'mg.links': ['링크·동작', 'Links & Actions'], 'mg.math': ['수식·기호', 'Equations & Symbols'], 'mg.objects': ['개체·추가 기능', 'Objects & Add-ins'], 'mg.paragraph': ['단락', 'Paragraph'], 'mg.copyFormat': ['서식 복사', 'Copy Formatting'], 'dp.more': ['디자인 도구', 'Design Tools'], 'cmds.title': ['명령 검색', 'Search commands'], 'cmds.placeholder': ['명령 검색', 'Search commands'],
  'cmds.hint': ['하려는 일을 입력하십시오 (예: 그룹, 전환, 표)', 'Type what you want to do (e.g. group, transition, table)'], 'cmds.none': ['맞는 명령이 없습니다', 'No matching command'], 'msg.groupSameLevel': ['같은 그룹 안의 개체끼리, 또는 슬라이드의 개체끼리만 그룹으로 묶을 수 있습니다', 'Only objects on the same level (on the slide, or in the same group) can be grouped'], 'cmd.rotateR': ['오른쪽으로 90° 회전', 'Rotate Right 90°'], 'cmd.rotateL': ['왼쪽으로 90° 회전', 'Rotate Left 90°'],
  'cmd.flipH': ['좌우 대칭', 'Flip Horizontal'], 'cmd.flipV': ['상하 대칭', 'Flip Vertical'], 'cmd.lock': ['잠금', 'Lock'], 'cmd.unlock': ['잠금 해제', 'Unlock'], 'cmd.hideEl': ['개체 숨기기', 'Hide Object'], 'cmd.showAll': ['숨긴 개체 모두 표시', 'Show All Objects'],
  'cmd.crop': ['자르기', 'Crop'], 'cmd.resetImage': ['그림 원래대로', 'Reset Picture'], 'cmd.replaceImage': ['그림 바꾸기…', 'Replace Picture…'], 'cmd.maskShape': ['도형으로 자르기', 'Crop to Shape'],
  'cmd.hideSlide': ['슬라이드 숨기기', 'Hide Slide'], 'cmd.showSlide': ['슬라이드 표시', 'Show Slide'], 'cmd.layout': ['레이아웃', 'Layout'], 'cmd.resetSlide': ['슬라이드 원래대로', 'Reset Slide'],
  'cmd.background': ['배경 서식…', 'Format Background…'], 'cmd.transition': ['전환', 'Transition'], 'cmd.addSection': ['구역 추가', 'Add Section'], 'cmd.renameSection': ['구역 이름 바꾸기', 'Rename Section'], 'cmd.removeSection': ['구역 제거', 'Remove Section'],
  'cmd.moveUp': ['위로 이동', 'Move Up'], 'cmd.moveDown': ['아래로 이동', 'Move Down'], 'cmd.slideSize': ['슬라이드 크기…', 'Slide Size…'], 'cmd.deckTheme': ['디자인 테마', 'Design Theme'],
  'cmd.editMaster': ['마스터 편집', 'Edit Master'], 'cmd.closeMaster': ['마스터 보기 닫기', 'Close Master View'], 'cmd.hideMasterOnSlide': ['마스터 그래픽 숨기기', 'Hide Master Graphics'],
  'cmd.addAnim': ['애니메이션 추가', 'Add Animation'], 'cmd.previewAnim': ['미리 보기', 'Preview'], 'cmd.removeAnims': ['이 슬라이드 애니메이션 모두 제거', 'Remove All Animations on Slide'],
  'cmd.applyTransAll': ['모든 슬라이드에 적용', 'Apply to All Slides'],
  'cmd.playStart': ['처음부터', 'From Beginning'], 'cmd.playCurrent': ['현재 슬라이드부터', 'From Current Slide'], 'cmd.presenterView': ['발표자 보기', 'Presenter View'],
  'cmd.rehearse': ['예행 연습', 'Rehearse Timings'], 'cmd.setupShow': ['쇼 설정…', 'Set Up Show…'], 'cmd.clearTimings': ['예행 연습 시간 지우기', 'Clear Timings'],
  'cmd.aiGenerate': ['AI로 프레젠테이션 만들기…', 'Generate Presentation with AI…'], 'cmd.aiRewrite': ['선택 텍스트 다시 쓰기', 'Rewrite Selection'], 'cmd.aiShorten': ['짧게 줄이기', 'Shorten'],
  'cmd.aiExpand': ['자세히 늘리기', 'Expand'], 'cmd.aiFix': ['맞춤법·문법 고치기', 'Fix Spelling & Grammar'], 'cmd.aiTranslate': ['번역', 'Translate'], 'cmd.aiToKo': ['한국어로', 'To Korean'], 'cmd.aiToEn': ['영어로', 'To English'],
  'cmd.aiNotes': ['이 슬라이드 발표자 노트 쓰기', 'Write Speaker Notes for Slide'], 'cmd.aiNotesAll': ['모든 슬라이드 발표자 노트 쓰기', 'Write Speaker Notes for All Slides'],
  'cmd.aiSummary': ['프레젠테이션 요약', 'Summarize Presentation'], 'cmd.aiTitles': ['제목 아이디어', 'Title Ideas'], 'cmd.aiChat': ['AI 대화', 'AI Chat'], 'cmd.aiSettings': ['AI 설정…', 'AI Settings…'],
  'cmd.aiImagePrompt': ['슬라이드 디자인 제안', 'Suggest Slide Design'], 'cmd.aiQuiz': ['퀴즈 슬라이드 만들기', 'Make a Quiz Slide'],
  'cmd.guide': ['사용 설명서', "User's Guide"], 'cmd.tutorial': ['튜토리얼 문서', 'Tutorial Document'], 'cmd.shortcuts': ['단축키', 'Keyboard Shortcuts'], 'cmd.samples': ['예제 프레젠테이션', 'Sample Presentations'],
  'cmd.templates': ['템플릿', 'Templates'], 'cmd.about': ['MySpeechMaster 정보', 'About MySpeechMaster'], 'cmd.checkDoc': ['문서 검사', 'Check Document'], 'cmd.dbSettings': ['DB 설정…', 'Database Settings…'],

  // panels
  'panel.slides': ['슬라이드', 'Slides'], 'panel.tab.slides': ['슬라이드', 'Slides'], 'panel.tab.outline': ['개요', 'Outline'], 'panel.inspector': ['서식', 'Inspector'],
  'insp.format': ['서식', 'Format'], 'insp.animate': ['애니메이션', 'Animate'], 'insp.slide': ['슬라이드', 'Slide'], 'insp.document': ['문서', 'Document'],
  'bottom.notes': ['발표자 노트', 'Speaker Notes'], 'bottom.comments': ['메모 목록', 'Memo List'], 'bottom.checker': ['검사', 'Checker'],
  'notes.placeholder': ['발표자 노트를 입력하십시오', 'Click to add speaker notes'],
  'panel.fold': ['패널 접기', 'Collapse Panel'], 'panel.unfold': ['패널 펼치기', 'Expand Panel'],

  // status
  'st.slide': ['슬라이드 {n} / {total}', 'Slide {n} of {total}'], 'st.master': ['슬라이드 마스터', 'Slide Master'], 'st.sel': ['{n}개 선택', '{n} selected'], 'st.noSel': ['선택 없음', 'No selection'],
  'st.saved': ['저장됨', 'Saved'], 'st.unsaved': ['저장 안 됨', 'Not saved'], 'st.autosaved': ['자동 저장 {time}', 'Autosaved {time}'],
  'st.file': ['파일', 'File'], 'st.db': ['DB', 'Database'], 'st.local': ['새 문서', 'New document'],
  'st.aiOk': ['AI 연결됨', 'AI connected'], 'st.aiBad': ['AI 연결 안 됨', 'AI offline'], 'st.aiUnknown': ['AI', 'AI'],

  // inspector
  'i.noSelection': ['개체를 선택하면 여기에서 서식을 바꿀 수 있습니다.', 'Select an object to format it here.'],
  'i.style': ['스타일', 'Style'], 'i.fill': ['채우기', 'Fill'], 'i.line': ['선', 'Line'], 'i.text': ['텍스트', 'Text'], 'i.arrange': ['정렬·배치', 'Arrange'], 'i.effects': ['효과', 'Effects'],
  'i.none': ['없음', 'None'], 'i.solid': ['단색', 'Solid'], 'i.gradient': ['그라데이션', 'Gradient'], 'i.picture': ['그림', 'Picture'],
  'i.color': ['색', 'Color'], 'i.color2': ['색 2', 'Color 2'], 'i.angle': ['각도', 'Angle'], 'i.radial': ['원형', 'Radial'], 'i.linear': ['선형', 'Linear'],
  'i.width': ['두께', 'Width'], 'i.dash': ['대시', 'Dash'], 'i.head': ['시작 화살표', 'Start Arrow'], 'i.tail': ['끝 화살표', 'End Arrow'],
  'i.opacity': ['불투명도', 'Opacity'], 'i.shadow': ['그림자', 'Shadow'], 'i.reflection': ['반사', 'Reflection'], 'i.blur': ['흐림', 'Blur'], 'i.offset': ['거리', 'Offset'],
  'i.font': ['글꼴', 'Font'], 'i.size': ['크기', 'Size'], 'i.spacing': ['줄 간격', 'Line Spacing'], 'i.before': ['단락 앞', 'Before'], 'i.after': ['단락 뒤', 'After'],
  'i.autofit': ['자동 맞춤', 'Autofit'], 'i.autofitNone': ['안 함', 'Off'], 'i.autofitShrink': ['넘치면 글자 줄이기', 'Shrink text'], 'i.autofitResize': ['도형 크기 맞추기', 'Resize shape'],
  'i.columns': ['단', 'Columns'], 'i.inset': ['여백', 'Insets'], 'i.vAlign': ['세로 맞춤', 'Vertical'], 'i.wrap': ['자동 줄 바꿈', 'Wrap text'],
  'i.position': ['위치', 'Position'], 'i.sizeWH': ['크기', 'Size'], 'i.rotation': ['회전', 'Rotation'], 'i.keepRatio': ['비율 유지', 'Keep ratio'],
  'i.name': ['이름', 'Name'], 'i.shape': ['도형', 'Shape'], 'i.changeShape': ['도형 바꾸기', 'Change Shape'],
  'i.cornerRadius': ['모서리', 'Corner'], 'i.filters': ['그림 조정', 'Adjust'], 'i.brightness': ['밝기', 'Brightness'], 'i.contrast': ['대비', 'Contrast'], 'i.saturation': ['채도', 'Saturation'],
  'i.grayscale': ['흑백', 'Grayscale'], 'i.sepia': ['세피아', 'Sepia'], 'i.hue': ['색조', 'Hue'],
  'i.table': ['표', 'Table'], 'i.header': ['머리글 행', 'Header row'], 'i.banded': ['줄무늬 행', 'Banded rows'], 'i.firstCol': ['첫째 열', 'First column'],
  'i.addRowAbove': ['위에 행 삽입', 'Row Above'], 'i.addRowBelow': ['아래에 행 삽입', 'Row Below'], 'i.addColLeft': ['왼쪽에 열 삽입', 'Column Left'], 'i.addColRight': ['오른쪽에 열 삽입', 'Column Right'],
  'i.delRow': ['행 삭제', 'Delete Row'], 'i.delCol': ['열 삭제', 'Delete Column'], 'i.merge': ['셀 병합', 'Merge Cells'], 'i.split': ['셀 분할', 'Split Cells'], 'i.cellFill': ['셀 채우기', 'Cell Fill'], 'i.border': ['테두리', 'Borders'],
  'i.chart': ['차트', 'Chart'], 'i.chartKind': ['종류', 'Type'], 'i.editData': ['데이터 편집…', 'Edit Data…'], 'i.legend': ['범례', 'Legend'], 'i.labels': ['값 표시', 'Value labels'], 'i.stacked': ['누적', 'Stacked'], 'i.gridlines': ['눈금선', 'Gridlines'], 'i.chartTitle': ['차트 제목', 'Chart title'],
  'i.media': ['미디어', 'Media'], 'i.autoplay': ['자동 재생', 'Play automatically'], 'i.loop': ['반복', 'Loop'], 'i.muted': ['음소거', 'Mute'],
  'i.link': ['링크', 'Link'], 'i.linkNone': ['없음', 'None'], 'i.linkUrl': ['웹 주소', 'Web address'], 'i.linkSlide': ['슬라이드', 'Slide'],
  'i.layout': ['레이아웃', 'Layout'], 'i.background': ['배경', 'Background'], 'i.useMasterBg': ['테마 배경 사용', 'Use theme background'], 'i.applyAll': ['모두 적용', 'Apply to All'],
  'i.transition': ['전환', 'Transition'], 'i.effect': ['효과', 'Effect'], 'i.duration': ['시간', 'Duration'], 'i.direction': ['방향', 'Direction'], 'i.delay': ['지연', 'Delay'],
  'i.advance': ['다음 슬라이드로', 'Advance'], 'i.onClick': ['클릭할 때', 'On click'], 'i.advAfter': ['다음 시간 후', 'After'],
  'i.hiddenSlide': ['슬라이드 숨기기', 'Hide slide'], 'i.hideMaster': ['마스터 그래픽 숨기기', 'Hide master graphics'],
  'i.theme': ['디자인 테마', 'Design Theme'], 'i.themeColors': ['테마 색', 'Theme Colors'], 'i.themeFonts': ['테마 글꼴', 'Theme Fonts'], 'i.heading': ['제목', 'Heading'], 'i.body': ['본문', 'Body'],
  'i.slideSize': ['슬라이드 크기', 'Slide Size'], 'i.docInfo': ['문서 정보', 'Document Info'], 'i.title': ['제목', 'Title'], 'i.author': ['작성자', 'Author'], 'i.stats': ['통계', 'Statistics'],
  'i.showSettings': ['쇼 설정', 'Show Settings'], 'i.loopShow': ['끝나면 처음부터 반복', 'Loop until Esc'], 'i.kiosk': ['키오스크(자동 진행만)', 'Kiosk (self-running)'],
  'i.anims': ['애니메이션(빌드)', 'Animations (Builds)'], 'i.noAnims': ['선택한 개체에 애니메이션을 추가하십시오.', 'Select an object and add an animation.'],
  'i.entrance': ['나타내기', 'Entrance'], 'i.emphasis': ['강조', 'Emphasis'], 'i.exit': ['끝내기', 'Exit'], 'i.path': ['이동 경로', 'Motion Path'],
  'i.start': ['시작', 'Start'], 'i.startClick': ['클릭할 때', 'On Click'], 'i.startWith': ['이전 효과와 함께', 'With Previous'], 'i.startAfter': ['이전 효과 다음에', 'After Previous'],
  'i.byParagraph': ['단락별로', 'By paragraph'], 'i.repeat': ['반복', 'Repeat'], 'i.order': ['순서', 'Order'], 'i.remove': ['제거', 'Remove'],
  'i.shapeStyles': ['빠른 스타일', 'Quick Styles'], 'i.textStyles': ['텍스트 스타일', 'Text Styles'],
  'dir.left': ['왼쪽', 'Left'], 'dir.right': ['오른쪽', 'Right'], 'dir.up': ['위', 'Up'], 'dir.down': ['아래', 'Down'], 'dir.in': ['안쪽', 'In'], 'dir.out': ['바깥쪽', 'Out'],
  'dash.solid': ['실선', 'Solid'], 'dash.dash': ['파선', 'Dash'], 'dash.dot': ['점선', 'Dot'], 'dash.dashDot': ['일점 쇄선', 'Dash Dot'], 'dash.longDash': ['긴 파선', 'Long Dash'],
  'arrow.none': ['없음', 'None'], 'arrow.arrow': ['화살표', 'Arrow'], 'arrow.triangle': ['삼각형', 'Triangle'], 'arrow.stealth': ['스텔스', 'Stealth'], 'arrow.oval': ['원', 'Oval'], 'arrow.diamond': ['다이아몬드', 'Diamond'],
  'legend.bottom': ['아래', 'Bottom'], 'legend.right': ['오른쪽', 'Right'], 'legend.top': ['위', 'Top'], 'legend.none': ['없음', 'None'],

  // dialogs common
  'btn.ok': ['확인', 'OK'], 'btn.cancel': ['취소', 'Cancel'], 'btn.close': ['닫기', 'Close'], 'btn.apply': ['적용', 'Apply'], 'btn.yes': ['예', 'Yes'], 'btn.no': ['아니요', 'No'],
  'btn.save': ['저장', 'Save'], 'btn.dontSave': ['저장 안 함', "Don't Save"], 'btn.insert': ['삽입', 'Insert'], 'btn.open': ['열기', 'Open'], 'btn.delete': ['삭제', 'Delete'], 'btn.create': ['만들기', 'Create'],
  'btn.stop': ['중지', 'Stop'], 'btn.retry': ['다시 시도', 'Retry'], 'btn.export': ['내보내기', 'Export'], 'btn.print': ['인쇄', 'Print'], 'btn.test': ['연결 테스트', 'Test Connection'], 'btn.reset': ['초기화', 'Reset'],
  'btn.send': ['보내기', 'Send'], 'btn.find': ['찾기', 'Find'], 'btn.next': ['다음', 'Next'], 'btn.prev': ['이전', 'Previous'], 'btn.replace': ['바꾸기', 'Replace'], 'btn.replaceAll': ['모두 바꾸기', 'Replace All'],
  'btn.browse': ['찾아보기…', 'Browse…'], 'btn.refresh': ['새로 고침', 'Refresh'], 'btn.overwrite': ['덮어쓰기', 'Overwrite'], 'btn.saveCopy': ['사본으로 저장', 'Save as Copy'], 'btn.start': ['시작', 'Start'],
  'btn.skip': ['건너뛰기', 'Skip'], 'btn.done': ['완료', 'Done'], 'btn.useText': ['적용', 'Use'], 'btn.insertSlide': ['슬라이드로 추가', 'Add as Slide'], 'btn.copyText': ['복사', 'Copy'], 'btn.toNotes': ['노트에 넣기', 'Put in Notes'],

  'dlg.unsavedTitle': ['저장하지 않은 변경 내용', 'Unsaved Changes'], 'dlg.unsavedMsg': ['"{name}"의 변경 내용을 저장하시겠습니까?', 'Save changes to "{name}"?'],
  'dlg.errorTitle': ['오류', 'Error'], 'dlg.confirmTitle': ['확인', 'Confirm'], 'dlg.infoTitle': ['알림', 'Information'],
  'dlg.deleteSlides': ['선택한 슬라이드 {n}개를 삭제하시겠습니까?', 'Delete {n} selected slide(s)?'],
  'dlg.tableTitle': ['표 삽입', 'Insert Table'], 'dlg.rows': ['행', 'Rows'], 'dlg.cols': ['열', 'Columns'],
  'dlg.linkTitle': ['하이퍼링크', 'Hyperlink'], 'dlg.linkText': ['표시할 텍스트', 'Text to display'], 'dlg.linkTarget': ['연결 대상', 'Link to'], 'dlg.removeLink': ['링크 제거', 'Remove Link'],
  'dlg.sizeTitle': ['슬라이드 크기', 'Slide Size'], 'dlg.sizePreset': ['크기', 'Size'], 'dlg.width': ['너비', 'Width'], 'dlg.height': ['높이', 'Height'], 'dlg.scaleMode': ['내용', 'Content'], 'dlg.scale': ['크기 조정', 'Scale'], 'dlg.fitMode': ['맞춤(비율 유지)', 'Ensure fit'],
  'dlg.chartData': ['차트 데이터', 'Chart Data'], 'dlg.chartHint': ['첫 행은 계열 이름, 첫 열은 항목입니다. 탭이나 쉼표로 구분된 표를 붙여넣을 수 있습니다.', 'First row: series names; first column: categories. Paste tab- or comma-separated tables.'],
  'dlg.addRow': ['행 추가', 'Add Row'], 'dlg.addCol': ['계열 추가', 'Add Series'], 'dlg.delRow': ['마지막 행 삭제', 'Delete Last Row'], 'dlg.delCol': ['마지막 계열 삭제', 'Delete Last Series'],
  'dlg.findTitle': ['찾기 및 바꾸기', 'Find & Replace'], 'dlg.findWhat': ['찾을 내용', 'Find what'], 'dlg.replaceWith': ['바꿀 내용', 'Replace with'], 'dlg.matchCase': ['대/소문자 구분', 'Match case'], 'dlg.wholeWord': ['단어 단위로', 'Whole words'],
  'dlg.inNotes': ['노트 포함', 'Include notes'], 'dlg.found': ['{n}개 찾음', '{n} found'], 'dlg.replaced': ['{n}개 바꿈', '{n} replaced'], 'dlg.notFound': ['찾을 수 없습니다.', 'Not found.'],
  'dlg.iconTitle': ['아이콘 삽입', 'Insert Icon'], 'dlg.shapeTitle': ['도형', 'Shapes'], 'dlg.symbolTitle': ['기호 삽입', 'Insert Symbol'], 'dlg.search': ['검색', 'Search'],
  'dlg.smartTitle': ['다이어그램 그래픽 삽입', 'Insert Diagram Graphic'], 'dlg.smartItems': ['항목(한 줄에 하나)', 'Items (one per line)'],
  'dlg.bgTitle': ['배경 서식', 'Format Background'], 'dlg.propsTitle': ['문서 속성', 'Properties'], 'dlg.recoverTitle': ['문서 복구', 'Recover Documents'], 'dlg.recoverEmpty': ['복구할 문서가 없습니다.', 'Nothing to recover.'],
  'dlg.recoverFound': ['저장하지 않고 닫힌 문서가 있습니다. 복구하시겠습니까?', 'Documents were closed without saving. Recover them?'],
  'dlg.setupTitle': ['쇼 설정', 'Set Up Show'], 'dlg.display': ['발표 화면', 'Show on'], 'dlg.presenterOn': ['발표자 보기 사용', 'Use Presenter View'], 'dlg.presenterDisplay': ['발표자 화면', 'Presenter view on'],
  'dlg.primary': ['주 모니터', 'Primary'], 'dlg.auto': ['자동', 'Automatic'],
  'dlg.symbols': ['기호', 'Symbols'], 'dlg.dateFormat': ['형식', 'Format'],
  'dlg.exportTitle': ['내보내기', 'Export'], 'dlg.range': ['범위', 'Range'], 'dlg.rangeAll': ['모든 슬라이드', 'All slides'], 'dlg.rangeCurrent': ['현재 슬라이드', 'Current slide'], 'dlg.rangeCustom': ['슬라이드 지정', 'Slides'],
  'dlg.includeHidden': ['숨긴 슬라이드 포함', 'Include hidden slides'], 'dlg.scaleFactor': ['배율', 'Scale'], 'dlg.quality': ['품질', 'Quality'], 'dlg.secondsPerSlide': ['슬라이드당 초', 'Seconds per slide'], 'dlg.fps': ['초당 프레임', 'Frames per second'],
  'dlg.exporting': ['내보내는 중…', 'Exporting…'], 'dlg.exported': ['내보냈습니다: {path}', 'Exported: {path}'], 'dlg.saving': ['저장 중…', 'Saving…'], 'dlg.opening': ['여는 중…', 'Opening…'], 'dlg.rendering': ['슬라이드 {n}/{total} 그리는 중', 'Rendering slide {n}/{total}'],
  'dlg.welcomeTitle': ['MySpeechMaster에 오신 것을 환영합니다', 'Welcome to MySpeechMaster'], 'dlg.welcomeMsg': ['처음이신가요? 5분 튜토리얼로 기본 기능을 익혀 보세요.', 'New here? Learn the basics in a 5-minute tutorial.'], 'dlg.dontShow': ['다시 표시 안 함', "Don't show again"],

  // print
  'pr.title': ['인쇄', 'Print'], 'pr.printer': ['프린터', 'Printer'], 'pr.copies': ['매수', 'Copies'], 'pr.what': ['인쇄 대상', 'Print what'], 'pr.slides': ['전체 페이지 슬라이드', 'Full Page Slides'],
  'pr.notes': ['슬라이드 노트', 'Notes Pages'], 'pr.outline': ['개요', 'Outline'], 'pr.handouts': ['유인물 ({n}슬라이드)', 'Handouts ({n} slides)'], 'pr.orientation': ['방향', 'Orientation'],
  'pr.portrait': ['세로', 'Portrait'], 'pr.landscape': ['가로', 'Landscape'], 'pr.paper': ['용지', 'Paper'], 'pr.color': ['색', 'Color'], 'pr.colorColor': ['컬러', 'Color'], 'pr.colorGray': ['회색조', 'Grayscale'],
  'pr.frame': ['슬라이드 테두리', 'Frame slides'], 'pr.header': ['머리글·바닥글(날짜·번호)', 'Header & footer (date, page)'], 'pr.page': ['{n} / {total} 페이지', 'Page {n} of {total}'],
  'pr.toPdf': ['PDF로 저장', 'Save as PDF'], 'pr.systemDialog': ['시스템 인쇄 대화 상자', 'System Print Dialog'], 'pr.default': ['기본 프린터', 'Default printer'], 'pr.done': ['인쇄를 보냈습니다.', 'Sent to the printer.'],

  // settings
  'set.title': ['설정', 'Settings'], 'set.general': ['일반', 'General'], 'set.theme': ['테마', 'Theme'], 'set.editing': ['편집', 'Editing'], 'set.show': ['슬라이드 쇼', 'Slide Show'],
  'set.ai': ['AI', 'AI'], 'set.db': ['데이터베이스', 'Database'], 'set.language': ['언어', 'Language'], 'set.startScreen': ['시작할 때 시작 화면 보이기', 'Show the start screen at startup'],
  'set.startBg': ['시작 화면 배경 움직임', 'Animated start screen background'], 'set.autosave': ['자동 복구 정보 저장 간격', 'AutoRecover interval'], 'set.minutes': ['분', 'min'], 'set.seconds': ['초', 's'],
  'set.author': ['작성자 이름', 'Author name'], 'set.recent': ['최근 파일 기록', 'Recent files'], 'set.clearRecent': ['최근 기록 지우기', 'Clear history'], 'set.resetAll': ['모든 설정 초기화', 'Reset All Settings'],
  'set.darkThemes': ['어두운 테마', 'Dark themes'], 'set.lightThemes': ['밝은 테마', 'Light themes'],
  'set.gridSize': ['격자 간격', 'Grid spacing'], 'ruler.unit': ['눈금자 단위', 'Ruler units'], 'ruler.origin': ['눈금자 0점', 'Ruler origin'], 'ruler.topLeft': ['왼쪽 위', 'Top left'], 'ruler.center': ['가운데', 'Centre'], 'ruler.px': ['픽셀', 'Pixels'], 'ruler.cm': ['센티미터', 'Centimetres'], 'ruler.in': ['인치', 'Inches'], 'ruler.pt': ['포인트', 'Points'], 'set.snap': ['격자에 맞춤', 'Snap to grid'], 'set.smartGuides': ['스마트 안내선 표시', 'Show smart guides'], 'set.nudge': ['방향키 이동 거리', 'Arrow key nudge'],
  'set.defaultFont': ['기본 글꼴', 'Default font'], 'set.defaultSize': ['새 문서 슬라이드 크기', 'New document size'], 'set.defaultTheme': ['새 문서 디자인 테마', 'New document theme'], 'set.spell': ['맞춤법 검사(밑줄)', 'Spell check (underline)'],
  'set.showPresenter': ['발표자 보기 사용', 'Use Presenter View'], 'set.laserColor': ['레이저 포인터 색', 'Laser pointer color'], 'set.penColor': ['펜 색', 'Pen color'], 'set.endBlack': ['끝에 검은 화면 표시', 'End with black slide'],
  'set.showCursor': ['마우스 포인터 자동 숨김', 'Auto-hide pointer'],
  'set.aiProvider': ['AI 연결', 'AI provider'], 'set.aiLocalAi': ['로컬 AI 서버(기본)', 'Local AI server (default)'], 'set.aiOpenAI': ['OpenAI 호환 서버', 'OpenAI-compatible server'], 'set.aiClaude': ['Claude(Anthropic)', 'Claude (Anthropic)'],
  'set.aiUrl': ['서버 주소', 'Server URL'], 'set.aiKey': ['API 키', 'API key'], 'set.aiModel': ['모델', 'Model'], 'set.aiTemp': ['창의성(temperature)', 'Creativity (temperature)'], 'set.aiLoadModels': ['모델 목록', 'List Models'],
  'set.aiHint': ['로컬 AI 서버가 설치되어 있으면 키 없이 바로 쓸 수 있습니다(서버에 llama3.2 같은 모델을 설치). 키는 이 컴퓨터에만 저장됩니다.', 'With a local AI server installed it works without a key (install a model such as llama3.2 in the server). Keys are stored only on this computer.'],
  'set.aiOk': ['연결되었습니다: {info}', 'Connected: {info}'],
  'set.dbKind': ['DB 종류', 'Database'], 'set.dbHost': ['호스트', 'Host'], 'set.dbPort': ['포트', 'Port'], 'set.dbName': ['DB 이름', 'Database name'], 'set.dbUser': ['사용자', 'User'], 'set.dbPassword': ['암호', 'Password'],
  'set.dbFile': ['SQLite 파일', 'SQLite file'], 'set.dbFileDefault': ['기본 위치(문서/MySpeechMaster/library.db)', 'Default (Documents/MySpeechMaster/library.db)'], 'set.dbCreate': ['DB 만들기', 'Create Database'],
  'set.dbOwner': ['공유에 쓸 내 이름', 'My name for sharing'], 'set.dbHint': ['라이브러리는 프레젠테이션을 DB에 저장합니다. 같은 서버 DB를 쓰는 사람끼리 공유한 문서를 함께 열고 편집할 수 있습니다.', 'The library stores presentations in a database. People who use the same server database can open and edit what is shared.'],
  'set.dbWebOnly': ['웹 버전은 브라우저 안 저장소(IndexedDB)를 씁니다. 서버 DB 연결은 데스크톱 앱에서 할 수 있습니다.', 'The web version stores the library in the browser (IndexedDB). Server databases are available in the desktop app.'],
  'set.dbOk': ['연결되었습니다: {info}', 'Connected: {info}'],

  // library / sharing
  'lib.title': ['라이브러리', 'Library'], 'lib.mine': ['내 문서', 'My Presentations'], 'lib.shared': ['공유된 문서', 'Shared with Me'], 'lib.all': ['전체', 'All'],
  'lib.empty': ['라이브러리에 저장된 프레젠테이션이 없습니다.', 'No presentations in the library yet.'], 'lib.slides': ['슬라이드 {n}장', '{n} slides'], 'lib.by': ['{owner}', '{owner}'],
  'lib.private': ['비공개', 'Private'], 'lib.sharedRead': ['공유(보기)', 'Shared (view)'], 'lib.sharedEdit': ['공유(편집)', 'Shared (edit)'], 'lib.sharing': ['공유 범위', 'Sharing'],
  'lib.saved': ['라이브러리에 저장했습니다.', 'Saved to the library.'], 'lib.conflict': ['다른 사람이 그 사이에 이 문서를 저장했습니다(수정 {rev}). 덮어쓰시겠습니까, 사본으로 저장하시겠습니까?', 'Someone saved this presentation meanwhile (revision {rev}). Overwrite it or save a copy?'],
  'lib.readOnly': ['이 문서는 보기만 공유되어 있어 사본으로 저장합니다.', 'This presentation is shared view-only, so a copy is saved.'], 'lib.deleteConfirm': ['"{name}"을(를) 라이브러리에서 삭제하시겠습니까?', 'Delete "{name}" from the library?'],
  'lib.where': ['저장 위치', 'Location'], 'lib.updated': ['수정', 'Updated'], 'lib.copySuffix': [' (사본)', ' (copy)'],

  // AI
  'ai.title': ['AI 도우미', 'AI Assistant'], 'ai.placeholder': ['무엇이든 물어보세요. 예: "이 슬라이드를 3줄로 요약해 줘"', 'Ask anything, e.g. "Summarize this slide in 3 bullets"'],
  'ai.genTitle': ['AI로 프레젠테이션 만들기', 'Generate a Presentation with AI'], 'ai.topic': ['주제', 'Topic'], 'ai.audience': ['청중', 'Audience'], 'ai.slideCount': ['슬라이드 수', 'Slides'],
  'ai.tone': ['어조', 'Tone'], 'ai.lang': ['언어', 'Language'], 'ai.withNotes': ['발표자 노트 포함', 'Include speaker notes'], 'ai.generating': ['AI가 작성 중…', 'AI is writing…'],
  'ai.toneProfessional': ['전문적', 'Professional'], 'ai.toneFriendly': ['친근한', 'Friendly'], 'ai.toneInspiring': ['영감을 주는', 'Inspiring'], 'ai.toneAcademic': ['학술적', 'Academic'],
  'ai.noSelection': ['텍스트가 있는 개체를 먼저 선택하십시오.', 'Select an object with text first.'], 'ai.failed': ['AI 요청 실패: {msg}', 'AI request failed: {msg}'],
  'ai.notConnected': ['AI 서버에 연결할 수 없습니다. 설정 › AI 에서 로컬 AI 서버 주소와 모델을 확인하십시오.', 'Cannot reach the AI server. Check the local AI server URL and model in Settings › AI.'],
  'ai.badJson': ['AI 응답을 슬라이드로 바꾸지 못했습니다. 다시 시도해 보십시오.', 'Could not turn the AI answer into slides. Please try again.'],
  'ai.quick.rewrite': ['다시 쓰기', 'Rewrite'], 'ai.quick.shorten': ['줄이기', 'Shorten'], 'ai.quick.expand': ['늘리기', 'Expand'], 'ai.quick.fix': ['맞춤법', 'Fix'],
  'ai.quick.notes': ['노트 쓰기', 'Notes'], 'ai.quick.translate': ['번역', 'Translate'], 'ai.quick.summary': ['요약', 'Summary'], 'ai.quick.titles': ['제목 제안', 'Titles'],
  'ai.applied': ['적용했습니다.', 'Applied.'], 'ai.clear': ['대화 지우기', 'Clear Chat'],

  // start page
  'sp.showOnStart': ['시작할 때 이 화면 보이기', 'Show at startup'], 'sp.autoArrange': ['자동 정렬', 'Auto Arrange'],
  'sp.tip': ['팁', 'Tip'], 'sp.more': ['다른 팁', 'Next tip'], 'sp.start': ['시작하기', 'Get Started'], 'sp.recent': ['최근 파일', 'Recent Files'], 'sp.templates': ['템플릿', 'Templates'], 'sp.samples': ['예제', 'Samples'],
  'sp.features': ['기능', 'Features'], 'sp.noRecent': ['최근에 연 파일이 없습니다.', 'No recent files.'], 'sp.newBlank': ['빈 프레젠테이션', 'Blank Presentation'], 'sp.newBlankSub': ['16:9 기본 테마', '16:9, basic theme'],
  'sp.openSub': ['.spch, .pptx 파일', '.spch and .pptx files'], 'sp.librarySub': ['DB에 저장·공유된 문서', 'Stored and shared in a database'], 'sp.aiSub': ['주제만 주면 슬라이드 초안', 'Draft slides from a topic'],
  'sp.posterSub': ['가로·세로 포스터', 'Landscape or portrait'], 'sp.cardSub': ['연하장·초대장·감사 카드', 'Greetings, invitations, thanks'], 'sp.letterSub': ['편지·안내문·증명서', 'Letters, notices, certificates'],
  'sp.guideSub': ['기능 설명서 창', 'Feature guide window'], 'sp.tutorialSub': ['5분 따라 하기', '5-minute walkthrough'], 'sp.settingsSub': ['언어, 테마, AI, DB', 'Language, theme, AI, database'],
  'sp.newPoster': ['새 포스터', 'New Poster'], 'sp.newCard': ['새 카드', 'New Card'], 'sp.newLetter': ['새 편지·문서', 'New Letter / Document'],
  'cat.all': ['전체', 'All'], 'cat.business': ['비즈니스', 'Business'], 'cat.education': ['교육', 'Education'], 'cat.personal': ['개인', 'Personal'], 'cat.poster': ['포스터', 'Posters'], 'cat.card': ['카드', 'Cards'], 'cat.letter': ['편지·문서', 'Letters & Docs'], 'cat.event': ['행사', 'Events'], 'cat.creative': ['창작', 'Creative'],
  'feat.edit': ['슬라이드 편집', 'Slide Editing'], 'feat.editSub': ['텍스트·도형·그림·표·차트', 'Text, shapes, pictures, tables, charts'], 'feat.anim': ['애니메이션', 'Animations'], 'feat.animSub': ['빌드·전환·변형', 'Builds, transitions, Transform'],
  'feat.show': ['발표', 'Presenting'], 'feat.showSub': ['발표자 보기·레이저·펜', 'Presenter view, laser, pen'], 'feat.pptx': ['PPTX 호환', 'PPTX-Compatible'], 'feat.pptxSub': ['.pptx 열기·저장', 'Open and save .pptx'],
  'feat.export': ['내보내기', 'Export'], 'feat.exportSub': ['PDF·이미지·HTML·동영상', 'PDF, images, HTML, movie'], 'feat.print': ['인쇄', 'Print'], 'feat.printSub': ['슬라이드·노트·유인물', 'Slides, notes, handouts'],
  'feat.ai': ['AI 도우미', 'AI Assistant'], 'feat.aiSub': ['로컬 AI 서버·클라우드 AI', 'Local AI server, cloud AI'], 'feat.db': ['DB 저장·공유', 'Database Library'], 'feat.dbSub': ['SQLite·MySQL·MariaDB·PostgreSQL·MS-SQL', 'SQLite, MySQL, MariaDB, PostgreSQL, MS SQL'],
  'feat.master': ['슬라이드 마스터', 'Slide Master'], 'feat.masterSub': ['테마 40종·레이아웃', '40 themes, layouts'], 'feat.collab': ['메모·검사', 'Comments & Checks'], 'feat.collabSub': ['메모, 문서 검사', 'Comments, document checker'],

  // misc / messages
  'flt.allPres': ['모든 프레젠테이션 (PPTX, PPT, ODP, SPCH)', 'All presentations (PPTX, PPT, ODP, SPCH)'], 'flt.pptx': ['PPTX 프레젠테이션 (PPTX, PPSX, POTX, PPTM)', 'PPTX presentations (PPTX, PPSX, POTX, PPTM)'],
  'flt.ppt': ['PPT 97-2003 프레젠테이션 (PPT, PPS, POT)', 'PPT 97-2003 presentations (PPT, PPS, POT)'], 'flt.odp': ['OpenDocument 프레젠테이션 (ODP, OTP)', 'OpenDocument presentations (ODP, OTP)'],
  'flt.spch': ['MySpeechMaster 문서 (SPCH)', 'MySpeechMaster documents (SPCH)'], 'flt.all': ['모든 파일', 'All files'], 'flt.pptxPpt': ['PPTX / PPT 프레젠테이션', 'PPTX / PPT presentations'],
  'msg.openFailed': ['파일을 열 수 없습니다: {msg}', 'Could not open the file: {msg}'], 'msg.saveFailed': ['저장하지 못했습니다: {msg}', 'Could not save: {msg}'],
  'msg.saved': ['저장했습니다: {name}', 'Saved: {name}'], 'msg.copied': ['복사했습니다.', 'Copied.'], 'msg.nothingToPaste': ['붙여넣을 내용이 없습니다.', 'Nothing to paste.'],
  'msg.webSave': ['웹 버전은 파일을 내려받기로 저장합니다.', 'The web version saves by downloading the file.'], 'msg.imported': ['{n}개 슬라이드를 가져왔습니다.', 'Imported {n} slides.'],
  'msg.recovered': ['복구했습니다.', 'Recovered.'], 'msg.cantDeleteLast': ['마지막 슬라이드는 삭제할 수 없습니다.', 'The last slide cannot be deleted.'], 'msg.notDesktop': ['데스크톱 앱에서만 쓸 수 있습니다.', 'Available in the desktop app only.'],
  'msg.checkOk': ['문제가 없습니다.', 'No problems found.'], 'msg.checkEmptyTitle': ['슬라이드 {n}: 제목이 비어 있습니다.', 'Slide {n}: the title is empty.'], 'msg.checkOverflow': ['슬라이드 {n}: "{name}" 텍스트가 상자를 넘칩니다.', 'Slide {n}: text of "{name}" overflows its box.'],
  'msg.checkOffSlide': ['슬라이드 {n}: "{name}" 이(가) 슬라이드 밖에 있습니다.', 'Slide {n}: "{name}" is off the slide.'], 'msg.checkNoAlt': ['슬라이드 {n}: 그림에 대체 텍스트(이름)가 없습니다.', 'Slide {n}: a picture has no alt text (name).'],
  'msg.checkSmallFont': ['슬라이드 {n}: 글자 크기 {size}pt 는 발표에서 읽기 어렵습니다.', 'Slide {n}: {size}pt text is hard to read in a presentation.'], 'msg.checkTooMuch': ['슬라이드 {n}: 글이 많습니다({words}단어).', 'Slide {n}: a lot of text ({words} words).'],
  'msg.dropFiles': ['그림·동영상·오디오·프레젠테이션 파일을 놓으십시오', 'Drop pictures, video, audio or presentations'],
  'msg.commentPh': ['메모 입력…', 'Add a memo…'], 'msg.noComments': ['이 슬라이드에 메모가 없습니다.', 'No memos on this slide.'],
  'msg.newSection': ['새 구역', 'New Section'], 'msg.sectionName': ['구역 이름', 'Section name'], 'msg.defaultSection': ['기본 구역', 'Default Section'],
  'msg.presenterUnavailable': ['발표자 보기는 데스크톱 앱이나 팝업 허용이 필요합니다.', 'Presenter view needs the desktop app or allowed pop-ups.'],
  'msg.closeMaster': ['마스터 편집 중입니다. 모든 슬라이드에 보이는 장식을 고칩니다.', 'Editing the master: these graphics show on every slide.'],
  'about.title': ['프로그램 정보', 'About'], 'about.tagline': ['프레젠테이션 제작·발표 도구', 'Presentation design and delivery'],
  'about.description': ['슬라이드·포스터·카드·편지를 만들고 발표합니다. PPTX·PPT·ODP 파일 열기와 저장, 테마와 마스터, 도형·표·차트·다이어그램·수식·미디어, 애니메이션과 전환·변형, 발표자 보기와 녹화, 공동 작업과 검토, AI 도우미(Ollama), DB 저장·공유(SQLite·MySQL·MariaDB·PostgreSQL·MS-SQL).', 'Creates and presents slides, posters, cards and letters: PPTX, PPT and ODP files, themes and masters, shapes, tables, charts, diagrams, equations and media, animations, transitions and Transform, Presenter View and recording, co-authoring and review, an AI assistant (Ollama), and database storage and sharing (SQLite, MySQL, MariaDB, PostgreSQL, MS-SQL).'],
  'about.buildInfo': ['빌드 정보', 'Build information'], 'about.buildDate': ['빌드 날짜', 'Build date'], 'about.commit': ['커밋', 'Commit'], 'about.target': ['대상', 'Target'], 'about.profile': ['빌드 종류', 'Build profile'],
  'about.runtime': ['런타임', 'Runtime'], 'about.author': ['제작자', 'Author'], 'about.webBuild': ['웹 (브라우저) + WebAssembly 코어', 'Web (browser) + WebAssembly core'], 'about.copy': ['복사', 'Copy'], 'about.copied': ['정보를 복사했습니다', 'Copied'], 'about.done': ['완료', 'Done'], 'about.version': ['버전', 'Version'], 'about.engine': ['엔진', 'Engine'], 'about.platform': ['플랫폼', 'Platform'], 'about.license': ['© 2026 SHKWON. All rights reserved.', '© 2026 SHKWON. All rights reserved.'],

  // show
  'show.end': ['슬라이드 쇼가 끝났습니다. 클릭하면 나갑니다.', 'End of slide show. Click to exit.'], 'show.next': ['다음', 'Next'], 'show.prev': ['이전', 'Previous'], 'show.exit': ['쇼 마치기', 'End Show'],
  'show.pen': ['펜', 'Pen'], 'show.laser': ['레이저 포인터', 'Laser Pointer'], 'show.eraser': ['지우개', 'Eraser'], 'show.clearInk': ['잉크 모두 지우기', 'Erase All Ink'], 'show.black': ['검은 화면', 'Black Screen'], 'show.white': ['흰 화면', 'White Screen'],
  'show.goto': ['슬라이드로 이동', 'Go to Slide'], 'show.notes': ['노트', 'Notes'], 'show.nextSlide': ['다음 슬라이드', 'Next Slide'], 'show.elapsed': ['경과 시간', 'Elapsed'], 'show.clock': ['현재 시각', 'Clock'],
  'show.pause': ['일시 정지', 'Pause'], 'show.resume': ['다시 시작', 'Resume'], 'show.resetTimer': ['타이머 초기화', 'Reset Timer'], 'show.swap': ['화면 바꾸기', 'Swap Displays'], 'show.zoomNotes': ['노트 글자 크기', 'Notes Font Size'],
  'show.rehearseDone': ['예행 연습 시간 {time}. 각 슬라이드 시간을 저장할까요?', 'Rehearsal took {time}. Keep the slide timings?'], 'show.endOfShow': ['쇼의 끝', 'End of Show'],
  'show.keys': ['→/Space 다음 · ← 이전 · B/W 검은/흰 화면 · D 펜 · L 레이저 · E 지우기 · 숫자+Enter 이동 · Esc 끝', '→/Space next · ← previous · B/W black/white · D pen · L laser · E erase · number+Enter go to · Esc end'],

  // effects
  'fx.none': ['없음', 'None'], 'fx.fade': ['밝기 변화', 'Fade'], 'fx.fadeBlack': ['검정으로 밝기 변화', 'Fade Through Black'], 'fx.push': ['밀어내기', 'Push'], 'fx.wipe': ['닦아내기', 'Wipe'], 'fx.split': ['나누기', 'Split'],
  'fx.reveal': ['나타내기', 'Reveal'], 'fx.cover': ['덮기', 'Cover'], 'fx.uncover': ['벗기기', 'Uncover'], 'fx.zoom': ['확대/축소', 'Zoom'], 'fx.dissolve': ['디졸브', 'Dissolve'], 'fx.cube': ['큐브', 'Cube'],
  'fx.flip': ['뒤집기', 'Flip'], 'fx.doors': ['문', 'Doors'], 'fx.gallery': ['갤러리', 'Gallery'], 'fx.transform': ['변형', 'Transform'], 'fx.rotate': ['회전', 'Rotate'], 'fx.swap': ['교환', 'Swap'],
  'fx.blinds': ['블라인드', 'Blinds'], 'fx.checker': ['바둑판', 'Checkerboard'], 'fx.clock': ['시계', 'Clock'], 'fx.shape': ['원형', 'Circle'],
  'fx.appear': ['나타내기', 'Appear'], 'fx.fly': ['날아오기', 'Fly In'], 'fx.float': ['떠오르기', 'Float'], 'fx.grow': ['커지기', 'Grow'], 'fx.bounce': ['바운드', 'Bounce'], 'fx.spin': ['회전', 'Spin'],
  'fx.blur': ['흐리게', 'Blur'], 'fx.drop': ['떨어지기', 'Drop'], 'fx.pop': ['튀어나오기', 'Pop'], 'fx.rise': ['올라오기', 'Rise Up'], 'fx.typewriter': ['타자기', 'Typewriter'],
  'fx.pulse': ['펄스', 'Pulse'], 'fx.teeter': ['흔들기', 'Teeter'], 'fx.color': ['색 바꾸기', 'Color Change'], 'fx.transparency': ['투명', 'Transparency'], 'fx.flash': ['깜박이기', 'Flash'], 'fx.wave': ['물결', 'Wave'],
  'fx.jiggle': ['떨기', 'Jiggle'], 'fx.bold': ['굵게 깜박이기', 'Bold Flash'], 'fx.disappear': ['사라지기', 'Disappear'], 'fx.shrink': ['작아지기', 'Shrink'],
  'fx.darken': ['어둡게', 'Darken'], 'fx.lighten': ['밝게', 'Lighten'], 'fx.ripple': ['물결', 'Ripple'], 'fx.vortex': ['소용돌이', 'Vortex'],
  'fx.line': ['직선', 'Line'], 'fx.arc': ['호', 'Arc'], 'fx.circle': ['원', 'Circle'], 'fx.custom': ['사용자 지정', 'Custom'],
};

// Feature packages keep their strings in their own files (fewer edit collisions).
import S_text from './strings/text.js';
import S_pictures from './strings/pictures.js';
import S_media from './strings/media.js';
import S_show from './strings/show.js';
import S_collab from './strings/collab.js';
import S_pptx from './strings/pptx.js';
import S_proof from './strings/proof.js';
import S_start from './strings/start.js';
import S_tabs from './strings/tabs.js';
import S_cliplib from './strings/cliplib.js';
import S_print from './strings/print.js';
import S_dnd from './strings/dnd.js';
import S_extras from './strings/extras.js';   // package extras
import S_tour from './strings/tour.js';   // the guided tour (editor/tour.js)
Object.assign(STRINGS, S_text, S_pictures, S_media, S_show, S_collab, S_pptx, S_proof, S_start, S_tabs, S_cliplib, S_print, S_dnd);
import S_draw from './strings/draw.js';   // package draw
Object.assign(STRINGS, S_draw);
Object.assign(STRINGS, S_tour);
Object.assign(STRINGS, S_extras);   // package extras
import S_master from './strings/master.js';   // package master
Object.assign(STRINGS, S_master);   // package master
import S_charts from './strings/charts.js';   // package charts
Object.assign(STRINGS, S_charts);   // package charts
// ── package textmore ──
import S_textmore from './strings/textmore.js';
Object.assign(STRINGS, S_textmore);
// ── end textmore ──
// ── package tables ──
import S_tables from './strings/tables.js';
Object.assign(STRINGS, S_tables);
// ── end tables ──
// ── package fillline ──
import S_fillline from './strings/fillline.js';
Object.assign(STRINGS, S_fillline);
// ── end fillline ──
// ── package designfile ──
import S_designfile from './strings/designfile.js';
Object.assign(STRINGS, S_designfile);
// ── end designfile ──
// ── package limits ──
import S_limits from './strings/limits.js';
Object.assign(STRINGS, S_limits);
// ── end limits ──
// ── package online ──
import S_online from './strings/online.js';
Object.assign(STRINGS, S_online);
// ── end online ──
// ── package macros ──
import S_macros from './strings/macros.js';
Object.assign(STRINGS, S_macros);
// ── end macros ──
// ── package exportdoc ──
import S_exportdoc from './strings/exportdoc.js';
Object.assign(STRINGS, S_exportdoc);
// ── end exportdoc ──
// ── package tts ──
import S_tts from './strings/tts.js';
Object.assign(STRINGS, S_tts);
// ── end tts ──
// ── package remote ──
import S_remote from './strings/remote.js';
Object.assign(STRINGS, S_remote);
// ── end remote ──
// ── help window (user's guide / tutorial toolbar) ──
import S_help from './strings/help.js';
Object.assign(STRINGS, S_help);
// ── end help window ──
