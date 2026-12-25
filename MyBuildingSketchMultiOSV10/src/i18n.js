// Words in two languages, written where they are used: L('한국어', 'English').
let language = 'ko';
export const setLanguage = (v) => { language = v === 'en' ? 'en' : 'ko'; document.documentElement.lang = language; };
export const lang = () => language;
export const L = (ko, en) => (language === 'en' ? en : ko);
/** The name of something that has `ko` and `en`. */
export const nameOf = (o) => (o ? L(o.ko, o.en) : '');

const PARAMS = {
  width: ['너비', 'Width'], depth: ['깊이', 'Depth'], height: ['높이', 'Height'], sill: ['창대 높이', 'Sill height'], at: ['벽 시작점에서', 'From wall start'],
  offset: ['레벨에서 높이', 'Offset from level'], slope: ['경사(°)', 'Slope (°)'], overhang: ['처마 내밀기', 'Overhang'], peak: ['박공 높이', 'Gable height'],
  tread: ['디딤판', 'Tread'], riser: ['챌판(최대)', 'Riser (largest)'], rot: ['회전(°)', 'Rotation (°)'], panel: ['패널 너비', 'Panel width'], row: ['패널 높이', 'Panel height'],
  fin: ['수직 루버', 'Fins'], fall: ['기울기(mm/m)', 'Fall (mm/m)'], rise: ['높이 차', 'Rise'], thick: ['두께', 'Thickness'], gap: ['살 간격', 'Baluster gap'],
  bulge: ['휨(가운데 벌어짐)', 'Bulge in the middle'], dir: ['경사 방향(°)', 'Slope direction (°)'], fascia: ['처마 돌림판 높이', 'Fascia height'], gutter: ['홈통 너비', 'Gutter width'], bar: ['주근 지름', 'Main bar'], tie: ['띠철근 지름', 'Tie bar'], cover: ['피복 두께', 'Cover'], count: ['주근 개수', 'Main bars'],
  bolt: ['볼트 지름', 'Bolt'], rows: ['볼트 줄 수', 'Bolt rows'], end: ['끝(0 시작, 1 끝)', 'End (0 start, 1 far)'], step: ['격자 크기', 'Net size'], base: ['지반 깊이', 'Depth of ground'], batter: ['사면 1 : n', 'Bank 1 : n'], load: ['하중(kN/m²·VA)', 'Load (kN/m² or VA)'], flow: ['유량(L/s)', 'Flow (l/s)'], off: ['치수선 거리', 'Distance of the line'], height2: ['끝 높이', 'Height at the end'], offset2: ['끝 레벨 높이', 'Offset at the end'],
  sashes: ['창짝 수', 'Sashes'], leaves: ['문짝 수', 'Leaves'], scale: ['위쪽 배율', 'Scale at the top'], turn: ['비틀기(°)', 'Twist (°)'], dx: ['위쪽 X 이동', 'Top shift X'], dy: ['위쪽 Y 이동', 'Top shift Y'], top: ['윗면', 'Top'], steps: ['나눔 수', 'Steps'], arc: ['도는 각도(°)', 'Turned by (°)'], mullion: ['멀리언 너비', 'Mullion width'], flat: ['이보다 누운 면 제외(°)', 'Skip faces flatter (°)'],
  edge: ['단부 보강 깊이', 'Edge depth'], edgeWidth: ['단부 너비', 'Edge width'], fx: ['X 힘(kN)', 'Force X (kN)'], fy: ['Y 힘(kN)', 'Force Y (kN)'], fz: ['수직 힘(kN)', 'Force Z (kN)'], ratio: ['세로 비율', 'Height ratio'], maxCoverage: ['건폐율 한도(%)', 'Most coverage (%)'], maxRatio: ['용적률 한도(%)', 'Most area ratio (%)'],
};
export const param = (k) => (PARAMS[k] ? L(...PARAMS[k]) : k);

