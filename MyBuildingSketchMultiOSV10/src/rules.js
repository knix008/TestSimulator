// What the checks and the analyses find: rule → words, what to do about it, and what its number means.
import { L } from './i18n.js';

const n = (v, d = 0) => v.toLocaleString(undefined, { maximumFractionDigits: d });
/** The parts of the review (review.rs), in the order in which they run. */
export const PARTS = {
  model: ['model', '모델', 'Model'], site: ['lot', '대지', 'Site'], services: ['duct', '설비', 'Services'], clash: ['clash', '간섭', 'Clashes'],
  exits: ['ways', '피난', 'Ways out'], energy: ['energy', '에너지', 'Energy'], structure: ['analysis', '구조', 'Structure'],
};
const RULES = {
  'no-level': ['레벨이 없는 부재', 'Element without a level', '레벨을 정하거나 지우세요.', 'Give it a level or delete it.'],
  'too-short': ['길이가 너무 짧음', 'Too short', '늘이거나 지우세요.', 'Make it longer or delete it.'],
  'no-area': ['면적이 없는 외곽선', 'Outline without an area', '외곽을 다시 그리세요.', 'Draw the outline again.'],
  'crossing-outline': ['외곽선이 서로 교차함', 'Outline crosses itself', '꼭짓점을 옮겨 교차를 푸세요.', 'Move its corners apart.'],
  'no-host': ['벽에 속하지 않은 문·창', 'Door or window without a wall', '지우고 벽 위에 다시 놓으세요.', 'Delete it and place it on a wall.'],
  'outside-wall': ['벽 밖으로 벗어남', 'Reaches outside its wall', '벽 안으로 옮기거나 폭을 줄이세요.', 'Move it into the wall or make it narrower.'],
  'steep-riser': ['계단 단이 너무 높음', 'Stair riser too high', '단을 늘리세요.', 'Add steps.'],
  'narrow-tread': ['디딤판이 좁음', 'Stair tread too narrow', '계단 길이를 늘리세요.', 'Make the stair longer.'],
  'narrow-stair': ['계단 폭이 1.2 m 미만', 'Stair narrower than 1.2 m', '여러 사람이 쓰는 계단이면 넓히세요.', 'Widen it if many people use it.'],
  'steep-ramp': ['경사로가 1/12보다 가파름', 'Ramp steeper than 1 in 12', '경사로를 늘리세요.', 'Make the ramp longer.'],
  'narrow-door': ['문 폭이 800 mm 미만', 'Door narrower than 800 mm', '휠체어가 지나는 문이면 넓히세요.', 'Widen it where a wheelchair has to pass.'],
  'low-railing': ['난간이 1.1 m보다 낮음', 'Railing lower than 1.1 m', '난간을 높이세요.', 'Raise the railing.'],
  'openings-overlap': ['개구부가 서로 겹침', 'Openings overlap', '떼어 놓으세요.', 'Move them apart.'],
  doubled: ['같은 자리에 두 번 그림', 'Drawn twice in one place', '하나를 지우세요.', 'Delete one of them.'],
  coverage: ['건폐율 초과', 'Site coverage over its limit', '건축면적을 줄이세요.', 'Make the footprint smaller.'],
  'floor-ratio': ['용적률 초과', 'Floor area ratio over its limit', '층이나 면적을 줄이세요.', 'Build fewer or smaller floors.'],
  clash: ['설비와 부재가 부딪침', 'Services run into the structure', '설비를 옮기거나 높이를 바꾸세요.', 'Move the run or change its height.'],
  'no-exit': ['계단도 바깥문도 없는 층', 'Storey without a stair or a door to the outside', '이 층에 계단이나 바깥문을 두세요.', 'Give this storey a stair or an outside door.'],
  'far-exit': ['출구까지 너무 멂', 'Too far from a way out', '계단이나 바깥문을 더 두세요.', 'Add a stair or an outside door.'],
  'shut-in': ['나갈 문이 없는 실', 'Room without a door', '문을 놓으세요.', 'Give it a door.'],
  'not-served': ['배관·덕트에 이어지지 않은 기구', 'Fixture that no pipe or duct serves', '‘기구 연결’로 이으세요.', 'Connect it with Connect.'],
  'fast-air': ['덕트 풍속이 9 m/s 초과', 'Air faster than 9 m/s in a duct', '‘관경 계산’을 하세요.', 'Use Size system.'],
  'fast-water': ['관 속 유속이 너무 빠름', 'Water too fast in a pipe', '‘관경 계산’을 하세요.', 'Use Size system.'],
  'small-drain': ['배수관이 작음', 'Drain too small', '‘관경 계산’을 하거나 기울기를 늘리세요.', 'Use Size system or give it more fall.'],
  'open-top': ['위가 열린 실', 'Room without a floor or roof over it', '지붕이나 바닥을 덮으세요.', 'Put a roof or a floor over it.'],
  'too-hot': ['여름에 너무 더운 실', 'Room too warm while people are in it', '차양을 두거나 유리와 냉방을 조정하세요.', 'Shade it, or change its glass or cooling.'],
  'too-cold': ['겨울에 너무 추운 실', 'Room too cold while people are in it', '단열과 난방 온도를 살피세요.', 'Look at insulation and heating.'],
  'wet-glass': ['유리에 이슬이 맺힘', 'Water settles on the glass', '더 나은 유리를 쓰거나 환기를 늘리세요.', 'Use better glass or more fresh air.'],
  'much-sun': ['햇빛으로 냉방 부하가 매우 큼', 'Very high cooling load from the sun', '차양이나 일사 투과가 낮은 유리를 쓰세요.', 'Use shading or glass with a lower g-value.'],
  'thin-insulation': ['단열이 지역 기준에 못 미침', 'Insulation below what the region asks for', '‘단열 맞추기’로 두껍게 하세요.', 'Make it thicker with Fit the insulation.'],
  'window-u': ['창 열관류율이 지역 기준을 넘음', 'Windows let more heat through than allowed', '‘단열 맞추기’로 맞추세요.', 'Set it with Fit the insulation.'],
  'no-support': ['받쳐지지 않은 기둥·벽', 'Column or wall that stands on nothing', '아래에 기둥, 벽, 기초를 두세요.', 'Put a column, wall or footing under it.'],
  'beam-end': ['끝이 걸리지 않은 보', 'Beam whose end rests on nothing', '기둥, 벽, 다른 보까지 잇거나 받치세요.', 'Let it reach a column, wall or beam.'],
  'floor-hangs': ['받침이 모자란 바닥', 'Floor without enough under it', '보, 벽, 기둥을 아래에 두세요.', 'Put beams, walls or columns under it.'],
  unstable: ['무너지는 구조', 'It cannot stand: parts are free to move', '받침이나 가새를 더하세요.', 'Add supports or bracing.'],
  buckles: ['누르는 힘에 옆으로 쓰러짐', 'It falls over sideways under its load', '기둥을 키우거나 벽·가새를 더하세요.', 'Use bigger columns, or add walls or braces.'],
  'few-modes': ['고려한 진동이 질량의 90%에 못 미침', 'The modes hold less than 90% of the mass', '지진 결과를 더 살펴야 합니다.', 'Look closer at the earthquake results.'],
  drift: ['지진 때 층간 변위가 1.5% 초과', 'Storey drift over 1.5% in an earthquake', '벽이나 가새를 더하거나 부재를 키우세요.', 'Add walls or braces, or use bigger members.'],
  'wind-drift': ['바람에 너무 흔들림', 'Sways too much in the wind', '벽이나 가새를 더하거나 부재를 키우세요.', 'Add walls or braces, or use bigger members.'],
  'too-weak': ['강도가 모자란 부재', 'Member that is too weak', '‘부재 크기 정하기’를 하거나 키우세요.', 'Use Size the members, or make it bigger.'],
  punches: ['기둥이 바닥이나 기초를 뚫음', 'A column punches through', '두께를 늘리거나 기둥을 키우세요.', 'Make it thicker or the column bigger.'],
  'ground-weak': ['지반이 견디지 못하는 기초', 'More than the ground can bear', '기초를 넓히세요.', 'Make the footing wider.'],
  lifts: ['들리는 기초', 'Footing that lifts off the ground', '기초를 넓히거나 하나로 이으세요.', 'Make it wider or join it to others.'],
  sags: ['너무 처지는 부재', 'Sags too much', '‘부재 크기 정하기’를 하거나 키우세요.', 'Use Size the members, or make it deeper.'],
  'bars-short': ['그려진 철근이 필요한 양보다 적음', 'Fewer bars drawn than it needs', '철근을 늘리세요.', 'Add bars.'],
  'no-footing': ['기초가 없는 기둥·벽', 'Column or wall without a footing', '‘부재 크기 정하기’가 기초도 놓습니다.', 'Size the members puts footings too.'],
  'load-lost': ['받침에 닿지 못한 하중', 'Load that reaches no support', '아래를 받치세요.', 'Support what is over nothing.'],
  'off-roof': ['지붕을 벗어난 천창·지붕창', 'Skylight or dormer beyond its roof', '지붕 안으로 옮기거나 작게 하세요.', 'Move it onto the roof or make it smaller.'],
  'no-damper': ['방화 댐퍼 없이 내화 벽을 지나는 덕트', 'Duct through a fire wall without a damper', '‘방화 댐퍼 놓기’로 놓으세요.', 'Place them with Fire dampers.'],
  'voltage-drop': ['전압 강하가 큰 회로', 'Circuit that loses too much voltage', '전선을 굵게 하거나 분전반을 가까이 두세요.', 'Use thicker wire or bring the panel nearer.'],
  'not-checked': ['강도를 검토하지 않은 바닥·지붕', 'Decks whose strength is not checked', '콘크리트·목재·강판이 아닌 바닥은 무게만 셈했습니다.', 'Decks that are neither concrete, wood nor steel count by their weight only.'],
};
const UNITS = {
  'voltage-drop': (v) => `${n(v, 1)}%`,  coverage: (v) => `${n(v, 1)}%`, 'floor-ratio': (v) => `${n(v, 1)}%`, 'far-exit': (v) => `${n(v, 1)} m`, 'fast-air': (v) => `${n(v, 1)} m/s`, 'fast-water': (v) => `${n(v, 1)} m/s`,
  'small-drain': (v) => L(`용량의 ${n(v)}%`, `${n(v)}% of what it can carry`), 'too-hot': (v) => L(`한 해 ${n(v)}시간`, `${n(v)} h a year`), 'too-cold': (v) => L(`한 해 ${n(v)}시간`, `${n(v)} h a year`), 'wet-glass': (v) => L(`한 해 ${n(v)}시간`, `${n(v)} h a year`),
  'much-sun': (v) => `${n(v)} W/m²`, 'thin-insulation': (v) => `U ${n(v, 2)} W/m²K`, 'window-u': (v) => `U ${n(v, 2)} W/m²K`, 'few-modes': (v) => `${n(v)}%`, drift: (v) => `${n(v, 2)}%`, 'wind-drift': (v) => `H/${n(v)}`,
  'too-weak': (v) => L(`강도의 ${n(v)}%`, `${n(v)}% of its strength`), punches: (v) => L(`강도의 ${n(v)}%`, `${n(v)}% of its strength`), 'ground-weak': (v) => L(`허용의 ${n(v)}%`, `${n(v)}% of what is allowed`),
  sags: (v) => `${n(v)} mm`, 'bars-short': (v) => L(`${n(v)} mm² 모자람`, `${n(v)} mm² short`), 'load-lost': (v) => `${n(v)} kN`,
  'steep-riser': (v) => `${n(v)} mm`, 'narrow-tread': (v) => `${n(v)} mm`, 'narrow-stair': (v) => `${n(v)} mm`, 'narrow-door': (v) => `${n(v)} mm`, 'low-railing': (v) => `${n(v)} mm`,
};
/** What the page can put right by itself: rule → command. */
export const REMEDY = { 'too-weak': 'strengthen', sags: 'strengthen', punches: 'strengthen', 'ground-weak': 'strengthen', lifts: 'strengthen', 'no-footing': 'strengthen', drift: 'strengthen', 'wind-drift': 'strengthen', 'thin-insulation': 'insulate', 'window-u': 'insulate', 'no-damper': 'dampers' };
export const rule = (k) => (RULES[k] ? L(RULES[k][0], RULES[k][1]) : k);
export const advice = (k) => (RULES[k] ? L(RULES[k][2], RULES[k][3]) : '');
export const amount = (k, v) => (v && UNITS[k] ? UNITS[k](v) : '');
export const known = () => Object.keys(RULES);
