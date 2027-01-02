// The tools of the map and the ways to show the land.
/** id, icon, names, key, what to do. */
export const TOOLS = [
  ['select', 'select', '선택·이동', 'Select and move', 'V', '끌어서 옮기고, 눌러서 그 지점을 봅니다.', 'Drag to move, click to look at a point.'],
  ['area-new', 'newarea', '영역 그리기', 'Draw the area', 'R', '지도에서 끌어 3D로 만들 곳을 정합니다. Shift 는 정사각형.', 'Drag on the map over what becomes 3D. Shift keeps it square.'],
  ['mark', 'mark', '표식', 'Mark', 'M', '표식을 꽂을 곳을 누르세요.', 'Click where the mark goes.'],
  ['line', 'measure', '거리 재기', 'Distance', 'D', '점을 차례로 누르고 Enter 나 두 번 누르기로 끝냅니다.', 'Click points in turn; Enter or a double click ends.'],
  ['area', 'area', '면적·부피', 'Area and volume', 'A', '둘레를 차례로 누르고 Enter 로 닫습니다.', 'Click around it in turn; Enter closes it.'],
  ['cut', 'profile', '단면', 'Section', 'P', '단면의 시작과 끝을 누르세요.', 'Click the start and the end.'],
  ['sight', 'viewshed', '보이는 범위', 'What is seen', 'W', '서서 볼 자리를 누르세요.', 'Click where you would stand.'],
];
export const keyOf = (s, id) => s.keys[id] ?? TOOLS.find((t) => t[0] === id)[4];
/** How the land is coloured: id, icon, names. */
export const LOOK = [
  ['map', 'map', '지도 입히기', 'The map'], ['height', 'colours', '높이 색', 'Heights'], ['slope', 'slope', '경사', 'Steepness'],
  ['aspect', 'aspect', '비탈 방향', 'Which way it faces'], ['heat', 'hours', '햇빛 시간', 'Hours of sun'], ['plain', 'clay', '석고 모형', 'Plaster model'],
];
/** How finely the land is made: scene.js has the numbers. */
export const DETAILS = [['fast', '빠르게 (257점)', 'Fast (257)'], ['normal', '보통 (513점)', 'Medium (513)'], ['fine', '곱게 (1025점)', 'Fine (1025)'], ['finest', '아주 곱게 (2049점)', 'Finest (2049)']];