const COLUMNS = {
  type: ['유형', 'Type'], level: ['레벨', 'Level'], width: ['너비', 'Width'], height: ['높이', 'Height'], count: ['개수', 'Count'], length: ['길이(m)', 'Length (m)'], volume: ['체적(m³)', 'Volume (m³)'],
  host: ['부재', 'Host'], bar: ['지름', 'Bar'], weight: ['중량(kg)', 'Weight (kg)'], fitting: ['이음쇠', 'Fitting'], size: ['크기', 'Size'], circuit: ['회로', 'Circuit'], va: ['부하(VA)', 'Load (VA)'], ampere: ['전류(A)', 'Current (A)'], breaker: ['차단기(A)', 'Breaker (A)'], wire: ['전선(mm²)', 'Wire (mm²)'],
  area: ['면적(m²)', 'Area (m²)'], number: ['번호', 'Number'], name: ['이름', 'Name'], perimeter: ['둘레(m)', 'Perimeter (m)'], material: ['재료', 'Material'],
  mark: ['표시', 'Mark'], use: ['용도', 'Counts as'], keynote: ['키노트', 'Keynote'], text: ['문구', 'Text'], assembly: ['조립품', 'Assembly'], people: ['사람', 'People'], heating: ['난방(W)', 'Heating (W)'], cooling: ['냉방(W)', 'Cooling (W)'], fresh: ['외기(L/s)', 'Fresh air (l/s)'], air: ['급기(L/s)', 'Supply air (l/s)'], id: ['번호(ID)', 'ID'], cat: ['종류', 'Kind'], cost: ['비용', 'Cost'], phase: ['단계', 'Phase'], workset: ['작업 세트', 'Workset'],
};
export const column = (k) => (COLUMNS[k] ? L(...COLUMNS[k]) : param(k));

const RULES = {
  'no-level': ['레벨이 없는 부재', 'Element without a level'], 'too-short': ['길이가 너무 짧음', 'Too short'], 'no-area': ['면적이 없는 외곽선', 'Outline without an area'],
  'crossing-outline': ['외곽선이 서로 교차함', 'Outline crosses itself'], 'no-host': ['벽에 속하지 않은 문·창', 'Door or window without a wall'], 'outside-wall': ['벽 밖으로 벗어남', 'Reaches outside its wall'],
  'steep-riser': ['계단 단이 너무 높음', 'Stair riser too high'], 'narrow-tread': ['디딤판이 좁음', 'Stair tread too narrow'], 'narrow-stair': ['계단 폭이 1.2 m 미만', 'Stair narrower than 1.2 m'],
  'steep-ramp': ['경사로가 1/12보다 가파름', 'Ramp steeper than 1 in 12'], 'narrow-door': ['문 폭이 800 mm 미만', 'Door narrower than 800 mm'], 'low-railing': ['난간이 1.1 m보다 낮음', 'Railing lower than 1.1 m'],
  'openings-overlap': ['개구부가 서로 겹침', 'Openings overlap'], doubled: ['같은 자리에 두 번 그림', 'Drawn twice in one place'], clash: ['부재 간섭', 'Clash'],
};
export const rule = (k) => (RULES[k] ? L(...RULES[k]) : k);

