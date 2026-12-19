// 워드 프로세서의 표·그림·검토 도구 (wordobjects.js).
export default {
  'submenu.tableCalc': '계산식과 채우기', 'submenu.tableSize': '크기와 맞춤', 'submenu.tableChange': '나누기·합치기·바꾸기',
  'cmd.tableStyles': '표 스타일…', 'cmd.tableFormula': '계산식…', 'cmd.tableRecalc': '계산식 다시 계산', 'cmd.blockSum': '블록 합계', 'cmd.blockAverage': '블록 평균', 'cmd.blockProduct': '블록 곱',
  'cmd.cellSeries': '표 자동 채우기', 'cmd.tableRowsEven': '행 높이를 같게', 'cmd.tableColsEven': '열 너비를 같게', 'cmd.tableFitContent': '내용에 맞춤', 'cmd.tableFitPage': '페이지 너비에 맞춤', 'cmd.tableFitFixed': '열 너비 고정',
  'cmd.splitCells': '셀 나누기…', 'cmd.tableBreak': '표 나누기', 'cmd.tableJoin': '아래 표와 붙이기', 'cmd.tableToText': '표를 텍스트로…', 'cmd.tableTranspose': '행과 열 바꾸기', 'cmd.tableSort': '표 정렬…',
  'cmd.cellBorders': '셀 테두리와 무늬…', 'cmd.cellOptions': '셀 속성…', 'cmd.tableOptions': '표 속성…',

  'tableStyle.accent': '강조 머리글',
  'tableForm.lines': '가로줄', 'tableForm.band': '띠', 'tableForm.block': '블록', 'tableForm.frame': '틀', 'tableForm.ledger': '장부', 'tableForm.column': '세로 띠', 'tableForm.soft': '부드럽게', 'tableForm.night': '어둡게',
  'tableColor.blue': '파랑', 'tableColor.teal': '청록', 'tableColor.green': '초록', 'tableColor.amber': '호박', 'tableColor.red': '빨강', 'tableColor.violet': '보라', 'tableColor.gray': '회색',
  'look.parts': '표시할 부분', 'look.h': '머리글 행', 'look.t': '요약 행', 'look.f': '첫 열', 'look.l': '마지막 열', 'look.b': '줄무늬 행', 'look.c': '줄무늬 열',
  'styles.all': '모두', 'styles.basic': '기본', 'styles.colors': '색',

  'formula.cell': '셀', 'formula.formula': '계산식', 'formula.format': '숫자 형식', 'formula.plain': '그대로',
  'formula.note': '예: =SUM(ABOVE) · =AVERAGE(LEFT) · =B2*C2 · =SUM(B2:B5)/2 · =IF(C2>10,1,0). 셀 이름은 왼쪽 위가 A1 입니다. 함수: SUM AVERAGE PRODUCT MIN MAX COUNT ROUND INT ABS MOD SIGN IF AND OR NOT',
  'formula.none': '이 문서의 표에는 계산식이 없습니다.', 'formula.done': '다시 계산했습니다. 바뀐 값 {n}개.',
  'formula.error.syntax': '계산식을 읽을 수 없습니다.', 'formula.error.ref': '표에 없는 셀을 가리킵니다.', 'formula.error.div': '0으로 나눌 수 없습니다.', 'formula.error.name': '모르는 함수입니다.', 'formula.error.cycle': '계산식이 자기 자신을 가리킵니다.',
  'block.SUM': '합계', 'block.AVERAGE': '평균', 'block.PRODUCT': '곱', 'block.empty': '선택한 셀에 숫자가 없습니다.', 'block.result': '{name} {value} (숫자 {n}개). 결과를 넣으려면 빈 행이나 열까지 선택하세요.',
  'series.hint': '채울 셀을 선택하세요. 앞쪽 셀의 값을 이어서 빈 셀을 채웁니다.',
  'table.no': '이 표에는 할 수 없습니다.', 'table.breakHint': '둘째 행부터, 병합된 셀을 지나지 않는 곳에서 나눌 수 있습니다.', 'table.joinHint': '바로 아래에 붙일 표가 없습니다.',
  'toText.separator': '셀 사이에', 'toText.tab': '탭', 'toText.comma': '쉼표', 'toText.semicolon': '쌍반점', 'toText.bar': '세로줄', 'toText.paragraph': '셀마다 한 문단',

  'cellB.sides': '적용할 변', 'cellB.keep': '그대로 두기', 'cellB.all': '모든 선', 'cellB.outer': '바깥쪽', 'cellB.inner': '안쪽', 'cellB.innerH': '안쪽 가로', 'cellB.innerV': '안쪽 세로', 'cellB.top': '위', 'cellB.right': '오른쪽', 'cellB.bottom': '아래', 'cellB.left': '왼쪽',
  'cellB.line': '선 종류', 'cellB.width': '선 굵기 (pt)', 'cellB.color': '선 색', 'cellB.none': '없음', 'cellB.table': '표의 선대로', 'cellB.diagonal': '대각선', 'cellB.pattern': '무늬', 'cellB.patternColor': '무늬 색',
  'lineStyle.solid': '실선', 'lineStyle.dashed': '파선', 'lineStyle.dotted': '점선', 'lineStyle.double': '이중선',
  'pattern.horizontal': '가로줄', 'pattern.vertical': '세로줄', 'pattern.down': '내려가는 빗금', 'pattern.up': '올라가는 빗금', 'pattern.cross': '격자', 'pattern.diagonal': '빗금 격자', 'pattern.p10': '점 10%', 'pattern.p25': '점 25%', 'pattern.p50': '점 50%',
  'cellO.direction': '글자 방향', 'direction.across': '가로', 'direction.down': '오른쪽으로 눕혀', 'direction.up': '왼쪽으로 눕혀', 'direction.vertical': '세로쓰기',
  'cellO.noWrap': '줄 바꾸지 않기', 'cellO.own': '이 셀만의 여백', 'cellO.top': '위 여백 (pt)', 'cellO.right': '오른쪽 여백 (pt)', 'cellO.bottom': '아래 여백 (pt)', 'cellO.left': '왼쪽 여백 (pt)',
  'tableO.captionSide': '캡션 위치', 'tableO.above': '표 위', 'tableO.below': '표 아래', 'tableO.keepRows': '행을 페이지에서 나누지 않기', 'tableO.spacing': '셀 사이 간격 (pt)', 'tableO.indent': '왼쪽 들여쓰기 (pt)',
  'sort.by': '첫째 기준', 'sort.then': '다음 기준', 'sort.none': '없음', 'sort.type': '값의 종류', 'sort.auto': '자동', 'sort.text': '텍스트', 'sort.number': '숫자', 'sort.date': '날짜', 'sort.order': '순서', 'sort.asc': '오름차순', 'sort.desc': '내림차순', 'sort.header': '첫 행은 머리글', 'sort.case': '대소문자 구분',
  'sort.merged': '세로로 병합된 셀이 있거나 정렬할 행이 모자랍니다.',
};
