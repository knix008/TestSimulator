// The tools and commands of the ribbon.
import { L } from './i18n.js';

/** Tools: id → icon, words, category, how it is drawn (line, chain, box, area, point, hosted). */
export const TOOLS = {
  wall: ['wall', '벽', 'Wall', 'wall', 'chain', 'W'], arcwall: ['arc', '곡선 벽', 'Curved wall', 'wall', 'arc'], rectwall: ['rectwall', '네모 벽', 'Box walls', 'wall', 'box', 'B'], curtain: ['curtain', '커튼월', 'Curtain wall', 'curtain', 'chain', 'C'],
  door: ['door', '문', 'Door', 'door', 'hosted', 'D'], window: ['window', '창', 'Window', 'window', 'hosted', 'N'], opening: ['opening', '개구부', 'Opening', 'opening', 'hosted'],
  floor: ['floor', '바닥', 'Floor', 'floor', 'area', 'F'], ceiling: ['ceiling', '천장', 'Ceiling', 'ceiling', 'area'], roof: ['roof', '지붕', 'Roof', 'roof', 'area', 'R'],
  stair: ['stair', '계단', 'Stair', 'stair', 'line', 'S'], ramp: ['ramp', '경사로', 'Ramp', 'ramp', 'line'], railing: ['railing', '난간', 'Railing', 'railing', 'open'], room: ['room', '실', 'Room', 'room', 'area'],
  column: ['column', '기둥', 'Column', 'column', 'point', 'K'], beam: ['beam', '보', 'Beam', 'beam', 'chain'], brace: ['brace', '가새', 'Brace', 'brace', 'line'], foundation: ['foundation', '독립기초', 'Footing', 'foundation', 'point'], strip: ['strip', '줄기초', 'Wall footing', 'strip', 'chain'], mat: ['mat', '온통기초', 'Foundation slab', 'mat', 'area'], rebar: ['rebar', '철근', 'Rebar', 'rebar', 'host'], joint: ['joint', '철골 접합', 'Connection', 'joint', 'host'],
  duct: ['duct', '덕트', 'Duct', 'duct', 'open'], pipe: ['pipe', '배관', 'Pipe', 'pipe', 'open'], tray: ['tray', '트레이', 'Tray', 'tray', 'open'], routeduct: ['route', '덕트 자동 경로', 'Route a duct', 'duct', 'line'], routepipe: ['circuit', '배관 자동 경로', 'Route a pipe', 'pipe', 'line'],
  mass: ['mass', '매스', 'Mass', 'mass', 'area'], site: ['site', '대지', 'Site', 'site', 'area'], grid: ['grid', '그리드', 'Grid', '', 'line', 'G'], section: ['section', '단면', 'Section', '', 'line'],
  terrain: ['terrain', '지형', 'Terrain', 'terrain', 'area'], spot: ['spot', '높이점', 'Height point', '', 'spot'], pad: ['pad', '정지면', 'Level pad', '', 'area'], callout: ['callout', '확대 뷰', 'Callout', '', 'box'],
  dim: ['measure', '치수', 'Dimension', 'note', 'open', 'M'], text: ['text', '문자', 'Text', 'note', 'text', 'T'], tag: ['tag', '태그', 'Tag', 'note', 'tag'], pen: ['pen', '상세선', 'Detail line', 'note', 'open'], region: ['region', '해치 영역', 'Hatched area', 'note', 'area'], cloud: ['cloud', '개정 구름', 'Revision cloud', 'note', 'area'],
  shaft: ['shaft', '샤프트', 'Shaft', 'shaft', 'area'], floorspot: ['floorspot', '바닥 높이점', 'Floor point', '', 'place'], joists: ['joists', '보 시스템', 'Beam system', 'joists', 'area'], truss: ['truss', '트러스', 'Truss', 'truss', 'line'], load: ['load', '하중', 'Load', 'load', 'any'],
  divider: ['divider', '실 구분선', 'Room line', 'divider', 'chain'], area: ['area', '면적', 'Area', 'area', 'area'], lot: ['lot', '대지 경계', 'Property line', 'lot', 'area'], way: ['way', '피난 경로', 'Way out', 'note', 'place'],
  form: ['form', '자유 형상', 'Free form', 'form', 'area'], sweep: ['sweep', '스윕', 'Sweep', 'form', 'open'], skin: ['skin', '커튼 시스템', 'Curtain system', 'skin', 'on'],
  align: ['align', '정렬', 'Align', '', 'edit', 'A'], offset: ['offset', '오프셋', 'Offset', '', 'edit', 'O'], trim: ['trim', '모서리로 자르기', 'Trim', '', 'edit', 'X'], extend: ['extend', '연장', 'Extend', '', 'edit', 'E'], split: ['cutline', '분할', 'Split', '', 'edit', 'L'], round: ['round', '모깎기', 'Round off', '', 'edit'], match: ['match', '유형 맞추기', 'Match', '', 'edit', 'H'],
  angle: ['angle', '각도', 'Angle', 'note', 'three'], radius: ['radius', '반지름·호 길이', 'Radius, arc', 'note', 'curve'], height: ['height', '높이 표시', 'Height mark', 'note', 'pair'], slope: ['slope', '경사 표시', 'Slope mark', 'note', 'place'], keynote: ['keynote', '키노트', 'Keynote', 'note', 'pair'],
  skylight: ['skylight', '천창', 'Skylight', 'skylight', 'point'], dormer: ['dormer', '지붕창', 'Dormer', 'dormer', 'point'], fabric: ['fabric', '용접 철망', 'Fabric', 'fabric', 'host'],
  conduit: ['conduit', '전선관', 'Conduit', 'conduit', 'open'], inline: ['inline', '밸브·댐퍼', 'Valve, damper', 'inline', 'point'], wire: ['wire', '배선', 'Wire', 'wire', 'open'],
  parking: ['parking', '주차 구획', 'Parking', 'parking', 'line'], letters: ['letters', '입체 글자', 'Model text', 'letters', 'words'], mline: ['mline', '모델 선', 'Model line', 'mline', 'open'], decal: ['decal', '벽 그림', 'Decal', 'decal', 'decal'],
  coord: ['coord', '좌표 표시', 'Coordinates', 'note', 'pair'], mask: ['maskarea', '가림 영역', 'Masking', 'note', 'area'], batting: ['batting', '단열 표시', 'Insulation', 'note', 'open'], breakline: ['breakline', '절단선', 'Break line', 'note', 'two'], detail: ['detail', '상세 부품', 'Detail item', 'note', 'mark'],
  north: ['north', '방위표', 'North arrow', 'note', 'mark'], scalebar: ['scalebar', '축척 막대', 'Scale bar', 'note', 'mark'], matchline: ['matchline', '도면 이음선', 'Match line', 'note', 'two'], viewref: ['viewref', '뷰 참조', 'View reference', 'note', 'mark'],
};
/** Commands beside the tools: id → icon and words. They run through App.run like everything else. */
export const COMMANDS = {
  rooms: ['search', '실 자동 인식', 'Find rooms'], types: ['types', '유형', 'Types'], solve: ['analysis', '구조 해석', 'Analyse structure'], strengthen: ['autosize', '부재 크기 정하기', 'Size the members'], insulate: ['layers', '단열 맞추기', 'Fit the insulation'], frommass: ['mass', '매스 → 건물', 'Mass to building'], size: ['size', '관경 계산', 'Size system'], circuits: ['energy', '회로 구성', 'Make circuits'], clash: ['clash', '간섭 검토', 'Clashes'],
  autodim: ['autodim', '자동 치수', 'Dimension all'], tagall: ['tagall', '모두 태그', 'Tag all'], draft: ['draft', '드래프팅 뷰', 'Drafting view'], looks: ['template', '보기 규칙', 'View rules'], colours: ['colours', '실 색채', 'Room colours'], sheet: ['sheet', '새 시트', 'New sheet'], sheetset: ['array', '시트 자동 구성', 'Make a sheet set'], print: ['print', '인쇄', 'Print'],
  phases: ['phases', '공정 단계', 'Phases'], options: ['options', '설계 옵션', 'Options'], worksets: ['worksets', '작업 세트', 'Worksets'], links: ['link', '건물 연결', 'Links'], merge: ['merge', '병합', 'Merge'], energy: ['energy', '에너지', 'Energy'], sun: ['sun', '해와 그림자', 'Sun study'], walk: ['walk', '걸어 보기', 'Walk'], render: ['render', '렌더링', 'Render'],
  script: ['script', '시각적 스크립트', 'Script'], component: ['component', '부품 만들기', 'Component'], aiedit: ['wand', '말로 고치기', 'Change in words'], array: ['array', '배열', 'Array'], check: ['problems', '문제 찾기', 'Find problems'],
  combos: ['combos', '하중 조합', 'Combinations'], connect: ['connect', '기구 연결', 'Connect'], outlets: ['outlets', '급기구 놓기', 'Air outlets'], spaces: ['spaces', '냉난방 부하', 'Room loads'], areas: ['areas', '바닥에서 면적', 'From floors'], ratios: ['ratios', '건폐율·용적률', 'Ratios'], ways: ['ways', '모든 실의 거리', 'All ways out'],
  join: ['join', '잇기', 'Join'], similar: ['similar', '같은 유형 선택', 'Select alike'], divide: ['parts', '부품 분할', 'Divide'], assembly: ['assembly', '조립품', 'Assembly'], keynotes: ['keynotes', '키노트 목록', 'Keynote list'], camera: ['camera', '카메라 뷰', 'Camera view'], legend: ['legend', '범례', 'Legend'], image: ['image', '그림 깔기', 'Picture'], underlay: ['underlay', '아래층 비치기', 'Underlay'],
  cutbox: ['cutbox', '단면 상자·분해', 'Section box'], search: ['alternatives', '대안 찾기', 'Alternatives'], monitor: ['monitor', '복사·감시', 'Monitor'], versions: ['compare', '버전 비교', 'Compare'], issues: ['issues', '이슈', 'Issues'], scan: ['scan', '점구름', 'Point cloud'], live: ['live', '함께 작업', 'Live'],
  materials: ['materials', '재료', 'Materials'], globals: ['globals', '전역 매개변수', 'Globals'], params: ['params', '항목 추가', 'Parameters'], tablespec: ['tablespec', '일람표 만들기', 'Schedule'], purge: ['purge', '미사용 정리', 'Purge'],
  attach: ['attach', '지붕에 붙이기', 'Attach to roof'], detach: ['detach', '지붕에서 떼기', 'Detach'], eaves: ['eaves', '변마다 기울기', 'Slope by edge'], dampers: ['dampers', '방화 댐퍼 놓기', 'Fire dampers'], wires: ['wires', '배선 그리기', 'Draw the wires'],
  splitplan: ['splitplan', '평면 나누기', 'Split the plan'], cutheight: ['cutheight', '자르는 높이', 'Cut height'], keyed: ['keyed', '키 일람표', 'Key schedules'], units: ['units', '단위·기준점', 'Units, base'], transfer: ['transfer', '기준 가져오기', 'Standards'], ceilings: ['ceilingplan', '천장도', 'Ceiling plan'],
};
/** Notes that are written into the drawing on show, whatever it is. */
export const NOTES = ['dim', 'text', 'pen', 'region', 'cloud', 'angle', 'height', 'keynote', 'coord', 'mask', 'batting', 'breakline', 'detail', 'north', 'scalebar', 'matchline', 'viewref'];
/** The name of a note in the building, where the tool is called otherwise. */
export const KIND = { pen: 'line', coord: 'spot', breakline: 'break', matchline: 'match' };
/** The ribbon: id, icon, words, and groups of tools; ! stands before a command. */
export const TABS = [
  ['arch', 'home', '건축', 'Architecture', [['벽', 'Walls', ['wall', 'arcwall', 'rectwall', 'curtain']], ['여는 곳', 'Openings', ['door', 'window', 'opening', 'skylight', 'dormer']], ['바닥·지붕', 'Floors, roofs', ['floor', 'floorspot', 'ceiling', 'roof']], ['오르내리기', 'Circulation', ['stair', 'ramp', 'railing', 'shaft']], ['실', 'Rooms', ['room', '!rooms']]]],
  ['struct', 'column', '구조', 'Structure', [['뼈대', 'Frame', ['column', 'beam', 'brace', 'joists', 'truss']], ['기초', 'Footings', ['foundation', 'strip', 'mat']], ['철근·접합', 'Bars, joints', ['rebar', 'fabric', 'joint']], ['기준·하중', 'Grid, loads', ['grid', 'load', '!combos']], ['해석', 'Analysis', ['!solve', '!strengthen']]]],
  ['mep', 'duct', '설비', 'Services', [['공기·물', 'Air, water', ['duct', 'pipe', 'inline', 'routeduct', 'routepipe']], ['전기', 'Power', ['tray', 'conduit', 'wire', '!wires', '!circuits']], ['잇기', 'Connect', ['!connect', '!outlets', '!dampers']], ['계산', 'Work out', ['!spaces', '!size', '!clash']]]],
  ['room', 'room', '실·면적', 'Rooms', [['실', 'Rooms', ['room', 'divider', '!rooms', '!colours']], ['면적', 'Areas', ['area', '!areas', 'lot', '!ratios']], ['피난', 'Ways out', ['way', '!ways']]]],
  ['site', 'site', '매스·대지', 'Mass, site', [['매스', 'Masses', ['mass', '!frommass', 'form', 'sweep', 'skin']], ['대지', 'Ground', ['terrain', 'spot', 'pad', 'site', 'parking']], ['글자·그림', 'Signs', ['letters', 'mline', 'decal']]]],
  ['edit', 'align', '편집', 'Modify', [['맞추기', 'Fit', ['align', 'offset', 'trim', 'extend', 'split', 'round', 'match']], ['고르기·늘리기', 'Choose, repeat', ['!similar', '!array']], ['잇기·나누기', 'Join, divide', ['!join', '!divide', '!assembly']], ['벽과 지붕', 'Walls and roofs', ['!attach', '!detach', '!eaves']]]],
  ['note', 'measure', '주석', 'Annotate', [['치수', 'Dimensions', ['dim', 'angle', 'radius', '!autodim']], ['높이·자리', 'Heights, places', ['height', 'slope', 'coord']], ['글·태그', 'Text, tags', ['text', 'tag', '!tagall', 'keynote', '!keynotes']]]],
  ['detail', 'detail', '상세', 'Detail', [['선과 면', 'Lines, areas', ['pen', 'region', 'mask', 'cloud']], ['상세', 'Details', ['detail', 'batting', 'breakline']], ['기호', 'Symbols', ['north', 'scalebar', 'matchline', 'viewref']]]],
  ['sheet', 'sheet', '도면', 'Drawings', [['뷰', 'Views', ['section', 'callout', '!ceilings', '!camera', '!draft', '!legend']], ['보기', 'Appearance', ['!underlay', '!looks', '!cutheight', '!image']], ['시트', 'Sheets', ['!splitplan', '!sheet', '!sheetset', '!print']]]],
  ['study', 'sun', '해석·표현', 'Studies', [['에너지', 'Energy', ['!energy', '!insulate', '!sun']], ['보여 주기', 'Presentation', ['!walk', '!cutbox', '!render']], ['대안', 'Options', ['!search']]]],
  ['work', 'worksets', '협업', 'Collaborate', [['함께', 'Together', ['!live', '!worksets', '!issues']], ['단계·대안', 'Stages', ['!phases', '!options', '!versions']], ['다른 자료', 'Other files', ['!links', '!monitor', '!merge', '!scan']]]],
  ['manage', 'types', '관리', 'Manage', [['유형', 'Types', ['!types', '!materials', '!component']], ['값', 'Values', ['!params', '!globals', '!keyed', '!units']], ['표·자동', 'Tables, scripts', ['!tablespec', '!script', '!aiedit']], ['정리', 'Tidy up', ['!check', '!purge', '!transfer']]]],
];
export const toolsOf = (id) => TABS.find((t) => t[0] === id)[4].flatMap((g) => g[2]);
export const toolName = (t) => L(TOOLS[t][1], TOOLS[t][2]);
/** The key of a tool: the user's own, or the usual one. */
export const keyOf = (s, t) => s.keys?.[t] ?? TOOLS[t][5] ?? '';