const ERRORS = {
  'this file was not chosen': ['이 파일은 열기 창에서 다시 골라 주세요.', 'Choose this file again with Open.'], 'cannot be reached': ['서버에 연결할 수 없습니다. 주소와 인터넷 연결을 확인하세요.', 'The server cannot be reached. Check the address and the connection.'], 'no free port': ['서버를 열 포트가 없습니다.', 'There is no free port for the server.'],
  'The printer is not available': ['프린터를 사용할 수 없습니다. 전원과 연결을 확인하세요.', 'The printer is not available. Check that it is on and connected.'], 'Printing failed': ['인쇄하지 못했습니다.', 'Printing failed.'], 'The printer did not answer': ['프린터가 응답하지 않습니다.', 'The printer did not answer.'], 'PDF failed': ['PDF를 만들지 못했습니다. 그 파일이 열려 있는지 확인하세요.', 'The PDF could not be written. Check that the file is not open.'],
  'it needs a wall': ['벽 위를 누르세요.', 'Click on a wall.'], 'the wall is too short': ['벽이 짧아 들어가지 않습니다.', 'The wall is too short for it.'],
  'the line is too short': ['선이 너무 짧습니다.', 'The line is too short.'], 'the outline is too small': ['외곽선이 너무 작습니다.', 'The outline is too small.'],
  'not a building file': ['건물 파일이 아닙니다.', 'This is not a building file.'], 'made by a newer version': ['더 새로운 버전에서 만든 파일입니다.', 'This file was made by a newer version.'],
  'it is in use': ['쓰이고 있어 지울 수 없습니다.', 'It is in use and cannot be deleted.'], 'choose two or more': ['둘 이상 고르세요.', 'Choose two or more.'], 'this is not a group': ['그룹을 고르세요.', 'Choose a group.'], 'choose a mass': ['매스를 고르세요.', 'Choose a mass.'], 'choose a duct or a pipe': ['덕트나 배관을 고르세요.', 'Choose a duct or a pipe.'], 'choose a terrain': ['지형을 고르세요.', 'Choose a terrain.'],
  'there are no columns or beams': ['기둥이나 보가 없습니다.', 'There are no columns or beams.'], 'the frame can move': ['골조가 불안정합니다. 받쳐지지 않은 곳이 있습니다.', 'The frame can move: something is not held.'], 'the frame is too big': ['골조가 너무 커서 한 번에 풀 수 없습니다.', 'The frame is too big to solve at once.'], 'there are no floors': ['바닥이 없습니다.', 'There are no floors.'], 'this is not an IFC file': ['IFC 파일이 아닙니다.', 'This is not an IFC file.'], 'this is not a DXF drawing': ['DXF 도면이 아닙니다.', 'This is not a DXF drawing.'], 'the file has no shapes': ['읽을 수 있는 형상이 없습니다.', 'The file has no shapes that can be read.'], 'the drawing has no lines': ['읽을 수 있는 선이 없습니다.', 'The drawing has no lines that can be read.'], 'the building is empty': ['빈 건물입니다.', 'The building is empty.'], 'the wires run in a circle': ['연결이 돌고 돕니다.', 'The wires run in a circle.'], 'the component needs a name': ['부품에 쓸 수 있는 이름이 필요합니다.', 'The component needs a name of its own.'], 'the answer holds no steps': ['AI의 답에 할 일이 없습니다. 다르게 요청해 보세요.', 'The answer of the AI holds no steps. Ask differently.'], 'no way': ['지나갈 길이 없습니다.', 'There is no way through.'],
  'no such level': ['그 레벨이 없습니다.', 'There is no such level.'], 'the formula': ['수식을 읽을 수 없습니다.', 'The formula cannot be read.'], 'a bracket is missing': ['수식의 괄호가 맞지 않습니다.', 'A bracket is missing in the formula.'], 'the result is not a number': ['수식의 결과가 숫자가 아닙니다.', 'The result of the formula is not a number.'], 'no such scan': ['그 점구름이 없습니다.', 'There is no such scan.'], 'the level is empty': ['빈 층입니다.', 'The level is empty.'], 'there is no combination': ['하중 조합이 없습니다.', 'There is no load combination.'], 'the head of the PLY': ['PLY 파일이 손상되었습니다.', 'The PLY file is broken.'], 'too big': ['너무 큽니다.', 'It is too big.'], 'the file stops': ['파일이 중간에서 끊겼습니다.', 'The file stops in the middle.'], 'the file is nested': ['파일의 구조가 너무 깊습니다.', 'The file is nested too deeply.'], 'more than': ['부재가 너무 많습니다.', 'Too many elements.'], 'type ': ['유형이 맞지 않습니다.', 'The type does not fit.'], 'dimension: no number': ['치수 구속에 숫자가 없습니다.', 'The locked dimension has no number.'], 'the points have to come first': ['PLY 파일의 순서를 읽을 수 없습니다.', 'The points have to come first in the PLY file.'], 'choose a line': ['선으로 된 부재를 고르세요.', 'Choose an element drawn as a line.'], 'the outline of a prism': ['외곽이 올바르지 않습니다.', 'The outline is not valid.'], 'the scheme cannot be read': ['AI의 답을 읽을 수 없습니다. 다시 해 보세요.', 'The answer of the AI cannot be read. Try again.'], 'the steps cannot be read': ['AI의 답을 읽을 수 없습니다. 다시 해 보세요.', 'The answer of the AI cannot be read. Try again.'],
  'choose lines or outlines': ['선이나 외곽이 있는 부재를 고르세요.', 'Choose lines or outlines.'], 'choose two lines': ['두 선을 고르세요.', 'Choose two lines.'], 'choose two walls on one line': ['한 줄에 있는 두 벽을 고르세요.', 'Choose two walls on one line.'], 'choose walls, floors': ['벽, 바닥, 지붕, 천장을 고르세요.', 'Choose walls, floors, roofs or ceilings.'],
  'choose taps, sinks': ['세면대, 변기, 급기구 같은 기구를 고르세요.', 'Choose fixtures such as basins, toilets or air outlets.'], 'curved lines cannot be trimmed': ['곡선은 자를 수 없습니다.', 'Curved lines cannot be trimmed.'], 'draw a line or a shaft': ['먼저 이을 배관이나 덕트, 또는 샤프트를 그리세요.', 'Draw a pipe, a duct or a shaft to connect to first.'], 'no such element': ['그 부재가 없습니다.', 'There is no such element.'], 'no such link': ['그 연결이 없습니다.', 'There is no such link.'],
  'nothing fits': ['조건에 맞는 안이 없습니다. 층수나 건폐율, 대지를 늘려 보세요.', 'Nothing fits. Allow more storeys, more coverage or a larger site.'], 'nothing of the same category': ['같은 종류의 부재를 고르세요.', 'Choose an element of the same kind.'], 'nothing runs along that line': ['그 선과 나란한 부재가 아닙니다.', 'It does not run along that line.'], 'nothing would be left': ['남는 부분이 없습니다.', 'Nothing would be left of it.'], 'packed LAZ': ['압축된 LAZ 는 읽지 못합니다. LAS 로 풀어 주세요.', 'Packed LAZ files are not read. Unpack them to LAS.'],
  'read are XYZ': ['XYZ, PTS, PLY, LAS 파일만 읽습니다.', 'Only XYZ, PTS, PLY and LAS files are read.'], 'the PLY file': ['PLY 파일이 손상되었습니다.', 'The PLY file is broken.'], 'the ZIP file': ['BCF 파일이 손상되었거나 너무 큽니다.', 'The BCF file is broken or too big.'], 'this is not a ZIP file': ['BCF 파일이 아닙니다.', 'This is not a BCF file.'], 'this kind of': ['이런 형식의 파일은 읽지 못합니다.', 'This kind of file is not read.'], 'a topic is broken': ['BCF 안의 이슈가 손상되었습니다.', 'An issue in the BCF file is broken.'],
  'the column id is missing': ['ID 열이 있어야 다시 들일 수 있습니다. 일람표에 ID 열을 넣고 저장하세요.', 'Tables come back by their ID column. Add it to the schedule and save again.'], 'the lines are parallel': ['나란한 선은 만나지 않습니다.', 'Parallel lines do not meet.'], 'the outline is too small for that': ['외곽이 그만큼 줄어들 수 없습니다.', 'The outline is too small for that.'], 'the points lie too far apart': ['점들이 너무 멀리 흩어져 있습니다. 단위를 확인하세요.', 'The points lie too far apart. Check the unit.'], 'the site or the area does not work': ['대지나 면적이 맞지 않습니다.', 'The site or the area does not work.'],
  'the skin has to be a wall': ['외피는 벽이나 커튼월이어야 합니다.', 'The skin has to be a wall or a curtain wall.'], 'the table is empty': ['표가 비어 있습니다.', 'The table is empty.'], 'there are no points in the file': ['파일에 점이 없습니다.', 'There are no points in the file.'], 'there is no way out': ['나갈 곳이 없습니다. 계단이나 바깥문이 있어야 합니다.', 'There is no way out: it takes a stair or a door to the outside.'], 'there is no way from here': ['여기서는 나갈 길이 없습니다.', 'There is no way out from here.'], 'this has no line': ['맞출 선이 없는 부재입니다.', 'This has no line to align to.'],
  'this is counted from the model': ['모델에서 센 값이라 고칠 수 없습니다.', 'This is counted from the model and cannot be typed.'], 'too near to the end': ['끝에 너무 가깝습니다.', 'Too near to the end.'], 'the file is empty': ['빈 파일입니다.', 'The file is empty.'], 'nothing chosen': ['먼저 부재를 고르세요.', 'Choose an element first.'], 'a name starts with': ['이름은 글자로 시작하고 글자와 숫자만 씁니다.', 'A name starts with a letter and has letters and digits only.'], 'too few divisions': ['나눌 수 없습니다.', 'It cannot be divided.'],
  'there is no such room': ['그런 이름의 방이 없습니다.', 'There is no room of this name.'], 'there is a room of this name already': ['같은 이름의 방이 이미 있습니다. 들어가거나 다른 이름을 쓰세요.', 'There is a room of this name already. Join it or choose another name.'], 'the key is wrong': ['열쇠가 맞지 않습니다.', 'The key is wrong.'], 'too far behind': ['너무 오래 떨어져 있었습니다. 다시 들어가세요.', 'Too far behind. Join again.'],
  'the last level stays': ['마지막 레벨은 지울 수 없습니다.', 'The last level cannot be deleted.'],
};
/** An error of the engine in the language of the page. "D+L: the frame can move" keeps its first part. */
export const problem = (e) => {
  const m = String(e?.message ?? e);
  const find = (t) => Object.keys(ERRORS).filter((x) => t.startsWith(x)).sort((a, b) => b.length - a.length)[0];
  if (find(m)) return L(...ERRORS[find(m)]);
  const at = m.indexOf(': ');
  const k = at > 0 && find(m.slice(at + 2));
  return k ? `${param(m.slice(0, at))}: ${L(...ERRORS[k])}` : m;
};
